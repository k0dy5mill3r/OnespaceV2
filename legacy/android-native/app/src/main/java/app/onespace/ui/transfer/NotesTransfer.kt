package app.onespace.ui.transfer

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Archive
import androidx.compose.material.icons.rounded.CreateNewFolder
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.DriveFolderUpload
import androidx.compose.material.icons.rounded.FileOpen
import androidx.compose.material.icons.automirrored.rounded.Login
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.transfer.MarkdownMirror
import app.onespace.data.transfer.TreeSink
import app.onespace.data.transfer.ZipSink
import app.onespace.data.transfer.markdown.cleanImportedTitle
import app.onespace.data.prefs.AppSettings
import app.onespace.ui.components.containerViewModel
import app.onespace.util.relativeTime
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** What the import & export sheet is doing right now, or what it just finished. */
sealed interface TransferState {
    data object Idle : TransferState
    data class Working(val label: String) : TransferState
    data class Done(val title: String, val body: String, val openPageId: String? = null) : TransferState
}

class NotesTransferViewModel(private val c: AppContainer, private val resolver: ContentResolver) : ViewModel() {
    val state = MutableStateFlow<TransferState>(TransferState.Idle)
    val settings: StateFlow<AppSettings?> = c.settings.settings.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    private fun run(label: String, block: suspend () -> TransferState) {
        if (state.value is TransferState.Working) return
        state.value = TransferState.Working(label)
        viewModelScope.launch {
            state.value = runCatching { block() }.getOrElse {
                TransferState.Done("That didn't work", it.message ?: "Something went wrong reading or writing the files.")
            }
        }
    }

    fun importFolder(tree: Uri) = run("Importing your notes…") {
        val name = treeName(tree) ?: "Imported notes"
        val r = c.notesInterchange.importTree(resolver, tree, cleanImportedTitle(name))
        imported(r.pages, r.images, r.skipped, r.rootPageId)
    }

    fun importFiles(uris: List<Uri>) = run("Importing your notes…") {
        val named = uris.map { it to (displayName(it) ?: it.lastPathSegment ?: "note") }
        val r = c.notesInterchange.importDocuments(resolver, named, importLabel(named.map { it.second }))
        imported(r.pages, r.images, r.skipped, r.rootPageId)
    }

    private suspend fun imported(pages: Int, images: Int, skipped: Int, root: String?): TransferState {
        val notes = (pages - 1).coerceAtLeast(0)
        if (notes == 0) {
            root?.let { c.pages.trash(it) }
            return TransferState.Done("No notes found", "Onespace reads Markdown, text and HTML notes, Evernote .enex files and Google Keep exports. Pick the export folder or its .zip.")
        }
        val parts = buildList {
            add(plural(notes, "page"))
            if (images > 0) add(plural(images, "picture"))
        }.joinToString(" and ")
        val skip = if (skipped > 0) " ${plural(skipped, "file")} couldn't be read and were skipped." else ""
        return TransferState.Done("Import finished", "Brought in $parts, with the same folders as before. They're in one new page so nothing mixes with your notes.$skip", root)
    }

    fun exportZip(target: Uri) = run("Exporting as Markdown…") {
        val out = resolver.openOutputStream(target, "wt") ?: error("Couldn't open the file to write.")
        val r = out.use { c.notesInterchange.export(ZipSink(it)) }
        TransferState.Done("Export finished", "Saved ${plural(r.pages, "page")} as Markdown files in a .zip, with folders, pictures and handwriting. Any app that opens Markdown can read it.")
    }

    fun exportWordZip(target: Uri) = run("Exporting as Word documents…") {
        val out = resolver.openOutputStream(target, "wt") ?: error("Couldn't open the file to write.")
        val r = out.use { c.notesInterchange.exportWord(ZipSink(it)) }
        TransferState.Done("Export finished", "Saved ${plural(r.pages, "note")} as Word documents in a .zip, in folders like your notebooks, with their styling, pictures and handwriting.")
    }

    fun exportFolder(tree: Uri) = run("Exporting as Markdown…") {
        val r = c.notesInterchange.export(TreeSink(resolver, tree, EXPORT_FOLDER, pruneUnwritten = false))
        TransferState.Done("Export finished", "Saved ${plural(r.pages, "page")} as Markdown files in the \"$EXPORT_FOLDER\" folder.")
    }

