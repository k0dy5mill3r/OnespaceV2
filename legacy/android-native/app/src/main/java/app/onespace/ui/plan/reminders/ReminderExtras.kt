package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.ReminderDetailViewModel
import app.onespace.ui.plan.color
import app.onespace.ui.plan.rememberPhoto

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AddAPhoto
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.ReminderEntity
import app.onespace.data.db.ReminderPhotoEntity
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.containerViewModel
import kotlinx.coroutines.launch
import java.io.File

/**
 * Subtasks and photos inside the reminder details sheet. Each subtask can carry its own photos.
 * [current] gives the reminder as edited so far, so a brand-new one can be saved the moment
 * something is attached to it.
 */
@Composable
fun ReminderExtras(
    reminderId: String,
    isNew: Boolean,
    accent: Color,
    current: () -> ReminderEntity,
    onPersisted: () -> Unit,
    onMessage: (String) -> Unit,
) {
    val vm = containerViewModel(key = "reminder-$reminderId") { ReminderDetailViewModel(reminderId, it) }
    val subtasks by vm.subtasks.collectAsStateWithLifecycle()
    val photos by vm.photos.collectAsStateWithLifecycle()
    val byOwner = photos.groupBy { it.reminderId }
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var persisted by rememberSaveable { mutableStateOf(!isNew) }
    var target by rememberSaveable { mutableStateOf(reminderId) }
    var cameraUri by rememberSaveable { mutableStateOf<String?>(null) }
    var viewing by remember { mutableStateOf<ReminderPhotoEntity?>(null) }
    var newSubtask by remember { mutableStateOf("") }

    fun markPersisted(): Boolean { val wasNew = !persisted; if (wasNew) { persisted = true; onPersisted() }; return wasNew }
    fun add(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val wasNew = markPersisted()
        vm.addPhotos(current(), wasNew, target, ctx.contentResolver, uris) { onMessage("Couldn't add that photo") }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri?.let(Uri::parse)
        cameraUri = null
        if (ok && uri != null) add(listOf(uri))
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(12)) { add(it) }
    val photoActions = PhotoActions(
        camera = { id ->
            target = id
            val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
            val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", File(dir, "reminder-${System.currentTimeMillis()}.jpg"))
            cameraUri = uri.toString()
            try { camera.launch(uri) } catch (_: ActivityNotFoundException) { cameraUri = null; onMessage("No camera app found") }
        },
        gallery = { id -> target = id; gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
    )

    Column(Modifier.fillMaxWidth().padding(top = 14.dp)) {
        // Subtasks
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Subtasks", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
            if (subtasks.isNotEmpty()) {
                Text("${subtasks.count { it.completedAt != null }} of ${subtasks.size}", style = MaterialTheme.typography.labelMedium, color = accent)
            }
        }
        subtasks.forEach { st ->
            SubtaskLine(
                st, accent, byOwner[st.id].orEmpty(), vm::photoFile,
                onToggle = { vm.toggle(st) }, onRename = { vm.rename(st, it) }, onDelete = { vm.deleteSubtask(st) },
                onCamera = { photoActions.camera(st.id) }, onGallery = { photoActions.gallery(st.id) }, onView = { viewing = it },
            )
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(22.dp).clip(CircleShape).background(accent.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Add, null, Modifier.size(16.dp), tint = accent)
            }
            Spacer(Modifier.width(12.dp))
            fun submit() {
                if (newSubtask.isBlank()) return
                val wasNew = markPersisted()
                vm.addSubtask(current(), newSubtask, wasNew)
                newSubtask = ""
            }
            Box(Modifier.weight(1f)) {
                if (newSubtask.isEmpty()) Text("Add a subtask", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
                BasicTextField(
                    newSubtask, { newSubtask = it }, singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(accent),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (newSubtask.isNotBlank()) Text("Add", color = accent, modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { submit() }.padding(8.dp))
        }

        // Photos on the reminder itself
        Text("Photos", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 10.dp, bottom = 8.dp))
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            byOwner[reminderId].orEmpty().forEach { ph -> Thumb(vm.photoFile(ph.file), 84) { viewing = ph } }
            AddPhotoTile(84, accent, onCamera = { photoActions.camera(reminderId) }, onGallery = { photoActions.gallery(reminderId) })
        }
    }

    viewing?.let { ph ->
        PhotoFullScreen(vm.photoFile(ph.file), onDismiss = { viewing = null }, onDelete = { vm.deletePhoto(ph); viewing = null })
    }
}

