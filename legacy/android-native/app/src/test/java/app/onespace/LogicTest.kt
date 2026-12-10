package app.onespace

import app.onespace.data.transfer.onenote.compacted
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.isContainer
import app.onespace.data.db.IntervalUnit
import app.onespace.data.db.Repeat
import app.onespace.data.db.UpkeepTaskEntity
import app.onespace.data.calendar.CalendarEvent
import app.onespace.data.calendar.DeviceCalendar
import app.onespace.data.calendar.visibleCalendarIds
import app.onespace.data.repo.intervalLabel
import app.onespace.data.repo.nextDue
import app.onespace.data.repo.nextDueDistance
import app.onespace.data.repo.distanceLeft
import app.onespace.ui.upkeep.includes
import app.onespace.ui.upkeep.items
import app.onespace.ui.upkeep.elapsed
import app.onespace.data.repo.nextOccurrence
import app.onespace.ui.calendar.gridStart
import app.onespace.ui.calendar.occursOn
import app.onespace.ui.countdown.remaining
import app.onespace.ui.ink.InkStroke
import app.onespace.ui.ink.InkTool
import app.onespace.ui.ink.decodeInk
import app.onespace.ui.ink.encodeInk
import app.onespace.util.parseMoneyToCents
import app.onespace.ui.plan.isLate
import app.onespace.ui.home.moved
import app.onespace.data.prefs.TodaySection
import app.onespace.ui.plan.timelineLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

class LogicTest {
    private val zone = ZoneId.systemDefault()
    private fun millis(y: Int, m: Int, d: Int) = LocalDate.of(y, m, d).atStartOfDay(zone).toInstant().toEpochMilli()

    private fun countdown(target: Long, repeat: Repeat) = CountdownEntity(
        "c", "Birthday", "🎂", 0, target, true, repeat, "", null, false, 0,
    )

    @Test fun yearlyCountdownRollsToNextYear() {
        val c = countdown(millis(1990, 3, 14), Repeat.YEARLY)
        assertEquals(millis(2027, 3, 14), c.nextOccurrence(millis(2026, 12, 1)))
    }

    @Test fun yearlyCountdownSameYearWhenStillAhead() {
        val c = countdown(millis(1990, 12, 25), Repeat.YEARLY)
        assertEquals(millis(2026, 12, 25), c.nextOccurrence(millis(2026, 12, 1)))
    }

    @Test fun oneOffCountdownStaysInPast() {
        val t = millis(2020, 1, 1)
        assertEquals(t, countdown(t, Repeat.NONE).nextOccurrence(millis(2026, 1, 1)))
    }

    @Test fun weeklyCountdownLandsOnSameWeekday() {
        val start = millis(2026, 11, 2) // a Monday
        val next = countdown(start, Repeat.WEEKLY).nextOccurrence(millis(2026, 12, 1))
        assertEquals(millis(2026, 12, 7), next)
    }

    @Test fun monthlyCountdownRollsForward() {
        val c = countdown(millis(2025, 1, 15), Repeat.MONTHLY)
        assertEquals(millis(2026, 12, 15), c.nextOccurrence(millis(2026, 12, 1)))
    }

    @Test fun remainingSplitsUnits() {
        val r = remaining(1_000L * (2 * 86_400 + 3 * 3_600 + 4 * 60 + 5), 0)
        assertEquals(2, r.days); assertEquals(3, r.hours); assertEquals(4, r.minutes); assertEquals(5, r.seconds)
    }

    private fun task(last: Long?, start: Long, v: Int, u: IntervalUnit) =
        UpkeepTaskEntity("t", null, "Filter", v, u, start, last, "", true, 0)

    @Test fun upkeepDueUsesStartWhenNeverDone() {
        val start = millis(2026, 12, 10)
        assertEquals(start, task(null, start, 3, IntervalUnit.MONTHS).nextDue())
    }

    @Test fun upkeepDueAddsInterval() {
        assertEquals(millis(2027, 3, 1), task(millis(2026, 12, 1), 0, 3, IntervalUnit.MONTHS).nextDue())
        assertEquals(millis(2026, 12, 15), task(millis(2026, 12, 1), 0, 2, IntervalUnit.WEEKS).nextDue())
    }

    @Test fun intervalLabels() {
        assertEquals("Every month", task(null, 0, 1, IntervalUnit.MONTHS).intervalLabel())
        assertEquals("Every 6 months", task(null, 0, 6, IntervalUnit.MONTHS).intervalLabel())
    }

    @Test fun inkRoundTrips() {
        val s = InkStroke(7, InkTool.PEN, 0xFF112233, 5f, floatArrayOf(1f, 2f, 0.5f, 3f, 4f, 0.9f))
        val back = decodeInk(encodeInk(listOf(s)))
        assertEquals(1, back.size)
        assertEquals(InkTool.PEN, back[0].tool)
        assertEquals(0xFF112233, back[0].color)
        assertTrue(back[0].points.contentEquals(s.points))
        assertTrue(decodeInk("not json").isEmpty())
        assertTrue(decodeInk("").isEmpty())
    }

    private fun cal(id: Long, type: String) = DeviceCalendar(id, "c$id", "me", type, 0, true, false)

    @Test fun calendarVisibilityDefaultsToGoogle() {
        val all = listOf(cal(1, "com.google"), cal(2, "LOCAL"), cal(3, "com.google"))
        assertEquals(setOf(1L, 3L), visibleCalendarIds(all, null))
        assertEquals(setOf(2L), visibleCalendarIds(listOf(cal(2, "LOCAL")), null))
        assertEquals(setOf(1L, 2L), visibleCalendarIds(all, setOf(3L)))
        assertEquals(setOf(1L, 2L, 3L), visibleCalendarIds(all, emptySet()))
    }

    @Test fun eventsLandOnTheRightDays() {
        val day = LocalDate.of(2026, 12, 1)
        fun at(d: LocalDate, h: Int) = d.atTime(h, 0).atZone(zone).toInstant().toEpochMilli()
        fun ev(b: Long, e: Long) = CalendarEvent(1, 1, "x", b, e, false, "", "", 0, "c")
        val meeting = ev(at(day, 9), at(day, 10))
        assertTrue(meeting.occursOn(day, zone))
        assertTrue(!meeting.occursOn(day.plusDays(1), zone))
        // Ending exactly at midnight doesn't spill into the next day.
        val evening = ev(at(day, 22), at(day.plusDays(1), 0))
        assertTrue(!evening.occursOn(day.plusDays(1), zone))
        // Multi-day events show on every day they cover.
        val trip = ev(at(day, 12), at(day.plusDays(2), 12))
        assertTrue(trip.occursOn(day.plusDays(1), zone) && trip.occursOn(day.plusDays(2), zone))
    }

    @Test fun monthGridStartsOnSunday() {
        val start = gridStart(YearMonth.of(2026, 12))
        assertEquals(DayOfWeek.SUNDAY, start.dayOfWeek)
        assertEquals(LocalDate.of(2026, 11, 29), start)
    }

    @Test fun moneyParsing() {
        assertEquals(12999L, parseMoneyToCents("129.99"))
        assertEquals(12999L, parseMoneyToCents("$129,99"))
        assertEquals(129999L, parseMoneyToCents("1,299.99"))
        assertEquals(null, parseMoneyToCents(""))
    }

    private fun page(id: String, parent: String?, sort: Double = 1.0) =
        app.onespace.data.db.PageEntity(id = id, parentId = parent, title = id, icon = null, coverColor = null, sortOrder = sort, createdAt = 0, updatedAt = 0)

    @Test fun pageTreeFlattensOnlyOpenPages() {
        val data = app.onespace.ui.notes.browse.NotesData(
            listOf(page("a", null, 1.0), page("b", null, 2.0), page("a1", "a"), page("a1x", "a1"), page("lost", "gone", 3.0)), true,
        )
        // A page whose parent is gone shows at the top level.
        assertEquals(listOf("a", "b", "lost"), data.rows(data.children(null), emptySet(), "").map { it.page?.id })
        val open = data.rows(data.children(null), setOf("a", "b"), "")
        assertEquals(listOf("a", "a1", "b", null, "lost"), open.map { it.page?.id })
        assertEquals("b", open[3].emptyUnder)
        assertEquals(setOf("a", "a1", "a1x"), data.subtree("a"))
        assertEquals(listOf("a", "a1"), data.path("a1x").map { it.id })
    }

