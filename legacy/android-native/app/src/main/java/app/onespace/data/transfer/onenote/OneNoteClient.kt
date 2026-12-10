package app.onespace.data.transfer.onenote

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class OnNotebook(val id: String, val name: String, val modified: String?)
data class OnSectionGroup(val id: String, val name: String)
data class OnSection(val id: String, val name: String)
data class OnPage(val id: String, val title: String, val level: Int, val order: Int, val created: String?, val modified: String?)

/** A page's HTML plus, when there's handwriting, its InkML. */
data class OnPageContent(val html: String, val inkml: String?)

/** Reads OneNote through Microsoft Graph with the signed-in account's token. */
class OneNoteClient(private val token: suspend () -> String) {
    private val base = "https://graph.microsoft.com/v1.0/me/onenote"

    suspend fun notebooks(): List<OnNotebook> =
        list("$base/notebooks?\$select=id,displayName,lastModifiedDateTime&\$orderby=displayName").map {
            OnNotebook(it.str("id")!!, it.str("displayName").orEmpty(), it.str("lastModifiedDateTime"))
        }

    suspend fun sections(notebookId: String): List<OnSection> =
        list("$base/notebooks/${enc(notebookId)}/sections?\$select=id,displayName").map { OnSection(it.str("id")!!, it.str("displayName").orEmpty()) }

    suspend fun sectionGroups(notebookId: String): List<OnSectionGroup> =
        list("$base/notebooks/${enc(notebookId)}/sectionGroups?\$select=id,displayName").map { OnSectionGroup(it.str("id")!!, it.str("displayName").orEmpty()) }

    suspend fun groupSections(groupId: String): List<OnSection> =
        list("$base/sectionGroups/${enc(groupId)}/sections?\$select=id,displayName").map { OnSection(it.str("id")!!, it.str("displayName").orEmpty()) }

    suspend fun groupGroups(groupId: String): List<OnSectionGroup> =
        list("$base/sectionGroups/${enc(groupId)}/sectionGroups?\$select=id,displayName").map { OnSectionGroup(it.str("id")!!, it.str("displayName").orEmpty()) }

    /** The pages of a section in OneNote's order, with their sub-page level. */
    suspend fun pages(sectionId: String): List<OnPage> =
        list("$base/sections/${enc(sectionId)}/pages?pagelevel=true&\$top=100&\$select=id,title,createdDateTime,lastModifiedDateTime")
            .mapIndexed { i, it ->
                OnPage(
                    it.str("id")!!, it.str("title").orEmpty(),
                    it["level"]?.jsonPrimitive?.intOrNull ?: 0, it["order"]?.jsonPrimitive?.intOrNull ?: i,
                    it.str("createdDateTime"), it.str("lastModifiedDateTime"),
                )
            }
            .sortedBy { it.order }

    suspend fun pageContent(pageId: String): OnPageContent {
        val (bytes, type) = try {
            request("$base/pages/${enc(pageId)}/content?includeInkML=true")
        } catch (e: GraphException) {
            // Some pages won't come with their handwriting; the typed content is still worth having.
            if (e.status in setOf(401, 403, 404, 429)) throw e
            request("$base/pages/${enc(pageId)}/content")
        }
        val text = bytes.toString(Charsets.UTF_8)
        if (!type.startsWith("multipart/", ignoreCase = true)) return OnPageContent(text, null)
        val boundary = Regex("""boundary="?([^";]+)"?""").find(type)?.groupValues?.get(1) ?: return OnPageContent(text, null)
        val parts = splitMultipart(text, boundary)
        val html = parts.firstOrNull { "html" in it.first.lowercase() }?.second ?: parts.firstOrNull()?.second.orEmpty()
        val ink = parts.firstOrNull { "inkml" in it.first.lowercase() }?.second
        return OnPageContent(html, ink)
    }

    /** Downloads a picture or file the page refers to (Graph resource URLs need the token). */
    suspend fun resource(url: String): ByteArray = request(url).first

    // ------------------------------------------------------------ HTTP

