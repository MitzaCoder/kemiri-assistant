package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.b
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.s

private const val COL = 50f
private const val TOP = 22f
private const val BAND = 44f
private const val HEIGHT = TOP + BAND + 6

/**
 * The next hours on a glass strip (`HourlyStrip.svelte`): hour, icon, a
 * temperature curve colored by temperature, and chance of precipitation.
 */
@Composable
fun HourlyStrip(hours: List<W>) {
    val temps = hours.mapNotNull { it.n("temp") }
    if (hours.isEmpty()) return
    val lo = temps.minOrNull() ?: 0.0
    val hi = temps.maxOrNull() ?: 0.0
    val measurer = rememberTextMeasurer()
    val now = stringResource(R.string.w_now)
    Box(
        Modifier
            .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
            // mask: transparent → black 12px … black calc(100% − 24px) → transparent.
            .drawWithContent {
                drawContent()
                val w = size.width
                drawRect(
                    Brush.horizontalGradient(
                        0f to Color.Transparent,
                        (12.dp.toPx() / w) to Color.Black,
                        (1 - 24.dp.toPx() / w) to Color.Black,
                        1f to Color.Transparent,
                    ),
                    blendMode = BlendMode.DstIn,
                )
            }
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 4.dp),
    ) {
        Column {
            Row {
                hours.forEachIndexed { i, h ->
                    T(
                        if (i == 0) now else hourOf(h.s("t")).take(2),
                        Modifier.width(COL.dp),
                        style = textStyle(0.72f, weight = if (i == 0) 650 else 500).copy(textAlign = TextAlign.Center, fontFeatureSettings = "tnum"),
                        color = if (i == 0) Color.White else Color.White.copy(alpha = 0.7f),
                    )
                }
            }
            Row(Modifier.padding(top = 4.8.dp)) {
                hours.forEach { h ->
                    Box(Modifier.width(COL.dp), contentAlignment = Alignment.Center) {
                        SkyIcon(h.s("sky"), h.b("day") ?: true, 26.dp, animated = false)
                    }
                }
            }
            Canvas(Modifier.offset(y = (-2).dp).size((hours.size * COL).dp, HEIGHT.dp)) {
                val u = density
                fun y(t: Double) = (TOP + if (hi == lo) BAND / 2 else ((1 - (t - lo) / (hi - lo)) * BAND).toFloat()) * u
                val coords = hours.mapIndexedNotNull { i, h -> h.n("temp")?.let { Offset((i * COL + COL / 2) * u, y(it)) to it } }
                if (coords.isEmpty()) return@Canvas
                val line = smoothPath(coords.map { it.first })
                val area = smoothPath(coords.map { it.first }).apply {
                    lineTo(coords.last().first.x, HEIGHT * u)
                    lineTo(coords.first().first.x, HEIGHT * u)
                    close()
                }
                val top = coords.minOf { it.first.y }
                drawPath(area, Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.28f), Color.White.copy(alpha = 0f)), top, HEIGHT * u))
                drawPath(
                    line,
                    Brush.verticalGradient(listOf(tempColor(hi), tempColor(lo)), TOP * u, (TOP + BAND) * u),
                    style = Stroke(2.5f * u, cap = StrokeCap.Round),
                )
                coords.forEachIndexed { i, (c, temp) ->
                    drawCircle(Color.White.copy(alpha = if (i == 0) 1f else 0.75f), (if (i == 0) 3.5f else 2f) * u, c)
                    val label = measurer.measure(fmtTemp(temp), textStyle(0.75f, weight = 600).copy(fontSize = 12.sp, color = Color.White, fontFeatureSettings = "tnum"))
                    // SVG text sits on its baseline, 8 above the point.
                    drawText(label, topLeft = Offset(c.x - label.size.width / 2, c.y - 8 * u - label.firstBaseline))
                }
            }
            Row {
                hours.forEach { h ->
                    val pop = h.n("pop") ?: 0.0
                    Column(Modifier.width(COL.dp).height(26.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Bottom)) {
                        Box(
                            Modifier.graphicsLayer { alpha = if (pop >= 10) 1f else 0.25f }
                                .size(14.dp, maxOf(2.0, pop * 0.14).dp)
                                .clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp, bottomStart = 1.dp, bottomEnd = 1.dp))
                                .background(Brush.verticalGradient(listOf(Color(0xFF93C5FD), Color(0xFF60A5FA)))),
                        )
                        T(
                            "${jsRound(pop)}%",
                            Modifier.graphicsLayer { alpha = if (pop >= 10) 1f else 0f },
                            style = textStyle(0.64f, 1f, weight = 650),
                            color = Color(0xFFE0EDFF),
                        )
                    }
                }
            }
        }
    }
}
