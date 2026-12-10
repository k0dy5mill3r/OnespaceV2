package app.onespace.ui.upkeep

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.IntervalUnit
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.repo.UpkeepRepository
import app.onespace.data.repo.distanceLeft
import app.onespace.data.repo.distanceUnit
import app.onespace.data.repo.nextDue
import app.onespace.util.newId
import app.onespace.util.toLocalDate
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.temporal.ChronoUnit

enum class DueStatus { OVERDUE, TODAY, SOON, LATER }

data class TaskUi(
    val task: UpkeepTaskEntity,
    val asset: AssetEntity?,
    val due: Long,
    val status: DueStatus,
    val daysUntil: Long,
    /** Miles (or km) left before a vehicle task is due; negative when past it. */
    val distanceLeft: Int? = null,
    /** True when the distance, not the date, is what makes it due first. */
    val dueByDistance: Boolean = false,
)

/** Which kind of upkeep the screen shows. */
enum class UpkeepScope(val label: String) { ALL("All"), HOME("Home"), VEHICLES("Vehicles") }

fun UpkeepScope.includes(asset: AssetEntity?): Boolean = when (this) {
    UpkeepScope.ALL -> true
    UpkeepScope.HOME -> asset?.isVehicle != true
    UpkeepScope.VEHICLES -> asset?.isVehicle == true
}

data class UpkeepState(
    val tasks: List<TaskUi> = emptyList(),
    val logs: List<UpkeepLogEntity> = emptyList(),
    val assets: List<AssetEntity> = emptyList(),
    val spentThisYear: Long = 0,
    val loaded: Boolean = false,
) {
    val overdue get() = tasks.count { it.status == DueStatus.OVERDUE }
    val dueSoon get() = tasks.count { it.status == DueStatus.TODAY || it.status == DueStatus.SOON }
    fun asset(id: String?) = assets.firstOrNull { it.id == id }

    /** Just the home or just the vehicle side, with the totals to match. */
    fun scoped(scope: UpkeepScope): UpkeepState {
        if (scope == UpkeepScope.ALL) return this
        val byId = assets.associateBy { it.id }
        val logs = logs.filter { scope.includes(it.assetId?.let(byId::get)) }
        val year = LocalDate.now().year
        return copy(
            tasks = tasks.filter { scope.includes(it.asset) },
            logs = logs,
            assets = assets.filter { scope.includes(it) },
            spentThisYear = logs.filter { it.doneAt.toLocalDate().year == year }.sumOf { it.costCents ?: 0 },
        )
    }
}

fun buildTaskUi(t: UpkeepTaskEntity, asset: AssetEntity?, today: LocalDate = LocalDate.now()): TaskUi {
    val due = t.nextDue()
    val days = ChronoUnit.DAYS.between(today, due.toLocalDate())
    val byDate = when {
        days < 0 -> DueStatus.OVERDUE
        days == 0L -> DueStatus.TODAY
        days <= 7 -> DueStatus.SOON
        else -> DueStatus.LATER
    }
    val left = t.distanceLeft(asset?.odometer)
    val byDistance = distanceStatus(left)
    // Whichever comes first: the date or the odometer.
    val distanceFirst = byDistance != null && byDistance.ordinal < byDate.ordinal
    return TaskUi(t, asset, due, if (distanceFirst) byDistance!! else byDate, days, left, distanceFirst)
}

/** Due-ness from distance left: past it is overdue, within [SOON_DISTANCE] is soon. */
fun distanceStatus(left: Int?): DueStatus? = when {
    left == null -> null
    left <= 0 -> DueStatus.OVERDUE
    left <= SOON_DISTANCE -> DueStatus.SOON
    else -> DueStatus.LATER
}

const val SOON_DISTANCE = 500

data class QuickTask(val title: String, val value: Int, val unit: IntervalUnit, val distance: Int? = null)

