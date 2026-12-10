package app.onespace.ui.home

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.MyLocation
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.prefs.AppSettings
import app.onespace.data.prefs.WeatherMode
import app.onespace.data.prefs.WeatherPlace
import app.onespace.data.weather.Weather
import app.onespace.data.weather.WeatherUi
import app.onespace.data.weather.defaultFahrenheit
import app.onespace.data.weather.describeWeather
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.roundToInt

// ---------------------------------------------------------------- State

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class WeatherViewModel(private val c: AppContainer) : ViewModel() {
    val state: StateFlow<WeatherUi> = c.weather.state
    val settings: StateFlow<AppSettings> = c.settings.settings.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), AppSettings())

    val query = MutableStateFlow("")
    val searching = MutableStateFlow(false)
    val results: StateFlow<List<WeatherPlace>> = query.debounce(300).mapLatest { q ->
        if (q.trim().length < 2) emptyList()
        else {
            searching.value = true
            runCatching { c.weather.search(q) }.getOrDefault(emptyList()).also { searching.value = false }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    fun hasLocationPermission() = c.weather.hasLocationPermission()
    fun refresh(force: Boolean = false) = viewModelScope.launch { c.weather.refresh(if (force) 0 else 20 * 60_000L) }

    fun useCurrentLocation() = viewModelScope.launch {
        c.settings.setWeatherMode(WeatherMode.CURRENT)
        c.weather.invalidate()
        c.weather.refresh(0)
    }

    fun useCity(place: WeatherPlace) = viewModelScope.launch {
        c.settings.setWeatherPlace(place)
        c.weather.invalidate()
        query.value = ""
        c.weather.refresh(0)
    }

    fun setFahrenheit(on: Boolean) = viewModelScope.launch {
        c.settings.setWeatherFahrenheit(on)
        c.weather.refresh(0)
    }

    fun turnOff() = viewModelScope.launch {
        c.settings.setWeatherMode(WeatherMode.OFF)
        c.weather.refresh()
    }
}

// ---------------------------------------------------------------- Today card

private fun deg(v: Double) = "${v.roundToInt()}°"

private fun skyBrush(w: Weather?): Brush {
    val (a, b) = when {
        w == null -> Color(0xFF5B8DEF) to Color(0xFF8FB8FF)
        !w.isDay -> Color(0xFF1E2A4A) to Color(0xFF3B4A7A)
        w.code in 51..99 -> Color(0xFF4F6D8F) to Color(0xFF7D97B3)
        w.code in 2..48 -> Color(0xFF6A8CC2) to Color(0xFF9DB6DA)
        else -> Color(0xFF3D8BFD) to Color(0xFF7CC4FF)
    }
    return Brush.linearGradient(listOf(a, b))
}

/** The weather strip at the top of Today, or an invitation to set it up. */
@Composable
fun TodayWeather(vm: WeatherViewModel, ui: WeatherUi, onOpenSettings: () -> Unit, modifier: Modifier = Modifier) {
    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) vm.useCurrentLocation() else onOpenSettings()
    }
    fun useLocation() {
        if (vm.hasLocationPermission()) vm.useCurrentLocation() else askLocation.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
    }

    when (ui.mode) {
        WeatherMode.OFF -> return
        null -> {
            Column(
                modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(skyBrush(null)).padding(20.dp),
            ) {
                Text("☀️  Add the weather", style = MaterialTheme.typography.titleMedium, color = Color.White)
                Text(
                    "Show today's forecast here, for where you are or for a city you choose.",
                    style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.9f),
                )
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = ::useLocation) {
                        Icon(Icons.Rounded.MyLocation, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("My location")
                    }
                    FilledTonalButton(onClick = onOpenSettings) {
                        Icon(Icons.Rounded.Place, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Choose a city")
                    }
                }
                TextButton(onClick = vm::turnOff) { Text("Not now", color = Color.White) }
            }
            return
        }
        else -> Unit
    }

    val w = ui.weather
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(skyBrush(w))
            .clickable(onClick = onOpenSettings).padding(horizontal = 20.dp, vertical = 16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Place, null, Modifier.size(16.dp), tint = Color.White.copy(alpha = 0.9f))
            Spacer(Modifier.width(4.dp))
            Text(
                w?.placeLabel ?: if (ui.mode == WeatherMode.CURRENT) "Current location" else "Weather",
                style = MaterialTheme.typography.labelLarge, color = Color.White.copy(alpha = 0.95f),
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
            )
            if (ui.loading) CircularProgressIndicator(Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
            else IconButton(onClick = { vm.refresh(force = true) }, modifier = Modifier.size(28.dp)) {
                Icon(Icons.Rounded.Refresh, "Refresh weather", Modifier.size(18.dp), tint = Color.White)
            }
        }
        if (w == null) {
            Spacer(Modifier.height(8.dp))
            Text(
                ui.error ?: "Getting the forecast…",
                style = MaterialTheme.typography.bodyMedium, color = Color.White,
            )
            return@Column
        }
        val (label, emoji) = describeWeather(w.code, w.isDay)
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
            Text(emoji, fontSize = 44.sp)
            Spacer(Modifier.width(12.dp))
            Text(deg(w.temperature), fontSize = 52.sp, fontWeight = FontWeight.Light, color = Color.White)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.titleMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val today = w.days.firstOrNull()
                Text(
                    listOfNotNull(
                        today?.let { "H ${deg(it.high)}  L ${deg(it.low)}" },
                        "Feels ${deg(w.feelsLike)}",
                    ).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.9f),
                )
                today?.rainChance?.takeIf { it > 0 }?.let {
                    Text("$it% chance of rain", style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.9f))
                }
            }
        }
        if (w.days.size > 1) {
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                w.days.drop(1).take(5).forEach { d ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        val name = runCatching { LocalDate.parse(d.date).dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.getDefault()) }
                            .getOrDefault("")
                        Text(name, style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.9f))
                        Text(describeWeather(d.code).second, fontSize = 20.sp)
                        Text("${deg(d.high)} ${deg(d.low)}", style = MaterialTheme.typography.labelSmall, color = Color.White)
                    }
                }
            }
        }
        ui.error?.let {
            Text(it, style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.85f), modifier = Modifier.padding(top = 6.dp))
        }
    }
}

