package app.onespace.ui.notes.browse

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.onespace.data.db.PageEntity

/** Where a dragged page would land: on the line above or below a row, or inside a page. */
data class DropSpot(
    val rowKey: String,
    val kind: Kind,
    val parentId: String?,
    val beforeId: String? = null,
    val afterId: String? = null,
    /** How far the drop line is indented, in tree levels. */
    val depth: Int = 0,
) {
    enum class Kind { Above, Below, Inside }
}

/**
 * Hold a page in the tree, then drag it: drop it on a notebook or folder to put it inside, or on
 * the line between two pages to put it beside them.
 */
@Stable
class TreeDragState(private val list: LazyListState, private val onDrop: (PageEntity, DropSpot) -> Unit) {
    var page by mutableStateOf<PageEntity?>(null); private set
    var key by mutableStateOf<String?>(null); private set
    var offset by mutableFloatStateOf(0f); private set
    var spot by mutableStateOf<DropSpot?>(null); private set
    /** The dragged page and everything inside it, where it can't be dropped. */
    var blocked by mutableStateOf<Set<String>>(emptySet()); private set

    var rows: List<TreeRow> = emptyList()
    var data: NotesData = NotesData()
    private var grabY = 0f

    fun start(row: TreeRow, grabAt: Float) {
        val p = row.page ?: return
        page = p; key = row.key; offset = 0f; spot = null; grabY = grabAt
        blocked = data.subtree(p.id)
    }

    fun dragBy(dy: Float) {
        if (page == null) return
        offset += dy
        val me = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key } ?: return
        spot = spotAt(me.offset + grabY + offset)
    }

    fun drop() {
        val p = page
        val s = spot
        cancel()
        if (p != null && s != null) onDrop(p, s)
    }

    fun cancel() { page = null; key = null; offset = 0f; spot = null; blocked = emptySet() }

    private fun spotAt(y: Float): DropSpot? {
        val item = list.layoutInfo.visibleItemsInfo.firstOrNull { y >= it.offset && y < it.offset + it.size } ?: return null
        val row = rows.firstOrNull { it.key == item.key } ?: return null
        val moving = page ?: return null
        val target = row.page
            ?: return row.emptyUnder?.takeIf { it !in blocked }?.let { DropSpot(row.key, DropSpot.Kind.Inside, it) }
        if (target.id in blocked) return null
        val parent = target.parentId?.takeIf { it in data.byId }
        // Only notebooks and folders can sit at the top level (as notebooks).
        if (parent == null && !data.holds(moving)) {
            return if (data.holds(target)) DropSpot(row.key, DropSpot.Kind.Inside, target.id) else null
        }
        val f = (y - item.offset) / item.size.coerceAtLeast(1)
        // Notes don't hold pages, so a note's middle splits between above and below it.
        val inside = data.holds(target)
        return when {
            f < (if (inside) 0.3f else 0.5f) -> DropSpot(row.key, DropSpot.Kind.Above, parent, beforeId = target.id, depth = row.depth)
            f > 0.7f && row.expanded && row.hasChildren ->
                // Just under an open folder reads as "first page inside it".
                DropSpot(row.key, DropSpot.Kind.Below, target.id, beforeId = data.children(target.id).firstOrNull()?.id, depth = row.depth + 1)
            f > 0.7f || !inside -> DropSpot(row.key, DropSpot.Kind.Below, parent, afterId = target.id, depth = row.depth)
            else -> DropSpot(row.key, DropSpot.Kind.Inside, target.id)
        }
    }
}
