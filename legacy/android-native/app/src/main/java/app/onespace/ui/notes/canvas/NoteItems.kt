package app.onespace.ui.notes.canvas

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.WrapText
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DragIndicator
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.math.roundToInt

@Serializable
enum class ItemKind { TEXT, IMAGE }

/**
 * Something placed freely on a note, OneNote style: a text box or a picture. Positions and sizes
 * are in dp from the top-left of the page, the same space as the handwriting.
 */
@Serializable
data class NoteItem(
    val id: String,
    val kind: ItemKind,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float = 0f,
    val text: String = "",
    val file: String = "",
)

/**
 * Spreads out pictures that sit exactly on top of each other (an early OneNote import put every
 * picture in a box at the box's top), one under another in their original order.
 */
fun unstackImages(list: List<NoteItem>): List<NoteItem> {
    val groups = list.filter { it.kind == ItemKind.IMAGE }.groupBy { it.x to it.y }.filterValues { it.size > 1 }
    if (groups.isEmpty()) return list
    val moved = mutableMapOf<String, Float>()
    groups.values.forEach { g ->
        var y = g.first().y
        g.forEach { item -> moved[item.id] = y; y += item.h + 12f }
    }
    return list.map { item -> moved[item.id]?.let { item.copy(y = it) } ?: item }
}

@Serializable
data class NoteItems(val version: Int = 1, val items: List<NoteItem> = emptyList())

private val json = Json { ignoreUnknownKeys = true }

fun decodeItems(data: String): List<NoteItem> =
    if (data.isBlank()) emptyList() else runCatching { json.decodeFromString(NoteItems.serializer(), data).items }.getOrElse { emptyList() }

fun encodeItems(items: List<NoteItem>): String =
    if (items.isEmpty()) "" else json.encodeToString(NoteItems.serializer(), NoteItems(items = items))

/** Image files referenced by a page's serialized items. */
fun imageFilesIn(data: String): List<String> = decodeItems(data).filter { it.kind == ItemKind.IMAGE }.map { it.file }

/** Approximate space the top bar of a focused text box takes above it, in dp. */
private const val HANDLE_SPACE = 30f

/** Live text boxes and pictures on one note. */
class NoteItemsState(private val onChanged: () -> Unit, private val onRemoved: (NoteItem) -> Unit) {
    val items = mutableStateListOf<NoteItem>()
    /** The picture showing move/resize handles, if any. */
    var selected by mutableStateOf<String?>(null)
    /** A text box that should take keyboard focus as soon as it appears. */
    var focusRequest by mutableStateOf<String?>(null)
    /** Measured heights of text boxes, in dp. */
    val heights = mutableStateMapOf<String, Float>()

    fun load(list: List<NoteItem>) { items.clear(); items.addAll(list) }
    fun snapshot(): List<NoteItem> = items.toList()

    val bottom: Float get() = items.maxOfOrNull { it.y + (if (it.kind == ItemKind.TEXT) heights[it.id] ?: 48f else it.h) } ?: 0f
    val right: Float get() = items.maxOfOrNull { it.x + it.w } ?: 0f

    fun add(item: NoteItem, focus: Boolean = false) {
        items.add(item)
        if (focus) focusRequest = item.id
        if (item.kind == ItemKind.IMAGE) selected = item.id
        onChanged()
    }

    fun update(id: String, save: Boolean = true, change: (NoteItem) -> NoteItem) {
        val i = items.indexOfFirst { it.id == id }
        if (i < 0) return
        items[i] = change(items[i])
        if (save) onChanged()
    }

    fun commit() = onChanged()

    fun remove(id: String) {
        val item = items.firstOrNull { it.id == id } ?: return
        items.remove(item)
        heights.remove(id)
        if (selected == id) selected = null
        onChanged()
        onRemoved(item)
    }

    fun rectOf(item: NoteItem): Rect = when (item.kind) {
        // Margins cover the handles that sit just outside each item.
        ItemKind.TEXT -> Rect(item.x - 4, item.y - HANDLE_SPACE, item.x + item.w + 24, item.y + (heights[item.id] ?: 48f) + 4)
        ItemKind.IMAGE -> Rect(item.x - 28, item.y - 28, item.x + item.w + 28, item.y + item.h + 28)
    }

    /** The topmost item under [p] (page dp), if any. */
    fun hit(p: Offset): NoteItem? = items.lastOrNull { rectOf(it).contains(p) }

