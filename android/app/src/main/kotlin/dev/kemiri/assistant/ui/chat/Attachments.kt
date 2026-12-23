package dev.kemiri.assistant.ui.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ImageContent
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

private const val MAX_EDGE = 2048
private const val KEEP_BYTES = 1_500_000
/** Formats model providers accept as they are; anything else is re-encoded. */
private val SENDABLE = setOf("image/jpeg", "image/png", "image/gif", "image/webp")

/**
 * An image as base64 for the model (`src/lib/chat/images.ts`): small ones
 * as they are, large phone photos scaled to 2048 px and re-encoded as JPEG.
 * The platform decoder reads HEIC, which browsers other than Safari need a
 * WASM library for.
 */
suspend fun toImageContent(context: Context, uri: Uri): ImageContent = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    val type = resolver.getType(uri)
    val bytes = resolver.openInputStream(uri)!!.use { it.readBytes() }
    var width = 0
    var height = 0
    val source = ImageDecoder.createSource(bytes)
    val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        width = info.size.width
        height = info.size.height
        val scale = minOf(1f, MAX_EDGE.toFloat() / maxOf(width, height))
        if (scale < 1f) decoder.setTargetSize((width * scale).toInt(), (height * scale).toInt())
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    if (maxOf(width, height) <= MAX_EDGE && bytes.size <= KEEP_BYTES && type in SENDABLE) {
        bitmap.recycle()
        return@withContext ImageContent(Base64.encodeToString(bytes, Base64.NO_WRAP), type!!)
    }
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, 88, out)
    bitmap.recycle()
    ImageContent(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), "image/jpeg")
}

/** The paperclip: the system photo picker, several at once, for models that take images. */
@Composable
fun RowScope.AttachButton(state: ComposerState, model: ModelRef?, acceptsImages: (ModelRef?) -> Boolean) {
    if (!acceptsImages(model)) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val failed = stringResource(R.string.image_failed, "%s")
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(8)) { uris ->
        scope.launch {
            for (uri in uris) {
                runCatching { toImageContent(context, uri) }
                    .onSuccess { state.images.add(it) }
                    .onFailure { state.notice = failed.format(uri.lastPathSegment ?: "") to true }
            }
        }
    }
    Chip(
        { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        Modifier.size(32.dp),
        padding = androidx.compose.foundation.layout.PaddingValues(0.dp),
        label = stringResource(R.string.attach_image),
    ) { Icon(Lucide.Paperclip, size = 16.dp) }
}

/** The images about to be sent: thumbnails that pop in, each with a remove button. */
@Composable
fun AttachmentStrip(state: ComposerState) {
    val colors = AssistantTheme.colors
    AnimatedVisibility(state.images.isNotEmpty(), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        Row(
            Modifier.fillMaxWidth().animateContentSize().horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, top = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            state.images.forEachIndexed { i, image ->
                key(image.data.length, image.data.takeLast(32)) {
                    val bitmap = rememberImage(image)
                    androidx.compose.animation.AnimatedVisibility(true, enter = scaleIn(initialScale = 0.6f) + fadeIn()) {
                        Box(Modifier.padding(top = 6.dp, end = 6.dp)) {
                            val shape = RoundedCornerShape(12.dp)
                            if (bitmap != null) {
                                Image(bitmap, null, Modifier.size(64.dp).clip(shape).border(1.dp, colors.border, shape), contentScale = ContentScale.Crop)
                            }
                            Box(
                                Modifier.align(Alignment.TopEnd).offset(x = 6.dp, y = (-6).dp).size(20.dp)
                                    .dropShadow(CircleShape, Shadow(radius = 3.dp, color = Color.Black.copy(alpha = 0.2f)))
                                    .clip(CircleShape).background(colors.fg).clickable { state.images.removeAt(i) },
                                contentAlignment = Alignment.Center,
                            ) { Icon(Lucide.X, size = 12.dp, tint = colors.bg) }
                        }
                    }
                }
            }
        }
    }
}
