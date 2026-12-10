package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.reminders.label
import app.onespace.ui.plan.shortLabel

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.onespace.data.db.ExpenseCategory
import app.onespace.data.db.ProjectExpenseEntity
import app.onespace.ui.components.DatePickerModal
import app.onespace.util.formatMoney
import app.onespace.util.parseMoneyToCents
import app.onespace.util.toEpochMillis
import app.onespace.util.toLocalDate
import java.math.BigDecimal

@Composable
internal fun TaskAddRow(accent: Color, onAdd: (String) -> Unit) {
    var text by remember { mutableStateOf("") }
    fun submit() { if (text.isNotBlank()) { onAdd(text.trim()); text = "" } }
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(26.dp).clip(CircleShape).background(accent.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.Add, null, Modifier.size(18.dp), tint = accent)
        }
        TextField(
            text, { text = it },
            placeholder = { Text("Add a task, like \"Buy primer Saturday\"") },
            singleLine = true, modifier = Modifier.weight(1f),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
        )
        if (text.isNotBlank()) TextButton(onClick = ::submit) { Text("Add", color = accent) }
    }
}

// ---------------------------------------------------------------- Costs

/** Costs grouped by category, each with its subtotal, then the total: the same order as the project's page in Notes. */
@Composable
internal fun CostsCard(
    expenses: List<ProjectExpenseEntity>,
    spent: Long,
    onOpen: (ProjectExpenseEntity) -> Unit,
) {
    if (expenses.isEmpty()) {
        Text(
            "Log materials, labor and receipts as you go to see where the money went.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        )
        return
    }
    Card(
        shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(vertical = 6.dp)) {
            expenses.groupBy { it.category }.toSortedMap().forEach { (cat, list) ->
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("${cat.emoji()}  ${cat.label()}", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                    Text(formatMoney(list.sumOf { it.amountCents }), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                list.sortedBy { it.date }.forEach { e ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onOpen(e) }.padding(start = 44.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(e.title.ifBlank { cat.label() }, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOfNotNull(e.vendor.takeIf { it.isNotBlank() }, e.date.toLocalDate().shortLabel()).joinToString("  ·  "),
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Text(formatMoney(e.amountCents), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            HorizontalDivider(Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                Text("Total", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text(formatMoney(spent), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun ExpenseSheet(
    original: ProjectExpenseEntity,
    isNew: Boolean,
    onDismiss: () -> Unit,
    onSave: (ProjectExpenseEntity) -> Unit,
    onDelete: () -> Unit,
) {
    var title by remember { mutableStateOf(original.title) }
    var amount by remember {
        mutableStateOf(if (original.amountCents == 0L) "" else BigDecimal.valueOf(original.amountCents, 2).toPlainString())
    }
    var category by remember { mutableStateOf(original.category) }
    var vendor by remember { mutableStateOf(original.vendor) }
    var date by remember { mutableStateOf(original.date.toLocalDate()) }
    var notes by remember { mutableStateOf(original.notes) }
    var pickDate by remember { mutableStateOf(false) }
    val cents = parseMoneyToCents(amount)

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).navigationBarsPadding().imePadding().padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (isNew) "Add a cost" else "Cost", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                if (!isNew) IconButton(onClick = onDelete) { Icon(Icons.Rounded.DeleteOutline, "Delete", tint = MaterialTheme.colorScheme.error) }
                TextButton(
                    enabled = cents != null && cents > 0,
                    onClick = {
                        onSave(original.copy(
                            title = title.trim(), amountCents = cents ?: 0, category = category,
                            vendor = vendor.trim(), date = date.toEpochMillis(), notes = notes.trim(),
                        ))
                    },
                ) { Text("Save") }
            }
            OutlinedTextField(
                amount, { amount = it }, label = { Text("Amount") }, singleLine = true,
                prefix = { Text(java.util.Currency.getInstance(java.util.Locale.getDefault()).symbol) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                textStyle = MaterialTheme.typography.headlineSmall, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                title, { title = it }, label = { Text("What for") }, placeholder = { Text("Paint and rollers") }, singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences), modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(12.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ExpenseCategory.entries.forEach { c ->
                    FilterChip(category == c, { category = c }, label = { Text("${c.emoji()} ${c.label()}") })
                }
            }
            Spacer(Modifier.height(4.dp))
            OutlinedTextField(
                vendor, { vendor = it }, label = { Text("Store or contractor") }, singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words), modifier = Modifier.fillMaxWidth(),
            )
            ListItem(
                leadingContent = { Icon(Icons.Rounded.CalendarMonth, null) },
                headlineContent = { Text("Date") },
                trailingContent = { Text(date.shortLabel(), color = MaterialTheme.colorScheme.primary) },
                modifier = Modifier.clickable { pickDate = true },
            )
            OutlinedTextField(
                notes, { notes = it }, label = { Text("Notes") }, modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
        }
    }
    if (pickDate) DatePickerModal(date, onDismiss = { pickDate = false }) { date = it; pickDate = false }
}

// ---------------------------------------------------------------- Photos
