package app.onespace.ui.plan

import app.onespace.ui.plan.projects.IdeasNotePreview
import app.onespace.ui.plan.projects.TAG_CHOICES
import app.onespace.ui.plan.projects.emoji
import app.onespace.ui.plan.projects.label
import app.onespace.ui.plan.reminders.label

import kotlin.math.roundToInt
import android.content.ContentResolver
import android.net.Uri
import androidx.compose.runtime.mutableStateMapOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.db.PageEntity
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ProjectExpenseEntity
import app.onespace.data.db.ProjectPhotoEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.data.db.ReminderEntity
import app.onespace.data.db.ReminderListEntity
import app.onespace.data.repo.dueDate
import app.onespace.data.repo.parseQuickAdd
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter

// ---------------------------------------------------------------- Reminders

enum class SmartList(val route: String, val label: String) {
    TODAY("today", "Today"),
    SCHEDULED("scheduled", "Scheduled"),
    FLAGGED("flagged", "Flagged"),
    ALL("all", "All"),
    DONE("done", "Done"),
}

data class RemindersData(
    val lists: List<ReminderListEntity> = emptyList(),
    val reminders: List<ReminderEntity> = emptyList(),
    val projects: Map<String, ProjectEntity> = emptyMap(),
    val loaded: Boolean = false,
    /** Subtasks by parent id. [reminders] holds top-level reminders only. */
    val children: Map<String, List<ReminderEntity>> = emptyMap(),
    /** Photos per reminder or subtask id. */
    val photos: Map<String, List<app.onespace.data.db.ReminderPhotoEntity>> = emptyMap(),
) {
    val photoCounts: Map<String, Int> get() = photos.mapValues { it.value.size }

    /** Done and total subtasks, or null when there are none. */
    fun subtaskProgress(id: String): Pair<Int, Int>? =
        children[id]?.takeIf { it.isNotEmpty() }?.let { l -> l.count { it.completedAt != null } to l.size }

    /** Photos on a reminder and its subtasks together. */
    fun photosIn(id: String): Int = (photoCounts[id] ?: 0) + children[id].orEmpty().sumOf { photoCounts[it.id] ?: 0 }

    val listMap: Map<String, ReminderListEntity> by lazy { lists.associateBy { it.id } }
    val open: List<ReminderEntity> by lazy { reminders.filter { it.completedAt == null } }

    fun count(s: SmartList, today: LocalDate = LocalDate.now()): Int = when (s) {
        SmartList.TODAY -> open.count { r -> r.dueDate()?.let { !it.isAfter(today) } == true }
        SmartList.SCHEDULED -> open.count { it.dueAt != null }
        SmartList.FLAGGED -> open.count { it.flagged }
        SmartList.ALL -> open.size
        SmartList.DONE -> reminders.count { it.completedAt != null }
    }

    fun countIn(listId: String) = open.count { it.listId == listId }

    /** Reminders due today (done or not), for the Today progress ring. */
    fun todayProgress(today: LocalDate = LocalDate.now()): Pair<Int, Int> {
        val due = reminders.filter { r ->
            val d = r.dueDate() ?: return@filter false
            if (r.completedAt != null) {
                // Done today counts toward today even if it was due earlier.
                java.time.Instant.ofEpochMilli(r.completedAt).atZone(java.time.ZoneId.systemDefault()).toLocalDate() == today && !d.isAfter(today)
            } else !d.isAfter(today)
        }
        return due.count { it.completedAt != null } to due.size
    }
}

/** A titled group of reminders in a list view. */
data class ReminderSection(val title: String?, val items: List<ReminderEntity>, val danger: Boolean = false)

private val dayFmt = DateTimeFormatter.ofPattern("EEEE, MMM d")
private val monthFmt = DateTimeFormatter.ofPattern("MMMM yyyy")

