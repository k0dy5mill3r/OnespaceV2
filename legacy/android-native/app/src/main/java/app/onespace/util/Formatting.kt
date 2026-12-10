package app.onespace.util

import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

private val zone: ZoneId get() = ZoneId.systemDefault()

fun Long.toLocalDate(): LocalDate = Instant.ofEpochMilli(this).atZone(zone).toLocalDate()

fun LocalDate.toEpochMillis(): Long = atStartOfDay(zone).toInstant().toEpochMilli()

fun formatDate(millis: Long): String =
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withZone(zone).format(Instant.ofEpochMilli(millis))

fun formatDateLong(millis: Long): String =
    DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy").withZone(zone).format(Instant.ofEpochMilli(millis))

fun formatDateTime(millis: Long): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withZone(zone)
        .format(Instant.ofEpochMilli(millis))

fun formatTime(millis: Long): String =
    DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(zone).format(Instant.ofEpochMilli(millis))

fun formatMonthYear(millis: Long): String =
    DateTimeFormatter.ofPattern("MMMM yyyy").withZone(zone).format(Instant.ofEpochMilli(millis))

/** "Today", "Yesterday", "3 days ago", "in 2 weeks"… */
fun relativeDay(millis: Long, from: Long = System.currentTimeMillis()): String {
    val days = ChronoUnit.DAYS.between(from.toLocalDate(), millis.toLocalDate())
    return when {
        days == 0L -> "Today"
        days == 1L -> "Tomorrow"
        days == -1L -> "Yesterday"
        days in 2..13 -> "In $days days"
        days in -13..-2 -> "${abs(days)} days ago"
        days in 14..59 -> "In ${days / 7} weeks"
        days in -59..-14 -> "${abs(days) / 7} weeks ago"
        days > 0 -> "In ${days / 30} months"
        else -> "${abs(days) / 30} months ago"
    }
}

fun relativeTime(millis: Long, from: Long = System.currentTimeMillis()): String {
    val diff = from - millis
    val minutes = diff / 60_000
    return when {
        minutes < 1 -> "Just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 24 * 60 -> "${minutes / 60}h ago"
        minutes < 7 * 24 * 60 -> "${minutes / (24 * 60)}d ago"
        else -> formatDate(millis)
    }
}

fun formatMoney(cents: Long): String =
    NumberFormat.getCurrencyInstance(Locale.getDefault()).format(cents / 100.0)

fun parseMoneyToCents(input: String): Long? {
    var cleaned = input.filter { it.isDigit() || it == '.' || it == ',' }
    // "1,299.99" uses commas for thousands; "129,99" uses a decimal comma.
    cleaned = if (cleaned.contains('.') && cleaned.contains(',')) cleaned.replace(",", "") else cleaned.replace(',', '.')
    if (cleaned.isBlank()) return null
    val value = cleaned.toBigDecimalOrNull() ?: return null
    return value.movePointRight(2).toLong()
}
