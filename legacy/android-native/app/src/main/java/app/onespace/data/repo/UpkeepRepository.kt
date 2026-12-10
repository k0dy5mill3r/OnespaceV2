package app.onespace.data.repo

import app.onespace.data.db.AssetEntity
import app.onespace.data.db.IntervalUnit
import app.onespace.data.db.LogKind
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.util.newId
import app.onespace.util.now
import app.onespace.work.ReminderScheduler
import java.time.Instant
import java.time.ZoneId

class UpkeepRepository(db: OnespaceDatabase, private val scheduler: ReminderScheduler) {
    private val dao = db.upkeep()
    val assets = dao.observeAssets()
    val tasks = dao.observeTasks()
    val logs = dao.observeLogs()

    suspend fun saveAsset(a: AssetEntity) = dao.upsertAsset(a)
    suspend fun deleteAsset(a: AssetEntity) = dao.deleteAsset(a)

    suspend fun saveTask(t: UpkeepTaskEntity) {
        dao.upsertTask(t)
        scheduler.scheduleUpkeep()
    }

    suspend fun deleteTask(t: UpkeepTaskEntity) {
        dao.deleteTask(t)
        scheduler.scheduleUpkeep()
    }

    suspend fun saveLog(l: UpkeepLogEntity) {
        dao.upsertLog(l)
        if (l.assetId != null && l.mileage != null) recordOdometer(l.assetId, l.mileage, l.doneAt)
    }

    /** Saves a newer odometer reading on a vehicle; older readings (from back-dated logs) are ignored. */
    suspend fun recordOdometer(assetId: String, reading: Int, at: Long = now(), force: Boolean = false) {
        val a = dao.asset(assetId) ?: return
        if (force || a.odometer == null || reading >= a.odometer) dao.upsertAsset(a.copy(odometer = reading, odometerAt = at))
    }
    suspend fun deleteLog(l: UpkeepLogEntity) = dao.deleteLog(l)

    /** Marks a task done now and records it in the log. Returns the log so it can be undone. */
    suspend fun complete(task: UpkeepTaskEntity, costCents: Long? = null, notes: String = "", mileage: Int? = null): Pair<UpkeepTaskEntity, UpkeepLogEntity> {
        val log = UpkeepLogEntity(
            id = newId(), assetId = task.assetId, taskId = task.id, title = task.title,
            kind = LogKind.MAINTENANCE, doneAt = now(), costCents = costCents, provider = "", notes = notes, mileage = mileage,
        )
        dao.completeTask(task, log)
        if (task.assetId != null && mileage != null) recordOdometer(task.assetId, mileage, log.doneAt)
        scheduler.scheduleUpkeep()
        return task to log
    }

    suspend fun undoComplete(previous: UpkeepTaskEntity, log: UpkeepLogEntity) {
        dao.deleteLog(log)
        dao.upsertTask(previous)
        scheduler.scheduleUpkeep()
    }

    suspend fun allTasks() = dao.allTasks()
}

fun UpkeepTaskEntity.nextDue(): Long {
    val base = lastDoneAt ?: return startAt
    val z = Instant.ofEpochMilli(base).atZone(ZoneId.systemDefault())
    val n = intervalValue.toLong().coerceAtLeast(1)
    return when (intervalUnit) {
        IntervalUnit.DAYS -> z.plusDays(n)
        IntervalUnit.WEEKS -> z.plusWeeks(n)
        IntervalUnit.MONTHS -> z.plusMonths(n)
        IntervalUnit.YEARS -> z.plusYears(n)
    }.toInstant().toEpochMilli()
}

fun UpkeepTaskEntity.intervalLabel(): String {
    val unit = when (intervalUnit) {
        IntervalUnit.DAYS -> "day"
        IntervalUnit.WEEKS -> "week"
        IntervalUnit.MONTHS -> "month"
        IntervalUnit.YEARS -> "year"
    }
    val time = if (intervalValue == 1) "Every $unit" else "Every $intervalValue ${unit}s"
    return intervalDistance?.takeIf { it > 0 }?.let { "$time or ${formatDistance(it)}" } ?: time
}

/** Odometer reading at which a distance-based task is next due, or null when it isn't tracked by distance. */
fun UpkeepTaskEntity.nextDueDistance(): Int? {
    val every = intervalDistance?.takeIf { it > 0 } ?: return null
    val last = lastDoneDistance ?: return null
    return last + every
}

/** How far is left before the task is due (negative when past it), or null without the readings to tell. */
fun UpkeepTaskEntity.distanceLeft(odometer: Int?): Int? {
    val due = nextDueDistance() ?: return null
    return due - (odometer ?: return null)
}

/** "mi" in the countries that drive in miles, "km" everywhere else. */
fun distanceUnit(country: String = java.util.Locale.getDefault().country): String =
    if (country.uppercase() in setOf("US", "GB", "LR", "MM", "PR", "VI", "GU", "AS", "MP")) "mi" else "km"

fun formatDistance(value: Int, unit: String = distanceUnit()): String = "%,d %s".format(value, unit)
