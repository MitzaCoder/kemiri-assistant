package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

// ------------------------------------------------------------ CSS motion

private val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
private val EaseOut = CubicBezierEasing(0f, 0f, 0.58f, 1f)

/** Seconds since this composable appeared, ticking each frame; 0 forever when not [animated]. */
@Composable
fun rememberClock(animated: Boolean = true): State<Float> {
    val seconds = remember { mutableFloatStateOf(0f) }
    if (animated) {
        LaunchedEffect(Unit) {
            val start = withFrameNanos { it }
            while (true) withFrameNanos { seconds.floatValue = (it - start) / 1e9f }
        }
    }
    return seconds
}

/**
 * An infinite CSS animation's progress in [0, 1): `duration` in seconds,
 * `delay` (negative starts midway), `alternate` for back and forth. Null
 * before a positive delay has passed, when the element keeps its own style.
 */
fun cssProgress(t: Float, duration: Float, delay: Float = 0f, alternate: Boolean = false, reverse: Boolean = false): Float? {
    val local = t - delay
    if (local < 0 && delay > 0) return null
    val cycles = local / duration
    val whole = kotlin.math.floor(cycles).toInt()
    var p = cycles - whole
    if (alternate && whole % 2 != 0) p = 1 - p
    if (reverse) p = 1 - p
    return p
}

/** Keyframes as (offset, value) pairs with one easing per segment; the from/to default to [base]. */
fun keyframes(p: Float?, base: Float, easing: CubicBezierEasing?, vararg frames: Pair<Float, Float>): Float {
    if (p == null) return base
    val all = buildList {
        if (frames.none { it.first == 0f }) add(0f to base)
        addAll(frames)
        if (frames.none { it.first == 1f }) add(1f to base)
    }.sortedBy { it.first }
    for (i in 1 until all.size) {
        val (o0, v0) = all[i - 1]
        val (o1, v1) = all[i]
        if (p <= o1) {
            val k = if (o1 == o0) 1f else (p - o0) / (o1 - o0)
            val e = easing?.transform(k) ?: k
            return v0 + (v1 - v0) * e
        }
    }
    return all.last().second
}

/** Deterministic "random" numbers (mulberry32), so a scene does not jump between renders. */
fun rng(seed: Int): () -> Float {
    var s = seed
    return {
        s += 0x6d2b79f5
        var t = (s xor (s ushr 15)) * (1 or s)
        t = (t + ((t xor (t ushr 7)) * (61 or t))) xor t
        ((t xor (t ushr 14)).toLong() and 0xffffffffL).toFloat() / 4294967296f
    }
}

// ----------------------------------------------------------------- icon

private val SUN = listOf(0f to Color(0xFFFFF8C2), 0.45f to Color(0xFFFCD34D), 1f to Color(0xFFF59E0B))
private val RAY = Color(0xFFFBBF24)
private val DROP = Color(0xFF60A5FA)
private val DRIZZLE = Color(0xFF93C5FD)
private val STAR = Color(0xFFE0E7FF)

private data class Drop(val x: Float, val d: Float)
private data class Flake(val x: Float, val y: Float, val d: Float)

private val DROPS = listOf(Drop(22f, 0f), Drop(30f, 0.35f), Drop(38f, 0.7f), Drop(46f, 0.2f))
private val FLAKES = listOf(Flake(20f, 44f, 0f), Flake(29f, 50f, 0.8f), Flake(38f, 44f, 1.5f), Flake(46f, 51f, 0.4f), Flake(33f, 57f, 1.1f))
private val BOLT = PathParser().parsePathString("M34 38 L26 50 H32 L29 60 L40 46 H34 L37 38 Z").toPath()
private val STAR_BIG = PathParser().parsePathString("M50 38l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z").toPath()
private val STAR_SMALL = PathParser().parsePathString("M14 14l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z").toPath()

/**
 * The weather icon (`SkyIcon.svelte`), on its 64×64 grid: a sun or moon,
 * clouds that drift, rain, drizzle, snow and sleet that fall, a flickering
 * bolt, fog that sways. [animated] false draws it still, as in strips.
 */
// Props in the web component's order, which call sites pass positionally.
@android.annotation.SuppressLint("ModifierParameter")
@Composable
fun SkyIcon(sky: String?, day: Boolean = true, size: Dp = 48.dp, animated: Boolean = true, label: String? = null, modifier: Modifier = Modifier) {
    val clock by rememberClock(animated)
    val s = sky ?: ""
    val tint = LocalContentColor.current
    Canvas(
        modifier.size(size)
            .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier),
    ) {
        scale(this.size.width / 64f, this.size.height / 64f, pivot = Offset.Zero) {
            drawSky(s, day, if (animated) clock else null, tint)
        }
    }
}

