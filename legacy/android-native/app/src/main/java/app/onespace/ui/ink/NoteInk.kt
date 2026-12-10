package app.onespace.ui.ink

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Redo
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.AutoFixNormal
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material.icons.rounded.Highlight
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Gesture
import androidx.compose.material.icons.rounded.Spellcheck
import androidx.compose.material.icons.rounded.TextFields
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isPrimaryPressed
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp

private sealed interface InkAction {
    data class Add(val stroke: RenderedStroke) : InkAction
    data class Remove(val removed: List<Pair<Int, RenderedStroke>>) : InkAction
    data class Move(val ids: Set<Long>, val dx: Float, val dy: Float) : InkAction
}

/** Handwriting state for one note: strokes in dp units, tools, and undo history. */
class NoteInk(private val onChanged: () -> Unit) {
    val strokes = mutableStateListOf<RenderedStroke>()
    var live by mutableStateOf<RenderedStroke?>(null)
    var eraserAt by mutableStateOf<Offset?>(null)

    /** Lasso: the loop being drawn, the strokes it caught, and how far they're being dragged. */
    var lasso by mutableStateOf<List<Offset>?>(null)
    var selection by mutableStateOf<Set<Long>>(emptySet()); private set
    var dragOffset by mutableStateOf(Offset.Zero)

    private var toolState by mutableStateOf(InkTool.PEN)
    var tool: InkTool
        get() = toolState
        set(value) { if (value != InkTool.LASSO) clearSelection(); toolState = value }
    var penColor by mutableStateOf(InkColors[0])
    var highlighterColor by mutableStateOf(HighlighterColors[0])
    var penWidth by mutableStateOf(PenWidths[1])
    var highlighterWidth by mutableStateOf(HighlighterWidths[1])

    private val undo = ArrayDeque<InkAction>()
    private val redo = ArrayDeque<InkAction>()
    var canUndo by mutableStateOf(false); private set
    var canRedo by mutableStateOf(false); private set
    private var nextId = System.currentTimeMillis()

    /** Lowest point of any ink, in dp, so the page can keep growing below it. */
    val bottom: Float get() = strokes.maxOfOrNull { it.bounds.bottom } ?: 0f

    /** Right edge of any ink, in dp, so a wide page (from OneNote, say) can scroll sideways to it. */
    val right: Float get() = strokes.maxOfOrNull { it.bounds.right } ?: 0f

    fun load(list: List<InkStroke>) {
        strokes.clear(); strokes.addAll(list.map(::RenderedStroke))
        nextId = (list.maxOfOrNull { it.id } ?: nextId) + 1
        undo.clear(); redo.clear(); sync()
    }

    fun snapshot(): List<InkStroke> = strokes.map { it.stroke }
    fun newId() = nextId++
    private fun sync() { canUndo = undo.isNotEmpty(); canRedo = redo.isNotEmpty() }

    private fun record(a: InkAction) {
        undo.addLast(a); if (undo.size > 300) undo.removeFirst()
        redo.clear(); sync(); onChanged()
    }

    fun add(s: InkStroke) { val r = RenderedStroke(s); strokes.add(r); record(InkAction.Add(r)) }

    fun eraseAt(p: Offset, radius: Float, batch: MutableList<Pair<Int, RenderedStroke>>) {
        var i = strokes.size - 1
        while (i >= 0) {
            val s = strokes[i]
            if (s.hits(p, radius)) { batch += i to s; strokes.removeAt(i) }
            i--
        }
    }

    fun commitErase(batch: List<Pair<Int, RenderedStroke>>) { if (batch.isNotEmpty()) record(InkAction.Remove(batch)) }

    fun restore(batch: List<Pair<Int, RenderedStroke>>) =
        batch.reversed().forEach { (i, s) -> strokes.add(i.coerceAtMost(strokes.size), s) }

    private fun removeIds(ids: Set<Long>) = strokes.removeAll { it.stroke.id in ids }

    private fun shift(ids: Set<Long>, dx: Float, dy: Float) {
        for (i in strokes.indices) {
            val s = strokes[i]
            if (s.stroke.id in ids) strokes[i] = RenderedStroke(translated(s.stroke, dx, dy))
        }
    }

