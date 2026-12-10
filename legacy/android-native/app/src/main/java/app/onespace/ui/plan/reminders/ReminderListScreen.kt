package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.RemindersViewModel
import app.onespace.ui.plan.SmartList
import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.projects.label
import app.onespace.ui.plan.sectionsFor

import app.onespace.ui.components.readableWidth
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.ReminderEntity
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.theme.accentColor
import kotlinx.coroutines.launch

// ---------------------------------------------------------------- Labels

/** One reminder list: a smart list ([smart]) or a user list ([listId]). */
@Composable
fun ReminderListScreen(
    smart: SmartList?,
    listId: String?,
    onBack: () -> Unit,
    onOpenProject: (String) -> Unit,
    openId: String? = null,
    /** Put the cursor in the add bar straight away (from a widget or shortcut). */
    focusAdd: Boolean = false,
) {
    val vm = containerViewModel { RemindersViewModel(it) }
    val data by vm.data.collectAsStateWithLifecycle()
    var showCompleted by rememberSaveable { mutableStateOf(false) }
    var editing by remember { mutableStateOf<ReminderEntity?>(null) }
    // Opened from search: show that reminder's details once the data is in.
    var openedTarget by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(data.loaded) {
        if (openedTarget || openId == null || !data.loaded) return@LaunchedEffect
        openedTarget = true
        data.reminders.firstOrNull { it.id == openId }?.let { r ->
            if (r.completedAt != null) showCompleted = true
            editing = r
        }
    }
    var menu by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState())

    val list = listId?.let { data.listMap[it] }
    val color = accentColor(list?.colorIndex ?: smart?.accent ?: 4)
    val title = list?.title ?: smart?.label ?: ""
    val sections = remember(data, smart, listId, showCompleted) { sectionsFor(data, smart, listId, showCompleted) }
    val empty = sections.all { it.items.isEmpty() }

    fun deleteWithUndo(r: ReminderEntity) {
        vm.delete(r)
        scope.launch {
            val res = snackbar.showSnackbar("Deleted \"${r.title}\"", actionLabel = "Undo", duration = SnackbarDuration.Short)
            if (res == SnackbarResult.ActionPerformed) vm.restore(r)
        }
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            LargeTopAppBar(
                title = { Text(title, color = color, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
                actions = {
                    if (smart != SmartList.DONE) Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Rounded.MoreVert, "More") }
                        DropdownMenu(menu, { menu = false }) {
                            if (smart == null) DropdownMenuItem(
                                text = { Text(if (showCompleted) "Hide completed" else "Show completed") },
                                leadingIcon = { Icon(Icons.Rounded.CheckCircle, null) },
                                onClick = { menu = false; showCompleted = !showCompleted },
                            )
                            DropdownMenuItem(
                                text = { Text("Clear completed") }, leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null) },
                                onClick = { menu = false; vm.clearCompleted(listId) },
                            )
                        }
                    }
                },
                scrollBehavior = scroll,
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            if (smart != SmartList.DONE) {
                QuickAddBar(
                    accent = color,
                    autoFocus = focusAdd,
                    hint = if (smart == SmartList.TODAY) "Add for today" else "Add a reminder",
                    onAdd = { text, flag ->
                        vm.quickAdd(
                            text, listId = listId ?: data.lists.firstOrNull()?.id,
                            defaultToday = smart == SmartList.TODAY || smart == SmartList.SCHEDULED,
                            flagged = flag || smart == SmartList.FLAGGED,
                        )
                    },
                )
            }
        },
    ) { padding ->
        if (data.loaded && empty) {
            Box(Modifier.fillMaxSize().padding(padding)) {
                EmptyState(
                    smart?.icon ?: Icons.Rounded.CheckCircle,
                    if (smart == SmartList.DONE) "Nothing finished yet" else "All clear",
                    when (smart) {
                        SmartList.TODAY -> "Nothing due today. Add something below, or type \"tomorrow 9am\" to plan ahead."
                        SmartList.SCHEDULED -> "Reminders with a date show up here, grouped by day."
                        SmartList.FLAGGED -> "Swipe right on any reminder to flag it."
                        else -> "Add a reminder below. Try \"Call the plumber Friday at 3pm !!\"."
                    },
                )
            }
            return@Scaffold
        }
        LazyColumn(Modifier.fillMaxSize().padding(padding).readableWidth(), contentPadding = PaddingValues(bottom = 24.dp)) {
            sections.forEach { sec ->
                if (sec.title != null && sec.items.isNotEmpty()) item(key = "h-${sec.title}") {
                    Text(
                        sec.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                        color = if (sec.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 4.dp).animateItem(),
                    )
                }
                items(sec.items, key = { "${sec.title}-${it.id}" }) { r ->
                    SwipeableReminder(
                        r = r, vm = vm, data = data,
                        showList = smart != null, accent = accentColor(data.listMap[r.listId]?.colorIndex ?: list?.colorIndex ?: 4),
                        onOpen = { editing = r }, onDelete = { deleteWithUndo(r) }, onOpenProject = onOpenProject,
                        modifier = Modifier.animateItem(),
                    )
                }
            }
        }
    }

    editing?.let { r ->
        ReminderSheet(
            r, data.lists, data.projects.values.toList(),
            onDismiss = { editing = null },
            onSave = { vm.save(it); editing = null },
            onDelete = { editing = null; deleteWithUndo(r) },
        )
    }
}

// ---------------------------------------------------------------- Rows
