package dev.kemiri.assistant.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import dev.kemiri.assistant.ui.theme.AssistantTheme

/** Plain text in the current content color; one line with an ellipsis when [truncate]. */
@Composable
fun T(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    color: Color = Color.Unspecified,
    truncate: Boolean = false,
    maxLines: Int = if (truncate) 1 else Int.MAX_VALUE,
) {
    Text(
        text = text,
        modifier = modifier,
        style = style,
        color = if (color.isSpecified) color else style.color.takeIf { it.isSpecified } ?: LocalContentColor.current,
        maxLines = maxLines,
        overflow = if (maxLines != Int.MAX_VALUE) TextOverflow.Ellipsis else TextOverflow.Clip,
        softWrap = !truncate,
    )
}

/** `.text-gradient`: the brand gradient clipped to the glyphs. */
@Composable
fun GradientText(text: String, style: TextStyle, modifier: Modifier = Modifier) {
    val brush = AssistantTheme.colors.grad()
    Text(text, modifier, style = style.copy(brush = brush), maxLines = 1)
}

/**
 * `.shimmer-text`: a bright band sweeps across muted text every 2.2 s, for
 * "Working…" and "Thinking…".
 */
@Composable
fun ShimmerText(text: String, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE) {
    val colors = AssistantTheme.colors
    val progress by rememberInfiniteTransition(label = "shimmer").animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2200, easing = LinearEasing), RepeatMode.Restart),
        label = "shimmer-progress",
    )
    val brush = remember(colors, progress) { ShimmerBrush(colors.fgSubtle, colors.fg, progress) }
    Text(
        text,
        modifier,
        style = style.copy(brush = brush),
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

/** background-size 200%, moving from 200% to −200%: the band crosses the text once per cycle. */
private class ShimmerBrush(val base: Color, val bright: Color, val progress: Float) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        // A 2×-wide image at background-position 200% → −200%: its left edge
        // travels from −2 to +2 box widths, so the band crosses left to right.
        val w = size.width * 2
        val x = (-2f + 4f * progress) * size.width
        return LinearGradientShader(
            from = Offset(x, 0f),
            to = Offset(x + w, 0f),
            colors = listOf(base, base, bright, base, base),
            colorStops = listOf(0f, 0.35f, 0.5f, 0.65f, 1f),
            tileMode = androidx.compose.ui.graphics.TileMode.Clamp,
        )
    }
}
