package dev.kemiri.assistant.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.AssistantColors
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

/**
 * What glass surfaces blur: the aurora and the screen are `hazeSource`s of
 * this state (at z 0 and 1), so a surface inside the screen sees only the
 * aurora, like CSS `backdrop-filter`, and overlays see everything.
 */
val LocalHazeState = staticCompositionLocalOf<HazeState?> { null }

private fun saturate(amount: Float) = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(amount) })

private fun glassStyle(colors: AssistantColors) = HazeBlurStyle {
    blurRadius(20.dp)
    noiseFactor(0f)
    // backdrop-filter: blur(20px) saturate(1.6), under the 80% background.
    colorEffects(listOf(HazeColorEffect.colorFilter(saturate(1.6f)), HazeColorEffect.tint(colors.bgElev)))
    fallbackColorEffect(HazeColorEffect.tint(colors.bg.copy(alpha = 0.94f)))
}

/** The web's `.glass`: frosted, tinted with `--bg-elev`. */
@Composable
fun Modifier.glass(shape: Shape = RectangleShape): Modifier {
    val state = LocalHazeState.current
    val colors = AssistantTheme.colors
    val style = remember(colors) { glassStyle(colors) }
    val clipped = clip(shape)
    return if (state == null) clipped.background(colors.bg.copy(alpha = 0.94f)) else
        clipped.hazeBlur(HazeInput.Sources(state), style)
}

/** `shadow-(--shadow-lg)`: a large soft violet (black in the dark) shadow over a small one. */
@Composable
fun Modifier.shadowLg(shape: Shape): Modifier {
    val colors = AssistantTheme.colors
    val small = if (colors.dark) colors.shadow.copy(alpha = 0.4f) else colors.shadow.copy(alpha = 0.08f)
    return dropShadow(shape, Shadow(radius = 40.dp, spread = (-12).dp, offset = DpOffset(0.dp, 10.dp), color = colors.shadow))
        .dropShadow(shape, Shadow(radius = 8.dp, spread = (-2).dp, offset = DpOffset(0.dp, 2.dp), color = small))
}

/** A 1 dp border in `--border` (or another color), the web's default hairline. */
@Composable
fun Modifier.hairline(shape: Shape, color: androidx.compose.ui.graphics.Color = AssistantTheme.colors.border) =
    border(1.dp, color, shape)