/** What a smart list or a user list shows, already grouped. */
fun sectionsFor(
    data: RemindersData,
    smart: SmartList?,
    listId: String?,
    showCompleted: Boolean,
    today: LocalDate = LocalDate.now(),
): List<ReminderSection> {
    val open = data.open
    fun byDue(list: List<ReminderEntity>) = list.sortedWith(compareBy<ReminderEntity> { it.dueAt ?: Long.MAX_VALUE }.thenBy { it.sortOrder })
    return when (smart) {
        SmartList.TODAY -> {
            val due = open.filter { r -> r.dueDate()?.let { !it.isAfter(today) } == true }
            listOf(
                ReminderSection("Overdue", byDue(due.filter { it.dueDate()!!.isBefore(today) }), danger = true),
                ReminderSection("Today", byDue(due.filter { it.dueDate() == today })),
            ).filter { it.items.isNotEmpty() }
        }
        SmartList.SCHEDULED -> {
            val dated = byDue(open.filter { it.dueAt != null })
            val groups = linkedMapOf<String, MutableList<ReminderEntity>>()
            var overdue = false
            dated.forEach { r ->
                val d = r.dueDate()!!
                val key = when {
                    d.isBefore(today) -> "Overdue".also { overdue = true }
                    d == today -> "Today"
                    d == today.plusDays(1) -> "Tomorrow"
                    d.isBefore(today.plusDays(7)) -> d.format(dayFmt)
                    else -> d.format(monthFmt)
                }
                groups.getOrPut(key) { mutableListOf() }.add(r)
            }
            groups.map { (k, v) -> ReminderSection(k, v, danger = k == "Overdue" && overdue) }
        }
        SmartList.FLAGGED -> listOf(ReminderSection(null, byDue(open.filter { it.flagged })))
        SmartList.ALL -> {
            val sections = data.lists.map { l -> ReminderSection(l.title, open.filter { it.listId == l.id }.sortedBy { it.sortOrder }) }
            val projectTasks = open.filter { it.listId == null || it.listId !in data.listMap }
            (sections + ReminderSection("Project tasks", byDue(projectTasks))).filter { it.items.isNotEmpty() }
        }
        SmartList.DONE -> listOf(ReminderSection(null, data.reminders.filter { it.completedAt != null }.sortedByDescending { it.completedAt }))
        null -> {
            val inList = data.reminders.filter { it.listId == listId }
            val pending = inList.filter { it.completedAt == null }.sortedBy { it.sortOrder }
            val done = inList.filter { it.completedAt != null }.sortedByDescending { it.completedAt }
            listOfNotNull(
                ReminderSection(null, pending),
                if (showCompleted && done.isNotEmpty()) ReminderSection("Completed", done) else null,
            )
        }
    }
}