// ---------------------------------------------------------------- Settings sheet

/** Choose where the weather comes from: this phone's location or a fixed city, plus units. */
@Composable
fun WeatherSheet(vm: WeatherViewModel, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val settings by vm.settings.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()
    val searching by vm.searching.collectAsStateWithLifecycle()
    var denied by remember { mutableStateOf(false) }
    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) { vm.useCurrentLocation(); onDismiss() } else denied = true
    }
    val fahrenheit = settings.weatherFahrenheit ?: defaultFahrenheit()

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 20.dp).navigationBarsPadding().padding(bottom = 16.dp)) {
            Text("Weather", style = MaterialTheme.typography.titleLarge)
            Text(
                "Forecasts come from Open-Meteo. Only the place's coordinates are sent.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(16.dp))
            val usingLocation = settings.weatherMode == WeatherMode.CURRENT
            ListItem(
                leadingContent = { Icon(Icons.Rounded.MyLocation, null) },
                headlineContent = { Text("Use my location") },
                supportingContent = { Text(if (usingLocation) "On. Updates wherever you are." else "Follows you as you travel") },
                trailingContent = { if (usingLocation) Text("On", color = MaterialTheme.colorScheme.primary) },
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).clickable {
                    if (vm.hasLocationPermission()) { vm.useCurrentLocation(); onDismiss() }
                    else askLocation.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
                },
            )
            if (denied) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 16.dp)) {
                    Text(
                        "Location access is off for Onespace.", style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error, modifier = Modifier.weight(1f),
                    )
                    TextButton(onClick = {
                        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                    }) { Text("App settings") }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text("Or always show one city", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 8.dp, bottom = 8.dp))
            settings.weatherPlace?.takeIf { settings.weatherMode == WeatherMode.CITY }?.let {
                Text(
                    "Showing ${it.label}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(bottom = 8.dp),
                )
            }
            OutlinedTextField(
                value = query, onValueChange = { vm.query.value = it }, singleLine = true,
                placeholder = { Text("City, e.g. Austin") },
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = {
                    if (searching) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else if (query.isNotEmpty()) IconButton(onClick = { vm.query.value = "" }) { Icon(Icons.Rounded.Close, "Clear") }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            LazyColumn(Modifier.heightIn(max = 280.dp)) {
                items(results, key = { "${it.latitude},${it.longitude}" }) { p ->
                    ListItem(
                        leadingContent = { Icon(Icons.Rounded.Place, null) },
                        headlineContent = { Text(p.name) },
                        supportingContent = { if (p.region.isNotBlank()) Text(p.region) },
                        modifier = Modifier.clickable { vm.useCity(p); onDismiss() },
                    )
                }
                if (query.trim().length >= 2 && !searching && results.isEmpty()) {
                    item {
                        Text(
                            "No places found. Check the spelling or your connection.",
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(12.dp),
                        )
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            Text("Units", style = MaterialTheme.typography.titleSmall)
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                SegmentedButton(fahrenheit, { vm.setFahrenheit(true) }, SegmentedButtonDefaults.itemShape(0, 2)) { Text("°F") }
                SegmentedButton(!fahrenheit, { vm.setFahrenheit(false) }, SegmentedButtonDefaults.itemShape(1, 2)) { Text("°C") }
            }
            if (settings.weatherMode != WeatherMode.OFF && settings.weatherMode != null) {
                Spacer(Modifier.height(8.dp))
                OutlinedButton(onClick = { vm.turnOff(); onDismiss() }, modifier = Modifier.fillMaxWidth()) { Text("Hide weather on Today") }
            }
        }
    }
}