    fun keepCopyIn(tree: Uri) = run("Writing the Markdown copy…") {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        resolver.takePersistableUriPermission(tree, flags)
        c.settings.settings.first().markdownFolder?.let { old -> if (old != tree.toString()) release(old) }
        c.settings.setMarkdownFolder(tree.toString())
        val r = c.markdownMirror.sync(force = true)?.getOrThrow()
        TransferState.Done(
            "Markdown copy is on",
            "Onespace wrote ${plural(r?.pages ?: 0, "page")} to the \"${MarkdownMirror.FOLDER_NAME}\" folder and will keep it up to date each time you leave the app. Obsidian and other Markdown apps can open that folder directly.",
        )
    }

    fun syncNow() = run("Updating the Markdown copy…") {
        val r = c.markdownMirror.sync(force = true)?.getOrThrow()
        TransferState.Done("Markdown copy updated", "${plural(r?.pages ?: 0, "page")} written.")
    }

    fun stopCopy() {
        viewModelScope.launch {
            c.settings.settings.first().markdownFolder?.let { release(it) }
            c.settings.setMarkdownFolder(null)
        }
    }

    fun dismissResult() { state.value = TransferState.Idle }

    private fun release(uri: String) = runCatching {
        resolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    }

    private fun displayName(uri: Uri): String? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    }.getOrNull()

    private fun treeName(tree: Uri): String? = runCatching {
        val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        resolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    }.getOrNull()

    companion object { const val EXPORT_FOLDER = "Onespace Export" }
}

/** A name for the page that holds an import, based on where the files came from. */
fun importLabel(names: List<String>): String {
    val lower = names.map { it.lowercase() }
    val source = when {
        lower.any { it.endsWith(".enex") } -> "Evernote"
        lower.any { "takeout" in it || "keep" in it } -> "Google Keep"
        lower.any { Regex("""^export-[0-9a-f-]{8,}.*\.zip$""").matches(it) || "notion" in it } -> "Notion"
        lower.any { "bear" in it } -> "Bear"
        lower.any { "joplin" in it } -> "Joplin"
        lower.any { "obsidian" in it } -> "Obsidian"
        lower.size == 1 && lower[0].endsWith(".zip") -> cleanImportedTitle(names[0])
        else -> null
    }
    val day = LocalDate.now().format(DateTimeFormatter.ofPattern("MMM d"))
    return if (source != null) "$source import" else "Imported $day"
}

