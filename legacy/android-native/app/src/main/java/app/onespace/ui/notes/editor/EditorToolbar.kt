package app.onespace.ui.notes.editor











import androidx.compose.ui.draw.rotate
import androidx.compose.material.icons.rounded.TaskAlt


import androidx.compose.animation.AnimatedVisibility
import app.onespace.ui.ink.label
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.FormatIndentDecrease
import androidx.compose.material.icons.automirrored.rounded.FormatIndentIncrease
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.FormatListBulleted
import androidx.compose.material.icons.rounded.FormatListNumbered
import androidx.compose.material.icons.rounded.FormatQuote
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.KeyboardHide
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.data.db.BlockType

@Composable
internal fun ModeButton(icon: ImageVector, label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.clip(CircleShape)
            .background(if (selected) MaterialTheme.colorScheme.primary else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, label, Modifier.size(18.dp), tint = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant)
        if (selected) {
            Spacer(Modifier.width(6.dp))
            Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onPrimary)
        }
    }
}

/**
 * The floating writing bar over the keyboard: + opens the insert palette above it, then the block
 * styles, then arranging tools.
 */
@Composable
internal fun EditorToolbar(
    block: EditorBlock,
    onType: (BlockType) -> Unit,
    onInsert: (BlockType) -> Unit,
    onIndent: (Int) -> Unit,
    onMove: (Int) -> Unit,
    onDelete: () -> Unit,
    onDone: () -> Unit,
) {
    val tint = pageTintNow()
    var inserting by remember { mutableStateOf(false) }
    val turn by androidx.compose.animation.core.animateFloatAsState(if (inserting) 45f else 0f, label = "insert")
    Box(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal = 10.dp, vertical = 8.dp)) {
        Surface(
            shape = RoundedCornerShape(26.dp), tonalElevation = 3.dp, shadowElevation = 10.dp,
            color = MaterialTheme.colorScheme.surfaceContainerHigh, modifier = Modifier.fillMaxWidth(),
        ) {
            Column {
                AnimatedVisibility(inserting) {
                    Column(Modifier.padding(start = 8.dp, end = 8.dp, top = 10.dp)) {
                        Text(
                            "Insert", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(start = 8.dp, bottom = 4.dp),
                        )
                        InsertGrid(BlockOptions) { o -> inserting = false; onInsert(o.type) }
                    }
                }
                Row(Modifier.heightIn(min = 56.dp).padding(start = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(42.dp).clip(CircleShape).background(if (inserting) tint else tint.copy(alpha = 0.16f))
                            .clickable(onClickLabel = if (inserting) "Close insert" else "Insert") { inserting = !inserting },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            Icons.Rounded.Add, if (inserting) "Close insert" else "Insert",
                            Modifier.size(24.dp).rotate(turn), tint = if (inserting) Color.White else tint,
                        )
                    }
                    Row(
                        Modifier.weight(1f).horizontalScroll(rememberScrollState()).padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        listOf(BlockType.PARAGRAPH to "Aa", BlockType.H1 to "H1", BlockType.H2 to "H2", BlockType.H3 to "H3").forEach { (t, label) ->
                            val sel = block.type == t
                            Box(
                                Modifier.padding(2.dp).size(40.dp).clip(RoundedCornerShape(13.dp))
                                    .background(if (sel) tint.copy(alpha = 0.18f) else Color.Transparent)
                                    .clickable { onType(t) },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    label, fontWeight = FontWeight.Bold, fontSize = 14.sp,
                                    color = if (sel) tint else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        ToolIcon(Icons.Rounded.TaskAlt, "To-do", block.type == BlockType.TODO) { onType(BlockType.TODO) }
                        ToolIcon(Icons.Rounded.FormatListBulleted, "Bulleted list", block.type == BlockType.BULLET) { onType(BlockType.BULLET) }
                        ToolIcon(Icons.Rounded.FormatListNumbered, "Numbered list", block.type == BlockType.NUMBERED) { onType(BlockType.NUMBERED) }
                        ToolIcon(Icons.Rounded.FormatQuote, "Quote", block.type == BlockType.QUOTE) { onType(BlockType.QUOTE) }
                        ToolIcon(Icons.Rounded.Lightbulb, "Callout", block.type == BlockType.CALLOUT) { onType(BlockType.CALLOUT) }
                        ToolIcon(Icons.Rounded.Code, "Code", block.type == BlockType.CODE) { onType(BlockType.CODE) }
                        Box(Modifier.padding(horizontal = 6.dp).width(1.dp).height(24.dp).background(MaterialTheme.colorScheme.outlineVariant))
                        ToolIcon(Icons.AutoMirrored.Rounded.FormatIndentIncrease, "Indent", false) { onIndent(1) }
                        ToolIcon(Icons.AutoMirrored.Rounded.FormatIndentDecrease, "Outdent", false) { onIndent(-1) }
                        ToolIcon(Icons.Rounded.KeyboardArrowUp, "Move up", false) { onMove(-1) }
                        ToolIcon(Icons.Rounded.KeyboardArrowDown, "Move down", false) { onMove(1) }
                        ToolIcon(Icons.Rounded.DeleteOutline, "Delete block", false, onDelete)
                    }
                    IconButton(onClick = onDone) { Icon(Icons.Rounded.KeyboardHide, "Done editing") }
                }
            }
        }
    }
}

@Composable
private fun ToolIcon(icon: ImageVector, desc: String, selected: Boolean, onClick: () -> Unit) {
    val tint = pageTintNow()
    Box(
        Modifier.padding(2.dp).size(40.dp).clip(RoundedCornerShape(13.dp))
            .background(if (selected) tint.copy(alpha = 0.18f) else Color.Transparent)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, desc, Modifier.size(22.dp), tint = if (selected) tint else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
