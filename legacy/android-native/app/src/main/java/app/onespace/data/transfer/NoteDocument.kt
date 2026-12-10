package app.onespace.data.transfer

import app.onespace.data.db.BlockType
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * A note laid out for sharing outside the app, with its styling: headings, lists, to-dos, quotes,
 * callouts, code, dividers, links, pictures, text boxes and handwriting, in the note's colors.
 * [toDocx] makes a Word document (opens in Word, Google Docs, OneNote, Samsung Notes' import and
 * most office apps) and [toHtml] the same note as styled HTML, used for "Copy with formatting".
 */
data class NoteDoc(
    val title: String,
    val icon: String?,
    /** The note's color as 0xRRGGBB. */
    val tint: Int,
    /** "Notebook › Folder", or empty. */
    val path: String,
    /** "Edited Dec 6, 2026", or similar. */
    val dateLine: String,
    val parts: List<DocPart>,
    /** Free text boxes and pictures, placed after the typed text. */
    val extras: List<DocPart> = emptyList(),
    /** The handwriting drawn on white, or null when there is none. */
    val handwriting: DocImage? = null,
)

class DocImage(val bytes: ByteArray, val ext: String, val widthPx: Int, val heightPx: Int, val widthDp: Float)

sealed interface DocPart {
    /** A line of typing. [colored] lines use the note's color for their marks (project lines). */
    data class Line(
        val type: BlockType,
        val text: String,
        val checked: Boolean = false,
        val indent: Int = 0,
        val number: Int = 0,
        val colored: Boolean = false,
    ) : DocPart
    data class Link(val url: String, val label: String) : DocPart
    data class Picture(val image: DocImage) : DocPart
}

private const val INK = 0x1C1B1F
private const val MUTED = 0x6B6773
private const val CODE_BG = 0x1E1C27
private const val CODE_FG = 0xE9E6F2

private fun hex(c: Int) = "%06X".format(c and 0xFFFFFF)

