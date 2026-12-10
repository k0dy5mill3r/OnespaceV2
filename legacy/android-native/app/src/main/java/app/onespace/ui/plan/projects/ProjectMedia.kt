package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.rememberPhoto
import app.onespace.ui.plan.reminders.label
import app.onespace.ui.plan.shortLabel

import android.content.ContentResolver
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.AddLink
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.EditNote
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.TaskAlt
import androidx.compose.material.icons.rounded.Payments
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import android.media.ExifInterface
import app.onespace.data.db.IdeaKind
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ProjectIdeaEntity
import app.onespace.data.links.LinkPreview
import app.onespace.data.links.LinkPreviews
import app.onespace.data.links.normalizeUrl
import app.onespace.data.links.siteName
import app.onespace.ui.components.ConfirmDialog
import app.onespace.util.toLocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

// ---------------------------------------------------------------- Photo tags

/** The tags offered when adding photos, in the order they're shown. */
val TAG_CHOICES = listOf(PhotoKind.BEFORE, PhotoKind.PROGRESS, PhotoKind.PURCHASED, PhotoKind.RECEIPT, PhotoKind.AFTER, PhotoKind.NONE)

fun PhotoKind.tagColor(): Color = when (this) {
    PhotoKind.BEFORE -> Color(0xFFE8890C)
    PhotoKind.PROGRESS -> Color(0xFF2F6FDE)
    PhotoKind.AFTER -> Color(0xFF1E9E55)
    PhotoKind.PURCHASED -> Color(0xFF8E44AD)
    PhotoKind.RECEIPT -> Color(0xFF6E6A64)
    PhotoKind.NONE -> Color(0xFF8A8A8A)
}

/** The small colored label on a photo's corner. Untagged photos have none. */
@Composable
fun PhotoTagPill(kind: PhotoKind, modifier: Modifier = Modifier, large: Boolean = false) {
    if (kind == PhotoKind.NONE) return
    Surface(color = kind.tagColor(), contentColor = Color.White, shape = CircleShape, shadowElevation = 1.dp, modifier = modifier) {
        Text(
            kind.label(), fontWeight = FontWeight.SemiBold,
            style = if (large) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
            modifier = Modifier.padding(horizontal = if (large) 10.dp else 7.dp, vertical = if (large) 4.dp else 2.dp),
        )
    }
}

@Composable
fun TagChip(kind: PhotoKind, selected: Boolean, onClick: () -> Unit, label: String = kind.label()) {
    FilterChip(
        selected, onClick, label = { Text(label) },
        leadingIcon = if (kind != PhotoKind.NONE) {
            { Box(Modifier.size(10.dp).clip(CircleShape).background(kind.tagColor())) }
        } else null,
        colors = FilterChipDefaults.filterChipColors(
            selectedContainerColor = kind.tagColor().copy(alpha = 0.18f),
            selectedLabelColor = MaterialTheme.colorScheme.onSurface,
        ),
    )
}

/** A downscaled, upright preview of a picked or captured picture that isn't stored yet. */
@Composable
fun rememberUriThumb(uri: Uri, targetPx: Int = 360): ImageBitmap? {
    val resolver = LocalContext.current.contentResolver
    val bmp by produceState<ImageBitmap?>(null, uri, targetPx) {
        value = withContext(Dispatchers.IO) { runCatching { decodeUri(resolver, uri, targetPx)?.asImageBitmap() }.getOrNull() }
    }
    return bmp
}

private fun decodeUri(resolver: ContentResolver, uri: Uri, targetPx: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0) return null
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= targetPx) sample *= 2
    val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return null
    val rotation = resolver.openInputStream(uri)?.use { s ->
        when (ExifInterface(s).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
    } ?: 0f
    return if (rotation == 0f) decoded else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(rotation) }, true)
}

