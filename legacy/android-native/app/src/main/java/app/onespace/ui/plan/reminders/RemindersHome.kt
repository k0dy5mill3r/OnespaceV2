package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.RemindersViewModel
import app.onespace.ui.plan.SmartList
import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.projects.emoji
import app.onespace.ui.plan.projects.label

import app.onespace.ui.components.readableWidth
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.ReminderListEntity
import app.onespace.ui.components.AccentPicker
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.theme.accentColor
import java.time.LocalDate
import java.time.format.DateTimeFormatter

// ---------------------------------------------------------------- Labels

internal val SmartList.icon: ImageVector
    get() = when (this) {
        SmartList.TODAY -> Icons.Rounded.WbSunny
        SmartList.SCHEDULED -> Icons.Rounded.CalendarMonth
        SmartList.FLAGGED -> Icons.Rounded.Flag
        SmartList.ALL -> Icons.Rounded.Inbox
        SmartList.DONE -> Icons.Rounded.CheckCircle
    }

internal val SmartList.accent: Int
    get() = when (this) {
        SmartList.TODAY -> 2
        SmartList.SCHEDULED -> 1
        SmartList.FLAGGED -> 1
        SmartList.ALL -> 7
        SmartList.DONE -> 3
    }

// ---------------------------------------------------------------- Home (inside the Plan tab)

@Composable
fun RemindersHome(
    vm: RemindersViewModel,
    onOpenSmart: (SmartList) -> Unit,
    onOpenList: (String) -> Unit,
    contentPadding: PaddingValues,
) {
    val data by vm.data.collectAsStateWithLifecycle()
    var newList by remember { mutableStateOf(false) }
    var editList by remember { mutableStateOf<ReminderListEntity?>(null) }
    if (!data.loaded) return
    val (doneToday, totalToday) = data.todayProgress()

    LazyColumn(Modifier.fillMaxSize().readableWidth(), contentPadding = contentPadding) {
        item(key = "today") {
            TodayTile(data.count(SmartList.TODAY), doneToday, totalToday, Modifier.padding(horizontal = 16.dp)) { onOpenSmart(SmartList.TODAY) }
        }
        item(key = "smart") {
            val tiles = listOf(SmartList.SCHEDULED, SmartList.FLAGGED, SmartList.ALL, SmartList.DONE)
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                tiles.chunked(2).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { s -> SmartTile(s, data.count(s), Modifier.weight(1f)) { onOpenSmart(s) } }
                    }
                }
            }
        }
        item(key = "lists-h") {
            app.onespace.ui.components.SectionHeader(
                "My lists", count = data.lists.size.takeIf { it > 0 }?.toString(),
                actionLabel = "New list", onAction = { newList = true },
            )
        }
        item(key = "lists") {
            Surface(
                shape = RoundedCornerShape(22.dp), color = MaterialTheme.colorScheme.surfaceContainerLow,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            ) {
                Column {
                    if (data.lists.isEmpty()) {
                        Text(
                            "Make lists for errands, groceries or anything else.", color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(20.dp),
                        )
                    }
                    data.lists.forEachIndexed { i, l ->
                        if (i > 0) HorizontalDivider(Modifier.padding(start = 68.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                        ListRow(l, data.countIn(l.id), onClick = { onOpenList(l.id) }, onLongClick = { editList = l })
                    }
                }
            }
        }
    }

    if (newList) ListDialog(null, onDismiss = { newList = false }, onDelete = {}) { t, e, c ->
        newList = false; vm.createList(t, e, c, onOpenList)
    }
    editList?.let { l ->
        ListDialog(l, onDismiss = { editList = null }, onDelete = { vm.deleteList(l.id); editList = null }) { t, e, c ->
            vm.saveList(l.copy(title = t, emoji = e, colorIndex = c)); editList = null
        }
    }
}

