package app.onespace.ui.notes.editor

import app.onespace.ui.notes.browse.pageTintIndex










import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.AddReaction
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Palette
import app.onespace.data.db.PageEntity


import androidx.compose.material.icons.rounded.Check
import androidx.compose.foundation.border
import androidx.compose.animation.AnimatedVisibility
import app.onespace.ui.ink.label
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.onespace.ui.theme.Accents
import app.onespace.ui.theme.accentColor
import app.onespace.util.relativeTime

/** The color of the page being edited, for headings, bullets, checks and callouts. */
internal val LocalPageTint = compositionLocalOf { Color.Unspecified }

internal val LocalPlainInk = compositionLocalOf { false }

@Composable
internal fun pageTintNow(): Color = LocalPageTint.current.takeOrElse { MaterialTheme.colorScheme.primary }

/**
 * The top of a page: a plate in the page's color with its icon tile, the notebooks it sits in, its
 * name, and when it was started and last edited. The color dot opens the palette.
 */
@Composable
internal fun PageHeader(
    page: PageEntity?,
    crumbs: List<PageEntity>,
    insideCount: Int,
    title: TextFieldValue,
    onTitle: (TextFieldValue) -> Unit,
    onIcon: () -> Unit,
    onColor: (Int?) -> Unit,
    onOpenCrumb: (String) -> Unit,
    onTitleDone: () -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "Name this note",
    insideLabel: String? = null,
) {
    val tint = pageTintNow()
    var picking by rememberSaveable { mutableStateOf(false) }
    Column(
        modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 8.dp)
            .clip(RoundedCornerShape(22.dp))
            .background(Brush.linearGradient(listOf(tint.copy(alpha = 0.22f), tint.copy(alpha = 0.06f))))
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        if (crumbs.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                crumbs.forEachIndexed { i, c ->
                    if (i > 0) Icon(
                        Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(16.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(
                        Modifier.clip(CircleShape).background(MaterialTheme.colorScheme.surface.copy(alpha = 0.7f))
                            .clickable(onClickLabel = "Open") { onOpenCrumb(c.id) }.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        c.icon?.let { Text(it, fontSize = 13.sp); Spacer(Modifier.width(5.dp)) }
                        Text(
                            c.title.ifBlank { "Untitled" }, style = MaterialTheme.typography.labelMedium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 160.dp),
                        )
                    }
                }
            }
        }
        // One compact row: the icon, the name, and the color dot.
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                // Just the emoji, no square behind it (kody's call).
                Modifier.size(44.dp).clip(RoundedCornerShape(12.dp))
                    .clickable(onClickLabel = "Choose an icon", onClick = onIcon),
                contentAlignment = Alignment.Center,
            ) {
                if (page?.icon != null) Text(page.icon, fontSize = 30.sp)
                else Icon(Icons.Rounded.AddReaction, "Choose an icon", Modifier.size(24.dp), tint = tint)
            }
            Spacer(Modifier.width(10.dp))
            Box(Modifier.weight(1f)) {
                val titleStyle = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.SemiBold)
                if (title.text.isEmpty()) {
                    Text(placeholder, style = titleStyle, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.32f))
                }
                BasicTextField(
                    value = title,
                    onValueChange = { v -> if (!v.text.contains('\n')) onTitle(v) else onTitleDone() },
                    textStyle = titleStyle.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(tint),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                    keyboardActions = KeyboardActions(onNext = { onTitleDone() }),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(tint)
                    .border(2.dp, MaterialTheme.colorScheme.surface.copy(alpha = 0.8f), CircleShape)
                    .clickable(onClickLabel = "Page color") { picking = !picking },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Rounded.Palette, "Page color", Modifier.size(15.dp), tint = Color.White) }
        }
        AnimatedVisibility(picking) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                // "Auto" keeps the color the page was given from its id.
                Swatch(page?.let { accentColor(pageTintIndex(it.copy(coverColor = null))) } ?: tint, page?.coverColor == null, "Automatic color", auto = true) {
                    onColor(null)
                }
                Accents.forEachIndexed { i, a ->
                    Swatch(accentColor(i), page?.coverColor == i, a.name) { onColor(i) }
                }
            }
        }
        if (page != null) {
            val started = remember(page.createdAt) {
                val t = java.time.Instant.ofEpochMilli(page.createdAt).atZone(java.time.ZoneId.systemDefault())
                t.format(java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy"))
            }
            val meta = buildList {
                add("Started $started")
                add("edited ${relativeTime(page.updatedAt)}")
                if (insideLabel != null) add(insideLabel)
                else if (insideCount > 0) add("$insideCount ${if (insideCount == 1) "page" else "pages"} inside")
            }.joinToString("  ·  ")
            Text(
                meta, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 54.dp, top = 2.dp),
            )
        }
    }
}

@Composable
private fun Swatch(color: Color, selected: Boolean, label: String, auto: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.size(32.dp).clip(CircleShape).background(color)
            .border(if (selected) 3.dp else 0.dp, if (selected) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape)
            .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        when {
            auto -> Icon(Icons.Rounded.AutoAwesome, label, Modifier.size(16.dp), tint = Color.White)
            selected -> Icon(Icons.Rounded.Check, label, Modifier.size(16.dp), tint = Color.White)
        }
    }
}
