package app.onespace.ui.upkeep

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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DirectionsCar
import androidx.compose.material.icons.rounded.HomeRepairService
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.AssetCategory
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.repo.formatDistance
import app.onespace.data.repo.intervalLabel
import app.onespace.ui.components.EmptyState
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.components.readableWidth
import app.onespace.ui.plan.projects.Header
import app.onespace.ui.plan.MeterRow
import app.onespace.ui.plan.OverviewTile
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatDate
import app.onespace.util.formatMoney
import app.onespace.util.formatMonthYear
import app.onespace.util.toLocalDate
import kotlinx.coroutines.launch
import java.time.LocalDate

/**
 * The Upkeep tab, laid out like Projects: a search, the totals, what's coming up, then a card for
 * each item (and vehicle) that opens its own screen with its schedule and history.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UpkeepScreen(onOpenAsset: (String) -> Unit) {
    val vm = containerViewModel { UpkeepViewModel(it.upkeep) }
    val state by vm.state.collectAsStateWithLifecycle()
    var editTask by remember { mutableStateOf<UpkeepTaskEntity?>(null) }
    var newTask by remember { mutableStateOf(false) }
    var editLog by remember { mutableStateOf<UpkeepLogEntity?>(null) }
    var newLog by remember { mutableStateOf(false) }
    var newAsset by remember { mutableStateOf<AssetCategory?>(null) }
    var preset by remember { mutableStateOf<Pair<QuickTask, String?>?>(null) }
    var asking by remember { mutableStateOf<TaskUi?>(null) }
    var history by remember { mutableStateOf(false) }
    var showAllDue by rememberSaveable { mutableStateOf(false) }
    var upkeepScope by rememberSaveable { mutableStateOf(UpkeepScope.ALL) }
    var query by rememberSaveable { mutableStateOf("") }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState())
    val shown = remember(state, upkeepScope) { state.scoped(upkeepScope) }
    val accent = accentColor(4)

    fun log(t: UpkeepTaskEntity, mileage: Int?) {
        vm.complete(t, mileage) { prev, log ->
            scope.launch {
                val r = snackbar.showSnackbar("Logged \"${t.title}\"", actionLabel = "Undo", duration = SnackbarDuration.Short)
                if (r == SnackbarResult.ActionPerformed) vm.undo(prev, log)
            }
        }
    }
    fun complete(t: TaskUi) { if (t.asset?.isVehicle == true) asking = t else log(t.task, null) }
    fun addItem() { newAsset = if (upkeepScope == UpkeepScope.VEHICLES) AssetCategory.VEHICLE else AssetCategory.APPLIANCE }

    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = { LargeTopAppBar(title = { Text("Upkeep") }, scrollBehavior = scroll) },
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = ::addItem, icon = { Icon(Icons.Rounded.Add, null) },
                text = { Text(if (upkeepScope == UpkeepScope.VEHICLES) "Vehicle" else "Item") },
            )
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding).readableWidth(), contentPadding = PaddingValues(top = 8.dp, bottom = 120.dp)) {
            if (!state.loaded) return@LazyColumn
            if (state.assets.isEmpty() && state.tasks.isEmpty() && state.logs.isEmpty()) {
                item {
                    EmptyState(
                        Icons.Rounded.HomeRepairService, "Look after your home and car",
                        "Add the things you look after, like the furnace, the fridge or your car. Each one keeps its own schedule, " +
                            "service history, costs and warranty.",
                        actionLabel = "Add an item", onAction = ::addItem,
                    )
                }
                item(key = "quick") { QuickStart(vehicles = emptyList(), onQuick = vm::addQuick, onVehicleQuick = { q, v -> preset = q to v }, onAddVehicle = { newAsset = AssetCategory.VEHICLE }) }
                return@LazyColumn
            }

            item(key = "search") {
                OutlinedTextField(
                    query, { query = it },
                    placeholder = { Text("Search items, tasks, history…") },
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
            val words = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
            if (words.isNotEmpty()) {
                val found = state.items().filter { s -> words.all { it in s.searchText } }
                item(key = "search-count") {
                    Text(
                        if (found.isEmpty()) "Nothing matches \"${query.trim()}\"" else "${found.size} of ${state.items().size} items",
                        style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
                    )
                }
                items(found, key = { it.id }) { s ->
                    ItemCard(s, Modifier.padding(horizontal = 16.dp, vertical = 5.dp).animateItem()) { onOpenAsset(s.id) }
                }
                return@LazyColumn
            }

            // All, Home or Vehicles: narrows everything below.
            item(key = "filters") {
                FlowRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    UpkeepScope.entries.forEach { sc ->
                        val n = state.scoped(sc).items().size
                        FilterChip(upkeepScope == sc, { upkeepScope = sc }, label = { Text("${sc.label}  $n") })
                    }
                }
            }
            item(key = "overview") {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OverviewTile("Overdue", shown.overdue.toString(), Modifier.weight(1f), warn = shown.overdue > 0)
                    OverviewTile("Due soon", shown.dueSoon.toString(), Modifier.weight(1f))
                    OverviewTile("Spent in ${LocalDate.now().year}", formatMoney(shown.spentThisYear), Modifier.weight(1.4f))
                }
            }

            // Coming up: what needs doing now, with a Done button, so the common case needs no extra tap.
            val urgent = shown.tasks.filter { it.status != DueStatus.LATER }
            val dueList = if (showAllDue) shown.tasks else urgent
            item(key = "due-h") {
                Header("Coming up", if (urgent.isNotEmpty()) "${urgent.size} due" else null, accent, actionLabel = "Add task", onAction = { newTask = true })
            }
            if (shown.tasks.isEmpty()) {
                item(key = "quick") {
                    QuickStart(
                        vehicles = shown.assets.filter { it.isVehicle }, scope = upkeepScope,
                        onQuick = vm::addQuick, onVehicleQuick = { q, v -> preset = q to v }, onAddVehicle = { newAsset = AssetCategory.VEHICLE },
                    )
                }
            } else {
                if (dueList.isEmpty()) item(key = "due-none") {
                    val next = shown.tasks.minByOrNull { it.due }
                    Text(
                        "Nothing due this week." + (next?.let { " Next is ${it.task.title.lowercase()}, ${dueLabel(it).lowercase()}." } ?: ""),
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                    )
                }
                items(dueList, key = { "due-${it.task.id}" }) { t ->
                    TaskCard(t, onClick = { editTask = t.task }, onDone = { complete(t) }, modifier = Modifier.animateItem())
                }
                if (shown.tasks.size > urgent.size) item(key = "due-more") {
                    TextButton(onClick = { showAllDue = !showAllDue }, modifier = Modifier.padding(horizontal = 8.dp)) {
                        Text(if (showAllDue) "Show only what's due" else "Show all ${shown.tasks.size} tasks")
                    }
                }
            }

            // The items, most urgent first, like project cards.
            val itemList = shown.items().sortedWith(
                compareBy<ItemSummary> { it.status?.ordinal ?: Int.MAX_VALUE }
                    .thenBy { it.next?.due ?: Long.MAX_VALUE }
                    .thenBy { it.name.lowercase() }
            )
            item(key = "items-h") {
                Header(
                    when (upkeepScope) { UpkeepScope.VEHICLES -> "Vehicles"; UpkeepScope.HOME -> "Home items"; UpkeepScope.ALL -> "Items" },
                    itemList.size.takeIf { it > 0 }?.toString(), accent,
                    actionLabel = if (upkeepScope == UpkeepScope.VEHICLES) "Add vehicle" else "Add item", onAction = ::addItem,
                )
            }
            if (itemList.isEmpty()) item(key = "items-none") {
                Text(
                    if (upkeepScope == UpkeepScope.VEHICLES) "Add your car, truck or bike to keep its mileage, schedule and service record together."
                    else "Add the things you look after to keep model numbers, warranties and their history in one place.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                )
            }
            items(itemList, key = { "item-${it.id}" }) { s ->
                ItemCard(s, Modifier.padding(horizontal = 16.dp, vertical = 5.dp).animateItem()) { onOpenAsset(s.id) }
            }

            // The latest work, with the whole record a tap away.
            item(key = "history-h") {
                Header("History", null, accent, actionLabel = "Log work", onAction = { newLog = true })
            }
            if (shown.logs.isEmpty()) item(key = "history-none") {
                Text(
                    "Log repairs, installs and service visits with costs and who did the work. Handy for warranties and resale.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                )
            } else {
                items(shown.logs.take(3), key = { "log-${it.id}" }) { l -> LogRow(l, shown.asset(l.assetId), onClick = { editLog = l }) }
                if (shown.logs.size > 3) item(key = "history-all") {
                    TextButton(onClick = { history = true }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("See all ${shown.logs.size}") }
                }
            }
        }
    }

    asking?.let { t ->
        OdometerDialog(t, onDismiss = { asking = null }) { reading -> asking = null; log(t.task, reading) }
    }
    if (newTask || editTask != null || preset != null) TaskEditor(
        editTask, state.assets, presetAssetId = preset?.second, preset = preset?.first,
        onDismiss = { newTask = false; editTask = null; preset = null },
        onSave = { vm.saveTask(it); newTask = false; editTask = null; preset = null }, onDelete = vm::deleteTask,
    )
    if (newLog || editLog != null) LogEditor(
        editLog, state.assets, onDismiss = { newLog = false; editLog = null },
        onSave = { vm.saveLog(it); newLog = false; editLog = null }, onDelete = vm::deleteLog,
    )
    newAsset?.let { cat ->
        AssetEditor(
            null, onDismiss = { newAsset = null },
            onSave = { a -> vm.saveAsset(a); newAsset = null; onOpenAsset(a.id) },
            onDelete = {}, presetCategory = cat,
        )
    }
    if (history) HistorySheet(shown, onDismiss = { history = false }, onOpen = { editLog = it })
}

/** Starter chores for a new setup: one tap adds them. */
@Composable
private fun QuickStart(
    vehicles: List<AssetEntity>,
    scope: UpkeepScope = UpkeepScope.ALL,
    onQuick: (QuickTask) -> Unit,
    onVehicleQuick: (QuickTask, String?) -> Unit,
    onAddVehicle: () -> Unit,
) {
    Column {
        if (scope != UpkeepScope.VEHICLES) {
            Text("Home quick start", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                QuickTasks.forEach { q -> AssistChip(onClick = { onQuick(q) }, label = { Text(q.title) }, leadingIcon = { Icon(Icons.Rounded.Add, null) }) }
            }
        }
        if (scope != UpkeepScope.HOME) {
            Text("Vehicle quick start", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (vehicles.isEmpty()) {
                    AssistChip(onClick = onAddVehicle, label = { Text("Add your vehicle") }, leadingIcon = { Icon(Icons.Rounded.DirectionsCar, null) })
                } else vehicleQuickTasks().forEach { q ->
                    AssistChip(onClick = { onVehicleQuick(q, vehicles.first().id) }, label = { Text(q.title) }, leadingIcon = { Icon(Icons.Rounded.Add, null) })
                }
            }
        }
    }
}