    @Test fun onlyNotebooksAndFoldersHoldPages() {
        val data = app.onespace.ui.notes.browse.NotesData(
            listOf(
                page("book", null), page("folder", "book").copy(isFolder = true), page("note", "book", 2.0),
                page("inner", "folder").copy(isFolder = true), page("deep", "inner"), page("lost", "gone", 3.0),
            ), true,
        )
        assertTrue(data.holds(data.byId["book"]!!))
        assertTrue(data.holds(data.byId["folder"]!!))
        assertFalse(data.holds(data.byId["note"]!!))
        assertFalse(data.holds(data.byId["deep"]!!))
        // A page whose notebook is gone shows (and holds) as a notebook.
        assertTrue(data.holds(data.byId["lost"]!!))
        assertTrue(data.byId["folder"]!!.isContainer)
        assertFalse(data.byId["note"]!!.isContainer)
        // Places to move to are notebooks and folders, never notes.
        val rows = app.onespace.ui.notes.browse.moveRows(data, emptySet(), setOf("book", "folder"))
        assertEquals(listOf("book", "folder", "inner", "lost"), rows.map { it.page.id })
        // A folder can't move into itself.
        assertEquals(listOf("book", "lost"), app.onespace.ui.notes.browse.moveRows(data, data.subtree("folder"), setOf("book")).map { it.page.id })
    }

    @Test fun noteItemsRoundTrip() {
        val items = listOf(
            app.onespace.ui.notes.canvas.NoteItem("t", app.onespace.ui.notes.canvas.ItemKind.TEXT, 10f, 20f, 200f, text = "hi"),
            app.onespace.ui.notes.canvas.NoteItem("i", app.onespace.ui.notes.canvas.ItemKind.IMAGE, 5f, 6f, 100f, 50f, file = "x.jpg"),
        )
        val encoded = app.onespace.ui.notes.canvas.encodeItems(items)
        assertEquals(items, app.onespace.ui.notes.canvas.decodeItems(encoded))
        assertEquals(listOf("x.jpg"), app.onespace.ui.notes.canvas.imageFilesIn(encoded))
        assertEquals("", app.onespace.ui.notes.canvas.encodeItems(emptyList()))
        assertTrue(app.onespace.ui.notes.canvas.decodeItems("garbage").isEmpty())
    }

    @Test fun lassoGeometry() {
        val square = listOf(
            androidx.compose.ui.geometry.Offset(0f, 0f), androidx.compose.ui.geometry.Offset(10f, 0f),
            androidx.compose.ui.geometry.Offset(10f, 10f), androidx.compose.ui.geometry.Offset(0f, 10f),
        )
        assertTrue(app.onespace.ui.ink.pointInPolygon(androidx.compose.ui.geometry.Offset(5f, 5f), square))
        assertTrue(!app.onespace.ui.ink.pointInPolygon(androidx.compose.ui.geometry.Offset(15f, 5f), square))
        val s = InkStroke(1, InkTool.PEN, 0, 2f, floatArrayOf(1f, 2f, 0.5f, 3f, 4f, 0.7f))
        val moved = app.onespace.ui.ink.translated(s, 10f, -1f)
        assertTrue(moved.points.contentEquals(floatArrayOf(11f, 1f, 0.5f, 13f, 3f, 0.7f)))
    }

    @Test fun monthLayout() {
        assertEquals(5, app.onespace.ui.calendar.weeksIn(YearMonth.of(2026, 12)))
        assertEquals(4, app.onespace.ui.calendar.weeksIn(YearMonth.of(2026, 2)))  // Feb 2026 starts on Sunday
        assertEquals(6, app.onespace.ui.calendar.weeksIn(YearMonth.of(2026, 8)))  // Aug 2026 starts on Saturday
        // 100dp cell: 26dp date + 4 lines of 17dp (+2dp gaps) fit.
        assertEquals(3 to 0, app.onespace.ui.calendar.visibleChips(androidx.compose.ui.unit.Dp(100f), 3))
        assertEquals(4 to 0, app.onespace.ui.calendar.visibleChips(androidx.compose.ui.unit.Dp(100f), 4))
        assertEquals(3 to 3, app.onespace.ui.calendar.visibleChips(androidx.compose.ui.unit.Dp(100f), 6))
    }

    @Test fun dayBucketsPutAllDayFirst() {
        val day = LocalDate.of(2026, 12, 1)
        fun at(h: Int) = day.atTime(h, 0).atZone(zone).toInstant().toEpochMilli()
        val lunch = CalendarEvent(1, 1, "Lunch", at(12), at(13), false, "", "", 0, "c")
        val holiday = CalendarEvent(2, 1, "Holiday", at(0), day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(), true, "", "", 0, "c")
        val map = app.onespace.ui.calendar.eventsByDay(listOf(lunch, holiday), day, 2, zone)
        assertEquals(listOf("Holiday", "Lunch"), map[day]!!.map { it.title })
        assertTrue(map[day.plusDays(1)]!!.isEmpty())
    }

    @Test fun forecastParsing() {
        val body = """{"latitude":30.27,"longitude":-97.74,"current_units":{"temperature_2m":"°F"},
            "current":{"time":"2026-12-01T21:45","interval":900,"temperature_2m":61.3,"apparent_temperature":58.9,
            "weather_code":2,"is_day":0,"relative_humidity_2m":71,"wind_speed_10m":6.4},
            "daily":{"time":["2026-12-01","2026-12-02"],"weather_code":[2,61],"temperature_2m_max":[70.2,64.0],
            "temperature_2m_min":[50.1,null],"precipitation_probability_max":[5,null]}}"""
        val w = app.onespace.data.weather.parseForecast(body, true, "Austin, Texas", 42L)!!
        assertEquals(61.3, w.temperature, 0.0)
        assertEquals(2, w.code)
        assertTrue(!w.isDay)
        assertEquals(71, w.humidity)
        // A day with a missing low is dropped rather than shown wrong.
        assertEquals(1, w.days.size)
        assertEquals(70.2, w.days[0].high, 0.0)
        assertEquals("Partly cloudy", app.onespace.data.weather.describeWeather(2).first)
        assertEquals(null, app.onespace.data.weather.parseForecast("""{"error":true,"reason":"bad"}""", true, "x", 0))
    }

    @Test fun placeSearchParsing() {
        val body = """{"results":[
            {"id":1,"name":"Austin","latitude":30.26715,"longitude":-97.74306,"country_code":"US","admin1":"Texas","country":"United States"},
            {"id":2,"name":"Austin","latitude":43.66,"longitude":-92.97,"country_code":"US","admin1":"Minnesota","country":"United States"},
            {"id":3,"name":"Paris","latitude":48.85,"longitude":2.35,"country_code":"FR","admin1":"Île-de-France","country":"France"}],
            "generationtime_ms":0.5}"""
        val places = app.onespace.data.weather.parsePlaces(body)
        assertEquals(listOf("Austin, Texas", "Austin, Minnesota", "Paris, Île-de-France, France"), places.map { it.label })
        assertTrue(app.onespace.data.weather.parsePlaces("""{"generationtime_ms":0.2}""").isEmpty())
        assertTrue(app.onespace.data.weather.defaultFahrenheit(java.util.Locale.US))
        assertTrue(!app.onespace.data.weather.defaultFahrenheit(java.util.Locale.UK))
    }

    // ------------------------------------------------------------ Plan tab

    private val tue = LocalDate.of(2026, 12, 1) // a Tuesday

