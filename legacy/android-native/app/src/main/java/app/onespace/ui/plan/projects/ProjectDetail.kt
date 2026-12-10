package app.onespace.ui.plan.projects

import app.onespace.ui.plan.ProjectDetailViewModel
import app.onespace.ui.plan.RemindersViewModel
import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.reminders.ReminderSheet
import app.onespace.ui.plan.reminders.SwipeableReminder
import app.onespace.ui.plan.reminders.label

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.PhotoKind
import app.onespace.data.db.ProjectExpenseEntity
import app.onespace.data.db.ProjectPhotoEntity
import app.onespace.data.db.ProjectStatus
import app.onespace.data.db.ReminderEntity
import app.onespace.ui.components.ConfirmDialog
import app.onespace.ui.components.containerViewModel
import app.onespace.ui.theme.accentColor
import app.onespace.util.formatMoney
import app.onespace.util.newId
import app.onespace.util.toEpochMillis
import kotlinx.coroutines.launch
import java.io.File
import java.time.LocalDate

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectDetailScreen(
    id: String, onBack: () -> Unit, onOpenNote: (String) -> Unit,
    onOpenNoteAtEnd: (String) -> Unit = onOpenNote,
    /** Opens the note at its end in draw mode, for the S Pen. */
    onOpenNoteToDraw: (String) -> Unit = onOpenNoteAtEnd,
) {
    val vm = containerViewModel(key = "project-$id") { ProjectDetailViewModel(id, it) }
    val rvm = containerViewModel { RemindersViewModel(it) }
    val project by vm.project.collectAsStateWithLifecycle()
    val expenses by vm.expenses.collectAsStateWithLifecycle()
    val photos by vm.photos.collectAsStateWithLifecycle()
    val ideasNote by vm.note.collectAsStateWithLifecycle()
    // The project's note is made on first open; the card re-reads it each time the screen comes back.
    androidx.lifecycle.compose.LifecycleResumeEffect(id) { vm.refreshNote(); onPauseOrDispose { } }
    val notes by vm.notes.collectAsStateWithLifecycle()
    val allPages by vm.allPages.collectAsStateWithLifecycle()
    val rdata by rvm.data.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()

    var menu by remember { mutableStateOf(false) }
    var editDetails by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var editingTask by remember { mutableStateOf<ReminderEntity?>(null) }
    var editingExpense by remember { mutableStateOf<ProjectExpenseEntity?>(null) }
    var viewing by remember { mutableStateOf<ProjectPhotoEntity?>(null) }
    var showDone by rememberSaveable { mutableStateOf(false) }
    var photoFilter by rememberSaveable { mutableStateOf<PhotoKind?>(null) }
    var adding by remember { mutableStateOf(false) }
    val prefs = remember { ctx.getSharedPreferences("project_prefs", android.content.Context.MODE_PRIVATE) }
    var askTags by remember { mutableStateOf(prefs.getBoolean("ask_photo_tags", true)) }
    fun setAskTags(v: Boolean) { askTags = v; prefs.edit().putBoolean("ask_photo_tags", v).apply() }
    // A tag picked up front (in the + sheet): the photos that come back are added with it, no questions.
    var quickKind by rememberSaveable { mutableStateOf<String?>(null) }

    val p = project ?: return
    val accent = accentColor(p.colorIndex)
    val tasks = rdata.reminders.filter { it.projectId == id }
    val open = tasks.filter { it.completedAt == null }
        .sortedWith(compareBy<ReminderEntity> { it.dueAt ?: Long.MAX_VALUE }.thenBy { it.sortOrder })
    val done = tasks.filter { it.completedAt != null }.sortedByDescending { it.completedAt }
    val spent = expenses.sumOf { it.amountCents }
    val cover = photos.lastOrNull { it.kind == PhotoKind.AFTER && p.status == ProjectStatus.DONE }
        ?: photos.firstOrNull { it.kind != PhotoKind.RECEIPT && it.kind != PhotoKind.PURCHASED }

    fun failed() = scope.launch { snackbar.showSnackbar("Couldn't add that photo") }

    // Photos: camera (via a temporary file the camera app writes to), the system photo picker, or any
    // gallery or files app. Picked and taken photos wait in [staged] for their tags before they're added.
    var cameraUri by rememberSaveable { mutableStateOf<String?>(null) }
    var cameraFor by rememberSaveable { mutableStateOf("photos") }
    // One "KIND|uri" line per photo waiting to be tagged (a plain string survives the camera app taking over).
    var staged by rememberSaveable { mutableStateOf("") }
    val stagedList = staged.lines().filter { it.contains('|') }.map {
        Uri.parse(it.substringAfter('|')) to (runCatching { PhotoKind.valueOf(it.substringBefore('|')) }.getOrNull() ?: PhotoKind.NONE)
    }
    fun setStaged(list: List<Pair<Uri, PhotoKind>>) { staged = list.joinToString("\n") { "${it.second.name}|${it.first}" } }
    // The suggested tag: the one being viewed, else a guess from the project's progress.
    val newKind = photoFilter?.takeIf { it != PhotoKind.NONE } ?: when {
        photos.isEmpty() -> PhotoKind.BEFORE
        p.status == ProjectStatus.DONE -> PhotoKind.AFTER
        else -> PhotoKind.PROGRESS
    }
    fun stage(uris: List<Uri>) {
        val chosen = quickKind?.let { k -> runCatching { PhotoKind.valueOf(k) }.getOrNull() }
        quickKind = null
        if (chosen != null || !askTags) {
            val k = chosen ?: newKind
            vm.addTaggedPhotos(ctx.contentResolver, uris.map { it to k }, onFailed = { failed() }, onDone = {
                uris.filter { it.authority == ctx.packageName + ".files" }.forEach { u -> u.lastPathSegment?.let { File(File(ctx.cacheDir, "camera"), it).delete() } }
            })
            val what = if (k == PhotoKind.NONE) "with no tag" else "as ${k.label()}"
            scope.launch { snackbar.showSnackbar("Added ${if (uris.size == 1) "photo" else "${uris.size} photos"} $what. Hold a photo to change its tag.") }
            return
        }
        val have = stagedList.map { it.first }.toSet()
        setStaged(stagedList + uris.filter { it !in have }.map { it to newKind })
    }
    val cameraDir = File(ctx.cacheDir, "camera")
    fun addedToNote(pageId: String) {
        scope.launch {
            val res = snackbar.showSnackbar("Added to Ideas in Project Notes", actionLabel = "Open", duration = SnackbarDuration.Short)
            if (res == SnackbarResult.ActionPerformed) onOpenNoteAtEnd(pageId)
        }
    }
    fun discardCameraShots(uris: List<Uri>) {
        uris.filter { it.authority == ctx.packageName + ".files" }.forEach { u -> u.lastPathSegment?.let { File(cameraDir, it).delete() } }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri?.let(Uri::parse)
        cameraUri = null
        if (ok && uri != null) {
            if (cameraFor == "ideas") vm.addIdeaPhotos(ctx.contentResolver, listOf(uri), onFailed = { failed() }, onDone = { discardCameraShots(listOf(uri)); onOpenNoteAtEnd(it) })
            else stage(listOf(uri))
        } else { quickKind = null; if (uri != null) discardCameraShots(listOf(uri)) }
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(50)) { uris ->
        if (uris.isNotEmpty()) stage(uris) else quickKind = null
    }
    val otherApps = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isNotEmpty()) stage(uris) else quickKind = null
    }
    val ideaGallery = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(50)) { uris ->
        if (uris.isNotEmpty()) vm.addIdeaPhotos(ctx.contentResolver, uris, onFailed = { failed() }, onDone = ::addedToNote)
    }
    val ideaOtherApps = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        if (uris.isNotEmpty()) vm.addIdeaPhotos(ctx.contentResolver, uris, onFailed = { failed() }, onDone = ::addedToNote)
    }
    fun pickIdeaPhotos() = ideaGallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    fun pickIdeaFromApps() = try { ideaOtherApps.launch("image/*") } catch (_: ActivityNotFoundException) { pickIdeaPhotos() }
    fun takePhoto(target: String = "photos") {
        cameraDir.mkdirs()
        // Shots left behind (the app closed mid-way) are cleared after a day.
        val stale = System.currentTimeMillis() - 24 * 3_600_000L
        cameraDir.listFiles()?.filter { it.lastModified() < stale }?.forEach { it.delete() }
        val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", File(cameraDir, "photo-${System.currentTimeMillis()}.jpg"))
        cameraUri = uri.toString()
        cameraFor = target
        try { camera.launch(uri) } catch (_: ActivityNotFoundException) {
            cameraUri = null
            scope.launch { snackbar.showSnackbar("No camera app found") }
        }
    }
    fun pickPhotos() = gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    fun pickFromApps() = try { otherApps.launch("image/*") } catch (_: ActivityNotFoundException) { pickPhotos() }

    fun deleteTask(r: ReminderEntity) {
        rvm.delete(r)
        scope.launch {
            val res = snackbar.showSnackbar("Deleted \"${r.title}\"", actionLabel = "Undo", duration = SnackbarDuration.Short)
            if (res == SnackbarResult.ActionPerformed) rvm.restore(r)
        }
    }

    val scrolled by remember { derivedStateOf { list.firstVisibleItemIndex > 0 } }
    val barColor by animateColorAsState(if (scrolled) MaterialTheme.colorScheme.surfaceContainer else Color.Transparent, label = "bar")

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        LazyColumn(
            state = list, modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(
                top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 64.dp,
                bottom = 112.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(),
            ),
        ) {
            item(key = "plate") {
                ProjectPlate(
                    p, cover?.let { vm.photoFile(it.file) },
                    onStatus = { vm.save(p.copy(status = it)) },
                    onEdit = { editDetails = true },
                    onOpenPage = null,
                )
            }
            item(key = "overview") {
                Header("Overview", null, accent)
                OverviewCard(
                    p, tasksDone = done.size, tasksTotal = tasks.size, spent = spent, accent = accent,
                    onEdit = { editDetails = true },
                    onMarkDone = if (tasks.isNotEmpty() && open.isEmpty() && p.status != ProjectStatus.DONE) {
                        { vm.save(p.copy(status = ProjectStatus.DONE)) }
                    } else null,
                )
            }

            // Tasks
            item(key = "tasks-h") { Header("Tasks", if (open.isNotEmpty()) "${open.size} to do" else null, accent) }
            items(open, key = { "t-${it.id}" }) { r ->
                SwipeableReminder(
                    r = r, vm = rvm, data = rdata, showList = false, accent = accent,
                    onOpen = { editingTask = r }, onDelete = { deleteTask(r) }, onOpenProject = null,
                    showProject = false, modifier = Modifier.animateItem(),
                )
            }
            item(key = "task-add") { TaskAddRow(accent) { rvm.quickAdd(it, listId = null, projectId = id) } }
            if (done.isNotEmpty()) {
                item(key = "done-toggle") {
                    TextButton(onClick = { showDone = !showDone }, modifier = Modifier.padding(start = 8.dp)) {
                        Icon(if (showDone) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (showDone) "Hide completed" else "Show ${done.size} completed")
                    }
                }
                if (showDone) items(done, key = { "d-${it.id}" }) { r ->
                    SwipeableReminder(
                        r = r, vm = rvm, data = rdata, showList = false, accent = accent,
                        onOpen = { editingTask = r }, onDelete = { deleteTask(r) }, onOpenProject = null,
                        showProject = false, modifier = Modifier.animateItem(),
                    )
                }
            }

            // Costs
            item(key = "costs-h") {
                Header("Costs", if (expenses.isNotEmpty()) formatMoney(spent) else null, accent, actionLabel = "Add cost", onAction = {
                    editingExpense = ProjectExpenseEntity(newId(), id, "", 0, date = LocalDate.now().toEpochMillis())
                })
            }
            item(key = "costs") { CostsCard(expenses, spent, onOpen = { editingExpense = it }) }

            // Photos
            item(key = "photos-h") { Header("Photos", if (photos.isNotEmpty()) photos.size.toString() else null, accent) }
            item(key = "photos") {
                PhotosSection(
                    photos = photos, filter = photoFilter, onFilter = { photoFilter = it }, file = vm::photoFile,
                    onOpen = { viewing = it }, onCamera = { takePhoto() }, onGallery = ::pickPhotos, onOtherApps = ::pickFromApps,
                    onTag = { ph, k -> vm.savePhoto(ph.copy(kind = k)) },
                )
            }

            // Ideas: photos taken or picked here fill the "Ideas" part of the project's note.
            item(key = "ideas-h") { Header("Ideas", null, accent) }
            item(key = "ideas") {
                Column {
                    Text(
                        "Photos go into the Ideas part of Project Notes, where you can write on them with the S Pen.",
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                    )
                    PhotoSourceButtons(
                        onCamera = { takePhoto("ideas") }, onPicker = ::pickIdeaPhotos, onOtherApps = ::pickIdeaFromApps,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                    )
                }
            }

            // Notes: the project's own note, where measurements and sketches go.
            item(key = "notes-h") { Header("Notes", null, accent) }
            item(key = "notes") {
                ProjectNoteSection(
                    preview = ideasNote, accent = accent,
                    onOpen = { pen -> ideasNote?.let { if (pen) onOpenNoteToDraw(it.pageId) else onOpenNote(it.pageId) } },
                )
            }
        }

        TopAppBar(
            title = { if (scrolled) Text(p.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = { HeroButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", false, onBack) },
            actions = {
                HeroButton(Icons.Rounded.Edit, "Edit details", false) { editDetails = true }
                Box {
                    HeroButton(Icons.Rounded.MoreVert, "More", false) { menu = true }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem(text = { Text("Add photo") }, leadingIcon = { Icon(Icons.Rounded.CameraAlt, null) }, onClick = { menu = false; takePhoto() })
                        DropdownMenuItem(
                            text = { Text("Ask for a tag on new photos") },
                            leadingIcon = { androidx.compose.material3.Checkbox(askTags, null) },
                            onClick = { menu = false; setAskTags(!askTags) },
                        )
                        DropdownMenuItem(
                            text = { Text("Delete project", color = MaterialTheme.colorScheme.error) },
                            leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                            onClick = { menu = false; confirmDelete = true },
                        )
                    }
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = barColor),
        )
        androidx.compose.material3.ExtendedFloatingActionButton(
            onClick = { adding = true },
            icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("Add") },
            containerColor = accent.copy(alpha = 0.9f).compositeOver(MaterialTheme.colorScheme.surface), contentColor = Color.White,
            modifier = Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(16.dp),
        )
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 72.dp))
    }

    if (editDetails) ProjectEditSheet(p, onDismiss = { editDetails = false }) { vm.save(it); editDetails = false }
    if (confirmDelete) ConfirmDialog(
        "Delete this project?",
        "Its tasks, costs and photos are deleted, and its project note goes to the Notes trash.",
        "Delete", onDismiss = { confirmDelete = false },
        onConfirm = { vm.delete(onBack) },
    )
    editingTask?.let { r ->
        ReminderSheet(
            r, rdata.lists, rdata.projects.values.toList(),
            onDismiss = { editingTask = null },
            onSave = { if (tasks.any { t -> t.id == r.id }) rvm.save(it) else rvm.saveNew(it); editingTask = null },
            onDelete = { editingTask = null; deleteTask(r) },
        )
    }
    editingExpense?.let { e ->
        ExpenseSheet(
            e, isNew = expenses.none { it.id == e.id },
            onDismiss = { editingExpense = null },
            onSave = { vm.saveExpense(it); editingExpense = null },
            onDelete = { vm.deleteExpense(e); editingExpense = null },
        )
    }
    viewing?.let { ph ->
        // Follow edits made in the viewer.
        val current = photos.firstOrNull { it.id == ph.id } ?: ph
        PhotoViewer(
            current, vm.photoFile(current.file),
            onDismiss = { viewing = null },
            onSave = { vm.savePhoto(it) },
            onDelete = { vm.deletePhoto(current); viewing = null },
            onMarkUp = { vm.markUpInNote(current) { pageId -> viewing = null; onOpenNoteToDraw(pageId) } },
        )
    }
    if (adding) ProjectAddSheet(
        accent = accent, suggested = newKind,
        onDismiss = { adding = false },
        onPhotoCamera = { k -> adding = false; quickKind = k.name; takePhoto() },
        onPhotoUpload = { k -> adding = false; quickKind = k.name; pickPhotos() },
        onIdeaCamera = { adding = false; takePhoto("ideas") },
        onIdeaUpload = { adding = false; pickIdeaPhotos() },
        onTask = { adding = false; editingTask = rvm.draft(null, projectId = id) },
        onCost = { adding = false; editingExpense = ProjectExpenseEntity(newId(), id, "", 0, date = LocalDate.now().toEpochMillis()) },
        onWrite = { adding = false; vm.withNote(onOpenNoteToDraw) },
    )
    if (stagedList.isNotEmpty()) TagPhotosSheet(
        askTags = askTags, onAskTags = ::setAskTags,
        items = stagedList,
        onKind = { i, k -> setStaged(stagedList.mapIndexed { j, it -> if (j == i) it.first to k else it }) },
        onAll = { k -> setStaged(stagedList.map { it.first to k }) },
        onRemove = { i -> discardCameraShots(listOf(stagedList[i].first)); setStaged(stagedList.filterIndexed { j, _ -> j != i }) },
        onTakeAnother = { takePhoto() },
        onPickMore = ::pickPhotos,
        onCancel = { discardCameraShots(stagedList.map { it.first }); staged = "" },
        onAdd = {
            val batch = stagedList
            staged = ""
            vm.addTaggedPhotos(ctx.contentResolver, batch, onFailed = { failed() }, onDone = { discardCameraShots(batch.map { it.first }) })
            // Show what was just added: the filter follows the tag when they all share one.
            batch.map { it.second }.distinct().singleOrNull()?.let { k -> if (photoFilter != null) photoFilter = k }
        },
    )
}
