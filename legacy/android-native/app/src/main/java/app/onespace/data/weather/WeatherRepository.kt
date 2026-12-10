package app.onespace.data.weather

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import app.onespace.data.prefs.SettingsStore
import app.onespace.data.prefs.WeatherMode
import app.onespace.data.prefs.WeatherPlace
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import kotlin.coroutines.resume

// ---------------------------------------------------------------- Models

@Serializable
data class DayForecast(val date: String, val code: Int, val high: Double, val low: Double, val rainChance: Int?)

@Serializable
data class Weather(
    val temperature: Double,
    val feelsLike: Double,
    val code: Int,
    val isDay: Boolean,
    val humidity: Int?,
    val wind: Double?,
    val fahrenheit: Boolean,
    val days: List<DayForecast>,
    val placeLabel: String,
    val fetchedAt: Long,
)

/** What Today shows for weather. */
data class WeatherUi(
    val mode: WeatherMode? = null,
    val weather: Weather? = null,
    val loading: Boolean = false,
    val error: String? = null,
)

/** Plain-language condition and emoji for a WMO weather code. */
fun describeWeather(code: Int, isDay: Boolean = true): Pair<String, String> = when (code) {
    0 -> "Clear" to if (isDay) "☀️" else "🌙"
    1 -> "Mostly clear" to if (isDay) "🌤️" else "🌙"
    2 -> "Partly cloudy" to if (isDay) "⛅" else "☁️"
    3 -> "Cloudy" to "☁️"
    45, 48 -> "Fog" to "🌫️"
    51, 53, 55 -> "Drizzle" to "🌦️"
    56, 57 -> "Freezing drizzle" to "🌧️"
    61 -> "Light rain" to "🌦️"
    63 -> "Rain" to "🌧️"
    65 -> "Heavy rain" to "🌧️"
    66, 67 -> "Freezing rain" to "🌧️"
    71 -> "Light snow" to "🌨️"
    73 -> "Snow" to "🌨️"
    75 -> "Heavy snow" to "❄️"
    77 -> "Snow grains" to "🌨️"
    80, 81 -> "Showers" to "🌦️"
    82 -> "Heavy showers" to "⛈️"
    85, 86 -> "Snow showers" to "🌨️"
    95 -> "Thunderstorms" to "⛈️"
    96, 99 -> "Storms with hail" to "⛈️"
    else -> "—" to "🌡️"
}

/** Fahrenheit for the US and the few other places that use it. */
fun defaultFahrenheit(locale: Locale = Locale.getDefault()): Boolean =
    locale.country in setOf("US", "LR", "MM", "BS", "BZ", "KY", "PW", "FM", "MH")

// ---------------------------------------------------------------- Open-Meteo wire format

@Serializable
private data class GeoResponse(val results: List<GeoResult>? = null)

@Serializable
private data class GeoResult(
    val name: String,
    val latitude: Double,
    val longitude: Double,
    val admin1: String? = null,
    val country: String? = null,
    @SerialName("country_code") val countryCode: String? = null,
)

@Serializable
private data class ForecastResponse(val current: Current? = null, val daily: Daily? = null)

@Serializable
private data class Current(
    @SerialName("temperature_2m") val temperature: Double? = null,
    @SerialName("apparent_temperature") val feelsLike: Double? = null,
    @SerialName("weather_code") val code: Int? = null,
    @SerialName("is_day") val isDay: Int? = null,
    @SerialName("relative_humidity_2m") val humidity: Double? = null,
    @SerialName("wind_speed_10m") val wind: Double? = null,
)

@Serializable
private data class Daily(
    val time: List<String> = emptyList(),
    @SerialName("weather_code") val code: List<Int?> = emptyList(),
    @SerialName("temperature_2m_max") val high: List<Double?> = emptyList(),
    @SerialName("temperature_2m_min") val low: List<Double?> = emptyList(),
    @SerialName("precipitation_probability_max") val rain: List<Int?> = emptyList(),
)

