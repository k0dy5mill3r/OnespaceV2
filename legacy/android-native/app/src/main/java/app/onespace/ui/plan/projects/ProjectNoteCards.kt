package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color
import app.onespace.ui.plan.shortLabel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.StickyNote2
import androidx.compose.material.icons.rounded.AddLink
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.data.db.PageEntity
import app.onespace.util.toLocalDate

@Composable
private fun NotesCard(
    notes: List<PageEntity>,
    onOpen: (String) -> Unit,
    onUnlink: (String) -> Unit,
    onLink: () -> Unit,
    onNew: () -> Unit,
) {
    Column {
        if (notes.isNotEmpty()) {
            Card(
                shape = RoundedCornerShape(22.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            ) {
                notes.forEachIndexed { i, n ->
                    if (i > 0) HorizontalDivider(Modifier.padding(start = 64.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                    ListItem(
                        leadingContent = { Text(n.icon ?: "📄", fontSize = 22.sp) },
                        headlineContent = { Text(n.title.ifBlank { "Untitled" }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingContent = { Text("Edited ${n.updatedAt.toLocalDate().shortLabel()}") },
                        trailingContent = { IconButton(onClick = { onUnlink(n.id) }) { Icon(Icons.Rounded.LinkOff, "Unlink") } },
                        colors = androidx.compose.material3.ListItemDefaults.colors(containerColor = Color.Transparent),
                        modifier = Modifier.clickable { onOpen(n.id) },
                    )
                }
            }
        } else {
            Text(
                "Link plans, measurements or sketches from Notes. You can also link a note to this project from the note itself.",
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            FilledTonalButton(onClick = onLink) {
                Icon(Icons.Rounded.AddLink, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("Link a note")
            }
            OutlinedButton(onClick = onNew) {
                Icon(Icons.AutoMirrored.Rounded.StickyNote2, null, Modifier.size(18.dp)); Spacer(Modifier.width(8.dp)); Text("New note")
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LinkNoteSheet(
    pages: List<PageEntity>,
    linked: Set<String>,
    onDismiss: () -> Unit,
    onLink: (String) -> Unit,
    onUnlink: (String) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val shown = remember(pages, query) {
        pages.filter { query.isBlank() || it.title.contains(query.trim(), ignoreCase = true) }
            .sortedByDescending { it.updatedAt }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().imePadding()) {
            Text("Link notes", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))
            OutlinedTextField(
                query, { query = it }, placeholder = { Text("Search notes") }, singleLine = true,
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            )
            LazyColumn(Modifier.heightIn(max = 480.dp)) {
                items(shown, key = { it.id }) { pg ->
                    val on = pg.id in linked
                    ListItem(
                        leadingContent = { Text(pg.icon ?: "📄", fontSize = 22.sp) },
                        headlineContent = { Text(pg.title.ifBlank { "Untitled" }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        trailingContent = {
                            androidx.compose.material3.Checkbox(on, { if (it) onLink(pg.id) else onUnlink(pg.id) })
                        },
                        modifier = Modifier.clickable { if (on) onUnlink(pg.id) else onLink(pg.id) },
                    )
                }
                if (shown.isEmpty()) item {
                    Text("No notes match.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(20.dp))
                }
            }
            TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End).padding(8.dp)) { Text("Done") }
        }
    }
}

// ---------------------------------------------------------------- Edit details
