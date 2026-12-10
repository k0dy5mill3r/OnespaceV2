package app.onespace.ui.notes.browse

import app.onespace.ui.transfer.NotesTransferSheet
import app.onespace.ui.transfer.OneNoteImportFlow
import app.onespace.ui.transfer.oneNoteStarter
import app.onespace.ui.transfer.rememberOneNoteImport

import kotlinx.coroutines.launch

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.DriveFileMove
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.CreateNewFolder
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.automirrored.rounded.NoteAdd
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.ImportExport
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.PageEntity
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.home.PinnedCard
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.PushPin
import app.onespace.util.relativeTime
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.automirrored.rounded.FormatIndentDecrease
import androidx.compose.material.icons.automirrored.rounded.FormatIndentIncrease
import androidx.compose.material3.ripple
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.zIndex
import kotlin.math.abs
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.automirrored.rounded.ArrowRight
import app.onespace.ui.theme.LocalDarkTheme
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.automirrored.rounded.MenuBook
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import app.onespace.ui.theme.Accents
import app.onespace.ui.theme.accentColor

/**
 * Notes home: pinned notes, recently edited pages, and the notebooks. Each top-level page is a
 * notebook card with its own color; the pages inside it fold out underneath, on guide lines.
 */
@Composable
fun NotesHomeScreen(onOpenNote: (String) -> Unit, selectedId: String? = null) {
    val vm = containerViewModel { NotesViewModel(it.pages) }
    val lastOpened by vm.lastOpened.collectAsStateWithLifecycle()
    // Remember what was opened here, so coming back shows where you were.
    val openNote: (String) -> Unit = { id -> vm.lastOpened.value = id; onOpenNote(id) }
    val data by vm.data.collectAsStateWithLifecycle()
    val expanded by vm.expanded.collectAsStateWithLifecycle()
    val trashed by vm.trashed.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()
    var searching by rememberSaveable { mutableStateOf(false) }
    var showTrash by remember { mutableStateOf(false) }
    var showTransfer by remember { mutableStateOf(false) }
    var overflow by remember { mutableStateOf(false) }
    val oneNote = rememberOneNoteImport()
    val startOneNote = oneNoteStarter(oneNote)
    var moving by remember { mutableStateOf<PageEntity?>(null) }
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState())
    val listState = rememberLazyListState()
    val drag = remember(listState) { TreeDragState(listState) { p, s -> vm.place(p, s.parentId, s.beforeId, s.afterId) } }

    val actions = PageActions(
        open = openNote,
        toggle = vm::toggle,
        newNote = { p -> vm.create(p.id, openNote) },
        newFolder = { p -> vm.create(p.id, openNote, folder = true) },
        favorite = vm::toggleFavorite,
        duplicate = vm::duplicate,
        move = { moving = it },
        reorder = vm::reorder,
        indent = vm::indent,
        outdent = vm::outdent,
        trash = vm::trash,
    )

    val here = (selectedId ?: lastOpened)?.takeIf { it in data.byId }
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            AnimatedContent(searching, label = "search") { isSearching ->
                if (isSearching) SearchBarTop(query, { vm.query.value = it }) { searching = false; vm.query.value = "" }
                else LargeTopAppBar(
                    title = { Text("Notes") },
                    actions = {
                        Box {
                            IconButton(onClick = { overflow = true }) { Icon(Icons.Rounded.MoreVert, "More") }
                            DropdownMenu(expanded = overflow, onDismissRequest = { overflow = false }) {
                                DropdownMenuItem(
                                    text = { Text("Import & export") },
                                    leadingIcon = { Icon(Icons.Rounded.ImportExport, null) },
                                    onClick = { overflow = false; showTransfer = true },
                                )
                                DropdownMenuItem(
                                    text = { Text(if (trashed.isEmpty()) "Trash" else "Trash (${trashed.size})") },
                                    leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null) },
                                    onClick = { overflow = false; showTrash = true },
                                )
                            }
                        }
                    },
                    scrollBehavior = scroll,
                )
            }
        },
        floatingActionButton = {
            // A new note in the Quick notes notebook (made the first time).
            val container = app.onespace.ui.components.appContainer()
            val quickScope = androidx.compose.runtime.rememberCoroutineScope()
            if (!searching) ExtendedFloatingActionButton(
                onClick = { quickScope.launch { openNote(app.onespace.capture.QuickCapture.newNote(container)) } },
                icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("Quick note") },
            )
        },
    ) { padding ->
        if (searching) {
            SearchResults(query, results, data, Modifier.padding(padding), openNote)
            return@Scaffold
        }
        if (!data.loaded) return@Scaffold
        val recent by vm.recent.collectAsStateWithLifecycle()
        val snippets by vm.snippets.collectAsStateWithLifecycle()
        val pinned = remember(data) { data.pages.filter { it.isFavorite }.sortedBy { it.title.lowercase() } }
        val treeRows = remember(data, expanded) { data.rows(data.children(null), expanded, "") }
        drag.rows = treeRows
        drag.data = data

        LazyColumn(Modifier.fillMaxSize().padding(padding), state = listState, contentPadding = PaddingValues(bottom = 120.dp)) {
            item(key = "search") { SearchPill { searching = true } }
            if (pinned.isNotEmpty()) {
                item(key = "h-pinned") { SidebarHeader("Pinned") }
                item(key = "pinned") {
                    // Same small strips as Recently edited (kody). Hold one to unpin it.
                    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(pinned, key = { it.id }) { p -> RecentCard(p, data, onUnpin = { vm.toggleFavorite(p) }) { openNote(p.id) } }
                    }
                }
            }
            if (recent.isNotEmpty()) {
                item(key = "h-recent") { SidebarHeader("Jump back in") }
                item(key = "recent") {
                    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(recent, key = { it.id }) { p -> PreviewCard(p, data, snippets[p.id].orEmpty()) { openNote(p.id) } }
                    }
                }
            }
            item(key = "h-pages") {
                SidebarHeader("Notebooks", count = data.children(null).size, onAdd = { vm.create(null, openNote) })
            }
            if (treeRows.isEmpty()) {
                item(key = "empty") {
                    EmptyState(
                        Icons.Rounded.Description, "No notebooks yet",
                        "A notebook holds folders and notes. Only notes hold typing and handwriting.",
                        actionLabel = "New notebook", onAction = { vm.create(null, openNote) },
                    )
                }
            }
            items(treeRows, key = { it.key }) { row ->
                TreeLine(
                    row, data, actions, drag, keyPrefix = "", selectedId = here,
                    modifier = if (drag.key == row.key) Modifier else Modifier.animateItem(),
                )
            }
            item(key = "trash") {
                Box(Modifier.padding(top = 16.dp)) {
                    SidebarLine(Icons.Rounded.DeleteOutline, if (trashed.isEmpty()) "Trash" else "Trash (${trashed.size})", depth = 0) { showTrash = true }
                }
            }
        }
    }

    if (showTransfer) NotesTransferSheet(onDismiss = { showTransfer = false }, onOpenPage = openNote, onImportOneNote = startOneNote)
    OneNoteImportFlow(oneNote, onOpenPage = openNote)
    if (showTrash) TrashSheet(trashed, { showTrash = false }, vm::restore, vm::deleteForever)
    moving?.let { p ->
        MovePageSheet(data, p, onDismiss = { moving = null }) { target -> vm.move(p, target); moving = null }
    }
}