@Composable
private fun TodayTile(left: Int, done: Int, total: Int, modifier: Modifier, onClick: () -> Unit) {
    val color = accentColor(SmartList.TODAY.accent)
    val progress by animateFloatAsState(if (total == 0) 0f else done.toFloat() / total, label = "today")
    val date = LocalDate.now()
    Card(
        onClick = onClick, modifier = modifier.fillMaxWidth(), shape = RoundedCornerShape(26.dp),
        colors = CardDefaults.cardColors(containerColor = color.copy(alpha = 0.14f)),
    ) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(date.format(DateTimeFormatter.ofPattern("EEEE")).uppercase(), style = MaterialTheme.typography.labelMedium, color = color)
                Text("Today", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    when {
                        total == 0 -> "Nothing due. Enjoy it."
                        left == 0 -> "All done for today"
                        else -> "$left to go${if (done > 0) " · $done done" else ""}"
                    },
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Box(Modifier.size(64.dp), contentAlignment = Alignment.Center) {
                val track = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
                Canvas(Modifier.size(64.dp)) {
                    val sw = 7.dp.toPx()
                    val inset = sw / 2
                    drawArc(track, 0f, 360f, false, Offset(inset, inset), Size(size.width - sw, size.height - sw), style = Stroke(sw))
                    drawArc(color, -90f, 360f * progress, false, Offset(inset, inset), Size(size.width - sw, size.height - sw),
                        style = Stroke(sw, cap = StrokeCap.Round))
                }
                Text(if (total > 0 && left == 0) "✓" else "$left", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun SmartTile(s: SmartList, count: Int, modifier: Modifier, onClick: () -> Unit) {
    val color = accentColor(s.accent)
    Card(
        onClick = onClick, modifier = modifier.height(92.dp), shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.fillMaxSize().padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                app.onespace.ui.components.GlyphTile(color, 34.dp, s.icon)
                Spacer(Modifier.weight(1f))
                if (s != SmartList.DONE) Text("$count", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.weight(1f))
            Text(s.label, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ListRow(l: ReminderListEntity, count: Int, onClick: () -> Unit, onLongClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().combinedClickable(onClick = onClick, onLongClick = onLongClick).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ListBadge(l, 36)
        Spacer(Modifier.width(16.dp))
        Text(l.title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text("$count", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun ListBadge(l: ReminderListEntity?, size: Int) {
    val color = accentColor(l?.colorIndex ?: 7)
    // The Upkeep tile: a white glyph (or the list's emoji) on the list's color.
    app.onespace.ui.components.GlyphTile(color, size.dp, if (l?.emoji == null) Icons.AutoMirrored.Rounded.List else null, emoji = l?.emoji)
}

@Composable
private fun ListDialog(
    list: ReminderListEntity?,
    onDismiss: () -> Unit,
    onDelete: () -> Unit,
    onSave: (String, String?, Int) -> Unit,
) {
    var title by remember { mutableStateOf(list?.title ?: "") }
    var emoji by remember { mutableStateOf(list?.emoji) }
    var color by remember { mutableStateOf(list?.colorIndex ?: 4) }
    var picking by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (list == null) "New list" else "Edit list") },
        text = {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.clip(RoundedCornerShape(14.dp)).clickable { picking = true }) {
                        ListBadge(ReminderListEntity("", "", emoji, color, 0.0, 0), 52)
                    }
                    Spacer(Modifier.width(12.dp))
                    OutlinedTextField(title, { title = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.weight(1f))
                }
                Spacer(Modifier.height(16.dp))
                AccentPicker(color, { color = it })
                if (list != null) {
                    TextButton(onClick = { confirm = true }, modifier = Modifier.padding(top = 8.dp)) {
                        Text("Delete list", color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSave(title.trim().ifBlank { "List" }, emoji, color) }, enabled = title.isNotBlank()) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
    if (picking) EmojiPickerSheet(onDismiss = { picking = false }, onPick = { emoji = it; picking = false })
    if (confirm) ConfirmDialog(
        "Delete \"${list?.title}\"?", "Its reminders will be deleted too. Project tasks stay with their projects.", "Delete",
        onDismiss = { confirm = false }, onConfirm = onDelete,
    )
}

// ---------------------------------------------------------------- A list
