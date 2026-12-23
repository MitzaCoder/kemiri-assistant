package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.innerShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.FitRow
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileInk
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.AutoGrid
import dev.kemiri.assistant.ui.widgets.b
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.margins
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.o
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

/** White text with the card's faint shadow (`text-shadow: 0 1px 2px rgb(0 0 0 / .12)`). */
private fun TextStyle.ink(alpha: Float = 1f) = copy(
    color = Color.White.copy(alpha = alpha),
    shadow = androidx.compose.ui.graphics.Shadow(Color.Black.copy(alpha = 0.12f), Offset(0f, 1f), 2f),
)

private val statGlass = HazeBlurStyle {
    blurRadius(12.dp)
    noiseFactor(0f)
    colorEffects(
        listOf(
            HazeColorEffect.colorFilter(ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(1.3f) })),
            HazeColorEffect.tint(Color.White.copy(alpha = 0.12f)),
        ),
    )
    fallbackColorEffect(HazeColorEffect.tint(Color.White.copy(alpha = 0.14f)))
}

/**
 * Current conditions (`WeatherNow.svelte`): the sky as the background, its
 * weather moving behind, the temperature large, an animated icon, glass
 * tiles for wind, humidity, pressure and the sun, and the next hours.
 */
@Composable
fun WeatherNowCard(data: W) {
    val loc = locale()
    val station = data.s("source") == "anm"
    val sky = data.s("sky") ?: ""
    val day = data.b("is_day") ?: true
    val today = data.o("today")
    val haze = rememberHazeState()
    val shape = RoundedCornerShape(24.dp)
    val meta = listOfNotNull(
        stringResource(if (station) R.string.w_source_station else R.string.w_source_model),
        data.n("elevation_m")?.let { "${fmtNumber(it, loc)} m" },
        hourOf(data.s("observed")).ifEmpty { null },
    )

    Box(
        Modifier.fillMaxWidth()
            .dropShadow(shape, Shadow(radius = 40.dp, spread = (-18).dp, offset = DpOffset(0.dp, 18.dp), color = Color(15, 23, 42).copy(alpha = 0.55f)))
            .clip(shape)
            .innerShadow(shape, Shadow(radius = 0.dp, offset = DpOffset(0.dp, 1.dp), color = Color.White.copy(alpha = 0.18f))),
    ) {
        Box(Modifier.matchParentSize().hazeSource(haze).background(sceneGradient(sky, day))) {
            Scene(sky, day, Modifier.matchParentSize())
        }
        Column(Modifier.fillMaxWidth().padding(start = 17.6.dp, end = 17.6.dp, top = 16.dp, bottom = 14.4.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    T(prettyPlace(data.s("place") ?: ""), style = textStyle(1.05f, 1.35f, weight = 600, letterSpacing = -0.025f).ink(), truncate = true)
                    Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(if (station) Lucide.RadioTower else Lucide.Satellite, size = 12.dp, tint = Color.White.copy(alpha = 0.7f))
                        T(meta.joinToString(" · "), style = textStyle(0.75f).ink(0.7f), truncate = true)
                    }
                }
                if (data.s("note") != null) {
                    Box(Modifier.size(25.6.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                        Icon(Lucide.Info, size = 14.dp, tint = Color.White)
                    }
                }
            }

            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    // clamp(3.75rem, 14vw, 5rem), weight 200.
                    val size = (windowWidthDp() * 0.14f).coerceIn(60f, 80f)
                    T(
                        fmtTemp(data.n("temp")),
                        Modifier.offset(x = (-3.2).dp),
                        style = textStyle(size / 16f, 1f, weight = 200, letterSpacing = -0.04f).ink(),
                    )
                    data.s("condition")?.let { T(it, style = textStyle(0.95f, weight = 500).ink()) }
                    val feels = data.n("feels")?.let { stringResource(R.string.w_feels_like, fmtTemp(it)) }
                    val minMax = if (today?.n("min") != null && today.n("max") != null) {
                        stringResource(R.string.w_min_max, fmtTemp(today.n("min")), fmtTemp(today.n("max")))
                    } else null
                    val line = listOfNotNull(feels, minMax).joinToString("  ·  ")
                    if (line.isNotEmpty()) T(line, Modifier.padding(top = 2.dp), style = textStyle(0.875f).ink(0.75f))
                }
                // margin: −.75rem −.25rem −.5rem 0.
                SkyIcon(sky, day, 112.dp, label = data.s("condition"), modifier = Modifier.margins(top = -12, end = -4, bottom = -8))
            }

            val stats = buildList<@Composable ColumnScope.() -> Unit> {
                data.n("wind_kmh")?.let { wind ->
                    add {
                        Label(stringResource(R.string.w_wind))
                        Value {
                            data.n("wind_from_deg")?.let { deg ->
                                // The arrow points where the wind blows to.
                                Icon(Lucide.Navigation2, Modifier.graphicsLayer { rotationZ = (deg + 180).toFloat() }, size = 14.dp, tint = Color.White, filled = true)
                            }
                            Big(fmtNumber(wind, loc))
                            Small("km/h")
                            data.n("wind_from_deg")?.let { Small(compass(it, loc)) }
                        }
                        data.n("gust_kmh")?.takeIf { it > 0 }?.let { Hint(stringResource(R.string.w_gusts, "${fmtNumber(it, loc)} km/h")) }
                    }
                }
                data.n("humidity")?.let { humidity ->
                    add {
                        Label(stringResource(R.string.w_humidity))
                        Value {
                            Icon(Lucide.Droplets, size = 14.dp, tint = Color.White)
                            Big(fmtNumber(humidity, loc))
                            Small("%")
                        }
                        Box(Modifier.padding(top = 3.2.dp).fillMaxWidth().height(3.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.18f))) {
                            Box(
                                Modifier.fillMaxWidth((humidity / 100).toFloat().coerceIn(0f, 1f)).height(3.dp).clip(CircleShape)
                                    .background(Brush.horizontalGradient(listOf(Color(0xFF93C5FD), Color(0xFF60A5FA)))),
                            )
                        }
                    }
                }
                data.n("pressure_hpa")?.let { pressure ->
                    add {
                        Label(stringResource(R.string.w_pressure))
                        Value {
                            Icon(Lucide.Gauge, size = 14.dp, tint = Color.White)
                            Big(fmtNumber(pressure, loc))
                            Small("hPa")
                            when (data.s("pressure_trend")) {
                                "up" -> Lucide.ArrowUp
                                "down" -> Lucide.ArrowDown
                                "steady" -> Lucide.ArrowRight
                                else -> null
                            }?.let { Icon(it, size = 14.dp, tint = Color.White.copy(alpha = 0.8f)) }
                        }
                    }
                }
                val sunrise = today?.s("sunrise")
                val sunset = today?.s("sunset")
                if (sunrise != null && sunset != null) {
                    add {
                        Label(stringResource(R.string.w_sun))
                        Value {
                            Icon(Lucide.Sunrise, size = 14.dp, tint = Color.White)
                            Big(sunrise)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(Lucide.Sunset, size = 12.dp, tint = Color.White.copy(alpha = 0.7f))
                            Hint(sunset)
                        }
                    }
                } else today?.n("uv_max")?.let { uv ->
                    add {
                        Label("UV")
                        Value {
                            Icon(Lucide.Sun, size = 14.dp, tint = Color.White)
                            Big(fmtNumber(uv, loc, 1))
                        }
                    }
                }
            }
            BoxWithConstraints(Modifier.padding(top = 14.4.dp)) {
                AutoGrid(maxWidth, 120.dp, 8.dp, stats.size) { i, modifier ->
                    Column(
                        modifier.glassStat(haze).padding(start = 11.2.dp, end = 11.2.dp, top = 8.dp, bottom = 8.8.dp),
                        verticalArrangement = Arrangement.spacedBy(2.4.dp),
                        content = stats[i],
                    )
                }
            }

            val hourly = data.objects("hourly")
            if (hourly.isNotEmpty()) {
                Box(Modifier.padding(top = 9.6.dp).fillMaxWidth().glassStat(haze).padding(top = 8.8.dp, bottom = 5.6.dp)) {
                    HourlyStrip(hourly)
                }
            }
            data.s("snow")?.let { T("❄ $it", Modifier.padding(top = 8.dp), style = textStyle(0.75f).ink(0.75f)) }
        }
    }
}

