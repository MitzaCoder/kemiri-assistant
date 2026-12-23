package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale

private val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
private val EaseOut = CubicBezierEasing(0f, 0f, 0.58f, 1f)

private class Particle(val x: Float, val y: Float, val s: Float, val d: Float)

private fun particles(n: Int, seed: Int): List<Particle> {
    val r = rng(seed)
    return List(n) { Particle(r(), r(), r(), r()) }
}

private val STARS = particles(34, 7)
private val RAIN = particles(46, 11)
private val SNOW = particles(34, 23)

/**
 * Ambient life behind the current-conditions card (`Scene.svelte`): a sun
 * glow, twinkling stars, drifting clouds and mist, rain, snow, lightning.
 * The layout is seeded, so it never jumps between renders.
 */
@Composable
fun Scene(sky: String, day: Boolean, modifier: Modifier = Modifier) {
    val clock by rememberClock()
    val rainy = sky in setOf("drizzle", "rain", "showers", "storm", "sleet")
    val snowy = sky == "snow" || sky == "sleet"
    val starry = !day && (sky == "clear" || sky == "partly")
    val cloudy = sky in setOf("partly", "cloudy", "overcast", "showers")
    val sunny = day && (sky == "clear" || sky == "partly")
    val drops = remember(sky) { if (sky == "drizzle") RAIN.take(22) else RAIN }
    Canvas(modifier) {
        val t = clock
        val w = size.width
        val h = size.height
        val px = density
        if (sunny) {
            // top −40%, right −20%, 80% wide: a glow breathing every 7 s.
            val p = cssProgress(t, 7f, alternate = true)
            val sc = keyframes(p, 1f, EaseInOut, 1f to 1.1f)
            val alpha = keyframes(p, 1f, EaseInOut, 1f to 0.8f)
            val d = 0.8f * w
            val c = Offset(1.2f * w - d / 2, -0.4f * h + d / 2)
            val reach = d / 2 * 1.4142f * sc
            drawCircle(
                Brush.radialGradient(
                    0f to Color(255, 236, 179).copy(alpha = 0.55f),
                    0.45f to Color(255, 214, 120).copy(alpha = 0.12f),
                    0.7f to Color.Transparent,
                    center = c,
                    radius = reach,
                ),
                reach,
                c,
                alpha = alpha,
            )
        }
        if (starry) {
            for (p in STARS) {
                val size = (1 + p.s * 1.6f) * px
                val alpha = keyframes(cssProgress(t, 3.5f, p.d * 4), 1f, EaseInOut, 0.5f to 0.25f)
                val c = Offset(p.x * w + size / 2, p.y * 0.62f * h + size / 2)
                drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.8f * alpha), Color.Transparent), c, size / 2 + 4 * px), size / 2 + 4 * px, c)
                drawCircle(Color.White.copy(alpha = alpha), size / 2, c)
            }
        }
        if (cloudy) {
            blob(t, 18f, false, Offset(0.08f * w, -0.12f * h), Size(0.55f * w, 0.38f * h), Color.White.copy(alpha = 0.13f), 22 * px)
            blob(t, 24f, true, Offset(w - (-0.1f * w) - 0.45f * w, 0.04f * h), Size(0.45f * w, 0.3f * h), Color.White.copy(alpha = 0.13f), 22 * px)
        }
        if (sky == "fog") {
            listOf(0.2f to 14f, 0.48f to 19f, 0.74f to 23f).forEachIndexed { i, (top, duration) ->
                blob(t, duration, i == 1, Offset(-0.3f * w, top * h), Size(1.6f * w, 0.26f * h), Color.White.copy(alpha = 0.16f), 18 * px)
            }
        }
        if (rainy) {
            val fine = sky == "drizzle"
            for (p in drops) {
                val len = (10 + p.s * 12) * px
                val progress = cssProgress(t, 0.55f + p.s * 0.45f, -p.d * 2) ?: 0f
                val x = (p.x * 1.04f - 0.02f) * w - 40 * px * progress
                val y = -30 * px + 520 * px * progress
                val width = (if (fine) 1f else 1.5f) * px
                rotate(4.4f, Offset(x + width / 2, y + len / 2)) {
                    drawRect(
                        Brush.verticalGradient(listOf(Color.Transparent, Color(214, 232, 255).copy(alpha = 0.55f)), y, y + len),
                        Offset(x, y),
                        Size(width, len),
                        alpha = if (fine) 0.6f else 1f,
                    )
                }
            }
        }
        if (snowy) {
            for (p in SNOW) {
                val size = (2 + p.s * 3.5f) * px
                val progress = cssProgress(t, 6 + p.s * 7, -p.d * 12) ?: 0f
                val dx = keyframes(progress, 0f, null, 0.5f to 14f, 1f to -6f) * px
                val dy = keyframes(progress, 0f, null, 0.5f to 240f, 1f to 520f) * px
                drawCircle(Color.White.copy(alpha = 0.85f), size / 2, Offset(p.x * w + dx + size / 2, -10 * px + dy + size / 2))
            }
        }
        if (sky == "storm") {
            val alpha = keyframes(cssProgress(t, 7f), 0f, EaseOut, 0.8f to 0f, 0.81f to 1f, 0.83f to 0.1f, 0.85f to 0.7f, 0.9f to 0f)
            drawRect(Color(235, 230, 255).copy(alpha = 0.5f * alpha))
        }
    }
}

/** A blurred ellipse drifting 12% of its width sideways and back. */
private fun DrawScope.blob(t: Float, duration: Float, reverse: Boolean, topLeft: Offset, size: Size, color: Color, blur: Float) {
    val drift = keyframes(cssProgress(t, duration, alternate = true, reverse = reverse), 0f, EaseInOut, 1f to 0.12f * size.width)
    val c = Offset(topLeft.x + size.width / 2 + drift, topLeft.y + size.height / 2)
    // The ellipse's edge softened over about two blur radii, as `filter: blur()` does.
    val rx = size.width / 2 + blur * 2
    scale(1f, (size.height / 2 + blur * 2) / rx, c) {
        val edge = (size.width / 2) / rx
        drawCircle(
            Brush.radialGradient(
                0f to color,
                (edge - (blur * 2 / rx)).coerceAtLeast(0f) to color,
                edge to color.copy(alpha = color.alpha / 2),
                1f to Color.Transparent,
                center = c,
                radius = rx,
            ),
            rx,
            c,
        )
    }
}
