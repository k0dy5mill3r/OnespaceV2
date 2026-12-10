package app.onespace.ui.plan

import app.onespace.ui.plan.projects.ProjectIcon
import app.onespace.ui.plan.projects.ProjectIconOf
import app.onespace.ui.plan.projects.ProjectIconSheet
import app.onespace.ui.plan.projects.emoji
import app.onespace.ui.plan.projects.label
import app.onespace.ui.plan.reminders.ReminderSheet
import app.onespace.ui.plan.reminders.RemindersHome
import app.onespace.ui.plan.reminders.label

import android.util.LruCache
import app.onespace.ui.components.readableWidth
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Checklist
import androidx.compose.material.icons.rounded.Construction
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.ui.components.AccentPicker
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatMoney
import app.onespace.util.toLocalDate
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

// ---------------------------------------------------------------- Shared project bits

fun ProjectStatus.label() = when (this) {
    ProjectStatus.IDEA -> "Idea"
    ProjectStatus.PLANNING -> "Planning"
    ProjectStatus.IN_PROGRESS -> "In progress"
    ProjectStatus.ON_HOLD -> "On hold"
    ProjectStatus.DONE -> "Done"
}

@Composable
fun ProjectStatus.color(): Color = accentColor(
    when (this) {
        ProjectStatus.IDEA -> 7
        ProjectStatus.PLANNING -> 4
        ProjectStatus.IN_PROGRESS -> 2
        ProjectStatus.ON_HOLD -> 6
        ProjectStatus.DONE -> 3
    }
)

private val shortDate = DateTimeFormatter.ofPattern("MMM d")
private val shortDateYear = DateTimeFormatter.ofPattern("MMM d, yyyy")

fun LocalDate.shortLabel(today: LocalDate = LocalDate.now()): String =
    format(if (year == today.year) shortDate else shortDateYear)

/** "Due in 5 days", "2 days late", "Finished Mar 3"… or null when there's nothing to say. */
fun ProjectEntity.timelineLabel(today: LocalDate = LocalDate.now()): String? {
    if (status == ProjectStatus.DONE) return completedAt?.let { "Finished ${it.toLocalDate().shortLabel(today)}" } ?: "Finished"
    val target = targetDate?.toLocalDate()
    if (target != null) {
        val days = ChronoUnit.DAYS.between(today, target)
        return when {
            days == 0L -> "Due today"
            days == 1L -> "Due tomorrow"
            days in 2..30 -> "Due in $days days"
            days > 30 -> "Due ${target.shortLabel(today)}"
            days == -1L -> "1 day past target"
            else -> "${-days} days past target"
        }
    }
    val start = startDate?.toLocalDate() ?: return null
    return if (start.isAfter(today)) "Starts ${start.shortLabel(today)}" else "Started ${start.shortLabel(today)}"
}

fun ProjectEntity.isLate(today: LocalDate = LocalDate.now()) =
    status != ProjectStatus.DONE && targetDate?.toLocalDate()?.isBefore(today) == true

/** Decoded photos, shared by every project screen so scrolling back is instant. */
private object PhotoCache {
    private val cache = object : LruCache<String, ImageBitmap>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.asAndroidBitmap().byteCount
    }

    suspend fun load(file: File, targetPx: Int): ImageBitmap? {
        val key = "${file.path}@$targetPx"
        cache.get(key)?.let { return it }
        return withContext(Dispatchers.IO) {
            runCatching {
                val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                android.graphics.BitmapFactory.decodeFile(file.path, bounds)
                if (bounds.outWidth <= 0) return@runCatching null
                var sample = 1
                while (bounds.outWidth / (sample * 2) >= targetPx) sample *= 2
                android.graphics.BitmapFactory.decodeFile(file.path, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
                    ?.asImageBitmap()
            }.getOrNull()
        }?.also { cache.put(key, it) }
    }
}

@Composable
fun rememberPhoto(file: File?, targetPx: Int = 900): ImageBitmap? {
    val bmp by produceState<ImageBitmap?>(null, file?.path, targetPx) {
        value = file?.let { PhotoCache.load(it, targetPx) }
    }
    return bmp
}

/** A photo, or the project's color and emoji when there is none yet. */
@Composable
fun ProjectCover(project: ProjectEntity, photo: File?, modifier: Modifier, emojiSize: Int = 44) {
    val bmp = rememberPhoto(photo)
    val c = accentColor(project.colorIndex)
    Box(
        modifier.background(Brush.linearGradient(listOf(c.copy(alpha = 0.95f), c.copy(alpha = 0.55f)))),
        contentAlignment = Alignment.Center,
    ) {
        if (bmp != null) Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Text(project.emoji, fontSize = emojiSize.sp)
    }
}