/**
 * Shown after photos are picked or taken, before they're added: tag them all at once or one by one
 * (Before, Progress, Purchased, Receipt, After, or no tag), drop any, take another or pick more.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TagPhotosSheet(
    askTags: Boolean,
    onAskTags: (Boolean) -> Unit,
    items: List<Pair<Uri, PhotoKind>>,
    onKind: (Int, PhotoKind) -> Unit,
    onAll: (PhotoKind) -> Unit,
    onRemove: (Int) -> Unit,
    onTakeAnother: () -> Unit,
    onPickMore: () -> Unit,
    onCancel: () -> Unit,
    onAdd: () -> Unit,
) {
    val n = items.size
    ModalBottomSheet(onDismissRequest = onCancel, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 8.dp)) {
            Text(
                if (n == 1) "Tag this photo" else "Tag $n photos", style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(horizontal = 20.dp),
            )
            Text(
                "Before, progress or after. You can change a tag later by tapping the photo.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
            if (n > 1) {
                val common = items.map { it.second }.distinct().singleOrNull()
                Text(
                    "Tag all", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(start = 20.dp, top = 8.dp),
                )
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TAG_CHOICES.forEach { k -> TagChip(k, common == k, { onAll(k) }, if (k == PhotoKind.NONE) "No tag" else k.label()) }
                }
            }
            LazyColumn(Modifier.heightIn(max = 460.dp).padding(top = 6.dp)) {
                itemsIndexed(items, key = { _, it -> it.first.toString() }) { i, (uri, kind) ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(84.dp).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
                            rememberUriThumb(uri)?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                            PhotoTagPill(kind, Modifier.align(Alignment.BottomStart).padding(5.dp))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                TAG_CHOICES.forEach { k -> TagChip(k, kind == k, { onKind(i, k) }, if (k == PhotoKind.NONE) "None" else k.label()) }
                            }
                        }
                        IconButton(onClick = { onRemove(i) }) { Icon(Icons.Rounded.Close, "Don't add this photo") }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = onTakeAnother, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp)) {
                    Icon(Icons.Rounded.CameraAlt, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Take")
                }
                OutlinedButton(onClick = onPickMore, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp)) {
                    Icon(Icons.Rounded.PhotoLibrary, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("More")
                }
                Spacer(Modifier.weight(1f))
                Button(onClick = onAdd, enabled = n > 0) { Text(if (n == 1) "Add photo" else "Add $n") }
            }
            Row(
                Modifier.fillMaxWidth().clickable { onAskTags(!askTags) }.padding(horizontal = 20.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Ask every time. Off: photos save straight away with the suggested tag.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f),
                )
                androidx.compose.material3.Switch(askTags, onAskTags)
            }
        }
    }
}

/** Camera, or upload from the photo picker or any gallery/files app. */
@Composable
fun PhotoSourceButtons(
    onCamera: () -> Unit,
    onPicker: () -> Unit,
    onOtherApps: () -> Unit,
    modifier: Modifier = Modifier,
    uploadLabel: String = "Upload",
) {
    var menu by remember { mutableStateOf(false) }
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        androidx.compose.material3.FilledTonalButton(onClick = onCamera, modifier = Modifier.weight(1f)) {
            Icon(Icons.Rounded.CameraAlt, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Camera")
        }
        Box(Modifier.weight(1f)) {
            OutlinedButton(onClick = { menu = true }, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Rounded.PhotoLibrary, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text(uploadLabel)
            }
            UploadMenu(menu, { menu = false }, onPicker, onOtherApps)
        }
    }
}

@Composable
private fun UploadMenu(expanded: Boolean, onDismiss: () -> Unit, onPicker: () -> Unit, onOtherApps: () -> Unit) {
    DropdownMenu(expanded, onDismiss) {
        DropdownMenuItem(
            text = { Text("Choose photos") }, leadingIcon = { Icon(Icons.Rounded.PhotoLibrary, null) },
            onClick = { onDismiss(); onPicker() },
        )
        DropdownMenuItem(
            text = { Text("Gallery, Google Photos or files") }, leadingIcon = { Icon(Icons.Rounded.FolderOpen, null) },
            onClick = { onDismiss(); onOtherApps() },
        )
    }
}

// ---------------------------------------------------------------- Ideas

/** What the project screen shows of the project's note. */
data class IdeasNotePreview(
    val pageId: String,
    val title: String,
    val pictures: List<File>,
    val photoCount: Int,
    val linkCount: Int,
    val hasWriting: Boolean,
    val updatedAt: Long,
)

