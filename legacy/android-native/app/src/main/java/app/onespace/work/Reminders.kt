package app.onespace.work

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import app.onespace.MainActivity
import app.onespace.OnespaceApp
import app.onespace.R
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.ReminderEntity
import app.onespace.data.repo.alertAt
import app.onespace.data.repo.dueTime
import app.onespace.util.formatTime
import kotlinx.coroutines.launch
import app.onespace.data.db.Repeat
import app.onespace.data.repo.nextDue
import app.onespace.data.repo.nextOccurrence
import app.onespace.util.formatDateTime
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit

class ReminderScheduler(private val context: Context) {
    private val wm get() = WorkManager.getInstance(context)

    /** Scheduling must never crash the app (e.g. if WorkManager isn't ready yet). */
    private inline fun safely(block: () -> Unit) {
        try { block() } catch (e: IllegalStateException) { android.util.Log.w("Onespace", "Scheduling skipped", e) }
    }

    fun scheduleCountdown(c: CountdownEntity) = safely { scheduleCountdownInternal(c) }

    private fun scheduleCountdownInternal(c: CountdownEntity) {
        val name = "countdown-${c.id}"
        val minutes = c.remindMinutesBefore
        if (minutes == null) {
            wm.cancelUniqueWork(name); return
        }
        val now = System.currentTimeMillis()
        var target = c.nextOccurrence(now)
        var fireAt = target - minutes * 60_000L
        if (fireAt <= now && c.repeat != Repeat.NONE) {
            // Reminder window for this occurrence has passed; aim for the next one.
            target = c.nextOccurrence(target + 1)
            fireAt = target - minutes * 60_000L
        }
        if (fireAt <= now) {
            wm.cancelUniqueWork(name); return
        }
        val req = OneTimeWorkRequestBuilder<CountdownReminderWorker>()
            .setInitialDelay(fireAt - now, TimeUnit.MILLISECONDS)
            .setInputData(workDataOf("id" to c.id, "target" to target))
            .addTag("countdown")
            .build()
        wm.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, req)
    }

    fun cancelCountdown(id: String) = safely { wm.cancelUniqueWork("countdown-$id") }

    /** Alerts at a reminder's time (or 9 AM on its day), replacing any earlier alert for it. */
    fun scheduleReminder(r: ReminderEntity) = safely {
        val name = "reminder-${r.id}"
        val at = r.alertAt()
        val now = System.currentTimeMillis()
        cancelAlarm(r.id)
        if (r.completedAt != null || at == null || at <= now) { wm.cancelUniqueWork(name); return@safely }
        // An exact alarm rings on the minute even in Doze. WorkManager is the fallback if exact alarms aren't allowed.
        val alarms = context.getSystemService(AlarmManager::class.java)
        if (alarms != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms())) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmIntent(r.id, at, PendingIntent.FLAG_UPDATE_CURRENT)!!)
                wm.cancelUniqueWork(name)
                return@safely
            } catch (e: SecurityException) {
                android.util.Log.w("Onespace", "Exact alarm refused, using WorkManager", e)
            }
        }
        val req = OneTimeWorkRequestBuilder<ReminderAlertWorker>()
            .setInitialDelay(at - now, TimeUnit.MILLISECONDS)
            .setInputData(workDataOf("id" to r.id, "at" to at))
            .addTag("reminder")
            .build()
        wm.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, req)
    }

    fun cancelReminder(id: String) = safely { cancelAlarm(id); wm.cancelUniqueWork("reminder-$id") }

    private fun alarmIntent(id: String, at: Long, flags: Int): PendingIntent? = PendingIntent.getBroadcast(
        context, ("alarm-$id").hashCode(),
        Intent(context, ReminderAlarmReceiver::class.java).setAction(ReminderAlarmReceiver.ACTION_ALERT)
            .setData(android.net.Uri.parse("onespace://reminder/$id")).putExtra("id", id).putExtra("at", at),
        flags or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun cancelAlarm(id: String) {
        val pi = alarmIntent(id, 0, PendingIntent.FLAG_NO_CREATE) ?: return
        context.getSystemService(AlarmManager::class.java)?.cancel(pi)
        pi.cancel()
    }

    /** A daily morning check for maintenance that is due. */
    fun scheduleUpkeep() = safely { scheduleUpkeepInternal() }

    private fun scheduleUpkeepInternal() {
        val zone = ZoneId.systemDefault()
        val nowZ = java.time.ZonedDateTime.now(zone)
        var next = LocalDate.now(zone).atTime(LocalTime.of(9, 0)).atZone(zone)
        if (next.isBefore(nowZ)) next = next.plusDays(1)
        val delay = Duration.between(nowZ, next).toMillis()
        val req = PeriodicWorkRequestBuilder<UpkeepReminderWorker>(1, TimeUnit.DAYS)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .build()
        wm.enqueueUniquePeriodicWork("upkeep-daily", ExistingPeriodicWorkPolicy.KEEP, req)
    }
}

object Notifications {
    const val CHANNEL_COUNTDOWN = "countdowns"
    const val CHANNEL_UPKEEP = "upkeep"
    const val CHANNEL_REMINDERS = "reminders"