    private suspend fun list(url: String): List<JsonObject> {
        val out = mutableListOf<JsonObject>()
        var next: String? = url
        while (next != null) {
            val json = Json.parseToJsonElement(request(next).first.toString(Charsets.UTF_8)).jsonObject
            json["value"]?.jsonArray?.forEach { out += it.jsonObject }
            next = json["@odata.nextLink"]?.jsonPrimitive?.contentOrNull
        }
        return out
    }

    /** Called with the number of seconds Onespace will wait when Microsoft asks it to slow down. */
    var onThrottled: ((Int) -> Unit)? = null
    private var lastRequestAt = 0L
    private var nearLimit = false

    /**
     * GETs a URL. OneNote allows only so many requests a minute and an hour, and its "slow down"
     * answers usually don't say for how long, so requests are spaced out, slowed further near the
     * limit, and a throttled request waits (up to about half an hour in all) instead of failing.
     */
    private suspend fun request(url: String): Pair<ByteArray, String> {
        var attempt = 0
        while (true) {
            val gap = (if (nearLimit) 3_000L else MIN_GAP_MS) - (System.currentTimeMillis() - lastRequestAt)
            if (gap > 0) delay(gap)
            lastRequestAt = System.currentTimeMillis()
            val r = withContext(Dispatchers.IO) {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.connectTimeout = 20_000
                conn.readTimeout = 60_000
                conn.setRequestProperty("Authorization", "Bearer ${token()}")
                conn.setRequestProperty("Accept", "*/*")
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                Response(
                    code, stream?.use { it.readBytes() } ?: ByteArray(0), conn.contentType.orEmpty(),
                    conn.getHeaderField("Retry-After")?.toLongOrNull(),
                    conn.getHeaderField("x-ms-throttle-limit-percentage")?.toFloatOrNull(),
                )
            }
            nearLimit = (r.limitUsed ?: 0f) >= 0.8f
            when {
                r.status in 200..299 -> return r.body to r.type
                r.status in RETRY && attempt < BACKOFF_S.size -> {
                    val wait = (r.retryAfter ?: BACKOFF_S[attempt]).coerceIn(1, 600)
                    attempt++
                    if (r.status == 429) { nearLimit = true; onThrottled?.invoke(wait.toInt()) }
                    delay(wait * 1000)
                }
                else -> throw GraphException(r.status, graphError(r.status, r.body.toString(Charsets.UTF_8)))
            }
        }
    }

    private data class Response(val status: Int, val body: ByteArray, val type: String, val retryAfter: Long?, val limitUsed: Float?)

    private fun JsonObject.str(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    private fun enc(id: String) = URLEncoder.encode(id, "UTF-8").replace("+", "%20")

    companion object {
        private const val MIN_GAP_MS = 400L
        private val RETRY = setOf(429, 500, 502, 503, 504)
        /** Seconds to wait after each "slow down" in a row: about 37 minutes in all. */
        private val BACKOFF_S = longArrayOf(15, 30, 60, 120, 240, 300, 300, 300, 300, 300)

        /** Splits a multipart body into (headers, content) pairs. */
        fun splitMultipart(body: String, boundary: String): List<Pair<String, String>> =
            body.split("--$boundary").mapNotNull { part ->
                val p = part.trimStart('\r', '\n')
                if (p.isBlank() || p.startsWith("--")) return@mapNotNull null
                val split = Regex("\r?\n\r?\n").find(p) ?: return@mapNotNull null
                p.substring(0, split.range.first) to p.substring(split.range.last + 1).trimEnd('\r', '\n')
            }

        fun graphError(status: Int, body: String): String {
            val message = runCatching {
                Json.parseToJsonElement(body).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
            }.getOrNull()
            return when (status) {
                429 -> "Microsoft limits how fast OneNote can be read and asked Onespace to wait longer than it could."
                401 -> "Microsoft didn't let Onespace read OneNote for this account. Sign in again; if it keeps happening, the account may not allow OneNote access from other apps."
                403 -> "This account doesn't allow reading these notebooks" + (message?.let { " ($it)" } ?: ".")
                404 -> "OneNote couldn't find that item. It may have been moved or deleted."
                else -> message ?: "OneNote returned an error ($status)."
            }
        }
    }
}
