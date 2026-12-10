package app.onespace.ui.upkeep

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.DirectionsCar
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Inventory2
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.onespace.data.db.AssetCategory
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.IntervalUnit
import app.onespace.data.db.LogKind
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.repo.distanceUnit
import app.onespace.data.repo.formatDistance
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.DatePickerModal
import app.onespace.util.formatDateLong
import app.onespace.util.newId
import app.onespace.util.toEpochMillis
import app.onespace.util.toLocalDate
import java.math.BigDecimal
import java.time.LocalDate

@Composable
private fun EditorSheet(
    title: String,
    canDelete: Boolean,
    onDismiss: () -> Unit,
    onDelete: () -> Unit,
    saveEnabled: Boolean,
    onSave: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    var confirm by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                if (canDelete) IconButton(onClick = { confirm = true }) {
                    Icon(Icons.Rounded.DeleteOutline, "Delete", tint = MaterialTheme.colorScheme.error)
                }
            }
            content()
            Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                Button(onClick = onSave, enabled = saveEnabled) { Text("Save") }
            }
        }
    }
    if (confirm) ConfirmDialog("Delete?", "This can't be undone.", "Delete", { confirm = false }, onDelete)
}

@Composable
private fun DateRow(label: String, icon: ImageVector, date: Long?, onPick: (Long?) -> Unit, clearable: Boolean = false) {
    var open by remember { mutableStateOf(false) }
    ListItem(
        overlineContent = { Text(label) },
        headlineContent = { Text(date?.let { formatDateLong(it) } ?: "Not set") },
        leadingContent = { Icon(icon, null) },
        trailingContent = if (clearable && date != null) {
            { TextButton(onClick = { onPick(null) }) { Text("Clear") } }
        } else null,
        modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { open = true },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
    if (open) DatePickerModal(date?.toLocalDate() ?: LocalDate.now(), { open = false }) { onPick(it.toEpochMillis()) }
}

@Composable
private fun AssetDropdown(assets: List<AssetEntity>, selected: String?, onSelect: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        ListItem(
            overlineContent = { Text("Item") },
            headlineContent = { Text(assets.firstOrNull { it.id == selected }?.name ?: "None") },
            leadingContent = { Icon(Icons.Rounded.Inventory2, null) },
            modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable { open = true },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text("None") }, onClick = { onSelect(null); open = false })
            assets.forEach { a ->
                DropdownMenuItem(
                    text = { Text(a.name) }, leadingIcon = { Icon(a.category.icon(), null) },
                    onClick = { onSelect(a.id); open = false },
                )
            }
        }
    }
}