@Composable
private fun Modifier.glassStat(haze: dev.chrisbanes.haze.HazeState): Modifier {
    val shape = RoundedCornerShape(16.dp)
    return clip(shape).hazeBlur(HazeInput.Sources(haze), remember { statGlass }).border(1.dp, Color.White.copy(alpha = 0.14f), shape)
}

@Composable
private fun Label(text: String) =
    T(text.uppercase(locale()), style = textStyle(0.64f, weight = 600, letterSpacing = 0.06f).ink(0.62f), truncate = true)

@Composable
private fun Value(content: @Composable () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
        CompositionLocalProvider(LocalTextStyle provides textStyle(0.98f, weight = 600).copy(fontFeatureSettings = "tnum").ink()) { content() }
    }
}

@Composable
private fun Big(text: String) = T(text, style = LocalTextStyle.current, maxLines = 1)

@Composable
private fun Small(text: String) = T(text, style = textStyle(0.72f, weight = 500).ink(0.75f), maxLines = 1)

@Composable
private fun Hint(text: String) = T(text, style = textStyle(0.7f).ink(0.7f), truncate = true)

private val NowInk = TileInk(
    label = Color.White.copy(alpha = 0.9f),
    foot = Color.White.copy(alpha = 0.72f),
    caption = Color.White.copy(alpha = 0.72f),
    divider = Color.White.copy(alpha = 0.18f),
)

