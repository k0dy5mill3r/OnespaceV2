package app.onespace.ui.notes.editor

import app.onespace.ui.notes.browse.pageTint
import app.onespace.ui.notes.browse.pageTintIndex

import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddReaction
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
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
import app.onespace.data.db.PageEntity
import app.onespace.ui.theme.Accents
import app.onespace.ui.theme.accentColor
import app.onespace.util.relativeTime

/** Room above the first line of a note, now that the title sits above the page. */
const val NoteTopGap = 12f

/**
 * A note's title, pinned between the toolbar and the page. It never zooms with the page, so it
 * stays sharp and in place while you pinch. Scrolled down it folds to a single line.
 */
@Composable
fun NoteTitleBar(
    page: PageEntity?,
    crumbs: List<PageEntity>,
    title: TextFieldValue,
    compact: Boolean,
    onTitle: (TextFieldValue) -> Unit,
    onIcon: () -> Unit,
    onColor: (Int?) -> Unit,
    onOpenCrumb: (String) -> Unit,
    onTitleDone: () -> Unit,
) {
    val tint = page?.let { pageTint(it) } ?: MaterialTheme.colorScheme.primary
    var picking by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = if (compact) 6.dp else 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val iconSize = if (compact) 34.dp else 42.dp
            Box(
                Modifier.size(iconSize).clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "Choose an icon", onClick = onIcon),
                contentAlignment = Alignment.Center,
            ) {
                if (page?.icon != null) Text(page.icon, fontSize = if (compact) 22.sp else 28.sp)
                else Icon(Icons.Rounded.AddReaction, "Choose an icon", Modifier.size(22.dp), tint = tint)
            }
            Spacer(Modifier.width(8.dp))
            Box(Modifier.weight(1f)) {
                val style = (if (compact) MaterialTheme.typography.titleLarge else MaterialTheme.typography.headlineSmall)
                    .copy(fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
                if (title.text.isEmpty()) {
                    Text("Name this note", style = style.copy(color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.32f)), maxLines = 1)
                }
                BasicTextField(
                    value = title,
                    onValueChange = { v -> if (!v.text.contains('\n')) onTitle(v) else onTitleDone() },
                    textStyle = style,
                    singleLine = true,
                    cursorBrush = SolidColor(tint),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                    keyboardActions = KeyboardActions(onNext = { onTitleDone() }),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.size(if (compact) 18.dp else 22.dp).clip(CircleShape).background(tint)
                    .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape)
                    .clickable(onClickLabel = "Note color") { picking = !picking },
            )
        }
        // Where it lives and when it changed; folds away once you scroll into the note.
        AnimatedVisibility(!compact && page != null) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 62.dp, end = 16.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                crumbs.forEachIndexed { i, c ->
                    if (i > 0) Text("  ›  ", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.outline)
                    Text(
                        listOfNotNull(c.icon, c.title.ifBlank { "Untitled" }).joinToString(" "),
                        style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClickLabel = "Open") { onOpenCrumb(c.id) },
                    )
                }
                page?.let {
                    if (crumbs.isNotEmpty()) Text("  ·  ", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.outline)
                    Text("Edited ${relativeTime(it.updatedAt)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.outline, maxLines = 1)
                }
            }
        }
        AnimatedVisibility(picking) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                ColorChoice(page?.let { accentColor(pageTintIndex(it.copy(coverColor = null))) } ?: tint, page?.coverColor == null, "Automatic color", auto = true) {
                    onColor(null); picking = false
                }
                Accents.forEachIndexed { i, a ->
                    ColorChoice(accentColor(i), page?.coverColor == i, a.name) { onColor(i); picking = false }
                }
            }
        }
        // A thin line in the note's color, fading out to the right, marks where the page starts.
        Box(
            Modifier.fillMaxWidth().height(2.dp)
                .background(Brush.horizontalGradient(listOf(tint, tint.copy(alpha = 0.35f), Color.Transparent))),
        )
    }
}

@Composable
private fun ColorChoice(color: Color, selected: Boolean, label: String, auto: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.size(30.dp).clip(CircleShape).background(color)
            .border(if (selected) 3.dp else 0.dp, if (selected) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape)
            .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        when {
            auto -> Icon(Icons.Rounded.AutoAwesome, label, Modifier.size(15.dp), tint = Color.White)
            selected -> Icon(Icons.Rounded.Check, label, Modifier.size(15.dp), tint = Color.White)
        }
    }
}

/**
 * Remembers which notes have had their handwriting and pictures moved up to match the title
 * leaving the page (1.35). Notes made after this version arrived never need it.
 */
class NoteLayoutLift(context: Context) {
    private val prefs = context.getSharedPreferences("note_layout", Context.MODE_PRIVATE)
    private val since: Long = prefs.getLong("since", 0L).takeIf { it > 0 }
        ?: System.currentTimeMillis().also { prefs.edit().putLong("since", it).apply() }

    fun needs(p: PageEntity) = p.createdAt < since && !prefs.getBoolean("lifted_${p.id}", false)
    fun done(id: String) = prefs.edit().putBoolean("lifted_$id", true).apply()
}
