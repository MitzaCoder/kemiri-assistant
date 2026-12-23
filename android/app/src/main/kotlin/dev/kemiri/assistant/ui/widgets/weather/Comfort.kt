package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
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
import dev.kemiri.assistant.ui.widgets.margins
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import kotlin.math.ceil
import kotlin.math.floor

private data class Reading(val key: String, val label: String, val value: Double)

/** Air, shade and, when the sun adds something, in sun. */
@Composable
private fun readings(data: W): Pair<Boolean, List<Reading>> {
    val sunny = (data.b("is_day") ?: false) && (data.n("sun_boost") ?: 0.0) >= 0.5
    return sunny to buildList {
        add(Reading("air", stringResource(R.string.w_air), data.n("temp") ?: 0.0))
        add(Reading("shade", stringResource(R.string.w_shade), data.n("feels") ?: 0.0))
        if (sunny) add(Reading("sun", stringResource(R.string.w_in_sun), data.n("sun_feel") ?: 0.0))
    }
}

@Composable
private fun Dot(color: Color, sun: Boolean = false) {
    Box(
        Modifier.size(if (sun) 12.dp else 8.dp).clip(CircleShape).background(if (sun) Color(0xFFF59E0B).fade(35f) else Color.Transparent),
        contentAlignment = Alignment.Center,
    ) { Box(Modifier.size(8.dp).clip(CircleShape).background(color)) }
}

