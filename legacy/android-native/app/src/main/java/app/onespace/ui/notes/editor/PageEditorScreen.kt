package app.onespace.ui.notes.editor

import app.onespace.ui.notes.browse.FolderScreen
import app.onespace.ui.notes.browse.MovePageSheet
import app.onespace.ui.notes.browse.NotesData
import app.onespace.ui.notes.browse.pageTint
import app.onespace.ui.notes.browse.pageTintIndex
import app.onespace.ui.notes.share.ShareKind
import app.onespace.ui.notes.share.ShareNoteSheet
import app.onespace.ui.notes.share.copyNoteFormatted
import app.onespace.ui.notes.share.shareNoteDocx
import app.onespace.ui.notes.share.shareNoteMarkdown
import app.onespace.ui.notes.share.shareNotePdf
import app.onespace.ui.notes.share.writeNotePdf


import androidx.compose.runtime.DisposableEffect

import androidx.compose.material.icons.automirrored.rounded.Redo

import androidx.compose.material.icons.automirrored.rounded.Undo

import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.layout.layout
import androidx.compose.ui.graphics.toArgb

import androidx.compose.ui.layout.onGloballyPositioned



import androidx.compose.material.icons.rounded.Link

import kotlin.math.roundToInt
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.TaskAlt
import app.onespace.data.db.isContainer

import androidx.compose.runtime.withFrameNanos

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.automirrored.rounded.DriveFileMove
import androidx.compose.material.icons.rounded.ClearAll
import androidx.compose.material.icons.rounded.Draw
import androidx.compose.material.icons.rounded.GridOn
import androidx.compose.material.icons.rounded.Keyboard
import androidx.compose.runtime.key
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.platform.LocalDensity
import app.onespace.data.db.PaperStyle
import app.onespace.ui.components.appContainer
import app.onespace.ui.ink.InkToolbar
import app.onespace.ui.ink.InkTool
import app.onespace.ui.notes.canvas.NoteItemsLayer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import app.onespace.ui.ink.drawNotePaper
import app.onespace.ui.ink.label
import app.onespace.ui.ink.noteInkInput
import app.onespace.ui.theme.LocalDarkTheme
import kotlinx.coroutines.flow.map
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.FormatListBulleted
import androidx.compose.material.icons.rounded.FormatListNumbered
import androidx.compose.material.icons.rounded.FormatQuote
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.TextFields
import androidx.compose.material.icons.rounded.Title
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.rounded.PictureAsPdf
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.BlockType
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.components.containerViewModel
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.PushPin
import app.onespace.ui.theme.Accents

internal const val ZWSP = '​'

/** A choice in the insert palette. [badge] is short text shown on the tile in place of the icon. */
data class BlockOption(val type: BlockType, val label: String, val hint: String, val icon: ImageVector, val badge: String? = null)

val BlockOptions = listOf(
    BlockOption(BlockType.PARAGRAPH, "Text", "Plain writing", Icons.Rounded.TextFields, "Aa"),
    BlockOption(BlockType.H1, "Heading 1", "Big section heading", Icons.Rounded.Title, "H1"),
    BlockOption(BlockType.H2, "Heading 2", "Medium heading", Icons.Rounded.Title, "H2"),
    BlockOption(BlockType.H3, "Heading 3", "Small heading", Icons.Rounded.Title, "H3"),
    BlockOption(BlockType.TODO, "To-do", "Track a task", Icons.Rounded.TaskAlt),
    BlockOption(BlockType.BULLET, "Bullets", "A bulleted list", Icons.Rounded.FormatListBulleted),
    BlockOption(BlockType.NUMBERED, "Numbers", "A numbered list", Icons.Rounded.FormatListNumbered),
    BlockOption(BlockType.QUOTE, "Quote", "Capture a quote", Icons.Rounded.FormatQuote),
    BlockOption(BlockType.CALLOUT, "Callout", "Make it stand out", Icons.Rounded.Lightbulb),
    BlockOption(BlockType.CODE, "Code", "Monospaced snippet", Icons.Rounded.Code),
    BlockOption(BlockType.DIVIDER, "Break", "A break between sections", Icons.Rounded.MoreHoriz),
    BlockOption(BlockType.IMAGE, "Picture", "A photo in line with your text", Icons.Rounded.Image),
    BlockOption(BlockType.LINK, "Link", "A web page or YouTube video, as a card", Icons.Rounded.Link),
)