class RemindersViewModel(private val c: AppContainer) : ViewModel() {
    val data: StateFlow<RemindersData> = combine(c.reminders.lists, c.reminders.all, c.projects.all, c.reminders.allPhotos) { l, r, p, photos ->
        val (subs, top) = r.partition { it.parentId != null }
        RemindersData(
            l, top, p.associateBy { it.id }, true,
            children = subs.groupBy { it.parentId!! },
            photos = photos.groupBy { it.reminderId },
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RemindersData())

    private val deleted = mutableMapOf<String, app.onespace.data.repo.DeletedReminder>()

    fun photoFile(name: String) = c.reminders.photoFile(name)

    /** Reminders just ticked: shown as done for a moment before they leave the list (tap again to undo). */
    val finishing = mutableStateMapOf<String, Boolean>()
    private val jobs = mutableMapOf<String, Job>()

    fun toggle(r: ReminderEntity, onMoved: (LocalDate) -> Unit = {}) {
        if (r.completedAt != null) { viewModelScope.launch { c.reminders.uncomplete(r) }; return }
        if (finishing.remove(r.id) != null) { jobs.remove(r.id)?.cancel(); return }
        finishing[r.id] = true
        jobs[r.id] = viewModelScope.launch {
            delay(900)
            val moved = c.reminders.complete(r)
            finishing.remove(r.id); jobs.remove(r.id)
            moved?.let(onMoved)
        }
    }

    /** Adds a reminder from typed text, reading dates and flags out of it. */
    fun quickAdd(text: String, listId: String?, projectId: String? = null, defaultToday: Boolean = false, flagged: Boolean = false) {
        if (text.isBlank()) return
        val q = parseQuickAdd(text)
        viewModelScope.launch {
            c.reminders.create(
                q.title, listId = listId, projectId = projectId,
                date = q.date ?: if (defaultToday) LocalDate.now() else null, time = q.time,
                priority = q.priority, flagged = q.flagged || flagged,
            )
        }
    }

    fun save(r: ReminderEntity) = viewModelScope.launch { c.reminders.save(r) }

    /** Saves a reminder started from a blank details sheet; a blank title discards it. */
    fun saveNew(r: ReminderEntity) {
        if (r.title.isBlank()) return
        viewModelScope.launch { c.reminders.insert(r) }
    }

    /** A blank reminder for the details sheet. */
    fun draft(listId: String?, projectId: String? = null, date: LocalDate? = null): ReminderEntity {
        val t = System.currentTimeMillis()
        return ReminderEntity(
            id = app.onespace.util.newId(), title = "", listId = listId, projectId = projectId,
            dueAt = date?.let { app.onespace.data.repo.dueMillis(it, null) }, sortOrder = 0.0, createdAt = t, updatedAt = t,
        )
    }

    fun delete(r: ReminderEntity) = viewModelScope.launch { deleted[r.id] = c.reminders.delete(r) }
    fun restore(r: ReminderEntity) = viewModelScope.launch {
        c.reminders.restore(deleted.remove(r.id) ?: app.onespace.data.repo.DeletedReminder(r, emptyList(), emptyList()))
    }
    fun toggleSubtask(s: ReminderEntity) = viewModelScope.launch {
        c.reminders.save(s.copy(completedAt = if (s.completedAt == null) System.currentTimeMillis() else null))
    }
    fun toggleFlag(r: ReminderEntity) = viewModelScope.launch { c.reminders.save(r.copy(flagged = !r.flagged)) }
    fun clearCompleted(listId: String?) = viewModelScope.launch { c.reminders.clearCompleted(listId) }
    fun createList(title: String, emoji: String?, color: Int, onCreated: (String) -> Unit = {}) =
        viewModelScope.launch { onCreated(c.reminders.createList(title, emoji, color)) }
    fun saveList(l: ReminderListEntity) = viewModelScope.launch { c.reminders.saveList(l) }
    fun deleteList(id: String) = viewModelScope.launch { c.reminders.deleteList(id) }
}

/** Subtasks and photos for the reminder open in the details sheet. */
class ReminderDetailViewModel(private val id: String, private val c: AppContainer) : ViewModel() {
    val subtasks = c.reminders.children(id).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val photos = c.reminders.familyPhotos(id).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** A new reminder is written once something hangs off it (a subtask or a photo). */
    suspend fun persist(r: ReminderEntity) { if (c.reminders.get(r.id) == null) c.reminders.insert(r) }

    fun addSubtask(parent: ReminderEntity, title: String, isNew: Boolean) = viewModelScope.launch {
        if (isNew) persist(parent)
        c.reminders.addSubtask(parent, title)
    }
    fun toggle(s: ReminderEntity) = viewModelScope.launch {
        c.reminders.save(s.copy(completedAt = if (s.completedAt == null) System.currentTimeMillis() else null))
    }
    fun rename(s: ReminderEntity, title: String) = viewModelScope.launch { if (title.isNotBlank()) c.reminders.save(s.copy(title = title.trim())) }
    fun deleteSubtask(s: ReminderEntity) = viewModelScope.launch { c.reminders.delete(s) }

