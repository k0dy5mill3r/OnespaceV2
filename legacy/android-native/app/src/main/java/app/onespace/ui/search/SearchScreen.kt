package app.onespace.ui.search

import androidx.compose.foundation.background
import app.onespace.ui.components.readableWidth
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Construction
import androidx.compose.material.icons.rounded.HourglassTop
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.calendar.visibleCalendarIds
import app.onespace.data.db.ReminderEntity
import app.onespace.data.repo.nextOccurrence
import app.onespace.ui.components.containerViewModel
import app.onespace.util.formatDate
import app.onespace.util.formatDateTime
import app.onespace.util.formatMoney
import app.onespace.util.toLocalDate
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import java.time.LocalDate

/** Where a result lives, which is also the tab it opens in. */
enum class HitKind(val label: String, val where: String, val icon: ImageVector) {
    NOTE("Notes", "Notes", Icons.AutoMirrored.Rounded.StickyNote2),
    REMINDER("Reminders", "Plan", Icons.Rounded.TaskAlt),
    PROJECT("Projects", "Plan", Icons.Rounded.Construction),
    EVENT("Events", "Calendar", Icons.Rounded.CalendarMonth),
    COUNTDOWN("Countdowns", "Calendar", Icons.Rounded.HourglassTop),
    UPKEEP("Upkeep", "Upkeep", Icons.Rounded.Build),
}

/** What tapping a result opens. */
sealed interface SearchTarget {
    data class Note(val id: String) : SearchTarget
    data class Reminder(val r: ReminderEntity) : SearchTarget
    data class Project(val id: String) : SearchTarget
    data class Day(val date: LocalDate) : SearchTarget
    data object Countdowns : SearchTarget
    data object Upkeep : SearchTarget
    data class Asset(val id: String) : SearchTarget
}

data class SearchHit(
    val kind: HitKind,
    val key: String,
    val title: String,
    val subtitle: String,
    val emoji: String?,
    val target: SearchTarget,
    /** Lower sorts first: title matches beat matches in the body. */
    val rank: Int,
)

/** True when every word of [query] appears somewhere in [fields]. */
fun matchesAll(query: String, vararg fields: String?): Boolean {
    val hay = fields.filterNotNull().joinToString(" \u0000 ").lowercase()
    return query.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }.all { it in hay }
}

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class SearchViewModel(private val c: AppContainer) : ViewModel() {
    val query = MutableStateFlow("")

    val results: StateFlow<List<SearchHit>?> = query.debounce(150).mapLatest { q ->
        if (q.isBlank()) null else search(q.trim())
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    private suspend fun search(q: String): List<SearchHit> {
        val hits = mutableListOf<SearchHit>()
        fun rank(title: String) = if (matchesAll(q, title)) 0 else 1

        // Notes: titles and everything typed in them.
        val words = q.split(Regex("\\s+")).filter { it.isNotBlank() }
        val notes = c.pages.search(words.maxByOrNull { it.length } ?: q)
        // The database finds the longest word; the other words must also appear in the title or text.
        val noteText = if (words.size > 1) notes.associate { it.id to c.pages.blocksFor(it.id).joinToString(" ") { b -> b.text } } else emptyMap()
        notes.filter { p -> words.size == 1 || matchesAll(q, p.title, noteText[p.id]) }.forEach { p ->
            hits += SearchHit(HitKind.NOTE, "n-${p.id}", p.title.ifBlank { "Untitled" }, "Edited ${formatDate(p.updatedAt)}", p.icon, SearchTarget.Note(p.id), rank(p.title))
        }

        // Reminders and subtasks.
        val reminders = c.reminders.all.first()
        val byId = reminders.associateBy { it.id }
        val lists = c.reminders.lists.first().associateBy { it.id }
        reminders.filter { matchesAll(q, it.title, it.notes) }.forEach { r ->
            val parent = r.parentId?.let { byId[it] }
            val home = parent ?: r
            val where = when {
                parent != null -> "Subtask of ${parent.title}"
                home.listId != null -> lists[home.listId]?.let { (it.emoji?.plus(" ") ?: "") + it.title } ?: "Reminders"
                else -> "Project task"
            }
            val state = if (r.completedAt != null) "Done" else r.dueAt?.let { "Due ${formatDate(it)}" }
            hits += SearchHit(
                HitKind.REMINDER, "r-${r.id}", r.title, listOfNotNull(where, state).joinToString("  ·  "), null,
                if (home.listId == null && home.projectId != null) SearchTarget.Project(home.projectId) else SearchTarget.Reminder(home),
                rank(r.title),
            )
        }

        // Projects, including what they spent money on.
        val expenses = c.projects.allExpenses.first().groupBy { it.projectId }
        c.projects.all.first().forEach { p ->
            val ex = expenses[p.id].orEmpty()
            val exHit = ex.firstOrNull { matchesAll(q, it.title, it.vendor, it.notes) }
            if (matchesAll(q, p.title, p.area, p.description) || exHit != null) {
                val sub = when {
                    matchesAll(q, p.title, p.area, p.description) -> listOfNotNull(
                        p.status.name.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() },
                        p.area.takeIf { it.isNotBlank() },
                        p.completedAt?.let { "Finished ${formatDate(it)}" },
                    ).joinToString("  ·  ")
                    else -> "Cost: ${exHit!!.title.ifBlank { exHit.vendor }} ${formatMoney(exHit.amountCents)}"
                }
                hits += SearchHit(HitKind.PROJECT, "p-${p.id}", p.title, sub, p.emoji, SearchTarget.Project(p.id), rank(p.title))
            }
        }

        // Countdowns.
        c.countdowns.all.first().filter { matchesAll(q, it.title, it.notes) }.forEach { cd ->
            hits += SearchHit(
                HitKind.COUNTDOWN, "c-${cd.id}", cd.title, formatDateTime(cd.nextOccurrence()), cd.emoji,
                SearchTarget.Countdowns, rank(cd.title),
            )
        }

        // Calendar events from a year back to a year ahead.
        if (c.calendar.hasPermission()) {
            val hidden = c.settings.settings.first().hiddenCalendars
            val ids = visibleCalendarIds(c.calendar.calendars(), hidden)
            val now = System.currentTimeMillis()
            val year = 365L * 86_400_000L
            c.calendar.events(now - year, now + year, ids)
                .filter { matchesAll(q, it.title, it.location, it.description) }
                .distinctBy { it.eventId }
                .sortedBy { kotlin.math.abs(it.begin - now) }
                .take(30)
                .forEach { e ->
                    hits += SearchHit(
                        HitKind.EVENT, "e-${e.key}", e.title.ifBlank { "(No title)" },
                        listOfNotNull(formatDateTime(e.begin), e.location.takeIf { it.isNotBlank() }).joinToString("  ·  "), null,
                        SearchTarget.Day(e.begin.toLocalDate()), rank(e.title),
                    )
                }
        }

        // Upkeep: items, scheduled tasks and the work history.
        val assets = c.upkeep.assets.first()
        assets.filter { matchesAll(q, it.name, it.brand, it.model, it.serial, it.location, it.notes, it.plate, it.year?.toString(), if (it.isVehicle) "vehicle car" else null) }.forEach { a ->
            hits += SearchHit(
                HitKind.UPKEEP, "a-${a.id}", a.name, listOf(a.brand, a.model).filter { it.isNotBlank() }.joinToString(" ").ifBlank { "Item" },
                null, SearchTarget.Asset(a.id), rank(a.name),
            )
        }
        c.upkeep.tasks.first().filter { matchesAll(q, it.title, it.notes) }.forEach { t ->
            hits += SearchHit(HitKind.UPKEEP, "t-${t.id}", t.title, "Scheduled upkeep", null, t.assetId?.let { SearchTarget.Asset(it) } ?: SearchTarget.Upkeep, rank(t.title))
        }
        c.upkeep.logs.first().filter { matchesAll(q, it.title, it.provider, it.notes) }.forEach { l ->
            hits += SearchHit(
                HitKind.UPKEEP, "l-${l.id}", l.title,
                listOfNotNull("Logged ${formatDate(l.doneAt)}", l.costCents?.let { formatMoney(it) }, l.provider.takeIf { it.isNotBlank() }).joinToString("  ·  "),
                null, l.assetId?.let { SearchTarget.Asset(it) } ?: SearchTarget.Upkeep, rank(l.title),
            )
        }
        return hits.sortedBy { it.rank }
    }
}

