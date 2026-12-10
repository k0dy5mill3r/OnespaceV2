package app.onespace.ui.countdown

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.Repeat
import app.onespace.ui.components.AccentPicker
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.DatePickerModal
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.SectionHeader
import app.onespace.ui.components.TimePickerModal
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatDate
import app.onespace.util.formatDateLong
import app.onespace.util.formatTime
import app.onespace.util.newId
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import app.onespace.ui.components.appContainer
import java.time.LocalTime
import java.time.ZoneId

@Composable
fun rememberNow(periodMs: Long = 1_000): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(periodMs) {
        while (true) {
            delay(periodMs - System.currentTimeMillis() % periodMs)
            now = System.currentTimeMillis()
        }
    }
    return now
}

/** The countdown list: the next one large, then the rest in a grid. Lives in the Calendar tab. */
@Composable
fun CountdownsPane(
    items: List<CountdownUi>?,
    contentPadding: PaddingValues,
    modifier: Modifier = Modifier,
    onEdit: (CountdownEntity) -> Unit,
    onCreate: () -> Unit,
) {
    val now = rememberNow()
    val list = items ?: return
    if (list.isEmpty()) {
        Box(modifier.fillMaxSize()) {
            EmptyState(
                Icons.Rounded.Event, "Something to look forward to",
                "Count down to trips, birthdays and big days. They show on your calendar too, and repeating ones roll over on their own.",
                actionLabel = "Add a countdown", onAction = onCreate,
            )
        }
        return
    }
    val upcoming = list.filter { !it.past }.sortedWith(compareByDescending<CountdownUi> { it.entity.pinned }.thenBy { it.next })
    val past = list.filter { it.past }.sortedByDescending { it.next }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(168.dp),
        modifier = modifier.fillMaxSize(),
        contentPadding = contentPadding,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Every countdown is the same card size, two per row.
        if (upcoming.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { SectionHeader("Coming up", Modifier.padding(start = 0.dp)) }
            items(upcoming, key = { it.entity.id }) { c ->
                CountdownCard(c, now, Modifier.animateItem(), onClick = { onEdit(c.entity) })
            }
        }
        if (past.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { SectionHeader("Already happened") }
            items(past, key = { it.entity.id }) { c ->
                CountdownCard(c, now, Modifier.animateItem(), onClick = { onEdit(c.entity) })
            }
        }
    }
}

