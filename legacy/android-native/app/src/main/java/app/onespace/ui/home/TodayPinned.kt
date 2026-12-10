package app.onespace.ui.home

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.onespace.data.db.PageEntity
import app.onespace.ui.components.SectionHeader
import app.onespace.ui.notes.browse.PageGlyph
import app.onespace.ui.theme.accentColor
import app.onespace.util.relativeTime

/** Pinned notes on Today: a row of cards, or a hint on how to pin one. */
fun LazyListScope.pinnedSection(
    pinned: List<PageEntity>?,
    onOpenNote: (String) -> Unit,
    onUnpin: (String) -> Unit,
    onOpenNotes: () -> Unit,
) {
    if (pinned == null) return
    item(key = "h-pinned") { SectionHeader("Pinned notes", actionLabel = "Notes", onAction = onOpenNotes) }
    if (pinned.isEmpty()) {
        item(key = "pinned-empty") {
            Card(
                onClick = onOpenNotes,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.PushPin, null, tint = MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.width(14.dp))
                    Column {
                        Text("Keep your go-to notes here", style = MaterialTheme.typography.titleSmall)
                        Text(
                            "Pin a note from its ⋮ menu, or long-press it in Notes.",
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        return
    }
    item(key = "pinned") {
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(pinned, key = { it.id }) { p -> PinnedCard(p, { onOpenNote(p.id) }, { onUnpin(p.id) }, Modifier.width(156.dp).height(120.dp)) }
        }
    }
}

/** A pinned note: tap to open, long-press to unpin. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PinnedCard(p: PageEntity, onOpen: () -> Unit, onUnpin: () -> Unit, modifier: Modifier) {
    var menu by remember { mutableStateOf(false) }
    Box(modifier) {
        Box(
            Modifier.fillMaxSize().clip(RoundedCornerShape(20.dp))
                .background(app.onespace.ui.notes.browse.pageTint(p).copy(alpha = 0.16f))
                .combinedClickable(onClick = onOpen, onLongClick = { menu = true }),
        ) {
            Column(Modifier.padding(14.dp)) {
                Row(verticalAlignment = Alignment.Top) {
                    app.onespace.ui.notes.browse.PageTile(p, size = 34, corner = 11)
                    Spacer(Modifier.weight(1f))
                    Icon(Icons.Rounded.PushPin, "Pinned", Modifier.size(16.dp), tint = app.onespace.ui.notes.browse.pageTint(p))
                }
                Spacer(Modifier.weight(1f))
                Text(p.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(relativeTime(p.updatedAt), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem(text = { Text("Unpin") }, leadingIcon = { Icon(Icons.Outlined.PushPin, null) }, onClick = { menu = false; onUnpin() })
        }
    }
}