    /** Called for every touch on the page so a tap elsewhere puts a selected picture down. */
    fun onPageDown(p: Offset) {
        val sel = selected?.let { id -> items.firstOrNull { it.id == id } } ?: return
        if (!rectOf(sel).contains(p)) selected = null
    }
}

/**
 * Draws and edits the items of a note. Place inside the scrolling page, above the typed blocks and
 * below the ink, so handwriting can go over pictures.
 */
@Composable
fun NoteItemsLayer(
    state: NoteItemsState,
    pageWidth: Float,
    imageFile: (String) -> File,
    textEditable: Boolean,
    imagesEditable: Boolean,
    onPutInText: ((NoteItem) -> Unit)? = null,
) {
    state.items.forEach { item ->
        androidx.compose.runtime.key(item.id) {
            when (item.kind) {
                ItemKind.TEXT -> TextItem(item, state, pageWidth, textEditable)
                ItemKind.IMAGE -> ImageItem(item, state, pageWidth, imageFile(item.file), imagesEditable, onPutInText)
            }
        }
    }
}

private fun Modifier.at(item: NoteItem, density: Float) =
    offset { IntOffset((item.x * density).roundToInt(), (item.y * density).roundToInt()) }

@Composable
private fun TextItem(item: NoteItem, state: NoteItemsState, pageWidth: Float, editable: Boolean) {
    val density = LocalDensity.current.density
    var value by remember(item.id) { mutableStateOf(TextFieldValue(item.text)) }
    var focused by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val current by rememberUpdatedState(item)
    LaunchedEffect(state.focusRequest) {
        if (state.focusRequest == item.id) { runCatching { focus.requestFocus() }; state.focusRequest = null }
    }
    Box(Modifier.at(item, density).width(item.w.dp)) {
        BasicTextField(
            value = value,
            onValueChange = { v -> value = v; if (v.text != current.text) state.update(item.id) { it.copy(text = v.text) } },
            enabled = editable,
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth()
                .focusRequester(focus)
                .onFocusChanged {
                    focused = it.isFocused
                    if (!it.isFocused && value.text.isBlank()) state.remove(item.id)
                }
                .onSizeChanged { state.heights[item.id] = it.height / density }
                .border(
                    1.dp,
                    if (focused) MaterialTheme.colorScheme.primary.copy(alpha = 0.6f)
                    else MaterialTheme.colorScheme.outlineVariant.copy(alpha = if (editable) 0.35f else 0f),
                    RoundedCornerShape(6.dp),
                )
                .padding(horizontal = 8.dp, vertical = 6.dp),
        )
        if (focused) {
            // OneNote-style container bar: drag to move, × to remove, corner to resize.
            Row(
                Modifier.offset(y = (-26).dp).fillMaxWidth().height(24.dp)
                    .clip(RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                    .pointerInput(item.id) {
                        detectDragGestures(onDragEnd = { state.commit() }) { change, drag ->
                            change.consume()
                            state.update(item.id, save = false) {
                                it.copy(
                                    x = (it.x + drag.x / density).coerceIn(0f, (pageWidth - 60f).coerceAtLeast(0f)),
                                    y = (it.y + drag.y / density).coerceAtLeast(0f),
                                )
                            }
                        }
                    },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Rounded.DragIndicator, "Move text box", Modifier.padding(start = 4.dp).size(18.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Box(Modifier.weight(1f))
                Icon(
                    Icons.Rounded.Close, "Delete text box",
                    Modifier.padding(end = 2.dp).size(20.dp).clip(CircleShape).clickable { state.remove(item.id) },
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Box(
                Modifier.align(Alignment.CenterEnd).offset(x = 10.dp).size(20.dp).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary)
                    .pointerInput(item.id) {
                        detectDragGestures(onDragEnd = { state.commit() }) { change, drag ->
                            change.consume()
                            state.update(item.id, save = false) {
                                it.copy(w = (it.w + drag.x / density).coerceIn(80f, (pageWidth - it.x).coerceAtLeast(80f)))
                            }
                        }
                    },
            )
        }
    }
}

@Composable
private fun ImageItem(item: NoteItem, state: NoteItemsState, pageWidth: Float, file: File, editable: Boolean, onPutInText: ((NoteItem) -> Unit)?) {
    val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
    val density = LocalDensity.current.density
    val selected = editable && state.selected == item.id
    val targetPx = (item.w * density).roundToInt().coerceAtLeast(1)
    val bitmap by produceState<ImageBitmap?>(null, file, targetPx / 256) { value = loadBitmap(file, targetPx) }
    Box(
        Modifier.at(item, density).size(item.w.dp, item.h.dp)
            .pointerInput(item.id, editable) {
                if (editable) detectTapGestures(onTap = { state.selected = item.id })
            }
            .then(
                if (selected) Modifier.pointerInput(item.id) {
                    detectDragGestures(onDragEnd = {
                        // On release, line up with the margin or another item's edge (or an 8 dp grid).
                        state.update(item.id, save = false) { cur ->
                            snapPicture(cur, state.items.filter { it.id != cur.id }, pageWidth).also {
                                if (it.x != cur.x || it.y != cur.y) haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.TextHandleMove)
                            }
                        }
                        state.commit()
                    }) { change, drag ->
                        change.consume()
                        state.update(item.id, save = false) {
                            it.copy(
                                x = (it.x + drag.x / density).coerceIn(-it.w / 2, pageWidth - it.w / 2),
                                y = (it.y + drag.y / density).coerceAtLeast(0f),
                            )
                        }
                    }
                } else Modifier
            ),
    ) {
        val img = bitmap
        if (img != null) {
            Image(img, null, Modifier.fillMaxSize().clip(RoundedCornerShape(6.dp)), contentScale = ContentScale.Crop)
        } else {
            Box(Modifier.fillMaxSize().clip(RoundedCornerShape(6.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh))
        }
        if (selected) {
            Box(Modifier.fillMaxSize().border(2.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(6.dp)))
            Box(
                Modifier.align(Alignment.TopEnd).offset(10.dp, (-10).dp).size(28.dp).shadow(3.dp, CircleShape).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface).clickable { state.remove(item.id) },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Rounded.Close, "Delete picture", Modifier.size(18.dp)) }
            if (onPutInText != null) Box(
                Modifier.align(Alignment.TopStart).offset((-10).dp, (-10).dp).size(28.dp).shadow(3.dp, CircleShape).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surface).clickable { onPutInText(item) },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.AutoMirrored.Rounded.WrapText, "Put in line with text", Modifier.size(18.dp)) }
            Box(
                Modifier.align(Alignment.BottomEnd).offset(10.dp, 10.dp).size(28.dp).shadow(3.dp, CircleShape).clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary)
                    .pointerInput(item.id) {
                        detectDragGestures(onDragEnd = { state.commit() }) { change, drag ->
                            change.consume()
                            state.update(item.id, save = false) {
                                val aspect = if (it.w > 0) it.h / it.w else 1f
                                val w = (it.w + drag.x / density).coerceIn(48f, pageWidth.coerceAtLeast(48f))
                                it.copy(w = w, h = w * aspect)
                            }
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Rounded.OpenInFull, "Resize picture", Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onPrimary)
            }
        }
    }
}

