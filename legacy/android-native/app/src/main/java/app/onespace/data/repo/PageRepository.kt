package app.onespace.data.repo

import androidx.room.withTransaction
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.PageEntity
import app.onespace.data.db.PaperStyle
import app.onespace.data.db.isContainer
import app.onespace.ui.notes.canvas.imageFilesIn
import app.onespace.util.newId
import app.onespace.util.now
import kotlinx.coroutines.flow.Flow

/**
 * Notebooks (top-level pages) hold folders and notes; folders hold more folders and notes; only
 * notes hold typing and handwriting, as an infinite OneNote-style page.
 */
class PageRepository(private val db: OnespaceDatabase, private val images: NoteImageStore) {
    private val pages = db.pages()
    private val blocks = db.blocks()

    val activePages: Flow<List<PageEntity>> = pages.observeActive()
    val trashedPages: Flow<List<PageEntity>> = pages.observeTrashed()
    fun recent(limit: Int) = pages.observeRecent(limit)
    fun observe(id: String) = pages.observe(id)

    suspend fun blocksFor(pageId: String) = blocks.forPage(pageId)
    suspend fun get(id: String) = pages.get(id)

    /** A page's handwriting, read in pieces so a page full of ink can't overflow a database row read. */
    suspend fun ink(id: String): String = readInParts(pages.inkLength(id)) { start, count -> pages.inkPart(id, start, count) }

    /** A page's free text boxes and pictures, read like [ink]. */
    suspend fun items(id: String): String = readInParts(pages.itemsLength(id)) { start, count -> pages.itemsPart(id, start, count) }

    /** The page with its handwriting and items filled in. */
    suspend fun full(id: String): PageEntity? = pages.get(id)?.copy(ink = ink(id), items = items(id))

    private suspend fun readInParts(length: Int?, part: suspend (Int, Int) -> String?): String {
        if (length == null || length <= 0) return ""
        val out = StringBuilder(length)
        var start = 1 // SQLite's substr counts from 1
        while (start <= length) {
            out.append(part(start, PART) ?: break)
            start += PART
        }
        return out.toString()
    }

    /**
     * Creates a page. With [parentId] it becomes a sub-page, linked at the end of its parent's
     * content (or after [afterBlockSort]) unless [linkInParent] is false.
     */
    suspend fun createPage(
        parentId: String? = null,
        title: String = "",
        icon: String? = null,
        afterBlockSort: Double? = null,
        linkInParent: Boolean = true,
        folder: Boolean = false,
    ): String = db.withTransaction {
        val id = newId()
        val t = now()
        val parent = parentId?.let { pages.get(it) }
        pages.upsert(
            PageEntity(
                id = id, parentId = parentId, title = title, icon = icon, coverColor = null,
                sortOrder = (pages.maxSort(parentId) ?: 0.0) + 1.0, createdAt = t, updatedAt = t,
                paper = parent?.paper ?: PaperStyle.BLANK, isFolder = folder && parentId != null,
            )
        )
        if (!folder && parentId != null) blocks.upsert(BlockEntity(id = newId(), pageId = id, type = BlockType.PARAGRAPH, text = "", sortOrder = 1.0))
        if (parentId != null && linkInParent) addLink(parentId, id, afterBlockSort)
        id
    }

    private suspend fun addLink(parentId: String, childId: String, afterBlockSort: Double? = null) {
        val existing = blocks.forPage(parentId)
        val sort = if (afterBlockSort != null) {
            val next = existing.firstOrNull { it.sortOrder > afterBlockSort }?.sortOrder
            if (next != null) (afterBlockSort + next) / 2 else afterBlockSort + 1
        } else {
            // Above a trailing empty line, so the parent keeps a place to type.
            val last = existing.lastOrNull()
            if (last != null && last.type == BlockType.PARAGRAPH && last.text.isEmpty()) {
                val prev = existing.getOrNull(existing.lastIndex - 1)?.sortOrder ?: (last.sortOrder - 1)
                (prev + last.sortOrder) / 2
            } else (last?.sortOrder ?: 0.0) + 1
        }
        blocks.upsert(BlockEntity(id = newId(), pageId = parentId, type = BlockType.PAGE, text = "", childPageId = childId, sortOrder = sort))
        pages.touch(parentId, now())
    }

    suspend fun setTitle(id: String, title: String) = pages.setTitle(id, title, now())
    suspend fun setIcon(id: String, icon: String?) = pages.setIcon(id, icon, now())
    suspend fun setCover(id: String, color: Int?) = pages.setCover(id, color, now())
    suspend fun setFavorite(id: String, fav: Boolean) = pages.setFavorite(id, fav)
    suspend fun setInk(id: String, ink: String) = pages.setInk(id, ink, now())
    suspend fun setItems(id: String, items: String) = pages.setItems(id, items, now())
    suspend fun setPaper(id: String, paper: PaperStyle) = pages.setPaper(id, paper)
    suspend fun touch(id: String) = pages.touch(id, now())
    suspend fun markFolder(id: String) = pages.setFolder(id, true)