    @Test fun quickAddReadsDatesTimesAndMarks() {
        val q = app.onespace.data.repo.parseQuickAdd("Call the plumber friday at 3pm !!", tue)
        assertEquals("Call the plumber", q.title)
        assertEquals(LocalDate.of(2026, 12, 4), q.date)
        assertEquals(java.time.LocalTime.of(15, 0), q.time)
        assertEquals(app.onespace.data.db.Priority.MEDIUM, q.priority)

        val t = app.onespace.data.repo.parseQuickAdd("Take out trash tomorrow 7:30am #flag", tue)
        assertEquals("Take out trash", t.title)
        assertEquals(tue.plusDays(1), t.date)
        assertEquals(java.time.LocalTime.of(7, 30), t.time)
        assertTrue(t.flagged)

        // "Tuesday" on a Tuesday means next week, and plain words stay in the title.
        val n = app.onespace.data.repo.parseQuickAdd("Water plants tuesday", tue)
        assertEquals("Water plants", n.title)
        assertEquals(tue.plusWeeks(1), n.date)
        val plain = app.onespace.data.repo.parseQuickAdd("Buy milk", tue)
        assertEquals("Buy milk", plain.title)
        assertEquals(null, plain.date)
        assertEquals(null, plain.time)
    }

    @Test fun repeatingRemindersMoveToTheNextDate() {
        val fri = LocalDate.of(2026, 12, 4)
        assertEquals(LocalDate.of(2026, 12, 7), app.onespace.data.repo.nextRepeat(fri, app.onespace.data.db.ReminderRepeat.WEEKDAYS))
        assertEquals(LocalDate.of(2026, 12, 11), app.onespace.data.repo.nextRepeat(fri, app.onespace.data.db.ReminderRepeat.WEEKLY))
        assertEquals(LocalDate.of(2027, 2, 28), app.onespace.data.repo.nextRepeat(LocalDate.of(2027, 1, 31), app.onespace.data.db.ReminderRepeat.MONTHLY))
    }

    private fun reminder(id: String, due: LocalDate?, done: Boolean = false, flagged: Boolean = false, list: String? = "l") =
        app.onespace.data.db.ReminderEntity(
            id = id, title = id, listId = list, dueAt = due?.atStartOfDay(zone)?.toInstant()?.toEpochMilli(),
            flagged = flagged, completedAt = if (done) 1L else null, sortOrder = 1.0, createdAt = 0, updatedAt = 0,
        )

    @Test fun smartListsGroupReminders() {
        val data = app.onespace.ui.plan.RemindersData(
            lists = listOf(app.onespace.data.db.ReminderListEntity("l", "Home", null, 0, 1.0, 0)),
            reminders = listOf(
                reminder("late", tue.minusDays(2)), reminder("today", tue), reminder("later", tue.plusDays(3), flagged = true),
                reminder("someday", null), reminder("done", tue, done = true), reminder("task", null, list = null),
            ),
            loaded = true,
        )
        val today = app.onespace.ui.plan.sectionsFor(data, app.onespace.ui.plan.SmartList.TODAY, null, false, tue)
        assertEquals(listOf("Overdue", "Today"), today.map { it.title })
        assertEquals(listOf("late"), today[0].items.map { it.id })
        assertTrue(today[0].danger)
        assertEquals(3, data.count(app.onespace.ui.plan.SmartList.SCHEDULED, tue))
        assertEquals(1, data.count(app.onespace.ui.plan.SmartList.FLAGGED, tue))
        val all = app.onespace.ui.plan.sectionsFor(data, app.onespace.ui.plan.SmartList.ALL, null, false, tue)
        assertEquals(listOf("Home", "Project tasks"), all.map { it.title })
        val list = app.onespace.ui.plan.sectionsFor(data, null, "l", true, tue)
        assertEquals(listOf(null, "Completed"), list.map { it.title })
        assertEquals(listOf("done"), list[1].items.map { it.id })
    }

    @Test fun projectTimelineLabels() {
        val p = app.onespace.data.db.ProjectEntity("p", "Deck", sortOrder = 1.0, createdAt = 0, updatedAt = 0)
        assertEquals(null, p.timelineLabel(tue))
        assertEquals("Due in 5 days", p.copy(targetDate = millis(2026, 12, 6)).timelineLabel(tue))
        assertEquals("2 days past target", p.copy(targetDate = millis(2026, 11, 29)).timelineLabel(tue))
        assertTrue(p.copy(targetDate = millis(2026, 11, 29)).isLate(tue))
        assertEquals("Started Nov 20", p.copy(startDate = millis(2026, 11, 20)).timelineLabel(tue))
    }

    // ------------------------------------------------------------ Today layout

    @Test fun todayLayoutRoundTripsAndHealsOldSaves() {
        val custom = app.onespace.data.prefs.DefaultTodayLayout.reversed().map { if (it.section == TodaySection.UPKEEP) it.copy(visible = false) else it }
        assertEquals(custom, app.onespace.data.prefs.decodeTodayLayout(app.onespace.data.prefs.encodeTodayLayout(custom)))
        assertEquals(app.onespace.data.prefs.DefaultTodayLayout, app.onespace.data.prefs.decodeTodayLayout(null))

        // A save from before Pinned notes existed: unknown names dropped, the new section slots in after Quick actions.
        val old = app.onespace.data.prefs.decodeTodayLayout("SCHEDULE,WEATHER,QUICK_ACTIONS,REMINDERS,COUNTDOWNS,!UPKEEP,BOGUS,RECENT_NOTES,SCHEDULE")
        assertEquals(TodaySection.entries.size, old.size)
        assertEquals(listOf(TodaySection.SCHEDULE, TodaySection.WEATHER, TodaySection.QUICK_ACTIONS, TodaySection.PINNED_NOTES), old.take(4).map { it.section })
        assertTrue(old.first { it.section == TodaySection.PINNED_NOTES }.visible)
        assertTrue(!old.first { it.section == TodaySection.UPKEEP }.visible)
    }

    @Test fun movingTodaySections() {
        val l = app.onespace.data.prefs.DefaultTodayLayout
        val moved = l.moved(0, 2)
        assertEquals(l[1].section, moved[0].section)
        assertEquals(l[0].section, moved[2].section)
        assertEquals(l, l.moved(0, 99))
    }

    @Test fun countdownsLandOnTheCalendar() {
        val weekly = countdown(millis(2026, 11, 2), Repeat.WEEKLY).copy(id = "w", emoji = "🗑️", title = "Trash day")
        val once = countdown(millis(2026, 12, 25), Repeat.NONE).copy(id = "x", title = "Christmas")
        val gone = countdown(millis(2026, 10, 1), Repeat.NONE).copy(id = "g")
        val from = millis(2026, 11, 29)
        val to = millis(2027, 1, 10)
        val evs = app.onespace.ui.calendar.countdownOccurrences(listOf(weekly, once, gone), from, to)
        // Mondays from Nov 30 to Jan 4, plus Christmas; the past one-off is left out.
        assertEquals(6, evs.count { it.title == "🗑️ Trash day" })
        assertEquals(listOf(millis(2026, 12, 25)), evs.filter { it.title.endsWith("Christmas") }.map { it.begin })
        assertTrue(evs.all { it.calendarId == app.onespace.ui.calendar.COUNTDOWN_CALENDAR_ID })
        assertEquals(app.onespace.ui.calendar.countdownEventId("w"), evs.first().eventId)
    }

    // ------------------------------------------------------------ 1.7: Markdown interchange

