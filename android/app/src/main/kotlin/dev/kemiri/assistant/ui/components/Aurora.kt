package dev.kemiri.assistant.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.theme.Accent1
import dev.kemiri.assistant.ui.theme.Accent2
import dev.kemiri.assistant.ui.theme.Accent3
import dev.kemiri.assistant.ui.theme.AssistantTheme
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * The chat's backdrop: three large blurred color blobs, as in the web
 * layout (cyan and fuchsia at the top, indigo at the bottom), drifting
 * slowly so the glass surfaces above them feel alive.
 */
@Composable
fun Aurora(modifier: Modifier = Modifier) {
    val dark = AssistantTheme.colors.dark
    val drift by rememberInfiniteTransition(label = "aurora").animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(36_000, easing = LinearEasing), RepeatMode.Restart),
        label = "aurora-drift",
    )
    Canvas(modifier) {
        val rem = 16.dp.toPx()
        val t = drift * 2 * PI.toFloat()
        // .blob-1: 38×30rem, top −18rem, left 10%.
        blob(
            color = Accent1,
            alpha = if (dark) 0.2f else 0.3f,
            center = Offset(size.width * 0.1f + 19 * rem, -18 * rem + 15 * rem) + wander(t, 0f, 2.2f * rem),
            rx = 19 * rem,
            ry = 15 * rem,
        )
        // .blob-2: 34×28rem, top −18rem, right 5%.
        blob(
            color = Accent3,
            alpha = if (dark) 0.17f else 0.25f,
            center = Offset(size.width * 0.95f - 17 * rem, -18 * rem + 14 * rem) + wander(t, 2.1f, 2.6f * rem),
            rx = 17 * rem,
            ry = 14 * rem,
        )
        // .blob-3: 40×20rem, bottom −16rem, left 35%.
        blob(
            color = Accent2,
            alpha = if (dark) 0.12f else 0.16f,
            center = Offset(size.width * 0.35f + 20 * rem, size.height + 16 * rem - 10 * rem) + wander(t, 4.2f, 3f * rem),
            rx = 20 * rem,
            ry = 10 * rem,
        )
    }
}

private fun wander(t: Float, phase: Float, reach: Float) =
    Offset(cos(t + phase) * reach, sin(2 * t + phase) * reach * 0.5f)

/**
 * An ellipse under CSS `blur(100px)`: a Gaussian with a 100 px standard
 * deviation softens its edge over about ±2σ, which these stops follow.
 */
private fun DrawScope.blob(color: Color, alpha: Float, center: Offset, rx: Float, ry: Float) {
    // A CSS px is a dp: the web app runs at the device width.
    val sigma = 100f * density
    val reach = rx + 2.2f * sigma
    val edge = rx / reach
    val step = sigma / reach
    val c = color.copy(alpha = alpha)
    scale(scaleX = 1f, scaleY = ry / rx, pivot = center) {
        drawCircle(
            brush = Brush.radialGradient(
                0f to c,
                (edge - 2 * step).coerceAtLeast(0f) to c.copy(alpha = alpha * 0.98f),
                (edge - step).coerceAtLeast(0f) to c.copy(alpha = alpha * 0.84f),
                edge to c.copy(alpha = alpha * 0.5f),
                edge + step to c.copy(alpha = alpha * 0.16f),
                1f to Color.Transparent,
                center = center,
                radius = reach,
            ),
            radius = reach,
            center = center,
        )
    }
}
