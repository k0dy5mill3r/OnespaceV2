package app.onespace.data.transfer.html

import app.onespace.data.transfer.markdown.MdBlock

import app.onespace.data.db.BlockType

// ---------------------------------------------------------------- HTML (Evernote, Google Keep)

/** Turns simple note HTML (Evernote's ENML, Keep, OneNote-to-HTML) into blocks. */
fun parseHtml(html: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val text = StringBuilder()
    var pendingType = BlockType.PARAGRAPH
    var checked = false
    val lists = ArrayDeque<String>()
    var inPre = false
    var hidden = 0 // inside <title>, <style> or <script>, whose text isn't note content
    fun flush() {
        // Outside <pre>, line breaks come only from <br> (and table rows); the source's own line
        // breaks were already folded into spaces, like a browser does.
        val t = decodeEntities(text.toString()).let { raw ->
            if (inPre) raw.trim('\n', '\r', ' ')
            else raw.replace(Regex("[ \\t\\x0B\\f\\r\\u00A0]+"), " ").lines().joinToString("\n") { it.trim() }.trim('\n', ' ')
        }
        if (t.isNotEmpty() || pendingType == BlockType.TODO) {
            if (t.isNotEmpty()) out += MdBlock(pendingType, t, checked = checked, indent = (lists.size - 1).coerceIn(0, 4))
        }
        text.clear(); pendingType = BlockType.PARAGRAPH; checked = false
    }
    val tag = Regex("""<(/?)([a-zA-Z0-9:-]+)([^>]*)>|<!--.*?-->|<!\[CDATA\[|]]>|<\?[^>]*\?>|<!DOCTYPE[^>]*>""", RegexOption.DOT_MATCHES_ALL)
    var pos = 0
    tag.findAll(html).forEach { m ->
        if (hidden == 0) text.append(if (inPre) html.substring(pos, m.range.first) else html.substring(pos, m.range.first).replace(SPACES, " "))
        pos = m.range.last + 1
        val close = m.groupValues[1] == "/"
        val name = m.groupValues[2].lowercase()
        val attrs = m.groupValues[3]
        // OneNote marks to-dos with data-tag="to-do" (or "to-do:completed") on any paragraph.
        fun todoTag() {
            val tagAttr = Regex("""data-tag\s*=\s*"([^"]*)"""").find(attrs)?.groupValues?.get(1) ?: return
            if ("to-do" in tagAttr) { pendingType = BlockType.TODO; checked = "to-do:completed" in tagAttr }
        }
        when (name) {
            "br" -> text.append('\n')
            "p", "div" -> if (!inPre) { if (close || text.isNotBlank()) flush(); if (!close) todoTag() }
            "h1", "h2", "h3", "h4", "h5", "h6" -> if (close) flush() else {
                flush(); pendingType = when (name) { "h1" -> BlockType.H1; "h2" -> BlockType.H2; else -> BlockType.H3 }
                todoTag()
            }
            "ul", "ol" -> { flush(); if (close) lists.removeLastOrNull() else lists.addLast(name) }
            "li" -> if (close) flush() else {
                flush(); pendingType = if (lists.lastOrNull() == "ol") BlockType.NUMBERED else BlockType.BULLET
                if ("checked" in attrs.lowercase() && "data-checked=\"false\"" !in attrs.lowercase()) { pendingType = BlockType.TODO; checked = true }
                todoTag()
            }
            "en-todo" -> {
                pendingType = BlockType.TODO
                checked = Regex("""checked\s*=\s*"true"""").containsMatchIn(attrs)
            }
            "blockquote" -> if (close) flush() else { flush(); pendingType = BlockType.QUOTE }
            "pre" -> if (close) { flush(); inPre = false } else { flush(); pendingType = BlockType.CODE; inPre = true }
            "hr" -> { flush(); out += MdBlock(BlockType.DIVIDER, "") }
            "input" -> if ("checkbox" in attrs.lowercase()) { pendingType = BlockType.TODO; checked = "checked" in attrs.lowercase() }
            "b", "strong" -> text.append("**")
            "i", "em" -> text.append("*")
            "s", "strike", "del" -> text.append("~~")
            "code" -> if (!inPre) text.append('`')
            "td", "th" -> if (close) text.append(" | ")
            "tr" -> if (close) text.append('\n')
            "style", "script", "title" -> if (close) hidden = (hidden - 1).coerceAtLeast(0) else if (!attrs.trimEnd().endsWith("/")) hidden++
            else -> {}
        }
    }
    if (hidden == 0) text.append(html.substring(pos.coerceAtMost(html.length)).let { if (inPre) it else it.replace(SPACES, " ") })
    flush()
    // Drop leftovers from <style>/<title> content that slipped through as text-only CSS.
    return out.filterNot { it.type == BlockType.PARAGRAPH && it.text.startsWith("@") }
}

private val SPACES = Regex("\\s+")

internal fun decodeEntities(s: String): String = s
    .replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
    .replace("&#39;", "'").replace("&apos;", "'")
    .replace(Regex("&#(\\d+);")) { m -> m.groupValues[1].toIntOrNull()?.let { String(Character.toChars(it)) } ?: m.value }
    .replace(Regex("&#x([0-9a-fA-F]+);")) { m -> m.groupValues[1].toIntOrNull(16)?.let { String(Character.toChars(it)) } ?: m.value }
    .replace("&amp;", "&")
