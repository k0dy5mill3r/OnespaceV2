package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.projects.emoji
import app.onespace.ui.plan.projects.label

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.onespace.data.db.Priority
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ReminderEntity
import app.onespace.data.db.ReminderListEntity
import app.onespace.data.db.ReminderRepeat
import app.onespace.data.repo.dueDate
import app.onespace.data.repo.dueMillis
import app.onespace.data.repo.dueTime
import app.onespace.ui.components.DatePickerModal
import app.onespace.ui.components.TimePickerModal
import app.onespace.ui.theme.accentColor
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.TemporalAdjusters

// ---------------------------------------------------------------- Labels

@Composable
internal fun PreviewChip(icon: ImageVector?, label: String, color: Color) {
    Row(
        Modifier.clip(RoundedCornerShape(8.dp)).background(color.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) { Icon(icon, null, Modifier.size(14.dp), tint = color); Spacer(Modifier.width(4.dp)) }
        Text(label, style = MaterialTheme.typography.labelMedium, color = color)
    }
}

// ---------------------------------------------------------------- Details

@Composable
fun ReminderSheet(
    original: ReminderEntity,
    lists: List<ReminderListEntity>,
    projects: List<ProjectEntity>,
    onDismiss: () -> Unit,
    onSave: (ReminderEntity) -> Unit,
    onDelete: () -> Unit,
    isNew: Boolean = false,
) {
    var title by remember { mutableStateOf(original.title) }
    var notes by remember { mutableStateOf(original.notes) }
    var date by remember { mutableStateOf(original.dueDate()) }
    var time by remember { mutableStateOf(original.dueTime()) }
    var repeat by remember { mutableStateOf(original.repeat) }
    var priority by remember { mutableStateOf(original.priority) }
    var flagged by remember { mutableStateOf(original.flagged) }
    var listId by remember { mutableStateOf(original.listId) }
    var projectId by remember { mutableStateOf(original.projectId) }
    var pickDate by remember { mutableStateOf(false) }
    var pickTime by remember { mutableStateOf(false) }
    // A new reminder is saved as soon as a subtask or photo is attached, so it needs a name by then.
    var persisted by remember { mutableStateOf(false) }
    val sheetContext = LocalContext.current

    fun result() = original.copy(
        title = title.trim().ifBlank { original.title.ifBlank { if (persisted) "New reminder" else "" } }, notes = notes.trim(),
        dueAt = date?.let { dueMillis(it, time) }, hasTime = date != null && time != null,
        repeat = if (date == null) ReminderRepeat.NONE else repeat, priority = priority, flagged = flagged,
        listId = listId, projectId = projectId,
    )

    ModalBottomSheet(onDismissRequest = { onSave(result()) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).navigationBarsPadding().imePadding().padding(bottom = 16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (isNew) "New reminder" else "Details", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                if (!isNew) IconButton(onClick = onDelete) { Icon(Icons.Rounded.DeleteOutline, "Delete", tint = MaterialTheme.colorScheme.error) }
                TextButton(onClick = { onSave(result()) }) { Text("Done") }
            }
            OutlinedTextField(title, { title = it }, label = { Text("Title") }, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(notes, { notes = it }, label = { Text("Notes") }, modifier = Modifier.fillMaxWidth().heightIn(min = 80.dp),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
            ReminderExtras(
                reminderId = original.id, isNew = isNew,
                accent = accentColor(lists.firstOrNull { it.id == listId }?.colorIndex ?: projects.firstOrNull { it.id == projectId }?.colorIndex ?: 4),
                current = ::result, onPersisted = { persisted = true },
                onMessage = { android.widget.Toast.makeText(sheetContext, it, android.widget.Toast.LENGTH_SHORT).show() },
            )

            Spacer(Modifier.height(12.dp))
            SettingRow(Icons.Rounded.CalendarMonth, "Date", date?.let { dueLabel(it, null) }, date != null, { on ->
                date = if (on) date ?: LocalDate.now() else null
                if (!on) time = null
            }) { pickDate = true }
            if (date != null) {
                Row(Modifier.padding(start = 52.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val today = LocalDate.now()
                    listOf(
                        "Today" to today, "Tomorrow" to today.plusDays(1),
                        "Weekend" to today.with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY)),
                        "Next week" to today.with(TemporalAdjusters.next(DayOfWeek.MONDAY)),
                    ).forEach { (label, d) -> FilterChip(selected = date == d, onClick = { date = d }, label = { Text(label) }) }
                }
            }
            SettingRow(Icons.Rounded.Schedule, "Time", time?.format(timeFmt), time != null, { on ->
                time = if (on) time ?: LocalTime.of(9, 0) else null
                if (on && date == null) date = LocalDate.now()
            }) { pickTime = true }
            if (date != null) {
                var repeatMenu by remember { mutableStateOf(false) }
                Box {
                    ListItem(
                        leadingContent = { Icon(Icons.Rounded.Repeat, null) },
                        headlineContent = { Text("Repeat") },
                        trailingContent = { Text(repeat.label(), color = MaterialTheme.colorScheme.primary) },
                        modifier = Modifier.clickable { repeatMenu = true },
                    )
                    DropdownMenu(repeatMenu, { repeatMenu = false }) {
                        ReminderRepeat.entries.forEach { rp ->
                            DropdownMenuItem(text = { Text(rp.label()) }, onClick = { repeat = rp; repeatMenu = false })
                        }
                    }
                }
            }
            ListItem(
                leadingContent = { Icon(Icons.Rounded.Flag, null, tint = if (flagged) accentColor(2) else MaterialTheme.colorScheme.onSurfaceVariant) },
                headlineContent = { Text("Flag") },
                trailingContent = { Switch(flagged, { flagged = it }) },
            )
            Text("Priority", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 16.dp, top = 4.dp, bottom = 6.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                Priority.entries.forEachIndexed { i, p ->
                    SegmentedButton(priority == p, { priority = p }, SegmentedButtonDefaults.itemShape(i, Priority.entries.size)) {
                        Text(if (p == Priority.NONE) "None" else p.name.lowercase().replaceFirstChar { it.uppercase() })
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            PickerRow("List", lists.firstOrNull { it.id == listId }?.let { (it.emoji?.plus(" ") ?: "") + it.title } ?: "None",
                listOf<Pair<String?, String>>(null to "None") + lists.map { it.id to ((it.emoji?.plus(" ") ?: "") + it.title) }) { listId = it }
            PickerRow("Project", projects.firstOrNull { it.id == projectId }?.let { "${it.emoji} ${it.title}" } ?: "None",
                listOf<Pair<String?, String>>(null to "None") + projects.filter { it.status != app.onespace.data.db.ProjectStatus.DONE || it.id == projectId }
                    .map { it.id to "${it.emoji} ${it.title}" }) { projectId = it }
        }
    }
    if (pickDate) DatePickerModal(date ?: LocalDate.now(), onDismiss = { pickDate = false }) { date = it; pickDate = false }
    if (pickTime) TimePickerModal((time ?: LocalTime.of(9, 0)).hour, (time ?: LocalTime.of(9, 0)).minute, onDismiss = { pickTime = false }) { h, m ->
        time = LocalTime.of(h, m); if (date == null) date = LocalDate.now(); pickTime = false
    }
}

@Composable
private fun SettingRow(icon: ImageVector, label: String, value: String?, on: Boolean, onToggle: (Boolean) -> Unit, onPick: () -> Unit) {
    ListItem(
        leadingContent = { Icon(icon, null) },
        headlineContent = { Text(label) },
        supportingContent = { if (value != null) Text(value, color = MaterialTheme.colorScheme.primary) },
        trailingContent = { Switch(on, onToggle) },
        modifier = Modifier.clickable { if (on) onPick() else onToggle(true) },
    )
}

@Composable
private fun PickerRow(label: String, current: String, options: List<Pair<String?, String>>, onPick: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        ListItem(
            headlineContent = { Text(label) },
            trailingContent = { Text(current, color = MaterialTheme.colorScheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            modifier = Modifier.clickable { open = true },
        )
        DropdownMenu(open, { open = false }) {
            options.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { onPick(id); open = false }) }
        }
    }
}
