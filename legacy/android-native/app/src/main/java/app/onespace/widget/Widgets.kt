package app.onespace.widget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import app.onespace.OnespaceApp
import app.onespace.R
import app.onespace.capture.QuickCapture
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.Repeat
import app.onespace.data.db.ReminderEntity
import app.onespace.data.repo.dueDate
import app.onespace.data.repo.dueTime
import app.onespace.data.repo.nextOccurrence
import app.onespace.ui.theme.Accents
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit

private fun container(context: Context) = (context.applicationContext as OnespaceApp).container

// ------------------------------------------------------------------ Shared pieces

@Composable
private fun Panel(context: Context, title: String, open: String, add: String?, content: @Composable () -> Unit) {
    Column(
        GlanceModifier.fillMaxSize().background(GlanceTheme.colors.widgetBackground).cornerRadius(24.dp).padding(14.dp),
    ) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                title, modifier = GlanceModifier.defaultWeight().clickable(actionStartActivity(QuickCapture.openIntent(context, open))),
                style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 16.sp, fontWeight = FontWeight.Bold),
            )
            if (add != null) Box(
                GlanceModifier.size(32.dp).cornerRadius(16.dp).background(GlanceTheme.colors.primary)
                    .clickable(actionStartActivity(QuickCapture.openIntent(context, add))),
                contentAlignment = Alignment.Center,
            ) {
                Image(ImageProvider(R.drawable.ic_widget_add), "Add", GlanceModifier.size(20.dp), colorFilter = ColorFilter.tint(GlanceTheme.colors.onPrimary))
            }
        }
        Spacer(GlanceModifier.height(8.dp))
        content()
    }
}

@Composable
private fun Empty(text: String) {
    Box(GlanceModifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(text, style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 13.sp))
    }
}

private fun daysLabel(days: Long) = when (days) { 0L -> "Today"; 1L -> "Tomorrow"; else -> "$days days" }

// ------------------------------------------------------------------ Countdowns

/** Upcoming countdowns, soonest first, with the days left. */
class CountdownsWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val flow = container(context).countdowns.all
        val initial = flow.first()
        provideContent {
            val list by flow.collectAsState(initial)
            GlanceTheme { CountdownsContent(context, upcomingCountdowns(list)) }
        }
    }
}

/** The countdowns still to come, soonest first, paired with when they happen. */
fun upcomingCountdowns(list: List<CountdownEntity>, now: Long = System.currentTimeMillis()): List<Pair<CountdownEntity, Long>> =
    list.map { it to it.nextOccurrence(now) }
        .filter { (c, next) -> !(c.repeat == Repeat.NONE && next < now) }
        .sortedBy { it.second }

@Composable
private fun CountdownsContent(context: Context, items: List<Pair<CountdownEntity, Long>>) {
    val zone = ZoneId.systemDefault()
    val today = LocalDate.now(zone)
    Panel(context, "Countdowns", QuickCapture.COUNTDOWNS, add = null) {
        if (items.isEmpty()) Empty("Nothing to count down to yet")
        else LazyColumn {
            items(items.take(12), itemId = { it.first.id.hashCode().toLong() }) { (c, next) ->
                val day = java.time.Instant.ofEpochMilli(next).atZone(zone).toLocalDate()
                val accent = Accents[((c.colorIndex % Accents.size) + Accents.size) % Accents.size].light
                Column(GlanceModifier.fillMaxWidth().padding(vertical = 3.dp)) {
                    Row(
                        GlanceModifier.fillMaxWidth().cornerRadius(16.dp).background(ColorProvider(accent.copy(alpha = 0.16f)))
                            .padding(horizontal = 12.dp, vertical = 8.dp)
                            .clickable(actionStartActivity(QuickCapture.openIntent(context, QuickCapture.COUNTDOWNS))),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(c.emoji, style = TextStyle(fontSize = 18.sp))
                        Spacer(GlanceModifier.width(10.dp))
                        Column(GlanceModifier.defaultWeight()) {
                            Text(c.title, maxLines = 1, style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 14.sp, fontWeight = FontWeight.Medium))
                            Text(day.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)), maxLines = 1,
                                style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 12.sp))
                        }
                        Text(
                            daysLabel(ChronoUnit.DAYS.between(today, day).coerceAtLeast(0)),
                            style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 15.sp, fontWeight = FontWeight.Bold),
                        )
                    }
                }
            }
        }
    }
}

class CountdownsWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = CountdownsWidget()
}

// ------------------------------------------------------------------ Today's reminders

private val ReminderKey = ActionParameters.Key<String>("reminder")

/** Reminders due today or overdue; tap the circle to check one off. */
class RemindersWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val flow = container(context).reminders.all
        val initial = flow.first()
        provideContent {
            val list by flow.collectAsState(initial)
            GlanceTheme { RemindersContent(context, dueToday(list)) }
        }
    }
}

