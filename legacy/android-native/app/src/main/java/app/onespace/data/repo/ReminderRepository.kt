package app.onespace.data.repo

import androidx.room.withTransaction
import app.onespace.data.db.OnespaceDatabase
import app.onespace.data.db.Priority
import app.onespace.data.db.ReminderEntity
import app.onespace.data.db.ReminderPhotoEntity
import android.content.ContentResolver
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import app.onespace.data.db.ReminderListEntity
import app.onespace.data.db.ReminderRepeat
import app.onespace.util.newId
import app.onespace.util.now
import app.onespace.work.ReminderScheduler
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

// ---------------------------------------------------------------- Dates

fun ReminderEntity.dueDate(zone: ZoneId = ZoneId.systemDefault()): LocalDate? =
    dueAt?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() }

fun ReminderEntity.dueTime(zone: ZoneId = ZoneId.systemDefault()): LocalTime? =
    if (!hasTime) null else dueAt?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalTime() }

fun dueMillis(date: LocalDate, time: LocalTime?, zone: ZoneId = ZoneId.systemDefault()): Long =
    (if (time != null) date.atTime(time) else date.atStartOfDay()).atZone(zone).toInstant().toEpochMilli()

/** When to notify: at the time, or 9 AM on the day for date-only reminders. */
fun ReminderEntity.alertAt(zone: ZoneId = ZoneId.systemDefault()): Long? {
    val d = dueDate(zone) ?: return null
    return dueMillis(d, dueTime(zone) ?: LocalTime.of(9, 0), zone)
}

/** True when the reminder is not done and its day (or time) has passed. */
fun ReminderEntity.isOverdue(now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): Boolean {
    if (completedAt != null) return false
    val d = dueDate(zone) ?: return false
    return if (hasTime) (dueAt ?: 0) < now else d.isBefore(Instant.ofEpochMilli(now).atZone(zone).toLocalDate())
}

/** The next due date after completing a repeating reminder. */
fun nextRepeat(date: LocalDate, repeat: ReminderRepeat): LocalDate = when (repeat) {
    ReminderRepeat.NONE -> date
    ReminderRepeat.DAILY -> date.plusDays(1)
    ReminderRepeat.WEEKDAYS -> {
        var d = date.plusDays(1)
        while (d.dayOfWeek == DayOfWeek.SATURDAY || d.dayOfWeek == DayOfWeek.SUNDAY) d = d.plusDays(1)
        d
    }
    ReminderRepeat.WEEKLY -> date.plusWeeks(1)
    ReminderRepeat.MONTHLY -> date.plusMonths(1)
    ReminderRepeat.YEARLY -> date.plusYears(1)
}

// ---------------------------------------------------------------- Quick add

data class QuickAdd(
    val title: String,
    val date: LocalDate? = null,
    val time: LocalTime? = null,
    val priority: Priority = Priority.NONE,
    val flagged: Boolean = false,
)

private val DAY_NAMES = mapOf(
    "monday" to DayOfWeek.MONDAY, "mon" to DayOfWeek.MONDAY,
    "tuesday" to DayOfWeek.TUESDAY, "tue" to DayOfWeek.TUESDAY, "tues" to DayOfWeek.TUESDAY,
    "wednesday" to DayOfWeek.WEDNESDAY, "wed" to DayOfWeek.WEDNESDAY,
    "thursday" to DayOfWeek.THURSDAY, "thu" to DayOfWeek.THURSDAY, "thur" to DayOfWeek.THURSDAY, "thurs" to DayOfWeek.THURSDAY,
    "friday" to DayOfWeek.FRIDAY, "fri" to DayOfWeek.FRIDAY,
    "saturday" to DayOfWeek.SATURDAY, "sat" to DayOfWeek.SATURDAY,
    "sunday" to DayOfWeek.SUNDAY, "sun" to DayOfWeek.SUNDAY,
)

private val TIME_RE = Regex("""^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$""")

/**
 * Reads dates, times, priority and flags out of a typed reminder, so "Call plumber tomorrow at 3pm !!"
 * becomes "Call plumber", tomorrow, 3:00 PM, medium priority. Unrecognized words stay in the title.
 */
