package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.rememberPhoto
import app.onespace.ui.plan.reminders.label
import app.onespace.ui.plan.shortLabel

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material.icons.rounded.Check
import androidx.compose.foundation.combinedClickable
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ProjectPhotoEntity
import app.onespace.ui.components.ConfirmDialog
import app.onespace.util.toLocalDate
import java.io.File

@Composable
internal fun PhotosSection(
    photos: List<ProjectPhotoEntity>,
    filter: PhotoKind?,
    onFilter: (PhotoKind?) -> Unit,
    file: (String) -> File,
    onOpen: (ProjectPhotoEntity) -> Unit,
    onCamera: () -> Unit,
    onGallery: () -> Unit,
    onOtherApps: () -> Unit,
    onTag: (ProjectPhotoEntity, PhotoKind) -> Unit,
) {
    Column {
        val before = photos.firstOrNull { it.kind == PhotoKind.BEFORE }
        val after = photos.lastOrNull { it.kind == PhotoKind.AFTER }
        if (before != null && after != null && filter == null) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 10.dp).clip(RoundedCornerShape(20.dp)),
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                listOf(before, after).forEach { ph ->
                    Box(Modifier.weight(1f).aspectRatio(0.8f).clickable { onOpen(ph) }) {
                        val bmp = rememberPhoto(file(ph.file), 700)
                        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHighest))
                        if (bmp != null) Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                        PhotoTagPill(ph.kind, Modifier.align(Alignment.BottomStart).padding(10.dp), large = true)
                    }
                }
            }
        }
        // Filters only for the kinds this project has, and only when there's more than one to pick from.
        val kinds = TAG_CHOICES.filter { k -> photos.any { it.kind == k } }
        if (filter != null && filter !in kinds) LaunchedEffect(filter) { onFilter(null) }
        if (kinds.size > 1 || kinds.any { it != PhotoKind.NONE }) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(filter == null, { onFilter(null) }, label = { Text("All ${photos.size}") })
                kinds.forEach { k ->
                    val n = photos.count { it.kind == k }
                    TagChip(k, filter == k, { onFilter(if (filter == k) null else k) }, "${k.label()} $n")
                }
            }
        }
        val shown = photos.filter { filter == null || it.kind == filter }
        if (shown.isNotEmpty()) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                shown.chunked(3).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        row.forEach { ph ->
                            val bmp = rememberPhoto(file(ph.file), 400)
                            var tagMenu by remember { mutableStateOf(false) }
                            Box(
                                Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(12.dp))
                                    .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                                    .combinedClickable(onLongClickLabel = "Change tag", onClick = { onOpen(ph) }, onLongClick = { tagMenu = true }),
                            ) {
                                if (bmp != null) Image(bmp, ph.caption.ifBlank { null }, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                                PhotoTagPill(ph.kind, Modifier.align(Alignment.TopStart).padding(6.dp))
                                DropdownMenu(tagMenu, { tagMenu = false }) {
                                    TAG_CHOICES.forEach { k ->
                                        DropdownMenuItem(
                                            text = { Text(k.label()) },
                                            leadingIcon = { Box(Modifier.size(12.dp).clip(CircleShape).background(if (k == PhotoKind.NONE) Color.Transparent else k.tagColor())) },
                                            trailingIcon = if (ph.kind == k) { { Icon(Icons.Rounded.Check, null) } } else null,
                                            onClick = { tagMenu = false; onTag(ph, k) },
                                        )
                                    }
                                }
                            }
                        }
                        repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        } else {
            Text(
                "Snap a before photo now, progress as you go, and the after shot when it's done. Each photo gets a tag as you add it.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
            )
        }
        PhotoSourceButtons(
            onCamera = onCamera, onPicker = onGallery, onOtherApps = onOtherApps,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        )
    }
}

@Composable
internal fun PhotoViewer(
    photo: ProjectPhotoEntity,
    file: File,
    onDismiss: () -> Unit,
    onSave: (ProjectPhotoEntity) -> Unit,
    onDelete: () -> Unit,
    onMarkUp: () -> Unit,
) {
    var caption by remember(photo.id) { mutableStateOf(photo.caption) }
    var confirm by remember { mutableStateOf(false) }
    fun close() { if (caption.trim() != photo.caption) onSave(photo.copy(caption = caption.trim())); onDismiss() }
    Dialog(onDismissRequest = ::close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            val bmp = rememberPhoto(file, 2400)
            if (bmp != null) Image(bmp, caption.ifBlank { null }, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = ::close) { Icon(Icons.Rounded.Close, "Close", tint = Color.White) }
                Text(
                    photo.takenAt.toLocalDate().shortLabel(), color = Color.White, style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { if (caption.trim() != photo.caption) onSave(photo.copy(caption = caption.trim())); onMarkUp() }) {
                    Icon(Icons.Rounded.Draw, null, tint = Color.White, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                    Text("Mark up in note", color = Color.White)
                }
                IconButton(onClick = { confirm = true }) { Icon(Icons.Rounded.DeleteOutline, "Delete photo", tint = Color.White) }
            }
            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.8f))))
                    .navigationBarsPadding().imePadding().padding(16.dp),
            ) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TAG_CHOICES.forEach { k ->
                        FilterChip(
                            photo.kind == k, { onSave(photo.copy(kind = k, caption = caption.trim())) }, label = { Text(k.label()) },
                            colors = FilterChipDefaults.filterChipColors(labelColor = Color.White, selectedContainerColor = Color.White, selectedLabelColor = Color.Black),
                        )
                    }
                }
                TextField(
                    caption, { caption = it }, placeholder = { Text("Add a caption", color = Color.White.copy(alpha = 0.6f)) },
                    modifier = Modifier.fillMaxWidth(),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                        focusedTextColor = Color.White, unfocusedTextColor = Color.White,
                        focusedIndicatorColor = Color.White.copy(alpha = 0.6f), unfocusedIndicatorColor = Color.White.copy(alpha = 0.3f),
                    ),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }
        }
    }
    if (confirm) ConfirmDialog("Delete this photo?", "It's removed from the project.", "Delete", onDismiss = { confirm = false }, onConfirm = onDelete)
}

// ---------------------------------------------------------------- Notes
