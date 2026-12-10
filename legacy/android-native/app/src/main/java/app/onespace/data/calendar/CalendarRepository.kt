package app.onespace.data.calendar

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.CalendarContract
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.withContext
import java.util.TimeZone

data class DeviceCalendar(
    val id: Long,
    val name: String,
    val account: String,
    val accountType: String,
    val color: Int,
    val writable: Boolean,
    val primary: Boolean,
) {
    val isGoogle: Boolean get() = accountType == "com.google"
}

data class CalendarEvent(
    val eventId: Long,
    val calendarId: Long,
    val title: String,
    val begin: Long,
    val end: Long,
    val allDay: Boolean,
    val location: String,
    val description: String,
    val color: Int,
    val calendarName: String,
) {
    /** Unique per occurrence of a repeating event. */
    val key: String get() = "$eventId-$begin"
}

/**
 * Google Calendar through Android's calendar provider. Calendars from the Google account on the
 * phone sync here automatically, so there is no separate sign-in and nothing leaves the device.
 */
class CalendarRepository(private val context: Context) {

    fun hasPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun canWrite(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED

    /** Emits whenever any calendar data on the device changes (sync, edits in other apps…). */
    fun changes(): Flow<Unit> = callbackFlow {
        trySend(Unit)
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { trySend(Unit) }
        }
        val registered = runCatching {
            context.contentResolver.registerContentObserver(CalendarContract.CONTENT_URI, true, observer)
        }.isSuccess
        awaitClose { if (registered) context.contentResolver.unregisterContentObserver(observer) }
    }.conflate()

    suspend fun calendars(): List<DeviceCalendar> = withContext(Dispatchers.IO) {
        if (!hasPermission()) return@withContext emptyList()
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE,
            CalendarContract.Calendars.CALENDAR_COLOR,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.IS_PRIMARY,
        )
        val out = mutableListOf<DeviceCalendar>()
        runCatching {
            context.contentResolver.query(
                CalendarContract.Calendars.CONTENT_URI, projection,
                "${CalendarContract.Calendars.VISIBLE} = 1", null,
                "${CalendarContract.Calendars.ACCOUNT_NAME}, ${CalendarContract.Calendars.CALENDAR_DISPLAY_NAME}",
            )?.use { c ->
                while (c.moveToNext()) {
                    out += DeviceCalendar(
                        id = c.getLong(0),
                        name = c.getString(1) ?: "Calendar",
                        account = c.getString(2) ?: "",
                        accountType = c.getString(3) ?: "",
                        color = c.getInt(4),
                        writable = c.getInt(5) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR,
                        primary = c.getInt(6) == 1,
                    )
                }
            }
        }
        out
    }

    suspend fun events(from: Long, to: Long, calendarIds: Set<Long>): List<CalendarEvent> = withContext(Dispatchers.IO) {
        if (!hasPermission() || calendarIds.isEmpty()) return@withContext emptyList()
        val builder = CalendarContract.Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(builder, from)
        ContentUris.appendId(builder, to)
        val projection = arrayOf(
            CalendarContract.Instances.EVENT_ID,
            CalendarContract.Instances.CALENDAR_ID,
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.EVENT_LOCATION,
            CalendarContract.Instances.DESCRIPTION,
            CalendarContract.Instances.DISPLAY_COLOR,
            CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
        )
        val selection = "${CalendarContract.Instances.CALENDAR_ID} IN (${calendarIds.joinToString(",")})"
        val out = mutableListOf<CalendarEvent>()
        runCatching {
            context.contentResolver.query(builder.build(), projection, selection, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
                while (c.moveToNext()) {
                    val allDay = c.getInt(5) == 1
                    var begin = c.getLong(3)
                    var end = c.getLong(4)
                    if (allDay) {
                        // All-day events are stored at UTC midnight; show them on the local date.
                        begin = utcMidnightToLocal(begin); end = utcMidnightToLocal(end)
                    }
                    out += CalendarEvent(
                        eventId = c.getLong(0), calendarId = c.getLong(1),
                        title = c.getString(2)?.takeIf { it.isNotBlank() } ?: "(No title)",
                        begin = begin, end = end, allDay = allDay,
                        location = c.getString(6) ?: "", description = c.getString(7) ?: "",
                        color = c.getInt(8), calendarName = c.getString(9) ?: "",
                    )
                }
            }
        }
        out
    }

    /** Adds an event to a calendar; returns its id or null if it couldn't be saved. */
    suspend fun insertEvent(
        calendarId: Long,
        title: String,
        begin: Long,
        end: Long,
        allDay: Boolean,
        location: String,
        description: String,
    ): Long? = withContext(Dispatchers.IO) {
        if (!canWrite()) return@withContext null
        val values = ContentValues().apply {
            put(CalendarContract.Events.CALENDAR_ID, calendarId)
            put(CalendarContract.Events.TITLE, title)
            put(CalendarContract.Events.EVENT_LOCATION, location)
            put(CalendarContract.Events.DESCRIPTION, description)
            if (allDay) {
                put(CalendarContract.Events.DTSTART, localMidnightToUtc(begin))
                put(CalendarContract.Events.DTEND, localMidnightToUtc(end))
                put(CalendarContract.Events.ALL_DAY, 1)
                put(CalendarContract.Events.EVENT_TIMEZONE, "UTC")
            } else {
                put(CalendarContract.Events.DTSTART, begin)
                put(CalendarContract.Events.DTEND, end)
                put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
            }
        }
        runCatching { context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, values) }
            .getOrNull()?.lastPathSegment?.toLongOrNull()
    }

    suspend fun deleteEvent(eventId: Long): Boolean = withContext(Dispatchers.IO) {
        if (!canWrite()) return@withContext false
        runCatching {
            context.contentResolver.delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId), null, null) > 0
        }.getOrDefault(false)
    }

    fun eventUri(eventId: Long): Uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId)

    private fun utcMidnightToLocal(utc: Long): Long = utc - TimeZone.getDefault().getOffset(utc)
    private fun localMidnightToUtc(local: Long): Long = local + TimeZone.getDefault().getOffset(local)
}

/** Calendars to show: everything the user didn't hide, defaulting to their Google calendars. */
fun visibleCalendarIds(all: List<DeviceCalendar>, hidden: Set<Long>?): Set<Long> {
    if (hidden != null) return all.map { it.id }.toSet() - hidden
    val google = all.filter { it.isGoogle }
    return (google.ifEmpty { all }).map { it.id }.toSet()
}
