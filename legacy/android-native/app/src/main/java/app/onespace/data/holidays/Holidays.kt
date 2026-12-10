package app.onespace.data.holidays

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.Month
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

/** Groups in the Suggestions sheet. */
enum class SuggestionCategory(val label: String) {
    HOLIDAYS("Holidays"),
    FAITH("Faith & culture"),
    SEASONS("Seasons"),
    SPORTS("Sports"),
    SHOPPING("Shopping"),
    FUN("Fun days"),
}

/**
 * A day to suggest as a countdown. [name] is what the countdown is called; [label] is how this
 * year's one is shown (e.g. "Super Bowl LXI"). Countdowns made from it keep [id] and work out each
 * year's date with [holidayDate], so days that move (Thanksgiving, Easter) still repeat correctly.
 */
data class Holiday(
    val id: String,
    val name: String,
    val emoji: String,
    val date: LocalDate,
    val fixedDate: Boolean,
    val color: Int,
    val category: SuggestionCategory = SuggestionCategory.HOLIDAYS,
    val label: String = name,
    /** Set when the date is an estimate (e.g. Ramadan depends on the moon being sighted). */
    val note: String? = null,
)

private class Rule(
    val id: String,
    val name: String,
    val emoji: String,
    val color: Int,
    val category: SuggestionCategory,
    val usOnly: Boolean,
    val fixed: Boolean,
    val note: String? = null,
    val label: (Int) -> String = { name },
    /** This day's date in a given year, or null if it doesn't happen that year. */
    val on: (Int) -> LocalDate?,
)

private fun nth(year: Int, month: Month, n: Int, day: DayOfWeek) = LocalDate.of(year, month, 1).with(TemporalAdjusters.dayOfWeekInMonth(n, day))
private fun last(year: Int, month: Month, day: DayOfWeek) = LocalDate.of(year, month, 1).with(TemporalAdjusters.lastInMonth(day))
private fun thanksgiving(year: Int) = nth(year, Month.NOVEMBER, 4, DayOfWeek.THURSDAY)

/** Western (Gregorian) Easter Sunday, by the anonymous Gregorian algorithm. */
fun easter(year: Int): LocalDate {
    val a = year % 19; val b = year / 100; val c = year % 100
    val d = b / 4; val e = b % 4; val f = (b + 8) / 25; val g = (b - f + 1) / 3
    val h = (19 * a + b - d - g + 15) % 30
    val i = c / 4; val k = c % 4
    val l = (32 + 2 * e + 2 * i - h - k) % 7
    val m = (a + 11 * h + 22 * l) / 451
    val month = (h + l - 7 * m + 114) / 31
    val day = (h + l - 7 * m + 114) % 31 + 1
    return LocalDate.of(year, month, day)
}

/** Which equinox or solstice: 0 March, 1 June, 2 September, 3 December. */
fun seasonStart(year: Int, which: Int, zone: ZoneId = ZoneId.systemDefault()): LocalDate {
    // Mean equinox/solstice (Meeus, Astronomical Algorithms, table 27.B, years 2000-3000); within
    // about an hour, which is plenty for a date.
    val y = (year - 2000) / 1000.0
    val jde = when (which) {
        0 -> 2451623.80984 + 365242.37404 * y + 0.05169 * y * y - 0.00411 * y * y * y - 0.00057 * y * y * y * y
        1 -> 2451716.56767 + 365241.62603 * y + 0.00325 * y * y + 0.00888 * y * y * y - 0.00030 * y * y * y * y
        2 -> 2451810.21715 + 365242.01767 * y - 0.11575 * y * y + 0.00337 * y * y * y + 0.00078 * y * y * y * y
        else -> 2451900.05952 + 365242.74049 * y - 0.06223 * y * y - 0.00823 * y * y * y + 0.00032 * y * y * y * y
    }
    val millis = ((jde - 2440587.5) * 86_400_000.0).toLong()
    return Instant.ofEpochMilli(millis).atZone(zone).toLocalDate()
}

/** "LXI" for 61. */
fun roman(n: Int): String {
    val parts = listOf(1000 to "M", 900 to "CM", 500 to "D", 400 to "CD", 100 to "C", 90 to "XC", 50 to "L", 40 to "XL", 10 to "X", 9 to "IX", 5 to "V", 4 to "IV", 1 to "I")
    var left = n
    return buildString { parts.forEach { (v, s) -> while (left >= v) { append(s); left -= v } } }
}

private fun weekdayOnOrAfter(d: LocalDate): LocalDate = when (d.dayOfWeek) {
    DayOfWeek.SATURDAY -> d.plusDays(2)
    DayOfWeek.SUNDAY -> d.plusDays(1)
    else -> d
}

private const val MOON = "The exact day depends on the moon and can differ by a day where you are."