private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }

/** Turns a forecast response into [Weather]; null when the essentials are missing. */
internal fun parseForecast(body: String, fahrenheit: Boolean, placeLabel: String, now: Long): Weather? {
    val r = runCatching { json.decodeFromString(ForecastResponse.serializer(), body) }.getOrNull() ?: return null
    val c = r.current ?: return null
    val temp = c.temperature ?: return null
    val d = r.daily
    val days = d?.time?.indices?.mapNotNull { i ->
        val hi = d.high.getOrNull(i) ?: return@mapNotNull null
        val lo = d.low.getOrNull(i) ?: return@mapNotNull null
        DayForecast(d.time[i], d.code.getOrNull(i) ?: -1, hi, lo, d.rain.getOrNull(i))
    }.orEmpty()
    return Weather(
        temperature = temp, feelsLike = c.feelsLike ?: temp, code = c.code ?: -1, isDay = (c.isDay ?: 1) == 1,
        humidity = c.humidity?.toInt(), wind = c.wind, fahrenheit = fahrenheit, days = days,
        placeLabel = placeLabel, fetchedAt = now,
    )
}

internal fun parsePlaces(body: String): List<WeatherPlace> =
    runCatching { json.decodeFromString(GeoResponse.serializer(), body).results.orEmpty() }.getOrDefault(emptyList()).map { g ->
        val region = when {
            g.countryCode == "US" && !g.admin1.isNullOrBlank() -> g.admin1
            !g.admin1.isNullOrBlank() && !g.country.isNullOrBlank() -> "${g.admin1}, ${g.country}"
            else -> g.country.orEmpty()
        }
        WeatherPlace(g.name, region, g.latitude, g.longitude)
    }

// ---------------------------------------------------------------- Repository

class WeatherException(message: String) : Exception(message)

/**
 * Weather for Today from Open-Meteo (free, no account). Only coordinates are sent: either a city the
 * user picked or the phone's approximate location. The last forecast is cached so Today shows
 * something immediately, even offline.
 */
class WeatherRepository(private val context: Context, private val settings: SettingsStore) {
    private val cacheFile = File(context.cacheDir, "weather.json")
    private val lock = Mutex()
    private val _state = MutableStateFlow(WeatherUi(weather = readCache()))
    val state: StateFlow<WeatherUi> = _state.asStateFlow()

    fun hasLocationPermission() =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Refreshes unless the cached forecast for the same place is newer than [maxAgeMs]. */
    suspend fun refresh(maxAgeMs: Long = 20 * 60_000L) = lock.withLock {
        val s = settings.settings.first()
        val mode = s.weatherMode
        val fahrenheit = s.weatherFahrenheit ?: defaultFahrenheit()
        _state.value = _state.value.copy(mode = mode)
        if (mode == null || mode == WeatherMode.OFF) return@withLock
        val cached = _state.value.weather
        val now = System.currentTimeMillis()
        val samePlace = when (mode) {
            WeatherMode.CITY -> cached?.placeLabel == s.weatherPlace?.label
            else -> true
        }
        if (cached != null && samePlace && cached.fahrenheit == fahrenheit && now - cached.fetchedAt < maxAgeMs) {
            _state.value = _state.value.copy(error = null)
            return@withLock
        }
        _state.value = _state.value.copy(loading = true, error = null)
        val result = runCatching {
            val place = when (mode) {
                WeatherMode.CITY -> s.weatherPlace ?: throw WeatherException("Choose a city for the weather.")
                else -> currentPlace()
            }
            fetch(place, fahrenheit)
        }
        _state.value = result.fold(
            onSuccess = { w -> writeCache(w); WeatherUi(mode, w, false, null) },
            onFailure = { e ->
                val msg = (e as? WeatherException)?.message ?: "Couldn't update the weather. Check your connection."
                _state.value.copy(loading = false, error = msg, weather = if (samePlace) cached else null)
            },
        )
    }

