package app.onespace.ui.notes.editor

import app.onespace.ui.notes.browse.PageTile

import androidx.compose.ui.graphics.luminance









import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.foundation.layout.offset
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import app.onespace.data.db.PageEntity


import androidx.compose.ui.unit.isSpecified
import androidx.compose.material.icons.rounded.Check
import androidx.compose.foundation.border
import androidx.compose.ui.platform.LocalDensity
import app.onespace.ui.components.appContainer
import app.onespace.ui.ink.label
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.PopupProperties
import app.onespace.data.db.BlockType
import app.onespace.ui.theme.MonoStyle

/** Code blocks are always dark, in light and dark themes alike. */
private val CodeBackground = Color(0xFF1E1C27)

private val CodeText = Color(0xFFE9E6F2)

@Composable
private fun styleFor(type: BlockType): TextStyle {
    val t = MaterialTheme.typography
    val color = MaterialTheme.colorScheme.onSurface
    return when (type) {
        BlockType.H1 -> t.headlineMedium.copy(fontWeight = FontWeight.SemiBold, color = color)
        BlockType.H2 -> t.headlineSmall.copy(fontWeight = FontWeight.SemiBold, color = color)
        BlockType.H3 -> t.titleLarge.copy(fontWeight = FontWeight.SemiBold, color = pageTintNow())
        BlockType.QUOTE -> t.bodyLarge.copy(fontFamily = FontFamily.Serif, fontStyle = FontStyle.Italic, fontSize = 19.sp, lineHeight = 28.sp, color = color)
        BlockType.CODE -> MonoStyle.copy(color = CodeText)
        else -> t.bodyLarge.copy(color = color)
    }
}

private fun placeholderFor(type: BlockType) = when (type) {
    BlockType.H1 -> "Heading 1"
    BlockType.H2 -> "Heading 2"
    BlockType.H3 -> "Heading 3"
    BlockType.TODO -> "Something to do"
    BlockType.BULLET, BlockType.NUMBERED -> "List item"
    BlockType.QUOTE -> "Words worth quoting"
    BlockType.CALLOUT -> "Something worth noticing"
    BlockType.CODE -> "Code"
    else -> "Write, or type / to insert"
}

/** The height of one line of [style], to center markers (bullets, checks) on the first line. */
@Composable
private fun lineHeightOf(style: TextStyle) = with(LocalDensity.current) {
    (if (style.lineHeight.isSpecified) style.lineHeight else style.fontSize * 1.4f).toDp()
}