    fun addPhotos(parent: ReminderEntity, isNew: Boolean, targetId: String, resolver: ContentResolver, uris: List<Uri>, onFailed: () -> Unit) =
        viewModelScope.launch {
            if (isNew) persist(parent)
            var failed = false
            uris.forEach { if (!c.reminders.addPhoto(targetId, resolver, it)) failed = true }
            if (failed) onFailed()
        }
    fun deletePhoto(p: app.onespace.data.db.ReminderPhotoEntity) = viewModelScope.launch { c.reminders.deletePhoto(p) }
    fun photoFile(name: String) = c.reminders.photoFile(name)
}

// ---------------------------------------------------------------- Projects

data class ProjectSummary(
    val project: ProjectEntity,
    val tasksDone: Int,
    val tasksTotal: Int,
    val spentCents: Long,
    val cover: ProjectPhotoEntity?,
    val photoCount: Int,
    val noteCount: Int,
    /** Everything about the project in one lowercase string, so old projects can be found later. */
    val searchText: String = "",
) {
    /** 0..1 share of tasks checked off, or null when the project has no tasks yet. */
    val progress: Float? get() = if (tasksTotal == 0) null else tasksDone / tasksTotal.toFloat()
    val percent: Int get() = ((progress ?: 0f) * 100).roundToInt()
}

class ProjectsViewModel(private val c: AppContainer) : ViewModel() {
    private val linkedNotes = combine(c.projects.allNoteLinks, c.pages.activePages) { links, pages ->
        val byId = pages.associateBy { it.id }
        links.groupBy { it.projectId }.mapValues { (_, v) -> v.mapNotNull { byId[it.pageId]?.title } }
    }