    fun undo() {
        val a = undo.removeLastOrNull() ?: return
        clearSelection()
        when (a) {
            is InkAction.Add -> removeIds(setOf(a.stroke.stroke.id))
            is InkAction.Remove -> restore(a.removed)
            is InkAction.Move -> shift(a.ids, -a.dx, -a.dy)
        }
        redo.addLast(a); sync(); onChanged()
    }

    fun redo() {
        val a = redo.removeLastOrNull() ?: return
        clearSelection()
        when (a) {
            is InkAction.Add -> strokes.add(a.stroke)
            is InkAction.Remove -> removeIds(a.removed.map { it.second.stroke.id }.toSet())
            is InkAction.Move -> shift(a.ids, a.dx, a.dy)
        }
        undo.addLast(a); sync(); onChanged()
    }

    // ---------- Lasso selection ----------

    /** Bounds of the selected strokes, including any drag in progress. */
    val selectionBounds: androidx.compose.ui.geometry.Rect?
        get() {
            if (selection.isEmpty()) return null
            val sel = strokes.filter { it.stroke.id in selection }
            if (sel.isEmpty()) return null
            val pad = 8f
            return androidx.compose.ui.geometry.Rect(
                sel.minOf { it.bounds.left } - pad, sel.minOf { it.bounds.top } - pad,
                sel.maxOf { it.bounds.right } + pad, sel.maxOf { it.bounds.bottom } + pad,
            ).translate(dragOffset)
        }

    /** Selects strokes with most of their points inside the loop. */
    fun selectIn(loop: List<Offset>) {
        if (loop.size < 3) { clearSelection(); return }
        selection = strokes.filter { r ->
            val n = r.stroke.count
            if (n == 0) return@filter false
            val step = (n / 24).coerceAtLeast(1)
            var hits = 0; var total = 0
            var i = 0
            while (i < n) { total++; if (pointInPolygon(Offset(r.stroke.x(i), r.stroke.y(i)), loop)) hits++; i += step }
            hits * 2 > total
        }.map { it.stroke.id }.toSet()
    }

    fun clearSelection() { selection = emptySet(); dragOffset = Offset.Zero; lasso = null }

    fun commitMove() {
        val d = dragOffset
        dragOffset = Offset.Zero
        if (selection.isEmpty() || (d.x == 0f && d.y == 0f)) return
        shift(selection, d.x, d.y)
        record(InkAction.Move(selection, d.x, d.y))
    }

    fun deleteSelection() {
        if (selection.isEmpty()) return
        val batch = strokes.mapIndexedNotNull { i, s -> if (s.stroke.id in selection) i to s else null }.reversed()
        removeIds(selection)
        selection = emptySet(); dragOffset = Offset.Zero
        record(InkAction.Remove(batch))
    }

    /** Removes the given strokes as one undo step (after they've been turned into text, say). */
    fun removeStrokes(ids: Set<Long>) {
        if (ids.isEmpty()) return
        val batch = strokes.mapIndexedNotNull { i, s -> if (s.stroke.id in ids) i to s else null }.reversed()
        if (batch.isEmpty()) return
        removeIds(ids)
        selection = selection - ids; if (selection.isEmpty()) dragOffset = Offset.Zero
        record(InkAction.Remove(batch))
    }

    /**
     * Moves strokes up or down by [delta] (dp; 0 leaves one where it is), when the text or pictures
     * they were written on move. It isn't an undo step: undoing the edit moves them back.
     */
    fun reflow(delta: (RenderedStroke) -> Float) {
        var any = false
        for (i in strokes.indices) {
            val d = delta(strokes[i])
            if (kotlin.math.abs(d) > 0.01f) { strokes[i] = RenderedStroke(translated(strokes[i].stroke, 0f, d)); any = true }
        }
        if (any) onChanged()
    }

    fun clear() {
        if (strokes.isEmpty()) return
        clearSelection()
        val batch = strokes.mapIndexed { i, s -> i to s }.reversed()
        strokes.clear()
        record(InkAction.Remove(batch))
    }
}

private class FloatBuf {
    var data = FloatArray(384); var size = 0
    fun add(a: Float, b: Float, c: Float) {
        if (size + 3 > data.size) data = data.copyOf(data.size * 2)
        data[size++] = a; data[size++] = b; data[size++] = c
    }
    fun snapshot() = data.copyOf(size)
}

