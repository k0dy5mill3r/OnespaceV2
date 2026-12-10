package app.onespace.data.transfer.evernote

import app.onespace.data.transfer.html.decodeEntities
import app.onespace.data.transfer.html.parseHtml
import app.onespace.data.transfer.markdown.MdBlock

/** One note from an Evernote .enex export. */
data class EnexNote(val title: String, val blocks: List<MdBlock>, val created: String?, val tags: List<String>)

fun parseEnex(xml: String): List<EnexNote> = Regex("<note>(.*?)</note>", RegexOption.DOT_MATCHES_ALL).findAll(xml).map { m ->
    val body = m.groupValues[1]
    fun field(n: String) = Regex("<$n>(.*?)</$n>", RegexOption.DOT_MATCHES_ALL).find(body)?.groupValues?.get(1)
    val content = field("content")?.let { c ->
        c.substringAfter("<![CDATA[", c).substringBeforeLast("]]>")
    }.orEmpty()
    EnexNote(
        title = decodeEntities(field("title").orEmpty()).trim().ifBlank { "Untitled" },
        blocks = parseHtml(content),
        created = field("created"),
        tags = Regex("<tag>(.*?)</tag>").findAll(body).map { decodeEntities(it.groupValues[1]) }.toList(),
    )
}.toList()