/** Open reminders due today or earlier, overdue first, then by time. */
fun dueToday(list: List<ReminderEntity>, today: LocalDate = LocalDate.now()): List<ReminderEntity> =
    list.filter { it.completedAt == null && it.parentId == null && it.dueDate()?.let { d -> !d.isAfter(today) } == true }
        .sortedWith(compareBy<ReminderEntity> { it.dueAt ?: Long.MAX_VALUE }.thenBy { it.sortOrder })

@Composable
private fun RemindersContent(context: Context, items: List<ReminderEntity>) {
    val today = LocalDate.now()
    Panel(context, if (items.isEmpty()) "Today" else "Today · ${items.size}", QuickCapture.TODAY_REMINDERS, add = QuickCapture.NEW_REMINDER) {
        if (items.isEmpty()) Empty("Nothing due today")
        else LazyColumn {
            items(items.take(20), itemId = { it.id.hashCode().toLong() }) { r ->
                val overdue = r.dueDate()?.isBefore(today) == true
                Row(GlanceModifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                    Image(
                        ImageProvider(R.drawable.ic_widget_circle), "Mark done",
                        GlanceModifier.size(26.dp).clickable(actionRunCallback<CompleteReminder>(actionParametersOf(ReminderKey to r.id))),
                        colorFilter = ColorFilter.tint(GlanceTheme.colors.primary),
                    )
                    Spacer(GlanceModifier.width(10.dp))
                    Column(GlanceModifier.defaultWeight().clickable(actionStartActivity(QuickCapture.openIntent(context, QuickCapture.TODAY_REMINDERS)))) {
                        Text(r.title.ifBlank { "Untitled" }, maxLines = 2, style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 14.sp))
                        val time = if (r.hasTime) r.dueTime()?.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)) else null
                        val sub = listOfNotNull(if (overdue) "Overdue" else null, time).joinToString(" · ")
                        if (sub.isNotEmpty()) Text(
                            sub,
                            style = TextStyle(color = if (overdue) GlanceTheme.colors.error else GlanceTheme.colors.onSurfaceVariant, fontSize = 12.sp),
                        )
                    }
                }
            }
        }
    }
}

class CompleteReminder : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[ReminderKey] ?: return
        val c = container(context)
        c.reminders.get(id)?.takeIf { it.completedAt == null }?.let { c.reminders.complete(it) }
        RemindersWidget().update(context, glanceId)
    }
}

class RemindersWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = RemindersWidget()
}

// ------------------------------------------------------------------ Quick capture

/** Two big buttons: a new note (in the Inbox) or a new reminder. */
class QuickCaptureWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent { GlanceTheme { QuickContent(context) } }
    }
}

@Composable
private fun QuickContent(context: Context) {
    Row(
        GlanceModifier.fillMaxSize().background(GlanceTheme.colors.widgetBackground).cornerRadius(24.dp).padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        QuickButton(context, "Note", R.drawable.ic_quick_note, QuickCapture.NEW_NOTE, GlanceModifier.defaultWeight())
        Spacer(GlanceModifier.width(8.dp))
        QuickButton(context, "Reminder", R.drawable.ic_quick_reminder, QuickCapture.NEW_REMINDER, GlanceModifier.defaultWeight())
    }
}

@Composable
private fun QuickButton(context: Context, label: String, icon: Int, destination: String, modifier: GlanceModifier) {
    Row(
        modifier.fillMaxSize().cornerRadius(18.dp).background(GlanceTheme.colors.primaryContainer)
            .clickable(actionStartActivity(QuickCapture.openIntent(context, destination))).padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(ImageProvider(icon), null, GlanceModifier.size(20.dp), colorFilter = ColorFilter.tint(GlanceTheme.colors.onPrimaryContainer))
        Spacer(GlanceModifier.width(6.dp))
        Text(label, maxLines = 1, style = TextStyle(color = GlanceTheme.colors.onPrimaryContainer, fontSize = 15.sp, fontWeight = FontWeight.Medium))
    }
}

class QuickCaptureWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = QuickCaptureWidget()
}

// ------------------------------------------------------------------ Keeping them fresh

object WidgetSync {
    /** Redraws the widgets whenever countdowns or reminders change (a short pause groups bursts). */
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    suspend fun run(context: Context) {
        val c = container(context)
        combine(c.countdowns.all, c.reminders.all) { _, _ -> System.nanoTime() }
            .debounce(1_000)
            .collect { refresh(context) }
    }

    suspend fun refresh(context: Context) {
        runCatching { CountdownsWidget().updateAll(context) }
        runCatching { RemindersWidget().updateAll(context) }
    }
}