/**
 * Ink input for a scrolling note. Attach to a container that does NOT scroll; positions are mapped
 * into note content coordinates using [scroll]. The stylus always writes; fingers write only in
 * [drawMode] with [fingerDrawing] on. Two fingers always scroll.
 */
fun Modifier.noteInkInput(
    ink: NoteInk,
    scroll: ScrollState,
    hScroll: ScrollState,
    density: Float,
    zoom: () -> Float,
    drawMode: () -> Boolean,
    fingerDrawing: () -> Boolean,
    onDown: (Offset) -> Unit = {},
    hitItem: (Offset) -> Boolean = { false },
    onPlaceText: (Offset) -> Unit = {},
    /** Where writing may start, in content units: the page's header above it takes no ink. */
    writableFrom: () -> Float = { 0f },
): Modifier = pointerInput(ink, scroll, hScroll, density) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        fun toContent(p: Offset): Offset {
            val scale = density * zoom()
            return Offset((p.x + hScroll.value) / scale, (p.y + scroll.value) / scale)
        }
        onDown(toContent(down.position))
        val stylus = down.type == PointerType.Stylus || down.type == PointerType.Eraser
        val draws = stylus || (drawMode() && fingerDrawing())
        val pans = !draws && drawMode()
        if (!draws && !pans) return@awaitEachGesture // typing mode: let the note handle it

        // The S Pen side button (and similar stylus buttons) erases while held, like the eraser end.
        val stylusButton = stylus && currentEvent.buttons.let { it.isPrimaryPressed || it.isSecondaryPressed }
        var tool = if (down.type == PointerType.Eraser || stylusButton) InkTool.ERASER else ink.tool
        // Outside draw mode a stylus always writes, whatever note tool was last picked.
        if (!drawMode() && (tool == InkTool.LASSO || tool == InkTool.TEXT)) tool = InkTool.PEN
        // No writing on the page's header: a pen touch there works like a finger tap (the eraser still erases).
        val top = writableFrom()
        if (draws && tool != InkTool.ERASER && toContent(down.position).y < top) {
            if (stylus || !drawMode()) return@awaitEachGesture
            // Draw mode, finger on the header: let it scroll instead.
        }
        val inHeader = draws && tool != InkTool.ERASER && toContent(down.position).y < top

        var panning = pans || inHeader
        if (draws && !inHeader && tool == InkTool.TEXT) {
            // Tap empty space to drop a text box; tapping a box edits it; dragging scrolls.
            if (hitItem(toContent(down.position))) return@awaitEachGesture
            down.consume()
            var moved = false
            var last = down.position
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                if ((c.position - down.position).getDistance() > viewConfiguration.touchSlop) moved = true
                if (moved) { scroll.dispatchRawDelta(last.y - c.position.y); hScroll.dispatchRawDelta(last.x - c.position.x) }
                last = c.position
                ev.changes.forEach { it.consume() }
                if (!c.pressed) break
            }
            if (!moved) onPlaceText(toContent(down.position))
            return@awaitEachGesture
        }
        if (draws && !inHeader && tool == InkTool.LASSO) {
            val start = toContent(down.position)
            val dragging = ink.selectionBounds?.inflate(12f)?.contains(start) == true
            if (!dragging) { ink.clearSelection(); ink.lasso = listOf(start) }
            down.consume()
            var aborted = false
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                if (!stylus && ev.changes.count { it.pressed } > 1) { aborted = true; break }
                val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                ev.changes.forEach { it.consume() }
                if (!c.pressed) break
                val p = toContent(c.position)
                if (dragging) ink.dragOffset = p - start
                else {
                    val loop = ink.lasso.orEmpty()
                    if (loop.isEmpty() || (loop.last() - p).getDistance() > 2f) ink.lasso = loop + p
                }
            }
            if (aborted) {
                ink.dragOffset = Offset.Zero; ink.lasso = null
                panning = true
            } else {
                if (dragging) ink.commitMove() else { ink.selectIn(ink.lasso.orEmpty()); ink.lasso = null }
                return@awaitEachGesture
            }
        }
        if (draws && !panning) {
            val color = if (tool == InkTool.HIGHLIGHTER) ink.highlighterColor else ink.penColor
            val width = if (tool == InkTool.HIGHLIGHTER) ink.highlighterWidth else ink.penWidth
            val id = ink.newId()
            val buf = FloatBuf()
            val erased = mutableListOf<Pair<Int, RenderedStroke>>()
            var smooth = toContent(down.position)
            var lastTime = down.uptimeMillis
            var sim = 0.75f

            fun add(screen: Offset, raw: Float, time: Long) {
                val p = toContent(screen).let { if (tool != InkTool.ERASER && it.y < top) it.copy(y = top) else it }
                if (tool == InkTool.ERASER) {
                    ink.eraserAt = p; ink.eraseAt(p, 10f, erased); return
                }
                val next = if (buf.size == 0) p else smooth + (p - smooth) * 0.6f
                val dist = (next - smooth).getDistance()
                if (buf.size > 0 && dist < 0.35f) return
                val pressure = if (stylus) raw.coerceIn(0.05f, 1f) else {
                    val speed = dist / (time - lastTime).coerceAtLeast(1).toFloat()
                    val target = (1.05f - speed * 0.9f).coerceIn(0.35f, 1f)
                    sim += (target - sim) * 0.3f; sim
                }
                smooth = next; lastTime = time
                buf.add(next.x, next.y, pressure)
                ink.live = RenderedStroke(InkStroke(id, tool, color, width, buf.snapshot()))
            }

            add(down.position, down.pressure, down.uptimeMillis)
            down.consume()
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                if (!stylus && ev.changes.count { it.pressed } > 1) {
                    ink.restore(erased); erased.clear()
                    ink.live = null; ink.eraserAt = null
                    panning = true
                    break
                }
                val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                c.historical.forEach { h -> add(h.position, c.pressure, h.uptimeMillis) }
                if (c.pressed) add(c.position, c.pressure, c.uptimeMillis)
                ev.changes.forEach { it.consume() }
                if (!c.pressed) break
            }
            if (!panning) {
                if (tool == InkTool.ERASER) ink.commitErase(erased.toList())
                else if (buf.size > 0) ink.add(InkStroke(id, tool, color, width, buf.snapshot()))
                ink.live = null; ink.eraserAt = null
                return@awaitEachGesture
            }
        }
        if (panning) {
            // Manual scrolling while in draw mode (screen coordinates stay stable here).
            var last: Offset? = null
            do {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val centroid = ev.calculateCentroid(useCurrent = true)
                // Two fingers pinch-zoom and pan (handled by the page); one finger pans here.
                if (ev.changes.count { it.pressed } > 1) last = null
                else if (centroid != Offset.Unspecified) {
                    last?.let { scroll.dispatchRawDelta(it.y - centroid.y); hScroll.dispatchRawDelta(it.x - centroid.x) }
                    last = centroid
                }
                ev.changes.forEach { it.consume() }
            } while (ev.changes.any { it.pressed })
        }
    }
}

