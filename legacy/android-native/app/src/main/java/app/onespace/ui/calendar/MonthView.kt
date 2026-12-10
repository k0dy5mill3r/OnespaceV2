package app.onespace.ui.calendar

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.data.calendar.CalendarEvent
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private val ChipHeight = 17.dp
private val ChipGap = 2.dp
private val DateHeader = 26.dp

/** Events of each day in the visible weeks, all-day and multi-day first. */
fun eventsByDay(events: List<CalendarEvent>, start: LocalDate, days: Int, zone: ZoneId = ZoneId.systemDefault()): Map<LocalDate, List<CalendarEvent>> =
    (0 until days).associate { i ->
        val d = start.plusDays(i.toLong())
        d to events.filter { it.occursOn(d, zone) }.sortedWith(compareByDescending<CalendarEvent> { it.allDay || spansDays(it, zone) }.thenBy { it.begin })
    }

private fun spansDays(e: CalendarEvent, zone: ZoneId): Boolean {
    val a = java.time.Instant.ofEpochMilli(e.begin).atZone(zone).toLocalDate()
    val b = java.time.Instant.ofEpochMilli((e.end - 1).coerceAtLeast(e.begin)).atZone(zone).toLocalDate()
    return a != b
}

/** Weeks needed to show [month] starting on Sunday: 4, 5 or 6. */
fun weeksIn(month: YearMonth): Int {
    val lead = month.atDay(1).dayOfWeek.value % 7
    return (lead + month.lengthOfMonth() + 6) / 7
}

/** How many event lines fit in a cell, keeping one line for "+N more" when needed. */
fun visibleChips(cellHeight: Dp, total: Int): Pair<Int, Int> {
    val fit = (((cellHeight - DateHeader).value + ChipGap.value) / (ChipHeight.value + ChipGap.value)).toInt().coerceAtLeast(0)
    if (total <= fit) return total to 0
    val shown = (fit - 1).coerceAtLeast(0)
    return shown to (total - shown)
}

/**
 * Full-screen month: every day shows its events as colored lines. Tapping a day opens it in place
 * to show everything on that day. Swipe sideways to change months.
 */
