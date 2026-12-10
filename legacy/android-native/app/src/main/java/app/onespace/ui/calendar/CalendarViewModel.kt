package app.onespace.ui.calendar

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.calendar.CalendarEvent
import app.onespace.data.calendar.DeviceCalendar
import app.onespace.data.calendar.visibleCalendarIds
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.Repeat
import app.onespace.data.repo.nextOccurrence
import app.onespace.ui.countdown.CountdownUi
import app.onespace.ui.theme.Accents
import androidx.compose.ui.graphics.toArgb
import app.onespace.util.newId
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

data class CalendarUi(
    val calendars: List<DeviceCalendar> = emptyList(),
    val visible: Set<Long> = emptySet(),
    val events: List<CalendarEvent> = emptyList(),
    val loaded: Boolean = false,
)

fun gridStart(month: YearMonth): LocalDate =
    month.atDay(1).with(TemporalAdjusters.previousOrSame(DayOfWeek.SUNDAY))

fun CalendarEvent.occursOn(day: LocalDate, zone: ZoneId = ZoneId.systemDefault()): Boolean {
    val start = day.atStartOfDay(zone).toInstant().toEpochMilli()
    val end = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
    return begin < end && (if (this.end > begin) this.end else begin + 1) > start
}

/** Countdowns show on the calendar as pseudo-events from this "calendar". */
const val COUNTDOWN_CALENDAR_ID = -7L

fun countdownEventId(id: String): Long = -((id.hashCode().toLong() and 0xffffffffL) + 1)

/** Every time each countdown lands in [from, to), as calendar entries. */
fun countdownOccurrences(countdowns: List<CountdownEntity>, from: Long, to: Long): List<CalendarEvent> = buildList {
    countdowns.forEach { c ->
        var t = c.nextOccurrence(from)
        var n = 0
        while (t in from until to && n < 60) {
            add(
                CalendarEvent(
                    eventId = countdownEventId(c.id), calendarId = COUNTDOWN_CALENDAR_ID,
                    title = "${c.emoji} ${c.title}", begin = t,
                    end = if (c.allDay) t + 86_400_000L else t, allDay = c.allDay,
                    location = "", description = c.notes,
                    color = Accents[((c.colorIndex % Accents.size) + Accents.size) % Accents.size].light.toArgb(),
                    calendarName = "Countdown",
                )
            )
            if (c.repeat == Repeat.NONE) break
            t = c.nextOccurrence(t + 1)
            n++
        }
    }
}

val CalendarEvent.isCountdown get() = calendarId == COUNTDOWN_CALENDAR_ID

@OptIn(ExperimentalCoroutinesApi::class)
class CalendarViewModel(private val c: AppContainer) : ViewModel() {
    private val repo = c.calendar
    val permission = MutableStateFlow(repo.hasPermission())
    val month = MutableStateFlow(YearMonth.now())
    var selected by mutableStateOf(LocalDate.now())

    val ui: StateFlow<CalendarUi> = permission.flatMapLatest { granted ->
        if (!granted) flowOf(CalendarUi(loaded = true))
        else combine(repo.changes(), c.settings.settings, month) { _, s, m -> s.hiddenCalendars to m }
            .mapLatest { (hidden, m) ->
                val cals = repo.calendars()
                val visible = visibleCalendarIds(cals, hidden)
                val zone = ZoneId.systemDefault()
                val from = gridStart(m).atStartOfDay(zone).toInstant().toEpochMilli()
                val to = gridStart(m).plusDays(42).atStartOfDay(zone).toInstant().toEpochMilli()
                CalendarUi(cals, visible, repo.events(from, to, visible), true)
            }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), CalendarUi())

    /** Countdowns, for the Countdowns page of this tab. */
    val countdowns: StateFlow<List<CountdownUi>?> = c.countdowns.all.map { list ->
        val now = System.currentTimeMillis()
        list.map { cd -> val next = cd.nextOccurrence(now); CountdownUi(cd, next, cd.repeat == Repeat.NONE && next < now) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** Calendar events with countdowns mixed in on their days. */
    val events: StateFlow<List<CalendarEvent>> = combine(ui, c.countdowns.all, month) { u, cds, m ->
        val zone = ZoneId.systemDefault()
        val from = gridStart(m).atStartOfDay(zone).toInstant().toEpochMilli()
        val to = gridStart(m).plusDays(42).atStartOfDay(zone).toInstant().toEpochMilli()
        u.events + countdownOccurrences(cds, from, to)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    fun countdownFor(e: CalendarEvent): CountdownEntity? =
        countdowns.value?.firstOrNull { countdownEventId(it.entity.id) == e.eventId }?.entity
    fun saveCountdown(cd: CountdownEntity) = viewModelScope.launch { c.countdowns.save(cd) }
    fun deleteCountdown(cd: CountdownEntity) = viewModelScope.launch { c.countdowns.delete(cd) }

    /** True for the full month layout, false for the compact month with a day agenda. */
    val monthView: StateFlow<Boolean> = c.settings.settings.map { it.calendarMonthView }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), true)
    fun setMonthView(on: Boolean) = viewModelScope.launch { c.settings.setCalendarMonthView(on) }

    fun refreshPermission() { permission.value = repo.hasPermission() }
    fun canWrite() = repo.canWrite()

    fun goToMonth(m: YearMonth) { month.value = m }
    fun today() { month.value = YearMonth.now(); selected = LocalDate.now() }
    fun select(d: LocalDate) {
        selected = d
        val m = YearMonth.from(d)
        if (m != month.value) month.value = m
    }

    fun setVisible(id: Long, show: Boolean) = viewModelScope.launch {
        val cur = ui.value
        val hidden = cur.calendars.map { it.id }.toSet() - cur.visible
        c.settings.setHiddenCalendars(if (show) hidden - id else hidden + id)
    }

    fun create(calendarId: Long, title: String, begin: Long, end: Long, allDay: Boolean, location: String, notes: String, onDone: (Boolean) -> Unit) =
        viewModelScope.launch { onDone(repo.insertEvent(calendarId, title, begin, end, allDay, location, notes) != null) }

    fun delete(e: CalendarEvent, onDone: (Boolean) -> Unit) = viewModelScope.launch { onDone(repo.deleteEvent(e.eventId)) }

    fun countdownFrom(e: CalendarEvent) = viewModelScope.launch {
        c.countdowns.save(
            CountdownEntity(
                id = newId(), title = e.title, emoji = "📅", colorIndex = 4, targetAt = e.begin, allDay = e.allDay,
                repeat = Repeat.NONE, notes = e.location, remindMinutesBefore = if (e.allDay) 24 * 60 else 60,
                createdAt = System.currentTimeMillis(),
            )
        )
    }

    fun eventUri(e: CalendarEvent) = repo.eventUri(e.eventId)
}