fun parseQuickAdd(input: String, today: LocalDate = LocalDate.now()): QuickAdd {
    val words = input.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.toMutableList()
    var date: LocalDate? = null
    var time: LocalTime? = null
    var priority = Priority.NONE
    var flagged = false
    val keep = BooleanArray(words.size) { true }

    fun lower(i: Int) = words.getOrNull(i)?.lowercase()?.trimEnd(',', '.')

    fun parseTime(token: String, next: String?, afterAt: Boolean): Pair<LocalTime, Int>? {
        // "5pm", "5:30pm", "17:00", "5" followed by "pm", or "at 5".
        val joined = if (next == "am" || next == "pm") "$token$next" else token
        val m = TIME_RE.matchEntire(joined) ?: return null
        var h = m.groupValues[1].toInt()
        val min = m.groupValues[2].ifEmpty { "0" }.toInt()
        val ampm = m.groupValues[3]
        if (ampm.isEmpty() && m.groupValues[2].isEmpty()) {
            if (!afterAt || h !in 1..12) return null // a bare number is only a time after "at"
            if (h in 1..6) h += 12 // "at 5" means 5 PM; "at 9" means 9 AM
            return LocalTime.of(h % 24, 0) to 1
        }
        if (min > 59) return null
        when {
            ampm.startsWith("p") && h in 1..11 -> h += 12
            ampm.startsWith("a") && h == 12 -> h = 0
        }
        if (h > 23) return null
        return LocalTime.of(h, min) to (if (joined != token) 2 else 1)
    }

    var i = 0
    while (i < words.size) {
        val w = lower(i) ?: break
        val prev = lower(i - 1)
        when {
            w == "today" -> { date = today; keep[i] = false; if (prev == "on" || prev == "due") keep[i - 1] = false }
            w == "tonight" -> { date = today; if (time == null) time = LocalTime.of(20, 0); keep[i] = false }
            w == "tomorrow" || w == "tmrw" -> { date = today.plusDays(1); keep[i] = false; if (prev == "due") keep[i - 1] = false }
            w == "week" && prev == "next" -> {
                date = today.with(TemporalAdjusters.next(DayOfWeek.MONDAY)); keep[i] = false; keep[i - 1] = false
            }
            w == "weekend" && (prev == "this" || prev == "next") -> {
                val sat = today.with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY))
                date = if (prev == "next" && today.dayOfWeek in setOf(DayOfWeek.SATURDAY, DayOfWeek.SUNDAY)) sat.plusWeeks(1) else sat
                keep[i] = false; keep[i - 1] = false
            }
            w in DAY_NAMES && (prev == "on" || prev == "next" || prev == "this" || prev == "by" || i == words.lastIndex || lower(i + 1) == "at") -> {
                date = today.with(TemporalAdjusters.next(DAY_NAMES.getValue(w)))
                keep[i] = false
                if (prev == "on" || prev == "next" || prev == "this" || prev == "by") keep[i - 1] = false
            }
            w == "noon" -> {
                time = LocalTime.NOON; keep[i] = false; if (prev == "at") keep[i - 1] = false
            }
            w.all { it == '!' } && w.length in 1..3 -> {
                priority = when (w.length) { 1 -> Priority.LOW; 2 -> Priority.MEDIUM; else -> Priority.HIGH }
                keep[i] = false
            }
            w == "#flag" || w == "#flagged" || w == "🚩" -> { flagged = true; keep[i] = false }
            else -> {
                val t = parseTime(w, lower(i + 1), afterAt = prev == "at")
                if (t != null) {
                    time = t.first
                    keep[i] = false
                    if (t.second == 2) keep[i + 1] = false
                    if (prev == "at") keep[i - 1] = false
                    i += t.second - 1
                }
            }
        }
        i++
    }
    if (time != null && date == null) {
        // A time on its own means the next time it comes around.
        val nowTime = LocalDateTime.now().toLocalTime()
        date = if (today == LocalDate.now() && time.isBefore(nowTime)) today.plusDays(1) else today
    }
    val title = words.filterIndexed { idx, _ -> keep[idx] }.joinToString(" ").trim()
    return QuickAdd(title.ifBlank { input.trim() }, date, time, priority, flagged)
}

// ---------------------------------------------------------------- Repository

/** What a delete took with it, so undo can put it all back. */
data class DeletedReminder(val reminder: ReminderEntity, val subtasks: List<ReminderEntity>, val photos: List<ReminderPhotoEntity>)

