package app.onespace.data.repo

import android.content.Context
import androidx.room.withTransaction
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.PageEntity
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ProjectExpenseEntity
import app.onespace.data.db.ProjectPhotoEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ReminderEntity
import app.onespace.util.formatDate
import app.onespace.util.newId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.text.NumberFormat

/**
 * Writes a page in Notes for every project when the person presses "Export projects as notes":
 * status, dates, budget, tasks, costs, photos and linked notes, filed by stage. Pressing it again
 * brings the pages up to date. It only goes one way: the Plan tab is where a project is edited. Everything under the page's "My notes" heading is the person's own and is
 * never touched. Because they are ordinary pages, exporting notes takes the projects along.
 *
 * Generated blocks have ids starting with [GEN], so they can be told apart from the person's own.
 */
class ProjectNoteSync(
    private val db: OnespaceDatabase,
    private val pages: PageRepository,
    private val images: NoteImageStore,
    private val projects: ProjectRepository,
    context: Context,
) {
    private val prefs = context.getSharedPreferences("project_notes", Context.MODE_PRIVATE)
    private val lock = Mutex()

    /**
     * Makes the page for a new project right away, under [parentId], or in the Projects notebook
     * when that's null.
     */
    suspend fun createPageFor(projectId: String, parentId: String?) = lock.withLock {
        val p = db.projects().get(projectId) ?: return@withLock
        if (p.pageId != null && pages.get(p.pageId) != null) return@withLock
        val chosen = parentId?.takeIf { id -> pages.get(id)?.trashedAt == null }
        // The Projects notebook itself means "file it for me": into the folder for its stage.
        val parent = if (chosen == null || chosen == notebook()) folderFor(p) else chosen
        makePage(p, parent)
    }

    /**
     * The project's own note, made the first time the project is opened (or again if it was deleted):
     * an empty note for photos, measurements and sketches. It lives inside the project and stays out
     * of Notes until the project is exported, when it becomes the exported page itself. Ideas saved
     * in the project by 1.27.0 move into it. Returns the page id.
     */
    suspend fun ensureNote(projectId: String): String? = lock.withLock {
        tidyOldNotesOnce()
        val p = db.projects().get(projectId) ?: return@withLock null
        val existing = p.pageId?.let { pages.get(it) }
        val pageId = if (existing != null && existing.trashedAt == null) existing.id else makePrivatePage(p)
        if (existing?.projectId != null) addNotesHeading(pageId)
        moveOldIdeas(projectId, pageId)
        pageId
    }

    /**
     * Notes made before the sections existed get a "Notes" heading on top, but only while nothing
     * is handwritten or placed freely on them: adding a line above would move it off what it marks.
     */
    private suspend fun addNotesHeading(pageId: String) {
        val blocks = pages.blocksFor(pageId)
        if (blocks.any { it.type == BlockType.H2 && it.text == NOTES_HEADING }) return
        if (pages.ink(pageId).let { it.isNotBlank() && app.onespace.ui.ink.decodeInk(it).isNotEmpty() }) return
        if (pages.items(pageId).isNotBlank() && app.onespace.ui.notes.canvas.decodeItems(pages.items(pageId)).isNotEmpty()) return
        val top = blocks.minOfOrNull { it.sortOrder } ?: 1.0
        db.blocks().upsert(BlockEntity(newId(), pageId, BlockType.H2, NOTES_HEADING, sortOrder = top - 1))
    }

    private suspend fun makePrivatePage(p: ProjectEntity): String {
        val id = pages.createPage(parentId = null, title = NOTE_TITLE, icon = p.emoji)
        pages.setProject(id, p.id)
        pages.setCover(id, p.colorIndex)
        pages.blocksFor(id).forEach { db.blocks().delete(it.id) }
        db.blocks().upsertAll(listOf(
            BlockEntity(newId(), id, BlockType.H2, IDEAS_HEADING, sortOrder = 1.0),
            BlockEntity(newId(), id, BlockType.PARAGRAPH, "", sortOrder = 2.0),
            BlockEntity(newId(), id, BlockType.H2, NOTES_HEADING, sortOrder = 3.0),
            BlockEntity(newId(), id, BlockType.PARAGRAPH, "", sortOrder = 4.0),
        ))
        db.projects().setPage(p.id, id)
        return id
    }

    /**
     * 1.28 and 1.29 put every project's note in Notes as soon as the project was opened. Notes that
     * were never exported (no project details on them) move back inside their projects, and the
     * Projects notebook goes to the trash if that leaves nothing in it.
     */
    private suspend fun tidyOldNotesOnce() {
        if (prefs.getBoolean(KEY_PRIVATE_DONE, false)) return
        val all = db.projects().observeAll().first()
        all.forEach { p ->
            val page = p.pageId?.let { pages.get(it) } ?: return@forEach
            if (page.projectId != null || page.trashedAt != null) return@forEach
            val exported = pages.blocksFor(page.id).any { it.id.startsWith(GEN) }
            if (exported) return@forEach
            pages.takeIntoProject(page.id, p.id)
        }
        prefs.getString(KEY_NOTEBOOK, null)?.let { nb ->
            val active = pages.activePages.first()
            fun under(id: String): List<app.onespace.data.db.PageEntity> = active.filter { it.parentId == id }.flatMap { listOf(it) + under(it.id) }
            val inside = under(nb)
            if (pages.get(nb)?.trashedAt == null && inside.all { it.isFolder }) {
                pages.trash(nb)
                prefs.edit().remove(KEY_NOTEBOOK).apply()
                (STAGES.map { key(it.first) } + folderKey(DONE_KEY)).forEach { prefs.edit().remove(it).apply() }
            }
        }
        prefs.edit().putBoolean(KEY_PRIVATE_DONE, true).apply()
    }

    /** One thing to add to a project's note: a picture already stored, a web link, or text. */
    sealed interface NoteAddition {
        data class Picture(val stored: StoredImage) : NoteAddition
        data class Link(val url: String) : NoteAddition
        data class Text(val text: String) : NoteAddition
        data class Heading(val text: String) : NoteAddition
    }

    /** Adds [items] to the end of the project's note, each followed by a line to write on. */
    suspend fun appendToNote(projectId: String, items: List<NoteAddition>, section: String? = null): String? {
        val pageId = ensureNote(projectId) ?: return null
        lock.withLock {
            if (section == null) { appendBlocks(pageId, items); return@withLock }
            val own = pages.blocksFor(pageId).filter { !it.id.startsWith(GEN) }.sortedBy { it.sortOrder }
            val head = own.indexOfFirst { it.type == BlockType.H2 && it.text.trim() == section }
            val loose = !hasPenOrItems(pageId)
            val added: List<String> = when {
                // No section yet: it starts with a heading, above the Notes section when that's safe.
                head < 0 -> {
                    val notes = own.indexOfFirst { it.type == BlockType.H2 && it.text.trim() == NOTES_HEADING }
                    if (loose && notes >= 0) insertBetween(pageId, own.getOrNull(notes - 1), own[notes], listOf(NoteAddition.Heading(section)) + items).drop(1)
                    else appendBlocks(pageId, listOf(NoteAddition.Heading(section)) + items).drop(1)
                }
                else -> {
                    val end = (head + 1 until own.size).firstOrNull { own[it].type == BlockType.H1 || own[it].type == BlockType.H2 }
                    when {
                        end == null -> appendBlocks(pageId, items)
                        // Nothing handwritten to keep in place: straight into the section.
                        loose -> insertBetween(pageId, own[end - 1], own[end], items)
                        // Otherwise at the end for now; the note moves them into the section when it
                        // next opens, where the handwriting below can move along.
                        else -> appendBlocks(pageId, items)
                    }
                }
            }
            if (section == IDEAS_HEADING && added.isNotEmpty()) {
                val key = "pending_ideas_$pageId"
                val old = prefs.getStringSet(key, emptySet()).orEmpty()
                prefs.edit().putStringSet(key, old + added).apply()
            }
        }
        return pageId
    }

    private suspend fun hasPenOrItems(pageId: String): Boolean =
        pages.ink(pageId).let { it.isNotBlank() && app.onespace.ui.ink.decodeInk(it).isNotEmpty() } ||
            pages.items(pageId).let { it.isNotBlank() && app.onespace.ui.notes.canvas.decodeItems(it).isNotEmpty() }

    /** Ideas added while the note couldn't take them in place, for the note to move up when it opens. */
    fun takePendingIdeas(pageId: String): Set<String> {
        val key = "pending_ideas_$pageId"
        val ids = prefs.getStringSet(key, emptySet()).orEmpty().toSet()
        if (ids.isNotEmpty()) prefs.edit().remove(key).apply()
        return ids
    }

    private fun NoteAddition.toBlock(pageId: String, sort: Double): BlockEntity {
        val (type, text) = when (this) {
            is NoteAddition.Picture -> BlockType.IMAGE to stored.file
            is NoteAddition.Link -> BlockType.LINK to url
            is NoteAddition.Text -> BlockType.PARAGRAPH to text
            is NoteAddition.Heading -> BlockType.H2 to text
        }
        return BlockEntity(newId(), pageId, type, text, sortOrder = sort)
    }

    /** Puts [items] between two blocks (an empty last line before [next] takes the first). Returns their ids. */
    private suspend fun insertBetween(pageId: String, prev: BlockEntity?, next: BlockEntity, items: List<NoteAddition>): List<String> {
        if (items.isEmpty()) return emptyList()
        val reuse = prev?.takeIf { it.type == BlockType.PARAGRAPH && it.text.isEmpty() }
        val lo = (if (reuse != null) reuse.sortOrder else prev?.sortOrder) ?: (next.sortOrder - 1)
        val step = (next.sortOrder - lo) / (items.size + 1)
        val out = items.mapIndexed { i, it ->
            if (i == 0 && reuse != null) it.toBlock(pageId, reuse.sortOrder).copy(id = reuse.id)
            else it.toBlock(pageId, lo + step * (if (reuse != null) i else i + 1))
        }
        db.withTransaction { db.blocks().upsertAll(out); pages.touch(pageId) }
        return out.map { it.id }
    }

    private suspend fun appendBlocks(pageId: String, items: List<NoteAddition>): List<String> {
        if (items.isEmpty()) return emptyList()
        val all = pages.blocksFor(pageId).sortedBy { it.sortOrder }
        val existing = all.filter { !it.id.startsWith(GEN) }
        val lastOwn = existing.maxOfOrNull { it.sortOrder } ?: 0.0
        // Added things go at the end of the person's notes, above project details kept below them.
        val ceiling = all.filter { it.id.startsWith(GEN) && it.sortOrder > lastOwn }.minOfOrNull { it.sortOrder }
        val step = if (ceiling != null) (ceiling - lastOwn) / (items.size + 2) else 1.0
        var order = lastOwn
        // An empty last line takes the first thing added, so there's no gap.
        val reuse = existing.lastOrNull()?.takeIf { it.type == BlockType.PARAGRAPH && it.text.isEmpty() }
        val out = mutableListOf<BlockEntity>()
        items.forEachIndexed { i, item ->
            val (type, text) = when (item) {
                is NoteAddition.Picture -> BlockType.IMAGE to item.stored.file
                is NoteAddition.Link -> BlockType.LINK to item.url
                is NoteAddition.Text -> BlockType.PARAGRAPH to item.text
                is NoteAddition.Heading -> BlockType.H2 to item.text
            }
            if (i == 0 && reuse != null) out += reuse.copy(type = type, text = text)
            else out += BlockEntity(newId(), pageId, type, text, sortOrder = run { order += step; order })
        }
        val ids = out.map { it.id }
        out += BlockEntity(newId(), pageId, BlockType.PARAGRAPH, "", sortOrder = run { order += step; order })
        db.withTransaction { db.blocks().upsertAll(out); pages.touch(pageId) }
        return ids
    }

    /** Ideas kept in the project itself (1.27.0) go into its note, then leave the project. */
    private suspend fun moveOldIdeas(projectId: String, pageId: String) {
        val old = db.projects().ideas(projectId).sortedBy { it.createdAt }
        if (old.isEmpty()) return
        val items = mutableListOf<NoteAddition>()
        old.forEach { idea ->
            when (idea.kind) {
                app.onespace.data.db.IdeaKind.PHOTO -> idea.file?.let { f ->
                    val src = projects.photoFile(f)
                    val target = images.fileFor(f)
                    val ok = withContext(Dispatchers.IO) { runCatching { if (!target.exists()) { target.parentFile?.mkdirs(); src.copyTo(target) }; true }.getOrDefault(false) }
                    if (ok) items += NoteAddition.Picture(StoredImage(f, idea.aspect))
                }
                app.onespace.data.db.IdeaKind.LINK -> idea.url?.let { items += NoteAddition.Link(it) }
                app.onespace.data.db.IdeaKind.NOTE -> Unit
            }
            idea.text.trim().lines().filter { it.isNotBlank() }.forEach { items += NoteAddition.Text(it.trim()) }
        }
        appendBlocks(pageId, items)
        old.forEach { idea ->
            db.projects().deleteIdea(idea.id)
            idea.file?.let { f -> withContext(Dispatchers.IO) { projects.photoFile(f).delete() } }
        }
    }

    /**
     * Writes every project into Notes, filed by stage, and returns how many. Nothing is written until
     * this is asked for; pressing it again brings the pages up to date (keeping each page's "My notes").
     */
    suspend fun exportAll(): Int = syncAll(recreateTrashed = true)

    /**
     * Brings an exported project page's details up to date as it opens (the person's own writing
     * is never touched). Pages with the details on top are only refreshed when nothing is
     * handwritten or placed freely on them, since a change in the details' length would move it.
     */
    suspend fun refreshPage(pageId: String) = lock.withLock {
        val page = pages.get(pageId) ?: return@withLock
        if (page.projectId != null || page.trashedAt != null) return@withLock
        val p = projects.all.first().firstOrNull { it.pageId == pageId } ?: return@withLock
        val blocks = pages.blocksFor(pageId)
        val gen = blocks.filter { it.id.startsWith(GEN) }
        if (gen.isEmpty()) return@withLock
        val own = blocks.filter { !it.id.startsWith(GEN) }
        val atTop = gen.minOf { it.sortOrder } < (own.minOfOrNull { it.sortOrder } ?: Double.MAX_VALUE)
        if (atTop) {
            val hasInk = pages.ink(pageId).let { it.isNotBlank() && app.onespace.ui.ink.decodeInk(it).isNotEmpty() }
            val hasItems = pages.items(pageId).let { it.isNotBlank() && app.onespace.ui.notes.canvas.decodeItems(it).isNotEmpty() }
            if (hasInk || hasItems) return@withLock
        }
        val reminders = db.reminders().observeAll().first()
        val expenses = projects.allExpenses.first().filter { it.projectId == p.id }
        val photos = projects.allPhotos.first().filter { it.projectId == p.id }
        val active = pages.activePages.first().associateBy { it.id }
        val linked = projects.allNoteLinks.first().filter { it.projectId == p.id }.mapNotNull { active[it.pageId] }.filter { it.id != pageId }
        write(pageId, p, reminders, expenses, photos, linked)
    }

    private suspend fun syncAll(recreateTrashed: Boolean = false, exportedOnly: Boolean = false): Int = lock.withLock {
        val all = projects.all.first()
        if (all.isEmpty()) return@withLock 0
        val reminders = db.reminders().observeAll().first()
        val expenses = projects.allExpenses.first().groupBy { it.projectId }
        val photos = projects.allPhotos.first().groupBy { it.projectId }
        val links = projects.allNoteLinks.first().groupBy { it.projectId }
        val active = pages.activePages.first().associateBy { it.id }
        all.forEach { p ->
            var pageId = p.pageId
            val page = pageId?.let { pages.get(it) }
            if (exportedOnly && page == null) return@forEach // Not exported yet: it stays in the Plan tab.
            if (page?.trashedAt != null && !recreateTrashed) return@forEach // Put in the trash by hand: leave it be until it's restored.
            if (page == null || page.trashedAt != null) pageId = makePage(p, folderFor(p))
            else if (page.projectId != null) {
                // The project's own note becomes its page in Notes, details and all.
                pages.releaseFromProject(page.id, folderFor(p))
            } else fileByStage(p, page)
            val linked = links[p.id].orEmpty().mapNotNull { active[it.pageId] }.filter { it.id != pageId }
            write(pageId!!, p, reminders, expenses[p.id].orEmpty(), photos[p.id].orEmpty(), linked)
        }
        all.size
    }

    /** The Projects notebook, made the first time it's needed (or again if it's been deleted). */
    private suspend fun notebook(): String {
        prefs.getString(KEY_NOTEBOOK, null)?.let { id ->
            val nb = pages.get(id)
            if (nb != null && nb.trashedAt == null) return id
        }
        // A restored backup has the notebook but not this setting: find it by name.
        pages.activePages.first().firstOrNull { it.parentId == null && it.title == "Projects" && it.icon == "🛠️" }?.let {
            prefs.edit().putString(KEY_NOTEBOOK, it.id).apply()
            return it.id
        }
        val id = pages.createPage(title = "Projects", icon = "🛠️")
        prefs.edit().putString(KEY_NOTEBOOK, id).apply()
        return id
    }

    // ------------------------------------------------------------ Folders by stage

    /**
     * Pages that live in the Projects notebook follow their project's stage: Ideas, Planning,
     * In progress, On hold, or Completed projects under the year it was finished. A page put
     * somewhere else by hand stays where it was put.
     */
    private suspend fun fileByStage(p: ProjectEntity, page: PageEntity) {
        val managed = managedFolders()
        if (page.parentId !in managed) return
        val target = folderFor(p)
        if (page.parentId != target) pages.move(page.id, target)
    }

    /** The notebook and every folder this sync made in it. */
    private suspend fun managedFolders(): Set<String?> {
        val nb = notebook()
        val stage = STAGES.mapNotNull { prefs.getString(key(it.first), null) }
        val years = prefs.getString(folderKey(DONE_KEY), null)?.let { done ->
            pages.activePages.first().filter { it.parentId == done }.map { it.id }
        }.orEmpty()
        return (listOf(nb) + stage + years).toSet()
    }

    private fun key(status: ProjectStatus) = folderKey(status.name)
    private fun folderKey(name: String) = "folder_$name"

    /** The folder a project's page belongs in, made when first needed. */
    private suspend fun folderFor(p: ProjectEntity): String {
        val nb = notebook()
        ensureStageFolders(nb)
        if (p.status != ProjectStatus.DONE) return prefs.getString(key(p.status), null) ?: nb
        val done = prefs.getString(folderKey(DONE_KEY), null) ?: return nb
        val year = java.time.Instant.ofEpochMilli(p.completedAt ?: p.updatedAt)
            .atZone(java.time.ZoneId.systemDefault()).year.toString()
        val siblings = pages.activePages.first().filter { it.parentId == done }
        siblings.firstOrNull { it.title == year }?.let { return it.id }
        val id = pages.createPage(parentId = done, title = year, icon = "📅", folder = true)
        // Newest year first.
        siblings.filter { it.title.toIntOrNull() != null }.sortedByDescending { it.title }
            .firstOrNull { it.title < year }?.let { older -> pages.place(id, done, beforeId = older.id) }
        return id
    }

    /** Makes any missing stage folder, in stage order, and remembers it. */
    private suspend fun ensureStageFolders(nb: String) {
        val active = pages.activePages.first()
        fun alive(id: String?) = id != null && active.any { it.id == id && it.parentId == nb }
        (STAGES.map { (status, title, icon) -> Triple(key(status), title, icon) } + Triple(folderKey(DONE_KEY), DONE_TITLE, "✅"))
            .forEach { (k, title, icon) ->
                if (alive(prefs.getString(k, null))) return@forEach
                // A restored backup has the folders but not these settings: find them by name.
                val found = active.firstOrNull { it.parentId == nb && it.title == title }?.id
                val id = found?.also { pages.markFolder(it) } ?: pages.createPage(parentId = nb, title = title, icon = icon, folder = true)
                prefs.edit().putString(k, id).apply()
            }
    }

    private suspend fun makePage(p: ProjectEntity, parentId: String): String {
        val id = pages.createPage(parentId = parentId, title = p.title, icon = p.emoji)
        pages.setCover(id, p.colorIndex)
        db.projects().setPage(p.id, id)
        return id
    }

    private suspend fun write(
        pageId: String,
        p: ProjectEntity,
        reminders: List<ReminderEntity>,
        expenses: List<ProjectExpenseEntity>,
        photos: List<ProjectPhotoEntity>,
        linked: List<PageEntity>,
    ) {
        val page = pages.get(pageId) ?: return
        val existing = pages.blocksFor(pageId)
        val (gen, own) = existing.partition { it.id.startsWith(GEN) }
        // Pages exported before 1.30 keep the project's details on top. Otherwise they go under the
        // person's own notes, so nothing they wrote moves and handwriting stays where it was put.
        val atTop = gen.isNotEmpty() && gen.minOf { it.sortOrder } < (own.minOfOrNull { it.sortOrder } ?: Double.MAX_VALUE)
        val wanted = content(p, reminders, expenses, photos, linked, atTop)
        val same = gen.size == wanted.size && gen.sortedBy { it.sortOrder }.zip(wanted).all { (a, b) ->
            a.type == b.type && a.text == b.text && a.checked == b.checked && a.indent == b.indent
        }
        // The page takes the project's name when it first leaves the project; a name the person gives it stays.
        val title = if (page.title == NOTE_TITLE || page.title.isBlank()) p.title else page.title
        val headerSame = page.title == title && page.icon == p.emoji && page.coverColor == p.colorIndex
        if (same && headerSame) return

        // Pictures come over into the notes' own picture folder, so the page (and an export) has them.
        withContext(Dispatchers.IO) {
            wanted.filter { it.type == BlockType.IMAGE }.forEach { b ->
                val target = images.fileFor(b.text)
                if (!target.exists()) {
                    val source = projects.photoFile(b.text.removePrefix(PHOTO_PREFIX))
                    if (source.exists()) { target.parentFile?.mkdirs(); source.copyTo(target) }
                }
            }
        }
        // The person's own writing keeps its place; the project's part goes above or below it.
        val firstOwn = own.minOfOrNull { it.sortOrder } ?: 1_000.0
        val lastOwn = own.maxOfOrNull { it.sortOrder } ?: 0.0
        val blocks = wanted.mapIndexed { i, b ->
            b.copy(pageId = pageId, sortOrder = if (atTop) firstOwn - (wanted.size - i) else lastOwn + 1 + i)
        }
        val oldImages = gen.filter { it.type == BlockType.IMAGE }.map { it.text }.toSet() - wanted.map { it.text }.toSet()
        db.withTransaction {
            gen.forEach { db.blocks().delete(it.id) }
            db.blocks().upsertAll(blocks)
            if (atTop && own.none { it.type in TEXTUAL }) {
                db.blocks().upsert(BlockEntity(newId(), pageId, BlockType.PARAGRAPH, "", sortOrder = firstOwn + 1))
            }
            if (!headerSame) {
                if (page.title != title) pages.setTitle(pageId, title)
                if (page.icon != p.emoji) pages.setIcon(pageId, p.emoji)
                if (page.coverColor != p.colorIndex) pages.setCover(pageId, p.colorIndex)
            }
            pages.touch(pageId)
        }
        oldImages.forEach { images.deleteIfUnused(it) }
    }

    /** The project's part of its page, top to bottom. Ids are filled in by position. */
    private fun content(
        p: ProjectEntity,
        reminders: List<ReminderEntity>,
        expenses: List<ProjectExpenseEntity>,
        photos: List<ProjectPhotoEntity>,
        linked: List<PageEntity>,
        atTop: Boolean,
    ): List<BlockEntity> {
        val out = mutableListOf<Triple<BlockType, String, Pair<Boolean, Int>>>()
        fun add(type: BlockType, text: String, checked: Boolean = false, indent: Int = 0) { out += Triple(type, text, checked to indent) }
        val money = NumberFormat.getCurrencyInstance()
        fun cents(c: Long) = money.format(c / 100.0)

        if (atTop) add(BlockType.CALLOUT, "Kept in step with this project in Plan. Edit the project there; your own notes go under My notes at the bottom.")
        else {
            add(BlockType.DIVIDER, "")
            add(BlockType.H1, "Project details")
            add(BlockType.CALLOUT, "Kept in step with this project in Plan when you export. Your notes are above.")
        }

        // Overview: the facts at a glance, one per line.
        val topTasks = reminders.filter { it.projectId == p.id && it.parentId == null }
        add(BlockType.H2, "Overview")
        add(BlockType.BULLET, "Status: ${p.status.label()}")
        if (p.area.isNotBlank()) add(BlockType.BULLET, "Area: ${p.area.trim()}")
        p.startDate?.let { add(BlockType.BULLET, "Start: ${formatDate(it)}") }
        p.targetDate?.let { add(BlockType.BULLET, "Target: ${formatDate(it)}") }
        p.completedAt?.let { add(BlockType.BULLET, "Finished: ${formatDate(it)}") }
        if (topTasks.isNotEmpty()) add(BlockType.BULLET, "Tasks: ${topTasks.count { it.completedAt != null }} of ${topTasks.size} done")

        val spent = expenses.sumOf { it.amountCents }
        val budget = p.budgetCents
        if (budget != null || spent > 0) {
            add(BlockType.H2, "Budget")
            budget?.let { add(BlockType.BULLET, "Budget: ${cents(it)}") }
            add(BlockType.BULLET, "Spent: ${cents(spent)}")
            if (budget != null) {
                val left = budget - spent
                add(BlockType.BULLET, if (left >= 0) "Remaining: ${cents(left)}" else "Over budget: ${cents(-left)}")
            }
        }

        if (p.description.isNotBlank()) {
            add(BlockType.H2, "Description")
            p.description.trim().lines().forEach { add(BlockType.PARAGRAPH, it) }
        }

        if (topTasks.isNotEmpty()) {
            add(BlockType.H2, "Tasks")
            val subtasks = reminders.filter { it.parentId != null }.groupBy { it.parentId }
            fun task(t: ReminderEntity) {
                add(BlockType.TODO, t.title + (t.dueAt?.takeIf { t.completedAt == null }?.let { "  (due ${formatDate(it)})" } ?: ""), t.completedAt != null)
                subtasks[t.id].orEmpty().sortedBy { it.sortOrder }.forEach { s -> add(BlockType.TODO, s.title, s.completedAt != null, indent = 1) }
            }
            val (done, open) = topTasks.partition { it.completedAt != null }
            if (open.isNotEmpty()) {
                add(BlockType.H3, "To do")
                open.sortedWith(compareBy<ReminderEntity> { it.dueAt ?: Long.MAX_VALUE }.thenBy { it.sortOrder }).forEach(::task)
            }
            if (done.isNotEmpty()) {
                add(BlockType.H3, "Done")
                done.sortedByDescending { it.completedAt }.forEach(::task)
            }
        }

        if (expenses.isNotEmpty()) {
            add(BlockType.H2, "Costs")
            expenses.groupBy { it.category }.toSortedMap().forEach { (cat, list) ->
                add(BlockType.H3, "${cat.label()} (${cents(list.sumOf { it.amountCents })})")
                list.sortedBy { it.date }.forEach { e ->
                    add(BlockType.BULLET, buildList {
                        add(e.title.ifBlank { cat.label() })
                        add(cents(e.amountCents))
                        if (e.vendor.isNotBlank()) add(e.vendor.trim())
                        add(formatDate(e.date))
                    }.joinToString("  ·  "))
                }
            }
            add(BlockType.PARAGRAPH, "Total: ${cents(spent)}")
        }

        if (photos.isNotEmpty()) {
            add(BlockType.H2, "Photos")
            photos.groupBy { it.kind }.toSortedMap().forEach { (kind, list) ->
                add(BlockType.H3, kind.label())
                list.sortedBy { it.takenAt }.forEach { ph ->
                    add(BlockType.IMAGE, PHOTO_PREFIX + ph.file)
                    ph.caption.trim().takeIf { it.isNotEmpty() }?.let { add(BlockType.PARAGRAPH, it) }
                }
            }
        }

        if (linked.isNotEmpty()) {
            add(BlockType.H2, "Linked notes")
            linked.forEach { add(BlockType.BULLET, (it.icon?.plus(" ") ?: "") + it.title.ifBlank { "Untitled" }) }
        }

        if (atTop) {
            add(BlockType.DIVIDER, "")
            add(BlockType.H2, "My notes")
        }
        return out.mapIndexed { i, (type, text, ci) ->
            BlockEntity(id = "$GEN${p.id}-$i", pageId = "", type = type, text = text, checked = ci.first, indent = ci.second, sortOrder = 0.0)
        }
    }

    private fun ProjectStatus.label() = when (this) {
        ProjectStatus.IDEA -> "Idea"
        ProjectStatus.PLANNING -> "Planning"
        ProjectStatus.IN_PROGRESS -> "In progress"
        ProjectStatus.ON_HOLD -> "On hold"
        ProjectStatus.DONE -> "Done"
    }

    private fun app.onespace.data.db.ExpenseCategory.label() = name.lowercase().replaceFirstChar { it.uppercase() }

    private fun PhotoKind.label() = when (this) {
        PhotoKind.BEFORE -> "Before"
        PhotoKind.PROGRESS -> "Progress"
        PhotoKind.AFTER -> "After"
        PhotoKind.PURCHASED -> "Purchased"
        PhotoKind.RECEIPT -> "Receipts"
        PhotoKind.NONE -> "Other photos"
    }

    companion object {
        const val GEN = "psync-"
        const val PHOTO_PREFIX = "project-"
        const val KEY_NOTEBOOK = "notebook"
        const val NOTE_TITLE = "Project Notes"
        const val NOTES_HEADING = "Notes"
        const val IDEAS_HEADING = "Ideas"
        const val KEY_PRIVATE_DONE = "private_notes_1_30"
        const val DONE_KEY = "DONE"
        const val DONE_TITLE = "Completed projects"
        val STAGES = listOf(
            Triple(ProjectStatus.IN_PROGRESS, "In progress", "🔨"),
            Triple(ProjectStatus.PLANNING, "Planning", "📝"),
            Triple(ProjectStatus.IDEA, "Ideas", "💡"),
            Triple(ProjectStatus.ON_HOLD, "On hold", "⏸️"),
        )
        val TEXTUAL = setOf(
            BlockType.PARAGRAPH, BlockType.H1, BlockType.H2, BlockType.H3, BlockType.TODO, BlockType.BULLET,
            BlockType.NUMBERED, BlockType.QUOTE, BlockType.CALLOUT, BlockType.CODE,
        )
    }
}
