package app.onespace.ui.ink

import com.google.android.gms.tasks.Task
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.vision.digitalink.DigitalInkRecognition
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModel
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModelIdentifier
import com.google.mlkit.vision.digitalink.DigitalInkRecognizerOptions
import com.google.mlkit.vision.digitalink.Ink
import com.google.mlkit.vision.digitalink.RecognitionContext
import com.google.mlkit.vision.digitalink.WritingArea
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Handwriting to text, on the phone, with Google's ML Kit digital ink recognizer. The language
 * model (about 20 MB) downloads the first time; after that it works offline.
 */
object Handwriting {

    private fun model(): DigitalInkRecognitionModel {
        val tag = Locale.getDefault().toLanguageTag()
        val id = runCatching { DigitalInkRecognitionModelIdentifier.fromLanguageTag(tag) }.getOrNull()
            ?: runCatching { DigitalInkRecognitionModelIdentifier.fromLanguageTag(Locale.getDefault().language) }.getOrNull()
            ?: DigitalInkRecognitionModelIdentifier.EN_US
        return DigitalInkRecognitionModel.builder(id).build()
    }

    suspend fun isReady(): Boolean = runCatching { RemoteModelManager.getInstance().isModelDownloaded(model()).await() }.getOrDefault(false)

    /** Downloads the model if it isn't on the phone yet. */
    suspend fun prepare() {
        val m = model()
        val manager = RemoteModelManager.getInstance()
        if (manager.isModelDownloaded(m).await() != true) manager.download(m, DownloadConditions.Builder().build()).await()
    }

    /** Reads [strokes] (pen strokes, in page units) line by line, top to bottom. */
    suspend fun recognize(strokes: List<InkStroke>, pageWidth: Float): String {
        val lines = groupLines(strokes)
        if (lines.isEmpty()) return ""
        prepare()
        val recognizer = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model()).build())
        try {
            val out = mutableListOf<String>()
            for (line in lines) {
                val ink = Ink.builder()
                line.forEach { s ->
                    val b = Ink.Stroke.builder()
                    for (i in 0 until s.count) b.addPoint(Ink.Point.create(s.x(i), s.y(i)))
                    ink.addStroke(b.build())
                }
                val top = line.minOf { st -> (0 until st.count).minOf { st.y(it) } }
                val bottom = line.maxOf { st -> (0 until st.count).maxOf { st.y(it) } }
                val context = RecognitionContext.builder()
                    .setPreContext(out.lastOrNull()?.takeLast(20) ?: "")
                    .setWritingArea(WritingArea(pageWidth.coerceAtLeast(100f), (bottom - top).coerceAtLeast(20f) * 1.4f))
                    .build()
                val text = recognizer.recognize(ink.build(), context).await().candidates.firstOrNull()?.text.orEmpty()
                if (text.isNotBlank()) out += text.trim()
            }
            return out.joinToString("\n")
        } finally {
            recognizer.close()
        }
    }

    /**
     * Sorts pen strokes into lines of writing: a stroke joins a line when its middle sits within
     * that line's height (a little above it, for dots and accents), then each line reads left to right.
     */
    fun groupLines(strokes: List<InkStroke>): List<List<InkStroke>> {
        class Line(var top: Float, var bottom: Float, val items: MutableList<Pair<InkStroke, Float>>)
        val pens = strokes.filter { it.tool == InkTool.PEN && it.count > 0 }
        val boxes = pens.map { s ->
            var minX = Float.MAX_VALUE; var minY = Float.MAX_VALUE; var maxY = -Float.MAX_VALUE
            for (i in 0 until s.count) { minX = minOf(minX, s.x(i)); minY = minOf(minY, s.y(i)); maxY = maxOf(maxY, s.y(i)) }
            Triple(s, minX, minY to maxY)
        }
        // Tall strokes first, so a line's height is set by its letters, not its dots.
        val lines = mutableListOf<Line>()
        boxes.sortedByDescending { it.third.second - it.third.first }.forEach { (s, minX, ys) ->
            val (top, bottom) = ys
            val mid = (top + bottom) / 2
            val line = lines.firstOrNull { l ->
                val h = (l.bottom - l.top).coerceAtLeast(8f)
                mid >= l.top - h * 0.45f && mid <= l.bottom + h * 0.2f
            }
            if (line == null) lines += Line(top, bottom, mutableListOf(s to minX))
            else {
                line.items += s to minX
                // Only grow a line by strokes that mostly sit inside it.
                val overlap = minOf(bottom, line.bottom) - maxOf(top, line.top)
                if (overlap > (bottom - top) * 0.5f) { line.top = minOf(line.top, top); line.bottom = maxOf(line.bottom, bottom) }
            }
        }
        return lines.sortedBy { it.top }.map { l -> l.items.sortedBy { it.second }.map { it.first } }
    }
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { c ->
    addOnSuccessListener { c.resume(it) }
    addOnFailureListener { c.resumeWithException(it) }
    addOnCanceledListener { c.cancel() }
}
