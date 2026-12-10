package app.onespace.ui.notes.share

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.automirrored.rounded.Notes
import androidx.compose.material.icons.rounded.PictureAsPdf
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import app.onespace.data.transfer.NoteDoc
import app.onespace.data.transfer.toDocx
import app.onespace.data.transfer.toHtml
import app.onespace.data.transfer.toPlainText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

enum class ShareKind { PDF, MARKDOWN, WORD, COPY }

/** The ways a note leaves the app, each saying what it keeps. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareNoteSheet(tint: Color, onDismiss: () -> Unit, onPick: (ShareKind) -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Share this note", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 4.dp))
            Text(
                "Every option keeps the note's headings, lists, to-dos, quotes, callouts and code.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 12.dp),
            )
            ShareOption(Icons.Rounded.PictureAsPdf, tint, "PDF", "Looks exactly like the note, with handwriting right where you wrote it. Best for Samsung Notes, GoodNotes and printing.") { onPick(ShareKind.PDF) }
            ShareOption(Icons.AutoMirrored.Rounded.Notes, tint, "Markdown (.md)", "Plain text that any notes app can import: Obsidian, Notion, Logseq, Joplin, Bear. Pictures and handwriting come along in a .zip.") { onPick(ShareKind.MARKDOWN) }
            ShareOption(Icons.Rounded.Description, tint, "Word document", "Editable text with the same styles, plus pictures and handwriting. Opens in Word, Google Docs and OneNote.") { onPick(ShareKind.WORD) }
            ShareOption(Icons.Rounded.ContentCopy, tint, "Copy with formatting", "Paste the styled text into an email, Google Docs, Word or OneNote.") { onPick(ShareKind.COPY) }
        }
    }
}

@Composable
private fun ShareOption(icon: ImageVector, tint: Color, title: String, body: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp).clip(RoundedCornerShape(18.dp))
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(14.dp)).background(tint.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(22.dp), tint = tint)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun exportFile(context: Context, title: String, ext: String): File {
    val dir = File(context.cacheDir, "exports").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
    val safe = title.ifBlank { "Note" }.replace(Regex("""[\\/:*?"<>|]"""), " ").trim().take(60).ifBlank { "Note" }
    return File(dir, "$safe.$ext")
}

/** Writes [doc] as a Word document and opens the share sheet for it. */
suspend fun shareNoteDocx(context: Context, doc: NoteDoc) {
    val file = withContext(Dispatchers.IO) { exportFile(context, doc.title, "docx").also { it.writeBytes(doc.toDocx()) } }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_TITLE, file.nameWithoutExtension)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, "Share as Word document").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

/**
 * Puts the note on the clipboard as styled HTML, with Markdown as the plain text, so a plain-text
 * app (or a Markdown editor) still gets the headings, lists and to-dos.
 */
fun copyNoteFormatted(context: Context, doc: NoteDoc, markdown: String?) {
    val cm = context.getSystemService(ClipboardManager::class.java) ?: return
    cm.setPrimaryClip(ClipData.newHtmlText(doc.title.ifBlank { "Note" }, markdown ?: doc.toPlainText(), doc.toHtml()))
}

/** Shares a note as a .md file, or as a .zip with its attachments folder when it has pictures or handwriting. */
suspend fun shareNoteMarkdown(context: Context, title: String, markdown: String, attachments: Map<String, ByteArray>) {
    val file = withContext(Dispatchers.IO) {
        if (attachments.isEmpty()) exportFile(context, title, "md").also { it.writeText(markdown) }
        else exportFile(context, title, "zip").also { f ->
            java.util.zip.ZipOutputStream(f.outputStream().buffered()).use { zip ->
                val name = app.onespace.data.transfer.markdown.safeFileName(title)
                zip.putNextEntry(java.util.zip.ZipEntry("$name.md")); zip.write(markdown.toByteArray()); zip.closeEntry()
                attachments.forEach { (path, bytes) -> zip.putNextEntry(java.util.zip.ZipEntry(path)); zip.write(bytes); zip.closeEntry() }
            }
        }
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType(if (attachments.isEmpty()) "text/markdown" else "application/zip")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_TITLE, file.nameWithoutExtension)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (attachments.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, markdown)
    context.startActivity(Intent.createChooser(send, "Share as Markdown").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}
