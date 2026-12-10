package app.onespace.ui.plan.projects

import app.onespace.ui.plan.MeterRow
import app.onespace.ui.plan.color
import app.onespace.ui.plan.isLate
import app.onespace.ui.plan.label
import app.onespace.ui.plan.rememberPhoto
import app.onespace.ui.plan.reminders.label
import app.onespace.ui.plan.shortLabel
import app.onespace.ui.plan.timelineLabel

import kotlin.math.roundToInt
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatMoney
import app.onespace.util.toLocalDate
import java.io.File

@Composable
fun HeroButton(icon: ImageVector, label: String, overPhoto: Boolean, onClick: () -> Unit) {
    IconButton(
        onClick = onClick,
        colors = if (overPhoto) IconButtonDefaults.iconButtonColors(containerColor = Color.Black.copy(alpha = 0.32f), contentColor = Color.White)
        else IconButtonDefaults.iconButtonColors(),
    ) { Icon(icon, label) }
}

/**
 * The top of a project, like a page's header in Notes: a plate in the project's color with its
 * emoji (and cover photo), name, where and when, its status, and a way to its page in Notes.
 */
@Composable
internal fun ProjectPlate(
    p: ProjectEntity,
    cover: File?,
    onStatus: (ProjectStatus) -> Unit,
    onEdit: () -> Unit,
    onOpenPage: (() -> Unit)?,
) {
    val accent = accentColor(p.colorIndex)
    var statusMenu by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(RoundedCornerShape(28.dp))
            .background(Brush.linearGradient(listOf(accent.copy(alpha = 0.22f), accent.copy(alpha = 0.06f))))
            .clickable(onClickLabel = "Edit details", onClick = onEdit)
            .padding(18.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ProjectIcon(p, 56.dp)
            Spacer(Modifier.weight(1f))
            if (cover != null) {
                val bmp = rememberPhoto(cover, 300)
                Box(Modifier.size(72.dp).clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
                    if (bmp != null) Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Text(
            p.title.ifBlank { "Untitled project" }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold,
            maxLines = 3, overflow = TextOverflow.Ellipsis,
        )
        val sub = listOfNotNull(p.area.takeIf { it.isNotBlank() }, p.timelineLabel())
        Text(
            sub.joinToString("  ·  ").ifBlank { "Tap to add a room, dates and a budget" },
            style = MaterialTheme.typography.bodyMedium,
            color = if (p.isLate()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box {
                // One status chip; tap it to change.
                Row(
                    Modifier.clip(CircleShape).background(p.status.color()).clickable(onClickLabel = "Change status") { statusMenu = true }
                        .padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(p.status.label(), style = MaterialTheme.typography.labelLarge, color = Color.White)
                    Icon(Icons.Rounded.ExpandMore, null, Modifier.size(18.dp), tint = Color.White)
                }
                DropdownMenu(statusMenu, { statusMenu = false }) {
                    ProjectStatus.entries.forEach { s ->
                        DropdownMenuItem(
                            text = { Text(s.label()) },
                            leadingIcon = { Box(Modifier.size(12.dp).clip(CircleShape).background(s.color())) },
                            onClick = { statusMenu = false; onStatus(s) },
                        )
                    }
                }
            }
            if (onOpenPage != null) {
                Row(
                    Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surface.copy(alpha = 0.7f))
                        .clickable(onClickLabel = "Open its page in Notes", onClick = onOpenPage)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.AutoMirrored.Rounded.StickyNote2, null, Modifier.size(16.dp), tint = accent)
                    Spacer(Modifier.width(6.dp))
                    Text("Page in Notes", style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

/** The project's facts in one card, in the same order as its page in Notes. Tap to edit. */
@Composable
internal fun OverviewCard(
    p: ProjectEntity,
    tasksDone: Int,
    tasksTotal: Int,
    spent: Long,
    accent: Color,
    onEdit: () -> Unit,
    onMarkDone: (() -> Unit)?,
) {
    Card(
        onClick = onEdit, shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            if (tasksTotal > 0) {
                val share by animateFloatAsState(tasksDone / tasksTotal.toFloat(), label = "tasks")
                MeterRow(null, "Tasks: $tasksDone of $tasksTotal done", share, accent, trailing = "${(share * 100).roundToInt()}%", trailingColor = accent)
            }
            val budget = p.budgetCents
            if (budget != null && budget > 0) {
                val over = spent > budget
                MeterRow(
                    null, "Budget: ${formatMoney(spent)} of ${formatMoney(budget)}", (spent / budget.toFloat()).coerceIn(0f, 1f),
                    if (over) MaterialTheme.colorScheme.error else accentColor(3),
                    trailing = if (over) "${formatMoney(spent - budget)} over" else "${formatMoney(budget - spent)} left",
                    trailingColor = if (over) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (tasksTotal > 0 || (budget != null && budget > 0)) Spacer(Modifier.height(6.dp))
            FactRow("Area", p.area.ifBlank { null })
            FactRow("Start", p.startDate?.toLocalDate()?.shortLabel())
            FactRow("Target", p.targetDate?.toLocalDate()?.shortLabel(), warn = p.isLate())
            p.completedAt?.let { FactRow("Finished", it.toLocalDate().shortLabel()) }
            if (budget == null || budget == 0L) FactRow("Spent", if (spent > 0) formatMoney(spent) else null, empty = "Set a budget")
            if (p.description.isNotBlank()) {
                HorizontalDivider(Modifier.padding(vertical = 10.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                Text(p.description, style = MaterialTheme.typography.bodyLarge)
            }
            if (onMarkDone != null) {
                TextButton(onClick = onMarkDone, contentPadding = PaddingValues(0.dp)) { Text("All tasks done. Mark the project done") }
            }
        }
    }
}

/** "Label    value" on one line; an empty value shows [empty] faintly so it's clear what's missing. */
@Composable
fun FactRow(label: String, value: String?, warn: Boolean = false, empty: String = "Not set") {
    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(88.dp))
        Text(
            value ?: empty, style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (value != null) FontWeight.Medium else null,
            color = when {
                value == null -> MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f)
                warn -> MaterialTheme.colorScheme.error
                else -> MaterialTheme.colorScheme.onSurface
            },
        )
    }
}

@Composable
fun Header(title: String, count: String?, accent: Color, actionLabel: String? = null, onAction: (() -> Unit)? = null) =
    app.onespace.ui.components.SectionHeader(title, count = count, accent = accent, actionLabel = actionLabel, onAction = onAction)
