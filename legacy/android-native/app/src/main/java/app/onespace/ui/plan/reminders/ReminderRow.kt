package app.onespace.ui.plan.reminders

import app.onespace.ui.plan.RemindersData
import app.onespace.ui.plan.RemindersViewModel
import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.projects.emoji
import app.onespace.ui.plan.projects.label
import app.onespace.ui.plan.rememberPhoto

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Event
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.OutlinedFlag
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.focus.focusRequester
import app.onespace.data.db.ReminderPhotoEntity
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.data.db.Priority
import app.onespace.data.db.ProjectEntity
import app.onespace.data.db.ReminderEntity
import app.onespace.data.db.ReminderRepeat
import app.onespace.data.repo.dueDate
import app.onespace.data.repo.dueTime
import app.onespace.data.repo.isOverdue
import app.onespace.data.repo.parseQuickAdd
import app.onespace.ui.theme.accentColor

// ---------------------------------------------------------------- Labels

@Composable
fun SwipeableReminder(
    r: ReminderEntity,
    vm: RemindersViewModel,
    data: RemindersData,
    showList: Boolean,
    accent: Color,
    onOpen: () -> Unit,
    onDelete: () -> Unit,
    onOpenProject: ((String) -> Unit)?,
    modifier: Modifier = Modifier,
    showProject: Boolean = true,
) {
    val state = rememberSwipeToDismissBoxState(
        confirmValueChange = { v ->
            when (v) {
                SwipeToDismissBoxValue.StartToEnd -> { vm.toggleFlag(r); false }
                SwipeToDismissBoxValue.EndToStart -> { onDelete(); true }
                else -> false
            }
        },
        positionalThreshold = { it * 0.35f },
    )
    SwipeToDismissBox(
        state = state,
        modifier = modifier,
        backgroundContent = {
            val toFlag = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
            val bg = if (toFlag) accentColor(2) else MaterialTheme.colorScheme.error
            Row(
                Modifier.fillMaxSize().background(bg).padding(horizontal = 24.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = if (toFlag) Arrangement.Start else Arrangement.End,
            ) {
                Icon(if (toFlag) Icons.Rounded.Flag else Icons.Rounded.DeleteOutline, null, tint = Color.White)
                Spacer(Modifier.width(8.dp))
                Text(if (toFlag) (if (r.flagged) "Unflag" else "Flag") else "Delete", color = Color.White, fontWeight = FontWeight.Medium)
            }
        },
    ) {
        ReminderRow(
            r = r,
            finishing = vm.finishing.containsKey(r.id),
            accent = accent,
            listName = if (showList) data.listMap[r.listId]?.let { (it.emoji?.plus(" ") ?: "") + it.title } else null,
            project = if (showProject) r.projectId?.let { data.projects[it] } else null,
            onToggle = { vm.toggle(r) },
            onClick = onOpen,
            onOpenProject = onOpenProject,
            subtasks = data.children[r.id].orEmpty(),
            photos = data.photos, photoFile = vm::photoFile,
            onToggleSubtask = { vm.toggleSubtask(it) },
        )
    }
}

@Composable
fun ReminderRow(
    r: ReminderEntity,
    finishing: Boolean,
    accent: Color,
    listName: String?,
    project: ProjectEntity?,
    onToggle: () -> Unit,
    onClick: () -> Unit,
    onOpenProject: ((String) -> Unit)? = null,
    background: Color = MaterialTheme.colorScheme.surface,
    subtasks: List<ReminderEntity> = emptyList(),
    photos: Map<String, List<ReminderPhotoEntity>> = emptyMap(),
    photoFile: ((String) -> java.io.File)? = null,
    onToggleSubtask: (ReminderEntity) -> Unit = {},
) {
    val done = r.completedAt != null || finishing
    val overdue = r.isOverdue()
    var expanded by rememberSaveable(r.id) { mutableStateOf(false) }
    var viewing by remember { mutableStateOf<ReminderPhotoEntity?>(null) }
    val own = photos[r.id].orEmpty()
    Column(Modifier.fillMaxWidth().background(background)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onClick)
                .padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = if (subtasks.isEmpty()) 10.dp else 2.dp),
            verticalAlignment = Alignment.Top,
        ) {
            CheckCircle(done, accent, onToggle)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f).padding(top = 2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (r.priority != Priority.NONE) {
                        Text(r.priority.marks() + " ", color = accent, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyLarge)
                    }
                    Text(
                        r.title, style = MaterialTheme.typography.bodyLarge,
                        color = if (done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        textDecoration = if (done) TextDecoration.LineThrough else null,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
                if (r.notes.isNotBlank()) {
                    Text(r.notes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                val due = dueLabel(r.dueDate(), r.dueTime())
                if (due != null || listName != null || project != null) {
                    Row(
                        Modifier.padding(top = 3.dp).horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (due != null) {
                            Text(
                                due, style = MaterialTheme.typography.labelMedium,
                                color = if (overdue && !done) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (r.repeat != ReminderRepeat.NONE) Icon(Icons.Rounded.Repeat, "Repeats", Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (listName != null) Text(listName, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (project != null) {
                            Text(
                                "${project.emoji} ${project.title}", style = MaterialTheme.typography.labelMedium,
                                color = accentColor(project.colorIndex),
                                modifier = Modifier.clip(RoundedCornerShape(6.dp))
                                    .background(accentColor(project.colorIndex).copy(alpha = 0.12f))
                                    .then(if (onOpenProject != null) Modifier.clickable { onOpenProject(project.id) } else Modifier)
                                    .padding(horizontal = 6.dp, vertical = 1.dp),
                            )
                        }
                    }
                }
                if (own.isNotEmpty() && photoFile != null) {
                    PhotoStrip(own, photoFile, 56, Modifier.padding(top = 8.dp)) { viewing = it }
                }
            }
            if (r.flagged) Icon(Icons.Rounded.Flag, "Flagged", Modifier.padding(top = 2.dp).size(20.dp), tint = accentColor(2))
        }
        if (subtasks.isNotEmpty()) {
            // The dropdown: tap to show or hide this reminder's subtasks.
            val n = subtasks.count { it.completedAt != null }
            val subPhotos = subtasks.sumOf { photos[it.id]?.size ?: 0 }
            val turn by animateFloatAsState(if (expanded) 180f else 0f, label = "chevron")
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(start = 56.dp, end = 16.dp, top = 4.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Rounded.ExpandMore, if (expanded) "Hide subtasks" else "Show subtasks", Modifier.size(18.dp).rotate(turn), tint = accent)
                Spacer(Modifier.width(4.dp))
                Text(
                    "Subtasks  $n of ${subtasks.size}" + if (subPhotos > 0) "  ·  $subPhotos photo${if (subPhotos == 1) "" else "s"}" else "",
                    style = MaterialTheme.typography.labelLarge, color = accent,
                )
                Spacer(Modifier.width(10.dp))
                LinearProgressIndicator(
                    progress = { n / subtasks.size.toFloat() }, color = accent, trackColor = accent.copy(alpha = 0.15f),
                    strokeCap = StrokeCap.Round, gapSize = 0.dp, drawStopIndicator = {},
                    modifier = Modifier.weight(1f).height(4.dp),
                )
            }
            AnimatedVisibility(expanded) {
                Column(Modifier.padding(start = 52.dp, end = 16.dp, bottom = 8.dp)) {
                    subtasks.forEach { st ->
                        val stDone = st.completedAt != null
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { onToggleSubtask(st) }.padding(vertical = 6.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            SmallCheck(stDone, accent)
                            Spacer(Modifier.width(10.dp))
                            Text(
                                st.title, style = MaterialTheme.typography.bodyMedium,
                                color = if (stDone) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                                textDecoration = if (stDone) TextDecoration.LineThrough else null,
                            )
                        }
                        val sp = photos[st.id].orEmpty()
                        if (sp.isNotEmpty() && photoFile != null) PhotoStrip(sp, photoFile, 44, Modifier.padding(start = 34.dp, bottom = 4.dp)) { viewing = it }
                    }
                }
            }
        }
    }
    viewing?.let { ph ->
        if (photoFile != null) PhotoFullScreen(photoFile(ph.file), onDismiss = { viewing = null }, onDelete = null)
    }
}

@Composable
private fun PhotoStrip(photos: List<ReminderPhotoEntity>, file: (String) -> java.io.File, size: Int, modifier: Modifier, onOpen: (ReminderPhotoEntity) -> Unit) {
    Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        photos.forEach { ph ->
            val bmp = rememberPhoto(file(ph.file), size * 4)
            Box(
                Modifier.size(size.dp).clip(RoundedCornerShape((size / 5).dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable { onOpen(ph) },
            ) { if (bmp != null) androidx.compose.foundation.Image(bmp, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop) }
        }
    }
}

/** A smaller, display-only check for subtasks; the whole row is the tap target. */
@Composable
fun SmallCheck(checked: Boolean, color: Color) {
    Box(
        Modifier.size(20.dp).clip(CircleShape).border(1.5.dp, color, CircleShape).background(if (checked) color else Color.Transparent),
        contentAlignment = Alignment.Center,
    ) { if (checked) Icon(Icons.Rounded.Check, null, Modifier.size(13.dp), tint = Color.White) }
}

@Composable
fun CheckCircle(checked: Boolean, color: Color, onClick: () -> Unit) {
    val fill by animateColorAsState(if (checked) color else Color.Transparent, label = "fill")
    val scale by animateFloatAsState(if (checked) 1f else 0.4f, spring(dampingRatio = 0.45f), label = "check")
    Box(
        Modifier.size(26.dp).clip(CircleShape).border(2.dp, color, CircleShape).background(fill).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (checked) Icon(Icons.Rounded.Check, "Done", Modifier.size(16.dp).scale(scale), tint = Color.White)
    }
}

// ---------------------------------------------------------------- Quick add

/** The always-there add bar. It understands "tomorrow 3pm", "Friday", "!!" and "#flag" as you type. */
@Composable
fun QuickAddBar(accent: Color, hint: String, autoFocus: Boolean = false, onAdd: (String, Boolean) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(autoFocus) { if (autoFocus) runCatching { kotlinx.coroutines.delay(350); focus.requestFocus() } }
    var flag by rememberSaveable { mutableStateOf(false) }
    val parsed = remember(text) { if (text.isBlank()) null else parseQuickAdd(text) }
    fun submit() { if (text.isNotBlank()) { onAdd(text, flag); text = ""; flag = false } }
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, tonalElevation = 3.dp) {
        Column(Modifier.navigationBarsPadding().imePadding().padding(horizontal = 12.dp, vertical = 8.dp)) {
            AnimatedVisibility(parsed != null && (parsed.date != null || parsed.priority != Priority.NONE || parsed.flagged),
                enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Row(Modifier.padding(start = 8.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    parsed?.date?.let { d ->
                        PreviewChip(Icons.Rounded.Event, dueLabel(d, parsed.time) ?: "", accent)
                    }
                    if (parsed != null && parsed.priority != Priority.NONE) PreviewChip(null, parsed.priority.marks() + " " + parsed.priority.name.lowercase().replaceFirstChar { it.uppercase() }, accent)
                    if (parsed?.flagged == true) PreviewChip(Icons.Rounded.Flag, "Flagged", accentColor(2))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextField(
                    value = text, onValueChange = { text = it },
                    placeholder = { Text(hint) },
                    leadingIcon = { Icon(Icons.Rounded.Add, null, tint = accent) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    shape = RoundedCornerShape(18.dp),
                    colors = TextFieldDefaults.colors(
                        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                        focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
                        unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
                    ),
                    modifier = Modifier.weight(1f).focusRequester(focus),
                )
                IconButton(onClick = { flag = !flag }) {
                    Icon(if (flag) Icons.Rounded.Flag else Icons.Rounded.OutlinedFlag, "Flag", tint = if (flag) accentColor(2) else MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Box(
                    Modifier.size(44.dp).clip(CircleShape).background(if (text.isBlank()) MaterialTheme.colorScheme.surfaceContainerHighest else accent)
                        .clickable(enabled = text.isNotBlank()) { submit() },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.ArrowUpward, "Add", tint = if (text.isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else Color.White) }
            }
        }
    }
}