@Composable
fun InkToolbar(ink: NoteInk, onPickImage: () -> Unit, onToText: (Set<Long>) -> Unit, modifier: Modifier = Modifier) {
    var expanded by remember { mutableStateOf(false) }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    AnimatedVisibility(ink.selection.isNotEmpty(), enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
        Surface(
            shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.inverseSurface,
            modifier = Modifier.padding(bottom = 10.dp).shadow(8.dp, RoundedCornerShape(20.dp)),
        ) {
            Row(Modifier.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                val n = ink.selection.size
                androidx.compose.material3.Text(
                    "$n stroke${if (n == 1) "" else "s"} selected · drag to move",
                    style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.inverseOnSurface,
                )
                IconButton(onClick = { onToText(ink.selection) }) {
                    Icon(Icons.Rounded.Spellcheck, "Turn into text", tint = MaterialTheme.colorScheme.inverseOnSurface)
                }
                IconButton(onClick = ink::deleteSelection) {
                    Icon(Icons.Rounded.DeleteOutline, "Delete selection", tint = MaterialTheme.colorScheme.inverseOnSurface)
                }
                IconButton(onClick = ink::clearSelection) {
                    Icon(Icons.Rounded.Close, "Clear selection", tint = MaterialTheme.colorScheme.inverseOnSurface)
                }
            }
        }
    }
    Surface(
        shape = RoundedCornerShape(28.dp),
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        modifier = Modifier.shadow(12.dp, RoundedCornerShape(28.dp)),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            AnimatedVisibility(expanded && (ink.tool == InkTool.PEN || ink.tool == InkTool.HIGHLIGHTER), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    val hl = ink.tool == InkTool.HIGHLIGHTER
                    val colors = if (hl) HighlighterColors else InkColors
                    val selected = if (hl) ink.highlighterColor else ink.penColor
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        colors.forEach { c ->
                            Box(
                                Modifier.size(30.dp).clip(CircleShape)
                                    .border(2.dp, if (c == selected) MaterialTheme.colorScheme.primary else Color.Transparent, CircleShape)
                                    .padding(4.dp).clip(CircleShape).background(Color(c.toInt()))
                                    .clickable { if (hl) ink.highlighterColor = c else ink.penColor = c },
                            )
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    val widths = if (hl) HighlighterWidths else PenWidths
                    val selW = if (hl) ink.highlighterWidth else ink.penWidth
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        widths.forEachIndexed { i, w ->
                            Box(
                                Modifier.size(38.dp).clip(CircleShape)
                                    .background(if (w == selW) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                                    .clickable { if (hl) ink.highlighterWidth = w else ink.penWidth = w },
                                contentAlignment = Alignment.Center,
                            ) { Box(Modifier.size((5 + i * 5).dp).clip(CircleShape).background(MaterialTheme.colorScheme.onSurface)) }
                        }
                    }
                }
            }
            Row(
                Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ToolButton(Icons.Rounded.Draw, "Pen", ink.tool == InkTool.PEN) {
                    if (ink.tool == InkTool.PEN) expanded = !expanded else ink.tool = InkTool.PEN
                }
                ToolButton(Icons.Rounded.Highlight, "Highlighter", ink.tool == InkTool.HIGHLIGHTER) {
                    if (ink.tool == InkTool.HIGHLIGHTER) expanded = !expanded else ink.tool = InkTool.HIGHLIGHTER
                }
                ToolButton(Icons.Rounded.AutoFixNormal, "Eraser", ink.tool == InkTool.ERASER) { ink.tool = InkTool.ERASER; expanded = false }
                ToolButton(Icons.Rounded.Gesture, "Lasso select", ink.tool == InkTool.LASSO) { ink.tool = InkTool.LASSO; expanded = false }
                ToolButton(Icons.Rounded.TextFields, "Text box", ink.tool == InkTool.TEXT) { ink.tool = InkTool.TEXT; expanded = false }
                ToolButton(Icons.Rounded.AddPhotoAlternate, "Add picture", false) { expanded = false; onPickImage() }
                // Handwriting to text: the lassoed strokes, or all the writing on the note.
                ToolButton(Icons.Rounded.Spellcheck, "Handwriting to text", false) {
                    expanded = false
                    val ids = ink.selection.ifEmpty { ink.strokes.filter { it.stroke.tool == InkTool.PEN }.map { it.stroke.id }.toSet() }
                    if (ids.isNotEmpty()) onToText(ids)
                }
                val current = if (ink.tool == InkTool.HIGHLIGHTER) ink.highlighterColor else ink.penColor
                Box(
                    Modifier.padding(horizontal = 4.dp).size(26.dp).clip(CircleShape)
                        .background(Color(current.toInt()))
                        .border(2.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape)
                        .clickable {
                            if (ink.tool != InkTool.PEN && ink.tool != InkTool.HIGHLIGHTER) ink.tool = InkTool.PEN
                            expanded = !expanded
                        },
                )
                Box(Modifier.padding(horizontal = 2.dp).width(1.dp).height(24.dp).background(MaterialTheme.colorScheme.outlineVariant))
                IconButton(onClick = ink::undo, enabled = ink.canUndo, modifier = Modifier.size(40.dp)) { Icon(Icons.AutoMirrored.Rounded.Undo, "Undo") }
                IconButton(onClick = ink::redo, enabled = ink.canRedo, modifier = Modifier.size(40.dp)) { Icon(Icons.AutoMirrored.Rounded.Redo, "Redo") }
            }
        }
    }
    }
}

@Composable
private fun ToolButton(icon: ImageVector, desc: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.padding(1.dp).size(40.dp).clip(CircleShape)
            .background(if (selected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, desc, tint = if (selected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
