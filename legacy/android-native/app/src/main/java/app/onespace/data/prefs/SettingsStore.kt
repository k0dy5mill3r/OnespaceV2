package app.onespace.data.prefs

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

enum class ThemeMode { SYSTEM, LIGHT, DARK }

/** Where Today's weather comes from. */
enum class WeatherMode { OFF, CURRENT, CITY }

/** A saved weather place, e.g. "Austin, Texas". */
@kotlinx.serialization.Serializable
data class WeatherPlace(val name: String, val region: String, val latitude: Double, val longitude: Double) {
    val label: String get() = if (region.isBlank()) name else "$name, $region"
}

data class AppSettings(
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val dynamicColor: Boolean = false,
    /** Calendar ids the user hid; null means "not chosen yet" (show Google calendars). */
    val hiddenCalendars: Set<Long>? = null,
    val fingerDrawing: Boolean = true,
    /** Calendar tab layout: the full month with events in each day, or the compact month plus agenda. */
    val calendarMonthView: Boolean = true,
    /** Null until the user picks; Today offers to set it up. */
    val weatherMode: WeatherMode? = null,
    val weatherPlace: WeatherPlace? = null,
    /** Null follows the phone's region (Fahrenheit in the US). */
    val weatherFahrenheit: Boolean? = null,
    val userName: String = "",
    val onboarded: Boolean = false,
    /** A folder (document tree URI) that always holds a Markdown copy of the notes, or null. */
    val markdownFolder: String? = null,
    val markdownSyncedAt: Long? = null,
    /** A folder (document tree URI) that gets a full backup every day, or null. */
    val backupFolder: String? = null,
    val lastBackupAt: Long? = null,
    /** Daily backups to the app's folder in OneDrive. */
    val oneDriveBackup: Boolean = false,
    /** Order and visibility of Today's sections. */
    val todayLayout: List<TodaySlot> = DefaultTodayLayout,
)

private val Context.settingsDataStore by preferencesDataStore("settings")

class SettingsStore(private val context: Context) {
    private object Keys {
        val theme = stringPreferencesKey("theme")
        val dynamic = booleanPreferencesKey("dynamic_color")
        val hiddenCalendars = stringPreferencesKey("hidden_calendars")
        val finger = booleanPreferencesKey("finger_drawing")
        val calendarMonth = booleanPreferencesKey("calendar_month_view")
        val weatherMode = stringPreferencesKey("weather_mode")
        val weatherPlace = stringPreferencesKey("weather_place")
        val weatherF = booleanPreferencesKey("weather_fahrenheit")
        val name = stringPreferencesKey("user_name")
        val onboarded = booleanPreferencesKey("onboarded_v2")
        val todayLayout = stringPreferencesKey("today_layout")
        val mdFolder = stringPreferencesKey("markdown_folder")
        val mdSynced = androidx.datastore.preferences.core.longPreferencesKey("markdown_synced_at")
        val backupFolder = stringPreferencesKey("backup_folder")
        val lastBackup = androidx.datastore.preferences.core.longPreferencesKey("last_backup_at")
        val oneDrive = booleanPreferencesKey("onedrive_backup")
    }

    private val listSerializer = ListSerializer(String.serializer())

    val settings: Flow<AppSettings> = context.settingsDataStore.data.map { p ->
        AppSettings(
            themeMode = p[Keys.theme]?.let { runCatching { ThemeMode.valueOf(it) }.getOrNull() } ?: ThemeMode.SYSTEM,
            dynamicColor = p[Keys.dynamic] ?: false,
            hiddenCalendars = p[Keys.hiddenCalendars]?.let { raw ->
                runCatching { Json.decodeFromString(listSerializer, raw).mapNotNull { it.toLongOrNull() }.toSet() }.getOrNull()
            },
            fingerDrawing = p[Keys.finger] ?: true,
            calendarMonthView = p[Keys.calendarMonth] ?: true,
            weatherMode = p[Keys.weatherMode]?.let { runCatching { WeatherMode.valueOf(it) }.getOrNull() },
            weatherPlace = p[Keys.weatherPlace]?.let { runCatching { Json.decodeFromString(WeatherPlace.serializer(), it) }.getOrNull() },
            weatherFahrenheit = p[Keys.weatherF],
            userName = p[Keys.name] ?: "",
            onboarded = p[Keys.onboarded] ?: false,
            todayLayout = decodeTodayLayout(p[Keys.todayLayout]),
            markdownFolder = p[Keys.mdFolder],
            markdownSyncedAt = p[Keys.mdSynced],
            backupFolder = p[Keys.backupFolder],
            lastBackupAt = p[Keys.lastBackup],
            oneDriveBackup = p[Keys.oneDrive] ?: false,
        )
    }

    suspend fun setThemeMode(mode: ThemeMode) = context.settingsDataStore.edit { it[Keys.theme] = mode.name }
    suspend fun setDynamicColor(on: Boolean) = context.settingsDataStore.edit { it[Keys.dynamic] = on }
    suspend fun setFingerDrawing(on: Boolean) = context.settingsDataStore.edit { it[Keys.finger] = on }
    suspend fun setCalendarMonthView(on: Boolean) = context.settingsDataStore.edit { it[Keys.calendarMonth] = on }
    suspend fun setWeatherMode(mode: WeatherMode) = context.settingsDataStore.edit { it[Keys.weatherMode] = mode.name }
    suspend fun setWeatherPlace(place: WeatherPlace) = context.settingsDataStore.edit {
        it[Keys.weatherPlace] = Json.encodeToString(WeatherPlace.serializer(), place)
        it[Keys.weatherMode] = WeatherMode.CITY.name
    }
    suspend fun setWeatherFahrenheit(on: Boolean) = context.settingsDataStore.edit { it[Keys.weatherF] = on }
    suspend fun setUserName(name: String) = context.settingsDataStore.edit { it[Keys.name] = name }
    suspend fun setMarkdownFolder(uri: String?) = context.settingsDataStore.edit {
        if (uri == null) { it.remove(Keys.mdFolder); it.remove(Keys.mdSynced) } else it[Keys.mdFolder] = uri
    }
    suspend fun setBackupFolder(uri: String?) = context.settingsDataStore.edit { if (uri == null) it.remove(Keys.backupFolder) else it[Keys.backupFolder] = uri }
    suspend fun setOneDriveBackup(on: Boolean) = context.settingsDataStore.edit { it[Keys.oneDrive] = on }
    suspend fun setLastBackupAt(at: Long) = context.settingsDataStore.edit { it[Keys.lastBackup] = at }
    suspend fun setMarkdownSyncedAt(at: Long) = context.settingsDataStore.edit { it[Keys.mdSynced] = at }
    suspend fun setTodayLayout(slots: List<TodaySlot>) = context.settingsDataStore.edit { it[Keys.todayLayout] = encodeTodayLayout(slots) }
    /** Back to "not chosen yet", so Today offers to set weather up again. */
    suspend fun clearWeatherMode() = context.settingsDataStore.edit { it.remove(Keys.weatherMode) }
    suspend fun setOnboarded() = context.settingsDataStore.edit { it[Keys.onboarded] = true }
    suspend fun setHiddenCalendars(ids: Set<Long>) =
        context.settingsDataStore.edit { it[Keys.hiddenCalendars] = Json.encodeToString(listSerializer, ids.map { it.toString() }) }
}
