package app.onespace.ui.ink

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import app.onespace.data.db.PaperStyle
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** Pen tools, plus the note tools that share the draw toolbar (never stored on strokes). */
enum class InkTool { PEN, HIGHLIGHTER, ERASER, LASSO, TEXT }

@Serializable
data class InkStroke(
    val id: Long,
    val tool: InkTool,
    val color: Long,
    val width: Float,
    /** Packed x, y, pressure triples in page units. */
    val points: FloatArray,
) {
    val count: Int get() = points.size / 3
    fun x(i: Int) = points[i * 3]
    fun y(i: Int) = points[i * 3 + 1]
    fun p(i: Int) = points[i * 3 + 2]

    override fun equals(other: Any?) = other is InkStroke && other.id == id
    override fun hashCode() = id.hashCode()
}

@Serializable
data class InkDocument(val version: Int = 1, val strokes: List<InkStroke> = emptyList())

private val json = Json { ignoreUnknownKeys = true }

fun decodeInk(data: String): List<InkStroke> =
    if (data.isBlank()) emptyList() else runCatching { json.decodeFromString(InkDocument.serializer(), data).strokes }.getOrElse { emptyList() }

fun encodeInk(strokes: List<InkStroke>): String = json.encodeToString(InkDocument.serializer(), InkDocument(strokes = strokes))

/** A stroke with its geometry prepared once, so drawing is cheap. */
class RenderedStroke(val stroke: InkStroke) {
    val color = Color(stroke.color.toInt())
    val path: Path = if (stroke.tool == InkTool.HIGHLIGHTER) centerline(stroke) else outline(stroke)
    val bounds: Rect = computeBounds(stroke)

    /** In dark theme the default black ink is shown as near-white, like OneNote. */
    fun draw(scope: DrawScope, dark: Boolean = false) = with(scope) {
        if (stroke.tool == InkTool.HIGHLIGHTER) {
            drawPath(path, color.copy(alpha = if (dark) 0.45f else 0.32f), style = Stroke(stroke.width, cap = StrokeCap.Round, join = StrokeJoin.Round))
        } else {
            drawPath(path, if (dark && stroke.color == InkColors[0]) DarkInk else color)
        }
    }

    /** True when any segment comes within [radius] of [pt]. */
    fun hits(pt: Offset, radius: Float): Boolean {
        val pad = radius + stroke.width
        if (pt.x < bounds.left - pad || pt.x > bounds.right + pad || pt.y < bounds.top - pad || pt.y > bounds.bottom + pad) return false
        val r = radius + stroke.width / 2
        for (i in 0 until stroke.count) {
            if (hypot(stroke.x(i) - pt.x, stroke.y(i) - pt.y) <= r) return true
            if (i > 0 && segDist(pt, stroke.x(i - 1), stroke.y(i - 1), stroke.x(i), stroke.y(i)) <= r) return true
        }
        return false
    }
}

private fun segDist(p: Offset, ax: Float, ay: Float, bx: Float, by: Float): Float {
    val dx = bx - ax; val dy = by - ay
    val len2 = dx * dx + dy * dy
    if (len2 == 0f) return hypot(p.x - ax, p.y - ay)
    val t = (((p.x - ax) * dx + (p.y - ay) * dy) / len2).coerceIn(0f, 1f)
    return hypot(p.x - (ax + t * dx), p.y - (ay + t * dy))
}

private fun computeBounds(s: InkStroke): Rect {
    if (s.count == 0) return Rect.Zero
    var l = Float.MAX_VALUE; var t = Float.MAX_VALUE; var r = -Float.MAX_VALUE; var b = -Float.MAX_VALUE
    for (i in 0 until s.count) {
        l = min(l, s.x(i)); r = max(r, s.x(i)); t = min(t, s.y(i)); b = max(b, s.y(i))
    }
    return Rect(l, t, r, b)
}

private fun centerline(s: InkStroke): Path {
    val path = Path()
    if (s.count == 0) return path
    path.moveTo(s.x(0), s.y(0))
    if (s.count == 1) { path.lineTo(s.x(0) + 0.1f, s.y(0)); return path }
    for (i in 1 until s.count - 1) {
        val mx = (s.x(i) + s.x(i + 1)) / 2; val my = (s.y(i) + s.y(i + 1)) / 2
        path.quadraticTo(s.x(i), s.y(i), mx, my)
    }
    path.lineTo(s.x(s.count - 1), s.y(s.count - 1))
    return path
}

