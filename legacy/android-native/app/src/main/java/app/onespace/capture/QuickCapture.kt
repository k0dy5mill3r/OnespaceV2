package app.onespace.capture

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import app.onespace.AppContainer
import app.onespace.MainActivity
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.links.siteName
import app.onespace.util.newId
import kotlinx.coroutines.flow.first

/** Where quick captures go and what a share turns into. */
object QuickCapture {
    /** Destinations MainActivity understands (see OnespaceNav). */
    const val NEW_NOTE = "newnote"
    const val NEW_REMINDER = "newreminder"
    const val TODAY_REMINDERS = "todayreminders"
    const val COUNTDOWNS = "countdowns"
    fun note(id: String) = "note/$id"

    /** Opens Onespace at [destination], reusing the open window if there is one. */
    fun openIntent(context: Context, destination: String): Intent =
        Intent(context, MainActivity::class.java)
            .setAction("app.onespace.OPEN.$destination") // distinct per destination, so PendingIntents don't merge
            .putExtra(MainActivity.EXTRA_DESTINATION, destination)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    /** The "Inbox" page quick notes and shares go into; made the first time it's needed. */
    suspend fun inbox(c: AppContainer): String {
        val prefs = c.app.getSharedPreferences("quick_capture", Context.MODE_PRIVATE)
        prefs.getString("inbox", null)?.let { id -> c.pages.get(id)?.takeIf { it.trashedAt == null }?.let { return it.id } }
        val id = c.pages.createPage(parentId = null, title = "Inbox", icon = "📥")
        prefs.edit().putString("inbox", id).apply()
        return id
    }

    /** The "Quick notes" notebook new quick notes go into; made (or found again by name) when needed. */
    suspend fun quickNotes(c: AppContainer): String {
        val prefs = c.app.getSharedPreferences("quick_capture", Context.MODE_PRIVATE)
        prefs.getString("quick_notes", null)?.let { id -> c.pages.get(id)?.takeIf { it.trashedAt == null }?.let { return it.id } }
        val existing = c.pages.activePages.first().firstOrNull { it.parentId == null && it.title.equals("Quick notes", ignoreCase = true) }
        val id = existing?.id ?: c.pages.createPage(parentId = null, title = "Quick notes", icon = "⚡")
        prefs.edit().putString("quick_notes", id).apply()
        return id
    }

    /** A new, empty note in the Quick notes notebook. */
    suspend fun newNote(c: AppContainer): String = c.pages.createPage(parentId = quickNotes(c))

    /** Saves what another app shared as a new note in the Inbox and returns its id. */
    suspend fun fromShare(c: AppContainer, resolver: ContentResolver, subject: String?, text: String?, images: List<Uri>): String? {
        val pictures = images.mapNotNull { runCatching { c.images.import(resolver, it) }.getOrNull() }
        if (text.isNullOrBlank() && pictures.isEmpty()) return null
        val parsed = shareContent(subject, text, pictures.size)
        val id = c.pages.createPage(parentId = inbox(c), title = parsed.title)
        var sort = 1.0
        val blocks = parsed.blocks.map { (type, t) -> BlockEntity(newId(), id, type, t, sortOrder = sort++) } +
            pictures.map { BlockEntity(newId(), id, BlockType.IMAGE, it.file, sortOrder = sort++) } +
            BlockEntity(newId(), id, BlockType.PARAGRAPH, "", sortOrder = sort)
        c.pages.replaceContent(id, blocks)
        return id
    }
}

/** A shared item as a note: its title and blocks (links on their own line become link cards). */
data class SharedNote(val title: String, val blocks: List<Pair<BlockType, String>>)

private val URL_LINE = Regex("""^https?://\S+$""", RegexOption.IGNORE_CASE)
private val URL_ANYWHERE = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

fun shareContent(subject: String?, text: String?, pictureCount: Int = 0): SharedNote {
    val lines = text.orEmpty().replace("\r\n", "\n").split('\n').map { it.trimEnd() }
    val blocks = mutableListOf<Pair<BlockType, String>>()
    lines.forEach { raw ->
        val line = raw.trim()
        when {
            line.isEmpty() -> Unit
            URL_LINE.matches(line) -> blocks += BlockType.LINK to line
            else -> {
                blocks += BlockType.PARAGRAPH to line
                // "Look at this https://…" also gets a card for the link.
                URL_ANYWHERE.find(line)?.value?.takeIf { it != line }?.let { blocks += BlockType.LINK to it.trimEnd('.', ',', ')') }
            }
        }
    }
    val firstText = blocks.firstOrNull { it.first == BlockType.PARAGRAPH }?.second
    val firstLink = blocks.firstOrNull { it.first == BlockType.LINK }?.second
    val title = subject?.trim()?.takeIf { it.isNotEmpty() }
        ?: firstText?.let { if (it.length <= 60) it else it.take(57).trimEnd() + "…" }
        ?: firstLink?.let { siteName(it).ifBlank { "Shared link" } }
        ?: if (pictureCount > 1) "Shared photos" else "Shared photo"
    // A short first line already used as the title doesn't need repeating underneath.
    val body = if (subject.isNullOrBlank() && firstText != null && firstText == title) blocks.minus(BlockType.PARAGRAPH to firstText) else blocks
    return SharedNote(title, body)
}