/** [c] laid over white at [alpha], as a solid color (Word has no see-through fills). */
private fun overWhite(c: Int, alpha: Float): Int {
    fun ch(shift: Int): Int { val v = (c shr shift) and 0xFF; return (v * alpha + 255 * (1 - alpha)).toInt().coerceIn(0, 255) }
    return (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
}

/** Drops characters XML can't hold (stray control codes from pasted text). */
private fun xml(s: String): String = buildString(s.length) {
    s.forEach { ch ->
        when {
            ch == '&' -> append("&amp;")
            ch == '<' -> append("&lt;")
            ch == '>' -> append("&gt;")
            ch == '"' -> append("&quot;")
            ch == '\t' || ch == '\n' || ch == '\r' -> append(ch)
            ch < ' ' || ch == '￾' || ch == '￿' -> {}
            else -> append(ch)
        }
    }
}

// ------------------------------------------------------------------------------------- Word

/** Writes [doc] as a .docx file. */
fun NoteDoc.toDocx(): ByteArray {
    val media = mutableListOf<Pair<String, DocImage>>()
    val links = mutableListOf<String>()
    val body = StringBuilder()
    val tintHex = hex(tint)
    // About 6.5 inches of text width holds a phone-wide note (~380 dp).
    val emuPerDp = 6.3 * 914400 / 380.0

    fun run(text: String, bold: Boolean = false, italic: Boolean = false, strike: Boolean = false, color: Int? = null, size: Int? = null, font: String? = null): String {
        if (text.isEmpty()) return ""
        val props = buildString {
            if (font != null) append("""<w:rFonts w:ascii="$font" w:hAnsi="$font" w:cs="$font"/>""")
            if (bold) append("<w:b/>")
            if (italic) append("<w:i/>")
            if (strike) append("<w:strike/>")
            if (color != null) append("""<w:color w:val="${hex(color)}"/>""")
            if (size != null) append("""<w:sz w:val="$size"/><w:szCs w:val="$size"/>""")
        }
        // Line breaks inside a line (code, pasted text) become Word line breaks.
        val pieces = text.split('\n')
        return buildString {
            append("<w:r>")
            if (props.isNotEmpty()) append("<w:rPr>$props</w:rPr>")
            pieces.forEachIndexed { i, p ->
                if (i > 0) append("<w:br/>")
                append("""<w:t xml:space="preserve">${xml(p)}</w:t>""")
            }
            append("</w:r>")
        }
    }

    fun para(runs: String, style: String? = null, extra: String = "") {
        body.append("<w:p><w:pPr>")
        if (style != null) body.append("""<w:pStyle w:val="$style"/>""")
        body.append(extra)
        body.append("</w:pPr>").append(runs).append("</w:p>")
    }

    fun picture(img: DocImage, maxDp: Float = 380f) {
        val name = "image${media.size + 1}.${img.ext}"
        media += name to img
        val rid = "rIdImg${media.size}"
        val wDp = img.widthDp.coerceIn(24f, maxDp)
        val cx = (wDp * emuPerDp).toLong()
        val cy = (cx * img.heightPx.toDouble() / img.widthPx.coerceAtLeast(1)).toLong()
        val id = media.size
        val drawing = """<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="$cx" cy="$cy"/><wp:docPr id="$id" name="Picture $id"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="$id" name="$name"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="$rid"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="$cx" cy="$cy"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"""
        para(drawing, extra = """<w:spacing w:before="120" w:after="120"/>""")
    }

    // Title, with the note's icon and a rule in its color, then where it lives and when it changed.
    para(
        run(listOfNotNull(icon, title.ifBlank { "Untitled" }).joinToString(" ")),
        style = "Title",
        extra = """<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="6" w:color="$tintHex"/></w:pBdr>""",
    )
    val meta = listOf(path, dateLine).filter { it.isNotBlank() }.joinToString("  ·  ")
    if (meta.isNotEmpty()) para(run(meta, color = MUTED, size = 18), extra = """<w:spacing w:after="240"/>""")

    fun line(part: DocPart) {
        when (part) {
            is DocPart.Picture -> picture(part.image)
            is DocPart.Link -> {
                links += part.url
                val rid = "rIdLink${links.size}"
                para("""<w:hyperlink r:id="$rid">${run(part.label.ifBlank { part.url }, color = 0x1E66D0).replace("<w:rPr>", "<w:rPr><w:u w:val=\"single\"/>")}</w:hyperlink>""")
            }
            is DocPart.Line -> {
                val mark = if (part.colored) tint else INK
                val ind = part.indent * 360
                when (part.type) {
                    BlockType.H1 -> para(
                        run(part.text), style = "Heading1",
                        extra = """<w:pBdr><w:left w:val="single" w:sz="36" w:space="8" w:color="${hex(if (part.colored) tint else overWhite(tint, 0.45f))}"/></w:pBdr>""",
                    )
                    BlockType.H2 -> para(run(part.text), style = "Heading2")
                    BlockType.H3 -> para(run(part.text, color = if (part.colored) tint else null), style = "Heading3")
                    BlockType.BULLET -> para(
                        run(if (part.indent % 2 == 0) "●" else "○", color = mark, size = 14) + run("  ") + run(part.text),
                        extra = """<w:ind w:left="${ind + 360}" w:hanging="280"/>""",
                    )
                    BlockType.NUMBERED -> para(
                        run("${part.number}.", bold = true, color = mark) + run("  ") + run(part.text),
                        extra = """<w:ind w:left="${ind + 400}" w:hanging="400"/>""",
                    )
                    BlockType.TODO -> para(
                        run(if (part.checked) "☑" else "☐", color = if (part.checked) mark else MUTED, size = 26) + run("  ") +
                            run(part.text, strike = part.checked, color = if (part.checked) MUTED else null),
                        extra = """<w:ind w:left="${ind + 400}" w:hanging="400"/>""",
                    )
                    BlockType.QUOTE -> para(
                        run(part.text, italic = true, size = 26, font = "Georgia"),
                        extra = """<w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="${hex(overWhite(mark, 0.6f))}"/></w:pBdr><w:ind w:left="${ind + 240}"/><w:spacing w:before="120" w:after="120"/>""",
                    )
                    BlockType.CALLOUT -> para(
                        run("💡  ") + run(part.text),
                        extra = """<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${hex(overWhite(tint, 0.13f))}"/><w:left w:val="single" w:sz="36" w:space="8" w:color="$tintHex"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${hex(overWhite(tint, 0.13f))}"/><w:right w:val="single" w:sz="4" w:space="6" w:color="${hex(overWhite(tint, 0.13f))}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${hex(overWhite(tint, 0.13f))}"/><w:ind w:left="${ind + 200}" w:right="120"/><w:spacing w:before="160" w:after="160"/>""",
                    )
                    BlockType.CODE -> para(
                        run(part.text, color = CODE_FG, font = "Consolas", size = 19),
                        extra = """<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${hex(CODE_BG)}"/><w:left w:val="single" w:sz="4" w:space="6" w:color="${hex(CODE_BG)}"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${hex(CODE_BG)}"/><w:right w:val="single" w:sz="4" w:space="6" w:color="${hex(CODE_BG)}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${hex(CODE_BG)}"/><w:ind w:left="${ind + 120}" w:right="120"/><w:spacing w:before="160" w:after="160"/>""",
                    )
                    BlockType.DIVIDER -> para(run("●   ●   ●", color = overWhite(mark, 0.7f), size = 14), extra = """<w:jc w:val="center"/><w:spacing w:before="200" w:after="200"/>""")
                    BlockType.PAGE -> para(run("↳ ", color = mark) + run(part.text, bold = true))
                    else -> para(run(part.text), extra = if (ind > 0) """<w:ind w:left="$ind"/>""" else "")
                }
            }
        }
    }
    parts.forEach(::line)
    if (extras.isNotEmpty()) {
        para("", extra = """<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="DDDAE2"/></w:pBdr><w:spacing w:before="240"/>""")
        extras.forEach(::line)
    }
    handwriting?.let {
        para(run("Handwriting", bold = true, color = MUTED, size = 18), extra = """<w:spacing w:before="320"/>""")
        picture(it)
    }
    body.append("""<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>""")

    val documentXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>$body</w:body></w:document>"""

    val rels = buildString {
        append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">""")
        append("""<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>""")
        media.forEachIndexed { i, (name, _) ->
            append("""<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/$name"/>""")
        }
        links.forEachIndexed { i, url ->
            append("""<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(url)}" TargetMode="External"/>""")
        }
        append("</Relationships>")
    }

    val heading = { id: String, name: String, size: Int, before: Int, color: Int? ->
        """<w:style w:type="paragraph" w:styleId="$id"><w:name w:val="$name"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="$before" w:after="80"/><w:outlineLvl w:val="${id.last().digitToInt() - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${hex(color ?: INK)}"/><w:sz w:val="$size"/><w:szCs w:val="$size"/></w:rPr></w:style>"""
    }
    val styles = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:color w:val="${hex(INK)}"/><w:sz w:val="23"/><w:szCs w:val="23"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>${heading("Heading1", "heading 1", 36, 360, null)}${heading("Heading2", "heading 2", 30, 280, null)}${heading("Heading3", "heading 3", 26, 220, null)}</w:styles>"""

    val types = buildString {
        append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>""")
        media.map { it.second.ext }.distinct().forEach { ext ->
            val mime = when (ext) { "jpg", "jpeg" -> "image/jpeg"; "gif" -> "image/gif"; else -> "image/png" }
            append("""<Default Extension="$ext" ContentType="$mime"/>""")
        }
        append("""<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>""")
    }
    val rootRels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>"""
    val core = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title.ifBlank { "Untitled" })}</dc:title><dc:creator>Onespace</dc:creator></cp:coreProperties>"""

    val out = ByteArrayOutputStream()
    ZipOutputStream(out).use { zip ->
        fun put(path: String, bytes: ByteArray) { zip.putNextEntry(ZipEntry(path)); zip.write(bytes); zip.closeEntry() }
        put("[Content_Types].xml", types.toByteArray())
        put("_rels/.rels", rootRels.toByteArray())
        put("docProps/core.xml", core.toByteArray())
        put("word/document.xml", documentXml.toByteArray())
        put("word/styles.xml", styles.toByteArray())
        put("word/_rels/document.xml.rels", rels.toByteArray())
        media.forEach { (name, img) -> put("word/media/$name", img.bytes) }
    }
    return out.toByteArray()
}