/** Pressure-sensitive filled outline with round caps, similar to a fountain pen. */
private fun outline(s: InkStroke): Path {
    val path = Path()
    val n = s.count
    if (n == 0) return path
    fun radius(i: Int) = (s.width / 2f) * (0.35f + 0.65f * s.p(i).coerceIn(0f, 1f))
    if (n == 1) {
        val r = radius(0)
        path.addOval(Rect(s.x(0) - r, s.y(0) - r, s.x(0) + r, s.y(0) + r))
        return path
    }
    val lx = FloatArray(n); val ly = FloatArray(n); val rx = FloatArray(n); val ry = FloatArray(n)
    for (i in 0 until n) {
        val a = (i - 1).coerceAtLeast(0); val b = (i + 1).coerceAtMost(n - 1)
        var dx = s.x(b) - s.x(a); var dy = s.y(b) - s.y(a)
        val len = hypot(dx, dy).takeIf { it > 0.0001f } ?: 1f
        dx /= len; dy /= len
        val r = radius(i)
        lx[i] = s.x(i) - dy * r; ly[i] = s.y(i) + dx * r
        rx[i] = s.x(i) + dy * r; ry[i] = s.y(i) - dx * r
    }
    path.moveTo(lx[0], ly[0])
    for (i in 1 until n - 1) path.quadraticTo(lx[i], ly[i], (lx[i] + lx[i + 1]) / 2, (ly[i] + ly[i + 1]) / 2)
    path.lineTo(lx[n - 1], ly[n - 1])
    path.lineTo(rx[n - 1], ry[n - 1])
    for (i in n - 2 downTo 1) path.quadraticTo(rx[i], ry[i], (rx[i] + rx[i - 1]) / 2, (ry[i] + ry[i - 1]) / 2)
    path.lineTo(rx[0], ry[0])
    path.close()
    val r0 = radius(0); val r1 = radius(n - 1)
    path.addOval(Rect(s.x(0) - r0, s.y(0) - r0, s.x(0) + r0, s.y(0) + r0))
    path.addOval(Rect(s.x(n - 1) - r1, s.y(n - 1) - r1, s.x(n - 1) + r1, s.y(n - 1) + r1))
    return path
}

/** Draws note paper in dp units across [width] x [height]. Lines adapt to light and dark themes. */
fun DrawScope.drawNotePaper(style: PaperStyle, width: Float, height: Float, line: Color) {
    when (style) {
        PaperStyle.BLANK -> Unit
        PaperStyle.RULED -> {
            var y = 120f
            while (y < height) { drawLine(line, Offset(0f, y), Offset(width, y), 0.8f); y += 32f }
        }
        PaperStyle.GRID -> {
            var x = 24f
            while (x < width) { drawLine(line.copy(alpha = line.alpha * 0.7f), Offset(x, 0f), Offset(x, height), 0.6f); x += 24f }
            var y = 24f
            while (y < height) { drawLine(line.copy(alpha = line.alpha * 0.7f), Offset(0f, y), Offset(width, y), 0.6f); y += 24f }
        }
        PaperStyle.DOTS -> {
            var y = 24f
            while (y < height) {
                var x = 24f
                while (x < width) { drawCircle(line, 1.2f, Offset(x, y)); x += 24f }
                y += 24f
            }
        }
    }
}

private val DarkInk = Color(0xFFECECF2)

/** Ink palette: ARGB longs stored in strokes. */
val InkColors = listOf(
    0xFF1D1D24, 0xFF2F5BD3, 0xFFD93A3A, 0xFF1F9D57, 0xFF8A3FD1, 0xFFF08C00, 0xFF8E6E53, 0xFFE6007A,
)
val HighlighterColors = listOf(0xFFFFE135, 0xFF7CF07C, 0xFF66D9FF, 0xFFFF8AD8, 0xFFFFA94D)
/** Widths in dp. */
val PenWidths = listOf(1.6f, 2.6f, 4f, 6.5f)
val HighlighterWidths = listOf(10f, 16f, 24f)

fun PaperStyle.label() = when (this) {
    PaperStyle.BLANK -> "Blank"
    PaperStyle.RULED -> "Ruled"
    PaperStyle.GRID -> "Grid"
    PaperStyle.DOTS -> "Dotted"
}

/** Ray-casting point-in-polygon test. */
fun pointInPolygon(p: Offset, poly: List<Offset>): Boolean {
    var inside = false
    var j = poly.lastIndex
    for (i in poly.indices) {
        val a = poly[i]; val b = poly[j]
        if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
        j = i
    }
    return inside
}

/** A copy of [s] shifted by [dx], [dy]. */
fun translated(s: InkStroke, dx: Float, dy: Float): InkStroke {
    val pts = s.points.copyOf()
    var i = 0
    while (i + 1 < pts.size) { pts[i] += dx; pts[i + 1] += dy; i += 3 }
    return s.copy(points = pts)
}
