package app.onespace.data.transfer.onenote

import app.onespace.data.transfer.markdown.MdBlock
import app.onespace.data.db.BlockType
import app.onespace.data.links.normalizeUrl
import app.onespace.data.transfer.html.parseHtml
import app.onespace.ui.ink.InkStroke
import app.onespace.ui.ink.InkTool

/**
 * A picture on a OneNote page, with its spot on the page when OneNote gave one (CSS pixels). A
 * picture that flows inside a positioned box (rather than having a spot of its own) has the box's
 * spot and the box's number in [flow]; pictures in the same box go one under another.
 */
data class OnImage(val url: String, val x: Float?, val y: Float?, val width: Float?, val height: Float?, val flow: Int? = null)

data class OnConverted(val blocks: List<MdBlock>, val images: List<OnImage>)

/**
 * Turns the HTML that Microsoft Graph returns for a OneNote page into Onespace blocks. Outlines,
 * headings, lists, to-do tags and tables become blocks; pictures are collected with their position.
 */
fun convertOneNoteHtml(html: String): OnConverted {
    val body = Regex("<body[^>]*>(.*)</body>", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)).find(html)?.groupValues?.get(1) ?: html
    val images = mutableListOf<OnImage>()
    // OneNote places "outlines" (boxes of text and pictures) at a spot on the page, and things
    // inside a box flow down from its top. To put a picture where it really is, and so under any
    // handwriting drawn on it, follow the flow: each line of text and each picture moves a cursor
    // down. Text height is estimated from the font size and the box's width.
    class Box(val n: Int, val x: Float, val y: Float, val width: Float) {
        var cursor = 0f
        var chars = 0
        var pictureInLine = false
        /** True right after a line ends, so closing an outer block (a list item around a paragraph) adds nothing. */
        var justEnded = false
        var font = DEFAULT_FONT_PX

        fun endLine(empty: Boolean) {
            val perLine = (width / (font * 0.5f)).coerceAtLeast(8f)
            when {
                chars > 0 -> cursor += kotlin.math.ceil(chars / perLine).coerceAtLeast(1f) * font * LINE
                pictureInLine || justEnded -> Unit
                empty -> cursor += font * LINE
            }
            chars = 0; pictureInLine = false; justEnded = true
        }
    }
    val stack = ArrayDeque<Box?>()
    var boxes = 0
    var last = 0
    val space = Regex("\\s+")
    Regex("""<(/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>""").findAll(body).forEach { m ->
        stack.lastOrNull()?.let { b -> b.chars += decodeEntities(body.substring(last, m.range.first)).replace("&nbsp;", " ").replace(space, " ").trim().length }
        last = m.range.last + 1
        val close = m.groupValues[1] == "/"
        val name = m.groupValues[2].lowercase()
        val attrs = m.groupValues[3]
        val box = stack.lastOrNull()
        when (name) {
            "div" -> if (close) stack.removeLastOrNull() else stack.addLast(
                position(attrs)?.let { Box(boxes++, it.first, it.second, cssPx(attr(attrs, "style").orEmpty(), "width") ?: 624f) } ?: box
            )
            "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr" -> if (box != null) {
                if (close) box.endLine(empty = true)
                else {
                    if (box.chars > 0) box.endLine(empty = false) // text before a nested block
                    box.justEnded = false
                    box.font = fontPx(attr(attrs, "style").orEmpty()) ?: HEADING_PX[name] ?: DEFAULT_FONT_PX
                }
            }
            "br" -> box?.endLine(empty = true)
            "img" -> {
                val src = attr(attrs, "data-fullres-src") ?: attr(attrs, "src") ?: return@forEach
                val own = position(attrs)
                val style = attr(attrs, "style").orEmpty()
                val w = attr(attrs, "width")?.toFloatOrNull() ?: cssPx(style, "width")
                val h = attr(attrs, "height")?.toFloatOrNull() ?: cssPx(style, "height")
                val flowBox = if (own == null) box else null
                var y = own?.second
                if (flowBox != null) {
                    if (flowBox.chars > 0) flowBox.endLine(empty = false) // a picture after text starts below it
                    y = flowBox.y + flowBox.cursor
                    flowBox.cursor += (h ?: w?.let { it * 0.75f } ?: 240f) + 2f
                    flowBox.pictureInLine = true
                }
                images += OnImage(decodeEntities(src), own?.first ?: flowBox?.x, y, w, h, flow = flowBox?.n)
            }
        }
    }
    val blocks = parseHtml(body.replace(Regex("<img[^>]*>", RegexOption.IGNORE_CASE), ""))
        .filterNot { it.text.isBlank() }
        // A line that's only a web address becomes a link card.
        .map { b -> if (b.type == BlockType.PARAGRAPH && b.text.startsWith("http", true)) normalizeUrl(b.text)?.let { MdBlock(BlockType.LINK, it) } ?: b else b }
    return OnConverted(blocks, images)
}