/** Everything a tree row can do, bundled so rows stay cheap to pass around. */
class PageActions(
    val open: (String) -> Unit,
    val toggle: (String) -> Unit,
    val newNote: (PageEntity) -> Unit,
    val newFolder: (PageEntity) -> Unit,
    val favorite: (PageEntity) -> Unit,
    val duplicate: (PageEntity) -> Unit,
    val move: (PageEntity) -> Unit,
    val reorder: (PageEntity, Int) -> Unit,
    val indent: (PageEntity) -> Unit,
    val outdent: (PageEntity) -> Unit,
    val trash: (PageEntity) -> Unit,
)

@Composable
private fun SidebarHeader(title: String, count: Int = 0, onAdd: (() -> Unit)? = null) =
    app.onespace.ui.components.SectionHeader(
        title, count = count.takeIf { it > 0 }?.toString(),
        actionLabel = if (onAdd != null) "New notebook" else null, onAction = onAdd,
    )

@Composable
private fun SidebarLine(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, depth: Int, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick)
            .padding(start = (16 + depth * 18).dp, end = 12.dp).height(48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(14.dp))
        Text(label, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** The color a page is drawn in: the one picked for it, or a steady one of the palette's colors. */
fun pageTintIndex(p: PageEntity): Int = p.coverColor ?: Math.floorMod(p.id.hashCode(), Accents.size)

@Composable
fun pageTint(p: PageEntity): Color = accentColor(pageTintIndex(p))

/** The page's emoji, or a notebook glyph in its color when it has none. No backing square (kody's call). */
@Composable
fun PageTile(p: PageEntity, size: Int = 38, @Suppress("UNUSED_PARAMETER") corner: Int = 12) {
    val tint = pageTint(p)
    Box(Modifier.size(size.dp), contentAlignment = Alignment.Center) {
        if (p.icon != null) Text(p.icon, fontSize = (size * 0.68f).sp)
        else Icon(Icons.AutoMirrored.Rounded.MenuBook, null, Modifier.size((size * 0.55f).dp), tint = tint)
    }
}

/** A tap-to-search field at the top of Notes. */
@Composable
private fun SearchPill(onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 2.dp, bottom = 4.dp).height(50.dp)
            .clip(RoundedCornerShape(25.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .clickable(onClickLabel = "Search notes", onClick = onClick).padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.Search, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(12.dp))
        Text("Search notes", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * A recent note as a small page: a strip in its notebook's color, its name, the first words
 * written in it, and where it lives and when it changed.
 */
@Composable
private fun PreviewCard(p: PageEntity, data: NotesData, snippet: String, onClick: () -> Unit) {
    val notebook = remember(data, p.id) { data.path(p.id).firstOrNull() }
    val tint = pageTint(notebook ?: p)
    val cardColor = if (LocalDarkTheme.current) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surfaceContainerLowest
    Column(
        Modifier.width(196.dp).height(132.dp)
            .shadow(1.5.dp, RoundedCornerShape(18.dp))
            .clip(RoundedCornerShape(18.dp)).background(cardColor)
            .clickable(onClick = onClick),
    ) {
        Box(Modifier.fillMaxWidth().height(5.dp).background(tint))
        Column(Modifier.weight(1f).padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                p.icon?.let { Text(it, fontSize = 16.sp); Spacer(Modifier.width(6.dp)) }
                Text(
                    p.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                snippet.ifBlank { "Handwriting and pictures" }, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = if (snippet.isBlank()) 0.6f else 1f),
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(tint))
                Spacer(Modifier.width(6.dp))
                Text(
                    listOfNotNull(notebook?.title?.ifBlank { "Untitled" }, relativeTime(p.updatedAt)).joinToString(" · "),
                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecentCard(p: PageEntity, data: NotesData, onUnpin: (() -> Unit)? = null, onClick: () -> Unit) {
    val tint = pageTint(p)
    var menu by remember { mutableStateOf(false) }
    // Compact: an icon tile beside the name, with where it lives (or when it changed) underneath.
    // With [onUnpin] it's a pinned page: it shows a pin, and holding it offers Unpin.
    Box {
    Row(
        Modifier.width(168.dp).height(60.dp).clip(RoundedCornerShape(16.dp))
            .background(Brush.horizontalGradient(listOf(tint.copy(alpha = 0.18f), tint.copy(alpha = 0.06f))))
            .combinedClickable(onClick = onClick, onLongClick = onUnpin?.let { { menu = true } })
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PageTile(p, size = 32, corner = 10)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(p.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                data.path(p.id).lastOrNull()?.let { "in " + it.title.ifBlank { "Untitled" } } ?: relativeTime(p.updatedAt),
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (onUnpin != null) Icon(Icons.Rounded.PushPin, "Pinned", Modifier.padding(start = 4.dp).size(16.dp), tint = tint)
    }
    if (onUnpin != null) DropdownMenu(menu, { menu = false }) {
        DropdownMenuItem(text = { Text("Unpin") }, leadingIcon = { Icon(Icons.Outlined.PushPin, null) }, onClick = { menu = false; onUnpin() })
    }
    }
}

/** Space between the screen edge and the notebook cards. */
private const val CardInset = 12

/** Where the guide line runs down the left of a notebook's pages, from the card's edge. */
private const val GuideX = 14

/** How far in a row's chevron starts, from the screen edge. */
private fun rowStart(depth: Int) = if (depth == 0) CardInset + 14 else CardInset + GuideX + 8 + 24 + (depth - 1) * 28

@Composable
private fun TreeLine(
    row: TreeRow,
    data: NotesData,
    actions: PageActions,
    drag: TreeDragState,
    keyPrefix: String,
    selectedId: String?,
    modifier: Modifier = Modifier,
) {
    val p = row.page
    val spot = drag.spot?.takeIf { it.rowKey == row.key }
    val primary = MaterialTheme.colorScheme.primary
    val guide = MaterialTheme.colorScheme.outlineVariant
    val density = LocalDensity.current
    // Pages under a notebook hang from one guide line down its left side.
    val guideLine = Modifier.drawBehind {
        val x = (CardInset + GuideX).dp.toPx()
        drawLine(guide, Offset(x, 0f), Offset(x, size.height), 1.5.dp.toPx())
    }
    if (p == null) {
        Text(
            "Nothing inside yet", style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
            modifier = modifier.fillMaxWidth().then(guideLine)
                .padding(start = (CardInset + GuideX + 8).dp, end = CardInset.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(if (spot != null) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                .padding(start = (rowStart(row.depth) - CardInset - GuideX - 8 + 28).dp, top = 10.dp, bottom = 10.dp),
        )
        return
    }
    var menu by remember { mutableStateOf(false) }
    val rotation by animateFloatAsState(if (row.expanded) 0f else -90f, label = "chevron")
    val lifted = drag.key == row.key
    val inBlockedSubtree = !lifted && p.id in drag.blocked
    val current by rememberUpdatedState(row)
    val currentActions by rememberUpdatedState(actions)
    // A notebook or folder folds open and shut on a tap; a note opens.
    val holds = data.holds(p)
    val tap = {
        val r = current
        r.page?.let { pg -> if (data.holds(pg)) currentActions.toggle(keyPrefix + pg.id) else currentActions.open(pg.id) }
        Unit
    }
    var adding by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val interaction = remember { MutableInteractionSource() }
    val lineWidth = with(density) { 2.5.dp.toPx() }
    // Pages take their notebook's color, so a notebook reads as one piece.
    val notebook = remember(data, p.id) { data.path(p.id).firstOrNull() ?: p }
    val tint = pageTint(notebook)
    val selected = p.id == selectedId
    val isNotebook = row.depth == 0
    val cardColor = if (LocalDarkTheme.current) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surfaceContainerLowest
    val shape = RoundedCornerShape(if (isNotebook) 20.dp else 14.dp)
    Box(
        modifier
            .zIndex(if (lifted) 1f else 0f)
            .graphicsLayer { if (lifted) translationY = drag.offset; alpha = if (inBlockedSubtree) 0.4f else 1f }
            .then(if (isNotebook || lifted) Modifier else guideLine)
            .padding(top = if (isNotebook) 14.dp else 2.dp, bottom = if (isNotebook) 4.dp else 0.dp)
            .drawWithContent {
                drawContent()
                val y = when (spot?.kind) {
                    DropSpot.Kind.Above -> lineWidth / 2
                    DropSpot.Kind.Below -> size.height - lineWidth / 2
                    else -> null
                }
                if (y != null && spot != null) {
                    val x = with(density) { (rowStart(spot.depth) + 28).dp.toPx() }
                    drawLine(primary, Offset(x, y), Offset(size.width - (CardInset + 8).dp.toPx(), y), lineWidth)
                    drawCircle(primary, lineWidth * 1.6f, Offset(x, y))
                }
            },
    ) {
        Row(
            Modifier.fillMaxWidth()
                .padding(start = if (isNotebook) CardInset.dp else (CardInset + GuideX + 8).dp, end = CardInset.dp)
                .shadow(if (lifted) 10.dp else if (isNotebook) 1.5.dp else 0.dp, shape)
                .clip(shape)
                .background(
                    when {
                        spot?.kind == DropSpot.Kind.Inside -> MaterialTheme.colorScheme.primaryContainer
                        // A notebook card stays solid (a see-through card shows its own shadow through it).
                        selected && isNotebook && !lifted -> tint.copy(alpha = 0.08f).compositeOver(cardColor)
                        lifted || isNotebook -> cardColor
                        selected -> tint.copy(alpha = 0.14f)
                        else -> Color.Transparent
                    }
                )
                .then(
                    if (isNotebook) Modifier.drawBehind { drawRect(tint, size = androidx.compose.ui.geometry.Size(5.dp.toPx(), size.height)) }
                    else Modifier
                )
                .indication(interaction, ripple())
                .semantics {
                    role = Role.Button
                    onClick(label = if (holds) (if (current.expanded) "Fold" else "Unfold") else "Open") { tap(); true }
                    onLongClick(label = "Page options") { menu = true; true }
                }
                .pointerInput(row.key) {
                    // Tap opens the page. Hold and let go shows its options. Hold and drag moves it.
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        val press = PressInteraction.Press(down.position)
                        interaction.tryEmit(press)
                        var timedOut = true
                        val up = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                            waitForUpOrCancellation().also { timedOut = false }
                        }
                        if (!timedOut) {
                            if (up != null) {
                                up.consume()
                                interaction.tryEmit(PressInteraction.Release(press))
                                tap()
                            } else interaction.tryEmit(PressInteraction.Cancel(press))
                            return@awaitEachGesture
                        }
                        interaction.tryEmit(PressInteraction.Cancel(press))
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        drag.start(current, down.position.y)
                        var moved = false
                        var travel = 0f
                        try {
                            while (true) {
                                val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                                if (!change.pressed) { change.consume(); break }
                                val dy = change.positionChange().y
                                change.consume()
                                travel += dy
                                if (!moved && abs(travel) > viewConfiguration.touchSlop) moved = true
                                drag.dragBy(dy)
                            }
                        } finally {
                            if (moved && drag.spot != null) drag.drop() else drag.cancel()
                        }
                        if (!moved) menu = true
                    }
                }
                .padding(start = (rowStart(row.depth) - if (isNotebook) CardInset else CardInset + GuideX + 8).dp, end = 4.dp)
                .height(if (isNotebook) 68.dp else 46.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // The fold chevron, on notebooks and folders.
            Box(Modifier.size(28.dp), contentAlignment = Alignment.Center) {
                if (holds || row.hasChildren) {
                    Box(
                        Modifier.size(28.dp).clip(CircleShape)
                            .clickable(onClickLabel = if (row.expanded) "Fold" else "Unfold") { actions.toggle(keyPrefix + p.id) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            Icons.Rounded.KeyboardArrowDown, if (row.expanded) "Hide pages inside" else "Show pages inside",
                            Modifier.size(22.dp).rotate(rotation),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = if (row.hasChildren) 1f else 0.45f),
                        )
                    }
                }
            }
            Spacer(Modifier.width(if (isNotebook) 8.dp else 4.dp))
            if (isNotebook) PageTile(p, size = 36, corner = 10)
            else PageGlyph(p, 20)
            Spacer(Modifier.width(if (isNotebook) 12.dp else 8.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    p.title.ifBlank { "Untitled" },
                    style = if (isNotebook) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
                    fontWeight = when {
                        isNotebook -> FontWeight.Bold
                        holds -> FontWeight.SemiBold
                        else -> FontWeight.Normal
                    },
                    color = if (selected) tint else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (isNotebook) {
                    // What's inside, so a folded notebook still says how much it holds.
                    val summary = remember(data, p.id) {
                        val inside = data.subtree(p.id) - p.id
                        val notes = inside.count { id -> data.byId[id]?.let { !data.holds(it) } == true }
                        val folders = inside.size - notes
                        listOfNotNull(
                            "$notes ${if (notes == 1) "note" else "notes"}",
                            folders.takeIf { it > 0 }?.let { "$it ${if (it == 1) "folder" else "folders"}" },
                        ).joinToString(" · ")
                    }
                    Text(summary, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
            }
            if (p.isFavorite) {
                Icon(Icons.Outlined.PushPin, "Pinned", Modifier.padding(horizontal = 6.dp).size(18.dp), tint = tint)
            }
            if (holds) Box {
                IconButton(onClick = { adding = true }, modifier = Modifier.size(40.dp)) {
                    Icon(Icons.Rounded.Add, "Add a note or folder", Modifier.size(if (isNotebook) 24.dp else 20.dp), tint = tint)
                }
                DropdownMenu(expanded = adding, onDismissRequest = { adding = false }) {
                    NewInsideItems(p, actions) { adding = false }
                }
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            PageMenuItems(p, data, actions, showOpen = holds) { menu = false }
        }
    }
}

@Composable
private fun PageMenuItems(p: PageEntity, data: NotesData, actions: PageActions, showOpen: Boolean = false, close: () -> Unit) {
    val siblings = data.children(p.parentId?.takeIf { it in data.byId })
    val index = siblings.indexOfFirst { it.id == p.id }
    val holds = data.holds(p)
    // A tap on a notebook or folder only folds it, so its own page opens from here.
    if (showOpen) DropdownMenuItem(
        text = { Text(if (p.parentId == null) "Open notebook" else "Open folder") }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.OpenInNew, null) },
        onClick = { close(); actions.open(p.id) },
    )
    DropdownMenuItem(
        text = { Text(if (p.isFavorite) "Unpin" else "Pin to top") },
        leadingIcon = { Icon(if (p.isFavorite) Icons.Outlined.PushPin else Icons.Rounded.PushPin, null) },
        onClick = { close(); actions.favorite(p) },
    )
    if (holds) NewInsideItems(p, actions, close)
    else DropdownMenuItem(
        text = { Text("Duplicate") }, leadingIcon = { Icon(Icons.Rounded.ContentCopy, null) },
        onClick = { close(); actions.duplicate(p) },
    )
    DropdownMenuItem(
        text = { Text("Move to…") }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.DriveFileMove, null) },
        onClick = { close(); actions.move(p) },
    )
    // Indent puts it in the folder just above; outdent never leaves a note at the top level.
    if (index > 0 && data.holds(siblings[index - 1])) DropdownMenuItem(
        text = { Text("Indent") }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.FormatIndentIncrease, null) },
        onClick = { close(); actions.indent(p) },
    )
    val parent = p.parentId?.let { data.byId[it] }
    if (parent != null && (holds || parent.parentId in data.byId)) DropdownMenuItem(
        text = { Text("Outdent") }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.FormatIndentDecrease, null) },
        onClick = { close(); actions.outdent(p) },
    )
    if (index > 0) DropdownMenuItem(
        text = { Text("Move up") }, leadingIcon = { Icon(Icons.Rounded.ArrowUpward, null) },
        onClick = { close(); actions.reorder(p, -1) },
    )
    if (index in 0 until siblings.lastIndex) DropdownMenuItem(
        text = { Text("Move down") }, leadingIcon = { Icon(Icons.Rounded.ArrowDownward, null) },
        onClick = { close(); actions.reorder(p, 1) },
    )
    HorizontalDivider()
    DropdownMenuItem(
        text = { Text("Move to trash", color = MaterialTheme.colorScheme.error) },
        leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
        onClick = { close(); actions.trash(p) },
    )
}

/** "New note" and "New folder", for a notebook's or folder's menus. */
@Composable
private fun NewInsideItems(p: PageEntity, actions: PageActions, close: () -> Unit) {
    DropdownMenuItem(
        text = { Text("New note") }, leadingIcon = { Icon(Icons.AutoMirrored.Rounded.NoteAdd, null) },
        onClick = { close(); actions.newNote(p) },
    )
    DropdownMenuItem(
        text = { Text("New folder") }, leadingIcon = { Icon(Icons.Rounded.CreateNewFolder, null) },
        onClick = { close(); actions.newFolder(p) },
    )
}

/** A page's emoji, or a glyph for its kind: a book for a notebook, a folder, or a sheet for a note. */
@Composable
fun PageGlyph(p: PageEntity, size: Int = 22) {
    Box(Modifier.size((size + 6).dp), contentAlignment = Alignment.Center) {
        if (p.icon != null) Text(p.icon, fontSize = size.sp)
        else Icon(
            when {
                p.isFolder -> Icons.Rounded.Folder
                p.parentId == null -> Icons.AutoMirrored.Rounded.MenuBook
                else -> Icons.Rounded.Description
            },
            null, Modifier.size(size.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun SearchBarTop(query: String, onQuery: (String) -> Unit, onClose: () -> Unit) {
    val fr = remember { FocusRequester() }
    LaunchedEffect(Unit) { fr.requestFocus() }
    TopAppBar(
        navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Close search") } },
        title = {
            TextField(
                value = query, onValueChange = onQuery, placeholder = { Text("Search all pages") }, singleLine = true,
                modifier = Modifier.fillMaxWidth().focusRequester(fr),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                ),
                trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { onQuery("") }) { Icon(Icons.Rounded.Close, "Clear") } },
            )
        },
    )
}

@Composable
private fun SearchResults(query: String, results: List<PageEntity>, data: NotesData, modifier: Modifier, onOpen: (String) -> Unit) {
    LazyColumn(modifier.fillMaxSize()) {
        if (query.isNotBlank() && results.isEmpty()) {
            item { EmptyState(Icons.Rounded.Search, "Nothing found", "No pages match \"$query\".") }
        }
        items(results, key = { it.id }) { p ->
            ListItem(
                headlineContent = { Text(p.title.ifBlank { "Untitled" }) },
                supportingContent = {
                    Text(data.path(p.id).joinToString(" / ") { it.title.ifBlank { "Untitled" } }.ifBlank { "Edited ${relativeTime(p.updatedAt)}" })
                },
                leadingContent = { PageGlyph(p) },
                modifier = Modifier.clickable { onOpen(p.id) },
            )
        }
    }
}

/**
 * Pick a new parent for [page]: the top level or any page outside its own subtree. It opens with
 * only the top-level pages showing; the arrow beside a page opens the pages inside it.
 */
@Composable
fun MovePageSheet(data: NotesData, page: PageEntity, onDismiss: () -> Unit, onPick: (String?) -> Unit) {
    val blocked = remember(data, page) { data.subtree(page.id) }
    var open by remember { mutableStateOf(emptySet<String>()) }
    val rows = remember(data, page, open) { moveRows(data, blocked, open) }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Text("Move \"${page.title.ifBlank { "Untitled" }}\" to", style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        LazyColumn(Modifier.heightIn(max = 560.dp).navigationBarsPadding()) {
            // A notebook or folder can become a notebook; a note always lives in one.
            if (data.holds(page)) item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Home, null) },
                    headlineContent = { Text("Notebooks (top level)") },
                    trailingContent = { if (page.parentId == null) Text("Current", color = MaterialTheme.colorScheme.primary) },
                    modifier = Modifier.clickable(enabled = page.parentId != null) { onPick(null) },
                )
            }
            items(rows, key = { it.page.id }) { r ->
                val p = r.page
                val isOpen = p.id in open
                ListItem(
                    leadingContent = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (r.hasChildren) {
                                IconButton(onClick = { open = if (isOpen) open - p.id else open + p.id }, modifier = Modifier.size(32.dp)) {
                                    Icon(
                                        Icons.Rounded.ChevronRight,
                                        if (isOpen) "Close ${p.title}" else "Open ${p.title}",
                                        Modifier.rotate(if (isOpen) 90f else 0f),
                                    )
                                }
                            } else Spacer(Modifier.size(32.dp))
                            PageGlyph(p)
                        }
                    },
                    headlineContent = { Text(p.title.ifBlank { "Untitled" }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    trailingContent = { if (p.id == page.parentId) Text("Current", color = MaterialTheme.colorScheme.primary) },
                    modifier = Modifier.padding(start = (r.depth * 20).dp).clickable(enabled = p.id != page.parentId) { onPick(p.id) },
                )
            }
        }
    }
}

