package dev.kemiri.assistant.ui.markdown

import android.graphics.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.AssistantTheme
import ru.noties.jlatexmath.JLatexMathDrawable

/** LaTeX rendered natively with JLaTeXMath, where the web uses KaTeX. */
object MathRenderer {
    private val cache = object : LinkedHashMap<String, ImageBitmap?>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ImageBitmap?>?) = size > 200
    }

    /** The formula at [textSizePx] in [color]; null when it does not parse. */
    fun render(latex: String, textSizePx: Float, color: Color): ImageBitmap? {
        val key = "$textSizePx\u0000${color.toArgb()}\u0000$latex"
        synchronized(cache) {
            if (cache.containsKey(key)) return cache[key]
            val bitmap = runCatching {
                val drawable = JLatexMathDrawable.builder(latex)
                    .textSize(textSizePx)
                    .color(color.toArgb())
                    .padding(0)
                    .align(JLatexMathDrawable.ALIGN_LEFT)
                    .build()
                val w = drawable.intrinsicWidth.coerceAtLeast(1)
                val h = drawable.intrinsicHeight.coerceAtLeast(1)
                drawable.setBounds(0, 0, w, h)
                createBitmap(w, h).also { drawable.draw(Canvas(it)) }.asImageBitmap()
            }.getOrNull()
            cache[key] = bitmap
            return bitmap
        }
    }
}

/** `$$ … $$` on its own: centered, scrolling sideways when wider than the column. */
@Composable
fun DisplayMath(latex: String, fontSize: TextUnit, color: Color, modifier: Modifier = Modifier) {
    val px = with(LocalDensity.current) { fontSize.toPx() } * 1.08f
    val bitmap = remember(latex, px, color) { MathRenderer.render(latex, px, color) }
    Box(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap != null) Image(bitmap, contentDescription = latex)
        else T(latex, style = TextStyle(fontSize = fontSize), color = AssistantTheme.colors.danger)
    }
}