private fun DrawScope.drawSky(s: String, day: Boolean, t: Float?, tint: Color) {
    val wet = s in setOf("drizzle", "rain", "showers", "sleet", "snow", "storm")
    val orb = when (s) {
        "clear" -> "full"
        "partly", "showers" -> "peek"
        else -> "none"
    }
    val dark = s in setOf("rain", "storm", "overcast", "sleet")
    val time = t ?: 0f
    val on = t != null

    when (orb) {
        "full" -> if (day) sun(32f, 32f, 11f, time, on) else moon(32f, 32f, 1.05f, time, on)
        "peek" -> if (day) sun(if (wet) 22f else 23f, if (wet) 17f else 22f, 8.5f, time, on)
        else moon(if (wet) 22f else 23f, if (wet) 17f else 21f, 0.72f, time, on)
    }

    if (s != "clear") {
        if (s == "cloudy" || s == "overcast") {
            // translate(-7 -7) scale(0.8) translate(8 8), drifting slowly the other way.
            val drift = if (on) keyframes(cssProgress(time, 9f, alternate = true, reverse = true), -1.6f, EaseInOut, 1f to 1.6f) else 0f
            withTransform({ translate(-7f, -7f); scale(0.8f, 0.8f, Offset.Zero); translate(8f + drift, 8f) }) {
                cloud(Brush.verticalGradient(listOf(Color(0xFFC3CEDD), Color(0xFF8F9DB3)), 14f, 48f), 0.95f)
            }
        }
        val (sx, sy) = when {
            wet && orb == "peek" -> 5f to -5f
            wet -> 0f to -8f
            orb == "peek" -> 5f to 4f
            else -> 0f to 0f
        }
        val drift = if (on) keyframes(cssProgress(time, 6f, alternate = true), -1.6f, EaseInOut, 1f to 1.6f) else 0f
        val fill = if (dark) {
            if (s == "storm") listOf(Color(0xFFA5B0C2), Color(0xFF5D687C)) else listOf(Color(0xFFDFE6EF), Color(0xFF8E9BB0))
        } else listOf(Color.White, Color(0xFFD6E0EE))
        translate(sx + drift, sy) { cloud(Brush.verticalGradient(fill, 14f, 48f), 1f) }
    }

    fun drop(x: Float, d: Float, dot: Boolean, delayScale: Float = 1f) {
        val p = if (on) cssProgress(time, 1.1f, d * delayScale) else null
        val dx = keyframes(p, 0f, null, 0f to 1f, 1f to -2f)
        val dy = keyframes(p, 0f, null, 0f to -5f, 1f to 10f)
        val alpha = if (p == null) 0.95f else keyframes(p, 0.95f, null, 0f to 0f, 0.25f to 1f, 1f to 0f)
        translate(dx, dy) {
            if (dot) drawCircle(DRIZZLE.copy(alpha = alpha), 1.5f, Offset(x, 46f))
            else drawLine(DROP.copy(alpha = alpha), Offset(x, 44f), Offset(x - 2f, 50f), 2.4f, StrokeCap.Round)
        }
    }

    when (s) {
        "rain", "showers", "storm" -> {
            val list = when (s) {
                "storm" -> DROPS.filterIndexed { i, _ -> i % 3 == 0 }
                "showers" -> DROPS.drop(1)
                else -> DROPS
            }
            list.forEach { drop(it.x, it.d, false) }
        }
        "drizzle" -> DROPS.forEach { drop(it.x, it.d, true, 1.4f) }
        "snow", "sleet" -> {
            (if (s == "sleet") FLAKES.take(2) else FLAKES).forEach { f ->
                val p = if (on) cssProgress(time, 2.8f, f.d) else null
                val dx = keyframes(p, 0f, null, 0f to 0f, 0.5f to 2f, 1f to -1f)
                val dy = keyframes(p, 0f, null, 0f to -4f, 0.5f to 3f, 1f to 10f)
                val alpha = if (p == null) 0.95f else keyframes(p, 1f, null, 0f to 0f, 0.2f to 1f, 1f to 0f)
                translate(dx, dy) {
                    drawCircle(Color.White.copy(alpha = alpha), 2f, Offset(f.x, f.y - 4f))
                    drawCircle(Color(0xFFBFDBFE).copy(alpha = alpha), 2f, Offset(f.x, f.y - 4f), style = Stroke(0.8f))
                }
            }
            if (s == "sleet") DROPS.drop(2).forEach { drop(it.x, it.d, false) }
        }
    }

    if (s == "storm") {
        val p = if (on) cssProgress(time, 3.6f) else null
        val alpha = keyframes(p, 1f, EaseOut, 0.62f to 1f, 0.66f to 0.25f, 0.7f to 1f, 0.74f to 0.35f)
        drawPath(BOLT, Color(0xFFFACC15).copy(alpha = alpha))
        drawPath(BOLT, Color(0xFFF59E0B).copy(alpha = alpha), style = Stroke(1f, join = StrokeJoin.Round))
    }

    if (s == "fog") {
        listOf(48f, 54f, 60f).forEachIndexed { i, y ->
            val dx = if (on) keyframes(cssProgress(time, 5f, i * 0.7f, alternate = true), -2.5f, EaseInOut, 1f to 2.5f) else 0f
            drawLine(
                Color(0xFFE2E8F0).copy(alpha = 0.9f - i * 0.2f),
                Offset(12f + i * 3 + dx, y),
                Offset(52f - (i % 2) * 6 + dx, y),
                3f,
                StrokeCap.Round,
            )
        }
    }

    if (s == "") {
        // Unknown sky: a thermometer.
        drawRoundRect(tint.copy(alpha = 0.8f), Offset(28f, 12f), Size(8f, 30f), CornerRadius(4f), style = Stroke(2.5f))
        drawCircle(Color(0xFFF87171), 7f, Offset(32f, 46f))
        drawRoundRect(Color(0xFFF87171), Offset(30.5f, 26f), Size(3f, 16f), CornerRadius(1.5f))
    }
}

