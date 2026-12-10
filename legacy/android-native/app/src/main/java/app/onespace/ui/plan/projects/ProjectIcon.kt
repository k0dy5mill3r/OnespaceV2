package app.onespace.ui.plan.projects

import app.onespace.ui.plan.color

import android.content.ActivityNotFoundException
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.EmojiEmotions
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.PhotoLibrary
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import app.onespace.data.db.ProjectEntity
import app.onespace.ui.components.EmojiPickerSheet
import app.onespace.ui.components.GlyphTile
import app.onespace.ui.theme.accentColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material.icons.rounded.*
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Favorite
import app.onespace.ui.components.appContainer
import kotlinx.coroutines.launch
import java.io.File

/** Emoji for projects, by kind of project. The full emoji keyboard is one tap further. */
val PROJECT_ICON_GROUPS: List<Pair<String, List<String>>> = listOf(
    "Build and repair" to listOf("🔨", "🪚", "🔧", "🪛", "🧰", "🛠️", "🪜", "🧱", "🪵", "🔩", "⚙️", "⛏️", "🪓", "📐", "📏", "🧲", "🧯", "🪣"),
    "Paint and decor" to listOf("🎨", "🖌️", "🖼️", "🪞", "🛋️", "🪑", "🛏️", "🕯️", "🪴", "💐", "🧵", "🧶", "🪡", "🎀", "🏮", "🧸"),
    "Rooms and systems" to listOf("🏡", "🏠", "🏗️", "🏚️", "🚪", "🪟", "🛁", "🚿", "🚽", "🍳", "🍽️", "🧺", "🧹", "🧽", "🧼", "💡", "🔌", "🔋", "🌡️", "❄️", "🔥", "💧", "🔒", "🔑", "📦", "🗄️"),
    "Yard and garden" to listOf("🌱", "🌳", "🌲", "🌻", "🌷", "🌹", "🍂", "🥕", "🍅", "🌽", "🍓", "🐝", "🐔", "🐶", "🐱", "🐟", "⛺", "🏕️", "⛲", "🏊", "🌊", "☀️", "🌧️", "🪺"),
    "Vehicles" to listOf("🚗", "🚙", "🛻", "🚚", "🚐", "🏎️", "🏍️", "🚲", "🛴", "🚜", "🛶", "🚤", "⛵", "🛞", "⛽", "🔧"),
    "Tech and hobbies" to listOf("💻", "🖥️", "📱", "🎮", "📷", "🎸", "🎹", "🎧", "📚", "✏️", "🧩", "♟️", "🧪", "🔭", "📡", "🖨️", "🧵", "🎣"),
    "Events and life" to listOf("🎉", "🎂", "🎄", "🎃", "💍", "👶", "🎓", "✈️", "🧳", "🏖️", "💪", "🏋️", "🎁", "📅", "💰", "🏆", "❤️", "⭐"),
).map { (name, list) -> name to list.distinct() }

/**
 * The glyphs a project can wear on its colored tile (the Upkeep look, kody 1.37). Each is keyed by
 * an emoji, which is what a project stores, so places that print the project as text still show it.
 */