@Composable
fun TaskEditor(
    initial: UpkeepTaskEntity?,
    assets: List<AssetEntity>,
    presetAssetId: String? = null,
    preset: QuickTask? = null,
    onDismiss: () -> Unit,
    onSave: (UpkeepTaskEntity) -> Unit,
    onDelete: (UpkeepTaskEntity) -> Unit,
) {
    var title by remember { mutableStateOf(initial?.title ?: preset?.title ?: "") }
    var assetId by remember { mutableStateOf(initial?.assetId ?: presetAssetId) }
    var value by remember { mutableStateOf((initial?.intervalValue ?: preset?.value ?: 3).toString()) }
    var unit by remember { mutableStateOf(initial?.intervalUnit ?: preset?.unit ?: IntervalUnit.MONTHS) }
    var everyDistance by remember { mutableStateOf((initial?.intervalDistance ?: preset?.distance)?.toString() ?: "") }
    var lastDistance by remember { mutableStateOf(initial?.lastDoneDistance?.toString() ?: "") }
    val asset = assets.firstOrNull { it.id == assetId }
    val vehicle = asset?.isVehicle == true
    val distUnit = remember { distanceUnit() }
    var lastDone by remember { mutableStateOf(initial?.lastDoneAt) }
    var startAt by remember { mutableStateOf(initial?.startAt ?: System.currentTimeMillis()) }
    var remind by remember { mutableStateOf(initial?.remind ?: true) }
    var notes by remember { mutableStateOf(initial?.notes ?: "") }

    EditorSheet(
        title = if (initial == null) "New upkeep task" else "Edit task",
        canDelete = initial != null, onDismiss = onDismiss, onDelete = { initial?.let(onDelete); onDismiss() },
        saveEnabled = title.isNotBlank() && (value.toIntOrNull() ?: 0) > 0,
        onSave = {
            onSave(
                UpkeepTaskEntity(
                    id = initial?.id ?: newId(), assetId = assetId, title = title.trim(),
                    intervalValue = value.toInt(), intervalUnit = unit, startAt = startAt, lastDoneAt = lastDone,
                    notes = notes, remind = remind, createdAt = initial?.createdAt ?: System.currentTimeMillis(),
                    intervalDistance = if (vehicle) everyDistance.toIntOrNull()?.takeIf { it > 0 } else null,
                    lastDoneDistance = if (vehicle) lastDistance.toIntOrNull() ?: asset?.odometer?.takeIf { initial == null && everyDistance.isNotBlank() } else null,
                )
            )
        },
    ) {
        AssetDropdown(assets, assetId) { assetId = it }
        if (initial == null) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                (if (vehicle) vehicleQuickTasks(distUnit) else QuickTasks).forEach { q ->
                    FilterChip(
                        selected = title == q.title, label = { Text(q.title) },
                        onClick = { title = q.title; value = q.value.toString(); unit = q.unit; everyDistance = q.distance?.toString() ?: "" },
                    )
                }
            }
        }
        OutlinedTextField(title, { title = it }, label = { Text("Task") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Text(if (vehicle) "Repeats every (whichever comes first)" else "Repeats every", style = MaterialTheme.typography.labelLarge)
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value, { v -> value = v.filter { it.isDigit() }.take(3) }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.width(76.dp),
            )
            Spacer(Modifier.width(12.dp))
            SingleChoiceSegmentedButtonRow(Modifier.weight(1f)) {
                val opts = listOf(IntervalUnit.DAYS to "Days", IntervalUnit.WEEKS to "Wks", IntervalUnit.MONTHS to "Mos", IntervalUnit.YEARS to "Yrs")
                opts.forEachIndexed { i, (u, l) ->
                    SegmentedButton(selected = unit == u, onClick = { unit = u }, shape = SegmentedButtonDefaults.itemShape(i, opts.size)) {
                        Text(l, maxLines = 1)
                    }
                }
            }
        }
        if (vehicle) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                NumberField(everyDistance, { everyDistance = it }, "or every", distUnit, Modifier.weight(1f))
                NumberField(lastDistance, { lastDistance = it }, "Last done at", distUnit, Modifier.weight(1f))
            }
            asset?.odometer?.let {
                Text(
                    "Odometer reads ${formatDistance(it, distUnit)}. Leave \"Last done at\" empty to count from today's reading.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (lastDone == null) DateRow("First due", Icons.Rounded.CalendarMonth, startAt, { if (it != null) startAt = it })
        DateRow("Last done", Icons.Rounded.CalendarMonth, lastDone, { lastDone = it }, clearable = true)
        ListItem(
            headlineContent = { Text("Remind me when due") },
            leadingContent = { Icon(Icons.Rounded.Notifications, null) },
            trailingContent = { Switch(remind, { remind = it }) },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
        OutlinedTextField(notes, { notes = it }, label = { Text("Notes, part numbers, sizes…") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
    }
}

@Composable
fun LogEditor(
    initial: UpkeepLogEntity?,
    assets: List<AssetEntity>,
    presetAssetId: String? = null,
    onDismiss: () -> Unit,
    onSave: (UpkeepLogEntity) -> Unit,
    onDelete: (UpkeepLogEntity) -> Unit,
) {
    var title by remember { mutableStateOf(initial?.title ?: "") }
    var kind by remember { mutableStateOf(initial?.kind ?: LogKind.REPAIR) }
    var assetId by remember { mutableStateOf(initial?.assetId ?: presetAssetId) }
    var date by remember { mutableStateOf(initial?.doneAt ?: System.currentTimeMillis()) }
    var cost by remember {
        mutableStateOf(initial?.costCents?.let { BigDecimal.valueOf(it).movePointLeft(2).stripTrailingZeros().toPlainString() } ?: "")
    }
    var provider by remember { mutableStateOf(initial?.provider ?: "") }
    var notes by remember { mutableStateOf(initial?.notes ?: "") }
    var mileage by remember { mutableStateOf(initial?.mileage?.toString() ?: "") }
    val vehicle = assets.firstOrNull { it.id == assetId }?.isVehicle == true

    EditorSheet(
        title = if (initial == null) "Log work" else "Edit entry",
        canDelete = initial != null, onDismiss = onDismiss, onDelete = { initial?.let(onDelete); onDismiss() },
        saveEnabled = title.isNotBlank(),
        onSave = {
            onSave(
                UpkeepLogEntity(
                    id = initial?.id ?: newId(), assetId = assetId, taskId = initial?.taskId, title = title.trim(), kind = kind,
                    doneAt = date, costCents = app.onespace.util.parseMoneyToCents(cost), provider = provider.trim(), notes = notes,
                    mileage = if (vehicle) mileage.toIntOrNull() else null,
                )
            )
        },
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LogKind.entries.forEach { k ->
                FilterChip(
                    selected = kind == k, onClick = { kind = k }, label = { Text(k.label()) },
                    leadingIcon = { Icon(k.icon(), null) },
                )
            }
        }
        OutlinedTextField(title, { title = it }, label = { Text("What was done?") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(
                cost, { cost = it.filter { c -> c.isDigit() || c == '.' || c == ',' } }, label = { Text("Cost") },
                singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.weight(1f),
            )
            OutlinedTextField(provider, { provider = it }, label = { Text("Who did it") }, singleLine = true, modifier = Modifier.weight(1.4f))
        }
        DateRow("Date", Icons.Rounded.CalendarMonth, date, { if (it != null) date = it })
        AssetDropdown(assets, assetId) { assetId = it }
        if (vehicle) NumberField(mileage, { mileage = it }, "Odometer", distanceUnit(), Modifier.fillMaxWidth())
        OutlinedTextField(notes, { notes = it }, label = { Text("Notes") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
    }
}

@Composable
fun AssetEditor(
    initial: AssetEntity?,
    onDismiss: () -> Unit,
    onSave: (AssetEntity) -> Unit,
    onDelete: (AssetEntity) -> Unit,
    presetCategory: AssetCategory? = null,
) {
    var name by remember { mutableStateOf(initial?.name ?: "") }
    var category by remember { mutableStateOf(initial?.category ?: presetCategory ?: AssetCategory.APPLIANCE) }
    var location by remember { mutableStateOf(initial?.location ?: "") }
    var brand by remember { mutableStateOf(initial?.brand ?: "") }
    var model by remember { mutableStateOf(initial?.model ?: "") }
    var serial by remember { mutableStateOf(initial?.serial ?: "") }
    var purchased by remember { mutableStateOf(initial?.purchasedAt) }
    var warranty by remember { mutableStateOf(initial?.warrantyUntil) }
    var notes by remember { mutableStateOf(initial?.notes ?: "") }
    var year by remember { mutableStateOf(initial?.year?.toString() ?: "") }
    var plate by remember { mutableStateOf(initial?.plate ?: "") }
    var odometer by remember { mutableStateOf(initial?.odometer?.toString() ?: "") }
    val vehicle = category == AssetCategory.VEHICLE
    // A car can go by "2019 Honda CR-V" without typing a separate name.
    val autoName = listOf(year, brand, model).filter { it.isNotBlank() }.joinToString(" ")
    val finalName = name.trim().ifBlank { if (vehicle) autoName else "" }

    EditorSheet(
        title = when {
            initial == null && vehicle -> "New vehicle"
            initial == null -> "New home item"
            vehicle -> "Edit vehicle"
            else -> "Edit home item"
        },
        canDelete = initial != null, onDismiss = onDismiss, onDelete = { initial?.let(onDelete); onDismiss() },
        saveEnabled = finalName.isNotBlank(),
        onSave = {
            val reading = if (vehicle) odometer.toIntOrNull() else null
            onSave(
                AssetEntity(
                    id = initial?.id ?: newId(), name = finalName, category = category, location = location.trim(),
                    brand = brand.trim(), model = model.trim(), serial = serial.trim(), purchasedAt = purchased,
                    warrantyUntil = warranty, notes = notes, createdAt = initial?.createdAt ?: System.currentTimeMillis(),
                    year = if (vehicle) year.toIntOrNull() else null,
                    plate = if (vehicle) plate.trim() else "",
                    odometer = reading,
                    odometerAt = if (reading == null) null else if (reading == initial?.odometer) initial.odometerAt else System.currentTimeMillis(),
                )
            )
        },
    ) {
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            SegmentedButton(
                selected = !vehicle, onClick = { if (vehicle) category = AssetCategory.APPLIANCE },
                shape = SegmentedButtonDefaults.itemShape(0, 2), icon = { Icon(Icons.Rounded.Home, null) },
            ) { Text("Home") }
            SegmentedButton(
                selected = vehicle, onClick = { category = AssetCategory.VEHICLE },
                shape = SegmentedButtonDefaults.itemShape(1, 2), icon = { Icon(Icons.Rounded.DirectionsCar, null) },
            ) { Text("Vehicle") }
        }
        if (vehicle) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                NumberField(year, { year = it.take(4) }, "Year", null, Modifier.weight(0.8f))
                OutlinedTextField(brand, { brand = it }, label = { Text("Make") }, singleLine = true, modifier = Modifier.weight(1f))
                OutlinedTextField(model, { model = it }, label = { Text("Model") }, singleLine = true, modifier = Modifier.weight(1f))
            }
            OutlinedTextField(
                name, { name = it }, label = { Text("Nickname (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                placeholder = { Text(autoName.ifBlank { "Family car" }) },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                NumberField(odometer, { odometer = it }, "Odometer", distanceUnit(), Modifier.weight(1f))
                OutlinedTextField(plate, { plate = it.uppercase() }, label = { Text("Plate") }, singleLine = true, modifier = Modifier.weight(1f))
            }
            OutlinedTextField(serial, { serial = it.uppercase() }, label = { Text("VIN") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        } else {
            OutlinedTextField(name, { name = it }, label = { Text("Name (e.g. Dishwasher)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HomeCategories.forEach { c ->
                    FilterChip(selected = category == c, onClick = { category = c }, label = { Text(c.label()) },
                        leadingIcon = { Icon(c.icon(), null) })
                }
            }
            OutlinedTextField(location, { location = it }, label = { Text("Location (e.g. Kitchen)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(brand, { brand = it }, label = { Text("Brand") }, singleLine = true, modifier = Modifier.weight(1f))
                OutlinedTextField(model, { model = it }, label = { Text("Model") }, singleLine = true, modifier = Modifier.weight(1f))
            }
            OutlinedTextField(serial, { serial = it }, label = { Text("Serial number") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        }
        DateRow("Purchased", Icons.Rounded.CalendarMonth, purchased, { purchased = it }, clearable = true)
        DateRow("Warranty until", Icons.Rounded.Verified, warranty, { warranty = it }, clearable = true)
        OutlinedTextField(notes, { notes = it }, label = { Text(if (vehicle) "Notes (tire size, oil type…)" else "Notes") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
        Spacer(Modifier.height(4.dp))
    }
}

@Composable
fun NumberField(value: String, onChange: (String) -> Unit, label: String, suffix: String?, modifier: Modifier) {
    OutlinedTextField(
        value, { v -> onChange(v.filter { it.isDigit() }.take(7)) }, label = { Text(label) }, singleLine = true,
        suffix = suffix?.let { { Text(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = modifier,
    )
}

/**
 * Asks for the odometer when a vehicle chore is marked done, so the next one can be due by distance.
 * Leaving it empty still logs the work.
 */
@Composable
fun OdometerDialog(t: TaskUi, onDismiss: () -> Unit, onConfirm: (Int?) -> Unit) {
    var reading by remember { mutableStateOf(t.asset?.odometer?.toString() ?: "") }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Rounded.Speed, null) },
        title = { Text("Log \"${t.task.title}\"") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("What does the odometer read? Onespace uses it to tell when this is due next.")
                NumberField(reading, { reading = it }, "Odometer", distanceUnit(), Modifier.fillMaxWidth())
            }
        },
        confirmButton = { Button(onClick = { onConfirm(reading.toIntOrNull()) }) { Text("Log it") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
