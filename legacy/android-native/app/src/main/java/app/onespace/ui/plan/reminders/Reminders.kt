package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.label
import app.onespace.ui.plan.projects.label

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import app.onespace.data.db.Priority
import app.onespace.data.db.ReminderRepeat
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

// ---------------------------------------------------------------- Labels

internal val timeFmt = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)

fun dueLabel(date: LocalDate?, time: LocalTime?, today: LocalDate = LocalDate.now()): String? {
    date ?: return null
    val day = when {
        date == today -> "Today"
        date == today.plusDays(1) -> "Tomorrow"
        date == today.minusDays(1) -> "Yesterday"
        date.isAfter(today) && date.isBefore(today.plusDays(7)) -> date.format(DateTimeFormatter.ofPattern("EEEE"))
        date.year == today.year -> date.format(DateTimeFormatter.ofPattern("MMM d"))
        else -> date.format(DateTimeFormatter.ofPattern("MMM d, yyyy"))
    }
    return if (time != null) "$day, ${time.format(timeFmt)}" else day
}

fun ReminderRepeat.label() = when (this) {
    ReminderRepeat.NONE -> "Never"
    ReminderRepeat.DAILY -> "Every day"
    ReminderRepeat.WEEKDAYS -> "Weekdays"
    ReminderRepeat.WEEKLY -> "Every week"
    ReminderRepeat.MONTHLY -> "Every month"
    ReminderRepeat.YEARLY -> "Every year"
}

internal fun Priority.marks() = when (this) {
    Priority.NONE -> ""
    Priority.LOW -> "!"
    Priority.MEDIUM -> "!!"
    Priority.HIGH -> "!!!"
}