    val summaries: StateFlow<List<ProjectSummary>?> = combine(
        c.projects.all, c.reminders.all, c.projects.allExpenses, c.projects.allPhotos, linkedNotes,
    ) { projects, reminders, expenses, photos, notes ->
        val tasks = reminders.filter { it.projectId != null }.groupBy { it.projectId }
        val costs = expenses.groupBy { it.projectId }
        val pics = photos.groupBy { it.projectId }
        projects.map { p ->
            val t = tasks[p.id].orEmpty()
            val ps = pics[p.id].orEmpty()
            val ex = costs[p.id].orEmpty()
            val n = notes[p.id].orEmpty()
            val year = (p.completedAt ?: p.startDate ?: p.createdAt).let { java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneId.systemDefault()).year }
            ProjectSummary(
                p, t.count { it.completedAt != null }, t.size, ex.sumOf { it.amountCents },
                ps.firstOrNull { it.kind == PhotoKind.AFTER && p.status == ProjectStatus.DONE } ?: ps.firstOrNull { it.kind != PhotoKind.RECEIPT && it.kind != PhotoKind.PURCHASED },
                ps.size, n.size,
                searchText = buildList {
                    add(p.title); add(p.area); add(p.description); add(p.status.name.replace('_', ' ')); add(year.toString())
                    t.forEach { add(it.title); add(it.notes) }
                    ex.forEach { add(it.title); add(it.vendor); add(it.notes) }
                    ps.forEach { add(it.caption) }
                    addAll(n)
                }.joinToString(" \u0000 ").lowercase(),
            )
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** Creates a project. It stays in the Plan tab until "Export projects as notes" puts it in Notes. */
    @Suppress("UNUSED_PARAMETER")
    fun create(title: String, emoji: String, color: Int, notesParent: String?, iconPhoto: String?, onCreated: (String) -> Unit) =
        viewModelScope.launch {
            val id = c.projects.create(title, emoji, color, iconPhoto = iconPhoto)
            onCreated(id)
        }

    /** Writes every project into Notes, filed by stage; reports how many. */
    fun exportToNotes(onDone: (Int) -> Unit) = viewModelScope.launch {
        val n = runCatching { c.projectNotes.exportAll() }.getOrDefault(-1)
        onDone(n)
    }

    fun photoFile(name: String) = c.projects.photoFile(name)
}

class ProjectDetailViewModel(private val id: String, private val c: AppContainer) : ViewModel() {
    val project = c.projects.observe(id).stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val tasks = c.reminders.forProject(id).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val expenses = c.projects.expenses(id).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val photos = c.projects.photos(id).map { list -> list.sortedBy { TAG_CHOICES.indexOf(it.kind) } }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val allPages: StateFlow<List<PageEntity>> = c.pages.activePages.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val notes: StateFlow<List<PageEntity>> = combine(c.projects.noteLinks(id), c.pages.activePages) { links, pages ->
        val byId = pages.associateBy { it.id }
        links.mapNotNull { byId[it.pageId] }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    fun save(p: ProjectEntity) = viewModelScope.launch { c.projects.save(p) }
    fun delete(onDone: () -> Unit) = viewModelScope.launch { c.projects.delete(id); onDone() }

    fun saveExpense(e: ProjectExpenseEntity) = viewModelScope.launch { c.projects.saveExpense(e) }
    fun deleteExpense(e: ProjectExpenseEntity) = viewModelScope.launch { c.projects.deleteExpense(e) }

    fun addPhotos(resolver: ContentResolver, uris: List<Uri>, kind: PhotoKind, onFailed: () -> Unit) =
        addTaggedPhotos(resolver, uris.map { it to kind }, onFailed)

    /** Adds photos, each with its own tag, then clears any camera shots that were waiting. */
    fun addTaggedPhotos(resolver: ContentResolver, photos: List<Pair<Uri, PhotoKind>>, onFailed: () -> Unit, onDone: () -> Unit = {}) = viewModelScope.launch {
        var failed = false
        photos.forEach { (uri, kind) -> if (!c.projects.addPhoto(id, resolver, uri, kind)) failed = true }
        if (failed) onFailed()
        onDone()
    }

    // ---------- Ideas: the project's own note
    /** Pictures, links or text added to the end of the project's note; [onDone] gets the note's id. */
    private fun addToNote(items: suspend () -> List<app.onespace.data.repo.ProjectNoteSync.NoteAddition>, onFailed: () -> Unit, onDone: (String) -> Unit, section: String? = null) =
        viewModelScope.launch {
            val list = items()
            if (list.isEmpty()) { onFailed(); return@launch }
            val pageId = c.projectNotes.appendToNote(id, list, section) ?: return@launch
            refreshNote()
            onDone(pageId)
        }

    fun addIdeaPhotos(resolver: ContentResolver, uris: List<Uri>, onFailed: () -> Unit, onDone: (String) -> Unit) {
        var failed = false
        addToNote({
            uris.mapNotNull { u -> c.images.import(resolver, u).also { if (it == null) failed = true } }
                .map { app.onespace.data.repo.ProjectNoteSync.NoteAddition.Picture(it) }
        }, onFailed, { if (failed) onFailed(); onDone(it) }, section = app.onespace.data.repo.ProjectNoteSync.IDEAS_HEADING)
    }

    fun addIdeaLink(url: String, note: String, onDone: (String) -> Unit) = addToNote({
        listOfNotNull(
            app.onespace.data.repo.ProjectNoteSync.NoteAddition.Link(url),
            note.takeIf { it.isNotBlank() }?.let { app.onespace.data.repo.ProjectNoteSync.NoteAddition.Text(it) },
        )
    }, {}, onDone)

    /** Puts a copy of a project photo at the end of Project Notes, to write on; [onDone] gets the note. */
    fun markUpInNote(photo: ProjectPhotoEntity, onDone: (String) -> Unit) = viewModelScope.launch {
        val src = c.projects.photoFile(photo.file)
        val name = app.onespace.util.newId() + "." + photo.file.substringAfterLast('.', "jpg")
        val ok = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching { val t = c.images.fileFor(name); t.parentFile?.mkdirs(); src.copyTo(t); true }.getOrDefault(false)
        }
        if (!ok) return@launch
        val label = listOfNotNull(
            photo.kind.takeIf { it != PhotoKind.NONE }?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
            java.time.Instant.ofEpochMilli(photo.takenAt).atZone(java.time.ZoneId.systemDefault()).toLocalDate()
                .format(java.time.format.DateTimeFormatter.ofPattern("MMM d")),
            photo.caption.takeIf { it.isNotBlank() },
        ).joinToString(" · ")
        val pageId = c.projectNotes.appendToNote(id, listOf(
            app.onespace.data.repo.ProjectNoteSync.NoteAddition.Text(label),
            app.onespace.data.repo.ProjectNoteSync.NoteAddition.Picture(app.onespace.data.repo.StoredImage(name, photo.aspect)),
        )) ?: return@launch
        refreshNote()
        onDone(pageId)
    }

