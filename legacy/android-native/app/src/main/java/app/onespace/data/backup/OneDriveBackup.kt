package app.onespace.data.backup

import app.onespace.data.transfer.onenote.GraphException
import app.onespace.data.transfer.onenote.OneNoteClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

data class DriveFile(val id: String, val name: String, val size: Long, val modified: String?)

/**
 * Talks to the app's own folder in OneDrive (Apps › Onespace). With the Files.ReadWrite.AppFolder
 * permission Onespace can see only that folder, nothing else in the drive.
 */
class OneDriveClient(private val token: suspend () -> String) {
    private val root = "https://graph.microsoft.com/v1.0/me/drive/special/approot"

    suspend fun list(): List<DriveFile> {
        val out = mutableListOf<DriveFile>()
        var next: String? = "$root/children?\$select=id,name,size,lastModifiedDateTime&\$top=200"
        while (next != null) {
            val json = Json.parseToJsonElement(call("GET", next).toString(Charsets.UTF_8)).jsonObject
            json["value"]?.jsonArray?.forEach { v ->
                val o = v.jsonObject
                if (o["folder"] == null) out += DriveFile(
                    o["id"]!!.jsonPrimitive.content, o["name"]?.jsonPrimitive?.content.orEmpty(),
                    o["size"]?.jsonPrimitive?.longOrNull ?: 0, o["lastModifiedDateTime"]?.jsonPrimitive?.contentOrNull,
                )
            }
            next = json["@odata.nextLink"]?.jsonPrimitive?.contentOrNull
        }
        return out
    }

    /** Uploads [file] as [name] through an upload session, in chunks, so large backups work. */
    suspend fun upload(file: File, name: String) {
        val session = Json.parseToJsonElement(
            call("POST", "$root:/${enc(name)}:/createUploadSession", """{"item":{"@microsoft.graph.conflictBehavior":"replace"}}""").toString(Charsets.UTF_8)
        ).jsonObject["uploadUrl"]?.jsonPrimitive?.content ?: throw GraphException(500, "OneDrive didn't start the upload.")
        val total = file.length()
        val chunk = 320 * 1024 * 16 // 5 MB, a multiple of 320 KiB as OneDrive requires
        withContext(Dispatchers.IO) {
            RandomAccessFile(file, "r").use { raf ->
                var offset = 0L
                val buf = ByteArray(chunk)
                while (offset < total || total == 0L) {
                    val n = raf.read(buf, 0, minOf(chunk.toLong(), total - offset).toInt().coerceAtLeast(0)).coerceAtLeast(0)
                    var attempt = 0
                    while (true) {
                        val conn = URL(session).openConnection() as HttpURLConnection
                        conn.requestMethod = "PUT"
                        conn.doOutput = true
                        conn.connectTimeout = 20_000
                        conn.readTimeout = 120_000
                        conn.setFixedLengthStreamingMode(n)
                        conn.setRequestProperty("Content-Range", "bytes $offset-${offset + n - 1}/$total")
                        conn.outputStream.use { it.write(buf, 0, n) }
                        val code = conn.responseCode
                        runCatching { (if (code in 200..299) conn.inputStream else conn.errorStream)?.close() }
                        if (code in 200..299) break
                        if (attempt++ >= 4 || code !in setOf(429, 500, 502, 503, 504)) throw GraphException(code, "The upload to OneDrive failed ($code).")
                        delay(2_000L shl attempt)
                    }
                    offset += n
                    if (total == 0L) break
                }
            }
        }
    }

    suspend fun download(id: String, to: File) {
        to.writeBytes(call("GET", "https://graph.microsoft.com/v1.0/me/drive/items/${enc(id)}/content"))
    }

    suspend fun delete(id: String) { call("DELETE", "https://graph.microsoft.com/v1.0/me/drive/items/${enc(id)}") }

    private suspend fun call(method: String, url: String, body: String? = null): ByteArray {
        var attempt = 0
        while (true) {
            val (code, bytes, retry) = withContext(Dispatchers.IO) {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = method
                conn.connectTimeout = 20_000
                conn.readTimeout = 120_000
                conn.setRequestProperty("Authorization", "Bearer ${token()}")
                if (body != null) {
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(body.toByteArray()) }
                }
                val c = conn.responseCode
                val stream = if (c in 200..299) conn.inputStream else conn.errorStream
                Triple(c, stream?.use { it.readBytes() } ?: ByteArray(0), conn.getHeaderField("Retry-After")?.toLongOrNull())
            }
            when {
                code in 200..299 -> return bytes
                code in setOf(429, 503, 504) && attempt < 5 -> { attempt++; delay(((retry ?: (2L shl attempt)).coerceIn(1, 60)) * 1000) }
                else -> throw GraphException(code, OneNoteClient.graphError(code, bytes.toString(Charsets.UTF_8)))
            }
        }
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
}

/** Daily backups to OneDrive: write the backup file, upload it, keep the newest few. */
class OneDriveBackup(private val drive: OneDriveClient, private val backups: BackupManager, private val cacheDir: File) {
    suspend fun backUp(keep: Int = 7): BackupManifest {
        val tmp = File(cacheDir, "onedrive-backup.zip")
        try {
            val manifest = backups.write(tmp.outputStream())
            val name = "Onespace backup ${LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HHmm"))}.zip"
            drive.upload(tmp, name)
            drive.list().filter { isBackup(it.name) }.sortedByDescending { it.name }.drop(keep).forEach { runCatching { drive.delete(it.id) } }
            return manifest
        } finally {
            tmp.delete()
        }
    }

    /** Backups in OneDrive, newest first. */
    suspend fun list(): List<DriveFile> = drive.list().filter { isBackup(it.name) }.sortedByDescending { it.name }

    suspend fun download(file: DriveFile): File = File(cacheDir, "onedrive-restore.zip").also { drive.download(file.id, it) }

    private fun isBackup(name: String) = name.startsWith("Onespace backup ") && name.endsWith(".zip")
}
