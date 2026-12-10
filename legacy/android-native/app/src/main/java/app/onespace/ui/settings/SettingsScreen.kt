package app.onespace.ui.settings

import android.content.Intent
import app.onespace.ui.components.readableWidth
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Palette
import androidx.compose.material.icons.rounded.PanTool
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberTopAppBarState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.BuildConfig
import app.onespace.data.prefs.AppSettings
import app.onespace.data.prefs.ThemeMode
import app.onespace.ui.components.SectionHeader
import app.onespace.ui.components.appContainer
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.home.WeatherSheet
import app.onespace.ui.home.WeatherViewModel
import app.onespace.data.prefs.WeatherMode
import androidx.compose.material.icons.rounded.WbSunny
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(onBack: () -> Unit, onOpenCalendar: () -> Unit) {
    val c = appContainer()
    val settings by c.settings.settings.collectAsStateWithLifecycle(AppSettings())
    var weatherSheet by remember { mutableStateOf(false) }
    val weatherVm = containerViewModel { WeatherViewModel(it) }
    var calendarGranted by remember { mutableStateOf(c.calendar.hasPermission()) }
    LifecycleResumeEffect(Unit) { calendarGranted = c.calendar.hasPermission(); onPauseOrDispose { } }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior(rememberTopAppBarState())
    var name by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(settings.userName) { if (name == null) name = settings.userName }
    LaunchedEffect(name) {
        val n = name ?: return@LaunchedEffect
        delay(400)
        if (n != settings.userName) c.settings.setUserName(n.trim())
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            LargeTopAppBar(
                title = { Text("Settings") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
                scrollBehavior = scroll,
            )
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding).readableWidth(720.dp), contentPadding = PaddingValues(bottom = 48.dp)) {
            item { SectionHeader("You") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Person, null) },
                    headlineContent = {
                        OutlinedTextField(
                            name ?: "", { name = it }, label = { Text("Your name") }, singleLine = true,
                            supportingText = { Text("Used for your greeting on Today") }, modifier = Modifier.fillMaxWidth(),
                        )
                    },
                )
            }
            item { SectionHeader("Appearance") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.DarkMode, null) },
                    headlineContent = { Text("Theme") },
                    supportingContent = {
                        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                            val opts = listOf(ThemeMode.SYSTEM to "System", ThemeMode.LIGHT to "Light", ThemeMode.DARK to "Dark")
                            opts.forEachIndexed { i, (m, l) ->
                                SegmentedButton(
                                    selected = settings.themeMode == m,
                                    onClick = { scope.launch { c.settings.setThemeMode(m) } },
                                    shape = SegmentedButtonDefaults.itemShape(i, opts.size),
                                ) { Text(l) }
                            }
                        }
                    },
                )
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Palette, null) },
                    headlineContent = { Text("Match wallpaper colors") },
                    supportingContent = { Text("Use Material You colors instead of the Onespace palette") },
                    trailingContent = {
                        Switch(settings.dynamicColor, { scope.launch { c.settings.setDynamicColor(it) } })
                    },
                )
            }
            item { SectionHeader("Calendar") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.CalendarMonth, null) },
                    headlineContent = { Text("Google Calendar") },
                    supportingContent = {
                        Text(
                            if (calendarGranted) "Connected through the calendars synced to this phone. Choose which ones to show from the filter on the Calendar tab."
                            else "Not connected. Open the Calendar tab to allow access."
                        )
                    },
                    modifier = Modifier.clickable(onClick = onOpenCalendar),
                )
            }
            item { SectionHeader("Weather") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.WbSunny, null) },
                    headlineContent = { Text("Weather on Today") },
                    supportingContent = {
                        Text(
                            when (settings.weatherMode) {
                                WeatherMode.CURRENT -> "Your current location"
                                WeatherMode.CITY -> settings.weatherPlace?.label ?: "Choose a city"
                                WeatherMode.OFF -> "Hidden"
                                null -> "Not set up"
                            }
                        )
                    },
                    modifier = Modifier.clickable { weatherSheet = true },
                )
            }
            item { SectionHeader("Handwriting") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.PanTool, null) },
                    headlineContent = { Text("Draw with finger") },
                    supportingContent = { Text("Turn off to use your finger for scrolling and a stylus for ink") },
                    trailingContent = { Switch(settings.fingerDrawing, { scope.launch { c.settings.setFingerDrawing(it) } }) },
                )
            }
            item { SectionHeader("Notifications") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Notifications, null) },
                    headlineContent = { Text("Notification settings") },
                    supportingContent = { Text("Countdown reminders and upkeep alerts") },
                    modifier = Modifier.clickable {
                        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                        runCatching { ctx.startActivity(intent) }
                    },
                )
            }
            item { SectionHeader("Backup & restore") }
            item { BackupSettings(settings) }
            item { SectionHeader("About") }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Lock, null) },
                    headlineContent = { Text("Private by design") },
                    supportingContent = {
                        Text("Your notes, handwriting and logs are stored only on this device. Onespace has no account and no tracking. Calendar events are read from your phone's own calendar storage. Only two things go online: the weather (the coordinates of the place you chose are sent to Open-Meteo) and, if you use it, OneNote import, which talks straight to Microsoft.")
                    },
                )
            }
            item {
                ListItem(
                    leadingContent = { Icon(Icons.Rounded.Info, null) },
                    headlineContent = { Text("Onespace") },
                    supportingContent = { Text("Version ${BuildConfig.VERSION_NAME}") },
                )
            }
        }
    }
    if (weatherSheet) WeatherSheet(weatherVm, onDismiss = { weatherSheet = false })
}