        /** The note's id, making it if needed (for "Write"). */
    fun withNote(onReady: (String) -> Unit) = viewModelScope.launch { c.projectNotes.ensureNote(id)?.let { refreshNote(); onReady(it) } }

    private val _note = kotlinx.coroutines.flow.MutableStateFlow<IdeasNotePreview?>(null)
    val note: StateFlow<IdeasNotePreview?> = _note

    /** Re-reads the note for the preview card (on open, and when coming back from it). */
    fun refreshNote() = viewModelScope.launch {
        val pageId = c.projectNotes.ensureNote(id) ?: return@launch
        val page = c.pages.get(pageId) ?: return@launch
        val blocks = c.pages.blocksFor(pageId)
        val own = blocks.filter { !it.id.startsWith("psync-") }
        val pics = own.filter { it.type == app.onespace.data.db.BlockType.IMAGE }
        val items = app.onespace.ui.notes.canvas.decodeItems(c.pages.items(pageId)).filter { it.kind == app.onespace.ui.notes.canvas.ItemKind.IMAGE }
        _note.value = IdeasNotePreview(
            pageId = pageId, title = page.title,
            pictures = (pics.map { c.images.fileFor(it.text) } + items.map { c.images.fileFor(it.file) }).reversed(),
            photoCount = pics.size + items.size,
            linkCount = own.count { it.type == app.onespace.data.db.BlockType.LINK },
            hasWriting = own.any { it.type != app.onespace.data.db.BlockType.IMAGE && it.type != app.onespace.data.db.BlockType.LINK && it.text.isNotBlank() && it.text != "Ideas" } ||
                c.pages.ink(pageId).length > 40,
            updatedAt = page.updatedAt,
        )
    }
    fun savePhoto(p: ProjectPhotoEntity) = viewModelScope.launch { c.projects.savePhoto(p) }
    fun deletePhoto(p: ProjectPhotoEntity) = viewModelScope.launch { c.projects.deletePhoto(p) }
    fun photoFile(name: String) = c.projects.photoFile(name)

    fun linkNote(pageId: String) = viewModelScope.launch { c.projects.linkNote(id, pageId) }
    fun unlinkNote(pageId: String) = viewModelScope.launch { c.projects.unlinkNote(id, pageId) }

    /** Starts a note for this project in the Quick notes notebook and links it. */
    fun newNote(onCreated: (String) -> Unit) = viewModelScope.launch {
        val p = project.value
        val pageId = c.pages.createPage(parentId = app.onespace.capture.QuickCapture.quickNotes(c), title = p?.title?.let { "$it notes" } ?: "", icon = p?.emoji)
        c.projects.linkNote(id, pageId)
        onCreated(pageId)
    }
}

/** Projects a note is linked to, and linking from the note side. */
class NoteProjectsViewModel(private val pageId: String, private val c: AppContainer) : ViewModel() {
    val projects = c.projects.all.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())
    val linked: StateFlow<Set<String>> = combine(c.projects.linksForPage(pageId), c.projects.all) { links, all ->
        val ids = all.map { it.id }.toSet()
        links.map { it.projectId }.filter { it in ids }.toSet()
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptySet())

    fun toggle(projectId: String) = viewModelScope.launch {
        if (projectId in linked.value) c.projects.unlinkNote(projectId, pageId) else c.projects.linkNote(projectId, pageId)
    }

    fun createAndLink(title: String, emoji: String = "🔨", color: Int = 0, notesParent: String? = null, iconPhoto: String? = null) = viewModelScope.launch {
        val id = c.projects.create(title, emoji, color, iconPhoto = iconPhoto)
        c.projects.linkNote(id, pageId)
    }
}