private fun attr(attrs: String, name: String): String? =
    Regex("""\b$name\s*=\s*"([^"]*)"""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1)
        ?: Regex("""\b$name\s*=\s*'([^']*)'""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1)

private fun position(attrs: String): Pair<Float, Float>? {
    val style = attr(attrs, "style") ?: return null
    if (!style.contains("absolute", ignoreCase = true)) return null
    val left = Regex("""left\s*:\s*(-?[\d.]+)px""", RegexOption.IGNORE_CASE).find(style)?.groupValues?.get(1)?.toFloatOrNull() ?: 0f
    val top = Regex("""top\s*:\s*(-?[\d.]+)px""", RegexOption.IGNORE_CASE).find(style)?.groupValues?.get(1)?.toFloatOrNull() ?: 0f
    return left to top
}

private const val DEFAULT_FONT_PX = 11f * 96f / 72f // OneNote's Calibri 11
private const val LINE = 1.22f
private val HEADING_PX = mapOf("h1" to 16f, "h2" to 14f, "h3" to 12f, "h4" to 12f, "h5" to 11f, "h6" to 11f).mapValues { it.value * 96f / 72f }

/** A font-size in a style, in CSS pixels (OneNote writes points). */
private fun fontPx(style: String): Float? {
    val m = Regex("""font-size\s*:\s*([\d.]+)(pt|px)""", RegexOption.IGNORE_CASE).find(style) ?: return null
    val v = m.groupValues[1].toFloatOrNull() ?: return null
    return if (m.groupValues[2].equals("pt", true)) v * 96f / 72f else v
}

private fun cssPx(style: String, name: String): Float? =
    Regex("""(?<![-\w])$name\s*:\s*([\d.]+)px""", RegexOption.IGNORE_CASE).find(style)?.groupValues?.get(1)?.toFloatOrNull()

private fun decodeEntities(s: String) = s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")

// ---------------------------------------------------------------- Handwriting (InkML)

/**
 * Reads OneNote's InkML into Onespace strokes, in CSS pixels on the page (the same space as the
 * page's HTML positions). Supports the InkML value encodings: explicit, first and second differences.
 */
fun parseInkMl(xml: String): List<InkStroke> {
    val channelBlock = Regex("""<(?:inkml:)?traceFormat[^>]*>(.*?)</(?:inkml:)?traceFormat>""", RegexOption.DOT_MATCHES_ALL).find(xml)?.groupValues?.get(1).orEmpty()
    val channels = Regex("""<(?:inkml:)?channel\b([^>]*)/?>""").findAll(channelBlock).map { m ->
        Channel(attr(m.groupValues[1], "name").orEmpty().uppercase(), attr(m.groupValues[1], "units").orEmpty().lowercase(), attr(m.groupValues[1], "max")?.toFloatOrNull())
    }.toList().ifEmpty { listOf(Channel("X", "himetric", null), Channel("Y", "himetric", null)) }
    val xi = channels.indexOfFirst { it.name == "X" }.takeIf { it >= 0 } ?: 0
    val yi = channels.indexOfFirst { it.name == "Y" }.takeIf { it >= 0 } ?: 1
    val fi = channels.indexOfFirst { it.name == "F" }
    val scaleX = toPixels(channels.getOrNull(xi)?.units)
    val scaleY = toPixels(channels.getOrNull(yi)?.units)
    val maxF = channels.getOrNull(fi)?.max ?: 32767f

    val brushes = Regex("""<(?:inkml:)?brush\b[^>]*xml:id="([^"]+)"[^>]*>(.*?)</(?:inkml:)?brush>""", RegexOption.DOT_MATCHES_ALL).findAll(xml).associate { m ->
        val props = Regex("""<(?:inkml:)?brushProperty\b([^>]*)/?>""").findAll(m.groupValues[2]).associate { p ->
            attr(p.groupValues[1], "name").orEmpty().lowercase() to (attr(p.groupValues[1], "value").orEmpty() to attr(p.groupValues[1], "units"))
        }
        m.groupValues[1] to props
    }

    var id = System.nanoTime()
    return Regex("""<(?:inkml:)?trace\b([^>]*)>(.*?)</(?:inkml:)?trace>""", RegexOption.DOT_MATCHES_ALL).findAll(xml).mapNotNull { m ->
        val brush = attr(m.groupValues[1], "brushRef")?.removePrefix("#")?.let { brushes[it] }.orEmpty()
        val values = decodeTrace(m.groupValues[2], channels.size)
        if (values.isEmpty()) return@mapNotNull null
        val pts = FloatArray(values.size * 3)
        values.forEachIndexed { i, v ->
            pts[i * 3] = (v.getOrElse(xi) { 0f }) * scaleX
            pts[i * 3 + 1] = (v.getOrElse(yi) { 0f }) * scaleY
            pts[i * 3 + 2] = if (fi >= 0) (v.getOrElse(fi) { maxF / 2 } / maxF).coerceIn(0.05f, 1f) else 0.5f
        }
        val (widthValue, widthUnits) = brush["width"] ?: ("" to null)
        val width = (widthValue.toFloatOrNull()?.let { it * toPixels(widthUnits ?: "himetric") } ?: 2f).coerceIn(0.8f, 40f)
        val transparency = brush["transparency"]?.first?.toFloatOrNull() ?: 0f
        val highlighter = transparency > 0f || brush["tip"]?.first.equals("rectangle", ignoreCase = true)
        InkStroke(id++, if (highlighter) InkTool.HIGHLIGHTER else InkTool.PEN, parseColor(brush["color"]?.first), width, pts)
    }.toList()
}