@Composable
fun SearchScreen(onBack: () -> Unit, onOpen: (SearchTarget) -> Unit) {
    val vm = containerViewModel { SearchViewModel(it) }
    val query by vm.query.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()
    var filter by rememberSaveable { mutableStateOf<HitKind?>(null) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { focus.requestFocus() }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).statusBarsPadding().imePadding()) {
        Surface(
            shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") }
                Box(Modifier.weight(1f).padding(vertical = 14.dp)) {
                    if (query.isEmpty()) Text("Search everything", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
                    BasicTextField(
                        query, { vm.query.value = it }, singleLine = true,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                    )
                }
                if (query.isNotEmpty()) IconButton(onClick = { vm.query.value = "" }) { Icon(Icons.Rounded.Close, "Clear") }
            }
        }
        val all = results
        if (all == null) {
            Column(Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Rounded.Search, null, Modifier.size(40.dp), tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.size(12.dp))
                Text("Find anything in Onespace", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Notes and what's written in them, reminders and subtasks, projects and their costs, calendar events, countdowns, and upkeep for your home and cars.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
            return@Column
        }
        val kinds = HitKind.entries.filter { k -> all.any { it.kind == k } }
        if (kinds.size > 1) {
            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item { FilterChip(filter == null, { filter = null }, label = { Text("All  ${all.size}") }) }
                items(kinds) { k -> FilterChip(filter == k, { filter = if (filter == k) null else k }, label = { Text("${k.label}  ${all.count { it.kind == k }}") }) }
            }
        }
        val shown = all.filter { filter == null || it.kind == filter }
        if (shown.isEmpty()) {
            Text("Nothing matches \"$query\".", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(24.dp))
            return@Column
        }
        LazyColumn(Modifier.fillMaxSize().readableWidth(), contentPadding = PaddingValues(bottom = 32.dp)) {
            HitKind.entries.forEach { k ->
                val group = shown.filter { it.kind == k }
                if (group.isEmpty()) return@forEach
                item(key = "h-$k") {
                    Text(
                        k.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(start = 20.dp, top = 18.dp, bottom = 4.dp),
                    )
                }
                items(group.take(if (filter == null) 8 else 200), key = { it.key }) { h ->
                    HitRow(h) { keyboard?.hide(); onOpen(h.target) }
                }
                if (filter == null && group.size > 8) item(key = "more-$k") {
                    Text(
                        "Show all ${group.size}", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.clickable { filter = k }.padding(horizontal = 20.dp, vertical = 10.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun HitRow(h: SearchHit, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            if (h.emoji != null) Text(h.emoji, fontSize = 20.sp)
            else Icon(h.kind.icon, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(h.title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (h.subtitle.isNotBlank()) Text(h.subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Surface(shape = CircleShape, color = MaterialTheme.colorScheme.secondaryContainer) {
            Text(h.kind.where, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSecondaryContainer,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
        }
    }
}