// ------------------------------------------------------------------------------------- HTML

/**
 * The note as styled HTML, the format other apps read when you paste (Gmail, Google Docs, Word,
 * OneNote, Samsung Notes). Pictures are left out: a pasted picture can't come from inside the app.
 */
fun NoteDoc.toHtml(): String {
    val tintCss = "#" + hex(tint)
    fun esc(s: String) = xml(s).replace("\n", "<br>")
    val b = StringBuilder()
    b.append("""<div style="font-family:Roboto,Calibri,Arial,sans-serif;color:#${hex(INK)};font-size:15px;line-height:1.5">""")
    b.append("""<h1 style="font-size:28px;margin:0 0 4px;padding-bottom:6px;border-bottom:3px solid $tintCss">${esc(listOfNotNull(icon, title.ifBlank { "Untitled" }).joinToString(" "))}</h1>""")
    val meta = listOf(path, dateLine).filter { it.isNotBlank() }.joinToString("  ·  ")
    if (meta.isNotEmpty()) b.append("""<p style="color:#${hex(MUTED)};font-size:12px;margin:0 0 16px">${esc(meta)}</p>""")
    fun line(part: DocPart) {
        when (part) {
            is DocPart.Picture -> {}
            is DocPart.Link -> b.append("""<p><a href="${xml(part.url)}" style="color:#1E66D0">${esc(part.label.ifBlank { part.url })}</a></p>""")
            is DocPart.Line -> {
                val mark = "#" + hex(if (part.colored) tint else INK)
                val pad = "margin-left:${part.indent * 24}px"
                val t = esc(part.text)
                when (part.type) {
                    BlockType.H1 -> b.append("""<h2 style="font-size:24px;margin:20px 0 6px;padding-left:10px;border-left:5px solid ${if (part.colored) tintCss else "#" + hex(overWhite(tint, 0.45f))}">$t</h2>""")
                    BlockType.H2 -> b.append("""<h3 style="font-size:20px;margin:16px 0 4px">$t</h3>""")
                    BlockType.H3 -> b.append("""<h4 style="font-size:17px;margin:12px 0 4px;color:${if (part.colored) tintCss else "inherit"}">$t</h4>""")
                    BlockType.BULLET -> b.append("""<p style="margin:2px 0;$pad"><span style="color:$mark">${if (part.indent % 2 == 0) "●" else "○"}</span>&nbsp;&nbsp;$t</p>""")
                    BlockType.NUMBERED -> b.append("""<p style="margin:2px 0;$pad"><b style="color:$mark">${part.number}.</b>&nbsp;&nbsp;$t</p>""")
                    BlockType.TODO -> b.append(
                        """<p style="margin:2px 0;$pad"><span style="color:${if (part.checked) mark else "#" + hex(MUTED)}">${if (part.checked) "☑" else "☐"}</span>&nbsp;&nbsp;""" +
                            (if (part.checked) """<s style="color:#${hex(MUTED)}">$t</s>""" else t) + "</p>",
                    )
                    BlockType.QUOTE -> b.append("""<blockquote style="margin:8px 0;padding-left:12px;border-left:4px solid #${hex(overWhite(if (part.colored) tint else INK, 0.6f))};font-family:Georgia,serif;font-style:italic;font-size:17px">$t</blockquote>""")
                    BlockType.CALLOUT -> b.append("""<div style="margin:8px 0;padding:10px 12px;border-radius:12px;border-left:4px solid $tintCss;background:#${hex(overWhite(tint, 0.13f))}">💡&nbsp;&nbsp;$t</div>""")
                    BlockType.CODE -> b.append("""<pre style="margin:8px 0;padding:12px;border-radius:10px;background:#${hex(CODE_BG)};color:#${hex(CODE_FG)};font-family:Consolas,monospace;font-size:13px;white-space:pre-wrap">${xml(part.text)}</pre>""")
                    BlockType.DIVIDER -> b.append("""<p style="text-align:center;color:#${hex(overWhite(if (part.colored) tint else INK, 0.7f))};letter-spacing:8px">●●●</p>""")
                    BlockType.PAGE -> b.append("""<p style="margin:2px 0"><span style="color:$mark">↳</span> <b>$t</b></p>""")
                    else -> b.append("""<p style="margin:2px 0;$pad">$t</p>""")
                }
            }
        }
    }
    parts.forEach(::line)
    if (extras.any { it is DocPart.Line }) {
        b.append("""<hr style="border:none;border-top:1px solid #DDDAE2;margin:16px 0">""")
        extras.forEach(::line)
    }
    b.append("</div>")
    return b.toString()
}

/** The note as plain text, for apps that don't take formatting. */
fun NoteDoc.toPlainText(): String = buildString {
    appendLine(title.ifBlank { "Untitled" })
    appendLine()
    (parts + extras).forEach { p ->
        when (p) {
            is DocPart.Picture -> {}
            is DocPart.Link -> appendLine(p.url)
            is DocPart.Line -> {
                val pad = "  ".repeat(p.indent)
                appendLine(
                    when (p.type) {
                        BlockType.BULLET -> "$pad• ${p.text}"
                        BlockType.NUMBERED -> "$pad${p.number}. ${p.text}"
                        BlockType.TODO -> "$pad${if (p.checked) "☑" else "☐"} ${p.text}"
                        BlockType.DIVIDER -> "—"
                        else -> pad + p.text
                    },
                )
            }
        }
    }
}.trimEnd()