    fun createChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_COUNTDOWN, context.getString(R.string.channel_countdowns), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = context.getString(R.string.channel_countdowns_desc) }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_UPKEEP, context.getString(R.string.channel_upkeep), NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = context.getString(R.string.channel_upkeep_desc) }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_REMINDERS, context.getString(R.string.channel_reminders), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = context.getString(R.string.channel_reminders_desc) }
        )
    }

    fun canPost(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun post(
        context: Context, channel: String, id: Int, title: String, text: String, deepLink: String,
        action: NotificationCompat.Action? = null,
    ) {
        if (!canPost(context)) return
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_DESTINATION, deepLink)
        }
        val pi = PendingIntent.getActivity(
            context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val n = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF5B4BDB.toInt())
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .apply { if (action != null) addAction(action) }
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, n)
        } catch (_: SecurityException) {
        }
    }
}

class CountdownReminderWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as OnespaceApp
        val id = inputData.getString("id") ?: return Result.success()
        val c = app.container.countdowns.get(id) ?: return Result.success()
        val target = inputData.getLong("target", c.nextOccurrence())
        val minutes = c.remindMinutesBefore ?: 0
        val lead = when {
            minutes == 0 -> "is happening now"
            minutes < 60 -> "starts in $minutes minutes"
            minutes < 24 * 60 -> "is in ${minutes / 60} hours"
            minutes == 24 * 60 -> "is tomorrow"
            else -> "is in ${minutes / (24 * 60)} days"
        }
        Notifications.post(
            applicationContext, Notifications.CHANNEL_COUNTDOWN, id.hashCode(),
            "${c.emoji} ${c.title}", "${c.title} $lead · ${formatDateTime(target)}", "countdowns",
        )
        if (c.repeat != Repeat.NONE) {
            app.container.reminderScheduler.scheduleCountdown(c)
        }
        return Result.success()
    }
}

class UpkeepReminderWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as OnespaceApp
        val endOfToday = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val due = app.container.upkeep.allTasks().filter { it.remind && it.nextDue() < endOfToday }
        if (due.isEmpty()) return Result.success()
        val title = if (due.size == 1) "Upkeep due: ${due.first().title}" else "${due.size} upkeep tasks are due"
        val text = due.take(5).joinToString(" · ") { it.title }
        Notifications.post(applicationContext, Notifications.CHANNEL_UPKEEP, 4242, title, text, "upkeep")
        return Result.success()
    }
}

class ReminderAlertWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val id = inputData.getString("id") ?: return Result.success()
        postReminderAlert(applicationContext, id, inputData.getLong("at", -1))
        return Result.success()
    }
}

/** Shows a reminder's notification, unless it was completed or moved since the alert was set. */
suspend fun postReminderAlert(context: Context, id: String, at: Long) {
    val app = context.applicationContext as OnespaceApp
    val r = app.container.reminders.get(id) ?: return
    if (r.completedAt != null || r.alertAt() != at) return
    val done = Intent(context, ReminderActionReceiver::class.java)
        .setAction(ReminderActionReceiver.ACTION_DONE).putExtra("id", id)
    val pi = PendingIntent.getBroadcast(
        context, id.hashCode(), done, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val text = listOfNotNull(
        r.dueTime()?.let { formatTime(r.dueAt!!) } ?: "Today",
        r.notes.lineSequence().firstOrNull()?.takeIf { it.isNotBlank() },
    ).joinToString(" · ")
    Notifications.post(
        context, Notifications.CHANNEL_REMINDERS, id.hashCode(),
        (if (r.flagged) "🚩 " else "") + r.title, text, "plan",
        action = NotificationCompat.Action(0, "Mark done", pi),
    )
}

/** Fired by the exact alarm set for a reminder. */
class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_ALERT) return
        val id = intent.getStringExtra("id") ?: return
        val at = intent.getLongExtra("at", -1)
        val app = context.applicationContext as OnespaceApp
        val pending = goAsync()
        app.container.scope.launch {
            try { postReminderAlert(context, id, at) } finally { pending.finish() }
        }
    }

    companion object { const val ACTION_ALERT = "app.onespace.REMINDER_ALERT" }
}

/** Alarms don't survive a reboot or a time zone change, so set them again. */
class ReminderRescheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as OnespaceApp
        val pending = goAsync()
        app.container.scope.launch {
            try { app.container.reminders.rescheduleAll() } finally { pending.finish() }
        }
    }
}

/** Handles "Mark done" on a reminder notification without opening the app. */
class ReminderActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_DONE) return
        val id = intent.getStringExtra("id") ?: return
        val app = context.applicationContext as OnespaceApp
        val pending = goAsync()
        app.container.scope.launch {
            try {
                app.container.reminders.get(id)?.let { app.container.reminders.complete(it) }
                NotificationManagerCompat.from(context).cancel(id.hashCode())
            } finally {
                pending.finish()
            }
        }
    }

    companion object { const val ACTION_DONE = "app.onespace.REMINDER_DONE" }
}