val PROJECT_GLYPHS: List<Pair<String, List<Pair<String, ImageVector>>>> = listOf(
    "Build and repair" to listOf(
        "🔨" to Icons.Rounded.Handyman, "🔧" to Icons.Rounded.Build, "🏗️" to Icons.Rounded.Construction, "🪚" to Icons.Rounded.Carpenter,
        "🔩" to Icons.Rounded.Hardware, "📐" to Icons.Rounded.Architecture, "📏" to Icons.Rounded.Straighten, "🧱" to Icons.Rounded.Foundation,
        "🪜" to Icons.Rounded.Roofing, "🔌" to Icons.Rounded.ElectricalServices, "🚿" to Icons.Rounded.Plumbing, "💡" to Icons.Rounded.Lightbulb,
    ),
    "Paint and decor" to listOf(
        "🖌️" to Icons.Rounded.FormatPaint, "🎨" to Icons.Rounded.Palette, "🖼️" to Icons.Rounded.Brush, "🛋️" to Icons.Rounded.Weekend,
        "🪑" to Icons.Rounded.Chair, "🛏️" to Icons.Rounded.Bed, "🪟" to Icons.Rounded.Window, "🚪" to Icons.Rounded.DoorFront,
    ),
    "Rooms and systems" to listOf(
        "🏠" to Icons.Rounded.House, "🏡" to Icons.Rounded.Cottage, "🍳" to Icons.Rounded.Kitchen, "🛁" to Icons.Rounded.Bathtub,
        "🧺" to Icons.Rounded.LocalLaundryService, "🧹" to Icons.Rounded.CleaningServices, "❄️" to Icons.Rounded.AcUnit, "🌡️" to Icons.Rounded.Thermostat,
        "🔥" to Icons.Rounded.LocalFireDepartment, "💧" to Icons.Rounded.WaterDrop, "🔑" to Icons.Rounded.Key, "🔒" to Icons.Filled.Lock,
        "📦" to Icons.Rounded.Inventory2, "🏚️" to Icons.Rounded.Garage, "🔋" to Icons.Rounded.Bolt,
    ),
    "Yard and garden" to listOf(
        "🌱" to Icons.Rounded.Yard, "🌳" to Icons.Rounded.Park, "🌲" to Icons.Rounded.Forest, "🌷" to Icons.Rounded.LocalFlorist,
        "🌿" to Icons.Rounded.Grass, "🥕" to Icons.Rounded.Agriculture, "🪵" to Icons.Rounded.Fence, "🏊" to Icons.Rounded.Pool,
        "⛺" to Icons.Rounded.Deck, "🐶" to Icons.Rounded.Pets, "🍃" to Icons.Rounded.Eco,
    ),
    "Vehicles" to listOf(
        "🚙" to Icons.Rounded.DirectionsCar, "🚚" to Icons.Rounded.LocalShipping, "🏍️" to Icons.Rounded.TwoWheeler, "🚲" to Icons.Rounded.DirectionsBike,
        "🚤" to Icons.Rounded.DirectionsBoat, "⛵" to Icons.Rounded.Sailing, "⛽" to Icons.Rounded.LocalGasStation, "🛞" to Icons.Rounded.TireRepair,
    ),
    "Tech and hobbies" to listOf(
        "💻" to Icons.Rounded.Computer, "📱" to Icons.Rounded.Smartphone, "📺" to Icons.Rounded.Tv, "🎮" to Icons.Rounded.SportsEsports,
        "📷" to Icons.Rounded.PhotoCamera, "🎵" to Icons.Rounded.MusicNote, "📚" to Icons.Rounded.MenuBook, "🧪" to Icons.Rounded.Science,
    ),
    "Events and life" to listOf(
        "🎉" to Icons.Rounded.Celebration, "🎂" to Icons.Rounded.Cake, "🎁" to Icons.Rounded.CardGiftcard, "✈️" to Icons.Rounded.Flight,
        "🧳" to Icons.Rounded.Luggage, "🎓" to Icons.Rounded.School, "💪" to Icons.Rounded.FitnessCenter, "💰" to Icons.Rounded.Savings,
        "🏆" to Icons.Rounded.EmojiEvents, "📅" to Icons.Rounded.Event, "⭐" to Icons.Filled.Star, "❤️" to Icons.Filled.Favorite,
    ),
)

private val GLYPH_BY_EMOJI: Map<String, ImageVector> by lazy {
    val exact = PROJECT_GLYPHS.flatMap { it.second }.toMap()
    // Emoji picked before 1.37 that have no glyph of their own take their group's first glyph.
    val byGroup = PROJECT_ICON_GROUPS.flatMap { (name, list) ->
        val first = PROJECT_GLYPHS.firstOrNull { it.first == name }?.second?.first()?.second
        if (first == null) emptyList() else list.map { it to first }
    }.toMap()
    byGroup + exact
}

private fun norm(e: String) = e.replace("\uFE0F", "")

/** The white glyph for a project's emoji, or null for an emoji from the full keyboard with no match. */
fun projectGlyph(emoji: String): ImageVector? =
    GLYPH_BY_EMOJI[emoji] ?: GLYPH_BY_EMOJI.entries.firstOrNull { norm(it.key) == norm(emoji) }?.value

/** A project's icon: a white glyph on the project's color, like Upkeep items. */
@Composable
fun ProjectIcon(p: ProjectEntity, size: Dp) = ProjectIconOf(p.emoji, p.colorIndex, size)

@Composable
fun ProjectIconOf(emoji: String, colorIndex: Int, size: Dp, modifier: Modifier = Modifier) =
    GlyphTile(accentColor(colorIndex), size, projectGlyph(emoji), modifier, emoji = emoji)

/** Pick a project's emoji from the project groups, or from the full emoji keyboard. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectIconSheet(emoji: String, colorIndex: Int, onEmoji: (String) -> Unit, onDismiss: () -> Unit) {
    var allEmoji by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyVerticalGrid(
            GridCells.Adaptive(48.dp),
            Modifier.fillMaxWidth().heightIn(max = 640.dp).navigationBarsPadding(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Text("Project icon", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 12.dp))
            }
            PROJECT_GLYPHS.forEach { (name, list) ->
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        name, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 16.dp, bottom = 4.dp),
                    )
                }
                items(list, key = { "$name-${it.first}" }) { (e, glyph) ->
                    val picked = norm(e) == norm(emoji)
                    Box(
                        Modifier.aspectRatio(1f).clip(RoundedCornerShape(14.dp))
                            .background(if (picked) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent)
                            .clickable(onClickLabel = "Use this icon") { onEmoji(e) }.padding(4.dp),
                        contentAlignment = Alignment.Center,
                    ) { GlyphTile(accentColor(colorIndex), 40.dp, glyph) }
                }
            }
            item(span = { GridItemSpan(maxLineSpan) }) {
                TextButton(onClick = { allEmoji = true }, modifier = Modifier.padding(top = 12.dp)) {
                    Icon(Icons.Rounded.EmojiEmotions, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Use an emoji instead…")
                }
            }
        }
    }
    if (allEmoji) EmojiPickerSheet(
        onDismiss = { allEmoji = false },
        onPick = { e -> allEmoji = false; e?.let(onEmoji) },
        allowRemove = false,
    )
}