// Colors are indexes into the countdown accent palette: 0 Iris, 1 Rose, 2 Amber, 3 Fern, 4 Sky, 5 Teal, 6 Cocoa, 7 Slate.
private val Rules: List<Rule> = run {
    val H = SuggestionCategory.HOLIDAYS; val F = SuggestionCategory.FAITH; val S = SuggestionCategory.SEASONS
    val SP = SuggestionCategory.SPORTS; val SH = SuggestionCategory.SHOPPING; val FUN = SuggestionCategory.FUN
    listOf(
        // Holidays
        Rule("new-year-s-day", "New Year's Day", "🎆", 2, H, false, true) { LocalDate.of(it, 1, 1) },
        Rule("martin-luther-king-jr-day", "Martin Luther King Jr. Day", "🕊️", 4, H, true, false) { nth(it, Month.JANUARY, 3, DayOfWeek.MONDAY) },
        Rule("valentine-s-day", "Valentine's Day", "❤️", 1, H, false, true) { LocalDate.of(it, 2, 14) },
        Rule("presidents-day", "Presidents' Day", "🇺🇸", 4, H, true, false) { nth(it, Month.FEBRUARY, 3, DayOfWeek.MONDAY) },
        Rule("st-patrick-s-day", "St. Patrick's Day", "🍀", 3, H, false, true) { LocalDate.of(it, 3, 17) },
        Rule("easter", "Easter", "🐣", 5, H, false, false) { easter(it) },
        Rule("mother-s-day", "Mother's Day", "💐", 1, H, true, false) { nth(it, Month.MAY, 2, DayOfWeek.SUNDAY) },
        Rule("memorial-day", "Memorial Day", "🇺🇸", 4, H, true, false) { last(it, Month.MAY, DayOfWeek.MONDAY) },
        Rule("father-s-day", "Father's Day", "👔", 4, H, true, false) { nth(it, Month.JUNE, 3, DayOfWeek.SUNDAY) },
        Rule("juneteenth", "Juneteenth", "✊🏾", 2, H, true, true) { LocalDate.of(it, 6, 19) },
        Rule("independence-day", "Independence Day", "🎆", 4, H, true, true) { LocalDate.of(it, 7, 4) },
        Rule("labor-day", "Labor Day", "🛠️", 0, H, true, false) { nth(it, Month.SEPTEMBER, 1, DayOfWeek.MONDAY) },
        Rule("grandparents-day", "Grandparents Day", "👵", 1, H, true, false) { nth(it, Month.SEPTEMBER, 1, DayOfWeek.MONDAY).plusDays(6) },
        Rule("columbus-day", "Columbus Day / Indigenous Peoples' Day", "🧭", 6, H, true, false) { nth(it, Month.OCTOBER, 2, DayOfWeek.MONDAY) },
        Rule("halloween", "Halloween", "🎃", 2, H, false, true) { LocalDate.of(it, 10, 31) },
        Rule("election-day", "Election Day", "🗳️", 4, H, true, false) { y ->
            // Federal elections: the Tuesday after the first Monday in November, in even years.
            if (y % 2 == 0) nth(y, Month.NOVEMBER, 1, DayOfWeek.MONDAY).plusDays(1) else null
        },
        Rule("veterans-day", "Veterans Day", "🎖️", 4, H, true, true) { LocalDate.of(it, 11, 11) },
        Rule("thanksgiving", "Thanksgiving", "🦃", 2, H, true, false) { thanksgiving(it) },
        Rule("christmas-eve", "Christmas Eve", "🎄", 3, H, false, true) { LocalDate.of(it, 12, 24) },
        Rule("christmas", "Christmas", "🎄", 3, H, false, true) { LocalDate.of(it, 12, 25) },
        Rule("new-year-s-eve", "New Year's Eve", "🥂", 2, H, false, true) { LocalDate.of(it, 12, 31) },

        // Faith & culture
        Rule("lunar-new-year", "Lunar New Year", "🧧", 1, F, false, false) { LunarDates.lunarNewYear(it) },
        Rule("ash-wednesday", "Ash Wednesday", "✝️", 7, F, false, false) { easter(it).minusDays(46) },
        Rule("palm-sunday", "Palm Sunday", "🌿", 3, F, false, false) { easter(it).minusDays(7) },
        Rule("good-friday", "Good Friday", "✝️", 7, F, false, false) { easter(it).minusDays(2) },
        Rule("passover", "Passover", "🍷", 0, F, false, false, note = "Begins at sundown; this is the night of the first Seder.") { LunarDates.passoverEve(it) },
        Rule("ramadan", "Ramadan begins", "🌙", 5, F, false, false, note = MOON) { LunarDates.ramadan(it) },
        Rule("eid-al-fitr", "Eid al-Fitr", "🌙", 3, F, false, false, note = MOON) { LunarDates.eidAlFitr(it) },
        Rule("eid-al-adha", "Eid al-Adha", "🕋", 3, F, false, false, note = MOON) { LunarDates.eidAlAdha(it) },
        Rule("rosh-hashanah", "Rosh Hashanah", "🍎", 1, F, false, false, note = "Begins at sundown the evening before.") { LunarDates.roshHashanah(it) },
        Rule("yom-kippur", "Yom Kippur", "🕊️", 7, F, false, false, note = "Begins at sundown the evening before.") { LunarDates.yomKippur(it) },
        Rule("hanukkah", "Hanukkah", "🕎", 4, F, false, false, note = "The first candle is lit at sundown this day.") { LunarDates.hanukkahEve(it) },

        // Seasons
        Rule("spring", "First Day of Spring", "🌱", 3, S, false, false) { seasonStart(it, 0) },
        Rule("summer", "First Day of Summer", "☀️", 2, S, false, false) { seasonStart(it, 1) },
        Rule("fall", "First Day of Fall", "🍂", 6, S, false, false) { seasonStart(it, 2) },
        Rule("winter", "First Day of Winter", "❄️", 4, S, false, false) { seasonStart(it, 3) },
        Rule("dst-start", "Daylight Saving Time Starts", "⏰", 2, S, true, false) { nth(it, Month.MARCH, 2, DayOfWeek.SUNDAY) },
        Rule("dst-end", "Daylight Saving Time Ends", "🌙", 0, S, true, false) { nth(it, Month.NOVEMBER, 1, DayOfWeek.SUNDAY) },

        // Sports
        Rule("super-bowl", "Super Bowl", "🏈", 3, SP, true, false, label = { "Super Bowl ${roman(it - 1966)}" }) { nth(it, Month.FEBRUARY, 2, DayOfWeek.SUNDAY) },
        Rule("daytona-500", "Daytona 500", "🏁", 7, SP, true, false) { nth(it, Month.FEBRUARY, 3, DayOfWeek.SUNDAY) },
        Rule("masters", "The Masters final round", "⛳", 3, SP, true, false) { nth(it, Month.APRIL, 2, DayOfWeek.SUNDAY) },
        Rule("kentucky-derby", "Kentucky Derby", "🏇", 1, SP, true, false) { nth(it, Month.MAY, 1, DayOfWeek.SATURDAY) },
        Rule("indy-500", "Indianapolis 500", "🏎️", 4, SP, true, false) { last(it, Month.MAY, DayOfWeek.MONDAY).minusDays(1) },

        // Shopping
        Rule("tax-day", "Tax Day", "🧾", 7, SH, true, false) { weekdayOnOrAfter(LocalDate.of(it, 4, 15)) },
        Rule("black-friday", "Black Friday", "🛍️", 7, SH, true, false) { thanksgiving(it).plusDays(1) },
        Rule("small-business-saturday", "Small Business Saturday", "🏪", 3, SH, true, false) { thanksgiving(it).plusDays(2) },
        Rule("cyber-monday", "Cyber Monday", "💻", 4, SH, true, false) { thanksgiving(it).plusDays(4) },

        // Fun days
        Rule("groundhog-day", "Groundhog Day", "🦫", 6, FUN, true, true) { LocalDate.of(it, 2, 2) },
        Rule("mardi-gras", "Mardi Gras", "🎭", 0, FUN, false, false) { easter(it).minusDays(47) },
        Rule("pi-day", "Pi Day", "🥧", 2, FUN, false, true) { LocalDate.of(it, 3, 14) },
        Rule("april-fools", "April Fools' Day", "🤡", 2, FUN, false, true) { LocalDate.of(it, 4, 1) },
        Rule("earth-day", "Earth Day", "🌎", 3, FUN, false, true) { LocalDate.of(it, 4, 22) },
        Rule("star-wars-day", "Star Wars Day", "🌌", 7, FUN, false, true) { LocalDate.of(it, 5, 4) },
        Rule("cinco-de-mayo", "Cinco de Mayo", "🪅", 2, FUN, true, true) { LocalDate.of(it, 5, 5) },
        Rule("donut-day", "National Donut Day", "🍩", 1, FUN, true, false) { nth(it, Month.JUNE, 1, DayOfWeek.FRIDAY) },
    )
}

