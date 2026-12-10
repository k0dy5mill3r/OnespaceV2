package app.onespace.ui.notes.editor

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.db.PageEntity
import app.onespace.data.db.PaperStyle
import app.onespace.ui.ink.NoteInk
import app.onespace.ui.ink.decodeInk
import app.onespace.data.links.normalizeUrl
import app.onespace.ui.notes.canvas.unstackImages
import app.onespace.ui.ink.encodeInk
import app.onespace.data.repo.NoteImageStore
import app.onespace.data.repo.PageRepository
import app.onespace.ui.notes.canvas.ItemKind
import app.onespace.ui.notes.canvas.NoteItem
import app.onespace.ui.notes.canvas.NoteItemsState
import app.onespace.ui.notes.canvas.decodeItems
import app.onespace.ui.notes.canvas.encodeItems
import android.content.ContentResolver
import android.net.Uri
import androidx.compose.ui.geometry.Offset
import app.onespace.util.newId
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

@Stable
class EditorBlock(
    val id: String,
    type: BlockType,
    text: String,
    checked: Boolean,
    indent: Int,
    val childPageId: String?,
    var sortOrder: Double,
) {
    var type by mutableStateOf(type)
    var value by mutableStateOf(TextFieldValue(text, TextRange(text.length)))
    var checked by mutableStateOf(checked)
    var indent by mutableStateOf(indent)
    val text: String get() = value.text

    fun toEntity(pageId: String) = BlockEntity(id, pageId, type, text, checked, indent, childPageId, sortOrder)

    val isTextual: Boolean get() = type != BlockType.DIVIDER && type != BlockType.PAGE && type != BlockType.LINK && type != BlockType.IMAGE
}

data class FocusTarget(val blockId: String, val cursor: Int, val nonce: Long = System.nanoTime())

/** Blocks made by pasting from outside start their ids with this, so they show in plain ink colors. */
const val PASTED = "paste-"
fun isPasted(blockId: String) = blockId.startsWith(PASTED)
/** Lines a project writes into its page in Notes (see ProjectNoteSync); these keep the note's color. */
fun isProjectLine(blockId: String) = blockId.startsWith("psync-")
private fun pastedId() = PASTED + newId()

private val CONTINUING = setOf(BlockType.BULLET, BlockType.NUMBERED, BlockType.TODO)

private val SHORTCUTS = listOf(
    "### " to BlockType.H3, "## " to BlockType.H2, "# " to BlockType.H1,
    "- " to BlockType.BULLET, "* " to BlockType.BULLET, "1. " to BlockType.NUMBERED,
    "[] " to BlockType.TODO, "[ ] " to BlockType.TODO, "> " to BlockType.QUOTE,
    "! " to BlockType.CALLOUT, "```" to BlockType.CODE,
)

