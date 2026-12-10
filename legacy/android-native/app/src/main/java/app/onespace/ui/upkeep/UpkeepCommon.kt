package app.onespace.ui.upkeep

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Air
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.DirectionsCar
import androidx.compose.material.icons.rounded.ElectricalServices
import androidx.compose.material.icons.rounded.FactCheck
import androidx.compose.material.icons.rounded.Handyman
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Inventory2
import androidx.compose.material.icons.rounded.Kitchen
import androidx.compose.material.icons.rounded.Plumbing
import androidx.compose.material.icons.rounded.Roofing
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Upgrade
import androidx.compose.material.icons.rounded.Yard
import androidx.compose.material.icons.rounded.AddHome
import androidx.compose.material.icons.rounded.HomeRepairService
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.graphics.Brush
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.UpkeepLogEntity
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.onespace.data.db.AssetCategory
import app.onespace.data.db.LogKind
import app.onespace.data.repo.formatDistance
import app.onespace.ui.theme.accentColor

fun AssetCategory.label() = when (this) {
    AssetCategory.APPLIANCE -> "Appliance"
    AssetCategory.HVAC -> "Heating & cooling"
    AssetCategory.PLUMBING -> "Plumbing"
    AssetCategory.ELECTRICAL -> "Electrical"
    AssetCategory.ROOF_EXTERIOR -> "Roof & exterior"
    AssetCategory.YARD -> "Yard & garden"
    AssetCategory.VEHICLE -> "Vehicle"
    AssetCategory.SAFETY -> "Safety"
    AssetCategory.OTHER -> "Other"
}

fun AssetCategory.icon(): ImageVector = when (this) {
    AssetCategory.APPLIANCE -> Icons.Rounded.Kitchen
    AssetCategory.HVAC -> Icons.Rounded.Air
    AssetCategory.PLUMBING -> Icons.Rounded.Plumbing
    AssetCategory.ELECTRICAL -> Icons.Rounded.ElectricalServices
    AssetCategory.ROOF_EXTERIOR -> Icons.Rounded.Roofing
    AssetCategory.YARD -> Icons.Rounded.Yard
    AssetCategory.VEHICLE -> Icons.Rounded.DirectionsCar
    AssetCategory.SAFETY -> Icons.Rounded.Security
    AssetCategory.OTHER -> Icons.Rounded.Inventory2
}

fun AssetCategory.accent() = ordinal

fun LogKind.label() = when (this) {
    LogKind.MAINTENANCE -> "Maintenance"
    LogKind.REPAIR -> "Repair"
    LogKind.INSTALL -> "Install"
    LogKind.INSPECTION -> "Inspection"
    LogKind.UPGRADE -> "Upgrade"
}

fun LogKind.icon(): ImageVector = when (this) {
    LogKind.MAINTENANCE -> Icons.Rounded.Build
    LogKind.REPAIR -> Icons.Rounded.Handyman
    LogKind.INSTALL -> Icons.Rounded.AddHome
    LogKind.INSPECTION -> Icons.Rounded.FactCheck
    LogKind.UPGRADE -> Icons.Rounded.Upgrade
}

fun LogKind.accent() = when (this) {
    LogKind.MAINTENANCE -> 4
    LogKind.REPAIR -> 1
    LogKind.INSTALL -> 3
    LogKind.INSPECTION -> 5
    LogKind.UPGRADE -> 0
}

@Composable
fun IconBadge(icon: ImageVector, accent: Int, size: Int = 44) =
    app.onespace.ui.components.GlyphTile(accentColor(accent), size.dp, icon)

@Composable
fun statusColor(s: DueStatus): Color = when (s) {
    DueStatus.OVERDUE -> androidx.compose.material3.MaterialTheme.colorScheme.error
    DueStatus.TODAY -> accentColor(2)
    DueStatus.SOON -> accentColor(4)
    DueStatus.LATER -> androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant
}

fun dueLabel(t: TaskUi): String {
    val time = when {
        t.daysUntil < -1 -> "${-t.daysUntil} days overdue"
        t.daysUntil == -1L -> "1 day overdue"
        t.daysUntil == 0L -> "Due today"
        t.daysUntil == 1L -> "Due tomorrow"
        t.daysUntil < 14 -> "Due in ${t.daysUntil} days"
        t.daysUntil < 60 -> "Due in ${t.daysUntil / 7} weeks"
        else -> "Due in ${t.daysUntil / 30} months"
    }
    val left = t.distanceLeft ?: return time
    val distance = when {
        left < 0 -> "${formatDistance(-left)} overdue"
        left == 0 -> "Due now by mileage"
        else -> "${formatDistance(left)} to go"
    }
    return if (t.dueByDistance) distance else "$time · $distance"
}

/** Home categories, in the order the editor offers them (vehicles have their own switch). */
val HomeCategories = AssetCategory.entries.filter { it != AssetCategory.VEHICLE }

/** "2019 · ABC 123 · 45,210 mi" for a vehicle card. */
fun vehicleLine(a: app.onespace.data.db.AssetEntity): String = listOfNotNull(
    a.year?.toString(),
    listOf(a.brand, a.model).filter { it.isNotBlank() }.joinToString(" ").ifBlank { null },
    a.plate.ifBlank { null },
    a.odometer?.let { formatDistance(it) },
).joinToString(" · ")