/**
 * Pick a page to put something inside, or the [topLabel] choice (null). Opens with only the
 * notebooks showing; the arrow beside a page opens the pages inside it.
 */
@Composable
fun ChoosePlaceSheet(
    data: NotesData,
    title: String,
    topLabel: String,
    topIcon: String,
    current: String?,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
) {
    var open by remember { mutableStateOf(emptySet<String>()) }
    val rows = remember(data, open) { moveRows(data, emptySet(), open) }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
        LazyColumn(Modifier.heightIn(max = 560.dp).navigationBarsPadding()) {
            item {
                ListItem(
                    leadingContent = { Text(topIcon, fontSize = 22.sp) },
                    headlineContent = { Text(topLabel) },
                    supportingContent = { Text("Made for you if it isn't there yet") },
                    trailingContent = { if (current == null) Text("Chosen", color = MaterialTheme.colorScheme.primary) },
                    modifier = Modifier.clickable { onPick(null) },
                )
            }
            items(rows, key = { it.page.id }) { r ->
                val p = r.page
                val isOpen = p.id in open
                ListItem(
                    leadingContent = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (r.hasChildren) {
                                IconButton(onClick = { open = if (isOpen) open - p.id else open + p.id }, modifier = Modifier.size(32.dp)) {
                                    Icon(Icons.Rounded.ChevronRight, if (isOpen) "Close ${p.title}" else "Open ${p.title}", Modifier.rotate(if (isOpen) 90f else 0f))
                                }
                            } else Spacer(Modifier.size(32.dp))
                            PageGlyph(p)
                        }
                    },
                    headlineContent = { Text(p.title.ifBlank { "Untitled" }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    trailingContent = { if (p.id == current) Text("Chosen", color = MaterialTheme.colorScheme.primary) },
                    modifier = Modifier.padding(start = (r.depth * 20).dp).clickable { onPick(p.id) },
                )
            }
        }
    }
}

