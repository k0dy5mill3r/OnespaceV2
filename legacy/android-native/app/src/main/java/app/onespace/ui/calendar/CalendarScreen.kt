package app.onespace.ui.calendar

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.CalendarViewMonth
import androidx.compose.material.icons.rounded.Today
import androidx.compose.material.icons.rounded.ViewAgenda
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.EventAvailable
import androidx.compose.material.icons.rounded.FilterList
import androidx.compose.material.icons.rounded.HourglassTop
import androidx.compose.material.icons.rounded.Notes
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import app.onespace.data.db.CountdownEntity
import app.onespace.ui.components.appContainer
import app.onespace.ui.countdown.CountdownEditor
import app.onespace.ui.countdown.CountdownsPane
import app.onespace.ui.countdown.CountdownSuggestionsSheet
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.calendar.CalendarEvent
import app.onespace.data.calendar.DeviceCalendar
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.DatePickerModal
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.TimePickerModal
import app.onespace.ui.components.containerViewModel
import app.onespace.util.formatDateLong
import app.onespace.util.formatTime
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

val CalendarPermissions = arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)

fun eventTimeLabel(e: CalendarEvent): String =
    if (e.allDay) "All day" else "${formatTime(e.begin)} – ${formatTime(e.end)}"

@Composable
fun CalendarScreen() {
    val vm = containerViewModel { CalendarViewModel(it) }
    val granted by vm.permission.collectAsStateWithLifecycle()
    val ui by vm.ui.collectAsStateWithLifecycle()
    val month by vm.month.collectAsStateWithLifecycle()
    val monthView by vm.monthView.collectAsStateWithLifecycle()
    val events by vm.events.collectAsStateWithLifecycle()
    val countdowns by vm.countdowns.collectAsStateWithLifecycle()
    val container = appContainer()
    val pageRequest by container.calendarPage.collectAsStateWithLifecycle()
    var page by rememberSaveable { mutableIntStateOf(0) }
    val jump by container.calendarJump.collectAsStateWithLifecycle()
    LaunchedEffect(jump) { jump?.let { vm.select(it); page = 0; container.calendarJump.value = null } }
    var editingCountdown by remember { mutableStateOf<CountdownEntity?>(null) }
    var newCountdown by remember { mutableStateOf(false) }
    var suggestions by remember { mutableStateOf(false) }

    val narrow = LocalConfiguration.current.screenWidthDp < 480
    var filter by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf<CalendarEvent?>(null) }
    LaunchedEffect(pageRequest) {
        val req = pageRequest ?: return@LaunchedEffect
        container.calendarPage.value = null
        if (req == 2) { page = 0; vm.select(LocalDate.now()); creating = true } else page = req
    }
    fun openEntry(e: CalendarEvent) {
        if (e.isCountdown) vm.countdownFor(e)?.let { editingCountdown = it } else open = e
    }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    LifecycleResumeEffect(Unit) { vm.refreshPermission(); onPauseOrDispose { } }

    Scaffold(
        topBar = {
          Column(Modifier.background(MaterialTheme.colorScheme.surface)) {
            TopAppBar(
                title = {
                    Text(
                        if (page == 1) "Countdowns"
                        else month.format(DateTimeFormatter.ofPattern(if (narrow && granted) "LLL yyyy" else "LLLL yyyy")),
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                },
                actions = {
                    if (page == 1) FilledTonalButton(onClick = { suggestions = true }, modifier = Modifier.padding(end = 8.dp)) {
                        Icon(Icons.Rounded.AutoAwesome, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Suggestions")
                    }
                    if (granted && page == 0) {
                        IconButton(onClick = vm::today) { Icon(Icons.Rounded.Today, "Today") }
                        IconButton(onClick = { vm.goToMonth(month.minusMonths(1)) }) { Icon(Icons.Rounded.ChevronLeft, "Previous month") }
                        IconButton(onClick = { vm.goToMonth(month.plusMonths(1)) }) { Icon(Icons.Rounded.ChevronRight, "Next month") }
                        IconButton(onClick = { vm.setMonthView(!monthView) }) {
                            if (monthView) Icon(Icons.Rounded.ViewAgenda, "Switch to schedule view")
                            else Icon(Icons.Rounded.CalendarViewMonth, "Switch to month view")
                        }
                        IconButton(onClick = { filter = true }) { Icon(Icons.Rounded.FilterList, "Choose calendars") }
                    }
                },
            )
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp)) {
                listOf("Calendar" to Icons.Rounded.CalendarMonth, "Countdowns" to Icons.Rounded.HourglassTop).forEachIndexed { i, (label, icon) ->
                    SegmentedButton(
                        page == i, { page = i }, SegmentedButtonDefaults.itemShape(i, 2),
                        icon = { SegmentedButtonDefaults.Icon(page == i) { Icon(icon, null, Modifier.size(SegmentedButtonDefaults.IconSize)) } },
                    ) { Text(label) }
                }
            }
          }
        },
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            if (page == 1) ExtendedFloatingActionButton(
                onClick = { newCountdown = true }, icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("New countdown") },
            )
            else if (granted && !monthView && ui.calendars.any { it.writable }) ExtendedFloatingActionButton(
                onClick = { creating = true }, icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("New event") },
            )
        },
    ) { padding ->
        if (page == 1) {
            CountdownsPane(
                countdowns, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 120.dp),
                modifier = Modifier.padding(padding), onEdit = { editingCountdown = it }, onCreate = { newCountdown = true },
            )
            return@Scaffold
        }
        if (!granted) {
            ConnectCalendar(Modifier.padding(padding)) { vm.refreshPermission() }
            return@Scaffold
        }
        if (ui.loaded && ui.calendars.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(padding)) {
                EmptyState(
                    Icons.Rounded.CalendarMonth, "No calendars on this phone",
                    "Add your Google account in your phone's Settings > Accounts and make sure Calendar sync is on. Events show up here automatically.",
                )
            }
            return@Scaffold
        }
        if (monthView) {
            FullMonthView(
                month = month, events = events, canCreate = ui.calendars.any { it.writable },
                onMonth = vm::goToMonth,
                onOpenEvent = { openEntry(it) },
                onNewEvent = { day -> vm.select(day); creating = true },
                modifier = Modifier.padding(padding),
            )
            return@Scaffold
        }
        val dayEvents = remember(events, vm.selected) { events.filter { it.occursOn(vm.selected) }.sortedWith(compareByDescending<CalendarEvent> { it.allDay }.thenBy { it.begin }) }
        LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(bottom = 120.dp)) {
            item { MonthGrid(month, vm.selected, events, onSelect = vm::select) }
            item {
                app.onespace.ui.components.SectionHeader(
                    formatDateLong(vm.selected.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()),
                    count = dayEvents.size.takeIf { it > 0 }?.toString(),
                )
            }
            if (dayEvents.isEmpty()) {
                item {
                    Text(
                        "Nothing scheduled.", color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    )
                }
            }
            items(dayEvents, key = { it.key }) { e -> EventCard(e, onClick = { openEntry(e) }, modifier = Modifier.animateItem()) }
        }
    }

    if (newCountdown || editingCountdown != null) {
        CountdownEditor(
            initial = editingCountdown,
            onDismiss = { newCountdown = false; editingCountdown = null },
            onSave = { vm.saveCountdown(it); newCountdown = false; editingCountdown = null },
            onDelete = { vm.deleteCountdown(it); editingCountdown = null },
        )
    }
    if (suggestions) {
        CountdownSuggestionsSheet(
            existing = countdowns.orEmpty().map { it.entity },
            onDismiss = { suggestions = false },
            onAdd = { list ->
                list.forEach { vm.saveCountdown(it) }
                suggestions = false
                scope.launch { snackbar.showSnackbar(if (list.size == 1) "Added 1 countdown" else "Added ${list.size} countdowns") }
            },
        )
    }
    if (filter) CalendarsSheet(ui.calendars, ui.visible, onDismiss = { filter = false }, onToggle = vm::setVisible)
    if (creating && granted && ui.calendars.any { it.writable }) NewEventSheet(
        calendars = ui.calendars.filter { it.writable }, visible = ui.visible, date = vm.selected,
        onDismiss = { creating = false },
        onSave = { cal, title, b, e, allDay, loc, notes ->
            creating = false
            vm.create(cal, title, b, e, allDay, loc, notes) { ok ->
                scope.launch { snackbar.showSnackbar(if (ok) "Added to your calendar" else "Couldn't add the event") }
            }
        },
    )
    open?.let { e ->
        EventSheet(
            e, writable = ui.calendars.firstOrNull { it.id == e.calendarId }?.writable == true,
            onDismiss = { open = null },
            uri = vm.eventUri(e),
            onCountdown = {
                vm.countdownFrom(e); open = null
                scope.launch {
                    val r = snackbar.showSnackbar("Countdown added", actionLabel = "View", duration = SnackbarDuration.Short)
                    if (r == SnackbarResult.ActionPerformed) page = 1
                }
            },
            onDelete = { vm.delete(e) { ok -> scope.launch { snackbar.showSnackbar(if (ok) "Event deleted" else "Couldn't delete the event") } }; open = null },
        )
    }
}