private data class Channel(val name: String, val units: String, val max: Float?)

/** Size of one unit in CSS pixels (96 per inch). */
private fun toPixels(units: String?): Float = when (units?.lowercase()) {
    "himetric", "", null -> 96f / 2540f
    "cm" -> 96f / 2.54f
    "mm" -> 96f / 25.4f
    "in" -> 96f
    "pt" -> 96f / 72f
    "px", "dev" -> 1f
    else -> 96f / 2540f
}

private fun parseColor(hex: String?): Long {
    val h = hex?.removePrefix("#")?.takeIf { it.length == 6 } ?: return 0xFF000000L
    return 0xFF000000L or (h.toLongOrNull(16) ?: 0L)
}

/**
 * Decodes an InkML trace: points are separated by commas; each value may be prefixed with `!`
 * (explicit), `'` (difference from the last point) or `"` (difference of differences), and the
 * mode sticks for that channel until it changes.
 */
fun decodeTrace(trace: String, channelCount: Int): List<FloatArray> {
    val out = mutableListOf<FloatArray>()
    val mode = CharArray(channelCount) { '!' }
    val last = FloatArray(channelCount)
    val velocity = FloatArray(channelCount)
    val token = Regex("""([!'"])?\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)""")
    trace.split(',').forEach { raw ->
        val point = raw.trim()
        if (point.isEmpty()) return@forEach
        val v = FloatArray(channelCount)
        var c = 0
        token.findAll(point).forEach { t ->
            if (c >= channelCount) return@forEach
            t.groupValues[1].firstOrNull()?.let { mode[c] = it }
            val n = t.groupValues[2].toFloatOrNull() ?: 0f
            when (mode[c]) {
                '\'' -> { velocity[c] = n; v[c] = last[c] + n }
                '"' -> { velocity[c] += n; v[c] = last[c] + velocity[c] }
                else -> { velocity[c] = n - last[c]; v[c] = n }
            }
            c++
        }
        if (c == 0) return@forEach
        for (i in c until channelCount) v[i] = last[i]
        if (out.isEmpty()) for (i in 0 until channelCount) velocity[i] = 0f
        v.copyInto(last)
        out += v
    }
    return out
}

/**
 * Moves a stroke by ([dx], [dy]) and makes it smaller to store: points closer than [minGap] to the
 * last kept point are dropped (OneNote records far more than the eye can see) and positions are
 * rounded to a tenth of a unit. The first and last points are always kept.
 */
fun InkStroke.compacted(dx: Float = 0f, dy: Float = 0f, minGap: Float = 0.6f): InkStroke {
    if (count == 0) return this
    val out = FloatArray(points.size)
    var n = 0
    fun keep(i: Int) {
        out[n * 3] = Math.round((x(i) + dx) * 10f) / 10f
        out[n * 3 + 1] = Math.round((y(i) + dy) * 10f) / 10f
        out[n * 3 + 2] = Math.round(p(i) * 100f) / 100f
        n++
    }
    keep(0)
    var lx = x(0); var ly = y(0)
    for (i in 1 until count) {
        val last = i == count - 1
        if (last || kotlin.math.hypot(x(i) - lx, y(i) - ly) >= minGap) {
            keep(i); lx = x(i); ly = y(i)
        }
    }
    return copy(points = out.copyOf(n * 3))
}