private suspend fun loadBitmap(file: File, targetWidthPx: Int): ImageBitmap? = withContext(Dispatchers.IO) {
    runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0) return@runCatching null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= targetWidthPx) sample *= 2
        BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
    }.getOrNull()
}

/**
 * Where a dropped picture settles: its left or right edge lines up with the page margin or another
 * item's edge when within [reach] dp, its top or bottom with another item's (or just below it), and
 * otherwise it rounds to an 8 dp grid.
 */
fun snapPicture(item: NoteItem, others: List<NoteItem>, pageWidth: Float, reach: Float = 12f): NoteItem {
    fun near(value: Float, targets: List<Float>) = targets.minByOrNull { kotlin.math.abs(it - value) }?.takeIf { kotlin.math.abs(it - value) <= reach }
    val boxes = others.filter { it.kind == ItemKind.IMAGE }
    val lefts = listOf(24f) + others.map { it.x } + boxes.map { it.x + it.w + 12f }
    val rights = listOf(pageWidth - 24f) + boxes.map { it.x + it.w }
    val tops = boxes.flatMap { listOf(it.y, it.y + it.h + 12f) }
    val bottoms = boxes.flatMap { listOf(it.y + it.h, it.y - 12f) }
    val x = near(item.x, lefts) ?: near(item.x + item.w, rights)?.minus(item.w) ?: (Math.round(item.x / 8f) * 8f)
    val y = near(item.y, tops) ?: near(item.y + item.h, bottoms)?.minus(item.h) ?: (Math.round(item.y / 8f) * 8f)
    return item.copy(x = x, y = y.coerceAtLeast(0f))
}