class PageEditorViewModel(
    private val pageId: String,
    private val repo: PageRepository,
    private val images: NoteImageStore,
    startInDraw: Boolean = false,
    /** Runs before the note is read, e.g. to bring an exported project page's details up to date. */
    beforeLoad: suspend () -> Unit = {},
    /** For a project's note: ideas that were added at the end and belong in the Ideas section. */
    private val takePendingIdeas: () -> Set<String> = { emptySet() },
) : ViewModel() {

    val page: StateFlow<PageEntity?> = repo.observe(pageId).stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val allPages: StateFlow<Map<String, PageEntity>> = repo.activePages
        .map { list -> list.associateBy { it.id } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyMap())

    /** Handwriting on this note. */
    val ink = NoteInk(onChanged = { scheduleInkSave() })
    /** Text boxes and pictures placed anywhere on the note. */
    val items = NoteItemsState(onChanged = { scheduleItemsSave() }, onRemoved = { removedItem(it) })
    private var itemsJob: Job? = null
    private var itemsDirty = false
    var drawMode by mutableStateOf(startInDraw)
    var paper by mutableStateOf(PaperStyle.BLANK); private set
    private var inkJob: Job? = null
    private var inkDirty = false

    val blocks = mutableStateListOf<EditorBlock>()
    var loaded by mutableStateOf(false); private set
    var focusTarget by mutableStateOf<FocusTarget?>(null); private set
    var focusedId by mutableStateOf<String?>(null)
    var slashFor by mutableStateOf<String?>(null); private set

    private val writes = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private var titleJob: Job? = null
    private var pendingTitle: String? = null
    private var touchJob: Job? = null

    init {
        app.onespace.util.flushScope.launch { for (w in writes) runCatching { w() } }
        viewModelScope.launch {
            runCatching { beforeLoad() }
            repo.get(pageId)?.let { p ->
                paper = p.paper
                val inkData = repo.ink(pageId)
                ink.load(kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { decodeInk(inkData) })
                val stored = decodeItems(repo.items(pageId))
                val spread = unstackImages(stored)
                items.load(spread)
                if (spread != stored) scheduleItemsSave()
            }
            val list = repo.blocksFor(pageId)
            blocks.addAll(list.map { EditorBlock(it.id, it.type, it.text, it.checked, it.indent, it.childPageId, it.sortOrder) })
            // Early OneNote imports kept the page source's line breaks inside lines (shown as
            // stray dashes on to-dos). Typed text never has them, so fold them into spaces.
            blocks.filter { it.isTextual && it.type != BlockType.CODE && '\r' in it.text }.forEach { b ->
                b.value = TextFieldValue(b.text.replace(Regex("\\s+"), " ").trim())
                persist(b)
            }
            if (blocks.isEmpty()) appendParagraph(focus = false)
            committed = snapshot()
            loaded = true
        }
    }

    private fun persist(b: EditorBlock) {
        val entity = b.toEntity(pageId)
        writes.trySend { repo.upsertBlock(entity) }
        scheduleTouch()
        changed()
    }

    // ------------------------------------------------------------ Undo and redo for the typed text

    /** A block as it was, for undo. */
    private data class Snap(
        val id: String, val type: BlockType, val text: String, val checked: Boolean,
        val indent: Int, val childPageId: String?, val sortOrder: Double,
    )

    private fun snapshot() = blocks.map { Snap(it.id, it.type, it.text, it.checked, it.indent, it.childPageId, it.sortOrder) }

    /** The blocks as of the last undo step; edits since then become the next step after a pause. */
    private var committed: List<Snap> = emptyList()
    private val undoStack = ArrayDeque<List<Snap>>()
    private val redoStack = ArrayDeque<List<Snap>>()
    private var commitJob: Job? = null
    private var pendingChange = false
    private var restoring = false
    var canUndo by mutableStateOf(false); private set
    var canRedo by mutableStateOf(false); private set

    private fun syncUndo() { canUndo = undoStack.isNotEmpty() || pendingChange; canRedo = redoStack.isNotEmpty() && !pendingChange }

    private fun changed() {
        if (loaded) lastEditAt = android.os.SystemClock.uptimeMillis()
        if (restoring || !loaded) return
        pendingChange = true
        syncUndo()
        commitJob?.cancel()
        // Typing runs together into one step until a short pause.
        commitJob = viewModelScope.launch { delay(700); commit() }
    }

    private fun commit() {
        commitJob?.cancel()
        pendingChange = false
        val now = snapshot()
        if (now != committed) {
            undoStack.addLast(committed)
            while (undoStack.size > 200) undoStack.removeFirst()
            redoStack.clear()
            committed = now
        }
        syncUndo()
    }

    fun undo() {
        commit()
        val prev = undoStack.removeLastOrNull() ?: return
        redoStack.addLast(committed)
        restore(prev)
    }

    fun redo() {
        commit()
        val next = redoStack.removeLastOrNull() ?: return
        undoStack.addLast(committed)
        restore(next)
    }

    private fun restore(target: List<Snap>) {
        lastEditAt = android.os.SystemClock.uptimeMillis()
        restoring = true
        val before = committed.associateBy { it.id }
        val byId = blocks.associateBy { it.id }
        val keep = target.map { it.id }.toSet()
        blocks.filter { it.id !in keep }.forEach { gone -> writes.trySend { repo.deleteBlock(gone.id) } }
        // Put the cursor where the change was.
        val touched = target.firstOrNull { before[it.id] != it }
        val list = target.map { sn ->
            (byId[sn.id] ?: EditorBlock(sn.id, sn.type, sn.text, sn.checked, sn.indent, sn.childPageId, sn.sortOrder)).also { e ->
                e.type = sn.type
                if (e.text != sn.text) e.value = TextFieldValue(sn.text, TextRange(sn.text.length))
                e.checked = sn.checked
                e.indent = sn.indent
                e.sortOrder = sn.sortOrder
            }
        }
        blocks.clear()
        blocks.addAll(list)
        val entities = list.map { it.toEntity(pageId) }
        writes.trySend { repo.upsertBlocks(entities) }
        scheduleTouch()
        if (blocks.isEmpty()) appendParagraph(focus = false)
        committed = snapshot()
        slashFor = null
        restoring = false
        syncUndo()
        val focus = (touched?.let { t -> blocks.firstOrNull { it.id == t.id } } ?: blocks.firstOrNull { it.id == focusedId })?.takeIf { it.isTextual }
        if (focus != null) requestFocus(focus.id, focus.text.length)
    }

    // ------------------------------------------------------------ Project notes: Ideas on top, Notes below

    private var organized = false
    /** A block to bring into view once the page is ready (the newest idea, say). */
    var scrollTarget by mutableStateOf<String?>(null)

    private fun isHeading(b: EditorBlock, title: String) = b.type == BlockType.H2 && b.text.trim() == title && !isProjectLine(b.id)

    /** Where the section starting at [head] ends: the next top heading or project line, or the end. */
    private fun sectionEnd(head: Int): Int =
        (head + 1 until blocks.size).firstOrNull { i -> val b = blocks[i]; b.type == BlockType.H1 || b.type == BlockType.H2 || isProjectLine(b.id) } ?: blocks.size

    /** Moves [moving] (in their order) to just before [before], or to the end when it's null. */
    private fun moveBlocks(moving: List<EditorBlock>, before: EditorBlock?) {
        if (moving.isEmpty()) return
        blocks.removeAll(moving.toSet())
        val at = before?.let { blocks.indexOf(it) }?.takeIf { it >= 0 } ?: blocks.size
        val lo = blocks.getOrNull(at - 1)?.sortOrder ?: ((blocks.getOrNull(at)?.sortOrder ?: 1.0) - 1.0)
        val hi = blocks.getOrNull(at)?.sortOrder ?: (lo + moving.size + 1.0)
        val step = (hi - lo) / (moving.size + 1)
        moving.forEachIndexed { i, b -> b.sortOrder = lo + step * (i + 1) }
        blocks.addAll(at, moving)
        if (step < 1e-7) renumber()
        moving.forEach { persist(it) }
    }

    private fun organizeProjectNote() {
        val pending = runCatching { takePendingIdeas() }.getOrDefault(emptySet())
        val notesAt = blocks.indexOfFirst { isHeading(it, "Notes") }
        var ideasAt = blocks.indexOfFirst { isHeading(it, "Ideas") }
        if (notesAt >= 0 && ideasAt > notesAt) {
            moveBlocks(blocks.subList(ideasAt, sectionEnd(ideasAt)).toList(), blocks[notesAt])
            ideasAt = blocks.indexOfFirst { isHeading(it, "Ideas") }
        }
        if (ideasAt >= 0 && pending.isNotEmpty()) {
            val end = sectionEnd(ideasAt)
            val outside = blocks.filterIndexed { i, b -> b.id in pending && (i < ideasAt || i >= end) }
            if (outside.isNotEmpty()) {
                // An empty line left behind after them goes too, so nothing gapes where they were.
                val after = blocks.getOrNull(blocks.indexOf(outside.last()) + 1)
                if (after != null && after.type == BlockType.PARAGRAPH && after.text.isEmpty() && blocks.indexOf(after) == blocks.lastIndex) remove(after)
                moveBlocks(outside, blocks.getOrNull(sectionEnd(ideasAt)))
            }
        }
        blocks.lastOrNull { it.id in pending }?.let { scrollTarget = it.id }
    }

    // ------------------------------------------------------------ Handwriting follows the text

    /** Where each block's top was at the last layout (dp), and whether the text was edited since. */
    private var layoutBase: Map<String, Float>? = null
    private var lastEditAt = 0L

    /**
     * Called after each layout. When an edit (a new line, a picture, a deletion, an undo) moved
     * blocks, handwriting and floating items move with the block they were on, so a sketch on a
     * photo stays on the photo. Layout changes without an edit (a picture finishing loading, say)
     * move nothing; they only become the new starting point.
     */
    fun onBlocksLaidOut() {
        if (!loaded) return
        val ids = blocks.map { it.id }.toSet()
        val now = blockTops.filterKeys { it in ids }
        if (now.size < ids.size) return // not everything is placed yet
        val base = layoutBase
        layoutBase = now.toMap()
        if (base == null && !organized) {
            organized = true
            // Once the page has been laid out as it was, tidy a project note's sections. These are
            // edits, so handwriting moves along with what it was written on.
            viewModelScope.launch { delay(120); organizeProjectNote() }
        }
        // Only layout changes soon after an edit (a picture it added finishing loading, too) count as caused by it.
        val edited = android.os.SystemClock.uptimeMillis() - lastEditAt < 1_000
        if (base == null || !edited) return
        val order = base.entries.sortedBy { it.value }
        if (order.isEmpty()) return
        // Each block's stretch of page moves by how far that block moved. A deleted block's stretch
        // follows the next block that's still there (it closes up), or stays when there's none.
        val deltas = FloatArray(order.size)
        var below = 0f
        for (i in order.indices.reversed()) {
            val moved = now[order[i].key]?.let { it - order[i].value }
            if (moved != null) below = moved
            deltas[i] = moved ?: below
        }
        if (deltas.all { kotlin.math.abs(it) < 0.5f }) return
        val tops = order.map { it.value }
        fun shiftAt(y: Float): Float {
            var lo = 0; var hi = tops.size - 1; var idx = -1
            while (lo <= hi) { val mid = (lo + hi) / 2; if (tops[mid] <= y) { idx = mid; lo = mid + 1 } else hi = mid - 1 }
            return if (idx < 0) 0f else deltas[idx].takeIf { kotlin.math.abs(it) >= 0.5f } ?: 0f
        }
        ink.reflow { shiftAt(it.bounds.center.y) }
        var movedItem = false
        items.items.toList().forEach { item ->
            val d = shiftAt(item.y)
            if (d != 0f) { items.update(item.id, save = false) { it.copy(y = (it.y + d).coerceAtLeast(0f)) }; movedItem = true }
        }
        if (movedItem) items.commit()
    }

    private fun scheduleTouch() {
        touchJob?.cancel()
        touchJob = viewModelScope.launch { delay(800); writes.send { repo.touch(pageId) } }
    }

    private fun remove(b: EditorBlock) {
        blocks.remove(b)
        writes.trySend { repo.deleteBlock(b.id) }
        scheduleTouch()
        changed()
    }

    private fun sortAfter(index: Int): Double {
        val cur = blocks.getOrNull(index)?.sortOrder ?: 0.0
        val next = blocks.getOrNull(index + 1)?.sortOrder ?: return cur + 1.0
        val mid = (cur + next) / 2
        if (next - cur < 1e-7) {
            renumber(); return sortAfter(index)
        }
        return mid
    }

    private fun renumber() {
        blocks.forEachIndexed { i, b -> b.sortOrder = i + 1.0 }
        val snapshot = blocks.map { it.toEntity(pageId) }
        writes.trySend { repo.upsertBlocks(snapshot) }
        changed()
    }

    private fun insertAfter(index: Int, block: EditorBlock): EditorBlock {
        block.sortOrder = sortAfter(index)
        blocks.add(index + 1, block)
        persist(block)
        return block
    }

    private fun scheduleInkSave() {
        inkDirty = true
        inkJob?.cancel()
        inkJob = viewModelScope.launch { delay(600); flushInk() }
    }

    private fun flushInk() {
        if (!inkDirty) return
        inkDirty = false
        val data = encodeInk(ink.snapshot())
        writes.trySend { repo.setInk(pageId, data) }
    }

    private fun scheduleItemsSave() {
        itemsDirty = true
        itemsJob?.cancel()
        itemsJob = viewModelScope.launch { delay(500); flushItems() }
    }

    private fun flushItems() {
        if (!itemsDirty) return
        itemsDirty = false
        val data = encodeItems(items.snapshot())
        writes.trySend { repo.setItems(pageId, data) }
    }

    private fun removedItem(item: NoteItem) {
        if (item.kind != ItemKind.IMAGE) return
        // Save first so the page no longer references the file, then let the store clean it up.
        flushItems()
        writes.trySend { images.deleteIfUnused(item.file) }
    }

    /** Drops an empty text box at [p] (page dp) and focuses it. */
    fun addTextBox(p: Offset, pageWidth: Float) {
        val x = p.x.coerceIn(8f, (pageWidth - 140f).coerceAtLeast(8f))
        val w = (pageWidth - x - 16f).coerceIn(120f, 320f)
        items.add(NoteItem(newId(), ItemKind.TEXT, x, (p.y - 16f).coerceAtLeast(0f), w), focus = true)
    }

    /** Copies a picked photo into the note, placed near [y] (page dp). */
    fun addImage(resolver: ContentResolver, uri: Uri, y: Float, pageWidth: Float, onFailed: () -> Unit) = viewModelScope.launch {
        val stored = images.import(resolver, uri)
        if (stored == null) { onFailed(); return@launch }
        val w = (pageWidth - 48f).coerceIn(80f, 340f)
        items.add(NoteItem(newId(), ItemKind.IMAGE, x = 24f, y = y, w = w, h = w * stored.aspect, file = stored.file))
    }

    fun imageFile(name: String) = images.fileFor(name)

    // ------------------------------------------------------------ Pictures in line with the text

    /** Where each block sits on the page (dp from the top), reported by the screen as it lays out. */
    val blockTops = mutableMapOf<String, Float>()

    /** Copies a picked photo into the text right after block [afterId] (or at the end). */
    fun addInlineImage(resolver: ContentResolver, uri: Uri, afterId: String?, onFailed: () -> Unit) = viewModelScope.launch {
        val stored = images.import(resolver, uri)
        if (stored == null) { onFailed(); return@launch }
        val i = blocks.indexOfFirst { it.id == afterId }.takeIf { it >= 0 } ?: blocks.lastIndex
        val at = blocks.getOrNull(i)
        val block = if (at != null && at.type == BlockType.PARAGRAPH && at.text.isEmpty()) {
            // An empty line becomes the picture.
            at.type = BlockType.IMAGE; at.indent = 0; at.value = TextFieldValue(stored.file); persist(at); at
        } else insertAfter(i, EditorBlock(newId(), BlockType.IMAGE, stored.file, false, 0, null, 0.0))
        lineAfter(block, focus = true)
    }

    /** Puts the cursor on the line under [b], adding an empty one if there isn't one. */
    fun lineAfter(b: EditorBlock, focus: Boolean = true) {
        val i = blocks.indexOf(b)
        if (i < 0) return
        val next = blocks.getOrNull(i + 1)
        val line = if (next != null && next.isTextual) next
        else insertAfter(i, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, 0, null, 0.0))
        if (focus) requestFocus(line.id, 0)
    }

    /** Moves a floating picture into the text, at the line nearest where it was on the page. */
    fun putInText(item: NoteItem) {
        if (item.kind != ItemKind.IMAGE) return
        val i = blocks.indexOfLast { (blockTops[it.id] ?: Float.MAX_VALUE) <= item.y }
        val block = insertAfter(i, EditorBlock(newId(), BlockType.IMAGE, item.file, false, 0, null, 0.0))
        items.selected = null
        items.remove(item.id) // the block is saved first, so the picture's file is kept
        lineAfter(block, focus = false)
    }

    /** Lets a picture in the text float, so it can be moved anywhere and drawn on. */
    fun letFloat(b: EditorBlock, width: Float) {
        val file = b.text
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeFile(images.fileFor(file).path, bounds)
        val aspect = if (bounds.outWidth > 0) bounds.outHeight / bounds.outWidth.toFloat() else 0.75f
        val w = (width - 44f).coerceAtLeast(80f)
        val item = NoteItem(newId(), ItemKind.IMAGE, x = 20f, y = blockTops[b.id] ?: 0f, w = w, h = w * aspect, file = file)
        items.add(item)
        flushItems() // saved before the block goes, so the file stays
        remove(b)
        items.selected = item.id
    }

    /** Removes a picture from the text (and its file, once nothing else shows it). */
    fun removeImage(b: EditorBlock) {
        val file = b.text
        removeLink(b)
        // The file goes when the note closes, if nothing uses it then, so Undo can bring it back.
        removedFiles += file
    }

    private val removedFiles = mutableSetOf<String>()

    fun setPaperStyle(p: PaperStyle) {
        paper = p
        writes.trySend { repo.setPaper(pageId, p) }
    }

    fun moveTo(parentId: String?) = viewModelScope.launch { repo.move(pageId, parentId) }

    fun requestFocus(id: String, cursor: Int) {
        focusTarget = FocusTarget(id, cursor)
    }

    fun consumeFocus() { focusTarget = null }

    fun setTitle(title: String) {
        pendingTitle = title
        titleJob?.cancel()
        titleJob = viewModelScope.launch {
            delay(250)
            pendingTitle = null
            writes.send { repo.setTitle(pageId, title) }
        }
    }

    fun focusFirstBlock() {
        val first = blocks.firstOrNull { it.isTextual } ?: appendParagraph(focus = false)
        requestFocus(first.id, 0)
    }

    fun appendParagraph(focus: Boolean = true): EditorBlock {
        val b = EditorBlock(newId(), BlockType.PARAGRAPH, "", false, 0, null, 0.0)
        b.sortOrder = (blocks.lastOrNull()?.sortOrder ?: 0.0) + 1.0
        blocks.add(b)
        persist(b)
        if (focus) requestFocus(b.id, 0)
        return b
    }

    /** Tapping the empty area under the last block. */
    fun tapBelow() {
        val last = blocks.lastOrNull()
        if (last != null && last.isTextual && last.type == BlockType.PARAGRAPH && last.text.isEmpty()) {
            requestFocus(last.id, 0)
        } else appendParagraph()
    }

    private var lastSplit: Pair<String, Long>? = null

    fun onValueChange(b: EditorBlock, v: TextFieldValue) {
        val index = blocks.indexOf(b)
        if (index < 0) return
        var value = v

        // Code blocks keep newlines; two blank lines at the end exits the block.
        if (b.type == BlockType.CODE) {
            if (value.text.endsWith("\n\n\n")) {
                b.value = TextFieldValue(value.text.removeSuffix("\n\n\n"))
                persist(b)
                val nb = insertAfter(index, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, b.indent, null, 0.0))
                requestFocus(nb.id, 0)
                return
            }
            b.value = value; persist(b); return
        }

        // Pasting a web address into an empty line makes it a link card (a video for YouTube).
        if (b.type == BlockType.PARAGRAPH && b.text.isEmpty() && value.text.trim().let { it.startsWith("http", true) || it.startsWith("www.", true) } && '\n' !in value.text.trim()) {
            normalizeUrl(value.text)?.let { url -> makeLink(b, url); return }
        }

        // A paste of several lines keeps its lines, headings and lists as blocks.
        val old = b.text
        val new = value.text
        var pre = 0
        while (pre < old.length && pre < new.length && old[pre] == new[pre]) pre++
        var suf = 0
        while (suf < old.length - pre && suf < new.length - pre && old[old.length - 1 - suf] == new[new.length - 1 - suf]) suf++
        val inserted = new.substring(pre, new.length - suf)
        if (inserted.length > 1 && '\n' in inserted.trim()) {
            paste(b, index, new.substring(0, pre), inserted, new.substring(new.length - suf))
            return
        }

        val nl = value.text.indexOf('\n')
        if (nl >= 0) {
            val before = value.text.substring(0, nl)
            val after = value.text.substring(nl + 1).replace("\n", " ")
            // Some keyboards (Samsung's among them) report the same Enter twice before the field
            // catches up. A repeat would add a second, empty item, so it's ignored.
            val now = System.currentTimeMillis()
            val last = lastSplit
            if (last != null && last.first == b.id && now - last.second < 600 && before == b.text && after.isEmpty()) {
                b.value = TextFieldValue(before, TextRange(before.length))
                return
            }
            lastSplit = b.id to now
            if (before.isEmpty() && after.isEmpty() && b.type in CONTINUING + setOf(BlockType.QUOTE, BlockType.CALLOUT)) {
                // Enter on an empty list item ends the list.
                if (b.indent > 0) b.indent-- else b.type = BlockType.PARAGRAPH
                b.value = TextFieldValue("")
                persist(b)
                return
            }
            // Enter after a line that's just a web address turns it into a link card.
            if (b.type == BlockType.PARAGRAPH && after.isEmpty() && before.startsWith("http", ignoreCase = true)) {
                normalizeUrl(before)?.let { url -> makeLink(b, url); return }
            }
            b.value = TextFieldValue(before, TextRange(before.length))
            persist(b)
            val nextType = if (b.type in CONTINUING) b.type else BlockType.PARAGRAPH
            // Splitting a pasted line keeps both halves pasted (plain ink).
            val splitId = if (isPasted(b.id) && after.isNotEmpty()) pastedId() else newId()
            val nb = insertAfter(index, EditorBlock(splitId, nextType, after, false, b.indent, null, 0.0))
            requestFocus(nb.id, 0)
            slashFor = null
            return
        }

        if (b.type == BlockType.PARAGRAPH) {
            val hit = SHORTCUTS.firstOrNull { value.text.startsWith(it.first) }
            if (hit != null && value.selection.start == hit.first.length) {
                b.type = hit.second
                val rest = value.text.removePrefix(hit.first)
                value = TextFieldValue(rest, TextRange(0))
            } else if (value.text == "---") {
                b.type = BlockType.DIVIDER
                b.value = TextFieldValue("")
                persist(b)
                val nb = insertAfter(index, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, b.indent, null, 0.0))
                requestFocus(nb.id, 0)
                return
            }
        }

        slashFor = if (value.text.startsWith("/") && !value.text.contains(' ')) b.id else null
        b.value = value
        persist(b)
    }

    /** Reads the formatted (HTML) copy on the clipboard, set by the screen. */
    var clipboardHtml: (() -> String?)? = null

    private fun paste(b: EditorBlock, index: Int, prefix: String, inserted: String, suffix: String) {
        commit() // what was typed before the paste is its own step
        val html = runCatching { clipboardHtml?.invoke() }.getOrNull()
        val parsed = PasteParser.parse(inserted, html).filter { it.type == BlockType.DIVIDER || it.text.isNotBlank() }
        slashFor = null
        if (parsed.isEmpty()) {
            b.value = TextFieldValue(prefix + suffix, TextRange(prefix.length)); persist(b); return
        }
        var rest = parsed
        val first = parsed.first()
        var last = b
        if (first.type != BlockType.DIVIDER && prefix.isBlank() && b.type == BlockType.PARAGRAPH && !isPasted(b.id)) {
            // Pasting on an empty line: the line becomes the first pasted one (as a pasted block, in plain ink).
            val nb = EditorBlock(pastedId(), first.type, prefix + first.text, first.checked, first.indent, null, b.sortOrder)
            blocks[index] = nb
            writes.trySend { repo.deleteBlock(b.id) }
            persist(nb)
            last = nb
            rest = parsed.drop(1)
        } else if (first.type != BlockType.DIVIDER) {
            // The first line joins the line being typed on.
            if (prefix.isBlank() && b.type == BlockType.PARAGRAPH) {
                b.type = first.type; b.indent = first.indent; b.checked = first.checked
            }
            val text = prefix + first.text
            b.value = TextFieldValue(text, TextRange(text.length))
            persist(b)
            rest = parsed.drop(1)
        } else {
            b.value = TextFieldValue(prefix, TextRange(prefix.length))
            persist(b)
        }
        var at = index
        rest.forEach { p ->
            last = insertAfter(at, EditorBlock(pastedId(), p.type, p.text, p.checked, p.indent, null, 0.0))
            at++
        }
        if (!last.isTextual) last = insertAfter(at, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, 0, null, 0.0))
        val end = last.text.length
        if (suffix.isNotEmpty()) { last.value = TextFieldValue(last.text + suffix); persist(last) }
        requestFocus(last.id, end)
        commit() // a paste is its own undo step
    }

    /** Puts text read from handwriting into the note, at the line nearest where the writing was. */
    fun insertRecognized(text: String, inkTop: Float) {
        val parsed = PasteParser.fromPlain(text).filter { it.text.isNotBlank() }
        if (parsed.isEmpty()) return
        commit()
        var at = blocks.indexOfLast { (blockTops[it.id] ?: Float.MAX_VALUE) <= inkTop }
        // An empty line where the writing starts takes the first line of text.
        val here = blocks.getOrNull(at)
        var rest = parsed
        if (here != null && here.type == BlockType.PARAGRAPH && here.text.isEmpty()) {
            val p = parsed.first()
            here.type = p.type; here.indent = p.indent; here.checked = p.checked
            here.value = TextFieldValue(p.text, TextRange(p.text.length)); persist(here)
            rest = parsed.drop(1)
        }
        rest.forEach { p -> insertAfter(at, EditorBlock(newId(), p.type, p.text, p.checked, p.indent, null, 0.0)); at++ }
        commit()
    }

    val slashQuery: String
        get() = blocks.firstOrNull { it.id == slashFor }?.text?.removePrefix("/") ?: ""

    fun applySlash(b: EditorBlock, type: BlockType) {
        slashFor = null
        b.value = TextFieldValue("")
        when (type) {
            BlockType.IMAGE -> {
                // The screen opens the photo picker; the picture lands on this line.
                pickPictureFor = b.id
                persist(b)
            }
            BlockType.LINK -> {
                // Ask for the address; the block becomes the card once there is one.
                linkPromptFor = b.id
                persist(b)
            }
            BlockType.DIVIDER -> {
                b.type = BlockType.DIVIDER
                persist(b)
                val nb = insertAfter(blocks.indexOf(b), EditorBlock(newId(), BlockType.PARAGRAPH, "", false, b.indent, null, 0.0))
                requestFocus(nb.id, 0)
            }
            else -> {
                b.type = type
                persist(b)
                requestFocus(b.id, 0)
            }
        }
    }

    fun dismissSlash() { slashFor = null }

    /** The "/" palette's "Page inside": the typed "/…" line becomes the link to a new page. */
    fun slashSubPage(b: EditorBlock, onCreated: (String) -> Unit) {
        slashFor = null
        b.value = TextFieldValue("")
        persist(b)
        createSubPage(b, onCreated)
    }

    /** The toolbar's insert palette: [type] goes on a new line after [b], or replaces [b] when it's an empty line. */
    fun insertFrom(b: EditorBlock, type: BlockType, onCreated: (String) -> Unit) {
        val i = blocks.indexOf(b)
        if (i < 0) return
        // A picture goes after this line by itself (an empty line becomes the picture).
        if (type == BlockType.IMAGE) { pickPictureFor = b.id; return }
        val target = if (b.type == BlockType.PARAGRAPH && b.text.isEmpty()) b
        else insertAfter(i, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, b.indent, null, 0.0))
        if (type == BlockType.PAGE) createSubPage(target, onCreated) else applySlash(target, type)
    }

    /** The block where a picture from the photo picker should go, while the picker opens. */
    var pickPictureFor by mutableStateOf<String?>(null)

    /** The block waiting for a web address from the "Link or video" dialog. */
    var linkPromptFor by mutableStateOf<String?>(null); private set

    fun cancelLinkPrompt() { linkPromptFor = null }

    /** Turns the waiting block into a link card for [text], if it's a web address. Returns false if not. */
    fun submitLink(text: String): Boolean {
        val url = normalizeUrl(text) ?: return false
        val b = blocks.firstOrNull { it.id == linkPromptFor }
        linkPromptFor = null
        if (b != null) makeLink(b, url)
        return true
    }

    /** Makes [b] a link card for [url] and puts the cursor on a fresh line below it. */
    private fun makeLink(b: EditorBlock, url: String) {
        slashFor = null
        b.type = BlockType.LINK
        b.indent = 0
        b.value = TextFieldValue(url)
        persist(b)
        val index = blocks.indexOf(b)
        val next = blocks.getOrNull(index + 1)
        val nb = if (next != null && next.type == BlockType.PARAGRAPH && next.text.isEmpty()) next
        else insertAfter(index, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, 0, null, 0.0))
        requestFocus(nb.id, 0)
    }

    /** Turns a link card back into a line of text holding the address. */
    fun linkToText(b: EditorBlock) {
        b.type = BlockType.PARAGRAPH
        persist(b)
        requestFocus(b.id, b.text.length)
    }

    /** Removes a link card. */
    fun removeLink(b: EditorBlock) {
        val i = blocks.indexOf(b)
        remove(b)
        if (blocks.isEmpty()) appendParagraph()
        else blocks.getOrNull(i.coerceAtMost(blocks.lastIndex))?.takeIf { it.isTextual }?.let { requestFocus(it.id, 0) }
    }

    /** Backspace pressed with the cursor at the start of the block. */
    fun onBackspaceAtStart(b: EditorBlock) {
        val index = blocks.indexOf(b)
        if (index < 0) return
        when {
            b.type != BlockType.PARAGRAPH -> { b.type = BlockType.PARAGRAPH; persist(b) }
            b.indent > 0 -> { b.indent--; persist(b) }
            index == 0 -> Unit
            else -> {
                val prev = blocks[index - 1]
                when {
                    prev.type == BlockType.DIVIDER -> remove(prev)
                    prev.type == BlockType.PAGE || prev.type == BlockType.LINK || prev.type == BlockType.IMAGE -> if (b.text.isEmpty()) {
                        remove(b)
                    }
                    else -> {
                        val cursor = prev.text.length
                        prev.value = TextFieldValue(prev.text + b.text, TextRange(cursor))
                        persist(prev)
                        remove(b)
                        requestFocus(prev.id, cursor)
                    }
                }
            }
        }
    }

    fun toggleChecked(b: EditorBlock) { b.checked = !b.checked; persist(b) }

    fun setType(b: EditorBlock, type: BlockType) {
        if (!b.isTextual) return
        b.type = type
        if (type == BlockType.DIVIDER) {
            b.value = TextFieldValue("")
        }
        persist(b)
    }

    fun indent(b: EditorBlock, delta: Int) {
        b.indent = (b.indent + delta).coerceIn(0, 4); persist(b)
    }

    fun move(b: EditorBlock, delta: Int) {
        val i = blocks.indexOf(b)
        val j = i + delta
        if (i < 0 || j !in blocks.indices) return
        val other = blocks[j]
        val s = b.sortOrder; b.sortOrder = other.sortOrder; other.sortOrder = s
        blocks.removeAt(i)
        blocks.add(j, b)
        persist(b); persist(other)
        if (b.isTextual) requestFocus(b.id, b.value.selection.start)
    }

    fun delete(b: EditorBlock) {
        val i = blocks.indexOf(b)
        remove(b)
        if (blocks.isEmpty()) appendParagraph()
        else blocks.getOrNull((i - 1).coerceAtLeast(0))?.takeIf { it.isTextual }?.let { requestFocus(it.id, it.text.length) }
    }

    fun insertDivider(after: EditorBlock) {
        val i = blocks.indexOf(after)
        insertAfter(i, EditorBlock(newId(), BlockType.DIVIDER, "", false, 0, null, 0.0))
        val nb = insertAfter(i + 1, EditorBlock(newId(), BlockType.PARAGRAPH, "", false, after.indent, null, 0.0))
        requestFocus(nb.id, 0)
    }

    /** Creates a sub page linked right after [after] (or at the end) and returns its id. */
    fun createSubPage(after: EditorBlock?, onCreated: (String) -> Unit) {
        viewModelScope.launch {
            val childId = repo.createPage(parentId = pageId, linkInParent = false)
            val index = after?.let { blocks.indexOf(it) } ?: blocks.lastIndex
            val link = EditorBlock(newId(), BlockType.PAGE, "", false, after?.indent ?: 0, childId, 0.0)
            if (after != null && after.type == BlockType.PARAGRAPH && after.text.isEmpty()) {
                // Replace the empty line the user was on.
                val i = blocks.indexOf(after)
                link.sortOrder = after.sortOrder
                blocks[i] = link
                writes.trySend { repo.deleteBlock(after.id) }
                persist(link)
            } else {
                insertAfter(index, link)
            }
            onCreated(childId)
        }
    }

    fun setIcon(icon: String?) = viewModelScope.launch { repo.setIcon(pageId, icon) }
    fun setCover(color: Int?) = viewModelScope.launch { repo.setCover(pageId, color) }
    fun toggleFavorite() = viewModelScope.launch { page.value?.let { repo.setFavorite(pageId, !it.isFavorite) } }
    fun trash(onDone: () -> Unit) = viewModelScope.launch { repo.trash(pageId); onDone() }

    fun breadcrumbs(): List<PageEntity> {
        val map = allPages.value
        val out = mutableListOf<PageEntity>()
        var cur = page.value?.parentId?.let { map[it] }
        var guard = 0
        while (cur != null && guard++ < 20) {
            out.add(0, cur)
            cur = cur.parentId?.let { map[it] }
        }
        return out
    }

    /** Number shown for a numbered list item, counting its run of siblings. */
    fun numberFor(index: Int): Int {
        val b = blocks[index]
        var n = 1
        var i = index - 1
        while (i >= 0) {
            val p = blocks[i]
            if (p.indent > b.indent) { i--; continue }
            if (p.indent == b.indent && p.type == BlockType.NUMBERED) { n++; i--; continue }
            break
        }
        return n
    }

    /** Moves all handwriting and floating items up or down by [dy] dp (used once when the title left the page). */
    fun liftContent(dy: Float) {
        if (kotlin.math.abs(dy) < 0.5f) return
        ink.reflow { dy }
        var moved = false
        items.items.toList().forEach { item ->
            items.update(item.id, save = false) { it.copy(y = (it.y + dy).coerceAtLeast(0f)) }; moved = true
        }
        if (moved) items.commit()
    }

    /** Writes everything still waiting (title, typing, handwriting, items) and returns once it's saved. */
    suspend fun saveNow() {
        pendingTitle?.let { t -> titleJob?.cancel(); pendingTitle = null; writes.trySend { repo.setTitle(pageId, t) } }
        inkJob?.cancel(); flushInk()
        itemsJob?.cancel(); flushItems()
        val done = kotlinx.coroutines.CompletableDeferred<Unit>()
        writes.trySend { done.complete(Unit) }
        kotlinx.coroutines.withTimeoutOrNull(3_000) { done.await() }
    }

    override fun onCleared() {
        // The writer runs outside viewModelScope, so queued saves finish after the screen closes.
        pendingTitle?.let { t -> writes.trySend { repo.setTitle(pageId, t) } }
        if (touchJob?.isActive == true) writes.trySend { repo.touch(pageId) }
        flushInk()
        flushItems()
        removedFiles.forEach { f -> writes.trySend { images.deleteIfUnused(f) } }
        writes.close()
        super.onCleared()
    }
}