    @Test fun markdownRoundTrip() {
        val blocks = listOf(
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.H1, "Kitchen remodel"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.PARAGRAPH, "Some **bold** text"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.TODO, "Pick tile", checked = true),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.TODO, "Order sink"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.BULLET, "Nested", indent = 1),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.QUOTE, "Measure twice"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.CALLOUT, "Budget is tight"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.CODE, "val x = 1"),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.DIVIDER, ""),
            app.onespace.data.transfer.markdown.MdBlock(app.onespace.data.db.BlockType.PAGE, "Sub page", childRef = "Kitchen remodel/Sub page.md"),
        )
        val md = app.onespace.data.transfer.markdown.toMarkdown(blocks, mapOf("title" to "Kitchen: phase 1", "pinned" to "true"))
        assertTrue(md.contains("[Sub page](Kitchen%20remodel/Sub%20page.md)"))
        val back = app.onespace.data.transfer.markdown.parseMarkdown(md)
        assertEquals("Kitchen: phase 1", back.frontMatter["title"])
        assertEquals(blocks.map { it.type }, back.blocks.map { it.type })
        assertEquals(blocks.map { it.text }, back.blocks.map { it.text })
        assertEquals(blocks.map { it.checked }, back.blocks.map { it.checked })
        assertEquals(1, back.blocks[4].indent)
        assertEquals("Kitchen remodel/Sub page.md", back.blocks.last().childRef)
    }

    @Test fun markdownFromOtherApps() {
        val obsidian = "Intro\n\n![[photo one.png]]\n\n> [!tip] Remember\n> the filter size\n\n* [ ] Task\n1) First"
        val note = app.onespace.data.transfer.markdown.parseMarkdown(obsidian)
        assertEquals(listOf("photo one.png"), note.images.map { it.path })
        assertTrue(note.blocks.any { it.type == app.onespace.data.db.BlockType.CALLOUT })
        assertTrue(note.blocks.any { it.type == app.onespace.data.db.BlockType.TODO && it.text == "Task" })
        assertTrue(note.blocks.any { it.type == app.onespace.data.db.BlockType.NUMBERED && it.text == "First" })
        assertEquals("Trip plan", app.onespace.data.transfer.markdown.cleanImportedTitle("Export/Trip plan 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md"))
        assertEquals("Notes", app.onespace.data.transfer.markdown.cleanImportedTitle("Notes"))
        assertEquals("a-b", app.onespace.data.transfer.markdown.safeFileName("a/b"))
    }

    @Test fun evernoteAndHtml() {
        val html = "<div><h1>Title</h1><ul><li>One</li><li>Two</li></ul><en-todo checked=\"true\"/>Done thing<br/><blockquote>Quote</blockquote></div>"
        val blocks = app.onespace.data.transfer.html.parseHtml(html)
        assertTrue(blocks.any { it.type == app.onespace.data.db.BlockType.H1 && it.text == "Title" })
        assertEquals(2, blocks.count { it.type == app.onespace.data.db.BlockType.BULLET })
        assertTrue(blocks.any { it.type == app.onespace.data.db.BlockType.TODO && it.checked && it.text.contains("Done thing") })
        val enex = """<?xml version="1.0"?><en-export><note><title>Groceries</title><content><![CDATA[<en-note><div>Milk</div></en-note>]]></content><created>20240101T000000Z</created><tag>home</tag></note><note><title>Second</title><content><![CDATA[<en-note>Hi</en-note>]]></content></note></en-export>"""
        val notes = app.onespace.data.transfer.evernote.parseEnex(enex)
        assertEquals(listOf("Groceries", "Second"), notes.map { it.title })
        assertEquals(listOf("home"), notes[0].tags)
        assertTrue(notes[0].blocks.any { it.text == "Milk" })
    }

    @Test fun importPathsResolve() {
        assertEquals("Home/Kitchen/Sink.md", app.onespace.data.transfer.resolvePath("Home/Kitchen", "Sink.md"))
        assertEquals("Home/Sink.md", app.onespace.data.transfer.resolvePath("Home/Kitchen", "../Sink.md"))
        assertEquals("Home/My note.md", app.onespace.data.transfer.resolvePath("Home", "My%20note.md"))
        assertEquals("Notion import", app.onespace.ui.transfer.importLabel(listOf("Export-1a2b3c4d-1111-2222-3333-444455556666.zip")))
        assertEquals("Evernote import", app.onespace.ui.transfer.importLabel(listOf("My notebook.enex")))
        assertEquals("Google Keep import", app.onespace.ui.transfer.importLabel(listOf("takeout-20240101.zip")))
    }

    // ------------------------------------------------------------ 1.7: search, projects, vehicles

    @Test fun searchMatchesEveryWord() {
        assertTrue(app.onespace.ui.search.matchesAll("oil honda", "Oil change", "Honda CR-V"))
        assertTrue(!app.onespace.ui.search.matchesAll("oil toyota", "Oil change", "Honda CR-V"))
        assertTrue(app.onespace.ui.search.matchesAll("  ", "anything"))
    }

    @Test fun vehicleChoresAreDueByMileageOrDate() {
        val now = System.currentTimeMillis()
        val car = app.onespace.data.db.AssetEntity(
            "car", "CR-V", app.onespace.data.db.AssetCategory.VEHICLE, "", "Honda", "CR-V", "", null, null, "", now, odometer = 44_800,
        )
        val oil = UpkeepTaskEntity(
            "o", "car", "Oil change", 6, IntervalUnit.MONTHS, startAt = now, lastDoneAt = now, notes = "", createdAt = now,
            intervalDistance = 5_000, lastDoneDistance = 40_000,
        )
        assertEquals(45_000, oil.nextDueDistance())
        assertEquals(200, oil.distanceLeft(car.odometer))
        // Done today by date, but 200 miles from due: the mileage makes it due soon.
        val ui = app.onespace.ui.upkeep.buildTaskUi(oil, car)
        assertEquals(app.onespace.ui.upkeep.DueStatus.SOON, ui.status)
        assertTrue(ui.dueByDistance)
        val past = app.onespace.ui.upkeep.buildTaskUi(oil, car.copy(odometer = 45_300))
        assertEquals(app.onespace.ui.upkeep.DueStatus.OVERDUE, past.status)
        assertEquals(-300, past.distanceLeft)
        // Plenty of miles left: the date decides.
        val far = app.onespace.ui.upkeep.buildTaskUi(oil.copy(lastDoneDistance = 44_000), car)
        assertTrue(!far.dueByDistance)
        // No readings, no distance tracking.
        assertEquals(null, oil.copy(lastDoneDistance = null).distanceLeft(car.odometer))
        assertEquals("Every 6 months or 5,000 mi", oil.intervalLabel().replace("km", "mi").replace("5.000", "5,000"))
        assertEquals("mi", app.onespace.data.repo.distanceUnit("US"))
        assertEquals("km", app.onespace.data.repo.distanceUnit("DE"))
        assertTrue(app.onespace.ui.upkeep.UpkeepScope.VEHICLES.includes(car))
        assertTrue(!app.onespace.ui.upkeep.UpkeepScope.HOME.includes(car))
        assertTrue(app.onespace.ui.upkeep.UpkeepScope.HOME.includes(null))
    }

    // ------------------------------------------------------------ 1.8: OneNote import

    @Test fun oneNotePageHtml() {
        val html = """<html lang="en-US"><head><title>Kitchen plan</title><meta name="created" content="2026-11-01T10:00:00.0000000" /></head>
            <body data-absolute-enabled="true" style="font-family:Calibri;font-size:11pt">
            <div style="position:absolute;left:48px;top:115px;width:624px">
              <h1>Kitchen plan</h1>
              <p data-tag="to-do">Order tile</p>
              <p data-tag="to-do:completed">Measure walls</p>
              <ul><li>Sink</li><li data-tag="to-do">Faucet</li></ul>
              <table><tr><td>Item</td><td>Cost</td></tr><tr><td>Tile</td><td>${'$'}400</td></tr></table>
            </div>
            <img style="position:absolute;left:100px;top:400px" width="320" height="240" src="https://graph.microsoft.com/v1.0/me/onenote/resources/abc/${'$'}value" data-fullres-src="https://graph.microsoft.com/v1.0/me/onenote/resources/abc-full/${'$'}value" />
            <div style="position:absolute;left:60px;top:700px"><img width="100" height="50" src="https://x/resources/def/${'$'}value?a=1&amp;b=2" /></div>
            </body></html>"""
        val c = app.onespace.data.transfer.onenote.convertOneNoteHtml(html)
        val t = app.onespace.data.db.BlockType.TODO
        assertTrue(c.blocks.none { it.text == "Kitchen plan" && it.type == app.onespace.data.db.BlockType.PARAGRAPH }) // <title> isn't content
        assertTrue(c.blocks.any { it.type == t && it.text == "Order tile" && !it.checked })
        assertTrue(c.blocks.any { it.type == t && it.text == "Measure walls" && it.checked })
        assertTrue(c.blocks.any { it.type == t && it.text == "Faucet" })
        assertTrue(c.blocks.any { it.type == app.onespace.data.db.BlockType.BULLET && it.text == "Sink" })
        assertTrue(c.blocks.any { "Tile" in it.text && "400" in it.text })
        assertEquals(2, c.images.size)
        assertEquals("https://graph.microsoft.com/v1.0/me/onenote/resources/abc-full/${'$'}value", c.images[0].url)
        assertEquals(100f, c.images[0].x)
        assertEquals(400f, c.images[0].y)
        assertEquals(320f, c.images[0].width)
        // A picture inside a placed container takes the container's spot; entities are decoded.
        assertEquals(700f, c.images[1].y)
        assertTrue(c.images[1].url.endsWith("?a=1&b=2"))
    }

    @Test fun oneNotePicturesFollowTheirBox() {
        val html = """<html><body>
            <div style="position:absolute;left:48px;top:120px;width:624px">
              <p>Before</p><img width="200" height="100" src="https://x/a" /><p>Between</p>
              <div><img style="width:300px;height:150px" src="https://x/b" /></div>
            </div>
            <div style="position:absolute;left:900px;top:80px"><img src="https://x/c" /></div>
            </body></html>"""
        val c = app.onespace.data.transfer.onenote.convertOneNoteHtml(html)
        assertEquals(3, c.images.size)
        // Both pictures flow in the first box: each sits below the text and picture above it, as in OneNote.
        assertEquals(c.images[0].flow, c.images[1].flow)
        assertEquals(120f + 17.9f, c.images[0].y!!, 1f) // one line of 11pt text
        assertEquals(120f + 17.9f + 102f + 17.9f, c.images[1].y!!, 1f)
        assertEquals(300f, c.images[1].width)
        assertEquals(150f, c.images[1].height)
        // The far-right box is its own flow, kept at its place to the right.
        assertTrue(c.images[2].flow != c.images[0].flow)
        assertEquals(900f, c.images[2].x)
    }

    @Test fun stackedPicturesAreSpreadOut() {
        val img = app.onespace.ui.notes.canvas.ItemKind.IMAGE
        val list = listOf(
            app.onespace.ui.notes.canvas.NoteItem("a", img, 24f, 300f, 200f, 100f),
            app.onespace.ui.notes.canvas.NoteItem("b", img, 24f, 300f, 200f, 50f),
            app.onespace.ui.notes.canvas.NoteItem("c", img, 500f, 300f, 200f, 80f),
        )
        val out = app.onespace.ui.notes.canvas.unstackImages(list)
        assertEquals(listOf(300f, 412f, 300f), out.map { it.y })
        // Nothing to do leaves the list as it was.
        assertEquals(out, app.onespace.ui.notes.canvas.unstackImages(out))
    }

    @Test fun webLinksAndYouTube() {
        val yt = { u: String -> app.onespace.data.links.youtubeId(u) }
        assertEquals("dQw4w9WgXcQ", yt("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"))
        assertEquals("dQw4w9WgXcQ", yt("https://youtu.be/dQw4w9WgXcQ?si=abc"))
        assertEquals("dQw4w9WgXcQ", yt("https://m.youtube.com/shorts/dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", yt("https://www.youtube.com/live/dQw4w9WgXcQ?feature=share"))
        assertEquals(null, yt("https://www.youtube.com/@somechannel"))
        assertEquals(null, yt("https://example.com/watch?v=dQw4w9WgXcQ"))
        val norm = { u: String -> app.onespace.data.links.normalizeUrl(u) }
        assertEquals("https://www.allen-heath.com/qu", norm("  www.allen-heath.com/qu "))
        assertEquals("http://example.com/a?b=c", norm("http://example.com/a?b=c"))
        assertEquals(null, norm("just some words"))
        assertEquals(null, norm("hello"))
        // A bare address on its own line round-trips through Markdown as a link card.
        val blocks = app.onespace.data.transfer.markdown.parseMarkdown("Intro\n\nhttps://youtu.be/dQw4w9WgXcQ\n\nSee https://example.com inline").blocks
        assertEquals(listOf(app.onespace.data.db.BlockType.PARAGRAPH, app.onespace.data.db.BlockType.LINK, app.onespace.data.db.BlockType.PARAGRAPH), blocks.map { it.type })
        assertTrue(app.onespace.data.transfer.markdown.toMarkdown(blocks).contains("\nhttps://youtu.be/dQw4w9WgXcQ\n"))
    }

    @Test fun droppedPicturesSnap() {
        val img = app.onespace.ui.notes.canvas.ItemKind.IMAGE
        fun pic(id: String, x: Float, y: Float) = app.onespace.ui.notes.canvas.NoteItem(id, img, x, y, 200f, 100f)
        val snap = { p: app.onespace.ui.notes.canvas.NoteItem, o: List<app.onespace.ui.notes.canvas.NoteItem> -> app.onespace.ui.notes.canvas.snapPicture(p, o, 412f) }
        // Near the left margin: snaps to it.
        assertEquals(24f, snap(pic("a", 31f, 300f), emptyList()).x)
        // Just below another picture: lines up under it, a small gap apart.
        val above = pic("b", 40f, 100f)
        val dropped = snap(pic("a", 45f, 205f), listOf(above))
        assertEquals(40f, dropped.x)
        assertEquals(212f, dropped.y)
        // Nowhere near anything: rounds to the 8 dp grid.
        assertEquals(304f, snap(pic("a", 150f, 301f), emptyList()).y)
    }

    @Test fun oneNoteToDosHaveNoStrayLines() {
        val html = "<html><body><div style=\"position:absolute;left:48px;top:115px;width:624px\">\r\n" +
            "<p>https://1drv.ms/f/s!Abc123</p>\r\n<p>To-Do</p>\r\n" +
            "<p data-tag=\"to-do:completed\" style=\"margin-top:0pt\">\r\n  <span lang=\"en-US\">Access the current setup</span>\r\n</p>\r\n" +
            "<p data-tag=\"to-do\">\r\n<span>Create a</span>\r\n\r\n<span>diagram</span><br />second line</p>\r\n</div></body></html>"
        val blocks = app.onespace.data.transfer.onenote.convertOneNoteHtml(html).blocks
        assertEquals(app.onespace.data.db.BlockType.LINK, blocks[0].type)
        assertEquals("To-Do", blocks[1].text)
        assertEquals(app.onespace.data.db.BlockType.TODO, blocks[2].type)
        assertEquals("Access the current setup", blocks[2].text)
        assertTrue(blocks[2].checked)
        assertEquals("Create a diagram\nsecond line", blocks[3].text)
        assertFalse(blocks[3].checked)
    }

    @Test fun importedInkIsCompacted() {
        // 1000 points 0.1 px apart along a line, plus one far point at the end.
        val pts = FloatArray(1001 * 3)
        for (i in 0 until 1000) { pts[i * 3] = 10f + i * 0.1f; pts[i * 3 + 1] = 20.123456f; pts[i * 3 + 2] = 0.5f }
        pts[1000 * 3] = 300f; pts[1000 * 3 + 1] = 40f; pts[1000 * 3 + 2] = 0.987654f
        val s = app.onespace.ui.ink.InkStroke(1, app.onespace.ui.ink.InkTool.PEN, 0xFF000000, 2f, pts)
        val c = s.compacted(5f, 5f)
        assertTrue(c.count in 150..200)
        assertEquals(15f, c.x(0), 0.001f)
        assertEquals(25.1f, c.y(0), 0.001f)
        assertEquals(305f, c.x(c.count - 1), 0.001f)
        assertEquals(0.99f, c.p(c.count - 1), 0.001f)
        // Stored much smaller than the original.
        assertTrue(app.onespace.ui.ink.encodeInk(listOf(c)).length * 4 < app.onespace.ui.ink.encodeInk(listOf(s)).length)
    }

    @Test fun oneNoteInk() {
        val inkml = """<inkml:ink xmlns:inkml="http://www.w3.org/2003/InkML"><inkml:definitions>
            <inkml:context xml:id="ctx0"><inkml:inkSource xml:id="src0"><inkml:traceFormat>
              <inkml:channel name="X" type="integer" max="32767" units="himetric"/>
              <inkml:channel name="Y" type="integer" max="32767" units="himetric"/>
              <inkml:channel name="F" type="integer" max="32767" units="dev"/>
            </inkml:traceFormat></inkml:inkSource></inkml:context>
            <inkml:brush xml:id="br0"><inkml:brushProperty name="width" value="53" units="himetric"/><inkml:brushProperty name="color" value="#FF0000"/></inkml:brush>
            <inkml:brush xml:id="br1"><inkml:brushProperty name="width" value="300" units="himetric"/><inkml:brushProperty name="color" value="#FFFF00"/><inkml:brushProperty name="transparency" value="128"/></inkml:brush>
            </inkml:definitions>
            <inkml:trace contextRef="#ctx0" brushRef="#br0">2540 2540 16384, 5080 2540 32767</inkml:trace>
            <inkml:trace contextRef="#ctx0" brushRef="#br1">2540 5080 0, '10 '0 '0, '10 '0 '0</inkml:trace>
            </inkml:ink>"""
        val strokes = app.onespace.data.transfer.onenote.parseInkMl(inkml)
        assertEquals(2, strokes.size)
        val pen = strokes[0]
        assertEquals(app.onespace.ui.ink.InkTool.PEN, pen.tool)
        assertEquals(0xFFFF0000L, pen.color)
        // 2540 himetric = 1 inch = 96 px.
        assertEquals(96f, pen.x(0), 0.01f)
        assertEquals(192f, pen.x(1), 0.01f)
        assertEquals(1f, pen.p(1), 0.01f)
        val hl = strokes[1]
        assertEquals(app.onespace.ui.ink.InkTool.HIGHLIGHTER, hl.tool)
        assertEquals(3, hl.count)
        // Differences: 2540, +10, +10 himetric.
        assertEquals((2560f) * 96f / 2540f, hl.x(2), 0.01f)
        assertEquals(192f, hl.y(2), 0.01f)
    }

    @Test fun inkTraceEncodings() {
        // Second differences: 0, then velocity 5, then acceleration 1 → 0, 5, 11.
        val v = app.onespace.data.transfer.onenote.decodeTrace("0 0, '5 '0, \"1 \"0", 2)
        assertEquals(listOf(0f, 5f, 11f), v.map { it[0] })
        assertEquals(listOf(0f, 0f, 0f), v.map { it[1] })
    }

    @Test fun graphMultipartAndErrors() {
        val body = "--b1\r\nContent-Type: text/html\r\n\r\n<html><body>Hi</body></html>\r\n--b1\r\nContent-Type: application/inkml+xml\r\n\r\n<inkml:ink/>\r\n--b1--"
        val parts = app.onespace.data.transfer.onenote.OneNoteClient.splitMultipart(body, "b1")
        assertEquals(2, parts.size)
        assertEquals("<html><body>Hi</body></html>", parts[0].second)
        assertTrue(parts[1].first.contains("inkml"))
        assertTrue(app.onespace.data.transfer.onenote.MicrosoftAuth.friendlyError("invalid_request", "AADSTS700016: Application not found in the directory").contains("app ID"))
        assertTrue(app.onespace.data.transfer.onenote.OneNoteClient.graphError(401, "{}").contains("Sign in again"))
    }

    @Test
    fun emojiColorsAndMoveListStartClosed() {
        val v = app.onespace.ui.components.emojiVariants("👍")
        assertEquals(6, v.size)
        assertEquals("👍", v[0])
        assertEquals("👍\uD83C\uDFFD", v[3])
        // The variation selector is dropped before a skin tone goes on.
        assertEquals("✌\uD83C\uDFFB", app.onespace.ui.components.emojiVariants("✌️")[1])
        val hearts = app.onespace.ui.components.emojiVariants("💙")
        assertEquals("💙", hearts[0]); assertTrue("❤️" in hearts); assertEquals(hearts.size, hearts.toSet().size)
        assertTrue(app.onespace.ui.components.emojiVariants("🧠").isEmpty())

        val data = app.onespace.ui.notes.browse.NotesData(listOf(page("a", null), page("a1", "a").copy(isFolder = true), page("a1x", "a1"), page("b", null), page("m", "b")))
        val closed = app.onespace.ui.notes.browse.moveRows(data, blocked = setOf("m"), open = emptySet())
        assertEquals(listOf("a", "b"), closed.map { it.page.id })
        assertTrue(closed[0].hasChildren)
        assertFalse(closed[1].hasChildren) // b's only child is the page being moved
        val opened = app.onespace.ui.notes.browse.moveRows(data, emptySet(), open = setOf("a"))
        assertEquals(listOf("a", "a1", "b"), opened.map { it.page.id })
        assertEquals(1, opened[1].depth)
    }

    @Test
    fun holidaySuggestions() {
                assertEquals(java.time.LocalDate.of(2027, 3, 28), app.onespace.data.holidays.easter(2027))
        assertEquals(java.time.LocalDate.of(2026, 4, 5), app.onespace.data.holidays.easter(2026))
        assertEquals(java.time.LocalDate.of(2024, 3, 31), app.onespace.data.holidays.easter(2024))
        val next = app.onespace.data.holidays.upcomingHolidays(java.time.LocalDate.of(2026, 12, 1), us = true, count = 6)
        assertEquals(listOf("Christmas Eve", "Christmas", "New Year's Eve", "New Year's Day", "Martin Luther King Jr. Day", "Valentine's Day"), next.map { it.name })
        assertEquals(java.time.LocalDate.of(2027, 1, 18), next[4].date)
        assertTrue(next[1].fixedDate); assertFalse(next[4].fixedDate)
        val tg = app.onespace.data.holidays.upcomingHolidays(java.time.LocalDate.of(2026, 1, 1), us = true, count = 20).first { it.name == "Thanksgiving" }
        assertEquals(java.time.LocalDate.of(2026, 11, 26), tg.date)
        // Already a countdown: left out. Outside the US: no US-only days.
        assertFalse(app.onespace.data.holidays.upcomingHolidays(java.time.LocalDate.of(2026, 12, 1), true, skip = setOf("christmas")).any { it.name == "Christmas" })
        assertFalse(app.onespace.data.holidays.upcomingHolidays(java.time.LocalDate.of(2026, 12, 1), false, count = 20).any { it.name == "Thanksgiving" })
    }

    @Test
    fun holidayCountdownsFollowTheHolidayEachYear() {
        val zone = java.time.ZoneId.systemDefault()
        fun at(d: java.time.LocalDate) = d.atStartOfDay(zone).toInstant().toEpochMilli()
        val tg = countdown(at(java.time.LocalDate.of(2026, 11, 26)), Repeat.YEARLY).copy(holiday = "thanksgiving")
        // After Thanksgiving 2026 (Nov 26) the next one is Nov 25, 2027, not Nov 26.
        assertEquals(at(java.time.LocalDate.of(2027, 11, 25)), tg.nextOccurrence(at(java.time.LocalDate.of(2026, 11, 27))))
        assertEquals(at(java.time.LocalDate.of(2028, 11, 23)), tg.nextOccurrence(at(java.time.LocalDate.of(2027, 12, 1))))
        val easter = countdown(at(java.time.LocalDate.of(2026, 4, 5)), Repeat.YEARLY).copy(holiday = "easter")
        assertEquals(at(java.time.LocalDate.of(2027, 3, 28)), easter.nextOccurrence(at(java.time.LocalDate.of(2026, 6, 1))))
        // Without a holiday it keeps the same date.
        assertEquals(at(java.time.LocalDate.of(2027, 11, 26)), tg.copy(holiday = null).nextOccurrence(at(java.time.LocalDate.of(2026, 11, 27))))
    }

    @Test
    fun moreSuggestionsLandOnTheRightDays() {
        fun d(y: Int, m: Int, day: Int) = java.time.LocalDate.of(y, m, day)
        val h = app.onespace.data.holidays.SuggestionCategory.entries.toSet()
        val all = app.onespace.data.holidays.upcomingHolidays(d(2026, 12, 1), us = true, categories = h.filter { it != app.onespace.data.holidays.SuggestionCategory.FAITH }.toSet())
        fun of(id: String) = all.first { it.id == id }
        assertEquals(d(2027, 2, 14), of("super-bowl").date)
        assertEquals("Super Bowl LXI", of("super-bowl").label)
        assertEquals(d(2026, 12, 21), of("winter").date)
        assertEquals(d(2027, 3, 20), of("spring").date)
        assertEquals(d(2027, 6, 21), of("summer").date)
        assertEquals(d(2027, 9, 23), of("fall").date)
        assertEquals(d(2027, 3, 14), of("dst-start").date)
        assertEquals(d(2027, 11, 7), of("dst-end").date)
        assertEquals(d(2027, 11, 26), of("black-friday").date)
        assertEquals(d(2027, 11, 29), of("cyber-monday").date)
        assertEquals(d(2027, 2, 9), of("mardi-gras").date)
        assertEquals(d(2027, 5, 1), of("kentucky-derby").date)
        assertEquals(d(2027, 4, 15), of("tax-day").date)
        // Election Day skips odd years.
        assertEquals(d(2028, 11, 7), of("election-day").date)
        assertEquals(null, app.onespace.data.holidays.holidayDate("election-day", 2027))
        assertEquals("XLIX", app.onespace.data.holidays.roman(49))
    }

    /** The same ICU calls as LunarDates (android.icu there, com.ibm.icu here). */
    @Test
    fun lunarCalendarDates() {
        fun d(c: com.ibm.icu.util.Calendar) = java.time.Instant.ofEpochMilli(c.timeInMillis).atZone(java.time.ZoneOffset.UTC).toLocalDate()
        fun hebrew(y: Int, m: Int, day: Int) = com.ibm.icu.util.HebrewCalendar(com.ibm.icu.util.TimeZone.GMT_ZONE).run {
            clear(); set(com.ibm.icu.util.Calendar.EXTENDED_YEAR, y); set(com.ibm.icu.util.Calendar.MONTH, m); set(com.ibm.icu.util.Calendar.DAY_OF_MONTH, day); set(com.ibm.icu.util.Calendar.HOUR_OF_DAY, 12); d(this)
        }
        val H = com.ibm.icu.util.HebrewCalendar.KISLEV
        assertEquals(java.time.LocalDate.of(2026, 12, 4), hebrew(2026 + 3761, H, 25).minusDays(1)) // Hanukkah 2026, first candle
        assertEquals(java.time.LocalDate.of(2026, 9, 12), hebrew(2026 + 3761, com.ibm.icu.util.HebrewCalendar.TISHRI, 1)) // Rosh Hashanah 5787
        assertEquals(java.time.LocalDate.of(2027, 4, 21), hebrew(2027 + 3760, com.ibm.icu.util.HebrewCalendar.NISAN, 15).minusDays(1)) // first Seder 2027
        val cny = com.ibm.icu.util.ChineseCalendar(com.ibm.icu.util.TimeZone.GMT_ZONE).run {
            timeInMillis = java.time.LocalDate.of(2027, 3, 1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()
            val ext = get(com.ibm.icu.util.Calendar.EXTENDED_YEAR)
            clear(); set(com.ibm.icu.util.Calendar.EXTENDED_YEAR, ext); set(com.ibm.icu.util.Calendar.MONTH, 0); set(com.ibm.icu.util.ChineseCalendar.IS_LEAP_MONTH, 0)
            set(com.ibm.icu.util.Calendar.DAY_OF_MONTH, 1); set(com.ibm.icu.util.Calendar.HOUR_OF_DAY, 12); d(this)
        }
        // ICU's astronomy is a day late for 2027, so the app uses published dates for these years.
        assertTrue(cny in java.time.LocalDate.of(2027, 2, 6)..java.time.LocalDate.of(2027, 2, 7))
        assertEquals(java.time.LocalDate.of(2027, 2, 6), app.onespace.data.holidays.LunarDates.lunarNewYear(2027))
        assertEquals(java.time.LocalDate.of(2026, 2, 17), app.onespace.data.holidays.LunarDates.lunarNewYear(2026))
        fun islamic(year: Int, month: Int, day: Int): java.time.LocalDate? {
            val guess = (year - 622) * 33 / 32
            return (guess - 1..guess + 2).map { iy ->
                com.ibm.icu.util.IslamicCalendar(com.ibm.icu.util.TimeZone.GMT_ZONE).run {
                    calculationType = com.ibm.icu.util.IslamicCalendar.CalculationType.ISLAMIC_UMALQURA
                    clear(); set(com.ibm.icu.util.Calendar.EXTENDED_YEAR, iy); set(com.ibm.icu.util.Calendar.MONTH, month); set(com.ibm.icu.util.Calendar.DAY_OF_MONTH, day); set(com.ibm.icu.util.Calendar.HOUR_OF_DAY, 12); d(this)
                }
            }.filter { it.year == year }.minOrNull()
        }
        val ramadan = islamic(2027, com.ibm.icu.util.IslamicCalendar.RAMADAN, 1)!!
        assertTrue("Ramadan 2027 $ramadan", ramadan in java.time.LocalDate.of(2027, 2, 7)..java.time.LocalDate.of(2027, 2, 9))
        val eid = islamic(2027, com.ibm.icu.util.IslamicCalendar.SHAWWAL, 1)!!
        assertTrue("Eid 2027 $eid", eid in java.time.LocalDate.of(2027, 3, 8)..java.time.LocalDate.of(2027, 3, 11))
        // 2030 has two Ramadans (January and December); the first is the one for that year.
        assertTrue(islamic(2030, com.ibm.icu.util.IslamicCalendar.RAMADAN, 1)!!.monthValue == 1)
    }

    @Test
    fun sharedItemsBecomeNotes() {
        val link = app.onespace.capture.shareContent(null, "https://www.youtube.com/watch?v=abc")
        assertEquals("youtube.com", link.title)
        assertEquals(listOf(app.onespace.data.db.BlockType.LINK to "https://www.youtube.com/watch?v=abc"), link.blocks)
        val mixed = app.onespace.capture.shareContent("Great recipe", "Try this soon\nhttps://example.com/soup")
        assertEquals("Great recipe", mixed.title)
        assertEquals(listOf(app.onespace.data.db.BlockType.PARAGRAPH to "Try this soon", app.onespace.data.db.BlockType.LINK to "https://example.com/soup"), mixed.blocks)
        // A short first line becomes the title and isn't repeated underneath.
        val text = app.onespace.capture.shareContent(null, "Grocery list\nmilk\neggs")
        assertEquals("Grocery list", text.title)
        assertEquals(listOf(app.onespace.data.db.BlockType.PARAGRAPH to "milk", app.onespace.data.db.BlockType.PARAGRAPH to "eggs"), text.blocks)
        // A link inside a sentence also gets a card.
        val inline = app.onespace.capture.shareContent("x", "Look at this https://a.com/b.")
        assertEquals(listOf(app.onespace.data.db.BlockType.PARAGRAPH to "Look at this https://a.com/b.", app.onespace.data.db.BlockType.LINK to "https://a.com/b"), inline.blocks)
        assertEquals("Shared photos", app.onespace.capture.shareContent(null, null, pictureCount = 3).title)
    }

    @Test
    fun widgetLists() {
        val now = millis(2026, 12, 2)
        val past = countdown(millis(2026, 11, 1), Repeat.NONE).copy(id = "past")
        val soon = countdown(millis(2026, 12, 25), Repeat.NONE).copy(id = "soon")
        val yearly = countdown(millis(2020, 12, 10), Repeat.YEARLY).copy(id = "yearly")
        assertEquals(listOf("yearly", "soon"), app.onespace.widget.upcomingCountdowns(listOf(past, soon, yearly), now).map { it.first.id })
        fun r(id: String, due: Long?, done: Boolean = false, parent: String? = null) = app.onespace.data.db.ReminderEntity(
            id = id, title = id, dueAt = due, completedAt = if (done) 1L else null, sortOrder = 0.0, createdAt = 0, updatedAt = 0, parentId = parent,
        )
        val today = LocalDate.of(2026, 12, 2)
        val list = listOf(
            r("later", millis(2026, 12, 5)), r("today", millis(2026, 12, 2)), r("overdue", millis(2026, 11, 30)),
            r("done", millis(2026, 12, 2), done = true), r("sub", millis(2026, 12, 2), parent = "today"), r("undated", null),
        )
        assertEquals(listOf("overdue", "today"), app.onespace.widget.dueToday(list, today).map { it.id })
    }

    @Test fun upkeepItemsGroupTasksAndHistory() {
        val now = System.currentTimeMillis()
        val day = 86_400_000L
        val furnace = app.onespace.data.db.AssetEntity(
            "f", "Furnace", app.onespace.data.db.AssetCategory.HVAC, "Basement", "", "", "", null, null, "", now,
        )
        fun task(id: String, asset: String?, lastDone: Long) = UpkeepTaskEntity(
            id, asset, id, 10, IntervalUnit.DAYS, startAt = now, lastDoneAt = lastDone, notes = "", createdAt = now - 30 * day,
        )
        val filter = app.onespace.ui.upkeep.buildTaskUi(task("filter", "f", now - 5 * day), furnace)
        val late = app.onespace.ui.upkeep.buildTaskUi(task("service", "f", now - 12 * day), furnace)
        val gutters = app.onespace.ui.upkeep.buildTaskUi(task("gutters", null, now - 1 * day), null)
        val log = app.onespace.data.db.UpkeepLogEntity("l", null, null, "Fixed door", app.onespace.data.db.LogKind.REPAIR, now, 2500, "", "")
        val state = app.onespace.ui.upkeep.UpkeepState(listOf(filter, late, gutters), listOf(log), listOf(furnace), loaded = true)
        val items = state.items()
        assertEquals(listOf("f", app.onespace.ui.upkeep.GENERAL_ID), items.map { it.id })
        // The furnace's most urgent job leads, and the loose chore and log go "Around the house".
        assertEquals("service", items[0].next?.task?.id)
        assertEquals(app.onespace.ui.upkeep.DueStatus.OVERDUE, items[0].status)
        assertEquals(2500L, items[1].spent)
        assertTrue(items[0].searchText.contains("basement"))
        // Half way through a ten-day interval reads as about half.
        assertEquals(0.5f, filter.elapsed(now), 0.01f)
        assertEquals(1f, late.elapsed(now), 0.001f)
    }

    @Test fun pastedPlainTextKeepsHeadingsAndLists() {
        val text = "This content was generated by AI\n\nKeywords\n\nDishwasher, Home Ambiance, Lighting\n\nSummary\n\n" +
            "Kitchen Efficiency and Maintenance\n\u2022 Use powder detergent instead of pods.\n\u2022 Clean P-traps to prevent odors.\n" +
            "  - Nested point\n1. First step\n2) Second step\n[x] Done thing\n## Section"
        val b = app.onespace.ui.notes.editor.PasteParser.fromPlain(text)
        assertEquals(app.onespace.data.db.BlockType.PARAGRAPH, b[0].type)
        assertEquals(app.onespace.data.db.BlockType.H3, b[1].type); assertEquals("Keywords", b[1].text)
        assertEquals(app.onespace.data.db.BlockType.PARAGRAPH, b[2].type)
        assertEquals(app.onespace.data.db.BlockType.H3, b[3].type); assertEquals("Summary", b[3].text)
        assertEquals(app.onespace.data.db.BlockType.H3, b[4].type); assertEquals("Kitchen Efficiency and Maintenance", b[4].text)
        assertEquals(app.onespace.data.db.BlockType.BULLET, b[5].type); assertEquals("Use powder detergent instead of pods.", b[5].text)
        assertEquals(app.onespace.data.db.BlockType.BULLET, b[7].type); assertEquals(1, b[7].indent); assertEquals("Nested point", b[7].text)
        assertEquals(app.onespace.data.db.BlockType.NUMBERED, b[8].type); assertEquals("First step", b[8].text)
        assertEquals(app.onespace.data.db.BlockType.NUMBERED, b[9].type)
        assertEquals(app.onespace.data.db.BlockType.TODO, b[10].type); assertTrue(b[10].checked)
        assertEquals(app.onespace.data.db.BlockType.H2, b[11].type); assertEquals("Section", b[11].text)
        // Ordinary sentences stay plain.
        val prose = app.onespace.ui.notes.editor.PasteParser.fromPlain("Hi Bob\nThanks for the help yesterday, it went well.")
        assertEquals(listOf(app.onespace.data.db.BlockType.PARAGRAPH, app.onespace.data.db.BlockType.PARAGRAPH), prose.map { it.type })
    }

    @Test fun pastedHtmlKeepsStructure() {
        val html = "<html><head><style>p{}</style></head><body><p>This content was generated by AI</p>" +
            "<h2>Keywords</h2><p>Dishwasher, Lighting</p><h2>Summary</h2>" +
            "<p><b>Kitchen Efficiency &amp; Maintenance</b></p>" +
            "<ul><li>Use powder detergent.</li><li><p>Clean P-traps.</p><ul><li>Nested</li></ul></li></ul>" +
            "<ol><li>One</li><li>Two</li></ol><p>Line one<br>Line two</p></body></html>"
        val plain = "This content was generated by AI\nKeywords\nDishwasher, Lighting\nSummary\nKitchen Efficiency & Maintenance\n" +
            "Use powder detergent.\nClean P-traps.\nNested\nOne\nTwo\nLine one\nLine two"
        val b = app.onespace.ui.notes.editor.PasteParser.parse(plain, html)
        assertEquals(
            listOf(app.onespace.data.db.BlockType.PARAGRAPH, app.onespace.data.db.BlockType.H2, app.onespace.data.db.BlockType.PARAGRAPH, app.onespace.data.db.BlockType.H2, app.onespace.data.db.BlockType.H3, app.onespace.data.db.BlockType.BULLET, app.onespace.data.db.BlockType.BULLET, app.onespace.data.db.BlockType.BULLET, app.onespace.data.db.BlockType.NUMBERED, app.onespace.data.db.BlockType.NUMBERED, app.onespace.data.db.BlockType.PARAGRAPH, app.onespace.data.db.BlockType.PARAGRAPH),
            b.map { it.type },
        )
        assertEquals("Kitchen Efficiency & Maintenance", b[4].text)
        assertEquals(1, b[7].indent)
        assertEquals("Line two", b[11].text)
        // A formatted copy that doesn't match what was pasted is ignored.
        assertEquals(listOf("Something else"), app.onespace.ui.notes.editor.PasteParser.parse("Something else", html).map { it.text })
    }

    @Test fun handwritingStrokesGroupIntoLines() {
        fun st(id: Long, x: Float, y0: Float, y1: Float) = app.onespace.ui.ink.InkStroke(
            id, app.onespace.ui.ink.InkTool.PEN, 0xFF000000, 2f, floatArrayOf(x, y0, 1f, x + 5f, y1, 1f),
        )
        val strokes = listOf(
            st(1, 50f, 100f, 130f), st(2, 10f, 102f, 128f), st(3, 30f, 92f, 95f), // line one, with a dot above
            st(4, 20f, 160f, 190f), st(5, 5f, 158f, 191f), // line two
        )
        val lines = app.onespace.ui.ink.Handwriting.groupLines(strokes)
        assertEquals(listOf(listOf(2L, 3L, 1L), listOf(5L, 4L)), lines.map { l -> l.map { it.id } })
        // Highlighter marks aren't writing.
        val hl = strokes.first().copy(id = 9, tool = app.onespace.ui.ink.InkTool.HIGHLIGHTER)
        assertEquals(2, app.onespace.ui.ink.Handwriting.groupLines(strokes + hl).size)
    }

    @Test fun countdownDaysCountByCalendar() {
        val zone = java.time.ZoneId.systemDefault()
        fun at(d: Int, h: Int) = java.time.LocalDateTime.of(2026, 12, d, h, 0).atZone(zone).toInstant().toEpochMilli()
        // 11 PM tonight to 7 PM tomorrow is under a day, but it's tomorrow.
        assertEquals(1L, app.onespace.ui.home.calendarDaysUntil(at(4, 19), at(3, 23)))
        assertEquals(0L, app.onespace.ui.home.calendarDaysUntil(at(3, 23), at(3, 8)))
        assertEquals(21L, app.onespace.ui.home.calendarDaysUntil(at(24, 0), at(3, 23)))
    }
}