@Composable
fun StatusPill(status: ProjectStatus, modifier: Modifier = Modifier) {
    val c = status.color()
    Surface(color = c, contentColor = Color.White, shape = CircleShape, modifier = modifier) {
        Text(status.label(), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
    }
}

// ---------------------------------------------------------------- Plan tab

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlanScreen(
    onOpenSmart: (SmartList) -> Unit,
    onOpenList: (String) -> Unit,
    onOpenProject: (String) -> Unit,
) {
    val reminders = containerViewModel { RemindersViewModel(it) }
    val projects = containerViewModel { ProjectsViewModel(it) }
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var newProject by remember { mutableStateOf(false) }
    var newReminder by remember { mutableStateOf<app.onespace.data.db.ReminderEntity?>(null) }
    val data by reminders.data.collectAsStateWithLifecycle()
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState())

    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            Column(Modifier.background(MaterialTheme.colorScheme.surface)) {
                LargeTopAppBar(title = { Text("Plan") }, scrollBehavior = scroll)
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp)) {
                    listOf("Reminders", "Projects").forEachIndexed { i, label ->
                        SegmentedButton(tab == i, { tab = i }, SegmentedButtonDefaults.itemShape(i, 2)) { Text(label) }
                    }
                }
            }
        },
        floatingActionButton = {
            AnimatedContent(tab, label = "fab") { t ->
                if (t == 0) ExtendedFloatingActionButton(
                    onClick = { newReminder = reminders.draft(data.lists.firstOrNull()?.id) },
                    icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("Reminder") },
                ) else ExtendedFloatingActionButton(
                    onClick = { newProject = true },
                    icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("Project") },
                )
            }
        },
    ) { padding ->
        val content = PaddingValues(top = padding.calculateTopPadding() + 8.dp, bottom = 120.dp)
        if (tab == 0) RemindersHome(reminders, onOpenSmart, onOpenList, content)
        else ProjectsHome(projects, onOpenProject, content, onNew = { newProject = true })
    }

    if (newProject) NewProjectDialog(onDismiss = { newProject = false }) { title, emoji, color, notesParent, iconPhoto ->
        newProject = false
        projects.create(title, emoji, color, notesParent, iconPhoto, onOpenProject)
    }
    newReminder?.let { r ->
        ReminderSheet(
            r, data.lists, data.projects.values.toList(), isNew = true,
            onDismiss = { newReminder = null },
            onSave = { reminders.saveNew(it); newReminder = null },
            onDelete = { newReminder = null },
        )
    }
}

private enum class ProjectFilter(val label: String) { ACTIVE("Active"), DONE("Done"), ALL("All") }

@Composable
private fun ProjectsHome(vm: ProjectsViewModel, onOpen: (String) -> Unit, contentPadding: PaddingValues, onNew: () -> Unit) {
    val all by vm.summaries.collectAsStateWithLifecycle()
    val summaries = all ?: return
    var filter by rememberSaveable { mutableStateOf(ProjectFilter.ACTIVE) }
    var query by rememberSaveable { mutableStateOf("") }
    val words = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
    val searching = words.isNotEmpty()
    val shown = summaries.filter {
        // A search looks through every project, finished ones included, so old work is easy to find.
        if (searching) return@filter words.all { w -> w in it.searchText }
        when (filter) {
            ProjectFilter.ACTIVE -> it.project.status != ProjectStatus.DONE
            ProjectFilter.DONE -> it.project.status == ProjectStatus.DONE
            ProjectFilter.ALL -> true
        }
    }.sortedWith(
        if (searching) compareByDescending<ProjectSummary> { words.all { w -> w in it.project.title.lowercase() } }
            .thenByDescending { it.project.completedAt ?: it.project.updatedAt }
        else compareBy<ProjectSummary> { statusRank(it.project.status) }
            .thenBy { it.project.targetDate ?: Long.MAX_VALUE }
            .thenByDescending { it.project.updatedAt }
    )

    LazyColumn(Modifier.fillMaxSize().readableWidth(), contentPadding = contentPadding) {
        if (summaries.isEmpty()) {
            item {
                EmptyState(
                    Icons.Rounded.Construction, "Track a home project",
                    "Keep the tasks, costs, dates, photos and notes for each project together, from the first idea to the after photo.",
                    actionLabel = "Start a project", onAction = onNew,
                )
            }
            return@LazyColumn
        }
        item(key = "search") {
            OutlinedTextField(
                query, { query = it },
                placeholder = { Text("Search projects, costs, stores, notes…") },
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Rounded.Close, "Clear") } },
                singleLine = true, shape = RoundedCornerShape(28.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                    focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                    unfocusedBorderColor = Color.Transparent,
                ),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp),
            )
        }
        if (searching) {
            item(key = "search-count") {
                Text(
                    if (shown.isEmpty()) "No projects match \"${query.trim()}\"" else "${shown.size} of ${summaries.size} projects, finished ones included",
                    style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
                )
            }
            items(shown, key = { it.project.id }) { s ->
                ProjectCard(s, vm, Modifier.padding(horizontal = 16.dp, vertical = 5.dp).animateItem()) { onOpen(s.project.id) }
            }
            return@LazyColumn
        }
        item(key = "overview") { ProjectsOverview(summaries) }
        item(key = "export") { ExportToNotesButton(vm) }
        item(key = "filters") {
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(ProjectFilter.entries) { f ->
                    val n = when (f) {
                        ProjectFilter.ACTIVE -> summaries.count { it.project.status != ProjectStatus.DONE }
                        ProjectFilter.DONE -> summaries.count { it.project.status == ProjectStatus.DONE }
                        ProjectFilter.ALL -> summaries.size
                    }
                    FilterChip(filter == f, { filter = f }, label = { Text("${f.label}  $n") })
                }
            }
        }
        if (shown.isEmpty()) item {
            Text(
                if (filter == ProjectFilter.DONE) "Finished projects land here with their after photos." else "Nothing active right now.",
                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(24.dp),
            )
        }
        items(shown, key = { it.project.id }) { s ->
            ProjectCard(s, vm, Modifier.padding(horizontal = 16.dp, vertical = 5.dp).animateItem()) { onOpen(s.project.id) }
        }
    }
}

