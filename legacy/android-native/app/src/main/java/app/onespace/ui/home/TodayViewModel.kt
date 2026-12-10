package app.onespace.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.calendar.CalendarEvent
import app.onespace.data.calendar.visibleCalendarIds
import app.onespace.data.db.AssetEntity
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.PageEntity
import app.onespace.data.db.Repeat
import app.onespace.data.db.UpkeepLogEntity
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.prefs.TodaySlot
import app.onespace.data.repo.nextOccurrence
import app.onespace.ui.countdown.CountdownUi
import app.onespace.ui.upkeep.DueStatus
import app.onespace.ui.upkeep.TaskUi
import app.onespace.ui.upkeep.buildTaskUi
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
import java.time.LocalDate
import java.time.ZoneId

data class TodayState(
    val name: String = "",
    val countdowns: List<CountdownUi> = emptyList(),
    val dueTasks: List<TaskUi> = emptyList(),
    val upcomingTask: TaskUi? = null,
    val recentPages: List<PageEntity> = emptyList(),
    val assets: List<AssetEntity> = emptyList(),
    val loaded: Boolean = false,
)

/** Calendar section of Today: null events means "no permission yet". */
data class TodaySchedule(val granted: Boolean = false, val events: List<CalendarEvent> = emptyList(), val loaded: Boolean = false)

@OptIn(ExperimentalCoroutinesApi::class)
class TodayViewModel(private val c: AppContainer) : ViewModel() {
    val state: StateFlow<TodayState> = combine(
        c.settings.settings, c.countdowns.all, c.upkeep.tasks, c.upkeep.assets, c.pages.recent(8),
    ) { settings, countdowns, tasks, assets, pages ->
        val now = System.currentTimeMillis()
        val byId = assets.associateBy { it.id }
        val taskUi = tasks.map { buildTaskUi(it, it.assetId?.let(byId::get)) }.sortedBy { it.due }
        TodayState(
            name = settings.userName,
            countdowns = countdowns.map { CountdownUi(it, it.nextOccurrence(now), it.repeat == Repeat.NONE && it.nextOccurrence(now) < now) }
                .filter { !it.past }
                .sortedWith(compareByDescending<CountdownUi> { it.entity.pinned }.thenBy { it.next }),
            dueTasks = taskUi.filter { it.status != DueStatus.LATER },
            upcomingTask = taskUi.firstOrNull { it.status == DueStatus.LATER },
            recentPages = pages,
            assets = assets,
            loaded = true,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), TodayState())

    private val permission = MutableStateFlow(c.calendar.hasPermission())

    /** Today's events that haven't ended yet, plus all-day ones. */
    val schedule: StateFlow<TodaySchedule> = permission.flatMapLatest { granted ->
        if (!granted) flowOf(TodaySchedule(granted = false, loaded = true))
        else combine(c.calendar.changes(), c.settings.settings.map { it.hiddenCalendars }) { _, hidden -> hidden }
            .mapLatest { hidden ->
                val zone = ZoneId.systemDefault()
                val today = LocalDate.now()
                val from = today.atStartOfDay(zone).toInstant().toEpochMilli()
                val to = today.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
                val ids = visibleCalendarIds(c.calendar.calendars(), hidden)
                val now = System.currentTimeMillis()
                val events = c.calendar.events(from, to, ids)
                    .filter { it.allDay || it.end > now }
                    .sortedWith(compareByDescending<CalendarEvent> { it.allDay }.thenBy { it.begin })
                TodaySchedule(granted = true, events = events, loaded = true)
            }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), TodaySchedule())

    fun refreshPermission() { permission.value = c.calendar.hasPermission() }

    fun complete(t: UpkeepTaskEntity, mileage: Int? = null) = viewModelScope.launch { c.upkeep.complete(t, mileage = mileage) }
    fun saveCountdown(e: CountdownEntity) = viewModelScope.launch { c.countdowns.save(e) }
    fun saveLog(l: UpkeepLogEntity) = viewModelScope.launch { c.upkeep.saveLog(l) }

    /** Pinned notes, alphabetically. */
    val pinned: StateFlow<List<PageEntity>?> = c.pages.activePages
        .map { pages -> pages.filter { it.isFavorite }.sortedBy { it.title.lowercase() } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    val layout: StateFlow<List<TodaySlot>?> = c.settings.settings.map { it.todayLayout }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun setLayout(slots: List<TodaySlot>) = viewModelScope.launch { c.settings.setTodayLayout(slots) }

    /** Showing weather again after it was turned off brings back the setup card. */
    fun showWeatherAgain() = viewModelScope.launch { c.settings.clearWeatherMode() }

    fun unpin(id: String) = viewModelScope.launch { c.pages.setFavorite(id, false) }

    /** Creates a new note in the Quick notes notebook and hands back its id. */
    fun newNote(onCreated: (String) -> Unit) = viewModelScope.launch {
        onCreated(app.onespace.capture.QuickCapture.newNote(c))
    }
}