/** The next time [r] happens after [today], looking a few years ahead for ones that skip years. */
private fun next(r: Rule, today: LocalDate): Holiday? {
    for (year in today.year..today.year + 3) {
        val date = runCatching { r.on(year) }.getOrNull() ?: continue
        if (date.isAfter(today)) return Holiday(r.id, r.name, r.emoji, date, r.fixed, r.color, r.category, r.label(year), r.note)
    }
    return null
}

/**
 * Every suggestion's next date after [today] (not counting today), soonest first, from the given
 * [categories]. US-only days are included when [us] is true; elsewhere only widely shared ones.
 * Days whose name is in [skip] (already a countdown) are left out.
 */
fun upcomingHolidays(
    today: LocalDate,
    us: Boolean,
    count: Int = Int.MAX_VALUE,
    skip: Set<String> = emptySet(),
    categories: Set<SuggestionCategory> = setOf(SuggestionCategory.HOLIDAYS),
): List<Holiday> {
    val skipLower = skip.map { it.trim().lowercase() }.toSet()
    return Rules.filter { it.category in categories && (us || !it.usOnly) && it.name.lowercase() !in skipLower }
        .mapNotNull { next(it, today) }
        .sortedBy { it.date }
        .take(count)
}

/** The date of suggestion [id] in [year], or null if it doesn't happen that year (or isn't known). */
fun holidayDate(id: String, year: Int): LocalDate? = Rules.firstOrNull { it.id == id }?.let { r -> runCatching { r.on(year) }.getOrNull() }