    /**
     * Moves a page (with all its sub-pages) under [newParentId], or to the top level when null.
     * Moving a page into itself or one of its own sub-pages is ignored.
     */
    suspend fun move(id: String, newParentId: String?): Boolean = db.withTransaction {
        val page = pages.get(id) ?: return@withTransaction false
        if (page.parentId == newParentId) return@withTransaction true
        if (newParentId != null && newParentId in descendants(id)) return@withTransaction false
        if (!canHold(page, newParentId)) return@withTransaction false
        if (page.isContainer && newParentId != null && !page.isFolder) pages.setFolder(id, true)
        blocks.deleteLinksTo(listOf(id))
        pages.setParent(id, newParentId, (pages.maxSort(newParentId) ?: 0.0) + 1.0, now())
        if (newParentId != null) addLink(newParentId, id)
        true
    }

    /**
     * Moves page [id] under [parentId] (null for the top level), right before [beforeId] or right
     * after [afterId] among its new siblings, or last when neither is given. Sub-pages come along.
     * Returns false (and changes nothing) for a move into the page itself or one of its sub-pages.
     */
    suspend fun place(id: String, parentId: String?, beforeId: String? = null, afterId: String? = null): Boolean = db.withTransaction {
        val page = pages.get(id) ?: return@withTransaction false
        if (parentId != null && parentId in descendants(id)) return@withTransaction false
        if (page.parentId != parentId && !canHold(page, parentId)) return@withTransaction false
        if (page.isContainer && parentId != null && !page.isFolder) pages.setFolder(id, true)
        val siblings = pages.children(parentId).filter { it.id != id }.toMutableList()
        val index = when {
            beforeId != null -> siblings.indexOfFirst { it.id == beforeId }.takeIf { it >= 0 }
            afterId != null -> siblings.indexOfFirst { it.id == afterId }.takeIf { it >= 0 }?.plus(1)
            else -> null
        } ?: siblings.size
        val newParent = page.parentId != parentId
        if (newParent) {
            blocks.deleteLinksTo(listOf(id))
            pages.setParent(id, parentId, 0.0, now())
        }
        siblings.add(index, page)
        siblings.forEachIndexed { n, p -> if (p.id == id || p.sortOrder != n + 1.0) pages.setSort(p.id, n + 1.0) }
        if (newParent && parentId != null) {
            // The link goes into the parent's content beside its neighbor's link, so both orders agree.
            val content = blocks.forPage(parentId)
            fun linkOf(p: PageEntity?) = p?.let { s -> content.firstOrNull { it.type == BlockType.PAGE && it.childPageId == s.id } }
            val prev = linkOf(siblings.getOrNull(index - 1))
            val next = linkOf(siblings.getOrNull(index + 1))
            when {
                prev != null -> addLink(parentId, id, prev.sortOrder)
                next != null -> {
                    val before = content.lastOrNull { it.sortOrder < next.sortOrder }?.sortOrder ?: (next.sortOrder - 2)
                    blocks.upsert(BlockEntity(newId(), parentId, BlockType.PAGE, "", childPageId = id, sortOrder = (before + next.sortOrder) / 2))
                    pages.touch(parentId, now())
                }
                else -> addLink(parentId, id)
            }
        }
        true
    }

    /**
     * Whether [page] may sit under [parentId]: only notebooks and folders hold pages, and only
     * notebooks and folders can be at the top level (a folder moved there becomes a notebook).
     */
    private suspend fun canHold(page: PageEntity, parentId: String?): Boolean =
        if (parentId == null) page.isContainer else pages.get(parentId)?.isContainer == true

    /** Moves a page into the notebook or folder just above it. Returns that folder's id, or null if there's none. */
    suspend fun indent(id: String): String? {
        val page = pages.get(id) ?: return null
        val siblings = pages.children(page.parentId)
        val above = siblings.getOrNull(siblings.indexOfFirst { it.id == id } - 1)?.takeIf { it.isContainer } ?: return null
        return above.id.takeIf { place(id, above.id) }
    }

    /** Moves a sub-page out one level, to sit right after the page that held it. */
    suspend fun outdent(id: String): Boolean {
        val parent = pages.get(id)?.parentId?.let { pages.get(it) } ?: return false
        return place(id, parent.parentId, afterId = parent.id)
    }

