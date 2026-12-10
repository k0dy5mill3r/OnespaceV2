package app.onespace.data.transfer.markdown

import app.onespace.data.db.BlockType

/**
 * Markdown is Onespace's interchange format: every note converts to a plain .md file and back, so
 * notes can move to Obsidian, Notion, Logseq, Bear, Joplin and the like, and in from them.
 * Inline formatting (**bold**, links and so on) is kept as written.
 */

/** A block as read from or written to Markdown. [childRef] is set on a link to a sub-page. */
data class MdBlock(
    val type: BlockType,
    val text: String,
    val checked: Boolean = false,
    val indent: Int = 0,
    val childRef: String? = null,
)

/** A picture referenced from Markdown, e.g. `![](attachments/photo.jpg)`. */
data class MdImage(val path: String, val alt: String)

data class MdNote(val blocks: List<MdBlock>, val images: List<MdImage>, val frontMatter: Map<String, String>)

private val HEADING = Regex("""^(#{1,6})\s+(.*)$""")
private val TODO = Regex("""^[-*+]\s+\[([ xX])]\s?(.*)$""")
private val BULLET = Regex("""^[-*+]\s+(.*)$""")
private val NUMBERED = Regex("""^\d+[.)]\s+(.*)$""")
private val DIVIDER = Regex("""^(\*\s*){3,}$|^(-\s*){3,}$|^(_\s*){3,}$""")
private val LINK_LINE = Regex("""^<?https?://[^\s<>]+>?$""", RegexOption.IGNORE_CASE)
private val CALLOUT = Regex("""^\[!(\w+)][+-]?\s*(.*)$""")
private val IMAGE_ONLY = Regex("""^!\[([^\]]*)]\(([^)\s]+)(?:\s+"[^"]*")?\)$""")
private val OBSIDIAN_IMAGE = Regex("""^!\[\[([^\]|]+)(?:\|[^\]]*)?]]$""")
private val LINK_ONLY = Regex("""^\[([^\]]+)]\(([^)\s]+)\)$""")