/**
 * The project's own note, where photos, measurements and sketches go (the S Pen writes over
 * anything in it). Shown at a glance, with a button to open it and one to add a photo to it.
 */
@Composable
fun ProjectNoteSection(
    preview: IdeasNotePreview?,
    accent: Color,
    /** Opens the note; true when it was tapped with the S Pen, to open it ready to draw. */
    onOpen: (pen: Boolean) -> Unit,
) {
    var pen by remember { mutableStateOf(false) }
    Column {
        Surface(
            onClick = { onOpen(pen) }, enabled = preview != null, shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    pen = down.type == PointerType.Stylus || down.type == PointerType.Eraser
                }
            },
        ) {
            Column(Modifier.padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(accent.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                        Icon(Icons.AutoMirrored.Rounded.StickyNote2, null, tint = accent)
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(preview?.title?.ifBlank { "Project Notes" } ?: "Project Notes", style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val parts = buildList {
                            preview?.photoCount?.takeIf { it > 0 }?.let { add(if (it == 1) "1 photo" else "$it photos") }
                            preview?.linkCount?.takeIf { it > 0 }?.let { add(if (it == 1) "1 link" else "$it links") }
                        }
                        Text(
                            when {
                                preview == null -> "Setting up…"
                                parts.isEmpty() && !preview.hasWriting -> "Measurements, sketches and photos. Write on anything with the S Pen."
                                else -> (parts + "edited " + preview.updatedAt.toLocalDate().shortLabel()).joinToString(" · ")
                            },
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                val pics = preview?.pictures.orEmpty()
                if (pics.isNotEmpty()) {
                    Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        pics.take(4).forEach { f ->
                            Box(Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest)) {
                                rememberPhoto(f, 300)?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                            }
                        }
                        repeat(4 - pics.take(4).size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

fun openUrl(context: android.content.Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}


/**
 * Everything that can be added to a project, from one button: a photo (its tag chosen first, so it
 * saves without another question), an idea photo for Project Notes, a task, a cost, or writing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectAddSheet(
    accent: Color,
    suggested: PhotoKind,
    onDismiss: () -> Unit,
    onPhotoCamera: (PhotoKind) -> Unit,
    onPhotoUpload: (PhotoKind) -> Unit,
    onIdeaCamera: () -> Unit,
    onIdeaUpload: () -> Unit,
    onTask: () -> Unit,
    onCost: () -> Unit,
    onWrite: () -> Unit,
) {
    var kind by rememberSaveable { mutableStateOf(suggested) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Add to project", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))

            Text("Photo", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 20.dp, top = 14.dp))
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TAG_CHOICES.forEach { k -> TagChip(k, kind == k, { kind = k }, if (k == PhotoKind.NONE) "No tag" else k.label()) }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                androidx.compose.material3.FilledTonalButton(onClick = { onPhotoCamera(kind) }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.CameraAlt, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Camera")
                }
                OutlinedButton(onClick = { onPhotoUpload(kind) }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.PhotoLibrary, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Upload")
                }
            }

            Text("Idea for Project Notes", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(start = 20.dp, top = 14.dp))
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                androidx.compose.material3.FilledTonalButton(onClick = onIdeaCamera, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.Lightbulb, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Camera")
                }
                OutlinedButton(onClick = onIdeaUpload, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Rounded.PhotoLibrary, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Upload")
                }
            }

            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IdeaAddTile(Icons.Rounded.TaskAlt, "Task", accent, Modifier.weight(1f), onTask)
                IdeaAddTile(Icons.Rounded.Payments, "Cost", accent, Modifier.weight(1f), onCost)
                IdeaAddTile(Icons.Rounded.EditNote, "Write", accent, Modifier.weight(1f), onWrite)
            }
        }
    }
}

@Composable
private fun IdeaAddTile(icon: ImageVector, label: String, accent: Color, modifier: Modifier, onClick: () -> Unit) {
    Surface(onClick = onClick, shape = RoundedCornerShape(16.dp), color = accent.copy(alpha = 0.12f), modifier = modifier) {
        Column(Modifier.padding(vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp))
            Spacer(Modifier.height(4.dp))
            Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1)
        }
    }
}
