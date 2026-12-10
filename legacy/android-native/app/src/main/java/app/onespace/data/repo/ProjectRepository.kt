package app.onespace.data.repo

import android.content.ContentResolver
import android.net.Uri
import androidx.room.withTransaction
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ProjectExpenseEntity
import app.onespace.data.db.ProjectNoteEntity
import app.onespace.data.db.ProjectPhotoEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.util.newId
import app.onespace.util.now
import app.onespace.work.ReminderScheduler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Home projects with their costs, photos and linked notes. Tasks are reminders with a projectId. */
class ProjectRepository(
    private val db: OnespaceDatabase,
    filesDir: File,
    private val scheduler: ReminderScheduler,
    private val pages: PageRepository? = null,
) {
    private val dao = db.projects()
    private val photoDir = File(filesDir, "project_photos")

    val all = dao.observeAll()
    val allExpenses = dao.observeAllExpenses()
    val allPhotos = dao.observeAllPhotos()
    val allNoteLinks = dao.observeAllNoteLinks()
    fun observe(id: String) = dao.observe(id)
    fun expenses(id: String) = dao.observeExpenses(id)
    fun photos(id: String) = dao.observePhotos(id)
    fun noteLinks(id: String) = dao.observeNoteLinks(id)
    fun linksForPage(pageId: String) = dao.observeLinksForPage(pageId)
    suspend fun get(id: String) = dao.get(id)

    fun photoFile(name: String) = File(photoDir, name)

    suspend fun create(
        title: String, emoji: String = "🔨", colorIndex: Int = 0, status: ProjectStatus = ProjectStatus.PLANNING,
        iconPhoto: String? = null,
    ): String {
        val id = newId()
        val t = now()
        dao.upsert(ProjectEntity(id, title.trim(), emoji, colorIndex, status, sortOrder = (dao.maxSort() ?: 0.0) + 1, createdAt = t, updatedAt = t, iconPhoto = iconPhoto))
        return id
    }

    /** Stores a photo to use as a project's icon, small and upright; returns its file name. */
    suspend fun importIcon(resolver: ContentResolver, uri: Uri): String? =
        importScaledImage(resolver, uri, photoDir, maxPx = 640)?.file

    /** Deletes an icon photo that was picked but never kept. */
    suspend fun discardIcon(name: String) {
        if (dao.iconUses(name) == 0) withContext(Dispatchers.IO) { File(photoDir, name).delete() }
    }

    suspend fun save(p: ProjectEntity) {
        val existing = dao.get(p.id)
        val wasDone = existing?.status == ProjectStatus.DONE
        val completedAt = when {
            p.status == ProjectStatus.DONE && !wasDone -> now()
            p.status != ProjectStatus.DONE -> null
            else -> p.completedAt
        }
        // A screen may hold a copy from before the project got its Notes page; keep the link.
        dao.upsert(p.copy(updatedAt = now(), completedAt = completedAt, pageId = p.pageId ?: existing?.pageId))
        // A replaced icon photo isn't needed anymore.
        existing?.iconPhoto?.takeIf { it != p.iconPhoto }?.let { old -> withContext(Dispatchers.IO) { File(photoDir, old).delete() } }
    }

    /**
     * Deletes the project with its costs, photos (and their files), note links and tasks. Linked notes
     * stay; the project's own page in Notes goes to the Notes trash, where it can still be restored.
     */
    suspend fun delete(id: String) {
        val project = dao.get(id)
        val pageId = project?.pageId
        val photos = dao.photos(id)
        val ideaFiles = dao.ideas(id).mapNotNull { it.file }
        val tasks = db.reminders().idsInProject(id)
        db.withTransaction {
            db.reminders().deleteForProject(id)
            db.reminders().deleteOrphans()
            dao.delete(id)
        }
        tasks.forEach { scheduler.cancelReminder(it) }
        if (pageId != null) pages?.trash(pageId)
        withContext(Dispatchers.IO) {
            photos.forEach { File(photoDir, it.file).delete() }
            ideaFiles.forEach { File(photoDir, it).delete() }
            project?.iconPhoto?.let { File(photoDir, it).delete() }
        }
    }

    suspend fun saveExpense(e: ProjectExpenseEntity) { dao.upsertExpense(e); touch(e.projectId) }
    suspend fun deleteExpense(e: ProjectExpenseEntity) { dao.deleteExpense(e.id); touch(e.projectId) }

    suspend fun addPhoto(projectId: String, resolver: ContentResolver, uri: Uri, kind: PhotoKind): Boolean {
        val stored = importScaledImage(resolver, uri, photoDir, maxPx = 2400) ?: return false
        dao.upsertPhoto(ProjectPhotoEntity(newId(), projectId, stored.file, stored.aspect, kind = kind, takenAt = now()))
        touch(projectId)
        return true
    }

    suspend fun savePhoto(p: ProjectPhotoEntity) = dao.upsertPhoto(p)

    suspend fun deletePhoto(p: ProjectPhotoEntity) {
        dao.deletePhoto(p.id)
        withContext(Dispatchers.IO) { File(photoDir, p.file).delete() }
    }

    suspend fun linkNote(projectId: String, pageId: String) { dao.link(ProjectNoteEntity(projectId, pageId, now())); touch(projectId) }
    suspend fun unlinkNote(projectId: String, pageId: String) = dao.unlink(projectId, pageId)

    private suspend fun touch(id: String) { dao.get(id)?.let { dao.upsert(it.copy(updatedAt = now())) } }
}