/** The current conditions folded: place, temperature and icon; wider, the next hours. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NowTile(data: W) {
    val loc = locale()
    val sky = data.s("sky") ?: ""
    val day = data.b("is_day") ?: true
    val today = data.o("today")?.takeIf { it.n("min") != null && it.n("max") != null }
    val hours = data.objects("hourly").take(24)
    WidgetTile(
        accent = Color.White,
        background = sceneGradient(sky, day),
        border = Color.White.copy(alpha = 0.12f),
        shadow = Color(15, 23, 42).copy(alpha = 0.6f),
        ink = NowInk,
        side = {
            if (hours.isNotEmpty()) {
                TileCaption(stringResource(R.string.w_hours_ahead))
                FitRow(36.dp) {
                    hours.forEach { h ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(1.6.dp)) {
                            T(hourOf(h.s("t")).take(2), style = textStyle(0.64f).copy(fontFeatureSettings = "tnum"), color = Color.White.copy(alpha = 0.7f))
                            SkyIcon(h.s("sky"), h.b("day") ?: true, 24.dp, animated = false)
                            T(fmtTemp(h.n("temp")), style = textStyle(0.78f, weight = 600).copy(fontFeatureSettings = "tnum").ink())
                        }
                    }
                }
            }
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(3.2.dp)) {
                val style = textStyle(0.7f).ink(0.8f)
                data.n("feels")?.let { T(stringResource(R.string.w_feels_like, fmtTemp(it)), style = style, maxLines = 1) }
                data.n("wind_kmh")?.let {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(Lucide.Wind, size = 12.dp, tint = Color.White.copy(alpha = 0.8f))
                        T("${fmtNumber(it, loc)} km/h", style = style, maxLines = 1)
                    }
                }
                data.n("humidity")?.let {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(Lucide.Droplets, size = 12.dp, tint = Color.White.copy(alpha = 0.8f))
                        T("${fmtNumber(it, loc)}%", style = style, maxLines = 1)
                    }
                }
            }
        },
    ) {
        TileLabel(prettyPlace(data.s("place") ?: ""), if (data.s("source") == "anm") Lucide.RadioTower else null)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            T(fmtTemp(data.n("temp")), Modifier.weight(1f), style = tileHero(250).ink())
            // margin: −.25rem −.375rem −.25rem 0.
            SkyIcon(sky, day, 48.dp, label = data.s("condition"), modifier = Modifier.margins(top = -4, end = -6, bottom = -4))
        }
        TileFoot {
            data.s("condition")?.let { FootLine(it, style = textStyle(0.7f, 1.35f, weight = 500).ink()) }
            today?.let { FootLine(stringResource(R.string.w_min_max, fmtTemp(it.n("min")), fmtTemp(it.n("max")))) }
        }
    }
}
