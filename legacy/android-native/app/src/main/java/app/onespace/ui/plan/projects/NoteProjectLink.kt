package app.onespace.ui.plan.projects

import app.onespace.ui.plan.NewProjectDialog
import app.onespace.ui.plan.NoteProjectsViewModel
import app.onespace.ui.plan.color
import app.onespace.ui.plan.label
import app.onespace.ui.plan.reminders.label

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Construction
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.data.db.ProjectStatus
import app.onespace.ui.theme.accentColor

/** Chips under a note's title for the projects it belongs to. */
@Composable
fun LinkedProjectChips(vm: NoteProjectsViewModel, onOpenProject: (String) -> Unit, onManage: () -> Unit, modifier: Modifier = Modifier) {
    val projects by vm.projects.collectAsStateWithLifecycle()
    val linked by vm.linked.collectAsStateWithLifecycle()
    val shown = projects.filter { it.id in linked }
    if (shown.isEmpty()) return
    Row(modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        shown.forEach { p ->
            val c = accentColor(p.colorIndex)
            AssistChip(
                onClick = { onOpenProject(p.id) },
                label = { Text(p.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                leadingIcon = { ProjectIcon(p, 20.dp) },
                colors = AssistChipDefaults.assistChipColors(containerColor = c.copy(alpha = 0.12f), labelColor = c),
                border = null,
                shape = RoundedCornerShape(10.dp),
            )
        }
        TextButton(onClick = onManage) { Icon(Icons.Rounded.Add, "Link to another project", Modifier.size(18.dp)) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LinkToProjectSheet(vm: NoteProjectsViewModel, noteTitle: String, onDismiss: () -> Unit) {
    val projects by vm.projects.collectAsStateWithLifecycle()
    val linked by vm.linked.collectAsStateWithLifecycle()
    var creating by remember { mutableStateOf(false) }
    val sorted = projects.sortedWith(compareBy({ it.id !in linked }, { it.status == ProjectStatus.DONE }, { -it.updatedAt }))
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding()) {
            Text("Link to a project", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))
            Text(
                "The note shows up on the project's page, and the project shows here under the title.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
            )
            LazyColumn(Modifier.heightIn(max = 460.dp)) {
                items(sorted, key = { it.id }) { p ->
                    val on = p.id in linked
                    ListItem(
                        leadingContent = { ProjectIcon(p, 32.dp) },
                        headlineContent = { Text(p.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingContent = { Text(listOfNotNull(p.status.label(), p.area.takeIf { it.isNotBlank() }).joinToString("  ·  ")) },
                        trailingContent = { Checkbox(on, { vm.toggle(p.id) }) },
                        modifier = Modifier.clickable { vm.toggle(p.id) },
                    )
                }
                if (sorted.isEmpty()) item {
                    Row(Modifier.fillMaxWidth().padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.Construction, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.width(12.dp))
                        Text("No projects yet. Start one for this note.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(8.dp)) {
                TextButton(onClick = { creating = true }) {
                    Icon(Icons.Rounded.Add, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("New project")
                }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onDismiss) { Text("Done") }
            }
        }
    }
    if (creating) NewProjectDialog(initialTitle = noteTitle, onDismiss = { creating = false }) { title, emoji, color, notesParent, iconPhoto ->
        creating = false
        vm.createAndLink(title, emoji, color, notesParent, iconPhoto)
    }
}
