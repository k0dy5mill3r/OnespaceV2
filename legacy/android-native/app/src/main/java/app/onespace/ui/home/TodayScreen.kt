package app.onespace.ui.home

import androidx.activity.compose.rememberLauncherForActivityResult
import app.onespace.ui.components.readableWidth
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.automirrored.rounded.NoteAdd
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Gesture
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.EventAvailable
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.ui.components.SectionHeader
import app.onespace.ui.components.containerViewModel
import app.onespace.data.prefs.TodaySection
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Construction
import androidx.compose.material.icons.rounded.EventNote
import androidx.compose.material3.Surface
import androidx.compose.material3.OutlinedButton
import app.onespace.data.db.ReminderEntity
import app.onespace.ui.plan.reminders.ReminderRow
import app.onespace.ui.plan.reminders.ReminderSheet
import app.onespace.ui.plan.RemindersViewModel
import app.onespace.ui.plan.SmartList
import app.onespace.ui.plan.sectionsFor
import androidx.compose.material.icons.rounded.AddTask
import androidx.compose.material.icons.rounded.CheckCircle
import app.onespace.ui.countdown.CountdownEditor
import app.onespace.ui.countdown.rememberNow
import app.onespace.ui.notes.browse.PageGlyph
import app.onespace.ui.calendar.CalendarPermissions
import app.onespace.ui.calendar.EventCard
import app.onespace.ui.theme.accentColor
import app.onespace.ui.upkeep.LogEditor
import app.onespace.ui.upkeep.TaskCard
import app.onespace.ui.upkeep.dueLabel
import app.onespace.util.formatDateLong
import app.onespace.util.relativeTime
import java.time.LocalTime

