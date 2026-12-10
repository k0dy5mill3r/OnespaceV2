package app.onespace.ui.notes.editor

import app.onespace.data.db.BlockType

/** One line of pasted content, ready to become a block. */
data class PastedBlock(val type: BlockType, val text: String, val indent: Int = 0, val checked: Boolean = false)

/**
 * Turns pasted content into note blocks, so headings, lists and line breaks survive a paste.
 * Apps like Samsung Notes and browsers put a formatted (HTML) copy on the clipboard; that is
 * read first. Without one, the plain text's lines and list marks ("•", "-", "1.") are used.
 */
object PasteParser {

    fun parse(plain: String, html: String?): List<PastedBlock> {
        val fromHtml = html?.takeIf { it.isNotBlank() }?.let { runCatching { fromHtml(it) }.getOrNull() }
        // Only trust the formatted copy when it holds the same words as what was pasted.
        if (fromHtml != null && fromHtml.isNotEmpty() && sameWords(fromHtml.joinToString(" ") { it.text }, plain)) return fromHtml
        return fromPlain(plain)
    }

    // ------------------------------------------------------------ Plain text

    private val BULLET = Regex("^([•●○◦▪▫■□‣⁃∙·\\-*+–—])\\s+")
    private val NUMBER = Regex("^\\d{1,3}[.)]\\s+")
    private val TODO = Regex("^(?:[-*]\\s+)?(\\[( |x|X)?]|☐|☑|☒|✓|✔)\\s+")
    private val HEADING = Regex("^(#{1,6})\\s+")

    fun fromPlain(text: String): List<PastedBlock> {
        val lines = text.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val raw = mutableListOf<PastedBlock>()
        val gapAfter = mutableListOf<Boolean>()
        lines.forEachIndexed { i, line ->
            if (line.isBlank()) { if (gapAfter.isNotEmpty()) gapAfter[gapAfter.lastIndex] = true; return@forEachIndexed }
            val lead = line.takeWhile { it == ' ' || it == '\t' || it == '\u00A0' }
            val width = lead.sumOf { if (it == '\t') 4L else 1L }.toInt()
            raw += lineBlock(line.trim(), (width / 2).coerceAtMost(4))
            gapAfter += false
        }
        return headings(raw, gapAfter)
    }

    /** One line's block from its leading marks. */
    fun lineBlock(line: String, indent: Int = 0): PastedBlock {
        HEADING.find(line)?.let { m ->
            val type = when (m.groupValues[1].length) { 1 -> BlockType.H1; 2 -> BlockType.H2; else -> BlockType.H3 }
            return PastedBlock(type, line.substring(m.range.last + 1).trim())
        }
        TODO.find(line)?.let { m ->
            val box = m.groupValues[1]
            val done = box.contains('x', true) || box in setOf("☑", "☒", "✓", "✔")
            return PastedBlock(BlockType.TODO, line.substring(m.range.last + 1).trim(), indent, done)
        }
        BULLET.find(line)?.let { m -> return PastedBlock(BlockType.BULLET, line.substring(m.range.last + 1).trim(), indent) }
        NUMBER.find(line)?.let { m -> return PastedBlock(BlockType.NUMBERED, line.substring(m.range.last + 1).trim(), indent) }
        if (line.startsWith("> ")) return PastedBlock(BlockType.QUOTE, line.removePrefix("> ").trim())
        return PastedBlock(BlockType.PARAGRAPH, line, 0)
    }

    /**
     * Plain text loses heading styles, so a short line with no end punctuation that leads into a
     * list (like "Kitchen Efficiency and Maintenance" over its bullets), or a very short one set off
     * by an empty line (like "Summary"), is taken as a small heading.
     */
    private fun headings(list: List<PastedBlock>, gapAfter: List<Boolean>): List<PastedBlock> = list.mapIndexed { i, b ->
        val next = list.getOrNull(i + 1) ?: return@mapIndexed b
        if (b.type != BlockType.PARAGRAPH || !looksLikeTitle(b.text)) return@mapIndexed b
        val listNext = next.type in setOf(BlockType.BULLET, BlockType.NUMBERED, BlockType.TODO)
        val setOff = (gapAfter[i] || gapAfter.getOrElse(i - 1) { false }) && b.text.split(' ').size <= 5 && ',' !in b.text
        if (listNext || (setOff && next.text.length > b.text.length)) b.copy(type = BlockType.H3) else b
    }

    private fun looksLikeTitle(s: String): Boolean =
        s.length in 2..70 && s.last() !in ".,;!?" && s.split(' ').size <= 10

    // ------------------------------------------------------------ HTML

