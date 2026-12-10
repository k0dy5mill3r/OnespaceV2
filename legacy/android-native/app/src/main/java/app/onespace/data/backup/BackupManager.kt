package app.onespace.data.backup

import android.app.Application
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import app.onespace.BuildConfig
import app.onespace.data.db.OnespaceDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/** What a backup holds, written as manifest.json at the top of the file. */
@Serializable
data class BackupManifest(
    val format: Int = 1,
    val app: String = "Onespace",
    val appVersion: String = "",
    val schema: Int = 0,
    val createdAt: Long = 0,
    val pages: Int = 0,
    val reminders: Int = 0,
    val projects: Int = 0,
    val upkeep: Int = 0,
    val countdowns: Int = 0,
    val photos: Int = 0,
    val bytes: Long = 0,
)

/**
 * One file with everything in Onespace: the database (notes, reminders, projects, countdowns,
 * upkeep), every photo and picture, and the settings. It's a plain .zip, so it can live anywhere,
 * and it restores on any phone with the same or a newer Onespace.
 */
class BackupManager(private val app: Application, private val db: OnespaceDatabase) {
    private val lock = Mutex()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val dbFile get() = app.getDatabasePath(DB_NAME)
    private val photoDirs = listOf("note_images", "project_photos", "reminder_photos")
    private val settingsFile get() = File(app.filesDir, "datastore/settings.preferences_pb")

    /** Writes a full backup to [out] (closing it) and returns what went in. */
    suspend fun write(out: OutputStream): BackupManifest = lock.withLock {
        withContext(Dispatchers.IO) {
            // Fold the write-ahead log into the main file so a copy of it is complete.
            runCatching { db.openHelper.writableDatabase.query("PRAGMA wal_checkpoint(TRUNCATE)").use { it.moveToFirst() } }
            val photos = photoDirs.flatMap { dir -> File(app.filesDir, dir).listFiles()?.filter { it.isFile }?.map { dir to it }.orEmpty() }
            val manifest = BackupManifest(
                appVersion = BuildConfig.VERSION_NAME,
                schema = db.openHelper.readableDatabase.version,
                createdAt = System.currentTimeMillis(),
                pages = count("SELECT count(*) FROM pages WHERE trashedAt IS NULL"),
                reminders = count("SELECT count(*) FROM reminders"),
                projects = count("SELECT count(*) FROM projects"),
                upkeep = count("SELECT count(*) FROM assets") + count("SELECT count(*) FROM upkeep_tasks") + count("SELECT count(*) FROM upkeep_logs"),
                countdowns = count("SELECT count(*) FROM countdowns"),
                photos = photos.size,
                bytes = dbFile.length() + photos.sumOf { it.second.length() },
            )
            ZipOutputStream(out.buffered()).use { zip ->
                zip.putNextEntry(ZipEntry(MANIFEST)); zip.write(json.encodeToString(BackupManifest.serializer(), manifest).toByteArray()); zip.closeEntry()
                zip.addFile("database/$DB_NAME", dbFile)
                File(dbFile.path + "-wal").takeIf { it.length() > 0 }?.let { zip.addFile("database/$DB_NAME-wal", it) }
                if (settingsFile.exists()) zip.addFile("settings/settings.preferences_pb", settingsFile)
                photos.forEach { (dir, f) -> zip.addFile("files/$dir/${f.name}", f) }
            }
            manifest
        }
    }

    /** Reads a backup's manifest without changing anything, so the person can confirm a restore. */
    suspend fun inspect(resolver: ContentResolver, uri: Uri): Result<Pair<File, BackupManifest>> = withContext(Dispatchers.IO) {
        runCatching {
            val copy = File(app.cacheDir, "restore.zip")
            (resolver.openInputStream(uri) ?: error("Couldn't open that file.")).use { input -> copy.outputStream().use { input.copyTo(it) } }
            copy
        }.mapCatching { inspectFile(it).getOrThrow() }
    }

    /** Checks a backup file already on the phone (e.g. downloaded from OneDrive). */
    suspend fun inspectFile(copy: File): Result<Pair<File, BackupManifest>> = withContext(Dispatchers.IO) {
        runCatching {
            val manifest = ZipFile(copy).use { zip ->
                val entry = zip.getEntry(MANIFEST) ?: error("That file isn't an Onespace backup.")
                json.decodeFromString(BackupManifest.serializer(), zip.getInputStream(entry).use { it.readBytes().toString(Charsets.UTF_8) })
            }
            if (manifest.app != "Onespace") error("That file isn't an Onespace backup.")
            if (manifest.schema > db.openHelper.readableDatabase.version) error("This backup was made with a newer version of Onespace. Update the app, then restore it.")
            copy to manifest
        }
    }