private fun DrawScope.cloud(brush: Brush, alpha: Float) {
    val path = Path().apply {
        addOval(Rect(Offset(20f, 38f), 8f))
        addOval(Rect(Offset(31f, 31f), 11f))
        addOval(Rect(Offset(43f, 37.5f), 8.5f))
        addRect(Rect(20f, 36f, 43f, 46f))
    }
    // One path, so the overlaps fill once.
    drawPath(path, brush, alpha)
}

private fun DrawScope.sun(cx: Float, cy: Float, r: Float, t: Float, on: Boolean) {
    val c = Offset(cx, cy)
    // The glow pulses: scale 1.12 and 75% at half time, every 4 s.
    val p = if (on) cssProgress(t, 4f) else null
    val pulse = keyframes(p, 1f, EaseInOut, 0.5f to 1.12f)
    val pulseAlpha = keyframes(p, 1f, EaseInOut, 0.5f to 0.75f)
    drawCircle(
        Brush.radialGradient(listOf(Color(0xFFFDE68A).copy(alpha = 0.55f), Color(0xFFFDE68A).copy(alpha = 0f)), c, r * 2 * pulse),
        r * 2 * pulse,
        c,
        alpha = pulseAlpha,
    )
    rotate(if (on) (t / 24f % 1f) * 360f else 0f, c) {
        for (i in 0 until 8) {
            val a = i * PI.toFloat() / 4
            drawLine(
                RAY,
                Offset(cx + cos(a) * (r + 4), cy + sin(a) * (r + 4)),
                Offset(cx + cos(a) * (r + 8.5f), cy + sin(a) * (r + 8.5f)),
                2.6f,
                StrokeCap.Round,
            )
        }
    }
    // radialGradient cx 40% cy 38% r 65% of the circle's box.
    drawCircle(
        Brush.radialGradient(*SUN.toTypedArray(), center = Offset(cx - r + 0.8f * r, cy - r + 0.76f * r), radius = 1.3f * r),
        r,
        c,
    )
}

private fun DrawScope.moon(cx: Float, cy: Float, s: Float, t: Float, on: Boolean) {
    withTransform({ translate(cx - 32 * s, cy - 28 * s); scale(s, s, Offset.Zero) }) {
        val crescent = Path.combine(
            androidx.compose.ui.graphics.PathOperation.Difference,
            Path().apply { addOval(Rect(Offset(32f, 28f), 13f)) },
            Path().apply { addOval(Rect(Offset(41f, 20f), 11.5f)) },
        )
        drawPath(crescent, Brush.linearGradient(listOf(Color(0xFFF8FAFC), Color(0xFFC7D2FE)), Offset(19f, 15f), Offset(45f, 41f)))
        fun twinkle(delay: Float) = if (on) keyframes(cssProgress(t, 3f, delay), 1f, EaseInOut, 0.5f to 0.3f) else 1f
        drawPath(STAR_BIG, STAR, alpha = twinkle(0f))
        drawPath(STAR_SMALL, STAR, alpha = twinkle(1.2f))
        drawCircle(STAR.copy(alpha = twinkle(0.6f)), 1f, Offset(52f, 14f))
    }
}