private fun plural(n: Int, word: String) = if (n == 1) "1 $word" else "$n ${word}s"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotesTransferSheet(onDismiss: () -> Unit, onOpenPage: (String) -> Unit, onImportOneNote: () -> Unit) {
    val ctx = LocalContext.current.applicationContext
    val vm = containerViewModel { NotesTransferViewModel(it, ctx.contentResolver) }
    val state by vm.state.collectAsStateWithLifecycle()
    val settings by vm.settings.collectAsStateWithLifecycle()

    val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { it?.let(vm::importFolder) }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) vm.importFiles(it) }
    val saveZip = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { it?.let(vm::exportZip) }
    val saveWord = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { it?.let(vm::exportWordZip) }
    val exportTo = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { it?.let(vm::exportFolder) }
    val copyTo = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { it?.let(vm::keepCopyIn) }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text("Import & export", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 24.dp))
            Text(
                "Every note can be saved as Markdown or as Word documents with their styling, so your notes are never locked in.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
            )

            Section("Bring notes in")
            Action(
                Icons.AutoMirrored.Rounded.Login, "Import from OneNote",
                "Sign in with your Microsoft account and pick notebooks. Sections, sub-pages, pictures and handwriting come along.",
            ) { onDismiss(); onImportOneNote() }
            Action(
                Icons.Rounded.DriveFolderUpload, "Import a folder",
                "An Obsidian vault, or an unzipped export from Notion, Bear, Joplin or Logseq. Sub-folders become nested pages.",
            ) { pickFolder.launch(null) }
            Action(
                Icons.Rounded.FileOpen, "Import files",
                "A Notion or Google Keep .zip, Evernote .enex, or any .md, .txt or .html notes.",
            ) { pickFiles.launch(arrayOf("*/*")) }

            Section("Take notes out")
            Action(Icons.Rounded.Description, "Export as Word documents", "One .docx per note, keeping headings, lists, to-dos, callouts, colors, pictures and handwriting. Opens in Word, Google Docs and OneNote.") {
                saveWord.launch("Onespace notes (Word) ${LocalDate.now()}.zip")
            }
            Action(Icons.Rounded.Archive, "Export everything as .zip", "One Markdown file per page, in folders that match your page tree, with pictures and handwriting.") {
                saveZip.launch("Onespace notes ${LocalDate.now()}.zip")
            }
            Action(Icons.Rounded.CreateNewFolder, "Export to a folder", "Writes the same Markdown files into an \"${NotesTransferViewModel.EXPORT_FOLDER}\" folder you pick.") {
                exportTo.launch(null)
            }

            Section("Always have a Markdown copy")
            val folder = settings?.markdownFolder
            ListItem(
                headlineContent = { Text("Keep a Markdown copy") },
                supportingContent = {
                    Text(
                        if (folder == null) "Mirror your notes to a folder of Markdown files, updated each time you leave the app. Point Obsidian at it and your notes show up there too."
                        else "In \"${MarkdownMirror.FOLDER_NAME}\" inside ${folderLabel(folder)}" +
                            (settings?.markdownSyncedAt?.let { " · updated ${relativeTime(it)}" } ?: ""),
                    )
                },
                trailingContent = {
                    Switch(checked = folder != null, onCheckedChange = { on -> if (on) copyTo.launch(null) else vm.stopCopy() })
                },
                colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                modifier = Modifier.padding(horizontal = 8.dp),
            )
            if (folder != null) Row(Modifier.padding(horizontal = 16.dp)) {
                TextButton(onClick = vm::syncNow) {
                    Icon(Icons.Rounded.Sync, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Update now")
                }
                TextButton(onClick = { copyTo.launch(null) }) { Text("Change folder") }
            }
        }
    }

    when (val s = state) {
        is TransferState.Working -> AlertDialog(
            onDismissRequest = {},
            confirmButton = {},
            text = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(16.dp))
                    Text(s.label)
                }
            },
        )
        is TransferState.Done -> AlertDialog(
            onDismissRequest = vm::dismissResult,
            title = { Text(s.title) },
            text = { Text(s.body) },
            confirmButton = {
                if (s.openPageId != null) TextButton(onClick = { vm.dismissResult(); onDismiss(); onOpenPage(s.openPageId) }) { Text("Open") }
                else TextButton(onClick = vm::dismissResult) { Text("OK") }
            },
            dismissButton = { if (s.openPageId != null) TextButton(onClick = vm::dismissResult) { Text("Close") } },
        )
        TransferState.Idle -> Unit
    }
}

@Composable
private fun Section(title: String) {
    Column {
        Spacer(Modifier.height(12.dp))
        HorizontalDivider(Modifier.padding(horizontal = 24.dp))
        Text(
            title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 24.dp, top = 14.dp, bottom = 4.dp),
        )
    }
}

@Composable
private fun Action(icon: ImageVector, title: String, body: String, onClick: () -> Unit) {
    Surface(onClick = onClick, color = androidx.compose.ui.graphics.Color.Transparent, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 24.dp, vertical = 12.dp), verticalAlignment = Alignment.Top) {
            Box(
                Modifier.size(40.dp).padding(0.dp),
                contentAlignment = Alignment.Center,
            ) {
                Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.size(40.dp)) {
                    Box(contentAlignment = Alignment.Center) { Icon(icon, null, tint = MaterialTheme.colorScheme.onSecondaryContainer) }
                }
            }
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** "Documents" for a tree URI like primary:Documents, so people recognise the folder they picked. */
private fun folderLabel(uri: String): String = runCatching {
    val id = DocumentsContract.getTreeDocumentId(Uri.parse(uri))
    id.substringAfter(':').ifBlank { "your phone's storage" }.substringAfterLast('/').ifBlank { id }
}.getOrDefault("the folder you picked")
