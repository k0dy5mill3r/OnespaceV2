package app.onespace.data.db

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

/** Every page column except the two big ones, which come back empty (see [PageDao.inkPart]). */
const val LIGHT = "id, folderId, parentId, title, icon, coverColor, isFavorite, trashedAt, sortOrder, createdAt, updatedAt, '' AS ink, paper, '' AS items, isFolder, projectId"
const val LIGHT_JOINED = "pages.id, pages.folderId, pages.parentId, pages.title, pages.icon, pages.coverColor, pages.isFavorite, pages.trashedAt, pages.sortOrder, pages.createdAt, pages.updatedAt, '' AS ink, pages.paper, '' AS items, pages.isFolder, pages.projectId"

@Dao
interface PageDao {
    @Query("SELECT $LIGHT FROM pages WHERE trashedAt IS NULL AND projectId IS NULL ORDER BY sortOrder")
    fun observeActive(): Flow<List<PageEntity>>

    @Query("SELECT $LIGHT FROM pages WHERE trashedAt IS NOT NULL AND projectId IS NULL ORDER BY trashedAt DESC")
    fun observeTrashed(): Flow<List<PageEntity>>

    @Query("SELECT $LIGHT FROM pages WHERE trashedAt IS NULL AND projectId IS NULL ORDER BY updatedAt DESC LIMIT :limit")
    fun observeRecent(limit: Int): Flow<List<PageEntity>>

    @Query("SELECT $LIGHT FROM pages WHERE id = :id")
    fun observe(id: String): Flow<PageEntity?>

    @Query("SELECT $LIGHT FROM pages WHERE id = :id")
    suspend fun get(id: String): PageEntity?

    @Query("SELECT $LIGHT FROM pages")
    suspend fun all(): List<PageEntity>

    // Handwriting and free items can run to megabytes, more than Android reads in one row (about
    // 2 MB), so page lists leave them out and the editor reads them in pieces.
    @Query("SELECT length(ink) FROM pages WHERE id = :id")
    suspend fun inkLength(id: String): Int?

    @Query("SELECT substr(ink, :start, :count) FROM pages WHERE id = :id")
    suspend fun inkPart(id: String, start: Int, count: Int): String?

    @Query("SELECT length(items) FROM pages WHERE id = :id")
    suspend fun itemsLength(id: String): Int?

    @Query("SELECT substr(items, :start, :count) FROM pages WHERE id = :id")
    suspend fun itemsPart(id: String, start: Int, count: Int): String?

    @Query("SELECT MAX(sortOrder) FROM pages WHERE parentId IS :parentId")
    suspend fun maxSort(parentId: String?): Double?

    @Query("SELECT $LIGHT FROM pages WHERE parentId IS :parentId AND trashedAt IS NULL AND projectId IS NULL ORDER BY sortOrder")
    suspend fun children(parentId: String?): List<PageEntity>

    @Query("SELECT (SELECT COUNT(*) FROM pages WHERE items LIKE '%' || :file || '%') + (SELECT COUNT(*) FROM blocks WHERE type = 'IMAGE' AND text = :file)")
    suspend fun itemRefs(file: String): Int

    @Query("UPDATE pages SET items = :items, updatedAt = :now WHERE id = :id")
    suspend fun setItems(id: String, items: String, now: Long)

    @Query("UPDATE pages SET parentId = :parentId, sortOrder = :sort, updatedAt = :now WHERE id = :id")
    suspend fun setParent(id: String, parentId: String?, sort: Double, now: Long)

    @Query("UPDATE pages SET projectId = :projectId WHERE id = :id")
    suspend fun setProject(id: String, projectId: String?)

    @Query("UPDATE pages SET isFolder = :folder WHERE id = :id")
    suspend fun setFolder(id: String, folder: Boolean)

    @Query("UPDATE pages SET sortOrder = :sort WHERE id = :id")
    suspend fun setSort(id: String, sort: Double)

    @Query("UPDATE pages SET ink = :ink, updatedAt = :now WHERE id = :id")
    suspend fun setInk(id: String, ink: String, now: Long)

    @Query("UPDATE pages SET paper = :paper WHERE id = :id")
    suspend fun setPaper(id: String, paper: PaperStyle)

    @Upsert suspend fun upsert(page: PageEntity)

    @Query("UPDATE pages SET title = :title, updatedAt = :now WHERE id = :id")
    suspend fun setTitle(id: String, title: String, now: Long)

    @Query("UPDATE pages SET icon = :icon, updatedAt = :now WHERE id = :id")
    suspend fun setIcon(id: String, icon: String?, now: Long)