@Composable
fun FullMonthView(
    month: YearMonth,
    events: List<CalendarEvent>,
    canCreate: Boolean,
    onMonth: (YearMonth) -> Unit,
    onOpenEvent: (CalendarEvent) -> Unit,
    onNewEvent: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf<LocalDate?>(null) }
    LaunchedEffect(month) { if (expanded?.let { YearMonth.from(it) } != month) expanded = null }
    val currentMonth by rememberUpdatedState(month)
    val swipe = with(LocalDensity.current) { 72.dp.toPx() }

    Column(modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp)) {
            DayOfWeek.entries.let { listOf(it.last()) + it.dropLast(1) }.forEach { dow ->
                Text(
                    dow.getDisplayName(TextStyle.SHORT, Locale.getDefault()).uppercase(),
                    Modifier.weight(1f), textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        BoxWithConstraints(
            Modifier.fillMaxWidth().weight(1f)
                .pointerInput(Unit) {
                    var total = 0f
                    detectHorizontalDragGestures(
                        onDragStart = { total = 0f },
                        onDragEnd = {
                            if (abs(total) > swipe) onMonth(if (total < 0) currentMonth.plusMonths(1) else currentMonth.minusMonths(1))
                        },
                    ) { change, amount -> total += amount; change.consume() }
                },
        ) {
            val width = maxWidth
            val height = maxHeight
            AnimatedContent(
                targetState = month,
                transitionSpec = {
                    val dir = if (targetState > initialState) 1 else -1
                    (slideInHorizontally(tween(260)) { it * dir } + fadeIn(tween(200)))
                        .togetherWith(slideOutHorizontally(tween(260)) { -it * dir } + fadeOut(tween(160)))
                },
                label = "month",
            ) { m ->
                MonthGridFull(m, events, width, height, expanded) { expanded = it }
            }

            // The opened day, drawn over the grid and growing out of its cell.
            val day = expanded
            val state = remember { MutableTransitionState(false) }
            state.targetState = day != null
            var shown by remember { mutableStateOf<LocalDate?>(null) }
            if (day != null) shown = day
            val target = shown
            if (target != null && (state.currentState || state.targetState)) {
                Box(
                    Modifier.fillMaxSize().background(Color.Black.copy(alpha = if (day != null) 0.18f else 0f))
                        .clickable(remember { MutableInteractionSource() }, indication = null) { expanded = null },
                )
                val weeks = weeksIn(month)
                val start = gridStart(month)
                val index = java.time.temporal.ChronoUnit.DAYS.between(start, target).toInt().coerceIn(0, weeks * 7 - 1)
                val col = index % 7
                val row = index / 7
                val cellW = width / 7
                val cellH = height / weeks
                val cardW = minOf(width - 16.dp, maxOf(cellW * 3.4f, 280.dp))
                val left = (cellW * col + cellW / 2 - cardW / 2).coerceIn(8.dp, width - cardW - 8.dp)
                val maxCardH = height - 16.dp
                val top = (cellH * row - 6.dp).coerceIn(8.dp, maxOf(8.dp, height - 260.dp))
                val originX = ((cellW * col + cellW / 2 - left) / cardW).coerceIn(0f, 1f)
                PopIn(state, originX, left, top) {
                    DayCard(
                        day = target,
                        events = eventsByDay(events, target, 1)[target].orEmpty(),
                        canCreate = canCreate,
                        modifier = Modifier.width(cardW).heightIn(max = minOf(maxCardH, height - top - 8.dp)),
                        onClose = { expanded = null },
                        onOpenEvent = { onOpenEvent(it) },
                        onNewEvent = { expanded = null; onNewEvent(target) },
                    )
                }
            }
        }
    }
}

/** Scales content in from the tapped cell; kept out of any Column/Row so the plain overload is used. */
@Composable
private fun PopIn(state: MutableTransitionState<Boolean>, originX: Float, left: Dp, top: Dp, content: @Composable () -> Unit) {
    val density = LocalDensity.current
    AnimatedVisibility(
        visibleState = state,
        enter = scaleIn(tween(220), initialScale = 0.4f, transformOrigin = TransformOrigin(originX, 0f)) + fadeIn(tween(160)),
        exit = scaleOut(tween(160), targetScale = 0.6f, transformOrigin = TransformOrigin(originX, 0f)) + fadeOut(tween(140)),
        modifier = Modifier.offset { with(density) { IntOffset(left.roundToPx(), top.roundToPx()) } },
    ) { content() }
}

@Composable
private fun MonthGridFull(
    month: YearMonth,
    events: List<CalendarEvent>,
    width: Dp,
    height: Dp,
    expanded: LocalDate?,
    onTapDay: (LocalDate) -> Unit,
) {
    val weeks = weeksIn(month)
    val start = gridStart(month)
    val byDay = remember(events, month) { eventsByDay(events, start, weeks * 7) }
    val today = LocalDate.now()
    val line = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)
    val cellH = height / weeks
    Column(Modifier.size(width, height)) {
        for (w in 0 until weeks) {
            Row(Modifier.fillMaxWidth().weight(1f)) {
                for (d in 0 until 7) {
                    val day = start.plusDays((w * 7 + d).toLong())
                    DayCell(
                        day = day,
                        inMonth = day.month == month.month,
                        isToday = day == today,
                        isOpen = day == expanded,
                        events = byDay[day].orEmpty(),
                        cellHeight = cellH,
                        line = line,
                        modifier = Modifier.weight(1f).fillMaxHeight(),
                        onClick = { onTapDay(day) },
                    )
                }
            }
        }
    }
}