class ReminderRepository(
    private val db: OnespaceDatabase,
    private val scheduler: ReminderScheduler,
    filesDir: File,
) {
    private val dao = db.reminders()
    private val photoDir = File(filesDir, "reminder_photos")

    val allPhotos = dao.observeAllPhotos()
    fun children(parentId: String) = dao.observeChildren(parentId)
    fun familyPhotos(id: String) = dao.observeFamilyPhotos(id)
    fun photoFile(name: String) = File(photoDir, name)

    suspend fun addSubtask(parent: ReminderEntity, title: String) {
        if (title.isBlank()) return
        val t = now()
        dao.upsert(ReminderEntity(id = newId(), title = title.trim(), parentId = parent.id, sortOrder = (dao.maxSort() ?: 0.0) + 1, createdAt = t, updatedAt = t))
    }

    suspend fun addPhoto(reminderId: String, resolver: ContentResolver, uri: Uri): Boolean {
        val stored = importScaledImage(resolver, uri, photoDir, maxPx = 2048) ?: return false
        dao.upsertPhoto(ReminderPhotoEntity(newId(), reminderId, stored.file, stored.aspect, now()))
        return true
    }

    /** Removes a photo and its file. */
    suspend fun deletePhoto(p: ReminderPhotoEntity) {
        dao.deletePhoto(p.id)
        withContext(Dispatchers.IO) { File(photoDir, p.file).delete() }
    }

    /** Deletes photo files no reminder points at any more (left behind by deletes that weren't undone). */
    suspend fun sweepPhotos() {
        val keep = dao.allPhotoFiles().toSet()
        withContext(Dispatchers.IO) { photoDir.listFiles()?.forEach { if (it.name !in keep) it.delete() } }
    }

    val lists = dao.observeLists()
    val all = dao.observeAll()
    fun forProject(projectId: String) = dao.observeForProject(projectId)
    suspend fun get(id: String) = dao.get(id)

    suspend fun create(
        title: String,
        listId: String? = null,
        projectId: String? = null,
        date: LocalDate? = null,
        time: LocalTime? = null,
        priority: Priority = Priority.NONE,
        flagged: Boolean = false,
        notes: String = "",
    ): ReminderEntity {
        val t = now()
        val r = ReminderEntity(
            id = newId(), title = title.trim(), notes = notes, listId = listId, projectId = projectId,
            dueAt = date?.let { dueMillis(it, time) }, hasTime = date != null && time != null,
            priority = priority, flagged = flagged, sortOrder = (dao.maxSort() ?: 0.0) + 1, createdAt = t, updatedAt = t,
        )
        dao.upsert(r)
        scheduler.scheduleReminder(r)
        return r
    }

    /** Saves a reminder made in the details sheet, at the end of the order. */
    suspend fun insert(r: ReminderEntity) = save(r.copy(sortOrder = (dao.maxSort() ?: 0.0) + 1, createdAt = now()))

    suspend fun save(r: ReminderEntity) {
        val saved = r.copy(updatedAt = now(), hasTime = r.dueAt != null && r.hasTime)
        dao.upsert(saved)
        scheduler.scheduleReminder(saved)
    }

    /**
     * Marks done, or for a repeating reminder moves it to its next date (returning the date it moved to).
     */
    suspend fun complete(r: ReminderEntity): LocalDate? {
        val date = r.dueDate()
        if (r.repeat != ReminderRepeat.NONE && date != null) {
            var next = nextRepeat(date, r.repeat)
            val today = LocalDate.now()
            while (next.isBefore(today)) next = nextRepeat(next, r.repeat)
            save(r.copy(dueAt = dueMillis(next, r.dueTime())))
            // A fresh round: the checklist starts over.
            dao.upsertAll(dao.children(r.id).filter { it.completedAt != null }.map { it.copy(completedAt = null, updatedAt = now()) })
            return next
        }
        save(r.copy(completedAt = now()))
        return null
    }

    suspend fun uncomplete(r: ReminderEntity) = save(r.copy(completedAt = null))

    suspend fun delete(r: ReminderEntity): DeletedReminder {
        val subtasks = dao.children(r.id)
        val photos = dao.photosFor(subtasks.map { it.id } + r.id)
        db.withTransaction {
            dao.delete(r.id)
            dao.deleteOrphans()
        }
        scheduler.cancelReminder(r.id)
        return DeletedReminder(r, subtasks, photos)
    }

    suspend fun restore(d: DeletedReminder) {
        db.withTransaction {
            dao.upsert(d.reminder)
            dao.upsertAll(d.subtasks)
            dao.upsertPhotos(d.photos)
        }
        scheduler.scheduleReminder(d.reminder)
    }

    suspend fun clearCompleted(listId: String?) = db.withTransaction {
        dao.clearCompleted(listId)
        dao.deleteOrphans()
    }

    suspend fun saveList(l: ReminderListEntity) = dao.upsertList(l)

    suspend fun createList(title: String, emoji: String?, colorIndex: Int): String {
        val id = newId()
        dao.upsertList(ReminderListEntity(id, title.trim(), emoji, colorIndex, (dao.maxListSort() ?: 0.0) + 1, now()))
        return id
    }

    /** Deletes a list and its reminders; project tasks in it stay with their project. */
    suspend fun deleteList(id: String) {
        val ids = dao.idsInList(id)
        db.withTransaction {
            dao.deleteInList(id)
            dao.detachList(id)
            dao.deleteList(id)
            dao.deleteOrphans()
        }
        ids.forEach { rid -> if (dao.get(rid) == null) scheduler.cancelReminder(rid) }
    }

    /** First run: a couple of starter lists so the screen isn't empty. */
    suspend fun seedIfEmpty() {
        if (dao.listCount() > 0) return
        createList("Reminders", "📌", 0)
        createList("Home", "🏠", 3)
        createList("Groceries", "🛒", 2)
    }

    /** After a reboot or update, put every pending alert back. */
    suspend fun rescheduleAll() = dao.pendingWithDates().forEach { scheduler.scheduleReminder(it) }
}
