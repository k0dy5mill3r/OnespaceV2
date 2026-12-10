package app.onespace.ui.notes.editor

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.OpenWith
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * A picture in line with the text: as wide as the text (smaller pictures keep their size), moving
 * with the lines around it. Tapping it puts the cursor on the line below; ⋯ lets it float freely
 * (to move anywhere or draw on), move up or down, or go.
 */
@Composable
fun InlinePicture(
    file: File,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onTap: () -> Unit,
    onMove: (Int) -> Unit,
    onFloat: (width: Float) -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val picture by produceState<Pair<ImageBitmap, Float>?>(null, file) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(file.path, bounds)
                var sample = 1
                while (bounds.outWidth / (sample * 2) >= 1400) sample *= 2
                val bmp = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@runCatching null
                bmp.asImageBitmap() to bounds.outWidth.toFloat() / bounds.outHeight.coerceAtLeast(1)
            }.getOrNull()
        }
    }
    // The picture's shape is read from its file header straight away, so the page is laid out at its
    // final size before the picture itself loads (handwriting below it never jumps).
    val knownAspect = remember(file) {
        runCatching {
            val b = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, b)
            if (b.outWidth > 0 && b.outHeight > 0) b.outWidth.toFloat() / b.outHeight else null
        }.getOrNull()
    }
    var menu by remember { mutableStateOf(false) }
    BoxWithConstraints(modifier) {
        val columnWidth = maxWidth.value
        val p = picture
        val aspect = knownAspect ?: p?.second ?: (4f / 3f)
        Box(
            Modifier.widthIn(max = 640.dp).fillMaxWidth().aspectRatio(aspect.coerceIn(0.2f, 6f))
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .clickable(onClick = onTap),
        ) {
            if (p != null) Image(p.first, null, Modifier.matchParentSize(), contentScale = ContentScale.Fit)
            Box(Modifier.align(Alignment.TopEnd).padding(6.dp)) {
                Box(
                    Modifier.size(32.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.45f)).clickable { menu = true },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.MoreHoriz, "Picture options", tint = Color.White) }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(
                        text = { Text("Let it float") }, leadingIcon = { Icon(Icons.Rounded.OpenWith, null) },
                        onClick = { menu = false; onFloat(columnWidth) },
                    )
                    if (canMoveUp) DropdownMenuItem(
                        text = { Text("Move up") }, leadingIcon = { Icon(Icons.Rounded.ArrowUpward, null) },
                        onClick = { menu = false; onMove(-1) },
                    )
                    if (canMoveDown) DropdownMenuItem(
                        text = { Text("Move down") }, leadingIcon = { Icon(Icons.Rounded.ArrowDownward, null) },
                        onClick = { menu = false; onMove(1) },
                    )
                    HorizontalDivider()
                    DropdownMenuItem(
                        text = { Text("Remove", color = MaterialTheme.colorScheme.error) },
                        leadingIcon = { Icon(Icons.Rounded.DeleteOutline, null, tint = MaterialTheme.colorScheme.error) },
                        onClick = { menu = false; onRemove() },
                    )
                }
            }
        }
    }
}
