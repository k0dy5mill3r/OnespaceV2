package app.onespace.ui.notes.editor

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** How far a note is zoomed: 1 is normal size, below 1 shows more of a wide page. */
@Stable
class NoteZoom {
    var zoom by mutableFloatStateOf(1f)

    companion object {
        const val MIN = 0.25f
        const val MAX = 3f
    }
}

/**
 * Draws (and lays out) the content [zoom] times its size, so scrolling covers the zoomed page and
 * taps and pen strokes land on the right spot.
 */
fun Modifier.zoomed(zoom: Float): Modifier = layout { measurable, constraints ->
    fun scaleDown(v: Int) = if (v == Constraints.Infinity) v else (v / zoom).toInt()
    val placeable = measurable.measure(
        Constraints(scaleDown(constraints.minWidth), scaleDown(constraints.maxWidth), scaleDown(constraints.minHeight), scaleDown(constraints.maxHeight))
    )
    layout((placeable.width * zoom).roundToInt(), (placeable.height * zoom).roundToInt()) {
        placeable.placeWithLayer(0, 0) {
            scaleX = zoom; scaleY = zoom
            transformOrigin = TransformOrigin(0f, 0f)
        }
    }
}

/**
 * Two fingers pinch to zoom and drag to move around, keeping the spot between the fingers under
 * them. One finger and the pen are left alone, so typing, scrolling and writing work as before.
 */
fun Modifier.pinchToZoom(state: NoteZoom, scroll: ScrollState, hScroll: ScrollState, scope: CoroutineScope): Modifier =
    pointerInput(state, scroll, hScroll) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            // Where the page is scrolled to, kept here because a scroll only lands on the next frame.
            var x = hScroll.value.toFloat()
            var y = scroll.value.toFloat()
            var pinching = false
            do {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val fingers = ev.changes.filter { it.pressed && it.type != PointerType.Stylus && it.type != PointerType.Eraser }
                if (fingers.size >= 2 && ev.changes.none { it.type == PointerType.Stylus }) {
                    if (!pinching) { pinching = true; x = hScroll.value.toFloat(); y = scroll.value.toFloat() }
                    val factor = ev.calculateZoom()
                    val pan = ev.calculatePan()
                    val now = ev.calculateCentroid(useCurrent = true)
                    if (now != Offset.Unspecified) {
                        val before = now - pan
                        val old = state.zoom
                        val new = (old * factor).coerceIn(NoteZoom.MIN, NoteZoom.MAX)
                        // The page point under the fingers before the move…
                        val px = (before.x + x) / old
                        val py = (before.y + y) / old
                        state.zoom = new
                        // …stays under them after it.
                        x = (px * new - now.x).coerceAtLeast(0f)
                        y = (py * new - now.y).coerceAtLeast(0f)
                        val tx = x.roundToInt()
                        val ty = y.roundToInt()
                        scope.launch {
                            withFrameNanos { } // let the page take its new size first
                            hScroll.scrollTo(tx)
                            scroll.scrollTo(ty)
                        }
                    }
                    ev.changes.forEach { it.consume() }
                } else if (pinching) {
                    ev.changes.forEach { it.consume() } // lifting one finger shouldn't fling or type
                }
            } while (ev.changes.any { it.pressed })
        }
    }