    private val TOKEN = Regex("<!--.*?-->|<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)", RegexOption.DOT_MATCHES_ALL)
    private val SKIP = setOf("head", "style", "script", "title", "meta", "xml")
    private val BLOCKS = setOf("p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "pre", "tr", "section", "article", "header", "footer", "dt", "dd")

    private class Open(val tag: String, val bold: Boolean)

    fun fromHtml(html: String): List<PastedBlock> {
        val out = mutableListOf<PastedBlock>()
        val lists = ArrayDeque<String>() // "ul" or "ol"
        val stack = ArrayDeque<Open>()
        var skipDepth = 0
        var type = BlockType.PARAGRAPH
        var indent = 0
        var checked: Boolean? = null
        val text = StringBuilder()
        var boldChars = 0
        var pre = false

        fun boldNow() = stack.any { it.bold }
        fun flush() {
            val t = if (pre) text.toString().trim('\n') else text.toString().replace(Regex("\\s+"), " ").trim()
            if (t.isNotEmpty()) {
                var b = when {
                    checked != null -> PastedBlock(BlockType.TODO, t, indent, checked == true)
                    type == BlockType.PARAGRAPH -> lineBlock(t, indent).let { if (it.type == BlockType.PARAGRAPH) it.copy(indent = 0) else it }
                    else -> PastedBlock(type, t, if (type in setOf(BlockType.BULLET, BlockType.NUMBERED)) indent else 0)
                }
                // A short paragraph that's all bold is a heading written by hand.
                val stripped = t.replace(Regex("\\s"), "")
                if (b.type == BlockType.PARAGRAPH && stripped.isNotEmpty() && boldChars >= stripped.length && looksLikeTitle(t)) {
                    b = b.copy(type = BlockType.H3)
                }
                out += b
            }
            text.setLength(0); boldChars = 0; checked = null
        }
        fun startBlock(t: BlockType, i: Int = 0) { flush(); type = t; indent = i }

        for (m in TOKEN.findAll(html)) {
            val closing = m.groupValues[1] == "/"
            val tag = m.groupValues[2].lowercase()
            val attrs = m.groupValues[3]
            val chunk = m.groupValues[4]
            if (m.value.startsWith("<!--")) continue
            if (tag.isNotEmpty() && tag in SKIP) {
                if (attrs.trimEnd().endsWith("/")) continue
                skipDepth = (skipDepth + if (closing) -1 else 1).coerceAtLeast(0); continue
            }
            if (skipDepth > 0) continue
            if (tag.isEmpty()) {
                val s = decode(chunk)
                text.append(s)
                if (boldNow()) boldChars += s.count { !it.isWhitespace() }
                continue
            }
            if (!closing) {
                val style = attrs.lowercase()
                val bold = tag == "b" || tag == "strong" ||
                    Regex("font-weight\\s*:\\s*(bold|[6-9]00)").containsMatchIn(style)
                when (tag) {
                    "br" -> { flush(); if (type !in setOf(BlockType.BULLET, BlockType.NUMBERED, BlockType.CODE)) type = BlockType.PARAGRAPH; if (pre) text.append('\n') }
                    "hr" -> { flush(); out += PastedBlock(BlockType.DIVIDER, "") ; type = BlockType.PARAGRAPH }
                    "ul", "ol" -> { flush(); lists.addLast(tag) }
                    "li" -> startBlock(if (lists.lastOrNull() == "ol") BlockType.NUMBERED else BlockType.BULLET, (lists.size - 1).coerceIn(0, 4))
                    "h1" -> startBlock(BlockType.H1)
                    "h2" -> startBlock(BlockType.H2)
                    "h3", "h4", "h5", "h6" -> startBlock(BlockType.H3)
                    "blockquote" -> startBlock(BlockType.QUOTE)
                    "pre" -> { startBlock(BlockType.CODE); pre = true }
                    "input" -> if ("checkbox" in style) checked = "checked" in style
                    "td", "th" -> if (text.isNotEmpty()) text.append("  ")
                    else -> if (tag in BLOCKS) {
                        // A paragraph inside a list item continues that item.
                        if (type in setOf(BlockType.BULLET, BlockType.NUMBERED) && stack.any { it.tag == "li" }) flush()
                        else startBlock(if (stack.any { it.tag == "blockquote" }) BlockType.QUOTE else BlockType.PARAGRAPH)
                    }
                }
                if (tag !in setOf("br", "hr", "input", "img", "meta", "link") && !attrs.trimEnd().endsWith("/")) stack.addLast(Open(tag, bold))
            } else {
                // Close back to the matching tag.
                val at = stack.indexOfLast { it.tag == tag }
                if (at >= 0) while (stack.size > at) stack.removeLast()
                when (tag) {
                    "ul", "ol" -> { flush(); lists.removeLastOrNull(); type = if (lists.isEmpty()) BlockType.PARAGRAPH else type }
                    "pre" -> { flush(); pre = false; type = BlockType.PARAGRAPH }
                    "li" -> { flush(); type = if (lists.isEmpty()) BlockType.PARAGRAPH else type }
                    else -> if (tag in BLOCKS) {
                        flush()
                        val inLi = stack.any { it.tag == "li" }
                        if (!inLi) type = if (stack.any { it.tag == "blockquote" }) BlockType.QUOTE else BlockType.PARAGRAPH
                    }
                }
            }
        }
        flush()
        return out
    }

    private fun decode(s: String): String {
        if ('&' !in s) return s
        return Regex("&(#x[0-9a-fA-F]+|#\\d+|[a-zA-Z]+);").replace(s) { m ->
            val e = m.groupValues[1]
            when {
                e.startsWith("#x") || e.startsWith("#X") -> e.substring(2).toIntOrNull(16)?.let { String(Character.toChars(it)) } ?: m.value
                e.startsWith("#") -> e.substring(1).toIntOrNull()?.let { String(Character.toChars(it)) } ?: m.value
                else -> when (e) {
                    "amp" -> "&"; "lt" -> "<"; "gt" -> ">"; "quot" -> "\""; "apos" -> "'"; "nbsp" -> " "
                    "bull" -> "•"; "mdash" -> "—"; "ndash" -> "–"; "hellip" -> "…"; "rsquo" -> "’"; "lsquo" -> "‘"
                    "rdquo" -> "”"; "ldquo" -> "“"
                    else -> m.value
                }
            }
        }
    }

    private fun words(s: String) = s.lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }

    private fun sameWords(a: String, b: String): Boolean {
        val wa = words(a); val wb = words(b)
        if (wb.isEmpty()) return false
        // Small differences (a bullet the plain copy spells out, say) are fine.
        val common = wa.toSet().intersect(wb.toSet()).size
        return common >= (wb.toSet().size * 0.9) && wa.size <= wb.size * 1.3 + 3
    }
}