/** An item as a compact card, like a project card: its tile, name, status, and how close the next job is. */
@Composable
fun ItemCard(s: ItemSummary, modifier: Modifier, onClick: () -> Unit) {
    Card(
        onClick = onClick, modifier = modifier.fillMaxWidth(), shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ItemTile(s, 56)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(s.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(
                        s.subLine(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(Modifier.width(8.dp))
                ItemStatusPill(s.status)
            }
            val next = s.next
            if (next != null) {
                Spacer(Modifier.height(8.dp))
                val share by animateFloatAsState(next.elapsed(), label = "due")
                MeterRow(null, next.task.title, share, itemStatusColor(next.status), trailing = shortDue(next), trailingColor = itemStatusColor(next.status), barHeight = 5.dp)
            }
            val facts = listOfNotNull(
                s.tasks.size.takeIf { it > 0 }?.let { "$it task${if (it == 1) "" else "s"}" },
                s.spent.takeIf { it > 0 }?.let { "${formatMoney(it)} spent" },
                s.asset?.warrantyUntil?.takeIf { it >= System.currentTimeMillis() }?.let { "Warranty to ${formatDate(it)}" },
            )
            if (facts.isNotEmpty()) Text(
                facts.joinToString("  ·  "), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp),
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HistorySheet(state: UpkeepState, onDismiss: () -> Unit, onOpen: (UpkeepLogEntity) -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Text("History", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 24.dp))
        LazyColumn(Modifier.fillMaxWidth().navigationBarsPadding(), contentPadding = PaddingValues(bottom = 24.dp)) {
            state.logs.groupBy { val d = it.doneAt.toLocalDate(); d.year * 100 + d.monthValue }.forEach { (key, logs) ->
                item(key = "m-$key") {
                    Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 4.dp), verticalAlignment = Alignment.Bottom) {
                        Text(formatMonthYear(logs.first().doneAt), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        val total = logs.sumOf { it.costCents ?: 0 }
                        if (total > 0) Text(formatMoney(total), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                items(logs, key = { it.id }) { l -> LogRow(l, state.asset(l.assetId), onClick = { onOpen(l) }) }
            }
        }
    }
}

@Composable
fun TaskCard(t: TaskUi, onClick: () -> Unit, onDone: () -> Unit, modifier: Modifier = Modifier) {
    Card(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBadge(t.asset?.category?.icon() ?: Icons.Rounded.HomeRepairService, t.asset?.category?.accent() ?: 4)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(t.task.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    listOfNotNull(t.asset?.name, t.task.intervalLabel()).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(statusColor(t.status)))
                    Spacer(Modifier.width(6.dp))
                    Text(dueLabel(t), style = MaterialTheme.typography.labelMedium, color = statusColor(t.status))
                }
            }
            FilledTonalButton(onClick = onDone, contentPadding = PaddingValues(horizontal = 14.dp)) {
                Icon(Icons.Rounded.Check, null, Modifier.size(18.dp))
                Spacer(Modifier.width(4.dp))
                Text("Done")
            }
        }
    }
}

@Composable
fun LogRow(l: UpkeepLogEntity, asset: AssetEntity?, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(l.kind.icon(), l.kind.accent(), 40)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(l.title, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Medium), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                listOfNotNull(formatDate(l.doneAt), l.kind.label(), asset?.name, l.mileage?.let { formatDistance(it) }, l.provider.ifBlank { null }).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        l.costCents?.let { Text(formatMoney(it), style = MaterialTheme.typography.titleSmall) }
    }
}

fun warrantyLabel(until: Long): String =
    if (until >= System.currentTimeMillis()) "Under warranty until ${formatDate(until)}" else "Warranty ended ${formatDate(until)}"
