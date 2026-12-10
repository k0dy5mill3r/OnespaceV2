package app.onespace.ui.notes.browse

import app.onespace.ui.notes.editor.LocalPageTint
import app.onespace.ui.notes.editor.PageHeader

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.DriveFileMove
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.NoteAdd
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.CreateNewFolder
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.onespace.data.db.PageEntity
import app.onespace.data.repo.PageRepository
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.components.containerViewModel
import app.onespace.util.relativeTime
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/** A notebook or folder: its name, icon and color, and the notes and folders inside it. */
class FolderViewModel(private val pageId: String, private val repo: PageRepository) : ViewModel() {
    val data: StateFlow<NotesData> = repo.activePages.map { NotesData(it, true) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, NotesData())

    /** Typed names are written one after another, newest last, without waiting for a pause. */
    private val titles = MutableStateFlow<String?>(null)
    init { viewModelScope.launch { titles.filterNotNull().collect { repo.setTitle(pageId, it) } } }
    fun setTitle(title: String) { titles.value = title }
    fun setIcon(icon: String?) = viewModelScope.launch { repo.setIcon(pageId, icon) }
    fun setCover(color: Int?) = viewModelScope.launch { repo.setCover(pageId, color) }
    fun toggleFavorite(p: PageEntity) = viewModelScope.launch { repo.setFavorite(p.id, !p.isFavorite) }
    fun create(folder: Boolean, onCreated: (String) -> Unit) = viewModelScope.launch {
        onCreated(repo.createPage(parentId = pageId, folder = folder))
    }
    fun moveTo(parentId: String?) = viewModelScope.launch { repo.move(pageId, parentId) }
    fun trash(onDone: () -> Unit) = viewModelScope.launch { repo.trash(pageId); onDone() }
}

/**
 * A notebook or folder opens as a list, not a page to write on: only notes hold typing and
 * handwriting. From here you make new notes and folders inside it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FolderScreen(pageId: String, onBack: () -> Unit, onOpenPage: (String) -> Unit) {
    val vm = containerViewModel(key = "folder-$pageId") { FolderViewModel(pageId, it.pages) }
    val data by vm.data.collectAsStateWithLifecycle()
    val page = data.byId[pageId]
    var menu by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var showEmoji by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    var title by rememberSaveable(pageId, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
    var titleLoaded by rememberSaveable(pageId) { mutableStateOf(false) }
    LaunchedEffect(page) {
        val p = page ?: return@LaunchedEffect
        if (!titleLoaded) { title = TextFieldValue(p.title); titleLoaded = true }
    }
    val isNotebook = page != null && data.holds(page) && !page.isFolder
    val kind = if (isNotebook) "notebook" else "folder"
    val inside = remember(data, pageId) { data.children(pageId) }
    val folders = inside.count { data.holds(it) }
    val notes = inside.size - folders

    val tint = page?.let { pageTint(it) } ?: androidx.compose.ui.graphics.Color.Unspecified
    CompositionLocalProvider(LocalPageTint provides tint) {
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
                    title = {},
                    actions = {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Rounded.MoreVert, "More") }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(
                                text = { Text(if (page?.isFavorite == true) "Unpin" else "Pin to top") },
                                leadingIcon = { Icon(if (page?.isFavorite == true) Icons.Outlined.PushPin else Icons.Rounded.PushPin, null) },
                                onClick = { menu = false; page?.let(vm::toggleFavorite) },
                            )
                            DropdownMenuItem(
                                text = { Text("Move to…") },
                                leadingIcon = { Icon(Icons.AutoMirrored.Rounded.DriveFileMove, null) },
                                onClick = { menu = false; moving = true },
                            )
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text("Move to trash", color = MaterialTheme.colorScheme.error) },
                                leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                                onClick = { menu = false; vm.trash(onBack) },
                            )
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.surface),
                )
            },
        ) { padding ->
            LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(bottom = 48.dp)) {
                item(key = "header") {
                    Column(Modifier.widthIn(max = 840.dp)) {
                        PageHeader(
                            page = page,
                            crumbs = remember(data, pageId) { data.path(pageId) },
                            insideCount = inside.size,
                            title = title,
                            onTitle = { title = it; vm.setTitle(it.text) },
                            onIcon = { showEmoji = true },
                            onColor = { vm.setCover(it) },
                            onOpenCrumb = onOpenPage,
                            onTitleDone = { focus.clearFocus() },
                            placeholder = "Name this $kind",
                            insideLabel = insideSummary(notes, folders),
                        )
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            FilledTonalButton(onClick = { vm.create(false, onOpenPage) }, modifier = Modifier.weight(1f)) {
                                Icon(Icons.AutoMirrored.Rounded.NoteAdd, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("New note")
                            }
                            OutlinedButton(onClick = { vm.create(true, onOpenPage) }, modifier = Modifier.weight(1f)) {
                                Icon(Icons.Rounded.CreateNewFolder, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("New folder")
                            }
                        }
                    }
                }
                if (page != null && inside.isEmpty()) item(key = "empty") {
                    Text(
                        "Nothing in this $kind yet. Notebooks and folders hold notes; open a note to type or write by hand.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 24.dp, vertical = 16.dp),
                    )
                }
                items(inside, key = { it.id }) { p -> InsideRow(p, data) { onOpenPage(p.id) } }
            }
        }
    }

    if (showEmoji) EmojiPickerSheet(onDismiss = { showEmoji = false }, onPick = { vm.setIcon(it); showEmoji = false })
    if (moving) page?.let { p ->
        MovePageSheet(data, p, onDismiss = { moving = false }) { vm.moveTo(it); moving = false }
    }
}

private fun insideSummary(notes: Int, folders: Int): String? = listOfNotNull(
    folders.takeIf { it > 0 }?.let { "$it ${if (it == 1) "folder" else "folders"}" },
    notes.takeIf { it > 0 }?.let { "$it ${if (it == 1) "note" else "notes"}" },
).joinToString(", ").ifEmpty { null }

/** One note or folder in the list: its glyph, name, and what's in it or when it changed. */
@Composable
private fun InsideRow(p: PageEntity, data: NotesData, onOpen: () -> Unit) {
    val folder = data.holds(p)
    val sub = if (folder) {
        val kids = data.children(p.id)
        val f = kids.count { data.holds(it) }
        "Folder" + (insideSummary(kids.size - f, f)?.let { " · $it" } ?: " · empty")
    } else "Edited ${relativeTime(p.updatedAt)}"
    Row(
        Modifier.widthIn(max = 840.dp).fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp)
            .clip(RoundedCornerShape(14.dp)).clickable(onClickLabel = "Open", onClick = onOpen)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PageGlyph(p, 22)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                p.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (folder) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(sub, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        if (folder) Icon(
            Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(20.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
