package app.onespace.ui.upkeep

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.repo.distanceUnit
import app.onespace.data.repo.formatDistance
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.components.readableWidth
import app.onespace.ui.plan.projects.FactRow
import app.onespace.ui.plan.projects.Header
import app.onespace.ui.plan.projects.HeroButton
import app.onespace.ui.plan.MeterRow
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatDate
import app.onespace.util.formatMoney
import app.onespace.util.relativeTime
import app.onespace.util.toLocalDate
import kotlinx.coroutines.launch

/**
 * One item's screen, laid out like a project's: a plate in the item's color, an overview card,
 * then its schedule and its history with costs. [assetId] is [GENERAL_ID] for upkeep not tied to an item.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AssetDetailScreen(assetId: String, onBack: () -> Unit) {
    val vm = containerViewModel { UpkeepViewModel(it.upkeep) }
    val state by vm.state.collectAsStateWithLifecycle()
    var editAsset by remember { mutableStateOf(false) }
    var editTask by remember { mutableStateOf<UpkeepTaskEntity?>(null) }
    var newTask by remember { mutableStateOf(false) }
    var editLog by remember { mutableStateOf<UpkeepLogEntity?>(null) }
    var newLog by remember { mutableStateOf(false) }
    var preset by remember { mutableStateOf<QuickTask?>(null) }
    var asking by remember { mutableStateOf<TaskUi?>(null) }
    var editMileage by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()

    if (!state.loaded) return
    val item = state.item(assetId) ?: return
    val asset = item.asset
    val presetId = asset?.id
    val accent = accentColor(item.accentIndex())
    val tasks = item.tasks.sortedWith(compareBy<TaskUi> { it.status.ordinal }.thenBy { it.due })
    val logs = item.logs.sortedByDescending { it.doneAt }

    fun log(t: UpkeepTaskEntity, mileage: Int?) {
        vm.complete(t, mileage) { prev, log ->
            scope.launch {
                if (snackbar.showSnackbar("Logged \"${t.title}\"", "Undo") == SnackbarResult.ActionPerformed) vm.undo(prev, log)
            }
        }
    }
    val scrolled by remember { derivedStateOf { list.firstVisibleItemIndex > 0 } }
    val barColor by animateColorAsState(if (scrolled) MaterialTheme.colorScheme.surfaceContainer else Color.Transparent, label = "bar")

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        LazyColumn(
            state = list, modifier = Modifier.fillMaxSize().readableWidth(),
            contentPadding = PaddingValues(
                top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 64.dp,
                bottom = 48.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(),
            ),
        ) {
            item(key = "plate") {
                ItemPlate(item, onEdit = if (asset != null) ({ editAsset = true }) else null, onMileage = if (asset?.isVehicle == true) ({ editMileage = true }) else null)
            }
            item(key = "overview") {
                Header("Overview", null, accent)
                ItemOverviewCard(item, accent, onEdit = if (asset != null) ({ editAsset = true }) else null)
            }

            // Schedule
            item(key = "tasks-h") {
                Header("Schedule", item.dueCount.takeIf { it > 0 }?.let { "$it due" }, accent, actionLabel = "Add task", onAction = { newTask = true })
            }
            if (tasks.isEmpty()) item(key = "tasks-none") {
                Text(
                    "Add the jobs that come around again, like a filter change or a service, and Onespace tells you when they're due.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                )
            }
            items(tasks, key = { "t-${it.task.id}" }) { t ->
                TaskCard(t, onClick = { editTask = t.task }, onDone = { if (asset?.isVehicle == true) asking = t else log(t.task, null) }, modifier = Modifier.animateItem())
            }
            val have = tasks.map { it.task.title.lowercase() }.toSet()
            val suggestions = when {
                asset?.isVehicle == true -> vehicleQuickTasks()
                asset == null -> QuickTasks
                else -> emptyList()
            }.filter { it.title.lowercase() !in have }
            if (suggestions.isNotEmpty()) item(key = "suggest") {
                Text(
                    if (tasks.isEmpty()) "Common upkeep to start with" else "More common upkeep",
                    style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 4.dp),
                )
                FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    suggestions.forEach { q ->
                        AssistChip(onClick = { preset = q }, label = { Text(q.title) }, leadingIcon = { Icon(Icons.Rounded.Add, null) })
                    }
                }
            }

            // History, with what it cost
            item(key = "logs-h") {
                Header("History", item.spent.takeIf { it > 0 }?.let(::formatMoney), accent, actionLabel = "Log work", onAction = { newLog = true })
            }
            item(key = "logs") { HistoryCard(logs, onOpen = { editLog = it }) }
        }

        TopAppBar(
            title = { if (scrolled) Text(item.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = { HeroButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", false, onBack) },
            actions = {
                if (asset != null) {
                    HeroButton(Icons.Rounded.Edit, "Edit details", false) { editAsset = true }
                    Box {
                        HeroButton(Icons.Rounded.MoreVert, "More", false) { menu = true }
                        DropdownMenu(menu, { menu = false }) {
                            if (asset.isVehicle) DropdownMenuItem(
                                text = { Text("Update mileage") }, leadingIcon = { Icon(Icons.Rounded.Speed, null) },
                                onClick = { menu = false; editMileage = true },
                            )
                            DropdownMenuItem(
                                text = { Text(if (asset.isVehicle) "Delete vehicle" else "Delete item", color = MaterialTheme.colorScheme.error) },
                                leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                                onClick = { menu = false; confirmDelete = true },
                            )
                        }
                    }
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = barColor),
        )
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).navigationBarsPadding())
    }

    if (editAsset && asset != null) AssetEditor(asset, { editAsset = false }, { vm.saveAsset(it); editAsset = false }, { vm.deleteAsset(it); onBack() })
    if (confirmDelete && asset != null) ConfirmDialog(
        if (asset.isVehicle) "Delete this vehicle?" else "Delete this item?",
        "Its schedule and history stay, under Around the house.",
        "Delete", onDismiss = { confirmDelete = false },
        onConfirm = { confirmDelete = false; vm.deleteAsset(asset); onBack() },
    )
    if (newTask || editTask != null || preset != null) TaskEditor(
        editTask, state.assets, presetAssetId = presetId, preset = preset,
        onDismiss = { newTask = false; editTask = null; preset = null },
        onSave = { vm.saveTask(it); newTask = false; editTask = null; preset = null }, onDelete = vm::deleteTask,
    )
    asking?.let { t -> OdometerDialog(t, onDismiss = { asking = null }) { reading -> asking = null; log(t.task, reading) } }
    if (editMileage && asset != null) MileageDialog(asset.odometer, onDismiss = { editMileage = false }) { vm.recordOdometer(asset.id, it); editMileage = false }
    if (newLog || editLog != null) LogEditor(
        editLog, state.assets, presetAssetId = presetId, onDismiss = { newLog = false; editLog = null },
        onSave = { vm.saveLog(it); newLog = false; editLog = null }, onDelete = vm::deleteLog,
    )
}

/** The top of an item, like a project's plate: its icon, name, what it is, and where it stands. */
@Composable
private fun ItemPlate(item: ItemSummary, onEdit: (() -> Unit)?, onMileage: (() -> Unit)?) {
    val accent = accentColor(item.accentIndex())
    val a = item.asset
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(RoundedCornerShape(28.dp))
            .background(Brush.linearGradient(listOf(accent.copy(alpha = 0.22f), accent.copy(alpha = 0.06f))))
            .then(if (onEdit != null) Modifier.clickable(onClickLabel = "Edit details", onClick = onEdit) else Modifier)
            .padding(18.dp),
    ) {
        ItemTile(item, 60)
        Spacer(Modifier.height(12.dp))
        Text(item.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Text(
            if (a == null) item.subLine() else listOf(a.category.label(), a.location).filter { it.isNotBlank() }.joinToString("  ·  "),
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            ItemStatusPill(item.status)
            if (onMileage != null) {
                Row(
                    Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surface.copy(alpha = 0.7f))
                        .clickable(onClickLabel = "Update mileage", onClick = onMileage)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Rounded.Speed, null, Modifier.size(16.dp), tint = accent)
                    Spacer(Modifier.width(6.dp))
                    Text(a?.odometer?.let { formatDistance(it) } ?: "Add mileage", style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

/** The item's facts in one card: how close the next job is, the warranty, then the details. Tap to edit. */
@Composable
private fun ItemOverviewCard(item: ItemSummary, accent: Color, onEdit: (() -> Unit)?) {
    val a = item.asset
    val now = System.currentTimeMillis()
    Card(
        onClick = { onEdit?.invoke() }, enabled = onEdit != null, shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
            disabledContainerColor = MaterialTheme.colorScheme.surfaceContainerLow,
            disabledContentColor = MaterialTheme.colorScheme.onSurface,
        ),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            val next = item.next
            if (next != null) {
                val share by animateFloatAsState(next.elapsed(now), label = "next")
                val c = itemStatusColor(next.status)
                MeterRow(null, "Next: ${next.task.title}", share, c, trailing = shortDue(next), trailingColor = c)
            }
            val bought = a?.purchasedAt
            val until = a?.warrantyUntil
            if (until != null && bought != null && until > bought) {
                val over = until < now
                MeterRow(
                    null, if (over) "Warranty ended" else "Warranty", ((now - bought) / (until - bought).toFloat()).coerceIn(0f, 1f),
                    if (over) accentColor(7) else accentColor(3),
                    trailing = if (over) formatDate(until) else "to ${formatDate(until)}",
                    trailingColor = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (next != null || (until != null && bought != null)) Spacer(Modifier.height(6.dp))
            val facts: List<Pair<String, String?>> = when {
                a == null -> emptyList()
                a.isVehicle -> listOf(
                    "Year" to a.year?.toString(), "Make" to a.brand, "Model" to a.model, "Plate" to a.plate, "VIN" to a.serial,
                    "Odometer" to a.odometer?.let { formatDistance(it) + (a.odometerAt?.let { at -> "  ·  ${relativeTime(at)}" } ?: "") },
                )
                else -> listOf("Location" to a.location, "Brand" to a.brand, "Model" to a.model, "Serial" to a.serial)
            } + listOf(
                "Purchased" to a?.purchasedAt?.let(::formatDate),
                "Warranty" to a?.warrantyUntil?.takeIf { bought == null }?.let(::warrantyLabel),
                "Tasks" to item.tasks.size.takeIf { it > 0 }?.toString(),
                "Spent" to item.spent.takeIf { it > 0 }?.let(::formatMoney),
                "Last done" to item.logs.maxByOrNull { it.doneAt }?.let { "${it.title}, ${formatDate(it.doneAt)}" },
            )
            val filled = facts.filter { !it.second.isNullOrBlank() }
            filled.forEach { (label, value) -> FactRow(label, value) }
            if (filled.isEmpty() && next == null) Text(
                if (a == null) "Chores for the whole house, like gutters and smoke alarms, live here."
                else "Tap to add the brand, model, serial and warranty.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (a != null && a.notes.isNotBlank()) {
                HorizontalDivider(Modifier.padding(vertical = 10.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                Text(a.notes, style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

/** Work done, grouped by year with subtotals, then the total: like a project's costs. */
@Composable
private fun HistoryCard(logs: List<UpkeepLogEntity>, onOpen: (UpkeepLogEntity) -> Unit) {
    if (logs.isEmpty()) {
        Text(
            "Log repairs, installs and service visits with what they cost and who did the work. Handy for warranties and resale.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        )
        return
    }
    val total = logs.sumOf { it.costCents ?: 0 }
    Card(
        shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(vertical = 6.dp)) {
            logs.groupBy { it.doneAt.toLocalDate().year }.forEach { (year, list) ->
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(year.toString(), style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                    val sub = list.sumOf { it.costCents ?: 0 }
                    if (sub > 0) Text(formatMoney(sub), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                list.forEach { l ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onOpen(l) }.padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconBadge(l.kind.icon(), l.kind.accent(), 32)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(l.title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOfNotNull(formatDate(l.doneAt), l.kind.label(), l.mileage?.let { formatDistance(it) }, l.provider.ifBlank { null }).joinToString("  ·  "),
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                        l.costCents?.let { Text(formatMoney(it), style = MaterialTheme.typography.bodyLarge) }
                    }
                }
            }
            if (total > 0) {
                HorizontalDivider(Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                    Text("Total", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    Text(formatMoney(total), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun MileageDialog(current: Int?, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    var reading by remember { mutableStateOf(current?.toString() ?: "") }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Rounded.Speed, null) },
        title = { Text("Odometer") },
        text = { NumberField(reading, { reading = it }, "Current reading", distanceUnit(), Modifier.fillMaxWidth()) },
        confirmButton = { Button(onClick = { reading.toIntOrNull()?.let(onSave) }, enabled = reading.toIntOrNull() != null) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
