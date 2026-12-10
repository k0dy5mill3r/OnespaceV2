package app.onespace.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * The app's icon tile (1.39, kody asked for something modern and simple): a quiet neutral rounded
 * square with a dark symbol. No color on the icon itself; color is left to status pills and
 * progress, so lists read calm. [color] is kept for callers but no longer paints the tile.
 * With no [icon], [emoji] sits on the tile instead.
 */
@Composable
fun GlyphTile(@Suppress("UNUSED_PARAMETER") color: Color, size: Dp, icon: ImageVector?, modifier: Modifier = Modifier, emoji: String? = null) {
    Box(
        modifier.size(size).clip(RoundedCornerShape(size * 0.3f))
            .background(androidx.compose.material3.MaterialTheme.colorScheme.surfaceContainerHighest),
        contentAlignment = Alignment.Center,
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(size * 0.46f), tint = androidx.compose.material3.MaterialTheme.colorScheme.onSurface)
        else if (emoji != null) Text(emoji, fontSize = (size.value * 0.46f).sp)
    }
}
