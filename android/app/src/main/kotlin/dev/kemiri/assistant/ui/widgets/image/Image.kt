package dev.kemiri.assistant.ui.widgets.image

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.app
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.chat.ImageViewer
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.o
import dev.kemiri.assistant.ui.widgets.s
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Images decoded lately, by media id: a chat scrolled back and forth loads each once. */
private val decoded = LruCache<String, ImageBitmap>(24)

/** At most this many pixels a side: a whole-page screenshot is scaled down to fit. */
private const val MAX_SIDE = 2048

/**
 * An image kept with a chat (`/api/media/<id>`), decoded off the main
 * thread; null until it is. From the phone's copy when it has one, so it
 * shows offline.
 */
@Composable
fun rememberMedia(id: String?): ImageBitmap? {
    val context = LocalContext.current
    var bitmap by remember(id) { mutableStateOf(id?.let { decoded.get(it) }) }
    LaunchedEffect(id) {
        if (id == null || bitmap != null) return@LaunchedEffect
        bitmap = runCatching {
            val bytes = context.app.offline.mediaBytes(id)
            withContext(Dispatchers.Default) {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_SIDE) sample *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
            }
        }.getOrNull()?.also { decoded.put(id, it) }
    }
    return bitmap
}

/** An image the agent showed (`show_image`, a screenshot), the web's `ImageCard.svelte`: opens full screen, where it zooms. */
@Composable
fun ImageCard(data: W) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    val image = data.o("image")
    val id = image?.s("media")
    val caption = data.s("caption")
    val ratio = run {
        val w = image?.n("width")
        val h = image?.n("height")
        if (w != null && h != null && w > 0 && h > 0) (w / h).toFloat().coerceIn(0.2f, 5f) else 4f / 3f
    }
    val bitmap = rememberMedia(id)
    val shape = RoundedCornerShape(16.dp)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.fillMaxWidth().heightIn(max = 512.dp).aspectRatio(ratio, matchHeightConstraintsFirst = true)
                .clip(shape).background(colors.surface).border(1.dp, colors.border, shape)
                .clickable(enabled = bitmap != null) { open = true },
            contentAlignment = Alignment.Center,
        ) {
            if (bitmap != null) Image(bitmap, caption ?: image?.s("name"), Modifier.fillMaxWidth(), contentScale = ContentScale.Fit)
            else Icon(Lucide.Image, size = 24.dp, tint = colors.fgSubtle)
        }
        if (caption != null) T(caption, style = textStyle(0.8f), color = colors.fgMuted)
    }
    if (open && bitmap != null) ImageViewer(bitmap) { open = false }
}

/** An image card folded: a thumbnail and its caption. */
@Composable
fun ImageTile(data: W) {
    val colors = AssistantTheme.colors
    val image = data.o("image")
    val bitmap = rememberMedia(image?.s("media"))
    WidgetTile {
        TileLabel(data.s("caption") ?: image?.s("name") ?: "", Lucide.Image)
        val shape = RoundedCornerShape(8.dp)
        Box(Modifier.size(64.dp).clip(shape).background(colors.surface2).border(1.dp, colors.border, shape), contentAlignment = Alignment.Center) {
            if (bitmap != null) Image(bitmap, null, Modifier.size(64.dp), contentScale = ContentScale.Crop)
        }
    }
}
