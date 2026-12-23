package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.Badge
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetIcon
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.b
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private const val MAX = 12.0
private val AMBER = Color(0xFFF59E0B)

@Composable
private fun categories() = listOf(
    stringResource(R.string.w_uv_0), stringResource(R.string.w_uv_1), stringResource(R.string.w_uv_2),
    stringResource(R.string.w_uv_3), stringResource(R.string.w_uv_4),
)

/** The daylight hours of the hourly UV, as the card shows them. */
private fun daylight(data: W) = data.objects("hourly").filter { (hourOf(it.s("t")).take(2).toIntOrNull() ?: 0) in 6..20 }

/**
 * The UV index (`WeatherUv.svelte`): a gauge colored by the WHO bands with
 * today's peak marked, the day's hours as bars, and what to do about it.
 */
@Composable
fun WeatherUvCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val day = data.b("is_day") ?: true
    val uvMax = data.n("uv_max") ?: 0.0
    val value = if (day) data.n("uv") ?: 0.0 else 0.0
    val level = uvLevel(value)
    val maxLevel = uvLevel(uvMax)
    val categories = categories()
    val measurer = rememberTextMeasurer()

    Column(Modifier.fillMaxWidth().widgetCard()) {
        CardHeader(
            icon = { WidgetIcon(Lucide.Sun, AMBER) },
            title = { T("${stringResource(R.string.w_uv_title)} · ${prettyPlace(data.s("place") ?: "")}", truncate = true, color = colors.fg) },
            subtitle = stringResource(R.string.w_model_at, fmtNumber(data.n("elevation_m") ?: 0.0, loc)),
            modifier = Modifier.padding(bottom = 0.dp),
        ) { Badge("Open-Meteo", Lucide.Satellite) }

        Box(Modifier.padding(top = 8.dp).align(Alignment.CenterHorizontally).widthIn(max = 272.dp).fillMaxWidth().aspectRatio(200f / 118f)) {
            Canvas(Modifier.fillMaxWidth().aspectRatio(200f / 118f)) {
                scale(size.width / 200f, size.width / 200f, Offset.Zero) {
                    fun at(uv: Double, r: Float = 80f): Offset {
                        val a = PI - (uv.coerceIn(0.0, MAX) / MAX) * PI
                        return Offset((100 + r * cos(a)).toFloat(), (100 - r * sin(a)).toFloat())
                    }
                    val arc = Path().apply { arcTo(androidx.compose.ui.geometry.Rect(20f, 20f, 180f, 180f), 180f, 180f, true) }
                    drawPath(arc, colors.fg.fade(8f), style = Stroke(18f, cap = StrokeCap.Round))
                    // Colors change at the WHO boundaries, spaced along x as they fall on the arc.
                    fun offset(uv: Double) = ((1 - cos(PI * uv / MAX)) / 2).toFloat()
                    val stops = listOf(0.0, 3.0, 6.0, 8.5, 11.0).mapIndexed { i, uv -> offset(uv) to UV_COLORS[i] }.toTypedArray()
                    drawPath(arc, Brush.horizontalGradient(*stops, startX = 20f, endX = 180f), alpha = if (day) 1f else 0.45f, style = Stroke(12f, cap = StrokeCap.Round))
                    if (uvMax > 0) drawCircle(UV_COLORS[maxLevel], 3f, at(uvMax, 94f))
                    val m = at(value)
                    drawCircle(Brush.radialGradient(listOf(UV_COLORS[level].copy(alpha = 0.8f), Color.Transparent), m, 15f), 15f, m)
                    drawCircle(Color.White, 7.5f, m)
                    drawCircle(UV_COLORS[level], 7.5f, m, style = Stroke(4f))
                }
                // "0" and "11+" at 9 viewBox units, under the arc's ends; drawn in pixels.
                val k = size.width / 200f
                val labelStyle = textStyle(0.5625f, weight = 600).copy(fontSize = (9 * k).toSp(), color = colors.fgSubtle)
                for ((text, x) in listOf("0" to 20f, "11+" to 180f)) {
                    val label = measurer.measure(text, labelStyle)
                    drawText(label, topLeft = Offset(x * k - label.size.width / 2f, 116f * k - label.firstBaseline))
                }
            }
            Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 6.4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                // In light mode the web darkens the category a little (saturate 1.2, brightness .9).
                val ink = if (colors.dark) UV_COLORS[level] else UV_COLORS[level].mix(Color.Black, 88f)
                if (day) {
                    T(fmtNumber(value, loc, 1), style = textStyle(2.6f, 1f, weight = 250, letterSpacing = -0.03f).copy(fontFeatureSettings = "tnum"), color = colors.fg)
                    T(categories[level], Modifier.padding(top = 3.2.dp), style = textStyle(0.8f, weight = 700), color = ink)
                } else {
                    SkyIcon("clear", false, 46.dp)
                    T(stringResource(R.string.w_uv_night), Modifier.padding(top = 3.2.dp), style = textStyle(0.8f, weight = 700), color = colors.fgMuted)
                }
            }
        }

        if (uvMax > 0) {
            T(
                stringResource(R.string.w_uv_peak, fmtNumber(uvMax, loc, 1), data.s("uv_max_time") ?: ""),
                Modifier.fillMaxWidth().offset(y = (-4).dp),
                style = textStyle(0.75f).copy(textAlign = TextAlign.Center),
                color = colors.fgMuted,
            )
        }

        val hours = daylight(data)
        if (hours.any { (it.n("uv") ?: 0.0) > 0 }) {
            val scale = maxOf(uvMax, 4.0)
            val current = hourOf(data.s("time")).take(2)
            Row(
                Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp).fillMaxWidth().height(62.dp),
                horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.Bottom,
            ) {
                for (h in hours) {
                    val hour = hourOf(h.s("t")).take(2)
                    val uv = h.n("uv") ?: 0.0
                    val now = day && hour == current
                    Column(Modifier.weight(1f).widthIn(max = 18.dp).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.Bottom)) {
                        val barColor = if (uv > 0) UV_COLORS[uvLevel(uv)] else colors.borderStrong
                        Box(
                            Modifier.fillMaxWidth().height(maxOf(2.0, uv / scale * 44).dp)
                                .drawBehind {
                                    if (now) {
                                        // box-shadow rings: 2px surface, then 1.5px fg.
                                        val r = CornerRadius(4.dp.toPx())
                                        drawRoundRect(colors.fg, Offset(-3.5f * density, -3.5f * density), Size(size.width + 7 * density, size.height + 7 * density), CornerRadius(r.x + 3.5f * density))
                                        drawRoundRect(colors.surface, Offset(-2 * density, -2 * density), Size(size.width + 4 * density, size.height + 4 * density), CornerRadius(r.x + 2 * density))
                                    }
                                }
                                .graphicsLayer { alpha = if (now) 1f else 0.85f }
                                .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp, bottomStart = 2.dp, bottomEnd = 2.dp))
                                .background(barColor),
                        )
                        T(
                            if ((hour.toIntOrNull() ?: 1) % 3 == 0) hour else "",
                            Modifier.height(12.8.dp),
                            style = textStyle(0.6f, weight = 600).copy(fontFeatureSettings = "tnum"),
                            color = colors.fgSubtle,
                            maxLines = 1,
                        )
                    }
                }
            }
        }

        if (day || uvMax >= 3) {
            val lv = if (day) level else maxLevel
            val advice = listOf(R.string.w_uv_advice_0, R.string.w_uv_advice_1, R.string.w_uv_advice_2, R.string.w_uv_advice_3, R.string.w_uv_advice_4)
            val burn = listOf("> 60 min", "30–60 min", "20–30 min", "10–20 min", "< 10 min")
            Column(
                Modifier.padding(start = 12.dp, end = 12.dp, top = 9.6.dp, bottom = 12.dp).fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp)).background(colors.surface2).padding(horizontal = 12.dp, vertical = 9.6.dp),
                verticalArrangement = Arrangement.spacedBy(5.6.dp),
            ) {
                val style = textStyle(0.8f, 1.45f)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Lucide.ShieldHalf, Modifier.padding(top = 2.dp), size = 14.dp, tint = UV_COLORS[lv])
                    T(stringResource(advice[lv]), style = style, color = colors.fgMuted)
                }
                if (day) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Lucide.Clock, Modifier.padding(top = 2.dp), size = 14.dp, tint = colors.fgSubtle)
                        T(stringResource(R.string.w_uv_burn, burn[level]), style = style, color = colors.fgSubtle)
                    }
                }
            }
        } else Box(Modifier.height(12.dp))
    }
}