/** Reads Markdown into blocks. Front matter is returned separately; images on their own line are collected. */
fun parseMarkdown(source: String): MdNote {
    var lines = source.replace("\r\n", "\n").replace('\r', '\n').split('\n')
    val front = mutableMapOf<String, String>()
    if (lines.firstOrNull()?.trim() == "---") {
        val end = lines.drop(1).indexOfFirst { it.trim() == "---" }
        if (end >= 0) {
            lines.subList(1, end + 1).forEach { l ->
                val i = l.indexOf(':')
                if (i > 0) front[l.substring(0, i).trim()] = l.substring(i + 1).trim().trim('"', '\'')
            }
            lines = lines.drop(end + 2)
        }
    }
    val blocks = mutableListOf<MdBlock>()
    val images = mutableListOf<MdImage>()
    var i = 0
    val para = StringBuilder()
    fun flushPara() {
        if (para.isNotEmpty()) { blocks += MdBlock(BlockType.PARAGRAPH, unescapeStart(para.toString().trimEnd())); para.clear() }
    }
    while (i < lines.size) {
        val raw = lines[i]
        val line = raw.trimEnd()
        val trimmed = line.trimStart()
        val indent = ((line.length - trimmed.length).let { if (raw.startsWith("\t")) raw.takeWhile { it == '\t' }.length * 2 else it }) / 2
        when {
            trimmed.startsWith("```") || trimmed.startsWith("~~~") -> {
                flushPara()
                val fence = trimmed.take(3)
                val code = mutableListOf<String>()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith(fence)) { code += lines[i]; i++ }
                blocks += MdBlock(BlockType.CODE, code.joinToString("\n"))
            }
            trimmed.isEmpty() -> flushPara()
            DIVIDER.matches(trimmed) -> { flushPara(); blocks += MdBlock(BlockType.DIVIDER, "") }
            // A web address alone on its line becomes a link card.
            indent == 0 && LINK_LINE.matches(trimmed) -> { flushPara(); blocks += MdBlock(BlockType.LINK, trimmed.removeSurrounding("<", ">")) }
            HEADING.matches(trimmed) -> {
                flushPara()
                val m = HEADING.matchEntire(trimmed)!!
                val type = when (m.groupValues[1].length) { 1 -> BlockType.H1; 2 -> BlockType.H2; else -> BlockType.H3 }
                blocks += MdBlock(type, m.groupValues[2].trim().trimEnd('#').trim())
            }
            TODO.matches(trimmed) -> {
                flushPara()
                val m = TODO.matchEntire(trimmed)!!
                blocks += MdBlock(BlockType.TODO, m.groupValues[2], checked = m.groupValues[1] != " ", indent = indent.coerceAtMost(4))
            }
            BULLET.matches(trimmed) -> { flushPara(); blocks += MdBlock(BlockType.BULLET, BULLET.matchEntire(trimmed)!!.groupValues[1], indent = indent.coerceAtMost(4)) }
            NUMBERED.matches(trimmed) -> { flushPara(); blocks += MdBlock(BlockType.NUMBERED, NUMBERED.matchEntire(trimmed)!!.groupValues[1], indent = indent.coerceAtMost(4)) }
            trimmed.startsWith(">") -> {
                flushPara()
                val quote = mutableListOf<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) {
                    quote += unescapeStart(lines[i].trimStart().removePrefix(">").removePrefix(" ").trimEnd())
                    i++
                }
                i--
                val first = quote.firstOrNull().orEmpty()
                val callout = CALLOUT.matchEntire(first.trim())
                if (callout != null) {
                    val body = (listOf(callout.groupValues[2]) + quote.drop(1)).filter { it.isNotBlank() }.joinToString("\n")
                    blocks += MdBlock(BlockType.CALLOUT, body)
                } else blocks += MdBlock(BlockType.QUOTE, quote.joinToString("\n"))
            }
            IMAGE_ONLY.matches(trimmed) -> {
                flushPara()
                val m = IMAGE_ONLY.matchEntire(trimmed)!!
                // Kept in place as a picture in the text (importers that can't place it use [images]).
                blocks += MdBlock(BlockType.IMAGE, decodeUrl(m.groupValues[2]))
                images += MdImage(decodeUrl(m.groupValues[2]), m.groupValues[1])
            }
            OBSIDIAN_IMAGE.matches(trimmed) && OBSIDIAN_IMAGE.matchEntire(trimmed)!!.groupValues[1].substringAfterLast('.').lowercase() in IMAGE_EXT -> {
                flushPara()
                blocks += MdBlock(BlockType.IMAGE, OBSIDIAN_IMAGE.matchEntire(trimmed)!!.groupValues[1])
                images += MdImage(OBSIDIAN_IMAGE.matchEntire(trimmed)!!.groupValues[1], "")
            }
            LINK_ONLY.matches(trimmed) && LINK_ONLY.matchEntire(trimmed)!!.groupValues[2].substringBefore('#').lowercase().endsWith(".md") -> {
                // A line that is just a link to another .md file: Notion and Onespace exports use these for sub-pages.
                flushPara()
                val m = LINK_ONLY.matchEntire(trimmed)!!
                blocks += MdBlock(BlockType.PAGE, m.groupValues[1], childRef = decodeUrl(m.groupValues[2].substringBefore('#')))
            }
            else -> {
                if (para.isNotEmpty()) para.append('\n')
                para.append(line.trim())
            }
        }
        i++
    }
    flushPara()
    return MdNote(blocks, images, front)
}

val IMAGE_EXT = setOf("png", "jpg", "jpeg", "gif", "webp", "heic", "bmp")

/** Writes blocks as Markdown. The title is the file name (and front matter), as Obsidian expects. */
fun toMarkdown(
    blocks: List<MdBlock>,
    frontMatter: Map<String, String> = emptyMap(),
    extra: List<String> = emptyList(),
): String = buildString {
    if (frontMatter.isNotEmpty()) {
        appendLine("---")
        frontMatter.forEach { (k, v) -> appendLine("$k: ${yamlValue(v)}") }
        appendLine("---")
        appendLine()
    }
    var prev: BlockType? = null
    blocks.forEachIndexed { index, b ->
        // A tab per level nests lists under both "-" and "1." in every Markdown app.
        val pad = "\t".repeat(b.indent)
        val listy = b.type in setOf(BlockType.BULLET, BlockType.NUMBERED, BlockType.TODO)
        // Lists stay tight; everything else gets a blank line between blocks.
        if (prev != null && !(listy && prev in setOf(BlockType.BULLET, BlockType.NUMBERED, BlockType.TODO))) appendLine()
        when (b.type) {
            BlockType.PARAGRAPH -> appendLine(hardBreaks(escapeStart(b.text)))
            BlockType.H1 -> appendLine("# ${b.text}")
            BlockType.H2 -> appendLine("## ${b.text}")
            BlockType.H3 -> appendLine("### ${b.text}")
            BlockType.BULLET -> appendLine("$pad- ${hardBreaks(b.text)}")
            BlockType.NUMBERED -> appendLine("$pad${numberAt(blocks, index)}. ${hardBreaks(b.text)}")
            BlockType.TODO -> appendLine("$pad- [${if (b.checked) "x" else " "}] ${hardBreaks(b.text)}")
            BlockType.QUOTE -> quoteLines(escapeStart(b.text)).forEach { appendLine(it) }
            BlockType.CALLOUT -> { appendLine("> [!NOTE]"); quoteLines(escapeStart(b.text)).forEach { appendLine(it) } }
            BlockType.CODE -> {
                // A longer fence when the code itself holds ```.
                val fence = if ("```" in b.text) "~~~~" else "```"
                appendLine(fence); appendLine(b.text); appendLine(fence)
            }
            BlockType.DIVIDER -> appendLine("---")
            BlockType.LINK -> appendLine(b.text)
            BlockType.IMAGE -> appendLine("![](${encodeUrl(b.text)})") // a bare address on its own line, which Markdown apps show as a link
            BlockType.PAGE -> if (b.childRef != null) appendLine("[${b.text.ifBlank { "Untitled" }}](${encodeUrl(b.childRef)})")
        }
        prev = b.type
    }
    extra.forEach { appendLine(); appendLine(it) }
}