/**
 * How warm it feels (`WeatherComfort.svelte`): the air, the shade and the
 * sun as big numbers and as marks on a temperature scale, and what drives it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WeatherComfortCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val (sunny, list) = readings(data)
    val lo = floor(list.minOf { it.value } - 4)
    val hi = ceil(maxOf(lo + 14, list.maxOf { it.value } + 4))
    fun pct(t: Double) = ((t - lo) / (hi - lo)).toFloat().coerceIn(0f, 1f)
    val day = data.b("is_day") ?: true

    Column(Modifier.fillMaxWidth().widgetCard()) {
        CardHeader(
            icon = { WidgetIcon(Lucide.Thermometer) },
            title = { T("${stringResource(R.string.w_comfort_title)} · ${prettyPlace(data.s("place") ?: "")}", truncate = true, color = colors.fg) },
            subtitle = stringResource(R.string.w_model_at, fmtNumber(data.n("elevation_m") ?: 0.0, loc)),
            modifier = Modifier.padding(bottom = 0.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                SkyIcon(data.s("sky"), day, 28.dp)
                if (windowWidthDp() >= 640f) data.s("condition")?.let { T(it, style = textStyle(0.75f, weight = 500), color = colors.fgMuted, maxLines = 1) }
            }
        }
        Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 13.6.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (r in list) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.6.dp)) {
                        Dot(tempColor(r.value), sun = r.key == "sun")
                        T(r.label.uppercase(loc), style = textStyle(0.66f, weight = 650, letterSpacing = 0.06f), color = colors.fgSubtle, maxLines = 1)
                    }
                    T(
                        (if (r.key == "sun") "~" else "") + fmtTemp(r.value, 1),
                        style = textStyle(1.9f, 1.1f, weight = 250, letterSpacing = -0.03f).copy(fontFeatureSettings = "tnum"),
                        color = colors.fg,
                        maxLines = 1,
                    )
                }
            }
        }
        // The readings as marks on the temperature scale between lo and hi.
        BoxWithConstraints(Modifier.padding(start = 17.6.dp, end = 17.6.dp, top = 14.4.dp).fillMaxWidth()) {
            Column {
                Box(Modifier.padding(top = 3.2.dp).fillMaxWidth().height(8.dp).graphicsLayer { alpha = 0.9f }.clip(CircleShape).background(tempGradient(lo, hi)))
                Row(Modifier.padding(top = 4.8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    val style = textStyle(0.64f, weight = 600).copy(fontFeatureSettings = "tnum")
                    T(fmtTemp(lo), style = style, color = colors.fgSubtle)
                    T(fmtTemp(hi), style = style, color = colors.fgSubtle)
                }
            }
            for (r in list) {
                val sun = r.key == "sun"
                val size = if (sun) 22.4.dp else 16.dp
                Box(
                    Modifier.offset(x = maxWidth * pct(r.value) - size / 2, y = 7.2.dp - size / 2).size(size)
                        .dropShadow(CircleShape, Shadow(radius = 5.dp, offset = DpOffset(0.dp, 1.dp), color = Color.Black.copy(alpha = 0.3f)))
                        .border(if (sun) 2.dp else 3.dp, colors.surface, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { if (sun) Icon(Lucide.Sun, size = 12.dp, tint = Color.White) }
            }
        }
        FlowRow(Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 12.8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.4.dp), verticalArrangement = Arrangement.spacedBy(6.4.dp)) {
            Chip(Lucide.Droplets, "${fmtNumber(data.n("humidity") ?: 0.0, loc)}%")
            Chip(Lucide.Wind, "${fmtNumber(data.n("wind_kmh") ?: 0.0, loc, 1)} km/h")
            if (day) Chip(Lucide.Sun, "${fmtNumber(data.n("radiation_direct") ?: 0.0, loc)} / ${fmtNumber(data.n("radiation_global") ?: 0.0, loc)} W/m²")
            else Chip(Lucide.Moon, stringResource(R.string.w_night_no_sun))
            Spacer(Modifier.weight(1f))
            Chip(Lucide.Satellite, "Open-Meteo")
        }
        if (sunny) T(stringResource(R.string.w_sun_estimate), Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), style = textStyle(0.7f), color = colors.fgSubtle)
    }
}

@Composable
private fun Chip(icon: LucideIcon, text: String) {
    val colors = AssistantTheme.colors
    Row(
        Modifier.height(28.dp).clip(CircleShape).background(colors.surface2).padding(horizontal = 9.6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.8.dp),
    ) {
        Icon(icon, size = 14.dp, tint = colors.fgMuted)
        T(text, style = textStyle(0.74f, weight = 550).copy(fontFeatureSettings = "tnum"), color = colors.fgMuted, maxLines = 1)
    }
}

/** Comfort folded: what it feels like, in sun or shade; wide, all three readings. */
@Composable
fun ComfortTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val (sunny, list) = readings(data)
    val felt = if (sunny) data.n("sun_feel") ?: 0.0 else data.n("feels") ?: 0.0
    WidgetTile(
        side = {
            TileCaption(data.s("condition") ?: stringResource(R.string.w_comfort_title))
            Row(Modifier.padding(top = 3.2.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (r in list) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.4.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
                            Dot(tempColor(r.value))
                            T(r.label, style = textStyle(0.66f, weight = 600), color = colors.fgMuted, maxLines = 1)
                        }
                        T((if (r.key == "sun") "~" else "") + fmtTemp(r.value, 1), style = textStyle(1.1f, weight = 600).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val style = textStyle(0.7f)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Lucide.Wind, size = 12.dp, tint = colors.fgSubtle)
                    T("${fmtNumber(data.n("wind_kmh") ?: 0.0, loc, 1)} km/h", style = style, color = colors.fgSubtle, maxLines = 1)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Lucide.Droplets, size = 12.dp, tint = colors.fgSubtle)
                    T("${fmtNumber(data.n("humidity") ?: 0.0, loc)}%", style = style, color = colors.fgSubtle, maxLines = 1)
                }
            }
        },
    ) {
        TileLabel(prettyPlace(data.s("place") ?: ""), Lucide.Thermometer)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T((if (sunny) "~" else "") + fmtTemp(felt), style = tileHero(), color = colors.fg)
                Row(Modifier.padding(top = 4.8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
                    Dot(tempColor(felt))
                    if (sunny) Icon(Lucide.Sun, size = 12.dp, tint = colors.fgMuted)
                    T(stringResource(if (sunny) R.string.w_in_sun else R.string.w_shade), style = textStyle(0.72f, weight = 600), color = colors.fgMuted, maxLines = 1)
                }
            }
            SkyIcon(data.s("sky"), data.b("is_day") ?: true, 38.dp, animated = false, label = data.s("condition"), modifier = Modifier.margins(top = -4, end = -4, bottom = -4))
        }
        TileFoot {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                FootLine("${stringResource(R.string.w_air)} ${fmtTemp(data.n("temp"), 1)}")
                FootLine("·", color = colors.fgSubtle.copy(alpha = 0.5f))
                Icon(Lucide.Droplets, size = 12.dp, tint = colors.fgSubtle)
                FootLine("${fmtNumber(data.n("humidity") ?: 0.0, loc)}%")
            }
        }
    }
}
