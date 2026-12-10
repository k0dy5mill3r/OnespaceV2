package app.onespace.data.transfer

import android.content.ContentResolver
import android.net.Uri
import app.onespace.data.prefs.SettingsStore
import app.onespace.data.repo.PageRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Keeps a folder of plain Markdown files in step with the notes, so they're always readable by
 * other apps (Obsidian can open the folder directly as a vault). Runs when the app is put away.
 */
class MarkdownMirror(
    private val resolver: ContentResolver,
    private val interchange: NotesInterchange,
    private val pages: PageRepository,
    private val settings: SettingsStore,
    private val scope: CoroutineScope,
) {
    private val lock = Mutex()
    private var lastSignature: String? = null
    private var pending: Job? = null

    fun syncSoon() {
        pending?.cancel()
        pending = scope.launch { delay(1_500); sync(force = false) }
    }

    /** Writes the copy if anything changed (or always, with [force]). Returns the result, or null if skipped. */
    suspend fun sync(force: Boolean): Result<ExportResult>? = lock.withLock {
        val folder = settings.settings.first().markdownFolder ?: return null
        val live = pages.allPages().filter { it.trashedAt == null }
        val sig = "${live.size}-${live.maxOfOrNull { it.updatedAt } ?: 0}-${live.sumOf { it.title.hashCode().toLong() }}"
        if (!force && sig == lastSignature) return null
        val result = runCatching { interchange.export(TreeSink(resolver, Uri.parse(folder), FOLDER_NAME, pruneUnwritten = true)) }
        if (result.isSuccess) {
            lastSignature = sig
            settings.setMarkdownSyncedAt(System.currentTimeMillis())
        }
        result
    }

    companion object { const val FOLDER_NAME = "Onespace Notes" }
}
