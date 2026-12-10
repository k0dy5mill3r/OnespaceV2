package app.onespace.ui.notes.share

import android.content.Context
import android.content.Intent
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.GraphicsContext
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Turns a note, as drawn on screen (typing, pictures, and handwriting right where it was written),
 * into a PDF. PDF opens in every notes app (Samsung Notes, OneNote, GoodNotes, Drive…), so a note
 * moves to another app looking exactly like it does here.
 *
 * [page] is a recording of the whole note at 1x zoom on white paper; [usedHeight] is how far down
 * there is anything, in pixels. Pages are A4-shaped slices of it.
 */
suspend fun writeNotePdf(
    context: Context,
    graphics: GraphicsContext,
    density: Density,
    page: GraphicsLayer,
    usedHeight: Int,
    title: String,
    subtitle: String = "",
    tint: Int = android.graphics.Color.DKGRAY,
): File {
    val width = page.size.width.coerceAtLeast(1)
    val total = usedHeight.coerceIn(1, page.size.height.coerceAtLeast(1))
    val sliceHeight = (width * 1.4142f).toInt()
    val doc = PdfDocument()
    try {
        // A4 in points; the note fills the width with a small margin. Each slice is rendered and
        // written on its own, so even a very long note never needs one huge picture in memory.
        val pw = 595; val ph = 842; val margin = 24f
        val scale = (pw - margin * 2) / width
        val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
        // The title sits above the note on the first page (on screen it lives in the bar above the
        // page, so it isn't part of the recording).
        val band = 66f
        var top = 0
        var number = 1
        while (top < total) {
            val first = number == 1
            val room = if (first) ((ph - margin * 2 - band) / scale).toInt() else sliceHeight
            val h = minOf(room, total - top)
            val slice = graphics.createGraphicsLayer()
            try {
                slice.record(density, LayoutDirection.Ltr, IntSize(width, h)) {
                    drawRect(Color.White)
                    translate(0f, -top.toFloat()) { drawLayer(page) }
                }
                val hw = slice.toImageBitmap().asAndroidBitmap()
                val bmp = hw.copy(android.graphics.Bitmap.Config.ARGB_8888, false)
                if (bmp !== hw) hw.recycle()
                val pdfPage = doc.startPage(PdfDocument.PageInfo.Builder(pw, ph, number++).create())
                pdfPage.canvas.apply {
                    drawColor(android.graphics.Color.WHITE)
                    if (first) drawTitleBand(this, title, subtitle, tint, margin, pw - margin)
                    save(); translate(margin, margin + if (first) band else 0f); scale(scale, scale)
                    drawBitmap(bmp, 0f, 0f, paint)
                    restore()
                }
                doc.finishPage(pdfPage)
                bmp.recycle()
            } finally {
                graphics.releaseGraphicsLayer(slice)
            }
            top += h
        }
        return withContext(Dispatchers.IO) {
            val dir = File(context.cacheDir, "exports").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val safe = title.ifBlank { "Note" }.replace(Regex("""[\\/:*?"<>|]"""), " ").trim().take(60).ifBlank { "Note" }
            val file = File(dir, "$safe.pdf")
            file.outputStream().use { doc.writeTo(it) }
            file
        }
    } finally {
        doc.close()
    }
}

private fun drawTitleBand(canvas: android.graphics.Canvas, title: String, subtitle: String, tint: Int, left: Float, right: Float) {
    val titlePaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF1C1B1F.toInt(); textSize = 20f; typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
    }
    val metaPaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF6B6773.toInt(); textSize = 9.5f }
    val w = right - left
    val t = android.text.TextUtils.ellipsize(title.ifBlank { "Untitled" }, titlePaint, w, android.text.TextUtils.TruncateAt.END).toString()
    canvas.drawText(t, left + 6f, 24f + 22f, titlePaint)
    if (subtitle.isNotBlank()) {
        val m = android.text.TextUtils.ellipsize(subtitle, metaPaint, w, android.text.TextUtils.TruncateAt.END).toString()
        canvas.drawText(m, left + 6f, 24f + 38f, metaPaint)
    }
    val rule = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = tint; strokeWidth = 2f }
    canvas.drawLine(left + 6f, 24f + 48f, right - 6f, 24f + 48f, rule)
}

/** Opens the share sheet for a PDF made by [writeNotePdf]. */
fun shareNotePdf(context: Context, file: File) {
    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType("application/pdf")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_TITLE, file.nameWithoutExtension)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, "Share as PDF").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}
