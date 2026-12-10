package app.onespace.data.repo

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.media.ExifInterface
import app.onespace.data.db.PageDao
import app.onespace.util.newId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

/** A picture copied into app storage for a note, with its width/height ratio. */
data class StoredImage(val file: String, val aspect: Float)

/**
 * Photos placed on notes. Each picked image is downscaled, rotated upright and copied into private
 * storage, so notes never depend on the original still existing in the gallery.
 */
class NoteImageStore(filesDir: File, private val pages: PageDao) {
    private val dir = File(filesDir, "note_images")

    fun fileFor(name: String) = File(dir, name)

    suspend fun import(resolver: ContentResolver, uri: Uri, maxPx: Int = 2048): StoredImage? = importScaledImage(resolver, uri, dir, maxPx)

    /** Deletes [name] unless another page (a duplicate, say) still shows it. */
    suspend fun deleteIfUnused(name: String) = withContext(Dispatchers.IO) {
        if (name.isBlank() || name.contains('/')) return@withContext
        if (pages.itemRefs(name) == 0) File(dir, name).delete()
    }
}

/**
 * Copies a picked or captured picture into [dir]: downscaled to at most [maxPx] on its long side and
 * rotated upright, so stored photos are small and never depend on the original file.
 */
suspend fun importScaledImage(resolver: ContentResolver, uri: Uri, dir: File, maxPx: Int = 2048): StoredImage? = withContext(Dispatchers.IO) {
    runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxPx || bounds.outHeight / (sample * 2) >= maxPx) sample *= 2
        val decoded = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: return@runCatching null
        val rotation = resolver.openInputStream(uri)?.use { s ->
            when (ExifInterface(s).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } ?: 0f
        val upright = if (rotation == 0f) decoded else
            Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(rotation) }, true)
        dir.mkdirs()
        val name = "${newId()}.${if (upright.hasAlpha()) "png" else "jpg"}"
        FileOutputStream(File(dir, name)).use { out ->
            if (upright.hasAlpha()) upright.compress(Bitmap.CompressFormat.PNG, 100, out)
            else upright.compress(Bitmap.CompressFormat.JPEG, 88, out)
        }
        StoredImage(name, upright.height.toFloat() / upright.width.toFloat())
    }.getOrNull()
}