/** Puts every project into Notes, in the Projects notebook's stage folders. Pressing it again updates them. */
@Composable
private fun ExportToNotesButton(vm: ProjectsViewModel) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var busy by remember { mutableStateOf(false) }
    androidx.compose.material3.OutlinedButton(
        onClick = {
            busy = true
            vm.exportToNotes { n ->
                busy = false
                val msg = when {
                    n < 0 -> "Couldn't export the projects"
                    n == 1 -> "Exported 1 project to Notes, in the Projects notebook"
                    else -> "Exported $n projects to Notes, in the Projects notebook"
                }
                android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_LONG).show()
            }
        },
        enabled = !busy,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp),
    ) {
        Icon(Icons.AutoMirrored.Rounded.StickyNote2, null, Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(if (busy) "Exporting…" else "Export projects as notes")
    }
}

private fun statusRank(s: ProjectStatus) = when (s) {
    ProjectStatus.IN_PROGRESS -> 0
    ProjectStatus.PLANNING -> 1
    ProjectStatus.IDEA -> 2
    ProjectStatus.ON_HOLD -> 3
    ProjectStatus.DONE -> 4
}

@Composable
private fun ProjectsOverview(all: List<ProjectSummary>) {
    val active = all.filter { it.project.status != ProjectStatus.DONE }
    val year = LocalDate.now().year
    val spentActive = active.sumOf { it.spentCents }
    val budgetActive = active.sumOf { it.project.budgetCents ?: 0L }
    val doneThisYear = all.count { it.project.status == ProjectStatus.DONE && it.project.completedAt?.toLocalDate()?.year == year }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        OverviewTile("In progress", all.count { it.project.status == ProjectStatus.IN_PROGRESS }.toString(), Modifier.weight(1f))
        OverviewTile(
            if (budgetActive > 0) "of ${formatMoney(budgetActive)}" else "Spent on active",
            formatMoney(spentActive), Modifier.weight(1.4f),
            warn = budgetActive in 1 until spentActive,
        )
        OverviewTile("Done in $year", doneThisYear.toString(), Modifier.weight(1f))
    }
}

