package app.onespace.data.db

import androidx.room.Dao
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface ReminderDao {
    @Query("SELECT * FROM reminder_lists ORDER BY sortOrder")
    fun observeLists(): Flow<List<ReminderListEntity>>

    @Query("SELECT * FROM reminders ORDER BY sortOrder")
    fun observeAll(): Flow<List<ReminderEntity>>

    @Query("SELECT * FROM reminders WHERE projectId = :projectId ORDER BY sortOrder")
    fun observeForProject(projectId: String): Flow<List<ReminderEntity>>

    @Query("SELECT * FROM reminders WHERE id = :id")
    suspend fun get(id: String): ReminderEntity?

    @Query("SELECT * FROM reminders WHERE completedAt IS NULL AND dueAt IS NOT NULL")
    suspend fun pendingWithDates(): List<ReminderEntity>

    @Query("SELECT MAX(sortOrder) FROM reminders")
    suspend fun maxSort(): Double?

    @Query("SELECT MAX(sortOrder) FROM reminder_lists")
    suspend fun maxListSort(): Double?

    @Query("SELECT COUNT(*) FROM reminder_lists")
    suspend fun listCount(): Int

    @Upsert suspend fun upsert(r: ReminderEntity)
    @Upsert suspend fun upsertList(l: ReminderListEntity)

    @Query("DELETE FROM reminders WHERE id = :id")
    suspend fun delete(id: String)

    @Query("SELECT id FROM reminders WHERE listId = :listId")
    suspend fun idsInList(listId: String): List<String>

    @Query("DELETE FROM reminders WHERE listId = :listId AND projectId IS NULL")
    suspend fun deleteInList(listId: String)

    @Query("UPDATE reminders SET listId = NULL WHERE listId = :listId")
    suspend fun detachList(listId: String)

    @Query("DELETE FROM reminder_lists WHERE id = :id")
    suspend fun deleteList(id: String)

    @Query("SELECT id FROM reminders WHERE projectId = :projectId")
    suspend fun idsInProject(projectId: String): List<String>

    @Query("DELETE FROM reminders WHERE projectId = :projectId")
    suspend fun deleteForProject(projectId: String)

    @Query("DELETE FROM reminders WHERE completedAt IS NOT NULL AND parentId IS NULL AND (:listId IS NULL OR listId = :listId)")
    suspend fun clearCompleted(listId: String?)

    // ---------- Subtasks and photos

    @Query("SELECT * FROM reminders WHERE parentId = :parentId ORDER BY sortOrder")
    fun observeChildren(parentId: String): Flow<List<ReminderEntity>>

    @Query("SELECT * FROM reminders WHERE parentId = :parentId ORDER BY sortOrder")
    suspend fun children(parentId: String): List<ReminderEntity>

    /** Subtasks whose parent is gone. */
    @Query("DELETE FROM reminders WHERE parentId IS NOT NULL AND parentId NOT IN (SELECT id FROM reminders)")
    suspend fun deleteOrphans()

    @Query("SELECT * FROM reminder_photos WHERE reminderId = :id OR reminderId IN (SELECT id FROM reminders WHERE parentId = :id) ORDER BY createdAt")
    fun observeFamilyPhotos(id: String): Flow<List<ReminderPhotoEntity>>

    @Query("SELECT * FROM reminder_photos WHERE reminderId IN (:ids)")
    suspend fun photosFor(ids: List<String>): List<ReminderPhotoEntity>

    @Query("SELECT * FROM reminder_photos")
    fun observeAllPhotos(): Flow<List<ReminderPhotoEntity>>

    @Query("SELECT file FROM reminder_photos")
    suspend fun allPhotoFiles(): List<String>

    @Upsert suspend fun upsertPhoto(p: ReminderPhotoEntity)
    @Upsert suspend fun upsertPhotos(p: List<ReminderPhotoEntity>)
    @Upsert suspend fun upsertAll(r: List<ReminderEntity>)

    @Query("DELETE FROM reminder_photos WHERE id = :id")
    suspend fun deletePhoto(id: String)
}

