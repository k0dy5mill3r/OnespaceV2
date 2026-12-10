package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.reminders.label
import app.onespace.ui.plan.shortLabel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.onespace.data.db.ProjectEntity
import app.onespace.ui.components.AccentPicker
import app.onespace.ui.components.DatePickerModal
import app.onespace.util.parseMoneyToCents
import app.onespace.util.toEpochMillis
import app.onespace.util.toLocalDate
import java.math.BigDecimal
import java.time.LocalDate

private val AREAS = listOf("Kitchen", "Bathroom", "Bedroom", "Living room", "Garage", "Basement", "Yard", "Exterior", "Whole house")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun ProjectEditSheet(p: ProjectEntity, onDismiss: () -> Unit, onSave: (ProjectEntity) -> Unit) {
    var title by remember { mutableStateOf(p.title) }
    var emoji by remember { mutableStateOf(p.emoji) }
    var color by remember { mutableIntStateOf(p.colorIndex) }
    var area by remember { mutableStateOf(p.area) }
    var description by remember { mutableStateOf(p.description) }
    var start by remember { mutableStateOf(p.startDate?.toLocalDate()) }
    var target by remember { mutableStateOf(p.targetDate?.toLocalDate()) }
    var budget by remember { mutableStateOf(p.budgetCents?.let { BigDecimal.valueOf(it, 2).stripTrailingZeros().toPlainString() } ?: "") }
    var pickEmoji by remember { mutableStateOf(false) }
    var pickStart by remember { mutableStateOf(false) }
    var pickTarget by remember { mutableStateOf(false) }

    fun result() = p.copy(
        title = title.trim().ifBlank { p.title }, emoji = emoji, iconPhoto = null, colorIndex = color, area = area.trim(),
        description = description.trim(), startDate = start?.toEpochMillis(), targetDate = target?.toEpochMillis(),
        budgetCents = parseMoneyToCents(budget)?.takeIf { it > 0 },
    )

    ModalBottomSheet(onDismissRequest = { onSave(result()) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).navigationBarsPadding().imePadding().padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Project details", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                TextButton(onClick = { onSave(result()) }) { Text("Done") }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                ProjectIconOf(emoji, color, 56.dp, Modifier.clickable(onClickLabel = "Choose an icon") { pickEmoji = true })
                Spacer(Modifier.width(12.dp))
                OutlinedTextField(
                    title, { title = it }, label = { Text("Project") }, singleLine = true, modifier = Modifier.weight(1f),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }
            Spacer(Modifier.height(12.dp))
            AccentPicker(color, { color = it })
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                area, { area = it }, label = { Text("Room or area") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            )
            FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                AREAS.forEach { a -> FilterChip(area == a, { area = if (area == a) "" else a }, label = { Text(a) }) }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                description, { description = it }, label = { Text("Goal and notes") }, modifier = Modifier.fillMaxWidth().heightIn(min = 88.dp),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            Spacer(Modifier.height(8.dp))
            DateRow("Start", start, onPick = { pickStart = true }, onClear = { start = null })
            DateRow("Target finish", target, onPick = { pickTarget = true }, onClear = { target = null })
            OutlinedTextField(
                budget, { budget = it }, label = { Text("Budget") }, singleLine = true,
                prefix = { Text(java.util.Currency.getInstance(java.util.Locale.getDefault()).symbol) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(),
            )
        }
    }
    if (pickEmoji) ProjectIconSheet(emoji, color, onEmoji = { emoji = it; pickEmoji = false }, onDismiss = { pickEmoji = false })
    if (pickStart) DatePickerModal(start ?: LocalDate.now(), onDismiss = { pickStart = false }) { start = it; pickStart = false }
    if (pickTarget) DatePickerModal(target ?: (start ?: LocalDate.now()).plusWeeks(2), onDismiss = { pickTarget = false }) { target = it; pickTarget = false }
}

@Composable
private fun DateRow(label: String, date: LocalDate?, onPick: () -> Unit, onClear: () -> Unit) {
    ListItem(
        leadingContent = { Icon(Icons.Rounded.CalendarMonth, null) },
        headlineContent = { Text(label) },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(date?.shortLabel() ?: "Add", color = MaterialTheme.colorScheme.primary)
                if (date != null) IconButton(onClick = onClear) { Icon(Icons.Rounded.Close, "Clear $label", Modifier.size(18.dp)) }
            }
        },
        modifier = Modifier.clickable(onClick = onPick),
    )
}