val QuickTasks = listOf(
    QuickTask("Replace HVAC filter", 3, IntervalUnit.MONTHS),
    QuickTask("Test smoke & CO alarms", 6, IntervalUnit.MONTHS),
    QuickTask("Clean gutters", 6, IntervalUnit.MONTHS),
    QuickTask("Flush water heater", 1, IntervalUnit.YEARS),
    QuickTask("Clean dryer vent", 1, IntervalUnit.YEARS),
    QuickTask("Clean fridge coils", 1, IntervalUnit.YEARS),
    QuickTask("Service furnace / AC", 1, IntervalUnit.YEARS),
    QuickTask("Clean range hood filter", 3, IntervalUnit.MONTHS),
)

/** Common vehicle chores. Distances are miles in the US and round km elsewhere. */
fun vehicleQuickTasks(unit: String = distanceUnit()): List<QuickTask> {
    val km = unit == "km"
    fun d(mi: Int, kmValue: Int) = if (km) kmValue else mi
    return listOf(
        QuickTask("Oil change", 6, IntervalUnit.MONTHS, d(5_000, 8_000)),
        QuickTask("Rotate tires", 6, IntervalUnit.MONTHS, d(7_500, 12_000)),
        QuickTask("Engine air filter", 1, IntervalUnit.YEARS, d(15_000, 24_000)),
        QuickTask("Cabin air filter", 1, IntervalUnit.YEARS, d(15_000, 24_000)),
        QuickTask("Inspect brakes", 1, IntervalUnit.YEARS, d(12_000, 20_000)),
        QuickTask("Replace wiper blades", 1, IntervalUnit.YEARS),
        QuickTask("Check tire pressure", 1, IntervalUnit.MONTHS),
        QuickTask("Coolant flush", 5, IntervalUnit.YEARS, d(60_000, 100_000)),
        QuickTask("Transmission fluid", 4, IntervalUnit.YEARS, d(60_000, 100_000)),
        QuickTask("Replace battery", 4, IntervalUnit.YEARS),
        QuickTask("Renew registration", 1, IntervalUnit.YEARS),
        QuickTask("State inspection", 1, IntervalUnit.YEARS),
    )
}

class UpkeepViewModel(private val repo: UpkeepRepository) : ViewModel() {
    val state: StateFlow<UpkeepState> = combine(repo.assets, repo.tasks, repo.logs) { assets, tasks, logs ->
        val byId = assets.associateBy { it.id }
        val year = LocalDate.now().year
        UpkeepState(
            tasks = tasks.map { buildTaskUi(it, it.assetId?.let(byId::get)) }.sortedBy { it.due },
            logs = logs,
            assets = assets,
            spentThisYear = logs.filter { it.doneAt.toLocalDate().year == year }.sumOf { it.costCents ?: 0 },
            loaded = true,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), UpkeepState())

    fun complete(t: UpkeepTaskEntity, mileage: Int? = null, onDone: (UpkeepTaskEntity, UpkeepLogEntity) -> Unit) = viewModelScope.launch {
        val (prev, log) = repo.complete(t, mileage = mileage)
        onDone(prev, log)
    }

    fun undo(prev: UpkeepTaskEntity, log: UpkeepLogEntity) = viewModelScope.launch { repo.undoComplete(prev, log) }
    fun saveTask(t: UpkeepTaskEntity) = viewModelScope.launch { repo.saveTask(t) }
    fun deleteTask(t: UpkeepTaskEntity) = viewModelScope.launch { repo.deleteTask(t) }
    fun saveLog(l: UpkeepLogEntity) = viewModelScope.launch { repo.saveLog(l) }
    fun deleteLog(l: UpkeepLogEntity) = viewModelScope.launch { repo.deleteLog(l) }
    fun saveAsset(a: AssetEntity) = viewModelScope.launch { repo.saveAsset(a) }
    fun deleteAsset(a: AssetEntity) = viewModelScope.launch { repo.deleteAsset(a) }

    fun recordOdometer(assetId: String, reading: Int) = viewModelScope.launch { repo.recordOdometer(assetId, reading, force = true) }

    fun addQuick(q: QuickTask) = viewModelScope.launch {
        val now = System.currentTimeMillis()
        repo.saveTask(
            UpkeepTaskEntity(newId(), null, q.title, q.value, q.unit, startAt = now, lastDoneAt = null, notes = "", createdAt = now)
        )
    }
}
