package app.onespace.data.prefs

/** The parts of the Today screen a person can show, hide and reorder. The greeting always stays on top. */
enum class TodaySection(val label: String, val description: String) {
    WEATHER("Weather", "Conditions and the next few days"),
    QUICK_ACTIONS("Quick actions", "New note, handwriting, reminder and more"),
    PINNED_NOTES("Pinned notes", "Notes you pinned, one tap away"),
    SCHEDULE("Today's schedule", "What's left on your calendar today"),
    REMINDERS("Reminders", "Due today or overdue"),
    COUNTDOWNS("Coming up", "Your next countdowns"),
    UPKEEP("Upkeep", "Home and car chores due this week"),
    RECENT_NOTES("Recent notes", "Pages you edited lately"),
}

/** One row of the Today layout. */
data class TodaySlot(val section: TodaySection, val visible: Boolean)

val DefaultTodayLayout: List<TodaySlot> = TodaySection.entries.map { TodaySlot(it, true) }

/** Stored as "WEATHER,!QUICK_ACTIONS,…" where "!" marks a hidden section. */
fun encodeTodayLayout(slots: List<TodaySlot>): String =
    slots.joinToString(",") { (if (it.visible) "" else "!") + it.section.name }

/**
 * Reads a saved layout. Unknown names are skipped, duplicates keep their first place, and sections
 * added in a later version appear (shown) at their default spot.
 */
fun decodeTodayLayout(raw: String?): List<TodaySlot> {
    if (raw.isNullOrBlank()) return DefaultTodayLayout
    val saved = mutableListOf<TodaySlot>()
    raw.split(',').forEach { token ->
        val t = token.trim()
        val hidden = t.startsWith("!")
        val s = TodaySection.entries.firstOrNull { it.name == t.removePrefix("!") } ?: return@forEach
        if (saved.none { it.section == s }) saved += TodaySlot(s, !hidden)
    }
    TodaySection.entries.forEach { s ->
        if (saved.none { it.section == s }) {
            // Place it after the section that comes before it by default.
            val before = TodaySection.entries.getOrNull(s.ordinal - 1)
            val at = saved.indexOfFirst { it.section == before }.let { if (it < 0) 0 else it + 1 }
            saved.add(at.coerceAtMost(saved.size), TodaySlot(s, true))
        }
    }
    return saved
}