    suspend fun search(query: String): List<WeatherPlace> = withContext(Dispatchers.IO) {
        if (query.isBlank()) return@withContext emptyList()
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        val lang = Locale.getDefault().language.ifBlank { "en" }
        parsePlaces(get("https://geocoding-api.open-meteo.com/v1/search?name=$q&count=8&language=$lang&format=json"))
    }

    private suspend fun fetch(place: WeatherPlace, fahrenheit: Boolean): Weather = withContext(Dispatchers.IO) {
        val url = "https://api.open-meteo.com/v1/forecast?latitude=${"%.4f".format(Locale.US, place.latitude)}" +
            "&longitude=${"%.4f".format(Locale.US, place.longitude)}" +
            "&current=temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m" +
            "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
            "&timezone=auto&forecast_days=6" +
            (if (fahrenheit) "&temperature_unit=fahrenheit&wind_speed_unit=mph" else "&wind_speed_unit=kmh")
        parseForecast(get(url), fahrenheit, place.label, System.currentTimeMillis())
            ?: throw WeatherException("The weather service sent something unexpected. Try again later.")
    }

    private fun get(url: String): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            conn.setRequestProperty("User-Agent", "Onespace-Android")
            if (conn.responseCode !in 200..299) throw WeatherException("The weather service is unavailable right now.")
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    // ---------- Current location ----------

    private suspend fun currentPlace(): WeatherPlace {
        if (!hasLocationPermission()) throw WeatherException("Allow location access, or choose a city instead.")
        val loc = location() ?: throw WeatherException("Couldn't find your location. Turn on Location, or choose a city.")
        return WeatherPlace(placeName(loc) ?: "Current location", "", loc.latitude, loc.longitude)
    }

    @SuppressLint("MissingPermission")
    private suspend fun location(): Location? {
        val lm = context.getSystemService(LocationManager::class.java) ?: return null
        val providers = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.PASSIVE_PROVIDER)
        }.filter { runCatching { lm.isProviderEnabled(it) || it == LocationManager.PASSIVE_PROVIDER }.getOrDefault(false) }
        val recent = providers.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
            .maxByOrNull { it.time }
        if (recent != null && System.currentTimeMillis() - recent.time < 60 * 60_000L) return recent
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val provider = providers.firstOrNull { it != LocationManager.PASSIVE_PROVIDER }
            if (provider != null) {
                val fresh = withTimeoutOrNull(12_000) {
                    suspendCancellableCoroutine<Location?> { cont ->
                        val signal = CancellationSignal()
                        cont.invokeOnCancellation { signal.cancel() }
                        runCatching {
                            lm.getCurrentLocation(provider, signal, context.mainExecutor) { cont.resume(it) }
                        }.onFailure { cont.resume(null) }
                    }
                }
                if (fresh != null) return fresh
            }
        }
        return recent
    }

    @Suppress("DEPRECATION")
    private suspend fun placeName(loc: Location): String? = withContext(Dispatchers.IO) {
        if (!Geocoder.isPresent()) return@withContext null
        runCatching {
            val a = Geocoder(context, Locale.getDefault()).getFromLocation(loc.latitude, loc.longitude, 1)?.firstOrNull()
                ?: return@runCatching null
            val city = a.locality ?: a.subAdminArea ?: return@runCatching null
            val state = a.adminArea
            if (state.isNullOrBlank()) city else "$city, $state"
        }.getOrNull()
    }

    // ---------- Cache ----------

    private fun readCache(): Weather? = runCatching {
        if (!cacheFile.exists()) null else json.decodeFromString(Weather.serializer(), cacheFile.readText())
    }.getOrNull()

    private fun writeCache(w: Weather) {
        runCatching { cacheFile.writeText(json.encodeToString(Weather.serializer(), w)) }
    }

    /** Forgets the shown forecast, e.g. after switching places. */
    fun invalidate() {
        _state.value = _state.value.copy(weather = null)
        runCatching { cacheFile.delete() }
    }
}