/** The number a numbered line shows: its place among the numbered lines just above it at its level. */
private fun numberAt(blocks: List<MdBlock>, index: Int): Int {
    val b = blocks[index]
    var n = 1
    var i = index - 1
    while (i >= 0) {
        val p = blocks[i]
        if (p.indent > b.indent) { i--; continue }
        if (p.indent == b.indent && p.type == BlockType.NUMBERED) { n++; i--; continue }
        break
    }
    return n
}

/** Lines inside one block stay separate lines in other apps (two trailing spaces is a Markdown line break). */
private fun hardBreaks(text: String) = text.split('\n').joinToString("  \n")

/** A quote's lines, each after "> ", with line breaks kept. */
private fun quoteLines(text: String): List<String> {
    val lines = text.split('\n')
    return lines.mapIndexed { i, l -> if (l.isBlank()) ">" else "> $l" + if (i < lines.lastIndex) "  " else "" }
}

private val STARTS_LIKE_MARKUP = Regex("""^(#{1,6}(\s|$)|[-*+](\s|$)|>|\d+[.)](\s|$)|```|~~~|\[!|(\*\s*){3,}$|(-\s*){3,}$|(_\s*){3,}$)""")
private val NUMBER_START = Regex("""^(\d+)([.)])""")

/** Keeps a plain line that happens to start like Markdown ("# 1 priority", "- not a list") as plain text. */
internal fun escapeStart(text: String): String = text.split('\n').joinToString("\n") { line ->
    val t = line.trimStart()
    if (!STARTS_LIKE_MARKUP.containsMatchIn(t)) line
    else NUMBER_START.find(t)?.let { m -> m.groupValues[1] + "\\" + t.substring(m.groupValues[1].length) } ?: ("\\" + t)
}

/** Undoes [escapeStart] when reading. */
internal fun unescapeStart(text: String): String = text.split('\n').joinToString("\n") { line ->
    when {
        Regex("""^\\[#\-*+>`~_\[]""").containsMatchIn(line) -> line.substring(1)
        Regex("""^\d+\\[.)]""").containsMatchIn(line) -> line.replaceFirst("\\", "")
        else -> line
    }
}

private fun yamlValue(v: String) = if (v.any { it in ":#{}[],&*!|>'\"%@`" } || v.isBlank()) "\"" + v.replace("\"", "\\\"") + "\"" else v

/** Percent-encodes the characters that break Markdown links, keeping slashes. */
fun encodeUrl(path: String): String = buildString {
    path.forEach { ch ->
        when {
            ch == ' ' -> append("%20")
            ch == '(' -> append("%28")
            ch == ')' -> append("%29")
            ch == '#' -> append("%23")
            ch == '%' -> append("%25")
            else -> append(ch)
        }
    }
}

fun decodeUrl(path: String): String = runCatching { java.net.URLDecoder.decode(path.replace("+", "%2B"), "UTF-8") }.getOrDefault(path)

/** A name that's safe as a file or folder name on any system. */
fun safeFileName(title: String): String {
    val cleaned = title.replace(Regex("""[\\/:*?"<>|\u0000-\u001F]"""), "-").trim().trim('.').take(120).trim()
    return cleaned.ifBlank { "Untitled" }
}

/** Notion adds a 32-character id to exported names ("Trip plan 1a2b…"); drop it. */
fun cleanImportedTitle(fileName: String): String {
    val base = fileName.substringAfterLast('/').let { n -> if ('.' in n && n.substringAfterLast('.').length <= 5) n.substringBeforeLast('.') else n }
    return base.replace(Regex("""\s+[0-9a-f]{32}$"""), "").replace(Regex("""\s+[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"""), "").trim().ifBlank { "Untitled" }
}