    /**
     * Replaces everything on this phone with [backup] and restarts the app. The current data is set
     * aside first and put back if anything goes wrong.
     */
    suspend fun restore(backup: File): Result<Unit> = lock.withLock {
        withContext(Dispatchers.IO) {
            val aside = File(app.cacheDir, "before-restore").apply { deleteRecursively(); mkdirs() }
            val targets = buildList {
                add(dbFile); add(File(dbFile.path + "-wal")); add(File(dbFile.path + "-shm"))
                add(settingsFile)
                photoDirs.forEach { add(File(app.filesDir, it)) }
            }
            db.close()
            targets.filter { it.exists() }.forEach { it.renameTo(File(aside, it.name)) }
            val result = runCatching {
                ZipFile(backup).use { zip ->
                    zip.entries().asSequence().filter { !it.isDirectory }.forEach { e ->
                        val name = e.name
                        if (".." in name) return@forEach
                        val dest = when {
                            name.startsWith("database/") -> File(dbFile.parentFile, name.removePrefix("database/"))
                            name == "settings/settings.preferences_pb" -> settingsFile
                            name.startsWith("files/") && photoDirs.any { name.startsWith("files/$it/") } -> File(app.filesDir, name.removePrefix("files/"))
                            else -> return@forEach
                        }
                        dest.parentFile?.mkdirs()
                        zip.getInputStream(e).use { input -> dest.outputStream().use { input.copyTo(it) } }
                    }
                }
                if (!dbFile.exists()) error("The backup has no database in it.")
                File(app.filesDir, RESTORED_FLAG).createNewFile(); Unit
            }
            if (result.isFailure) {
                targets.forEach { it.deleteRecursively() }
                targets.forEach { t -> File(aside, t.name).takeIf { it.exists() }?.renameTo(t) }
            } else aside.deleteRecursively()
            backup.delete()
            result
        }.also { restart() } // The database is closed either way, so start fresh.
    }

    /** True once, on the first launch after a restore (so alarms can be set again). */
    fun consumeRestoredFlag(): Boolean = File(app.filesDir, RESTORED_FLAG).let { f -> f.exists().also { if (it) f.delete() } }

    private fun restart() {
        val launch = app.packageManager.getLaunchIntentForPackage(app.packageName) ?: return
        app.startActivity(Intent.makeRestartActivityTask(launch.component).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        Runtime.getRuntime().exit(0)
    }

    // ------------------------------------------------------------ Automatic backups to a folder

    /** Writes a dated backup into "Onespace Backups" inside [treeUri] and keeps the newest [keep]. */
    suspend fun writeToFolder(resolver: ContentResolver, treeUri: Uri, keep: Int = 7): BackupManifest = withContext(Dispatchers.IO) {
        val top = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri))
        val folder = children(resolver, treeUri, top).firstOrNull { it.second == FOLDER && it.third }?.first
            ?: DocumentsContract.createDocument(resolver, top, DocumentsContract.Document.MIME_TYPE_DIR, FOLDER)
            ?: error("Couldn't create the backup folder.")
        val name = "Onespace backup ${LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HHmm"))}.zip"
        val file = DocumentsContract.createDocument(resolver, folder, "application/zip", name) ?: error("Couldn't create the backup file.")
        val manifest = try {
            write(resolver.openOutputStream(file, "w") ?: error("Couldn't write the backup file."))
        } catch (e: Exception) {
            runCatching { DocumentsContract.deleteDocument(resolver, file) }
            throw e
        }
        // Names sort by date, so the oldest go first.
        children(resolver, treeUri, folder)
            .filter { !it.third && it.second.startsWith("Onespace backup ") && it.second.endsWith(".zip") }
            .sortedByDescending { it.second }
            .drop(keep)
            .forEach { runCatching { DocumentsContract.deleteDocument(resolver, it.first) } }
        manifest
    }

    private fun children(resolver: ContentResolver, tree: Uri, dir: Uri): List<Triple<Uri, String, Boolean>> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
        val out = mutableListOf<Triple<Uri, String, Boolean>>()
        resolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE), null, null, null)?.use { c ->
            while (c.moveToNext()) out += Triple(DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)), c.getString(1), c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR)
        }
        return out
    }

    private fun count(sql: String): Int = runCatching { db.openHelper.readableDatabase.query(sql).use { if (it.moveToFirst()) it.getInt(0) else 0 } }.getOrDefault(0)

    private fun ZipOutputStream.addFile(path: String, file: File) {
        putNextEntry(ZipEntry(path))
        file.inputStream().use { it.copyTo(this) }
        closeEntry()
    }

    companion object {
        const val DB_NAME = "onespace.db"
        const val MANIFEST = "manifest.json"
        const val FOLDER = "Onespace Backups"
        private const val RESTORED_FLAG = ".restored"
    }
}
