package app.onespace.ui.nav

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.automirrored.outlined.StickyNote2
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfo
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffold
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffoldDefaults
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteType
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.material3.VerticalDivider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.window.core.layout.WindowHeightSizeClass
import androidx.window.core.layout.WindowWidthSizeClass
import app.onespace.ui.components.EmptyState
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.onespace.ui.home.TodayScreen
import app.onespace.ui.calendar.CalendarScreen
import app.onespace.ui.notes.browse.NotesHomeScreen
import app.onespace.ui.notes.editor.PageEditorScreen
import app.onespace.ui.settings.SettingsScreen
import app.onespace.ui.upkeep.AssetDetailScreen
import app.onespace.ui.upkeep.UpkeepScreen
import app.onespace.ui.plan.PlanScreen
import app.onespace.ui.plan.projects.ProjectDetailScreen
import app.onespace.ui.plan.reminders.ReminderListScreen
import app.onespace.ui.plan.SmartList
import app.onespace.ui.search.SearchScreen
import app.onespace.ui.search.SearchTarget
import app.onespace.capture.QuickCapture

enum class TopLevel(val route: String, val label: String, val icon: ImageVector, val selectedIcon: ImageVector) {
    TODAY("today", "Today", Icons.Outlined.WbSunny, Icons.Rounded.WbSunny),
    NOTES("notes", "Notes", Icons.AutoMirrored.Outlined.StickyNote2, Icons.AutoMirrored.Rounded.StickyNote2),
    CALENDAR("calendar", "Calendar", Icons.Outlined.CalendarMonth, Icons.Rounded.CalendarMonth),
    PLAN("plan", "Plan", Icons.Outlined.TaskAlt, Icons.Rounded.TaskAlt),
    UPKEEP("upkeep", "Upkeep", Icons.Outlined.Build, Icons.Rounded.Build),
}

