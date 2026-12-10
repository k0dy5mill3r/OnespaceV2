package app.onespace.data.holidays

import android.icu.util.Calendar
import android.icu.util.ChineseCalendar
import android.icu.util.HebrewCalendar
import android.icu.util.IslamicCalendar
import android.icu.util.TimeZone
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Days set by the Hebrew, Chinese and Islamic calendars, worked out with the calendars built into
 * Android (ICU). Each takes a Gregorian year and returns that year's date, or null.
 */
internal object LunarDates {
    private fun date(c: Calendar): LocalDate = Instant.ofEpochMilli(c.timeInMillis).atZone(ZoneOffset.UTC).toLocalDate()

    private fun hebrew(hebrewYear: Int, month: Int, day: Int): LocalDate = HebrewCalendar(TimeZone.GMT_ZONE).run {
        clear()
        set(Calendar.EXTENDED_YEAR, hebrewYear); set(Calendar.MONTH, month); set(Calendar.DAY_OF_MONTH, day); set(Calendar.HOUR_OF_DAY, 12)
        date(this)
    }

    // The Hebrew year that starts in the autumn of Gregorian year Y is Y + 3761.
    fun roshHashanah(year: Int) = hebrew(year + 3761, HebrewCalendar.TISHRI, 1)
    fun yomKippur(year: Int) = hebrew(year + 3761, HebrewCalendar.TISHRI, 10)
    /** The evening the first candle is lit (Hanukkah starts at sundown before 25 Kislev). */
    fun hanukkahEve(year: Int) = hebrew(year + 3761, HebrewCalendar.KISLEV, 25).minusDays(1)
    /** The evening of the first Seder (Passover starts at sundown before 15 Nisan). */
    fun passoverEve(year: Int) = hebrew(year + 3760, HebrewCalendar.NISAN, 15).minusDays(1)

    /**
     * Published dates. ICU's own astronomy puts a new moon that falls just before midnight in
     * Beijing on the next day (it says Feb 7 for 2027, which is Feb 6), so it's only the fallback.
     */
    private val LunarNewYears = mapOf(
        2025 to "01-29", 2026 to "02-17", 2027 to "02-06", 2028 to "01-26", 2029 to "02-13", 2030 to "02-03",
        2031 to "01-23", 2032 to "02-11", 2033 to "01-31", 2034 to "02-19", 2035 to "02-08", 2036 to "01-28",
        2037 to "02-15", 2038 to "02-04", 2039 to "01-24", 2040 to "02-12",
    )

    fun lunarNewYear(year: Int): LocalDate =
        LunarNewYears[year]?.let { LocalDate.parse("$year-$it") } ?: lunarNewYearIcu(year)

    private fun lunarNewYearIcu(year: Int): LocalDate = ChineseCalendar(TimeZone.GMT_ZONE).run {
        // March 1 is always after the new year, so it gives this Gregorian year's Chinese year.
        timeInMillis = LocalDate.of(year, 3, 1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        val ext = get(Calendar.EXTENDED_YEAR)
        clear()
        set(Calendar.EXTENDED_YEAR, ext); set(Calendar.MONTH, 0); set(ChineseCalendar.IS_LEAP_MONTH, 0); set(Calendar.DAY_OF_MONTH, 1); set(Calendar.HOUR_OF_DAY, 12)
        date(this)
    }

    private fun islamic(year: Int, month: Int, day: Int): LocalDate? {
        // Islamic years are about 11 days shorter, so try the few that overlap this Gregorian year.
        val guess = (year - 622) * 33 / 32
        return (guess - 1..guess + 2).map { iy ->
            IslamicCalendar(TimeZone.GMT_ZONE).run {
                calculationType = IslamicCalendar.CalculationType.ISLAMIC_UMALQURA
                clear()
                set(Calendar.EXTENDED_YEAR, iy); set(Calendar.MONTH, month); set(Calendar.DAY_OF_MONTH, day); set(Calendar.HOUR_OF_DAY, 12)
                date(this)
            }
        }.filter { it.year == year }.minOrNull()
    }

    fun ramadan(year: Int) = islamic(year, IslamicCalendar.RAMADAN, 1)
    fun eidAlFitr(year: Int) = islamic(year, IslamicCalendar.SHAWWAL, 1)
    fun eidAlAdha(year: Int) = islamic(year, IslamicCalendar.DHU_AL_HIJJAH, 10)
}
