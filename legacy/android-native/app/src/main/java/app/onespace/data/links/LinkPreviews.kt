package app.onespace.data.links

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest

/** What a link card shows: the page's title, a line about it, and a picture when it has one. */
@Serializable
data class LinkPreview(
    val url: String,
    val title: String? = null,
    val description: String? = null,
    val site: String = "",
    val imageUrl: String? = null,
    /** Set for YouTube links: the video's id, for its thumbnail and to open it in the YouTube app. */
    val youtubeId: String? = null,
    val author: String? = null,
)

/** Cleans up what was typed or pasted into a web address, or null when it isn't one. */
fun normalizeUrl(text: String): String? {
    val t = text.trim()
    if (t.isEmpty() || t.any { it.isWhitespace() }) return null
    val withScheme = when {
        t.startsWith("http://", true) || t.startsWith("https://", true) -> t
        Regex("""^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(/.*)?$""", RegexOption.IGNORE_CASE).matches(t) -> "https://$t"
        else -> return null
    }
    return runCatching { URI(withScheme).takeIf { !it.host.isNullOrBlank() }?.let { withScheme } }.getOrNull()
}

/** The video id of a YouTube link (watch, youtu.be, shorts, live, embed), or null. */
fun youtubeId(url: String): String? {
    val uri = runCatching { URI(url) }.getOrNull() ?: return null
    val host = uri.host?.lowercase()?.removePrefix("www.")?.removePrefix("m.")?.removePrefix("music.") ?: return null
    val path = uri.path.orEmpty()
    val id = when {
        host == "youtu.be" -> path.trim('/').substringBefore('/')
        host == "youtube.com" || host == "youtube-nocookie.com" -> when {
            path == "/watch" -> uri.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("v=") }?.removePrefix("v=")
            path.startsWith("/shorts/") || path.startsWith("/live/") || path.startsWith("/embed/") || path.startsWith("/v/") ->
                path.split('/').getOrNull(2)
            else -> null
        }
        else -> null
    }
    return id?.takeIf { Regex("[A-Za-z0-9_-]{6,20}").matches(it) }
}

fun siteName(url: String): String = runCatching { URI(url).host.orEmpty().removePrefix("www.") }.getOrDefault("")

/**
 * Fetches and remembers link previews. Only the link itself is fetched (or YouTube's public oEmbed
 * for videos); nothing about the note goes anywhere. Results and pictures are cached on the phone.
 */
class LinkPreviews(cacheDir: File) {
    private val dir = File(cacheDir, "link_previews").apply { mkdirs() }
    private val memory = mutableMapOf<String, LinkPreview>()
    private val lock = Mutex()
    private val json = Json { ignoreUnknownKeys = true }

    /** What's known without the network: the site, and for YouTube the thumbnail. */
    fun quick(url: String): LinkPreview {
        memory[url]?.let { return it }
        val yt = youtubeId(url)
        return LinkPreview(url, site = if (yt != null) "YouTube" else siteName(url), youtubeId = yt, imageUrl = yt?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" })
    }

    suspend fun preview(url: String): LinkPreview = lock.withLock {
        memory[url]?.let { return@withLock it }
        val file = File(dir, key(url) + ".json")
        runCatching { json.decodeFromString(LinkPreview.serializer(), file.readText()) }.getOrNull()?.let { memory[url] = it; return@withLock it }
        val fetched = withContext(Dispatchers.IO) { runCatching { fetch(url) }.getOrNull() }
        val result = fetched ?: quick(url)
        memory[url] = result
        if (fetched != null) runCatching { file.writeText(json.encodeToString(LinkPreview.serializer(), result)) }
        result
    }

    /** The card's picture, downloaded once and kept small. */
    suspend fun image(url: String): Bitmap? = withContext(Dispatchers.IO) {
        val file = File(dir, key(url) + ".img")
        if (!file.exists()) {
            val bytes = runCatching { get(url, maxBytes = 6_000_000).first }.getOrNull() ?: return@withContext null
            runCatching { file.writeBytes(bytes) }
        }
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= 640) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }.getOrNull()
    }

    private fun fetch(url: String): LinkPreview {
        val yt = youtubeId(url)
        if (yt != null) {
            val base = quick(url)
            val oembed = runCatching {
                val body = get("https://www.youtube.com/oembed?format=json&url=" + URLEncoder.encode("https://www.youtube.com/watch?v=$yt", "UTF-8")).first
                Json.parseToJsonElement(body.toString(Charsets.UTF_8)).jsonObject
            }.getOrNull()
            return base.copy(
                title = oembed?.get("title")?.jsonPrimitive?.contentOrNull,
                author = oembed?.get("author_name")?.jsonPrimitive?.contentOrNull,
            )
        }
        val (bytes, finalUrl) = get(url, maxBytes = 400_000)
        val html = bytes.toString(Charsets.UTF_8)
        val head = html.substringBefore("</head>", html.take(200_000))
        fun meta(vararg names: String): String? = names.firstNotNullOfOrNull { n ->
            Regex("""<meta[^>]+(?:property|name)\s*=\s*["']${Regex.escape(n)}["'][^>]*>""", RegexOption.IGNORE_CASE).find(head)?.value?.let { tag ->
                Regex("""content\s*=\s*"([^"]*)"""", RegexOption.IGNORE_CASE).find(tag)?.groupValues?.get(1)
                    ?: Regex("""content\s*=\s*'([^']*)'""", RegexOption.IGNORE_CASE).find(tag)?.groupValues?.get(1)
            }?.let(::decode)?.trim()?.takeIf { it.isNotEmpty() }
        }
        val title = meta("og:title", "twitter:title")
            ?: Regex("<title[^>]*>(.*?)</title>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)).find(head)?.groupValues?.get(1)?.let(::decode)?.trim()
        val image = meta("og:image", "og:image:url", "twitter:image")?.let { runCatching { URL(URL(finalUrl), it).toString() }.getOrNull() }
        return LinkPreview(
            url = url, title = title?.take(200), description = meta("og:description", "description", "twitter:description")?.take(300),
            site = meta("og:site_name") ?: siteName(finalUrl), imageUrl = image,
        )
    }

    /** GETs [url] (following redirects, up to [maxBytes]); returns the body and the final address. */
    private fun get(url: String, maxBytes: Int = 1_000_000): Pair<ByteArray, String> {
        var current = url
        repeat(5) {
            val conn = URL(current).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) Onespace link preview")
            conn.setRequestProperty("Accept-Language", "en")
            val code = conn.responseCode
            if (code in 300..399) {
                val next = conn.getHeaderField("Location") ?: error("Redirect without a location")
                current = URL(URL(current), next).toString()
                conn.disconnect()
                return@repeat
            }
            if (code !in 200..299) error("HTTP $code")
            val bytes = conn.inputStream.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                while (out.size() < maxBytes) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            }
            return bytes to current
        }
        error("Too many redirects")
    }

    private fun decode(s: String) = s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&#x27;", "'")
        .replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")

    private fun key(s: String) = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
}
