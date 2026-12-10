package app.onespace.ui.countdown

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.data.db.CountdownEntity
import app.onespace.data.db.Repeat
import app.onespace.data.holidays.Holiday
import app.onespace.data.holidays.SuggestionCategory
import app.onespace.data.holidays.upcomingHolidays
import app.onespace.ui.theme.accentColor
import app.onespace.util.newId
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** A suggestion in the sheet. */
private data class Suggestion(val day: Holiday) {
    val key get() = "${day.id}:${day.date}"
}

private sealed interface Filter {
    data object All : Filter
    data class Category(val category: SuggestionCategory) : Filter
}

private val CardDate = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy")
private val MonthHeader = DateTimeFormatter.ofPattern("LLLL yyyy")

/**
 * Ready-made countdowns: holidays, faith and cultural days, seasons, sports, shopping and fun days.
 * Tick as many as you like and add them at once.
 */
@Composable
fun CountdownSuggestionsSheet(existing: List<CountdownEntity>, onDismiss: () -> Unit, onAdd: (List<CountdownEntity>) -> Unit) {
    val zone = ZoneId.systemDefault()
    val today = remember { LocalDate.now(zone) }
    val us = remember { java.util.Locale.getDefault().country.let { it == "US" || it.isBlank() } }
    val builtIn = remember { upcomingHolidays(today, us, categories = SuggestionCategory.entries.toSet()).map { Suggestion(it) } }
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val added = remember(existing) { existing.map { it.title.trim().lowercase() }.toSet() }
    var filter by remember { mutableStateOf<Filter>(Filter.All) }
    var picked by remember { mutableStateOf(emptyMap<String, Suggestion>()) }

    val shown = when (val f = filter) {
        Filter.All -> builtIn
        is Filter.Category -> builtIn.filter { it.day.category == f.category }
    }

    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Suggestions", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                IconButton(onClick = onDismiss) { Icon(Icons.Rounded.Close, "Close") }
            }
            Row(
                Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(filter == Filter.All, { filter = Filter.All }, { Text("All") })
                SuggestionCategory.entries.filter { cat -> builtIn.any { it.day.category == cat } }.forEach { cat ->
                    FilterChip(filter == Filter.Category(cat), { filter = Filter.Category(cat) }, { Text(cat.label) })
                }
            }
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
                var month: String? = null
                shown.forEach { s ->
                    val m = s.day.date.format(MonthHeader)
                    if (m != month) {
                        month = m
                        item(key = "m-$m") {
                            Text(
                                m, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(start = 8.dp, top = 16.dp, bottom = 8.dp),
                            )
                        }
                    }
                    item(key = s.key) {
                        val isAdded = s.day.name.lowercase() in added
                        SuggestionCard(
                            s, today, selected = s.key in picked, added = isAdded,
                            onToggle = { picked = if (s.key in picked) picked - s.key else picked + (s.key to s) },
                        )
                    }
                }
            }
            Surface(tonalElevation = 3.dp) {
                Button(
                    enabled = picked.isNotEmpty(),
                    onClick = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
                        val now = System.currentTimeMillis()
                        onAdd(picked.values.sortedBy { it.day.date }.map { s ->
                            val d = s.day
                            CountdownEntity(
                                id = newId(), title = d.name, emoji = d.emoji, colorIndex = d.color,
                                targetAt = d.date.atStartOfDay(zone).toInstant().toEpochMilli(), allDay = true,
                                repeat = Repeat.YEARLY,
                                notes = d.note.orEmpty(), remindMinutesBefore = 24 * 60, pinned = false, createdAt = now,
                                holiday = d.id,
                            )
                        })
                    },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).navigationBarsPadding().height(52.dp),
                ) {
                    Text(
                        when (picked.size) { 0 -> "Pick the days to count down to"; 1 -> "Add 1 countdown"; else -> "Add ${picked.size} countdowns" },
                        style = MaterialTheme.typography.titleMedium,
                    )
                }
            }
        }
    }
}

@Composable
private fun SuggestionCard(s: Suggestion, today: LocalDate, selected: Boolean, added: Boolean, onToggle: () -> Unit) {
    val d = s.day
    val accent = accentColor(d.color)
    val days = ChronoUnit.DAYS.between(today, d.date)
    val ring by animateColorAsState(if (selected) MaterialTheme.colorScheme.onSurface else Color.Transparent, label = "ring")
    Row(
        Modifier.fillMaxWidth().padding(vertical = 5.dp).clip(RoundedCornerShape(22.dp))
            .clickable(enabled = !added, onClick = onToggle),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (selected || added) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked,
            if (added) "Already added" else if (selected) "Selected" else "Not selected",
            tint = if (selected) accent else MaterialTheme.colorScheme.outline,
            modifier = Modifier.padding(end = 10.dp).size(26.dp),
        )
        Row(
            Modifier.weight(1f).height(IntrinsicSize.Min).heightIn(min = 76.dp).clip(RoundedCornerShape(20.dp)).background(accent)
                .border(2.dp, ring, RoundedCornerShape(20.dp)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.padding(start = 12.dp).size(44.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) {
                Text(d.emoji, fontSize = 24.sp)
            }
            Column(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 10.dp)) {
                Text(d.label, color = Color.White, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    d.date.format(CardDate) + when {
                        added -> " · added"
                        else -> " · every year"
                    },
                    color = Color.White.copy(alpha = 0.88f), style = MaterialTheme.typography.bodySmall,
                )
                d.note?.let { Text(it, color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.labelSmall, maxLines = 2) }
            }
            Column(
                Modifier.widthIn(min = 76.dp).fillMaxHeight().background(Color.Black.copy(alpha = 0.12f)).padding(horizontal = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
            ) {
                Text("$days", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 26.sp)
                Text(if (days == 1L) "day" else "days", color = Color.White.copy(alpha = 0.9f), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