@Composable
fun TodayScreen(
    onOpenNote: (id: String, draw: Boolean) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenCalendar: () -> Unit,
    onOpenCountdowns: () -> Unit,
    onOpenUpkeep: () -> Unit,
    onOpenPlan: () -> Unit = {},
    onOpenProject: (String) -> Unit = {},
    onOpenNotes: () -> Unit = {},
    onOpenSearch: () -> Unit = {},
    onNewEvent: () -> Unit = {},
) {
    var newProject by remember { mutableStateOf(false) }
    var askOdometer by remember { mutableStateOf<app.onespace.ui.upkeep.TaskUi?>(null) }
    val projectsVm = containerViewModel { app.onespace.ui.plan.ProjectsViewModel(it) }
    val vm = containerViewModel { TodayViewModel(it) }
    val reminders = containerViewModel { RemindersViewModel(it) }
    val rdata by reminders.data.collectAsStateWithLifecycle()
    var editingReminder by remember { mutableStateOf<ReminderEntity?>(null) }
    val layout by vm.layout.collectAsStateWithLifecycle()
    val pinned by vm.pinned.collectAsStateWithLifecycle()
    var customizing by remember { mutableStateOf(false) }
    var newReminder by remember { mutableStateOf<ReminderEntity?>(null) }
    val state by vm.state.collectAsStateWithLifecycle()
    val schedule by vm.schedule.collectAsStateWithLifecycle()
    val askCalendar = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { vm.refreshPermission() }
    val weatherVm = containerViewModel { WeatherViewModel(it) }
    val weather by weatherVm.state.collectAsStateWithLifecycle()
    var weatherSheet by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) { vm.refreshPermission(); weatherVm.refresh(); onPauseOrDispose { } }
    var newCountdown by remember { mutableStateOf(false) }
    var newLog by remember { mutableStateOf(false) }
    val now = rememberNow()
    val scroll = TopAppBarDefaults.pinnedScrollBehavior()

    val hour = LocalTime.now().hour
    val greeting = when (hour) {
        in 5..11 -> "Good morning"
        in 12..16 -> "Good afternoon"
        in 17..21 -> "Good evening"
        else -> "Hello"
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            TopAppBar(
                title = {
                    // Search everything, right at the top.
                    Surface(
                        onClick = onOpenSearch, shape = RoundedCornerShape(24.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerHigh,
                        modifier = Modifier.fillMaxWidth().padding(end = 4.dp),
                    ) {
                        Row(Modifier.padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.Search, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.width(10.dp))
                            Text("Search everything", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                },
                actions = {
                    IconButton(onClick = { customizing = true }) { Icon(Icons.Rounded.Tune, "Customize Today") }
                    IconButton(onClick = onOpenSettings) { Icon(Icons.Rounded.Settings, "Settings") }
                },
                scrollBehavior = scroll,
            )
        },
    ) { padding ->
        val slots = layout?.filter { it.visible }?.map { it.section } ?: return@Scaffold
        val dueReminderCount = rdata.count(SmartList.TODAY)
        LazyColumn(Modifier.fillMaxSize().padding(padding).readableWidth(), contentPadding = PaddingValues(bottom = 48.dp)) {
            var greeted = false
            fun greetOnce() {
                if (greeted) return
                greeted = true
                item(key = "greeting") {
                    Column(Modifier.padding(horizontal = 20.dp)) {
                        Text(
                            formatDateLong(now).uppercase(), style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            if (state.name.isNotBlank()) "$greeting, ${state.name}" else greeting,
                            style = MaterialTheme.typography.displaySmall,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(summaryLine(state, schedule, dueReminderCount), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            slots.forEach { section ->
                // Weather can sit above the greeting; everything else comes after it.
                if (section != TodaySection.WEATHER) greetOnce()
                when (section) {
                    TodaySection.WEATHER -> {
                        val top = if (greeted) 20.dp else 0.dp
                        if (weather.mode != app.onespace.data.prefs.WeatherMode.OFF) item(key = "weather") {
                            TodayWeather(
                                weatherVm, weather, onOpenSettings = { weatherSheet = true },
                                modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp, top = top),
                            )
                        }
                    }
                    TodaySection.QUICK_ACTIONS -> {
                        item(key = "quick") {
                            // Every action fits on screen: a grid of four across, no sideways scrolling (kody).
                            // New notes, typed or handwritten, go into the Quick notes notebook.
                            val actions = listOf<Triple<ImageVector, String, () -> Unit>>(
                                Triple(Icons.AutoMirrored.Rounded.NoteAdd, "New note") { vm.newNote { onOpenNote(it, false) } },
                                Triple(Icons.Rounded.Gesture, "Handwrite") { vm.newNote { onOpenNote(it, true) } },
                                Triple(Icons.Rounded.AddTask, "Reminder") {
                                    newReminder = reminders.draft(rdata.lists.firstOrNull()?.id, date = java.time.LocalDate.now())
                                },
                                Triple(Icons.Rounded.Event, "Countdown") { newCountdown = true },
                                Triple(Icons.Rounded.Build, "Repair") { newLog = true },
                                Triple(Icons.Rounded.Construction, "Project") { newProject = true },
                                Triple(Icons.Rounded.EventNote, "Event") { onNewEvent() },
                            )
                            Column(
                                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 16.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                actions.chunked(4).forEach { row ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        row.forEach { (icon, label, onClick) -> QuickTile(icon, label, Modifier.weight(1f), onClick) }
                                        repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                                    }
                                }
                            }
                        }

                    }
                    TodaySection.PINNED_NOTES -> {
                        pinnedSection(pinned, onOpenNote = { onOpenNote(it, false) }, onUnpin = vm::unpin, onOpenNotes = onOpenNotes)
                    }
                    TodaySection.SCHEDULE -> {
                        // Schedule from the phone's calendars (Google Calendar via CalendarContract)
                        item { SectionHeader("Today's schedule", actionLabel = "Calendar", onAction = onOpenCalendar) }
                        if (!schedule.granted && schedule.loaded) {
                            item {
                                PromoCard(
                                    "Connect Google Calendar", "See today's events here, straight from the calendars on your phone.",
                                    Icons.Rounded.CalendarMonth,
                                ) { askCalendar.launch(CalendarPermissions) }
                            }
                        } else if (schedule.loaded && schedule.events.isEmpty()) {
                            item {
                                app.onespace.ui.components.NoticeCard(Icons.Rounded.EventAvailable, accentColor(4), "Nothing else on the calendar today", onClick = onOpenCalendar)
                            }
                        }
                        items(schedule.events.take(5), key = { "e-" + it.key }) { e ->
                            EventCard(e, onClick = onOpenCalendar, modifier = Modifier.animateItem())
                        }
                        if (schedule.events.size > 5) {
                            item {
                                Text(
                                    "+${schedule.events.size - 5} more today", style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 6.dp).clickable(onClick = onOpenCalendar),
                                )
                            }
                        }

                    }
                    TodaySection.REMINDERS -> {
                        // Reminders due today or overdue
                        val dueReminders = sectionsFor(rdata, SmartList.TODAY, null, false).flatMap { it.items }
                        item { SectionHeader("Reminders", actionLabel = "All", onAction = onOpenPlan) }
                        if (rdata.loaded && dueReminders.isEmpty()) {
                            item {
                                app.onespace.ui.components.NoticeCard(Icons.Rounded.CheckCircle, accentColor(3), "Nothing due today", onClick = onOpenPlan)
                            }
                        } else if (dueReminders.isNotEmpty()) {
                            item(key = "reminders") {
                                app.onespace.ui.components.OnespaceCard(Modifier.padding(horizontal = 16.dp)) {
                                    Column(Modifier.padding(vertical = 6.dp)) {
                                        dueReminders.take(6).forEach { r ->
                                            ReminderRow(
                                                r = r, finishing = reminders.finishing.containsKey(r.id),
                                                accent = accentColor(rdata.listMap[r.listId]?.colorIndex ?: rdata.projects[r.projectId]?.colorIndex ?: 4),
                                                listName = null, project = r.projectId?.let { rdata.projects[it] },
                                                onToggle = { reminders.toggle(r) }, onClick = { editingReminder = r }, onOpenProject = onOpenProject,
                                                background = Color.Transparent,
                                            )
                                        }
                                        if (dueReminders.size > 6) {
                                            Text(
                                                "+${dueReminders.size - 6} more", style = MaterialTheme.typography.labelLarge,
                                                color = MaterialTheme.colorScheme.primary,
                                                modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).clickable(onClick = onOpenPlan),
                                            )
                                        }
                                    }
                                }
                            }
                        }

                    }
                    TodaySection.COUNTDOWNS -> {
                        // Countdowns
                        item {
                            SectionHeader("Coming up", actionLabel = "All", onAction = onOpenCountdowns)
                        }
                        if (state.countdowns.isEmpty() && state.loaded) item {
                            PromoCard("Add something to look forward to", "Birthdays, trips and big days, counted down to the second.", Icons.Rounded.Event) { newCountdown = true }
                        }
                        if (state.countdowns.isNotEmpty()) {
                            // All the same size, two per row, so they show without scrolling sideways.
                            items(state.countdowns.take(8).chunked(2), key = { row -> "cd-" + row.first().entity.id }) { row ->
                                Row(
                                    Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 10.dp),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    row.forEach { c ->
                                        val days = calendarDaysUntil(c.next, now)
                                        Card(
                                            onClick = onOpenCountdowns, shape = RoundedCornerShape(22.dp), modifier = Modifier.weight(1f),
                                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                                        ) {
                                            Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                                app.onespace.ui.components.GlyphTile(accentColor(c.entity.colorIndex), 36.dp, null, emoji = c.entity.emoji)
                                                Spacer(Modifier.width(10.dp))
                                                Column {
                                                    Text(c.entity.title, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    Text(
                                                        when (days) { 0L -> "Today"; 1L -> "Tomorrow"; else -> "$days days" },
                                                        style = MaterialTheme.typography.bodySmall, maxLines = 1,
                                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    if (row.size == 1) Spacer(Modifier.weight(1f))
                                }
                            }
                            item { Spacer(Modifier.height(4.dp)) }
                        }

                    }
                    TodaySection.UPKEEP -> {
                        // Upkeep
                        item { SectionHeader("Upkeep", actionLabel = "All", onAction = onOpenUpkeep) }
                        if (state.dueTasks.isEmpty() && state.loaded) {
                            item {
                                app.onespace.ui.components.NoticeCard(
                                    Icons.Rounded.TaskAlt, accentColor(3), "All caught up",
                                    state.upcomingTask?.let { "Next: ${it.task.title}, ${dueLabel(it).lowercase()}" }
                                        ?: "Add recurring chores and Onespace will remind you.",
                                    onClick = onOpenUpkeep,
                                )
                            }
                        }
                        items(state.dueTasks.take(4), key = { "t-" + it.task.id }) { t ->
                            TaskCard(t, onClick = onOpenUpkeep, onDone = { if (t.asset?.isVehicle == true) askOdometer = t else vm.complete(t.task) }, modifier = Modifier.animateItem())
                        }

                    }
                    TodaySection.RECENT_NOTES -> {
                        // Recent pages
                        if (state.recentPages.isNotEmpty()) {
                            item { SectionHeader("Recent notes") }
                            item {
                                LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    items(state.recentPages, key = { it.id }) { p ->
                                        Card(
                                            onClick = { onOpenNote(p.id, false) }, modifier = Modifier.width(156.dp).height(120.dp),
                                            shape = RoundedCornerShape(22.dp),
                                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                                        ) {
                                            Column(Modifier.padding(14.dp)) {
                                                PageGlyph(p, 26)
                                                Spacer(Modifier.weight(1f))
                                                Text(p.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                                Text(relativeTime(p.updatedAt), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            greetOnce()
            item(key = "customize") {
                Box(Modifier.fillMaxWidth().padding(top = 24.dp), contentAlignment = Alignment.Center) {
                    OutlinedButton(onClick = { customizing = true }) {
                        Icon(Icons.Rounded.Tune, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Customize Today")
                    }
                }
            }
        }
    }

    if (newProject) app.onespace.ui.plan.NewProjectDialog(onDismiss = { newProject = false }) { title, emoji, color, notesParent, iconPhoto ->
        newProject = false
        projectsVm.create(title, emoji, color, notesParent, iconPhoto, onOpenProject)
    }
    if (customizing) layout?.let { l ->
        CustomizeTodaySheet(
            l, weatherOff = weather.mode == app.onespace.data.prefs.WeatherMode.OFF,
            onChange = vm::setLayout, onShowWeather = vm::showWeatherAgain, onDismiss = { customizing = false },
        )
    }
    editingReminder?.let { r ->
        ReminderSheet(
            r, rdata.lists, rdata.projects.values.toList(),
            onDismiss = { editingReminder = null },
            onSave = { reminders.save(it); editingReminder = null },
            onDelete = { reminders.delete(r); editingReminder = null },
        )
    }
    newReminder?.let { r ->
        ReminderSheet(
            r, rdata.lists, rdata.projects.values.toList(), isNew = true,
            onDismiss = { newReminder = null },
            onSave = { reminders.saveNew(it); newReminder = null },
            onDelete = { newReminder = null },
        )
    }
    if (weatherSheet) WeatherSheet(weatherVm, onDismiss = { weatherSheet = false })
    if (newCountdown) CountdownEditor(null, { newCountdown = false }, { vm.saveCountdown(it); newCountdown = false }, {})
    askOdometer?.let { t ->
        app.onespace.ui.upkeep.OdometerDialog(t, onDismiss = { askOdometer = null }) { reading -> askOdometer = null; vm.complete(t.task, reading) }
    }
    if (newLog) LogEditor(null, state.assets, onDismiss = { newLog = false }, onSave = { vm.saveLog(it); newLog = false }, onDelete = {})
}

private fun summaryLine(s: TodayState, schedule: TodaySchedule, reminders: Int): String {
    val parts = mutableListOf<String>()
    val timed = schedule.events.count { !it.allDay }
    if (timed > 0) parts += "$timed event${if (timed == 1) "" else "s"} left today"
    if (reminders > 0) parts += "$reminders reminder${if (reminders == 1) "" else "s"} due"
    val overdue = s.dueTasks.count { it.daysUntil < 0 }
    if (overdue > 0) parts += "$overdue upkeep task${if (overdue == 1) "" else "s"} overdue"
    else if (s.dueTasks.isNotEmpty()) parts += "${s.dueTasks.size} upkeep task${if (s.dueTasks.size == 1) "" else "s"} this week"
    s.countdowns.firstOrNull()?.let {
        val days = calendarDaysUntil(it.next, System.currentTimeMillis())
        parts += when {
            days <= 0 -> "${it.entity.title} is today"
            days == 1L -> "${it.entity.title} is tomorrow"
            else -> "${it.entity.title} in $days days"
        }
    }
    return if (parts.isEmpty()) "Everything's in its place." else parts.joinToString(" · ")
}

/** One quick action: its icon over a short name, sized to share the row with three others. */
@Composable
private fun QuickTile(icon: ImageVector, label: String, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.clip(RoundedCornerShape(16.dp))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 10.dp, horizontal = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(4.dp))
        Text(
            label, style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun PromoCard(title: String, body: String, icon: ImageVector, onClick: () -> Unit) {
    val c = accentColor(0)
    Box(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(24.dp))
            .background(Brush.linearGradient(listOf(c.copy(alpha = 0.16f), accentColor(4).copy(alpha = 0.12f))))
            .clickable(onClick = onClick).padding(20.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            app.onespace.ui.components.GlyphTile(c, 48.dp, icon)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                Text(body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Icon(Icons.AutoMirrored.Rounded.ArrowForward, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Days until [target] by the calendar, not by hours: tomorrow evening is 1 even late tonight. */
internal fun calendarDaysUntil(target: Long, now: Long): Long {
    val zone = java.time.ZoneId.systemDefault()
    val from = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val to = java.time.Instant.ofEpochMilli(target).atZone(zone).toLocalDate()
    return java.time.temporal.ChronoUnit.DAYS.between(from, to).coerceAtLeast(0)
}
