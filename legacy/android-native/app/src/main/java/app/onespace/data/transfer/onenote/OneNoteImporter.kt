package app.onespace.data.transfer.onenote

import android.content.ContentResolver
import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import android.net.Uri
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.transfer.markdown.MdBlock
import app.onespace.data.repo.NoteImageStore
import app.onespace.data.repo.PageRepository
import app.onespace.ui.ink.InkStroke
import app.onespace.ui.ink.encodeInk
import app.onespace.ui.notes.canvas.ItemKind
import app.onespace.ui.notes.canvas.NoteItem
import app.onespace.ui.notes.canvas.encodeItems
import app.onespace.util.newId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File

/**
 * What an import did. [pagesMissed] pages came in as titles only and are remembered, so
 * [OneNoteImporter.resume] can fetch them later; [resumed] counts pages a resume filled in.
 */
data class OneNoteResult(
    val pages: Int,
    val resumed: Int,
    val images: Int,
    val pagesMissed: Int,
    val imagesMissed: Int,
    val error: String?,
    val rootPageId: String?,
)

/** Pages whose content didn't come in, remembered so a later visit can fetch just those. */
class OneNotePending(context: Context) {
    @Serializable data class Item(val page: String, val onenote: String, val title: String)

    private val prefs = context.getSharedPreferences("onenote_import", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    fun all(): List<Item> = runCatching {
        json.decodeFromString(ListSerializer(Item.serializer()), prefs.getString("pending", null) ?: return emptyList())
    }.getOrDefault(emptyList())

    fun save(items: List<Item>) {
        prefs.edit().putString("pending", json.encodeToString(ListSerializer(Item.serializer()), items.distinctBy { it.page })).apply()
    }

    val count: Int get() = all().size
}

/** How far an import has got, for the progress dialog. */
data class OneNoteProgress(val label: String, val done: Int, val total: Int)

/**
 * Copies OneNote notebooks into Onespace, keeping their shape: notebook › section group › section ›
 * page › sub-page all become nested pages. Text, lists, to-dos and tables become blocks; pictures
 * and handwriting keep their places relative to each other, below the typed text.
 */
class OneNoteImporter(
    private val pages: PageRepository,
    private val images: NoteImageStore,
    private val resolver: ContentResolver,
    private val cacheDir: File,
    private val pending: OneNotePending,
) {
    private class Stats {
        var pages = 0; var images = 0; var imagesMissed = 0
        val failed = mutableListOf<OneNotePending.Item>()
        var firstError: String? = null
        /** Pages still waiting from an earlier import, kept alongside this one's. */
        var earlier: List<OneNotePending.Item> = emptyList()
        /** Pages lined up to try (again) in this run, kept if the run stops early. */
        var queued: List<OneNotePending.Item> = emptyList()
        val toSave get() = earlier + queued + failed
    }

    suspend fun import(
        client: OneNoteClient,
        notebooks: List<OnNotebook>,
        onProgress: (OneNoteProgress) -> Unit,
    ): OneNoteResult {
        val stats = Stats().apply { earlier = pending.all() }
        onProgress(OneNoteProgress("Reading your notebooks…", 0, 0))
        // First the outline, so progress can count pages.
        val outlines = notebooks.map { nb ->
            onProgress(OneNoteProgress("Reading \"${nb.name}\"…", 0, 0))
            nb to outline(client, sections = client.sections(nb.id), groups = client.sectionGroups(nb.id))
        }
        val total = outlines.sumOf { it.second.pageCount }
        var done = 0

        val root = pages.createPage(title = if (notebooks.size == 1) notebooks[0].name else "OneNote import", icon = if (notebooks.size == 1) "📓" else "📥", linkInParent = false)
        stats.pages++
        val tick: (String) -> Unit = { title -> done++; onProgress(OneNoteProgress(title, done, total)) }

        val rootKids = if (notebooks.size == 1) {
            // One notebook: its sections sit right inside the import page.
            write(client, outlines[0].second, root, stats, tick)
        } else outlines.map { (nb, out) ->
            val id = pages.createPage(parentId = root, title = nb.name, icon = "📓", linkInParent = false, folder = true)
            stats.pages++
            link(id, write(client, out, id, stats, tick))
            id
        }
        link(root, rootKids)
        retryFailed(client, stats, onProgress)
        pages.tidyContainers()
        return finish(stats, root)
    }

    /** Fetches the content of pages an earlier import couldn't read, into the pages it left. */
    suspend fun resume(client: OneNoteClient, onProgress: (OneNoteProgress) -> Unit): OneNoteResult {
        val stats = Stats()
        // Only pages that still exist and that nobody has typed into since.
        val list = pending.all().filter { item ->
            pages.get(item.page)?.let { it.trashedAt == null } == true &&
                pages.blocksFor(item.page).none { it.type != BlockType.PAGE && it.text.isNotBlank() }
        }
        list.forEachIndexed { i, item ->
            onProgress(OneNoteProgress(item.title, i, list.size))
            stats.queued = list.drop(i + 1)
            tryContent(client, item, stats)
        }
        retryFailed(client, stats, onProgress)
        return finish(stats, null, resumed = list.size)
    }

    /** One more pass over pages that failed, after a pause, since most failures are Microsoft's rate limit. */
    private suspend fun retryFailed(client: OneNoteClient, stats: Stats, onProgress: (OneNoteProgress) -> Unit) {
        if (stats.failed.isEmpty()) return
        val again = stats.failed.toList()
        stats.failed.clear()
        stats.queued = again
        onProgress(OneNoteProgress("Waiting a minute, then trying ${again.size} page${if (again.size == 1) "" else "s"} again…", 0, 0))
        delay(60_000)
        again.forEachIndexed { i, item ->
            onProgress(OneNoteProgress("Trying again: ${item.title}", i, again.size))
            stats.queued = again.drop(i + 1)
            tryContent(client, item, stats)
        }
    }

    private fun finish(stats: Stats, root: String?, resumed: Int = 0): OneNoteResult {
        pending.save(stats.toSave)
        val filled = (resumed - stats.failed.size).coerceAtLeast(0)
        return OneNoteResult(stats.pages, filled, stats.images, stats.failed.size, stats.imagesMissed, stats.firstError, root)
    }

    /** Reads a page's content; on failure remembers it to try again. Signing out (401) stops the import. */
    private suspend fun tryContent(client: OneNoteClient, item: OneNotePending.Item, stats: Stats) {
        try {
            writeContent(client, item.onenote, item.title, item.page, stats)
        } catch (e: CancellationException) {
            stats.failed += item
            pending.save(stats.toSave)
            throw e
        } catch (e: GraphException) {
            if (e.status == 401) { stats.failed += item; pending.save(stats.toSave); throw e }
            stats.failed += item
            if (stats.firstError == null) stats.firstError = e.message
            pending.save(stats.toSave)
        } catch (e: Exception) {
            stats.failed += item
            if (stats.firstError == null) stats.firstError = e.message ?: e.javaClass.simpleName
            pending.save(stats.toSave)
        }
    }

    // ------------------------------------------------------------ Outline

    private class Outline(val sections: List<Pair<OnSection, List<OnPage>>>, val groups: List<Pair<OnSectionGroup, Outline>>) {
        val pageCount: Int get() = sections.sumOf { it.second.size } + groups.sumOf { it.second.pageCount }
    }

    private suspend fun outline(client: OneNoteClient, sections: List<OnSection>, groups: List<OnSectionGroup>): Outline = Outline(
        sections.map { it to client.pages(it.id) },
        groups.map { g -> g to outline(client, client.groupSections(g.id), client.groupGroups(g.id)) },
    )

    /** Writes an outline's sections and groups under [parentId]; returns the new page ids in order. */
    private suspend fun write(client: OneNoteClient, out: Outline, parentId: String, stats: Stats, tick: (String) -> Unit): List<String> {
        val kids = mutableListOf<String>()
        out.sections.forEach { (section, list) ->
            val id = pages.createPage(parentId = parentId, title = section.name, icon = "📑", linkInParent = false, folder = true)
            stats.pages++
            link(id, writePages(client, list, id, stats, tick))
            kids += id
        }
        out.groups.forEach { (group, inner) ->
            val id = pages.createPage(parentId = parentId, title = group.name, icon = "📁", linkInParent = false, folder = true)
            stats.pages++
            link(id, write(client, inner, id, stats, tick))
            kids += id
        }
        return kids
    }

    /**
     * Writes a section's pages in order. OneNote's sub-pages sit beside the page above them, since
     * only folders hold pages here.
     */
    private suspend fun writePages(client: OneNoteClient, list: List<OnPage>, sectionId: String, stats: Stats, tick: (String) -> Unit): List<String> {
        val top = mutableListOf<String>()
        list.forEach { p ->
            val id = pages.createPage(parentId = sectionId, title = p.title.ifBlank { "Untitled page" }, linkInParent = false)
            stats.pages++
            tryContent(client, OneNotePending.Item(id, p.id, p.title.ifBlank { "Untitled page" }), stats)
            top += id
            tick(p.title)
        }
        return top
    }

    private suspend fun writeContent(client: OneNoteClient, oneNoteId: String, title: String, id: String, stats: Stats) {
        val content = client.pageContent(oneNoteId)
        val converted = convertOneNoteHtml(content.html)
        val blocks = converted.blocks.dropWhile { it.text.trim() == title.trim() } // the title is the page's own
        // Text first, so a picture that won't download never costs the words. Links to sub-pages
        // already on the page (when finishing an earlier import) stay at the end.
        val links = pages.blocksFor(id).filter { it.type == BlockType.PAGE }
        val text = blocks.toEntities(id)
        pages.replaceContent(id, text + links.mapIndexed { i, l -> l.copy(sortOrder = text.size + i + 1.0) })
        val strokes = content.inkml?.let { runCatching { parseInkMl(it) }.getOrNull() }.orEmpty()

        // Pictures and ink keep their layout relative to each other, moved below the typed text.
        val textBottom = 90f + blocks.size * 34f
        val placed = converted.images.filter { it.y != null }
        val minTop = listOfNotNull(
            placed.minOfOrNull { it.y!! },
            strokes.minOfOrNull { s -> (0 until s.count).minOf { s.y(it) } },
        ).minOrNull() ?: 0f
        val minLeft = listOfNotNull(
            placed.minOfOrNull { it.x ?: 0f },
            strokes.minOfOrNull { s -> (0 until s.count).minOf { s.x(it) } },
        ).minOrNull() ?: 0f
        val dx = 24f - minLeft
        val dy = textBottom - minTop

        val items = mutableListOf<NoteItem>()
        val loose = mutableListOf<Pair<OnImage, app.onespace.data.repo.StoredImage>>()
        converted.images.forEach { img ->
            val stored = download(client, img.url) ?: run { stats.imagesMissed++; return@forEach }
            stats.images++
            if (img.y == null) { loose += img to stored; return@forEach }
            val (w, h) = size(img, stored)
            items += NoteItem(newId(), ItemKind.IMAGE, (img.x ?: minLeft) + dx, img.y + dy, w, h, file = stored.file)
        }
        // Pictures with no place at all go below everything else.
        var stackY = maxOf(textBottom, items.maxOfOrNull { it.y + it.h } ?: 0f, strokes.maxOfOrNull { s -> (0 until s.count).maxOf { s.y(it) } + dy } ?: 0f) + 24f
        loose.forEach { (img, stored) ->
            val (w, h) = size(img, stored)
            items += NoteItem(newId(), ItemKind.IMAGE, 24f, stackY, w, h, file = stored.file)
            stackY += h + 16f
        }
        if (items.isNotEmpty()) pages.setItems(id, encodeItems(items))
        if (strokes.isNotEmpty()) pages.setInk(id, encodeInk(strokes.map { it.compacted(dx, dy) }))
    }

    /** A picture's size on the page: OneNote's size when given (kept in proportion), else 320 wide. */
    private fun size(img: OnImage, stored: app.onespace.data.repo.StoredImage): Pair<Float, Float> {
        val w = (img.width ?: 320f).coerceIn(48f, 4000f)
        val h = img.height?.takeIf { img.width != null }?.let { it * (w / img.width!!) } ?: (w * stored.aspect)
        return w to h
    }

    private suspend fun download(client: OneNoteClient, url: String): app.onespace.data.repo.StoredImage? {
        val bytes = runCatching { client.resource(url) }.getOrNull() ?: return null
        val tmp = withContext(Dispatchers.IO) { File.createTempFile("onenote", ".img", cacheDir).apply { writeBytes(bytes) } }
        return try { images.import(resolver, Uri.fromFile(tmp)) } finally { withContext(Dispatchers.IO) { tmp.delete() } }
    }

    /** Appends links to [kids] at the end of [parentId]'s content, like any parent page. */
    private suspend fun link(parentId: String, kids: List<String>) {
        if (kids.isEmpty()) return
        val existing = pages.blocksFor(parentId).filterNot { it.type == BlockType.PARAGRAPH && it.text.isBlank() }
        val start = (existing.maxOfOrNull { it.sortOrder } ?: 0.0) + 1.0
        val links = kids.mapIndexed { i, k -> BlockEntity(newId(), parentId, BlockType.PAGE, "", childPageId = k, sortOrder = start + i) }
        pages.replaceContent(parentId, existing + links)
    }

    private fun List<MdBlock>.toEntities(pageId: String) = mapIndexed { i, b ->
        BlockEntity(newId(), pageId, if (b.type == BlockType.PAGE) BlockType.PARAGRAPH else b.type, b.text, b.checked, b.indent, sortOrder = i + 1.0)
    }.ifEmpty { listOf(BlockEntity(newId(), pageId, BlockType.PARAGRAPH, "", sortOrder = 1.0)) }

}