@Composable
internal fun BlockRow(
    vm: PageEditorViewModel,
    block: EditorBlock,
    index: Int,
    child: PageEntity?,
    onOpenPage: (String) -> Unit,
) {
    // Writing is in plain ink colors. Only the lines a project writes into its page use the note's color.
    if (!isProjectLine(block.id) && LocalPlainInk.current.not()) {
        CompositionLocalProvider(LocalPageTint provides MaterialTheme.colorScheme.onSurface, LocalPlainInk provides true) {
            BlockRow(vm, block, index, child, onOpenPage)
        }
        return
    }
    val plain = LocalPlainInk.current
    val type = block.type
    val tint = pageTintNow()
    val topPad = when (type) {
        BlockType.H1 -> 20.dp
        BlockType.H2 -> 14.dp
        BlockType.H3 -> 10.dp
        BlockType.CALLOUT, BlockType.CODE, BlockType.QUOTE -> 6.dp
        else -> 2.dp
    }
    val rowMod = Modifier.fillMaxWidth().padding(start = 24.dp + (block.indent * 24).dp, end = 20.dp, top = topPad, bottom = 2.dp)

    when (type) {
        BlockType.DIVIDER -> {
            // A break between sections: three dots in the page's color.
            Row(rowMod.padding(vertical = 16.dp), horizontalArrangement = Arrangement.Center) {
                repeat(3) { i ->
                    if (i > 0) Spacer(Modifier.width(12.dp))
                    Box(Modifier.size(6.dp).clip(CircleShape).background(tint.copy(alpha = 0.7f)))
                }
            }
            return
        }
        BlockType.IMAGE -> {
            InlinePicture(
                file = vm.imageFile(block.text),
                canMoveUp = index > 0, canMoveDown = index < vm.blocks.lastIndex,
                onTap = { vm.lineAfter(block) },
                onMove = { vm.move(block, it) },
                onFloat = { vm.letFloat(block, it) },
                onRemove = { vm.removeImage(block) },
                modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
            )
            return
        }
        BlockType.LINK -> {
            LinkCard(
                url = block.text, previews = appContainer().linkPreviews,
                canMoveUp = index > 0, canMoveDown = index < vm.blocks.lastIndex,
                onMove = { vm.move(block, it) },
                onShowAsText = { vm.linkToText(block) },
                onRemove = { vm.removeLink(block) },
                modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 6.dp, bottom = 6.dp),
            )
            return
        }
        BlockType.PAGE -> {
            if (child == null) return
            // A page inside this one, as a small card with its tile.
            Row(
                rowMod.padding(vertical = 2.dp).clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .clickable { block.childPageId?.let(onOpenPage) }
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PageTile(child, size = 34, corner = 11)
                Spacer(Modifier.width(12.dp))
                Text(
                    child.title.ifBlank { "Untitled" },
                    style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Medium),
                    color = MaterialTheme.colorScheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, "Open", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            return
        }
        else -> Unit
    }

    val container: Modifier = when (type) {
        BlockType.CALLOUT -> Modifier.clip(RoundedCornerShape(16.dp)).background(tint.copy(alpha = 0.13f))
            .drawBehind { drawRect(tint, size = androidx.compose.ui.geometry.Size(4.dp.toPx(), size.height)) }
            .padding(start = 16.dp, top = 12.dp, end = 12.dp, bottom = 12.dp)
        BlockType.CODE -> Modifier.clip(RoundedCornerShape(14.dp)).background(CodeBackground).padding(14.dp)
        else -> Modifier
    }
    val style = styleFor(type)
    val line = lineHeightOf(style)

    Box(rowMod) {
        Row(container.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            when (type) {
                BlockType.H1 -> Box(Modifier.padding(end = 12.dp).height(line), contentAlignment = Alignment.Center) {
                    Box(Modifier.width(5.dp).height(line * 0.72f).clip(RoundedCornerShape(3.dp)).background(if (plain) tint.copy(alpha = 0.3f) else tint))
                }
                BlockType.BULLET -> Box(Modifier.width(24.dp).height(line), contentAlignment = Alignment.CenterStart) {
                    if (block.indent % 2 == 0) Box(Modifier.padding(start = 4.dp).size(7.dp).clip(CircleShape).background(tint))
                    else Box(Modifier.padding(start = 4.dp).size(7.dp).border(1.6.dp, tint, CircleShape))
                }
                BlockType.NUMBERED -> Text(
                    "${vm.numberFor(index)}", style = style.copy(color = tint, fontWeight = FontWeight.SemiBold),
                    modifier = Modifier.widthIn(min = 24.dp).padding(end = 6.dp),
                )
                BlockType.TODO -> TodoBox(block.checked, style) { vm.toggleChecked(block) }
                BlockType.QUOTE -> Box(Modifier.padding(end = 10.dp).width(24.dp).height(line)) {
                    Text(
                        "“", color = tint, fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold,
                        fontSize = 44.sp, lineHeight = 44.sp, modifier = Modifier.offset(y = (-4).dp),
                    )
                }
                BlockType.CALLOUT -> Box(Modifier.padding(end = 10.dp).height(line), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Lightbulb, null, Modifier.size(20.dp), tint = tint)
                }
                else -> Unit
            }
            BlockTextField(vm, block, Modifier.weight(1f))
        }
        DropdownMenu(
            expanded = vm.slashFor == block.id,
            onDismissRequest = { vm.dismissSlash() },
            properties = PopupProperties(focusable = false),
            shape = RoundedCornerShape(22.dp),
        ) {
            val q = vm.slashQuery.lowercase()
            val options = BlockOptions.filter { q.isEmpty() || it.label.lowercase().contains(q) || it.hint.lowercase().contains(q) }
            Column(Modifier.width(300.dp).padding(horizontal = 8.dp)) {
                Text(
                    if (options.isEmpty()) "Nothing matches \"$q\"" else "Insert",
                    style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 8.dp, top = 4.dp, bottom = 6.dp),
                )
                InsertGrid(options) { o ->
                    if (o.type == BlockType.PAGE) vm.slashSubPage(block, onOpenPage) else vm.applySlash(block, o.type)
                }
            }
        }
    }
}

