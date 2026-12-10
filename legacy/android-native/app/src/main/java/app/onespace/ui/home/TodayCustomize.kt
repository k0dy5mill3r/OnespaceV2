package app.onespace.ui.home

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Notes
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.DragHandle
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material.icons.rounded.WbSunny
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import app.onespace.data.prefs.DefaultTodayLayout
import app.onespace.data.prefs.TodaySection
import app.onespace.data.prefs.TodaySlot
import kotlin.math.roundToInt

val TodaySection.icon: ImageVector
    get() = when (this) {
        TodaySection.WEATHER -> Icons.Rounded.WbSunny
        TodaySection.QUICK_ACTIONS -> Icons.Rounded.Bolt
        TodaySection.PINNED_NOTES -> Icons.Rounded.PushPin
        TodaySection.SCHEDULE -> Icons.Rounded.CalendarMonth
        TodaySection.REMINDERS -> Icons.Rounded.TaskAlt
        TodaySection.COUNTDOWNS -> Icons.Rounded.Event
        TodaySection.UPKEEP -> Icons.Rounded.Build
        TodaySection.RECENT_NOTES -> Icons.AutoMirrored.Rounded.Notes
    }

/** Moves the slot at [from] to [to], keeping everything else in order. */
fun List<TodaySlot>.moved(from: Int, to: Int): List<TodaySlot> {
    if (from !in indices || to !in indices || from == to) return this
    return toMutableList().apply { add(to, removeAt(from)) }
}

private val ROW_HEIGHT = 68.dp

/**
 * Turn Today's sections on or off and drag them into any order. Changes apply as you make them,
 * so the screen behind updates live.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomizeTodaySheet(
    layout: List<TodaySlot>,
    weatherOff: Boolean,
    onChange: (List<TodaySlot>) -> Unit,
    onShowWeather: () -> Unit,
    onDismiss: () -> Unit,
) {
    val slots = remember { mutableStateListOf<TodaySlot>().apply { addAll(layout) } }
    var dragging by remember { mutableStateOf<TodaySection?>(null) }
    var dragY by remember { mutableFloatStateOf(0f) }
    val rowPx = with(LocalDensity.current) { ROW_HEIGHT.toPx() }
    val haptics = LocalHapticFeedback.current

    fun commit() = onChange(slots.toList())
    fun close() { commit(); onDismiss() }

    ModalBottomSheet(onDismissRequest = ::close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().verticalScroll(rememberScrollState(), enabled = dragging == null)) {
            Row(Modifier.padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Customize Today", style = MaterialTheme.typography.titleLarge)
                    Text(
                        "Switch sections on or off. Drag the handle to reorder.",
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                TextButton(onClick = ::close) { Text("Done") }
            }
            Spacer(Modifier.height(12.dp))
            Box(Modifier.fillMaxWidth().height(ROW_HEIGHT * slots.size)) {
                slots.forEachIndexed { index, slot ->
                    // Keyed by section so a row keeps its gesture and animation while the list reorders under it.
                    key(slot.section) {
                        val isDragged = dragging == slot.section
                        val anim = remember { Animatable(index * rowPx) }
                        var releasedAt by remember { mutableStateOf<Float?>(null) }
                        LaunchedEffect(index, isDragged) {
                            if (isDragged) return@LaunchedEffect
                            releasedAt?.let { anim.snapTo(it); releasedAt = null }
                            anim.animateTo(index * rowPx, spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow))
                        }
                        val y = if (isDragged) dragY else anim.value
                        val on = slot.visible && !(slot.section == TodaySection.WEATHER && weatherOff)
                        Surface(
                            color = if (isDragged) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surfaceContainerLow,
                            modifier = Modifier
                                .zIndex(if (isDragged) 1f else 0f)
                                .offset { IntOffset(0, y.roundToInt()) }
                                .fillMaxWidth().height(ROW_HEIGHT)
                                .padding(horizontal = 12.dp, vertical = 3.dp)
                                .graphicsLayer { if (isDragged) { scaleX = 1.02f; scaleY = 1.02f } }
                                .then(if (isDragged) Modifier.shadow(10.dp, RoundedCornerShape(18.dp)) else Modifier)
                                .clip(RoundedCornerShape(18.dp)),
                        ) {
                            Row(Modifier.padding(start = 4.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    Modifier.size(48.dp).pointerInput(Unit) {
                                        detectDragGestures(
                                            onDragStart = {
                                                dragY = slots.indexOfFirst { it.section == slot.section } * rowPx
                                                dragging = slot.section
                                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                            },
                                            onDragEnd = { releasedAt = dragY; dragging = null; commit() },
                                            onDragCancel = { releasedAt = dragY; dragging = null; commit() },
                                        ) { change, amount ->
                                            change.consume()
                                            dragY = (dragY + amount.y).coerceIn(0f, slots.lastIndex * rowPx)
                                            val from = slots.indexOfFirst { it.section == slot.section }
                                            val to = (dragY / rowPx).roundToInt().coerceIn(0, slots.lastIndex)
                                            if (to != from) {
                                                slots.add(to, slots.removeAt(from))
                                                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                            }
                                        }
                                    },
                                    contentAlignment = Alignment.Center,
                                ) { Icon(Icons.Rounded.DragHandle, "Drag to reorder ${slot.section.label}", tint = MaterialTheme.colorScheme.onSurfaceVariant) }
                                Box(
                                    Modifier.size(36.dp).clip(RoundedCornerShape(11.dp))
                                        .background(if (on) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHighest),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(
                                        slot.section.icon, null, Modifier.size(20.dp),
                                        tint = if (on) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Spacer(Modifier.width(14.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(slot.section.label, style = MaterialTheme.typography.titleSmall,
                                        color = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(slot.section.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                                }
                                Switch(on, { checked ->
                                    val i = slots.indexOfFirst { it.section == slot.section }
                                    slots[i] = slots[i].copy(visible = checked)
                                    if (checked && slot.section == TodaySection.WEATHER && weatherOff) onShowWeather()
                                    commit()
                                })
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(
                    enabled = slots.toList() != DefaultTodayLayout,
                    onClick = { slots.clear(); slots.addAll(DefaultTodayLayout); commit() },
                ) { Text("Reset to default") }
            }
        }
    }
}