/**
 * Opens a page: a note opens to write in; a notebook or folder opens as the list of what's in it,
 * since only notes hold typing and handwriting.
 */
@Composable
fun PageEditorScreen(
    pageId: String,
    startInDraw: Boolean,
    onBack: () -> Unit,
    onOpenPage: (String) -> Unit,
    onOpenProject: (String) -> Unit = {},
    scrollToEnd: Boolean = false,
) {
    val repo = appContainer().pages
    val page by remember(pageId) { repo.observe(pageId) }.collectAsStateWithLifecycle(null)
    val p = page ?: return
    if (p.isContainer) FolderScreen(pageId, onBack, onOpenPage)
    else NoteEditorScreen(pageId, startInDraw, onBack, onOpenPage, onOpenProject, scrollToEnd)
}

@Composable
private fun NoteEditorScreen(
    pageId: String,
    startInDraw: Boolean,
    onBack: () -> Unit,
    onOpenPage: (String) -> Unit,
    onOpenProject: (String) -> Unit = {},
    scrollToEnd: Boolean = false,
) {
    // Keyed by page, so the side-by-side notes view on tablets gets a fresh editor per page.
    val vm = containerViewModel(key = "editor-$pageId") { PageEditorViewModel(pageId, it.pages, it.images, startInDraw, beforeLoad = { it.projectNotes.refreshPage(pageId) }, takePendingIdeas = { it.projectNotes.takePendingIdeas(pageId) }) }
    val page by vm.page.collectAsStateWithLifecycle()
    val pages by vm.allPages.collectAsStateWithLifecycle()
    val container = appContainer()
    val finger by appContainer().settings.settings.map { it.fingerDrawing }.collectAsStateWithLifecycle(true)
    var showEmoji by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var sharing by remember { mutableStateOf(false) }
    val scroll = rememberScrollState()
    val hScroll = rememberScrollState()
    val zoom = remember(pageId) { NoteZoom() }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val density = LocalDensity.current
    val dark = LocalDarkTheme.current
    // "Share as PDF": the note is redrawn on white paper for a moment and recorded into pages.
    var printing by remember { mutableStateOf(false) }
    val printLayer = androidx.compose.ui.graphics.rememberGraphicsLayer()
    val graphics = androidx.compose.ui.platform.LocalGraphicsContext.current
    val blockBottoms = remember(pageId) { mutableMapOf<String, Float>() }
    // After each layout, handwriting catches up with any text or pictures that moved.
    var layoutTick by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    LaunchedEffect(pageId) {
        androidx.compose.runtime.snapshotFlow { layoutTick }.collect { withFrameNanos { }; vm.onBlocksLaidOut() }
    }
    val outerScheme = MaterialTheme.colorScheme
    val outerType = MaterialTheme.typography
    val outerShapes = MaterialTheme.shapes
    val lineColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.7f)
    val selectColor = MaterialTheme.colorScheme.primary
    val context = LocalContext.current
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    var pageWidth by remember { mutableFloatStateOf(360f) }
    // Set while the picker is open for a picture in the text (after this block); null means a floating picture.
    var inlineAfter by rememberSaveable { mutableStateOf<String?>(null) }
    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val after = inlineAfter
        inlineAfter = null
        if (uri != null) {
            val failed = { scope.launch { snackbar.showSnackbar("Couldn't add that picture") }; Unit }
            if (after != null) vm.addInlineImage(context.contentResolver, uri, after, failed)
            else vm.addImage(context.contentResolver, uri, scroll.value / (density.density * zoom.zoom) + 72f, pageWidth, failed)
        }
    }
    fun pickInline(afterId: String) {
        inlineAfter = afterId
        pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
    LaunchedEffect(vm.pickPictureFor) {
        vm.pickPictureFor?.let { id -> vm.pickPictureFor = null; pickInline(id) }
    }

    var title by rememberSaveable(pageId, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
    var titleLoaded by rememberSaveable(pageId) { mutableStateOf(false) }
    LaunchedEffect(page) {
        val p = page ?: return@LaunchedEffect
        if (!titleLoaded) { title = TextFieldValue(p.title); titleLoaded = true }
    }
    // Opened to something just added at the bottom (a project idea, say): show the end of the note.
    var scrolledToEnd by rememberSaveable(pageId) { mutableStateOf(!scrollToEnd) }
    LaunchedEffect(vm.loaded) {
        if (!scrolledToEnd && vm.loaded) {
            kotlinx.coroutines.delay(350) // let pictures take their size
            // Something just added somewhere else (an idea in its section) shows instead.
            if (vm.scrollTarget == null) scroll.animateScrollTo(scroll.maxValue)
            scrolledToEnd = true
        }
    }
    LaunchedEffect(vm.scrollTarget) {
        val target = vm.scrollTarget ?: return@LaunchedEffect
        kotlinx.coroutines.delay(250)
        vm.blockTops[target]?.let { top ->
            scroll.animateScrollTo(((top - 120f).coerceAtLeast(0f) * density.density * zoom.zoom).toInt())
        }
        vm.scrollTarget = null
    }
    LaunchedEffect(printing) {
        if (!printing) return@LaunchedEffect
        // Two frames: one to redraw on white paper, one for the recording to catch up.
        withFrameNanos { }; withFrameNanos { }; withFrameNanos { }
        val d = density.density
        val usedDp = maxOf(blockBottoms.filterKeys { k -> vm.blocks.any { it.id == k } }.values.maxOrNull() ?: 0f, vm.ink.bottom, vm.items.bottom) + 24f
        runCatching {
            val p = page
            val sub = listOfNotNull(
                vm.breadcrumbs().joinToString(" › ") { it.title.ifBlank { "Untitled" } }.takeIf { it.isNotBlank() },
                p?.let { "Edited " + java.time.Instant.ofEpochMilli(it.updatedAt).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy")) },
            ).joinToString("  ·  ")
            val pdfTint = p?.let { app.onespace.ui.theme.Accents[pageTintIndex(it)].light.toArgb() } ?: android.graphics.Color.DKGRAY
            val file = writeNotePdf(context, graphics, density, printLayer, (usedDp * d).toInt(), listOfNotNull(p?.icon, title.text.ifBlank { "Untitled" }).joinToString(" "), sub, pdfTint)
            shareNotePdf(context, file)
        }.onFailure { scope.launch { snackbar.showSnackbar("Couldn't make the PDF") } }
        printing = false
    }
    LaunchedEffect(vm.drawMode) {
        if (vm.drawMode) { focusManager.clearFocus(); keyboard?.hide(); vm.items.selected = null }
        else vm.ink.clearSelection()
    }
    val focusedBlock = vm.blocks.firstOrNull { it.id == vm.focusedId }?.takeIf { !vm.drawMode }
    var toText by remember { mutableStateOf<Set<Long>?>(null) }
    val layoutPrefs = remember { NoteLayoutLift(context) }
    var needsLift by remember(pageId) { mutableStateOf(false) }
    var oldHeaderPx by remember(pageId) { mutableStateOf<Int?>(null) }
    LaunchedEffect(page?.id, vm.loaded) {
        val p = page ?: return@LaunchedEffect
        if (!vm.loaded) return@LaunchedEffect
        if (!layoutPrefs.needs(p)) return@LaunchedEffect
        if (vm.ink.strokes.isEmpty() && vm.items.items.isEmpty()) layoutPrefs.done(p.id) else needsLift = true
    }
    LaunchedEffect(oldHeaderPx, needsLift) {
        val h = oldHeaderPx ?: return@LaunchedEffect
        if (!needsLift) return@LaunchedEffect
        vm.liftContent(NoteTopGap - h / density.density)
        page?.let { layoutPrefs.done(it.id) }
        needsLift = false
    }
    val appContext = LocalContext.current.applicationContext
    DisposableEffect(vm) {
        vm.clipboardHtml = {
            val cm = appContext.getSystemService(android.content.ClipboardManager::class.java)
            cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.htmlText
        }
        onDispose { vm.clipboardHtml = null }
    }

    val tint = page?.let { pageTint(it) } ?: Color.Unspecified
    CompositionLocalProvider(LocalPageTint provides tint) {
    Scaffold(
        topBar = {
          Column(Modifier.background(MaterialTheme.colorScheme.surface)) {
            TopAppBar(
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
                // The page's place and dates live in its header plate, so the bar stays clear.
                title = {},
                actions = {
                    // Undo and redo: the typed text in Type mode, the handwriting in Draw mode.
                    val undoOk = if (vm.drawMode) vm.ink.canUndo else vm.canUndo
                    val redoOk = if (vm.drawMode) vm.ink.canRedo else vm.canRedo
                    IconButton(onClick = { if (vm.drawMode) vm.ink.undo() else vm.undo() }, enabled = undoOk) {
                        Icon(Icons.AutoMirrored.Rounded.Undo, "Undo")
                    }
                    IconButton(onClick = { if (vm.drawMode) vm.ink.redo() else vm.redo() }, enabled = redoOk) {
                        Icon(Icons.AutoMirrored.Rounded.Redo, "Redo")
                    }
                    Spacer(Modifier.width(4.dp))
                    // Type / Draw switch, like OneNote's ribbon.
                    Row(
                        Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(3.dp),
                    ) {
                        ModeButton(Icons.Rounded.Keyboard, "Type", !vm.drawMode) { vm.drawMode = false }
                        ModeButton(Icons.Rounded.Draw, "Draw", vm.drawMode) { vm.drawMode = true }
                    }
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Rounded.MoreVert, "More") }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(
                                text = { Text(if (page?.isFavorite == true) "Unpin" else "Pin to top") },
                                leadingIcon = { Icon(if (page?.isFavorite == true) Icons.Outlined.PushPin else Icons.Rounded.PushPin, null) },
                                onClick = { menu = false; vm.toggleFavorite() },
                            )
                            DropdownMenuItem(
                                text = { Text("Share or export…") },
                                leadingIcon = { Icon(Icons.Rounded.PictureAsPdf, null) },
                                onClick = { menu = false; focusManager.clearFocus(); keyboard?.hide(); sharing = true },
                            )
                            // A project's own note lives in its project until the project is exported.
                            if (page?.projectId == null) DropdownMenuItem(
                                text = { Text("Move to…") },
                                leadingIcon = { Icon(Icons.AutoMirrored.Rounded.DriveFileMove, null) },
                                onClick = { menu = false; moving = true },
                            )
                            HorizontalDivider()
                            PaperStyle.entries.forEach { p ->
                                DropdownMenuItem(
                                    text = { Text("${p.label()} paper") },
                                    leadingIcon = {
                                        Icon(Icons.Rounded.GridOn, null,
                                            tint = if (vm.paper == p) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                                    },
                                    onClick = { menu = false; vm.setPaperStyle(p) },
                                )
                            }
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text("Clear handwriting") },
                                leadingIcon = { Icon(Icons.Rounded.ClearAll, null) },
                                enabled = vm.ink.strokes.isNotEmpty(),
                                onClick = { menu = false; vm.ink.clear() },
                            )
                            DropdownMenuItem(
                                text = { Text("Move to trash", color = MaterialTheme.colorScheme.error) },
                                leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                                onClick = { menu = false; vm.trash(onBack) },
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.surface),
            )
            // The title lives here, above the page, so pinching the page never stretches or moves it.
            val crumbs = remember(page, pages) { vm.breadcrumbs() }
            NoteTitleBar(
                page = page,
                crumbs = crumbs,
                title = title,
                compact = scroll.value > 24,
                onTitle = { title = it; vm.setTitle(it.text) },
                onIcon = { showEmoji = true },
                onColor = { vm.setCover(it) },
                onOpenCrumb = onOpenPage,
                onTitleDone = { vm.focusFirstBlock() },
            )
          }
        },
        bottomBar = {
            AnimatedVisibility(
                visible = focusedBlock != null,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut(),
            ) {
                focusedBlock?.let { b ->
                    EditorToolbar(
                        block = b,
                        onType = { vm.setType(b, it) },
                        onInsert = { vm.insertFrom(b, it, onOpenPage) },
                        onIndent = { vm.indent(b, it) },
                        onMove = { vm.move(b, it) },
                        onDelete = { vm.delete(b) },
                        onDone = { focusManager.clearFocus(); keyboard?.hide() },
                    )
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
      // The toolbar sits beside (not inside) the inking surface, so its buttons get their own taps.
      Box(Modifier.fillMaxSize().padding(padding)) {
        BoxWithConstraints(
            Modifier.fillMaxSize()
                .pinchToZoom(zoom, scroll, hScroll, scope)
                .noteInkInput(
                    vm.ink, scroll, hScroll, density.density, { zoom.zoom }, { vm.drawMode }, { finger },
                    onDown = { vm.items.onPageDown(it) },
                    hitItem = { vm.items.hit(it) != null },
                    onPlaceText = { vm.addTextBox(it, pageWidth) },
                    writableFrom = { 0f },
                ),
        ) {
            val viewportDp = maxHeight
            pageWidth = maxWidth.value
            // The note is "infinite": there's always at least most of a screen of room below the last ink or item.
            val contentBottom = maxOf(vm.ink.bottom, vm.items.bottom)
            val z = zoom.zoom
            val minHeight = maxOf(viewportDp * 1.25f / z, (contentBottom + viewportDp.value * 0.9f / z).dp)
            // Typed text stays screen-wide; handwriting and pictures placed further right (a wide
            // OneNote page, say) widen the page so it scrolls sideways to them.
            val textWidth = maxWidth
            // Zoomed out, the paper still fills the screen.
            val canvasWidth = maxOf(maxWidth / z, (maxOf(vm.ink.right, vm.items.right) + 32f).dp)
            Box(Modifier.fillMaxSize().verticalScroll(scroll).horizontalScroll(hScroll)) {
              androidx.compose.runtime.CompositionLocalProvider(LocalDarkTheme provides (dark && !printing)) {
              MaterialTheme(colorScheme = if (printing) app.onespace.ui.theme.LightScheme else outerScheme, typography = outerType, shapes = outerShapes) {
              Box(
                  Modifier.zoomed(z).width(canvasWidth).drawWithContent {
                      printLayer.record { this@drawWithContent.drawContent() }
                      drawLayer(printLayer)
                  },
              ) {
                Canvas(Modifier.matchParentSize()) {
                    val d = density.density
                    withTransform({ scale(d, d, Offset.Zero) }) {
                        drawNotePaper(vm.paper, size.width / d, size.height / d, lineColor)
                    }
                }
                Column(Modifier.width(textWidth).heightIn(min = minHeight)) {
                    // Notes from before 1.35 had the title plate here, on the page. Measure it once,
                    // invisibly, so handwriting and pictures move up with the text that's now there.
                    if (needsLift && titleLoaded && page != null) {
                        val crumbs = remember(page, pages) { vm.breadcrumbs() }
                        val inside = remember(pages, pageId) { pages.values.count { it.parentId == pageId } }
                        Box(Modifier.layout { m, c ->
                            val pl = m.measure(c.copy(minHeight = 0, maxHeight = androidx.compose.ui.unit.Constraints.Infinity))
                            oldHeaderPx = pl.height
                            layout(0, 0) {}
                        }) {
                            PageHeader(
                                page = page, crumbs = crumbs, insideCount = inside, title = title,
                                onTitle = {}, onIcon = {}, onColor = {}, onOpenCrumb = {}, onTitleDone = {},
                            )
                        }
                    }
                    Spacer(Modifier.height(NoteTopGap.dp))
                    vm.blocks.forEachIndexed { index, b ->
                        key(b.id) {
                            Box(Modifier.widthIn(max = 840.dp).onGloballyPositioned {
                                vm.blockTops[b.id] = it.positionInParent().y / density.density
                                blockBottoms[b.id] = (it.positionInParent().y + it.size.height) / density.density
                                layoutTick++
                            }) {
                                BlockRow(
                                    vm = vm, block = b, index = index,
                                    child = b.childPageId?.let { pages[it] },
                                    onOpenPage = onOpenPage,
                                )
                            }
                        }
                    }
                    Box(
                        Modifier.fillMaxWidth().height(240.dp)
                            .clickable(remember { MutableInteractionSource() }, indication = null) { if (!vm.drawMode) vm.tapBelow() },
                    )
                }
                NoteItemsLayer(
                    vm.items, canvasWidth.value, vm::imageFile, onPutInText = vm::putInText,
                    textEditable = !vm.drawMode || vm.ink.tool == InkTool.TEXT,
                    imagesEditable = !vm.drawMode,
                )
                Canvas(Modifier.matchParentSize()) {
                    val d = density.density
                    withTransform({ scale(d, d, Offset.Zero) }) {
                        val sel = vm.ink.selection
                        val off = vm.ink.dragOffset
                        vm.ink.strokes.forEach { s ->
                            if (off != Offset.Zero && s.stroke.id in sel) translate(off.x, off.y) { s.draw(this, dark && !printing) }
                            else s.draw(this, dark && !printing)
                        }
                        vm.ink.live?.draw(this, dark && !printing)
                        val dash = PathEffect.dashPathEffect(floatArrayOf(6f, 5f))
                        vm.ink.lasso?.takeIf { it.size > 1 }?.let { pts ->
                            val path = Path().apply { moveTo(pts[0].x, pts[0].y); pts.drop(1).forEach { lineTo(it.x, it.y) } }
                            drawPath(path, selectColor, style = Stroke(1.4f, pathEffect = dash))
                        }
                        vm.ink.selectionBounds?.let { r ->
                            drawRoundRect(selectColor.copy(alpha = 0.08f), r.topLeft, r.size, CornerRadius(6f))
                            drawRoundRect(selectColor, r.topLeft, r.size, CornerRadius(6f), style = Stroke(1.4f, pathEffect = dash))
                        }
                        vm.ink.eraserAt?.let { drawCircle(Color.Gray.copy(alpha = 0.6f), 16f, it, style = Stroke(1.2f)) }
                    }
                }
              }
              }
              }
            }
        }
            // While zoomed, a chip shows how far; tap it to go back to normal size.
            AnimatedVisibility(
                visible = kotlin.math.abs(zoom.zoom - 1f) > 0.03f,
                enter = fadeIn(), exit = fadeOut(),
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 8.dp),
            ) {
                Surface(
                    onClick = {
                        val old = zoom.zoom
                        val x = hScroll.value / old
                        val y = scroll.value / old
                        zoom.zoom = 1f
                        scope.launch { withFrameNanos { }; hScroll.scrollTo(x.toInt()); scroll.scrollTo(y.toInt()) }
                    },
                    shape = RoundedCornerShape(50),
                    color = MaterialTheme.colorScheme.inverseSurface.copy(alpha = 0.85f),
                    contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                ) {
                    Text(
                        "${(zoom.zoom * 100).roundToInt()}% · Tap for 100%",
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    )
                }
            }
            AnimatedVisibility(
                visible = vm.drawMode,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut(),
                modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 16.dp),
            ) {
                InkToolbar(vm.ink, onPickImage = {
                    pickImage.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }, onToText = { toText = it })
            }
      }
    }
    }

    toText?.let { ids -> HandwritingSheet(vm, ids, onDismiss = { toText = null }) }
    if (vm.linkPromptFor != null) LinkPrompt(onCancel = vm::cancelLinkPrompt, onSubmit = vm::submitLink)
    if (showEmoji) {
        EmojiPickerSheet(onDismiss = { showEmoji = false }, onPick = { vm.setIcon(it); showEmoji = false })
    }
    if (sharing) ShareNoteSheet(tint = page?.let { pageTint(it) } ?: MaterialTheme.colorScheme.primary, onDismiss = { sharing = false }) { kind ->
        sharing = false
        when (kind) {
            ShareKind.PDF -> { vm.items.selected = null; vm.ink.clearSelection(); printing = true }
            ShareKind.MARKDOWN -> scope.launch {
                vm.saveNow()
                val md = runCatching { container.notesInterchange.noteMarkdown(pageId) }.getOrNull()
                if (md == null) { snackbar.showSnackbar("Couldn't export this note"); return@launch }
                runCatching { shareNoteMarkdown(context, title.text, md.first, md.second) }.onFailure { snackbar.showSnackbar("Couldn't make the Markdown file") }
            }
            ShareKind.WORD, ShareKind.COPY -> scope.launch {
                vm.saveNow()
                val doc = runCatching { container.notesInterchange.noteDoc(pageId, withPictures = kind == ShareKind.WORD) }.getOrNull()
                if (doc == null) { snackbar.showSnackbar("Couldn't export this note"); return@launch }
                if (kind == ShareKind.WORD) runCatching { shareNoteDocx(context, doc) }.onFailure { snackbar.showSnackbar("Couldn't make the Word document") }
                else {
                    // Markdown as the plain-text side, without the front matter block.
                    val md = runCatching { container.notesInterchange.noteMarkdown(pageId)?.first }.getOrNull()
                        ?.replace(Regex("""(?s)^---\n.*?\n---\n\n?"""), "")
                        ?.let { "# " + title.text.ifBlank { "Untitled" } + "\n\n" + it }
                    copyNoteFormatted(context, doc, md); snackbar.showSnackbar("Copied with formatting")
                }
            }
        }
    }
    if (moving) page?.let { p ->
        val data = remember(pages) { NotesData(pages.values.toList(), true) }
        MovePageSheet(data, p, onDismiss = { moving = false }) { vm.moveTo(it); moving = false }
    }
}
