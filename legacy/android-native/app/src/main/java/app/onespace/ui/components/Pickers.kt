package app.onespace.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items as rowItems
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

private val EmojiGroups = linkedMapOf(
    "Smileys" to "😀 😄 😊 🥰 😎 🤓 🥳 😴 🤔 😌 🙌 👋 👍 🙏 💪 ✌️ 👀 🧠",
    "Home" to "🏡 🏠 🛋️ 🛏️ 🚿 🛁 🚪 🪟 🧹 🧺 🧽 🔧 🔨 🪛 🪚 🧰 💡 🔌 🔋 🧯 🌡️ 🪴 🌳 🌷",
    "Plans" to "📅 🗓️ ⏰ ⏳ 📌 📍 ✅ ☑️ 📝 📒 📓 📔 📚 📖 🗂️ 📁 📎 ✏️ 🖊️ 🖋️ 🗒️ 📋 🔖 🏷️",
    "Events" to "🎉 🎂 🎁 🎄 🎃 🎆 💍 💒 👶 🎓 🏖️ ✈️ 🚗 🏕️ 🎟️ 🎬 🎵 🎮 ⚽ 🏀 🏈 🎾 🏁 🏆",
    "Nature" to "☀️ 🌤️ 🌧️ ❄️ 🌈 🌙 ⭐ 🔥 💧 🌊 🍂 🍁 🌸 🌻 🌵 🍀 🐶 🐱 🐟 🦋 🐝 🐞 🦊 🐻",
    "Food" to "☕ 🍵 🍕 🍔 🌮 🍣 🍜 🥗 🍎 🍓 🥑 🥐 🍰 🍪 🍫 🍷 🍺 🥂 🧁 🍿",
    "Symbols" to "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 ✨ 💫 ⚡ 💎 🔑 🔒 💰 💳 📈 🎯 🚀 🧭 🧩 ♻️ ⚙️ 🛠️",
    "Colors" to "🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟦 🔷 📕 📗 📘 📙",
)

@Composable
fun EmojiPickerSheet(onDismiss: () -> Unit, onPick: (String?) -> Unit, allowRemove: Boolean = true) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = false)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state) {
        LazyVerticalGrid(
            columns = GridCells.Adaptive(48.dp),
            modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp).padding(horizontal = 12.dp),
        ) {
            if (allowRemove) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = { onPick(null) }) { Text("Remove icon") }
                    }
                }
            }
            EmojiGroups.forEach { (group, list) ->
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        group, style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 4.dp),
                    )
                }
                items(list.split(' ').filter { it.isNotBlank() }) { e -> EmojiCell(e, onPick) }
            }
            item(span = { GridItemSpan(maxLineSpan) }) { VSpace(32) }
        }
    }
}

/** One emoji in the picker. Tap to pick it; hold it to choose another color, if it has any. */
@Composable
private fun EmojiCell(e: String, onPick: (String?) -> Unit) {
    val variants = remember(e) { emojiVariants(e) }
    var open by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    Box(
        Modifier.aspectRatio(1f).clip(RoundedCornerShape(12.dp)).combinedClickable(
            onClick = { onPick(e) },
            onLongClick = if (variants.isEmpty()) null else ({ haptics.performHapticFeedback(HapticFeedbackType.LongPress); open = true }),
            onLongClickLabel = if (variants.isEmpty()) null else "Choose a color",
        ),
        contentAlignment = Alignment.Center,
    ) {
        Text(e, fontSize = 26.sp)
        // A small corner mark, like the keyboard's, says this one comes in other colors.
        if (variants.isNotEmpty()) Box(
            Modifier.align(Alignment.BottomEnd).padding(5.dp).size(5.dp)
                .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f), CircleShape)
        )
        if (open) {
            val density = LocalDensity.current
            Popup(
                alignment = Alignment.TopCenter,
                offset = with(density) { IntOffset(0, -64.dp.roundToPx()) },
                onDismissRequest = { open = false },
                properties = PopupProperties(focusable = true),
            ) {
                Surface(shape = RoundedCornerShape(16.dp), tonalElevation = 6.dp, shadowElevation = 8.dp) {
                    LazyRow(Modifier.padding(4.dp).widthIn(max = 340.dp)) {
                        rowItems(variants) { v ->
                            Box(
                                Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).clickable { open = false; onPick(v) },
                                contentAlignment = Alignment.Center,
                            ) { Text(v, fontSize = 26.sp) }
                        }
                    }
                }
            }
        }
    }
}

/** Date picker that works in local dates; returns epoch millis at local midnight. */
@Composable
fun DatePickerModal(initial: LocalDate, onDismiss: () -> Unit, onPick: (LocalDate) -> Unit) {
    val state = rememberDatePickerState(
        initialSelectedDateMillis = initial.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli(),
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis?.let {
                    onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate())
                }
                onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) { DatePicker(state = state) }
}

@Composable
fun TimePickerModal(hour: Int, minute: Int, onDismiss: () -> Unit, onPick: (Int, Int) -> Unit) {
    val state = rememberTimePickerState(initialHour = hour, initialMinute = minute)
    BasicAlertDialog(onDismissRequest = onDismiss) {
        Surface(shape = MaterialTheme.shapes.extraLarge, tonalElevation = 6.dp) {
            Column(Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    "Select time", style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 20.dp),
                )
                TimePicker(state = state)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onDismiss) { Text("Cancel") }
                    TextButton(onClick = { onPick(state.hour, state.minute); onDismiss() }) { Text("OK") }
                }
            }
        }
    }
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    destructive: Boolean = true,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = {
            TextButton(onClick = { onConfirm(); onDismiss() }) {
                Text(
                    confirmLabel, fontWeight = FontWeight.SemiBold,
                    color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                )
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