/** A row in the move list: a page, how deep it is, and whether it has pages inside to open. */
data class MoveRow(val page: PageEntity, val depth: Int, val hasChildren: Boolean)

/** The places to show in the move list: the notebooks, plus the folders inside each one in [open]. Notes aren't places. */
fun moveRows(data: NotesData, blocked: Set<String>, open: Set<String>): List<MoveRow> {
    val out = mutableListOf<MoveRow>()
    fun walk(parent: String?, depth: Int) {
        data.children(parent).forEach { p ->
            if (p.id in blocked || !data.holds(p)) return@forEach
            val kids = data.children(p.id).any { it.id !in blocked && data.holds(it) }
            out += MoveRow(p, depth, kids)
            if (kids && p.id in open) walk(p.id, depth + 1)
        }
    }
    walk(null, 0)
    return out
}

@Composable
private fun TrashSheet(
    trashed: List<PageEntity>,
    onDismiss: () -> Unit,
    onRestore: (PageEntity) -> Unit,
    onDelete: (PageEntity) -> Unit,
) {
    var confirm by remember { mutableStateOf<PageEntity?>(null) }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.padding(bottom = 32.dp)) {
            Text("Trash", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
            if (trashed.isEmpty()) {
                EmptyState(Icons.Rounded.DeleteOutline, "Trash is empty", "Pages you delete stay here until you remove them for good.")
            }
            val ids = trashed.map { it.id }.toSet()
            LazyColumn {
                items(trashed.filter { it.parentId == null || it.parentId !in ids }, key = { it.id }) { p ->
                    ListItem(
                        leadingContent = { PageGlyph(p) },
                        headlineContent = { Text(p.title.ifBlank { "Untitled" }) },
                        supportingContent = { p.trashedAt?.let { Text("Deleted ${relativeTime(it)}") } },
                        trailingContent = {
                            Row {
                                IconButton(onClick = { onRestore(p) }) { Icon(Icons.Rounded.Restore, "Restore") }
                                IconButton(onClick = { confirm = p }) {
                                    Icon(Icons.Rounded.DeleteForever, "Delete forever", tint = MaterialTheme.colorScheme.error)
                                }
                            }
                        },
                    )
                }
            }
        }
    }
    confirm?.let { p ->
        ConfirmDialog(
            "Delete forever?", "\"${p.title.ifBlank { "Untitled" }}\" and the pages inside it will be permanently deleted.",
            "Delete", onDismiss = { confirm = null }, onConfirm = { onDelete(p) },
        )
    }
}