/** Block choices as tiles, three to a row. */
@Composable
internal fun InsertGrid(options: List<BlockOption>, onPick: (BlockOption) -> Unit) {
    val tint = pageTintNow()
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        options.chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                row.forEach { o ->
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).clickable(onClickLabel = o.hint) { onPick(o) }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            Modifier.size(42.dp).clip(RoundedCornerShape(13.dp)).background(tint.copy(alpha = 0.15f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (o.badge != null) Text(o.badge, color = tint, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            else Icon(o.icon, null, Modifier.size(22.dp), tint = tint)
                        }
                        Spacer(Modifier.height(5.dp))
                        Text(
                            o.label, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        )
                    }
                }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun BlockTextField(vm: PageEditorViewModel, block: EditorBlock, modifier: Modifier) {
    val focus = remember { FocusRequester() }
    val target = vm.focusTarget
    LaunchedEffect(target) {
        if (target != null && target.blockId == block.id) {
            val pos = target.cursor.coerceIn(0, block.text.length)
            block.value = block.value.copy(selection = TextRange(pos))
            runCatching { focus.requestFocus() }
            vm.consumeFocus()
        }
    }
    val v = block.value
    // A zero-width sentinel lets us see backspace at the start of a block on every keyboard.
    val display = TextFieldValue(
        text = ZWSP + v.text,
        selection = TextRange(v.selection.start + 1, v.selection.end + 1),
        composition = v.composition?.let { TextRange(it.start + 1, it.end + 1) },
    )
    val style = styleFor(block.type).let {
        if (block.type == BlockType.TODO && block.checked) it.copy(
            textDecoration = TextDecoration.LineThrough,
            color = it.color.copy(alpha = 0.45f),
        ) else it
    }
    var focused by remember { mutableStateOf(false) }
    Box(modifier) {
        if (v.text.isEmpty() && (focused || block.type != BlockType.PARAGRAPH)) {
            Text(placeholderFor(block.type), style = style.copy(color = style.color.copy(alpha = 0.32f)))
        }
        BasicTextField(
            value = display,
            onValueChange = { nv ->
                if (!nv.text.startsWith(ZWSP)) {
                    val stripped = nv.text.replace(ZWSP.toString(), "")
                    if (stripped == v.text) vm.onBackspaceAtStart(block)
                    else vm.onValueChange(block, TextFieldValue(stripped, TextRange(0)))
                } else {
                    val raw = nv.text.substring(1).replace(ZWSP.toString(), "")
                    fun m(i: Int) = (i - 1).coerceIn(0, raw.length)
                    vm.onValueChange(
                        block,
                        TextFieldValue(
                            raw, TextRange(m(nv.selection.start), m(nv.selection.end)),
                            nv.composition?.let { TextRange(m(it.start), m(it.end)) },
                        ),
                    )
                }
            },
            textStyle = style,
            cursorBrush = SolidColor(if (block.type == BlockType.CODE) CodeText else pageTintNow()),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) vm.focusedId = block.id
                else if (vm.focusedId == block.id) vm.focusedId = null
            },
        )
    }
}

/**
 * The to-do check: a round mark that fills with the page's color, sized to the first line of text
 * and centred on it, so it lines up however the text wraps.
 */
@Composable
private fun TodoBox(checked: Boolean, style: TextStyle, onToggle: () -> Unit) {
    val line = lineHeightOf(style)
    val tint = pageTintNow()
    val fill by androidx.compose.animation.animateColorAsState(if (checked) tint else Color.Transparent, label = "check")
    val scale by androidx.compose.animation.core.animateFloatAsState(if (checked) 1f else 0.4f, label = "tick")
    Box(
        Modifier.padding(end = 10.dp).height(line).width(24.dp)
            .clip(CircleShape)
            .clickable(onClickLabel = if (checked) "Mark not done" else "Mark done", onClick = onToggle),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(21.dp).clip(CircleShape).background(fill)
                .border(1.8.dp, if (checked) tint else MaterialTheme.colorScheme.onSurfaceVariant, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) Icon(Icons.Rounded.Check, null, Modifier.size(15.dp).graphicsLayer { scaleX = scale; scaleY = scale }, tint = if (tint.luminance() > 0.6f) Color.Black else Color.White)
        }
    }
}