@Dao
interface ProjectDao {
    @Query("SELECT * FROM projects ORDER BY sortOrder")
    fun observeAll(): Flow<List<ProjectEntity>>

    @Query("SELECT * FROM projects WHERE id = :id")
    fun observe(id: String): Flow<ProjectEntity?>

    @Query("SELECT COUNT(*) FROM projects WHERE iconPhoto = :file")
    suspend fun iconUses(file: String): Int

    @Query("SELECT * FROM projects WHERE id = :id")
    suspend fun get(id: String): ProjectEntity?

    @Query("SELECT MAX(sortOrder) FROM projects")
    suspend fun maxSort(): Double?

    /** Records the project's page in Notes without counting as an edit to the project. */
    @Query("UPDATE projects SET pageId = :pageId WHERE id = :id")
    suspend fun setPage(id: String, pageId: String?)

    @Upsert suspend fun upsert(p: ProjectEntity)

    @Query("DELETE FROM projects WHERE id = :id")
    suspend fun delete(id: String)

    @Query("SELECT * FROM project_expenses ORDER BY date DESC")
    fun observeAllExpenses(): Flow<List<ProjectExpenseEntity>>

    @Query("SELECT * FROM project_expenses WHERE projectId = :projectId ORDER BY date DESC")
    fun observeExpenses(projectId: String): Flow<List<ProjectExpenseEntity>>

    @Upsert suspend fun upsertExpense(e: ProjectExpenseEntity)

    @Query("DELETE FROM project_expenses WHERE id = :id")
    suspend fun deleteExpense(id: String)

    @Query("SELECT * FROM project_photos ORDER BY takenAt DESC")
    fun observeAllPhotos(): Flow<List<ProjectPhotoEntity>>

    @Query("SELECT * FROM project_photos WHERE projectId = :projectId ORDER BY takenAt DESC")
    fun observePhotos(projectId: String): Flow<List<ProjectPhotoEntity>>

    @Query("SELECT * FROM project_photos WHERE projectId = :projectId")
    suspend fun photos(projectId: String): List<ProjectPhotoEntity>

    @Upsert suspend fun upsertPhoto(p: ProjectPhotoEntity)

    @Query("SELECT * FROM project_ideas WHERE projectId = :projectId ORDER BY createdAt DESC")
    fun observeIdeas(projectId: String): Flow<List<ProjectIdeaEntity>>

    @Query("SELECT * FROM project_ideas WHERE projectId = :projectId")
    suspend fun ideas(projectId: String): List<ProjectIdeaEntity>

    @Query("SELECT * FROM project_ideas WHERE id = :id")
    suspend fun idea(id: String): ProjectIdeaEntity?

    @Upsert suspend fun upsertIdea(i: ProjectIdeaEntity)

    @Query("DELETE FROM project_ideas WHERE id = :id")
    suspend fun deleteIdea(id: String)

    @Query("DELETE FROM project_photos WHERE id = :id")
    suspend fun deletePhoto(id: String)

    @Query("SELECT * FROM project_notes")
    fun observeAllNoteLinks(): Flow<List<ProjectNoteEntity>>

    @Query("SELECT * FROM project_notes WHERE projectId = :projectId ORDER BY linkedAt DESC")
    fun observeNoteLinks(projectId: String): Flow<List<ProjectNoteEntity>>

    @Query("SELECT * FROM project_notes WHERE pageId = :pageId")
    fun observeLinksForPage(pageId: String): Flow<List<ProjectNoteEntity>>

    @Upsert suspend fun link(l: ProjectNoteEntity)

    @Query("DELETE FROM project_notes WHERE projectId = :projectId AND pageId = :pageId")
    suspend fun unlink(projectId: String, pageId: String)

    @Query("DELETE FROM project_notes WHERE pageId IN (:pageIds)")
    suspend fun unlinkPages(pageIds: List<String>)
}
