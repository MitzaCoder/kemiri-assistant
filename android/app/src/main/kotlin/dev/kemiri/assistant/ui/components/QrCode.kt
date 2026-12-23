package dev.kemiri.assistant.ui.components

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/**
 * A QR code's modules for [text], with the quiet zone scanners need, error
 * correction M as interregional.ro draws its own (the web's `QrCode.svelte`).
 */
fun qrMatrix(text: String): BitMatrix = QRCodeWriter().encode(
    text,
    BarcodeFormat.QR_CODE,
    0,
    0,
    mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 4, EncodeHintType.CHARACTER_SET to "UTF-8"),
)

/** A QR code, black on white, as big as it is given room for. */
@Composable
fun QrCode(text: String, modifier: Modifier = Modifier, label: String? = null) {
    val matrix = remember(text) { qrMatrix(text) }
    Canvas(modifier.aspectRatio(1f).semantics { if (label != null) contentDescription = label }) {
        val cell = size.minDimension / matrix.width
        drawRect(Color.White)
        for (y in 0 until matrix.height) for (x in 0 until matrix.width) {
            // A hair wider than the cell, so no seams show between modules.
            if (matrix[x, y]) drawRect(Color.Black, Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}

/**
 * A QR code as a bitmap, [scale] pixels a module, centered on white [aspect]
 * times as wide as it is tall: a notification crops its big picture to a
 * wide shape, which must not cut the code.
 */
fun qrBitmap(text: String, scale: Int = 12, aspect: Int = 2): Bitmap {
    val matrix = qrMatrix(text)
    val side = matrix.width * scale
    val width = side * aspect
    val left = (width - side) / 2
    val pixels = IntArray(width * side) { android.graphics.Color.WHITE }
    for (y in 0 until side) for (x in 0 until side) {
        if (matrix[x / scale, y / scale]) pixels[y * width + left + x] = android.graphics.Color.BLACK
    }
    return Bitmap.createBitmap(pixels, width, side, Bitmap.Config.ARGB_8888)
}