@Composable
fun ConnectCalendar(modifier: Modifier = Modifier, onResult: () -> Unit) {
    val ctx = LocalContext.current
    var asked by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { asked = true; onResult() }
    Column(
        modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier.size(96.dp).clip(RoundedCornerShape(30.dp)).background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Rounded.CalendarMonth, null, Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onPrimaryContainer) }
        Spacer(Modifier.height(20.dp))
        Text("Connect Google Calendar", style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(
            "Onespace shows the calendars already synced to this phone, including Google Calendar. No extra sign-in, and nothing leaves your device.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(24.dp))
        Button(onClick = { launcher.launch(CalendarPermissions) }, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Allow calendar access") }
        if (asked) {
            Spacer(Modifier.height(8.dp))
            TextButton(onClick = {
                ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)))
            }) { Text("Open app settings") }
        }
    }
}

@Composable
private fun MonthGrid(month: YearMonth, selected: LocalDate, events: List<CalendarEvent>, onSelect: (LocalDate) -> Unit) {
    val start = gridStart(month)
    val today = LocalDate.now()
    val zone = ZoneId.systemDefault()
    // Pre-bucket colors per day so each cell is cheap.
    val dots = remember(events, month) {
        (0 until 42).associate { i ->
            val d = start.plusDays(i.toLong())
            d to events.filter { it.occursOn(d, zone) }.map { Color(it.color) }.distinct().take(3)
        }
    }
    Column(Modifier.padding(horizontal = 12.dp)) {
        Row(Modifier.fillMaxWidth()) {
            listOf("S", "M", "T", "W", "T", "F", "S").forEach {
                Text(it, Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Spacer(Modifier.height(4.dp))
        for (week in 0 until 6) {
            Row(Modifier.fillMaxWidth()) {
                for (dow in 0 until 7) {
                    val d = start.plusDays((week * 7 + dow).toLong())
                    val inMonth = d.month == month.month
                    val isSel = d == selected
                    val isToday = d == today
                    Column(
                        Modifier.weight(1f).aspectRatio(1f).padding(2.dp).clip(RoundedCornerShape(14.dp))
                            .background(if (isSel) MaterialTheme.colorScheme.primary else Color.Transparent)
                            .clickable { onSelect(d) },
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                    ) {
                        Text(
                            d.dayOfMonth.toString(),
                            fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal,
                            color = when {
                                isSel -> MaterialTheme.colorScheme.onPrimary
                                isToday -> MaterialTheme.colorScheme.primary
                                inMonth -> MaterialTheme.colorScheme.onSurface
                                else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.35f)
                            },
                        )
                        Row(Modifier.height(8.dp), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
                            dots[d].orEmpty().forEach { c ->
                                Box(Modifier.size(5.dp).clip(CircleShape).background(if (isSel) MaterialTheme.colorScheme.onPrimary else c))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun EventCard(e: CalendarEvent, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Card(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Row(Modifier.heightInFix().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(4.dp).height(40.dp).clip(RoundedCornerShape(2.dp)).background(Color(e.color)))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(e.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    listOf(eventTimeLabel(e), e.location).filter { it.isNotBlank() }.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private fun Modifier.heightInFix() = this.heightIn(min = 56.dp)

@Composable
private fun CalendarsSheet(calendars: List<DeviceCalendar>, visible: Set<Long>, onDismiss: () -> Unit, onToggle: (Long, Boolean) -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Text("Calendars", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
        LazyColumn(Modifier.navigationBarsPadding().padding(bottom = 16.dp)) {
            calendars.groupBy { it.account }.forEach { (account, list) ->
                item(key = "a-$account") {
                    Text(account.ifBlank { "On this phone" }, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(start = 24.dp, top = 12.dp, bottom = 4.dp))
                }
                items(list, key = { it.id }) { cal ->
                    val on = cal.id in visible
                    ListItem(
                        leadingContent = { Box(Modifier.size(14.dp).clip(CircleShape).background(Color(cal.color))) },
                        headlineContent = { Text(cal.name) },
                        trailingContent = { Checkbox(on, { onToggle(cal.id, it) }) },
                        modifier = Modifier.clickable { onToggle(cal.id, !on) },
                    )
                }
            }
        }
    }
}

@Composable
private fun EventSheet(
    e: CalendarEvent,
    writable: Boolean,
    uri: Uri,
    onDismiss: () -> Unit,
    onCountdown: () -> Unit,
    onDelete: () -> Unit,
) {
    val ctx = LocalContext.current
    var confirm by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp).navigationBarsPadding()) {
            Row(verticalAlignment = Alignment.Top) {
                Box(Modifier.padding(top = 8.dp).size(14.dp).clip(RoundedCornerShape(4.dp)).background(Color(e.color)))
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(e.title, style = MaterialTheme.typography.headlineSmall)
                    Text(e.calendarName, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (writable) IconButton(onClick = { confirm = true }) {
                    Icon(Icons.Rounded.DeleteOutline, "Delete event", tint = MaterialTheme.colorScheme.error)
                }
            }
            Spacer(Modifier.height(12.dp))
            Detail(Icons.Rounded.Schedule, formatDateLong(e.begin) + "\n" + eventTimeLabel(e))
            if (e.location.isNotBlank()) Detail(Icons.Rounded.Place, e.location)
            if (e.description.isNotBlank()) Detail(Icons.Rounded.Notes, e.description.take(600))
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = onCountdown, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.HourglassTop, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Count down")
                }
                Button(onClick = {
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    onDismiss()
                }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.AutoMirrored.Rounded.OpenInNew, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Open")
                }
            }
        }
    }
    if (confirm) ConfirmDialog("Delete this event?", "It will be removed from ${e.calendarName} everywhere it syncs.", "Delete",
        { confirm = false }, onDelete)
}

@Composable
private fun Detail(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(Modifier.padding(vertical = 6.dp)) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun NewEventSheet(
    calendars: List<DeviceCalendar>,
    visible: Set<Long>,
    date: LocalDate,
    onDismiss: () -> Unit,
    onSave: (Long, String, Long, Long, Boolean, String, String) -> Unit,
) {
    val zone = ZoneId.systemDefault()
    val default = calendars.firstOrNull { it.primary && it.isGoogle } ?: calendars.firstOrNull { it.id in visible } ?: calendars.firstOrNull()
    var calId by remember { mutableStateOf(default?.id) }
    var title by remember { mutableStateOf("") }
    var day by remember { mutableStateOf(date) }
    var allDay by remember { mutableStateOf(false) }
    val nextHour = LocalTime.now().plusHours(1).withMinute(0).withSecond(0).withNano(0)
    var start by remember { mutableStateOf(nextHour) }
    var end by remember { mutableStateOf(nextHour.plusHours(1)) }
    var location by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf("") }
    var pickDay by remember { mutableStateOf(false) }
    var pickStart by remember { mutableStateOf(false) }
    var pickEnd by remember { mutableStateOf(false) }
    var calMenu by remember { mutableStateOf(false) }
    val timeFmt = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding()) {
            Text("New event", style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(title, { title = it }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Box {
                val cal = calendars.firstOrNull { it.id == calId }
                ListItem(
                    overlineContent = { Text("Calendar") },
                    headlineContent = { Text(cal?.name ?: "Choose") },
                    supportingContent = { cal?.account?.let { Text(it) } },
                    leadingContent = { Box(Modifier.size(14.dp).clip(CircleShape).background(Color(cal?.color ?: 0xFF888888.toInt()))) },
                    modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { calMenu = true },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
                DropdownMenu(expanded = calMenu, onDismissRequest = { calMenu = false }) {
                    calendars.forEach { c ->
                        DropdownMenuItem(
                            leadingIcon = { Box(Modifier.size(12.dp).clip(CircleShape).background(Color(c.color))) },
                            text = { Text("${c.name}  ·  ${c.account}", maxLines = 1) },
                            onClick = { calId = c.id; calMenu = false },
                        )
                    }
                }
            }
            ListItem(
                headlineContent = { Text(formatDateLong(day.atStartOfDay(zone).toInstant().toEpochMilli())) },
                leadingContent = { Icon(Icons.Rounded.EventAvailable, null) },
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { pickDay = true },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            ListItem(
                headlineContent = { Text("All day") },
                leadingContent = { Icon(Icons.Rounded.Schedule, null) },
                trailingContent = { Switch(allDay, { allDay = it }) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            if (!allDay) Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = { pickStart = true }, modifier = Modifier.weight(1f)) { Text("Starts ${start.format(timeFmt)}") }
                OutlinedButton(onClick = { pickEnd = true }, modifier = Modifier.weight(1f)) { Text("Ends ${end.format(timeFmt)}") }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(location, { location = it }, label = { Text("Location") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(notes, { notes = it }, label = { Text("Notes") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
            Row(Modifier.fillMaxWidth().padding(vertical = 20.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                Button(
                    enabled = title.isNotBlank() && calId != null,
                    onClick = {
                        val b: Long; val e: Long
                        if (allDay) {
                            b = day.atStartOfDay(zone).toInstant().toEpochMilli()
                            e = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                        } else {
                            b = day.atTime(start).atZone(zone).toInstant().toEpochMilli()
                            val endDay = if (end <= start) day.plusDays(1) else day
                            e = endDay.atTime(end).atZone(zone).toInstant().toEpochMilli()
                        }
                        onSave(calId!!, title.trim(), b, e, allDay, location.trim(), notes)
                    },
                ) { Text("Save") }
            }
        }
    }
    if (pickDay) DatePickerModal(day, { pickDay = false }) { day = it }
    if (pickStart) TimePickerModal(start.hour, start.minute, { pickStart = false }) { h, m ->
        val dur = java.time.Duration.between(start, end).let { if (it.isNegative || it.isZero) java.time.Duration.ofHours(1) else it }
        start = LocalTime.of(h, m); end = start.plus(dur)
    }
    if (pickEnd) TimePickerModal(end.hour, end.minute, { pickEnd = false }) { h, m -> end = LocalTime.of(h, m) }
}