    @Query("UPDATE pages SET coverColor = :color, updatedAt = :now WHERE id = :id")
    suspend fun setCover(id: String, color: Int?, now: Long)

    @Query("UPDATE pages SET isFavorite = :fav WHERE id = :id")
    suspend fun setFavorite(id: String, fav: Boolean)

    @Query("UPDATE pages SET updatedAt = :now WHERE id = :id")
    suspend fun touch(id: String, now: Long)

    @Query("UPDATE pages SET trashedAt = :at WHERE id IN (:ids)")
    suspend fun setTrashed(ids: List<String>, at: Long?)

    @Query("DELETE FROM pages WHERE id IN (:ids)")
    suspend fun delete(ids: List<String>)

    @Query("SELECT $LIGHT_JOINED FROM pages JOIN blocks ON blocks.pageId = pages.id WHERE pages.trashedAt IS NULL AND pages.projectId IS NULL AND (pages.title LIKE '%' || :q || '%' OR blocks.text LIKE '%' || :q || '%') GROUP BY pages.id ORDER BY pages.updatedAt DESC LIMIT 50")
    suspend fun searchContent(q: String): List<PageEntity>

    @Query("SELECT $LIGHT FROM pages WHERE trashedAt IS NULL AND projectId IS NULL AND title LIKE '%' || :q || '%' ORDER BY updatedAt DESC LIMIT 50")
    suspend fun searchTitle(q: String): List<PageEntity>
}

@Dao
interface BlockDao {
    @Query("SELECT * FROM blocks WHERE pageId = :pageId ORDER BY sortOrder")
    suspend fun forPage(pageId: String): List<BlockEntity>

    @Query("SELECT * FROM blocks WHERE pageId = :pageId ORDER BY sortOrder LIMIT 3")
    suspend fun preview(pageId: String): List<BlockEntity>

    @Upsert suspend fun upsert(block: BlockEntity)
    @Upsert suspend fun upsertAll(blocks: List<BlockEntity>)

    @Query("DELETE FROM blocks WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM blocks WHERE pageId = :pageId")
    suspend fun deleteForPage(pageId: String)

    @Query("DELETE FROM blocks WHERE childPageId IN (:pageIds)")
    suspend fun deleteLinksTo(pageIds: List<String>)

    @Query("SELECT COUNT(*) FROM blocks WHERE childPageId = :pageId")
    suspend fun linkCount(pageId: String): Int
}

@Dao
interface CountdownDao {
    @Query("SELECT * FROM countdowns")
    fun observeAll(): Flow<List<CountdownEntity>>

    @Query("SELECT * FROM countdowns")
    suspend fun all(): List<CountdownEntity>

    @Query("SELECT * FROM countdowns WHERE id = :id")
    suspend fun get(id: String): CountdownEntity?

    @Upsert suspend fun upsert(c: CountdownEntity)
    @Delete suspend fun delete(c: CountdownEntity)
}

@Dao
interface UpkeepDao {
    @Query("SELECT * FROM assets ORDER BY name COLLATE NOCASE")
    fun observeAssets(): Flow<List<AssetEntity>>

    @Query("SELECT * FROM upkeep_tasks")
    fun observeTasks(): Flow<List<UpkeepTaskEntity>>

    @Query("SELECT * FROM upkeep_tasks")
    suspend fun allTasks(): List<UpkeepTaskEntity>

    @Query("SELECT * FROM upkeep_logs ORDER BY doneAt DESC")
    fun observeLogs(): Flow<List<UpkeepLogEntity>>

    @Query("SELECT * FROM upkeep_tasks WHERE id = :id")
    suspend fun task(id: String): UpkeepTaskEntity?

    @Upsert suspend fun upsertAsset(a: AssetEntity)

    @Query("SELECT * FROM assets WHERE id = :id")
    suspend fun asset(id: String): AssetEntity?
    @Upsert suspend fun upsertTask(t: UpkeepTaskEntity)
    @Upsert suspend fun upsertLog(l: UpkeepLogEntity)

    @Delete suspend fun deleteAsset(a: AssetEntity)
    @Delete suspend fun deleteTask(t: UpkeepTaskEntity)
    @Delete suspend fun deleteLog(l: UpkeepLogEntity)

    @Transaction
    suspend fun completeTask(task: UpkeepTaskEntity, log: UpkeepLogEntity) {
        upsertLog(log)
        upsertTask(task.copy(lastDoneAt = log.doneAt, lastDoneDistance = log.mileage ?: task.lastDoneDistance))
    }
}

