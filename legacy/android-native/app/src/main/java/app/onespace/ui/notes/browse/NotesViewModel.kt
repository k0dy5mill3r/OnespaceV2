package app.onespace.ui.notes.browse

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.data.db.PageEntity
import app.onespace.data.repo.PageRepository
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/** One visible row of the sidebar tree. [empty] rows are the "No pages inside" hint under an open page. */
data class TreeRow(
    val page: PageEntity?,
    val depth: Int,
    val hasChildren: Boolean,
    val expanded: Boolean,
    val key: String,
    val emptyUnder: String? = null,
)

data class NotesData(val pages: List<PageEntity> = emptyList(), val loaded: Boolean = false) {
    val byId: Map<String, PageEntity> by lazy { pages.associateBy { it.id } }
    val byParent: Map<String?, List<PageEntity>> by lazy {
        // A page whose parent is gone (e.g. trashed) shows at the top level rather than vanishing.
        pages.groupBy { p -> p.parentId?.takeIf { it in byId } }.mapValues { (_, v) -> v.sortedBy { it.sortOrder } }
    }

    fun children(id: String?) = byParent[id].orEmpty()

    /** Notebooks (top level) and folders hold pages; notes hold writing and nothing else. */
    fun holds(p: PageEntity) = p.isFolder || p.parentId == null || p.parentId !in byId

    /** Titles of the pages above [id], outermost first. */
    fun path(id: String): List<PageEntity> {
        val out = mutableListOf<PageEntity>()
        var cur = byId[id]?.parentId?.let { byId[it] }
        var guard = 0
        while (cur != null && guard++ < 30) { out.add(0, cur); cur = cur.parentId?.let { byId[it] } }
        return out
    }

    /** All ids in the subtree rooted at [id], including it. */
    fun subtree(id: String): Set<String> {
        val out = mutableSetOf<String>()
        val stack = ArrayDeque(listOf(id))
        while (stack.isNotEmpty()) {
            val n = stack.removeLast()
            if (out.add(n)) children(n).forEach { stack.addLast(it.id) }
        }
        return out
    }

    /** Flattens the tree under [roots] into rows, descending only into [expanded] pages. */
    fun rows(roots: List<PageEntity>, expanded: Set<String>, prefix: String): List<TreeRow> {
        val out = mutableListOf<TreeRow>()
        fun walk(list: List<PageEntity>, depth: Int, seen: Set<String>) {
            list.forEach { p ->
                if (p.id in seen) return@forEach
                val kids = children(p.id)
                val open = p.id in expanded
                out += TreeRow(p, depth, kids.isNotEmpty(), open, "$prefix${p.id}")
                if (open) {
                    if (kids.isEmpty()) out += TreeRow(null, depth + 1, false, false, "$prefix${p.id}-empty", emptyUnder = p.id)
                    else walk(kids, depth + 1, seen + p.id)
                }
            }
        }
        walk(roots, 0, emptySet())
        return out
    }
}

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class NotesViewModel(private val repo: PageRepository) : ViewModel() {
    val data: StateFlow<NotesData> = repo.activePages.map { NotesData(it, true) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), NotesData())
    val trashed: StateFlow<List<PageEntity>> = repo.trashedPages.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** Recently edited notes, newest first, for the "Jump back in" cards. */
    val recent: StateFlow<List<PageEntity>> = data.map { d -> d.pages.filter { !d.holds(it) }.sortedByDescending { it.updatedAt }.take(8) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** The first words of each recent note, for a preview on its card. */
    val snippets: StateFlow<Map<String, String>> = recent.map { list -> list.map { it.id to it.updatedAt } }
        .distinctUntilChanged()
        .mapLatest { list ->
            list.associate { (id, _) ->
                id to repo.blocksFor(id).asSequence()
                    .filter { it.type != app.onespace.data.db.BlockType.IMAGE && it.type != app.onespace.data.db.BlockType.PAGE && it.type != app.onespace.data.db.BlockType.DIVIDER && it.text.isNotBlank() }
                    .take(4).joinToString("  ") { it.text.replace(Regex("\\s+"), " ").trim() }.take(140)
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyMap())

    /** Which pages are open in the sidebar. Favorites use a "fav:" prefix so both trees open independently. */
    val expanded = MutableStateFlow(setOf<String>())
    fun toggle(key: String) { expanded.value = expanded.value.let { if (key in it) it - key else it + key } }
    private fun expand(key: String) { expanded.value = expanded.value + key }

    /** The page last opened from Notes, highlighted in the tree and shown in the "where you are" chips. */
    val lastOpened = MutableStateFlow<String?>(null)

    val query = MutableStateFlow("")
    val results: StateFlow<List<PageEntity>> = query.debounce(150).mapLatest { repo.search(it.trim()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** A new notebook (no [parentId]), or a new note or folder inside a notebook or folder. */
    fun create(parentId: String?, onCreated: (String) -> Unit, folder: Boolean = false) = viewModelScope.launch {
        if (parentId != null) expand(parentId)
        onCreated(repo.createPage(parentId = parentId, folder = folder))
    }

    fun toggleFavorite(p: PageEntity) = viewModelScope.launch { repo.setFavorite(p.id, !p.isFavorite) }
    fun duplicate(p: PageEntity) = viewModelScope.launch { repo.duplicate(p.id) }
    fun reorder(p: PageEntity, delta: Int) = viewModelScope.launch { repo.reorder(p.id, delta) }
    fun move(p: PageEntity, parentId: String?) = viewModelScope.launch {
        if (repo.move(p.id, parentId) && parentId != null) expand(parentId)
    }
    fun indent(p: PageEntity) = viewModelScope.launch { repo.indent(p.id)?.let(::expand) }
    fun outdent(p: PageEntity) = viewModelScope.launch { repo.outdent(p.id) }
    fun place(p: PageEntity, parentId: String?, beforeId: String?, afterId: String?) = viewModelScope.launch {
        if (repo.place(p.id, parentId, beforeId, afterId) && parentId != null) expand(parentId)
    }
    fun trash(p: PageEntity) = viewModelScope.launch { repo.trash(p.id) }
    fun restore(p: PageEntity) = viewModelScope.launch { repo.restore(p.id) }
    fun deleteForever(p: PageEntity) = viewModelScope.launch { repo.deleteForever(p.id) }
}