/** UV folded: the index and its band on a scale; wide, the day's hours as bars. */
@Composable
fun UvTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val day = data.b("is_day") ?: true
    val value = if (day) data.n("uv") ?: 0.0 else 0.0
    val level = uvLevel(value)
    val uv = UV_COLORS[level]
    val hours = daylight(data)
    val scale = maxOf(data.n("uv_max") ?: 0.0, 4.0)
    val current = hourOf(data.s("time")).take(2)
    WidgetTile(
        accent = AMBER,
        side = if (hours.isEmpty()) null else ({
            TileCaption(stringResource(R.string.w_today))
            Row(Modifier.weight(1f).heightIn(min = 64.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                for (h in hours) {
                    val hour = hourOf(h.s("t")).take(2)
                    val now = day && hour == current
                    Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.2.dp, Alignment.Bottom)) {
                        BoxWithConstraints(Modifier.weight(1f).widthIn(max = 14.4.dp).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                            val hv = h.n("uv") ?: 0.0
                            Box(
                                Modifier.fillMaxWidth().height(maxHeight * ((hv / scale).toFloat().coerceIn(0.03f, 1f)))
                                    .graphicsLayer { alpha = if (now) 1f else 0.75f }
                                    .clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp, bottomStart = 1.dp, bottomEnd = 1.dp))
                                    .background(UV_COLORS[uvLevel(hv)]),
                            )
                        }
                        T(
                            if ((hour.toIntOrNull() ?: 1) % 3 == 0) hour.toInt().toString() else "",
                            Modifier.height(12.8.dp),
                            style = textStyle(0.6f).copy(fontFeatureSettings = "tnum"),
                            color = colors.fgSubtle,
                            maxLines = 1,
                        )
                    }
                }
            }
        }),
    ) {
        TileLabel(prettyPlace(data.s("place") ?: ""), Lucide.Sun)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            T(fmtNumber(value, loc, 1), style = tileHero(500), color = uv.mix(colors.fg, 70f))
            T(categories()[level], Modifier.padding(bottom = 2.dp), style = textStyle(0.72f, weight = 650), color = colors.fgMuted, maxLines = 1)
        }
        // The WHO bands: 0–3, 3–6, 6–8, 8–11, 11+.
        BoxWithConstraints(Modifier.padding(top = 5.6.dp, bottom = 1.6.dp).fillMaxWidth().height(11.dp), contentAlignment = Alignment.CenterStart) {
            Row(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape)) {
                listOf(0.25f, 0.25f, 0.16f, 0.26f, 0.08f).forEachIndexed { i, w -> Box(Modifier.weight(w).fillMaxHeight().background(UV_COLORS[i])) }
            }
            val x = maxWidth * (value / MAX).toFloat().coerceIn(0f, 1f)
            Box(
                Modifier.offset(x = x - 5.5.dp).size(11.dp)
                    .dropShadow(CircleShape, androidx.compose.ui.graphics.shadow.Shadow(radius = 4.dp, offset = androidx.compose.ui.unit.DpOffset(0.dp, 1.dp), color = Color.Black.copy(alpha = 0.25f)))
                    .clip(CircleShape).background(Color.White).border(2.5.dp, uv, CircleShape),
            )
        }
        TileFoot {
            FootLine(
                if (day) stringResource(R.string.w_uv_peak, fmtNumber(data.n("uv_max") ?: 0.0, loc, 1), data.s("uv_max_time") ?: "")
                else stringResource(R.string.w_uv_night),
                lines = 2,
            )
        }
    }
}