// ---------------------------------------------------------------- Items, the way Projects shows projects

/** Route id for the upkeep that isn't tied to any one item. */
const val GENERAL_ID = "general"

/** One item (or the "Around the house" group when [asset] is null) with its schedule and history. */
data class ItemSummary(
    val asset: AssetEntity?,
    val tasks: List<TaskUi>,
    val logs: List<UpkeepLogEntity>,
) {
    val id: String get() = asset?.id ?: GENERAL_ID
    val name: String get() = asset?.name?.ifBlank { null } ?: if (asset == null) "Around the house" else "Untitled item"
    /** The task to do next: the most urgent, then the soonest. */
    val next: TaskUi? get() = tasks.minWithOrNull(compareBy<TaskUi> { it.status.ordinal }.thenBy { it.due })
    /** The most urgent status among its tasks, or null with nothing scheduled. */
    val status: DueStatus? get() = next?.status
    val spent: Long get() = logs.sumOf { it.costCents ?: 0 }
    val dueCount: Int get() = tasks.count { it.status != DueStatus.LATER }
    val searchText: String by lazy {
        (listOfNotNull(name, asset?.location, asset?.brand, asset?.model, asset?.serial, asset?.plate, asset?.notes, asset?.category?.label()) +
            tasks.map { it.task.title } + logs.flatMap { listOf(it.title, it.provider, it.notes) })
            .joinToString(" ").lowercase()
    }
}

fun UpkeepState.items(): List<ItemSummary> {
    val list = assets.map { a -> ItemSummary(a, tasks.filter { it.task.assetId == a.id }, logs.filter { it.assetId == a.id }) }
    val known = assets.map { it.id }.toSet()
    val loose = ItemSummary(null, tasks.filter { it.task.assetId !in known }, logs.filter { it.assetId == null || it.assetId !in known })
    return if (loose.tasks.isEmpty() && loose.logs.isEmpty()) list else list + loose
}

fun UpkeepState.item(id: String): ItemSummary? = items().firstOrNull { it.id == id }
    ?: if (id == GENERAL_ID) ItemSummary(null, emptyList(), emptyList()) else null

fun ItemSummary.accentIndex(): Int = asset?.category?.accent() ?: 4
fun ItemSummary.icon(): ImageVector = asset?.category?.icon() ?: Icons.Rounded.HomeRepairService

/** The second line under an item's name. */
fun ItemSummary.subLine(): String {
    val a = asset ?: return "Upkeep not tied to one item"
    return if (a.isVehicle) vehicleLine(a).ifBlank { a.category.label() }
    else listOf(a.location, listOf(a.brand, a.model).filter { it.isNotBlank() }.joinToString(" "))
        .filter { it.isNotBlank() }.joinToString("  ·  ").ifBlank { a.category.label() }
}

/** How far through its interval a task is, 0 just done to 1 due. */
fun TaskUi.elapsed(now: Long = System.currentTimeMillis()): Float {
    if (dueByDistance) {
        val every = task.intervalDistance?.takeIf { it > 0 } ?: return 1f
        val left = distanceLeft ?: return 1f
        return (1f - left / every.toFloat()).coerceIn(0f, 1f)
    }
    val base = task.lastDoneAt ?: task.createdAt
    val span = due - base
    if (span <= 0) return 1f
    return ((now - base) / span.toFloat()).coerceIn(0f, 1f)
}

/** A few words for when a task is due, for the end of a meter. */
fun shortDue(t: TaskUi): String {
    if (t.dueByDistance) {
        val left = t.distanceLeft ?: 0
        return if (left <= 0) "Overdue" else formatDistance(left)
    }
    val d = t.daysUntil
    return when {
        d < 0 -> "Overdue"
        d == 0L -> "Today"
        d == 1L -> "Tomorrow"
        d < 14 -> "$d days"
        d < 60 -> "${d / 7} wks"
        else -> "${d / 30} mos"
    }
}

fun itemStatusLabel(s: DueStatus?): String = when (s) {
    DueStatus.OVERDUE -> "Overdue"
    DueStatus.TODAY -> "Due today"
    DueStatus.SOON -> "Due soon"
    DueStatus.LATER -> "On track"
    null -> "No schedule"
}

@Composable
fun itemStatusColor(s: DueStatus?): Color = when (s) {
    DueStatus.OVERDUE -> androidx.compose.material3.MaterialTheme.colorScheme.error
    DueStatus.TODAY -> accentColor(2)
    DueStatus.SOON -> accentColor(4)
    DueStatus.LATER -> accentColor(3)
    null -> accentColor(7)
}

@Composable
fun ItemStatusPill(s: DueStatus?, modifier: Modifier = Modifier) {
    androidx.compose.material3.Surface(
        color = itemStatusColor(s), contentColor = Color.White, shape = androidx.compose.foundation.shape.CircleShape, modifier = modifier,
    ) {
        androidx.compose.material3.Text(
            itemStatusLabel(s), style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
            fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

/** The item's icon on its color: the tile projects and reminder lists use too. */
@Composable
fun ItemTile(item: ItemSummary, size: Int = 56) =
    app.onespace.ui.components.GlyphTile(accentColor(item.accentIndex()), size.dp, item.icon())
