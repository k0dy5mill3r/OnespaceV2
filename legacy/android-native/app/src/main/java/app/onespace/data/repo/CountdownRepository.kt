package app.onespace.data.repo

import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.Repeat
import app.onespace.work.ReminderScheduler
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

class CountdownRepository(db: OnespaceDatabase, private val scheduler: ReminderScheduler) {
    private val dao = db.countdowns()
    val all = dao.observeAll()

    suspend fun get(id: String) = dao.get(id)

    suspend fun save(c: CountdownEntity) {
        dao.upsert(c)
        scheduler.scheduleCountdown(c)
    }

    suspend fun delete(c: CountdownEntity) {
        dao.delete(c)
        scheduler.cancelCountdown(c.id)
    }

    suspend fun rescheduleAll() = dao.all().forEach { scheduler.scheduleCountdown(it) }
}

/** The next time this countdown fires, rolling repeating events forward. */
fun CountdownEntity.nextOccurrence(now: Long = System.currentTimeMillis()): Long {
    if (repeat == Repeat.NONE || targetAt >= now) return targetAt
    val zone = ZoneId.systemDefault()
    // Holidays like Thanksgiving land on a different date each year, at the same time of day.
    if (repeat == Repeat.YEARLY && holiday != null) {
        val time = Instant.ofEpochMilli(targetAt).atZone(zone).toLocalTime()
        val thisYear = Instant.ofEpochMilli(now).atZone(zone).year
        // A few years ahead, for ones that skip years (Election Day).
        for (year in thisYear..thisYear + 4) {
            val day = app.onespace.data.holidays.holidayDate(holiday, year) ?: continue
            val at = day.atTime(time).atZone(zone).toInstant().toEpochMilli()
            if (at >= now) return at
        }
    }
    var t: ZonedDateTime = Instant.ofEpochMilli(targetAt).atZone(zone)
    val nowZ = Instant.ofEpochMilli(now).atZone(zone)
    // Jump close first to avoid long loops for old dates.
    when (repeat) {
        Repeat.YEARLY -> t = t.plusYears((nowZ.year - t.year - 1).coerceAtLeast(0).toLong())
        Repeat.MONTHLY -> {
            val months = (nowZ.year - t.year) * 12L + (nowZ.monthValue - t.monthValue) - 1
            t = t.plusMonths(months.coerceAtLeast(0))
        }
        Repeat.WEEKLY -> {
            val weeks = (now - targetAt) / (7L * 24 * 3600 * 1000) - 1
            t = t.plusWeeks(weeks.coerceAtLeast(0))
        }
        Repeat.NONE -> Unit
    }
    while (t.toInstant().toEpochMilli() < now) {
        t = when (repeat) {
            Repeat.YEARLY -> t.plusYears(1)
            Repeat.MONTHLY -> t.plusMonths(1)
            Repeat.WEEKLY -> t.plusWeeks(1)
            Repeat.NONE -> return targetAt
        }
    }
    return t.toInstant().toEpochMilli()
}