    /** Moves a page one place up (-1) or down (+1) among its siblings. */
    suspend fun reorder(id: String, delta: Int) = db.withTransaction {
        val page = pages.get(id) ?: return@withTransaction
        val siblings = pages.children(page.parentId).toMutableList()
        val i = siblings.indexOfFirst { it.id == id }
        val j = i + delta
        if (i < 0 || j !in siblings.indices) return@withTransaction
        siblings.add(j, siblings.removeAt(i))
        siblings.forEachIndexed { n, p -> if (p.sortOrder != n + 1.0) pages.setSort(p.id, n + 1.0) }
    }

    /** Copies a page's content, handwriting and items (not its sub-pages) right after it. */
    suspend fun duplicate(id: String): String? = db.withTransaction {
        val src = full(id) ?: return@withTransaction null
        val copyId = newId()
        val t = now()
        pages.upsert(
            src.copy(
                id = copyId, title = if (src.title.isBlank()) "" else "${src.title} (copy)", isFavorite = false,
                trashedAt = null, sortOrder = src.sortOrder + 0.5, createdAt = t, updatedAt = t,
            )
        )
        blocks.upsertAll(
            blocks.forPage(id).filter { it.type != BlockType.PAGE }.map { it.copy(id = newId(), pageId = copyId) }
        )
        if (src.parentId != null) addLink(src.parentId, copyId)
        copyId
    }

    /** Replaces a page's typed content (and optionally its free items), used by import. */
    suspend fun replaceContent(pageId: String, content: List<BlockEntity>, items: String? = null) = db.withTransaction {
        blocks.deleteForPage(pageId)
        blocks.upsertAll(content.ifEmpty { listOf(BlockEntity(newId(), pageId, BlockType.PARAGRAPH, "", sortOrder = 1.0)) })
        if (items != null) pages.setItems(pageId, items, now())
    }

    /** Every page in Notes (a project's own note isn't, until the project is exported). */
    suspend fun allPages() = pages.all().filter { it.projectId == null }
    /** Takes a note out of Notes and into a project: it keeps its writing and leaves its folder. */
    suspend fun takeIntoProject(id: String, projectId: String) = db.withTransaction {
        pages.setProject(id, projectId)
        blocks.deleteLinksTo(listOf(id))
        pages.setParent(id, null, (pages.maxSort(null) ?: 0.0) + 1.0, now())
    }

    /** Puts a project's own note into Notes, in [parentId] (a notebook or folder). */
    suspend fun releaseFromProject(id: String, parentId: String) = db.withTransaction {
        pages.setProject(id, null)
        pages.setParent(id, parentId, (pages.maxSort(parentId) ?: 0.0) + 1.0, now())
        addLink(parentId, id)
    }

    suspend fun setProject(id: String, projectId: String?) = pages.setProject(id, projectId)

    /**
     * Keeps writing in notes only. A page that holds other pages becomes a folder, and any typing,
     * handwriting or pictures left on a notebook or folder move into a new note at the top of it,
     * named after it. Nothing is deleted, and a second run changes nothing. Returns the notes made.
     */
    suspend fun tidyContainers(): Int = db.withTransaction {
        val active = pages.all().filter { it.trashedAt == null && it.projectId == null }
        val ids = active.map { it.id }.toSet()
        val holding = active.mapNotNull { it.parentId }.filter { it in ids }.toSet()
        var made = 0
        for (p in active) {
            val topLevel = p.parentId == null || p.parentId !in ids
            if (!topLevel && !p.isFolder && p.id !in holding) continue
            if (p.parentId != null && !p.isFolder) pages.setFolder(p.id, true)
            val content = blocks.forPage(p.id).filter { it.type != BlockType.PAGE }
            val writing = content.any { it.type != BlockType.PARAGRAPH || it.text.isNotBlank() }
            val ink = ink(p.id).takeIf { decodeInkCount(it) > 0 }
            val items = items(p.id).takeIf { it.isNotBlank() && imageOrTextItems(it) }
            if (!writing && ink == null && items == null) {
                // An empty starting line is all there is: drop it so nothing is left to type into.
                content.forEach { blocks.delete(it.id) }
                continue
            }
            val note = createPage(parentId = p.id, title = p.title.ifBlank { "Notes" }, linkInParent = false)
            blocks.deleteForPage(note)
            blocks.upsertAll(if (writing) content.map { it.copy(pageId = note) } else emptyList())
            if (!writing) content.forEach { blocks.delete(it.id) }
            if (blocks.forPage(note).isEmpty()) blocks.upsert(BlockEntity(newId(), note, BlockType.PARAGRAPH, "", sortOrder = 1.0))
            ink?.let { pages.setInk(note, it, now()); pages.setInk(p.id, "", now()) }
            items?.let { pages.setItems(note, it, now()); pages.setItems(p.id, "", now()) }
            p.coverColor?.let { pages.setCover(note, it, now()) }
            pages.setPaper(note, p.paper)
            val first = pages.children(p.id).firstOrNull { it.id != note }
            if (first != null) place(note, p.id, beforeId = first.id)
            made++
        }
        made
    }

