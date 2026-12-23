package dev.kemiri.assistant.ui.components

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.core.graphics.createBitmap
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.Text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Pages are drawn this many pixels wide at most: twice a phone's width, so a code on them still scans zoomed in. */
private const val MAX_WIDTH = 2400

/** At most this many pages; a ticket has one or two. */
private const val MAX_PAGES = 30

/** The pages of [file], drawn [width] pixels wide on white; null for a file that is not a PDF. */
private fun render(file: File, width: Int): List<ImageBitmap>? = runCatching {
    ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { renderer ->
            (0 until minOf(renderer.pageCount, MAX_PAGES)).map { i ->
                renderer.openPage(i).use { page ->
                    val scale = width.toFloat() / page.width
                    val bitmap = createBitmap(width, (page.height * scale).toInt().coerceAtLeast(1))
                    bitmap.eraseColor(android.graphics.Color.WHITE)
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    bitmap.asImageBitmap()
                }
            }
        }
    }
}.getOrNull()

/** Hands [file] to another app that shows PDFs (to print or share it), through the app's file provider. */
fun openPdfWith(context: Context, file: File, name: String) {
    // A copy under the name it downloads as, which the other app shows.
    val shared = File(context.cacheDir, "shared").apply { mkdirs() }.resolve(name.replace(Regex("[^\\p{L}\\p{N}._ -]+"), "_").ifEmpty { "document.pdf" })
    file.copyTo(shared, overwrite = true)
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", shared)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try {
        context.startActivity(Intent.createChooser(intent, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, name, Toast.LENGTH_SHORT).show()
    }
}

/**
 * A PDF kept on the phone, full screen, offline too (a train ticket's):
 * its pages one under the other on black, pinch or double-tap to zoom,
 * back or the cross to close, and "Open with…" for another app.
 */
@Composable
fun PdfViewer(file: File, name: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val window = LocalWindowInfo.current.containerSize
    val width = remember(window) { minOf(window.width * 2, MAX_WIDTH).coerceAtLeast(600) }
    val pages by produceState<List<ImageBitmap>?>(null, file, width) { value = withContext(Dispatchers.IO) { render(file, width) } }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    val transform = rememberTransformableState { zoom, pan, _ ->
        scale = (scale * zoom).coerceIn(1f, 5f)
        offset = if (scale == 1f) Offset.Zero else offset + pan
    }
    Overlay {
        androidx.activity.compose.BackHandler(onBack = onClose)
        Column(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing)) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                IconButton(Lucide.X, stringResource(R.string.close), onClose, size = 40.dp, iconSize = 20.dp, tint = Color.White)
                T(name, Modifier.weight(1f), style = Text.sm, color = Color.White, truncate = true)
                Chip({ openPdfWith(context, file, name) }, color = Color.White, height = 36.dp, padding = PaddingValues(horizontal = 12.dp)) {
                    T(stringResource(R.string.pdf_open_with), style = Text.sm)
                }
            }
            val list = pages
            Box(
                Modifier.weight(1f).fillMaxWidth()
                    .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = if (scale > 1f) 1f else 2.5f; offset = Offset.Zero }) }
                    .transformable(transform, lockRotationOnZoomPan = true),
                contentAlignment = Alignment.Center,
            ) {
                when {
                    list == null -> Orb(size = 32.dp, active = true)
                    list.isEmpty() -> T(name, style = Text.sm, color = Color.White)
                    else -> LazyColumn(
                        Modifier.fillMaxSize().graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            translationX = offset.x
                            translationY = offset.y
                        },
                        contentPadding = PaddingValues(12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        itemsIndexed(list) { _, page ->
                            Image(page, null, Modifier.fillMaxWidth().aspectRatio(page.width.toFloat() / page.height), contentScale = ContentScale.Fit)
                        }
                    }
                }
            }
        }
    }
}