private class PhotoActions(val camera: (String) -> Unit, val gallery: (String) -> Unit)

@Composable
private fun SubtaskLine(
    st: ReminderEntity,
    accent: Color,
    photos: List<ReminderPhotoEntity>,
    file: (String) -> File,
    onToggle: () -> Unit,
    onRename: (String) -> Unit,
    onDelete: () -> Unit,
    onCamera: () -> Unit,
    onGallery: () -> Unit,
    onView: (ReminderPhotoEntity) -> Unit,
) {
    var text by remember(st.id) { mutableStateOf(st.title) }
    var menu by remember { mutableStateOf(false) }
    val done = st.completedAt != null
    Column(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.clip(CircleShape).clickable(onClick = onToggle).padding(2.dp)) { SmallCheck(done, accent) }
            Spacer(Modifier.width(10.dp))
            BasicTextField(
                text, { text = it }, singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(
                    color = if (done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                    textDecoration = if (done) TextDecoration.LineThrough else null,
                ),
                cursorBrush = SolidColor(accent),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (text != st.title) onRename(text) }),
                modifier = Modifier.weight(1f).onFocusChanged { if (!it.isFocused && text != st.title && text.isNotBlank()) onRename(text) },
            )
            Box {
                IconButton(onClick = { menu = true }) {
                    Icon(Icons.Rounded.AddAPhoto, "Add a photo to this subtask", Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem(text = { Text("Take photo") }, leadingIcon = { Icon(Icons.Rounded.CameraAlt, null) }, onClick = { menu = false; onCamera() })
                    DropdownMenuItem(text = { Text("Choose photos") }, leadingIcon = { Icon(Icons.Rounded.PhotoLibrary, null) }, onClick = { menu = false; onGallery() })
                }
            }
            IconButton(onClick = onDelete) { Icon(Icons.Rounded.Close, "Delete subtask", Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (photos.isNotEmpty()) {
            Row(Modifier.padding(start = 34.dp, bottom = 4.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                photos.forEach { ph -> Thumb(file(ph.file), 52) { onView(ph) } }
            }
        }
    }
}

@Composable
private fun Thumb(file: File, size: Int, onClick: () -> Unit) {
    val bmp = rememberPhoto(file, size * 4)
    Box(
        Modifier.size(size.dp).clip(RoundedCornerShape((size / 6).dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable(onClick = onClick),
    ) { if (bmp != null) Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
}

@Composable
private fun AddPhotoTile(size: Int, accent: Color, onCamera: () -> Unit, onGallery: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.size(size.dp).clip(RoundedCornerShape((size / 6).dp)).background(accent.copy(alpha = 0.12f)).clickable { menu = true },
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Rounded.AddAPhoto, "Add photo", tint = accent) }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem(text = { Text("Take photo") }, leadingIcon = { Icon(Icons.Rounded.CameraAlt, null) }, onClick = { menu = false; onCamera() })
            DropdownMenuItem(text = { Text("Choose photos") }, leadingIcon = { Icon(Icons.Rounded.PhotoLibrary, null) }, onClick = { menu = false; onGallery() })
        }
    }
}

@Composable
fun PhotoFullScreen(file: File, onDismiss: () -> Unit, onDelete: (() -> Unit)?) {
    var confirm by remember { mutableStateOf(false) }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            val bmp = rememberPhoto(file, 2048)
            if (bmp != null) Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(8.dp)) {
                IconButton(onClick = onDismiss) { Icon(Icons.Rounded.Close, "Close", tint = Color.White) }
                Spacer(Modifier.weight(1f))
                if (onDelete != null) IconButton(onClick = { confirm = true }) { Icon(Icons.Rounded.DeleteOutline, "Delete photo", tint = Color.White) }
            }
        }
    }
    if (confirm && onDelete != null) ConfirmDialog("Delete this photo?", "It's removed from the reminder.", "Delete", onDismiss = { confirm = false }, onConfirm = onDelete)
}