    private fun decodeInkCount(data: String) = if (data.isBlank()) 0 else app.onespace.ui.ink.decodeInk(data).size
    private fun imageOrTextItems(data: String) = app.onespace.ui.notes.canvas.decodeItems(data).isNotEmpty()

    suspend fun upsertBlock(block: BlockEntity) = blocks.upsert(block)
    suspend fun upsertBlocks(list: List<BlockEntity>) = blocks.upsertAll(list)
    suspend fun deleteBlock(id: String) = blocks.delete(id)

    private suspend fun descendants(rootId: String): List<String> {
        val byParent = pages.all().groupBy { it.parentId }
        val out = mutableListOf<String>()
        val stack = ArrayDeque(listOf(rootId))
        while (stack.isNotEmpty()) {
            val id = stack.removeLast()
            if (id in out) continue
            out += id
            byParent[id]?.forEach { stack.addLast(it.id) }
        }
        return out
    }

    suspend fun trash(id: String) = db.withTransaction { pages.setTrashed(descendants(id), now()) }

    suspend fun restore(id: String) = db.withTransaction {
        val page = pages.get(id) ?: return@withTransaction
        val parent = page.parentId?.let { pages.get(it) }
        if (page.parentId != null && (parent == null || parent.trashedAt != null)) {
            // The parent is gone, so the page comes back at the top level.
            blocks.deleteLinksTo(listOf(id))
            pages.setParent(id, null, (pages.maxSort(null) ?: 0.0) + 1.0, now())
        } else if (parent != null && blocks.linkCount(id) == 0) {
            addLink(parent.id, id)
        }
        pages.setTrashed(descendants(id), null)
    }

    suspend fun deleteForever(id: String) {
        val files = db.withTransaction {
            val ids = descendants(id)
            val files = ids.flatMap { id -> imageFilesIn(items(id)) + blocks.forPage(id).filter { it.type == BlockType.IMAGE }.map { it.text } }
            blocks.deleteLinksTo(ids)
            db.projects().unlinkPages(ids)
            pages.delete(ids)
            files
        }
        files.forEach { images.deleteIfUnused(it) }
    }

    suspend fun search(query: String): List<PageEntity> {
        if (query.isBlank()) return emptyList()
        return (pages.searchTitle(query) + pages.searchContent(query)).distinctBy { it.id }
    }

    /** First-run content so the app never opens to a blank slate. */
    suspend fun seedWelcome() {
        val book = createPage(title = "Welcome to Onespace", icon = "👋")
        val root = createPage(parentId = book, title = "Start here", icon = "📖", linkInParent = false)
        blocks.forPage(root).forEach { blocks.delete(it.id) }
        val intro = listOf(
            BlockType.PARAGRAPH to "Notebooks sit at the top of Notes. Inside a notebook go folders and notes, and folders can hold more folders. Only notes hold writing, so notebooks and folders stay tidy lists.",
            BlockType.H2 to "Write like OneNote",
            BlockType.BULLET to "Every note is endless. Keep going and it grows downward.",
            BlockType.BULLET to "Tap the pen at the top to handwrite anywhere on the note. A stylus always writes.",
            BlockType.BULLET to "In draw mode, the T tool drops a text box wherever you tap, and the lasso moves or deletes ink.",
            BlockType.BULLET to "Add photos from the draw toolbar and drag them where you want.",
            BlockType.H2 to "Typing shortcuts",
            BlockType.BULLET to "Tap + in the toolbar, or type / on an empty line, for the insert palette.",
            BlockType.BULLET to "# for headings, - for bullets, [] for to-dos, > for quotes.",
            BlockType.TODO to "Try checking this off",
        )
        blocks.upsertAll(intro.mapIndexed { i, (type, text) -> BlockEntity(newId(), root, type, text, sortOrder = i + 1.0) })
        val child = createPage(parentId = book, title = "Home projects", icon = "🏡", linkInParent = false)
        blocks.forPage(child).forEach { blocks.delete(it.id) }
        blocks.upsertAll(listOf(
            BlockEntity(newId(), child, BlockType.H2, "Ideas", sortOrder = 1.0),
            BlockEntity(newId(), child, BlockType.TODO, "Paint the guest room", sortOrder = 2.0),
            BlockEntity(newId(), child, BlockType.TODO, "Replace the porch light", sortOrder = 3.0),
            BlockEntity(newId(), child, BlockType.PARAGRAPH, "", sortOrder = 4.0),
        ))
        pages.touch(root, now() + 1)
    }

    private companion object {
        /** Characters per piece: well under the ~2 MB a single row read can hold. */
        const val PART = 256 * 1024
    }
}