@Composable
fun OnespaceNav(startDestination: String?, onConsumedDestination: () -> Unit) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val top = TopLevel.entries.firstOrNull { it.route == route }
    val container = app.onespace.ui.components.appContainer()

    LaunchedEffect(startDestination) {
        val d = startDestination ?: return@LaunchedEffect
        onConsumedDestination()
        when {
            d == QuickCapture.COUNTDOWNS -> { container.calendarPage.value = 1; nav.goTop(TopLevel.CALENDAR) }
            // From the widget, Quick Settings tile or app shortcut.
            d == QuickCapture.NEW_NOTE -> nav.openNote(QuickCapture.newNote(container))
            d == QuickCapture.NEW_REMINDER -> { nav.goTop(TopLevel.PLAN); nav.navigate("reminders/smart/today?add=true") }
            d == QuickCapture.TODAY_REMINDERS -> { nav.goTop(TopLevel.PLAN); nav.navigate("reminders/smart/today") }
            d.startsWith("note/") -> nav.openNote(d.removePrefix("note/"))
            else -> TopLevel.entries.firstOrNull { it.route == d }?.let { nav.goTop(it) }
        }
    }

    val adaptive = NavigationSuiteScaffoldDefaults.calculateFromAdaptiveInfo(currentWindowAdaptiveInfo())
    NavigationSuiteScaffold(
        layoutType = if (top == null && route != null) NavigationSuiteType.None else adaptive,
        navigationSuiteItems = {
            TopLevel.entries.forEach { t ->
                item(
                    selected = t == top,
                    onClick = { nav.goTop(t) },
                    icon = { Icon(if (t == top) t.selectedIcon else t.icon, null) },
                    label = { Text(t.label) },
                )
            }
        },
    ) {
        NavHost(
            navController = nav,
            startDestination = TopLevel.TODAY.route,
            enterTransition = {
                if (isTopSwitch()) fadeIn(tween(180))
                else slideIntoContainer(AnimatedContentTransitionScope.SlideDirection.Start, tween(300)) + fadeIn(tween(300))
            },
            exitTransition = {
                if (isTopSwitch()) fadeOut(tween(120))
                else fadeOut(tween(200))
            },
            popEnterTransition = { fadeIn(tween(250)) },
            popExitTransition = {
                slideOutOfContainer(AnimatedContentTransitionScope.SlideDirection.End, tween(280)) + fadeOut(tween(280))
            },
        ) {
            composable(TopLevel.TODAY.route) {
                TodayScreen(
                    onOpenNote = { id, draw -> nav.openNote(id, draw) },
                    onOpenSettings = { nav.navigate("settings") },
                    onOpenCalendar = { nav.goTop(TopLevel.CALENDAR) },
                    onOpenCountdowns = { container.calendarPage.value = 1; nav.goTop(TopLevel.CALENDAR) },
                    onOpenUpkeep = { nav.goTop(TopLevel.UPKEEP) },
                    onOpenPlan = { nav.goTop(TopLevel.PLAN) },
                    onOpenProject = { nav.navigate("project/$it") },
                    onOpenNotes = { nav.goTop(TopLevel.NOTES) },
                    onOpenSearch = { nav.navigate("search") },
                    onNewEvent = { container.calendarPage.value = 2; nav.goTop(TopLevel.CALENDAR) },
                )
            }
            composable(TopLevel.NOTES.route) {
                if (splitNotes()) NotesSplit(onOpenProject = { nav.navigate("project/$it") })
                else NotesHomeScreen(onOpenNote = { nav.openNote(it) })
            }
            composable(TopLevel.CALENDAR.route) { CalendarScreen() }
            composable(TopLevel.PLAN.route) {
                PlanScreen(
                    onOpenSmart = { nav.navigate("reminders/smart/${it.route}") },
                    onOpenList = { nav.navigate("reminders/list/$it") },
                    onOpenProject = { nav.navigate("project/$it") },
                )
            }
            val openArg = navArgument("open") { type = NavType.StringType; nullable = true; defaultValue = null }
            val addArg = navArgument("add") { type = NavType.BoolType; defaultValue = false }
            composable("reminders/smart/{kind}?open={open}&add={add}", arguments = listOf(navArgument("kind") { type = NavType.StringType }, openArg, addArg)) { e ->
                val smart = SmartList.entries.firstOrNull { it.route == e.arguments?.getString("kind") } ?: SmartList.ALL
                ReminderListScreen(
                    smart, null, onBack = { nav.popBackStack() }, onOpenProject = { nav.navigate("project/$it") },
                    openId = e.arguments?.getString("open"), focusAdd = e.arguments?.getBoolean("add") == true,
                )
            }
            composable("reminders/list/{id}?open={open}", arguments = listOf(navArgument("id") { type = NavType.StringType }, openArg)) { e ->
                val id = e.arguments?.getString("id") ?: return@composable
                ReminderListScreen(null, id, onBack = { nav.popBackStack() }, onOpenProject = { nav.navigate("project/$it") }, openId = e.arguments?.getString("open"))
            }
            composable("search") {
                SearchScreen(onBack = { nav.popBackStack() }) { t ->
                    when (t) {
                        is SearchTarget.Note -> nav.openNote(t.id)
                        is SearchTarget.Project -> nav.navigate("project/${t.id}")
                        is SearchTarget.Reminder -> nav.navigate(
                            if (t.r.listId != null) "reminders/list/${t.r.listId}?open=${t.r.id}" else "reminders/smart/all?open=${t.r.id}"
                        )
                        is SearchTarget.Day -> { container.calendarJump.value = t.date; nav.goTop(TopLevel.CALENDAR) }
                        SearchTarget.Countdowns -> { container.calendarPage.value = 1; nav.goTop(TopLevel.CALENDAR) }
                        SearchTarget.Upkeep -> nav.goTop(TopLevel.UPKEEP)
                        is SearchTarget.Asset -> nav.navigate("asset/${t.id}")
                    }
                }
            }
            composable("project/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
                val id = e.arguments?.getString("id") ?: return@composable
                ProjectDetailScreen(id, onBack = { nav.popBackStack() }, onOpenNote = { nav.openNote(it) }, onOpenNoteAtEnd = { nav.openNote(it, end = true) }, onOpenNoteToDraw = { nav.openNote(it, draw = true, end = true) })
            }
            composable(TopLevel.UPKEEP.route) { UpkeepScreen(onOpenAsset = { nav.navigate("asset/$it") }) }
            composable(
                "note/{id}?draw={draw}&end={end}",
                arguments = listOf(
                    navArgument("id") { type = NavType.StringType },
                    navArgument("draw") { type = NavType.BoolType; defaultValue = false },
                    navArgument("end") { type = NavType.BoolType; defaultValue = false },
                ),
            ) { e ->
                val id = e.arguments?.getString("id") ?: return@composable
                val draw = e.arguments?.getBoolean("draw") ?: false
                val end = e.arguments?.getBoolean("end") ?: false
                PageEditorScreen(
                    id, draw, scrollToEnd = end, onBack = { nav.popBackStack() }, onOpenPage = { nav.openNote(it) },
                    onOpenProject = { nav.navigate("project/$it") },
                )
            }
            composable("asset/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { e ->
                val id = e.arguments?.getString("id") ?: return@composable
                AssetDetailScreen(id, onBack = { nav.popBackStack() })
            }
            composable("settings") { SettingsScreen(onBack = { nav.popBackStack() }, onOpenCalendar = { nav.goTop(TopLevel.CALENDAR) }) }
        }
    }
}

private fun AnimatedContentTransitionScope<androidx.navigation.NavBackStackEntry>.isTopSwitch(): Boolean {
    val tops = TopLevel.entries.map { it.route }
    return initialState.destination.route in tops && targetState.destination.route in tops
}

private fun NavHostController.goTop(t: TopLevel) {
    navigate(t.route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

private fun NavHostController.openNote(id: String, draw: Boolean = false, end: Boolean = false) = navigate("note/$id?draw=$draw&end=$end")

/**
 * Tablets and unfolded foldables show the page tree beside the open note. Phones (and phones
 * turned sideways, which are too short for it) keep one screen at a time.
 */
@Composable
private fun splitNotes(): Boolean {
    val size = currentWindowAdaptiveInfo().windowSizeClass
    return size.windowWidthSizeClass == WindowWidthSizeClass.EXPANDED ||
        (size.windowWidthSizeClass == WindowWidthSizeClass.MEDIUM && size.windowHeightSizeClass != WindowHeightSizeClass.COMPACT)
}

@Composable
private fun NotesSplit(onOpenProject: (String) -> Unit) {
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    Row(Modifier.fillMaxSize()) {
        Box(Modifier.width(360.dp).fillMaxHeight()) { NotesHomeScreen(onOpenNote = { open = it }, selectedId = open) }
        VerticalDivider()
        Box(Modifier.weight(1f).fillMaxHeight()) {
            val id = open
            if (id == null) {
                EmptyState(
                    Icons.AutoMirrored.Outlined.StickyNote2, "Pick a page",
                    "Choose a page on the left to open it here, or make a new one.",
                )
            } else key(id) {
                PageEditorScreen(id, false, onBack = { open = null }, onOpenPage = { open = it }, onOpenProject = onOpenProject)
            }
        }
    }
}