@Composable
private fun DayCell(
    day: LocalDate,
    inMonth: Boolean,
    isToday: Boolean,
    isOpen: Boolean,
    events: List<CalendarEvent>,
    cellHeight: Dp,
    line: Color,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val (shown, more) = visibleChips(cellHeight, events.size)
    Column(
        modifier
            .border(0.5.dp, line)
            .background(if (isOpen) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 2.dp),
    ) {
        Box(Modifier.fillMaxWidth().height(DateHeader), contentAlignment = Alignment.Center) {
            Box(
                Modifier.size(22.dp).clip(CircleShape).background(if (isToday) MaterialTheme.colorScheme.primary else Color.Transparent),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    day.dayOfMonth.toString(), fontSize = 12.sp,
                    fontWeight = if (isToday) FontWeight.Bold else FontWeight.Medium,
                    color = when {
                        isToday -> MaterialTheme.colorScheme.onPrimary
                        inMonth -> MaterialTheme.colorScheme.onSurface
                        else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.35f)
                    },
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(ChipGap), modifier = Modifier.fillMaxWidth()) {
            events.take(shown).forEach { e -> EventChip(e, dim = !inMonth) }
            if (more > 0) {
                Text(
                    "+$more more", fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.height(ChipHeight).padding(start = 3.dp),
                )
            }
        }
    }
}

@Composable
private fun EventChip(e: CalendarEvent, dim: Boolean) {
    val color = Color(e.color).copy(alpha = if (dim) 0.5f else 1f)
    val block = e.allDay || spansDays(e, ZoneId.systemDefault())
    if (block) {
        Text(
            e.title.ifBlank { "(No title)" }, fontSize = 10.sp, lineHeight = 12.sp, maxLines = 1, overflow = TextOverflow.Clip,
            fontWeight = FontWeight.Medium,
            color = if (color.luminance() > 0.6f) Color.Black else Color.White,
            modifier = Modifier.fillMaxWidth().height(ChipHeight).clip(RoundedCornerShape(4.dp)).background(color)
                .padding(horizontal = 3.dp, vertical = 2.dp),
        )
    } else {
        Row(Modifier.fillMaxWidth().height(ChipHeight), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(3.dp).height(11.dp).clip(RoundedCornerShape(2.dp)).background(color))
            Spacer(Modifier.width(2.dp))
            Text(
                e.title.ifBlank { "(No title)" }, fontSize = 10.sp, lineHeight = 12.sp, maxLines = 1, overflow = TextOverflow.Clip,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = if (dim) 0.5f else 0.9f),
            )
        }
    }
}

@Composable
private fun DayCard(
    day: LocalDate,
    events: List<CalendarEvent>,
    canCreate: Boolean,
    modifier: Modifier,
    onClose: () -> Unit,
    onOpenEvent: (CalendarEvent) -> Unit,
    onNewEvent: () -> Unit,
) {
    Surface(
        modifier = modifier, shape = RoundedCornerShape(24.dp),
        color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 12.dp, tonalElevation = 2.dp,
    ) {
        Column(Modifier.padding(vertical = 12.dp)) {
            Row(Modifier.padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        day.format(DateTimeFormatter.ofPattern("EEEE")).uppercase(),
                        style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary,
                    )
                    Text(day.format(DateTimeFormatter.ofPattern("MMMM d")), style = MaterialTheme.typography.headlineSmall)
                }
                IconButton(onClick = onClose) { Icon(Icons.Rounded.Close, "Close day") }
            }
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(top = 8.dp)) {
                if (events.isEmpty()) {
                    Text(
                        "Nothing scheduled", color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                    )
                }
                events.forEach { e ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onOpenEvent(e) }.padding(horizontal = 20.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.width(4.dp).height(34.dp).clip(RoundedCornerShape(2.dp)).background(Color(e.color)))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(e.title.ifBlank { "(No title)" }, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOf(eventTimeLabel(e), e.location).filter { it.isNotBlank() }.joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
            if (canCreate) {
                TextButton(onClick = onNewEvent, modifier = Modifier.padding(start = 8.dp, top = 4.dp)) {
                    Icon(Icons.Rounded.Add, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("New event")
                }
            }
        }
    }
}