@Composable
fun CountdownHero(c: CountdownUi, now: Long, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val color = accentColor(c.entity.colorIndex)
    val r = remaining(c.next, now)
    Box(
        modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp))
            .background(Brush.linearGradient(listOf(color, color.copy(alpha = 0.75f), accentColor(c.entity.colorIndex + 1).copy(alpha = 0.85f))))
            .clickable(onClick = onClick)
            .padding(24.dp),
    ) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.entity.emoji, fontSize = 34.sp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        // One line each, so every big card is the same height whatever the title.
                        c.entity.title, style = MaterialTheme.typography.titleLarge, color = Color.White,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        formatDateLong(c.next) + if (!c.entity.allDay) " · ${formatTime(c.next)}" else "",
                        style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.85f),
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                if (c.entity.pinned) Icon(Icons.Rounded.PushPin, "Pinned", tint = Color.White.copy(alpha = 0.8f))
            }
            Spacer(Modifier.height(22.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                TimeUnitBox(r.days, "days", Modifier.weight(1f))
                TimeUnitBox(r.hours, "hrs", Modifier.weight(1f))
                TimeUnitBox(r.minutes, "min", Modifier.weight(1f))
                TimeUnitBox(r.seconds, "sec", Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun TimeUnitBox(value: Long, label: String, modifier: Modifier) {
    Column(
        modifier.clip(RoundedCornerShape(18.dp)).background(Color.White.copy(alpha = 0.18f)).padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AnimatedContent(
            targetState = value,
            transitionSpec = {
                (slideInVertically(tween(250)) { -it } + fadeIn(tween(250))) togetherWith
                    (slideOutVertically(tween(250)) { it } + fadeOut(tween(250)))
            },
            label = "digit",
        ) { v ->
            Text(
                if (label == "days") v.toString() else v.toString().padStart(2, '0'),
                fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Color.White,
            )
        }
        Text(label, style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.85f))
    }
}

@Composable
private fun CountdownCard(c: CountdownUi, now: Long, modifier: Modifier, onClick: () -> Unit) {
    val color = accentColor(c.entity.colorIndex)
    val r = remaining(c.next, now)
    val total = (c.next - c.entity.createdAt).coerceAtLeast(1)
    val progress = if (c.past) 1f else ((now - c.entity.createdAt).toFloat() / total).coerceIn(0f, 1f)
    Card(
        onClick = onClick, modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = if (c.past) 0.6f else 1f)),
        shape = RoundedCornerShape(22.dp),
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                app.onespace.ui.components.GlyphTile(color, 44.dp, null, emoji = c.entity.emoji)
                Spacer(Modifier.weight(1f))
                Box(contentAlignment = Alignment.Center) {
                    val track = color.copy(alpha = 0.2f)
                    Canvas(Modifier.size(34.dp)) {
                        val sw = 4.dp.toPx()
                        val arcSize = Size(size.width - sw, size.height - sw)
                        drawArc(track, 0f, 360f, false, Offset(sw / 2, sw / 2), arcSize, style = Stroke(sw))
                        drawArc(color, -90f, 360f * progress, false, Offset(sw / 2, sw / 2), arcSize, style = Stroke(sw, cap = StrokeCap.Round))
                    }
                }
            }
            Spacer(Modifier.height(14.dp))
            val big = when {
                r.days > 0 -> "${r.days}"
                r.hours > 0 -> "${r.hours}"
                else -> "${r.minutes}"
            }
            val unit = when {
                r.days > 0 -> if (r.days == 1L) "day" else "days"
                r.hours > 0 -> if (r.hours == 1L) "hour" else "hours"
                else -> "min"
            }
            Row(verticalAlignment = Alignment.Bottom) {
                Text(big, fontSize = 34.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
                Spacer(Modifier.width(6.dp))
                Text(
                    if (c.past) "$unit ago" else unit, style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 6.dp), maxLines = 1,
                )
            }
            Text(
                c.entity.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    formatDate(c.next), style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (c.entity.repeat != Repeat.NONE) {
                    Spacer(Modifier.width(4.dp))
                    Icon(Icons.Rounded.Repeat, "Repeats", Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

private val ReminderOptions = listOf(
    null to "No reminder", 0 to "At the time", 15 to "15 minutes before", 60 to "1 hour before",
    24 * 60 to "1 day before", 7 * 24 * 60 to "1 week before",
)

@Composable
fun CountdownEditor(
    initial: CountdownEntity?,
    onDismiss: () -> Unit,
    onSave: (CountdownEntity) -> Unit,
    onDelete: (CountdownEntity) -> Unit,
) {
    val zone = ZoneId.systemDefault()
    val initDT = Instant.ofEpochMilli(initial?.targetAt ?: (System.currentTimeMillis() + 7 * 86_400_000L)).atZone(zone)
    var title by remember { mutableStateOf(initial?.title ?: "") }
    var emoji by remember { mutableStateOf(initial?.emoji ?: "🎉") }
    var color by remember { mutableStateOf(initial?.colorIndex ?: 0) }
    var date by remember { mutableStateOf(initDT.toLocalDate()) }
    var time by remember { mutableStateOf(if (initial == null) LocalTime.of(9, 0) else initDT.toLocalTime()) }
    var allDay by remember { mutableStateOf(initial?.allDay ?: true) }
    var repeat by remember { mutableStateOf(initial?.repeat ?: Repeat.NONE) }
    var remind by remember { mutableStateOf(initial?.remindMinutesBefore ?: (if (initial == null) 24 * 60 else null)) }
    var notes by remember { mutableStateOf(initial?.notes ?: "") }
    var pinned by remember { mutableStateOf(initial?.pinned ?: false) }
    var pickDate by remember { mutableStateOf(false) }
    var pickTime by remember { mutableStateOf(false) }
    var pickEmoji by remember { mutableStateOf(false) }
    var remindMenu by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    // The holiday this countdown follows; dropped if the date is changed by hand.
    var holiday by remember { mutableStateOf(initial?.holiday) }

    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding(),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (initial == null) "New countdown" else "Edit countdown",
                    style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f),
                )
                if (initial != null) IconButton(onClick = { confirmDelete = true }) {
                    Icon(Icons.Rounded.DeleteOutline, "Delete", tint = MaterialTheme.colorScheme.error)
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                app.onespace.ui.components.GlyphTile(accentColor(color), 56.dp, null, Modifier.clickable { pickEmoji = true }, emoji = emoji)
                Spacer(Modifier.width(12.dp))
                OutlinedTextField(
                    value = title, onValueChange = { title = it }, label = { Text("What are you counting down to?") },
                    singleLine = true, modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(16.dp))
            AccentPicker(color, { color = it })
            Spacer(Modifier.height(12.dp))
            ListItem(
                headlineContent = { Text(formatDateLong(date.atStartOfDay(zone).toInstant().toEpochMilli())) },
                leadingContent = { Icon(Icons.Rounded.CalendarMonth, null) },
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { pickDate = true },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            ListItem(
                headlineContent = { Text("All day") },
                leadingContent = { Icon(Icons.Rounded.Schedule, null) },
                trailingContent = { Switch(checked = allDay, onCheckedChange = { allDay = it }) },
                supportingContent = if (!allDay) {
                    { Text(time.format(java.time.format.DateTimeFormatter.ofLocalizedTime(java.time.format.FormatStyle.SHORT)), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.clickable { pickTime = true }) }
                } else null,
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { if (allDay) allDay = false else pickTime = true },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            Box {
                ListItem(
                    headlineContent = { Text(ReminderOptions.first { it.first == remind }.second) },
                    leadingContent = { Icon(Icons.Rounded.Notifications, null) },
                    modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { remindMenu = true },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
                DropdownMenu(expanded = remindMenu, onDismissRequest = { remindMenu = false }) {
                    ReminderOptions.forEach { (v, label) ->
                        DropdownMenuItem(text = { Text(label) }, onClick = { remind = v; remindMenu = false })
                    }
                }
            }
            Text("Repeats", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp, bottom = 8.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                val opts = listOf(Repeat.NONE to "Once", Repeat.WEEKLY to "Weekly", Repeat.MONTHLY to "Monthly", Repeat.YEARLY to "Yearly")
                opts.forEachIndexed { i, (r, label) ->
                    SegmentedButton(
                        selected = repeat == r, onClick = { repeat = r },
                        shape = SegmentedButtonDefaults.itemShape(i, opts.size),
                    ) { Text(label, maxLines = 1) }
                }
            }
            Spacer(Modifier.height(8.dp))
            ListItem(
                headlineContent = { Text("Pin to top") },
                leadingContent = { Icon(Icons.Rounded.PushPin, null) },
                trailingContent = { Switch(checked = pinned, onCheckedChange = { pinned = it }) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            OutlinedTextField(
                value = notes, onValueChange = { notes = it }, label = { Text("Notes") },
                modifier = Modifier.fillMaxWidth(), minLines = 2,
            )
            Spacer(Modifier.height(20.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                Button(
                    enabled = title.isNotBlank(),
                    onClick = {
                        val t = if (allDay) date.atStartOfDay(zone) else date.atTime(time).atZone(zone)
                        if (remind != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                        onSave(
                            CountdownEntity(
                                id = initial?.id ?: newId(), title = title.trim(), emoji = emoji, colorIndex = color,
                                targetAt = t.toInstant().toEpochMilli(), allDay = allDay, repeat = repeat, notes = notes,
                                remindMinutesBefore = remind, pinned = pinned,
                                createdAt = initial?.createdAt ?: System.currentTimeMillis(),
                                // Keep following the holiday only while it still repeats yearly on that holiday's date.
                                holiday = holiday?.takeIf { id ->
                                    repeat == Repeat.YEARLY && app.onespace.data.holidays.holidayDate(id, date.year) == date
                                },
                            )
                        )
                    },
                ) { Text("Save") }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    if (pickDate) DatePickerModal(date, { pickDate = false }) { date = it }
    if (pickTime) TimePickerModal(time.hour, time.minute, { pickTime = false }) { h, m -> time = LocalTime.of(h, m) }
    if (pickEmoji) EmojiPickerSheet({ pickEmoji = false }, { if (it != null) emoji = it; pickEmoji = false }, allowRemove = false)
    if (confirmDelete && initial != null) {
        ConfirmDialog("Delete countdown?", "\"${initial.title}\" will be removed.", "Delete",
            onDismiss = { confirmDelete = false }, onConfirm = { onDelete(initial) })
    }
}