@Composable
fun OverviewTile(label: String, value: String, modifier: Modifier, warn: Boolean = false) {
    Card(modifier, shape = RoundedCornerShape(20.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(14.dp)) {
            Text(value, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ProjectCard(s: ProjectSummary, vm: ProjectsViewModel, modifier: Modifier, onClick: () -> Unit) {
    val p = s.project
    val accent = accentColor(p.colorIndex)
    Card(
        onClick = onClick, modifier = modifier.fillMaxWidth(), shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // The project's glyph on its color, the same tile Upkeep items use.
                ProjectIcon(p, 56.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        p.title.ifBlank { "Untitled project" }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
                        maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    val sub = listOfNotNull(p.area.takeIf { it.isNotBlank() }, p.timelineLabel())
                    if (sub.isNotEmpty()) Text(
                        sub.joinToString("  ·  "), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        color = if (p.isLate()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.width(8.dp))
                StatusPill(p.status)
            }
            val budget = p.budgetCents
            if (s.tasksTotal > 0 || (budget != null && budget > 0) || s.spentCents > 0) Spacer(Modifier.height(8.dp))
            if (s.tasksTotal > 0) {
                val progress by animateFloatAsState(s.progress ?: 0f, label = "tasks")
                MeterRow(null, "${s.tasksDone} of ${s.tasksTotal} tasks", progress, accent, trailing = "${s.percent}%", trailingColor = accent, barHeight = 5.dp)
            }
            if (budget != null && budget > 0) {
                val over = s.spentCents > budget
                MeterRow(
                    null, "${formatMoney(s.spentCents)} of ${formatMoney(budget)}", (s.spentCents / budget.toFloat()).coerceIn(0f, 1f),
                    if (over) MaterialTheme.colorScheme.error else accentColor(3), barHeight = 5.dp,
                    trailing = if (over) "Over by ${formatMoney(s.spentCents - budget)}" else null,
                )
            } else if (s.spentCents > 0) {
                Text("${formatMoney(s.spentCents)} spent", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

@Composable
private fun Counter(icon: androidx.compose.ui.graphics.vector.ImageVector, n: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(4.dp))
        Text(n.toString(), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun MeterRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector?,
    label: String,
    progress: Float,
    color: Color,
    trailing: String? = null,
    trailingColor: Color? = null,
    barHeight: androidx.compose.ui.unit.Dp = 6.dp,
) {
    Column(Modifier.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { Icon(icon, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.width(6.dp)) }
            Text(label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
            if (trailing != null) Text(
                trailing,
                style = if (trailingColor != null) MaterialTheme.typography.titleSmall else MaterialTheme.typography.labelMedium,
                fontWeight = if (trailingColor != null) FontWeight.Bold else null,
                color = trailingColor ?: MaterialTheme.colorScheme.error,
            )
        }
        Spacer(Modifier.height(6.dp))
        LinearProgressIndicator(
            progress = { progress }, color = color, trackColor = color.copy(alpha = 0.16f), strokeCap = StrokeCap.Round,
            gapSize = 0.dp, drawStopIndicator = {},
            modifier = Modifier.fillMaxWidth().height(barHeight),
        )
    }
}

@Composable
fun NewProjectDialog(initialTitle: String = "", onDismiss: () -> Unit, onCreate: (String, String, Int, String?, String?) -> Unit) {
    var title by remember { mutableStateOf(initialTitle) }
    // Where the project's page goes in Notes: null is the Projects notebook.
    var notesParent by rememberSaveable { mutableStateOf<String?>(null) }
    var choosingPlace by remember { mutableStateOf(false) }
    val allPages by app.onespace.ui.components.appContainer().pages.activePages.collectAsStateWithLifecycle(emptyList())
    val place = notesParent?.let { id -> allPages.firstOrNull { it.id == id } }
    var emoji by remember { mutableStateOf("🔨") }
    var color by remember { mutableIntStateOf(2) }
    var pickEmoji by remember { mutableStateOf(false) }
    val cancel = onDismiss
    AlertDialog(
        onDismissRequest = cancel,
        title = { Text("New project") },
        text = {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    // The icon: tap for many more emoji, or a photo.
                    ProjectIconOf(emoji, color, 56.dp, Modifier.clickable(onClickLabel = "Choose an icon") { pickEmoji = true })
                    Spacer(Modifier.width(12.dp))
                    OutlinedTextField(
                        title, { title = it }, label = { Text("What are you working on?") }, singleLine = true,
                        placeholder = { Text("Paint the guest room") },
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.weight(1f),
                    )
                }
                Text(
                    "Tap the icon for more emoji", style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp),
                )
                Spacer(Modifier.height(14.dp))
                AccentPicker(color, { color = it })
            }
        },
        confirmButton = { TextButton(onClick = { onCreate(title.trim(), emoji, color, notesParent, null) }, enabled = title.isNotBlank()) { Text("Create") } },
        dismissButton = { TextButton(onClick = cancel) { Text("Cancel") } },
    )
    if (pickEmoji) ProjectIconSheet(emoji, color, onEmoji = { emoji = it; pickEmoji = false }, onDismiss = { pickEmoji = false })
    if (choosingPlace) {
        val data = remember(allPages) { app.onespace.ui.notes.browse.NotesData(allPages, true) }
        app.onespace.ui.notes.browse.ChoosePlaceSheet(
            data, title = "Put the project's page in", topLabel = "Projects notebook", topIcon = "🛠️",
            current = notesParent, onDismiss = { choosingPlace = false },
        ) { notesParent = it; choosingPlace = false }
    }
}
