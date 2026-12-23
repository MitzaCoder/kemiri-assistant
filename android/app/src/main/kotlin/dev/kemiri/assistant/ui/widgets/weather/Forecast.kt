package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.Badge
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FitRow
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.LocalTile
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetIcon
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import java.util.Locale

@Composable
private fun dayName(date: String, locale: Locale): String = when (daysBetween(todayIso(), date)) {
    0L -> stringResource(R.string.w_today)
    1L -> stringResource(R.string.w_tomorrow)
    else -> weekday(date, locale)
}

private fun String.capitalized(locale: Locale) = replaceFirstChar { it.titlecase(locale) }

/** Days ahead (`WeatherForecast.svelte`): each day's icon, chance of rain and a bar from low to high. */
@Composable
fun WeatherForecastCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val days = data.objects("days")
    val official = data.s("source") == "anm"
    val temps = days.flatMap { listOfNotNull(it.n("min"), it.n("max")) }
    val lo = temps.minOrNull() ?: 0.0
    val hi = temps.maxOrNull() ?: 0.0
    val span = maxOf(hi - lo, 1.0)
    fun pct(t: Double) = ((t - lo) / span).toFloat()
    val narrow = windowWidthDp() <= 420f

    Column(Modifier.fillMaxWidth().widgetCard()) {
        CardHeader(
            icon = { WidgetIcon(Lucide.CalendarDays) },
            title = { T(prettyPlace(data.s("place") ?: ""), truncate = true, color = colors.fg) },
            subtitle = stringResource(R.string.w_forecast_days, days.size.toString()),
        ) {
            if (official) Badge(stringResource(R.string.w_official_anm), Lucide.ShieldCheck, official = true)
            else Badge(stringResource(R.string.w_source_model), Lucide.Satellite)
        }
        Column(Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) {
            days.forEachIndexed { i, d ->
                if (i > 0) Box(Modifier.fillMaxWidth().padding(horizontal = 9.6.dp).height(1.dp).background(colors.border.fade(60f)))
                ForecastRow(d, i, loc, narrow, pct = ::pct)
            }
        }
        if (official) data.s("emitted")?.let {
            T(stringResource(R.string.w_issued, dayMonth(it, loc)), Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), style = textStyle(0.7f), color = colors.fgSubtle)
        }
    }
}

@Composable
private fun ForecastRow(d: W, i: Int, loc: Locale, narrow: Boolean, pct: (Double) -> Float) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(if (pressed) colors.surface2.fade(70f) else Color.Transparent, label = "row")
    val date = d.s("date") ?: ""
    // grid: 1fr | 34px icon | 2.6rem pop | 2.1rem low | 3.5–7.5rem bar | 2.1rem high (narrower under 420px).
    val gap = if (narrow) 5.6.dp else 8.dp
    Row(
        Modifier.rise("day$i", i * 45).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(bg)
            .clickable(interaction, indication = null) {}.padding(horizontal = 9.6.dp, vertical = 6.4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(gap),
    ) {
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.Bottom) {
                T(dayName(date, loc).capitalized(loc), style = textStyle(0.875f, weight = 600), color = colors.fg, maxLines = 1)
                T(dayMonth(date, loc), Modifier.padding(start = 4.dp, bottom = 1.dp), style = textStyle(0.75f), color = colors.fgSubtle, maxLines = 1)
            }
            d.s("text")?.let { T(it, style = textStyle(0.75f), color = colors.fgMuted, truncate = true) }
        }
        SkyIcon(d.s("sky"), size = if (narrow) 30.dp else 34.dp, animated = false, label = d.s("text"))
        Row(Modifier.width(if (narrow) 36.8.dp else 41.6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.4.dp)) {
            val pop = d.n("pop")
            if (pop != null && pop >= 10) {
                val blue = if (colors.dark) Color(0xFF7CB4FF) else Color(0xFF3B82F6)
                Icon(Lucide.Droplet, size = 12.dp, tint = blue, filled = true)
                // Overflows its narrow column rather than cut off, as in the browser.
                androidx.compose.material3.Text(
                    "${jsRound(pop)}%",
                    style = textStyle(0.72f, weight = 600).copy(fontFeatureSettings = "tnum"),
                    color = blue,
                    softWrap = false,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Visible,
                )
            }
        }
        Temp(d.n("min"), if (narrow) 30.4.dp else 33.6.dp, low = true)
        BoxWithConstraints(Modifier.width(if (narrow) 64.dp else 120.dp).height(6.dp).clip(CircleShape).background(colors.fg.fade(9f))) {
            val min = d.n("min")
            val max = d.n("max")
            if (min != null && max != null) {
                val start = pct(min)
                val width = maxOf(pct(max) - start, 0.04f)
                val bar = Brush.horizontalGradient(listOf(tempColor(min), tempColor(max)))
                Box(
                    Modifier.offset(x = maxWidth * start).width(maxWidth * width).height(6.dp)
                        .dropShadow(CircleShape, Shadow(radius = 10.dp, spread = (-2).dp, color = colors.fg.fade(12f)))
                        .clip(CircleShape).background(bar),
                )
            }
        }
        Temp(d.n("max"), if (narrow) 30.4.dp else 33.6.dp)
    }
}

@Composable
private fun Temp(t: Double?, width: Dp, low: Boolean = false) {
    val colors = AssistantTheme.colors
    T(
        fmtTemp(t),
        Modifier.width(width),
        style = textStyle(0.9f, weight = if (low) 500 else 600).copy(textAlign = TextAlign.End, fontFeatureSettings = "tnum"),
        color = if (low) colors.fgSubtle else colors.fg,
        maxLines = 1,
    )
}

/** Days ahead folded: as many days as fit; wider, the first day large beside them. */
@Composable
fun ForecastTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val days = data.objects("days")
    val first = days.firstOrNull()
    val wide = LocalTile.current.wide
    val caption = stringResource(R.string.w_forecast_days, days.size.toString())
    val dayList: @Composable () -> Unit = {
        FitRow(30.4.dp, Modifier.offset(x = (-4.8).dp).fillMaxWidth()) {
            days.forEach { d ->
                val today = daysBetween(todayIso(), d.s("date") ?: "") == 0L
                Column(
                    Modifier.clip(RoundedCornerShape(9.6.dp)).background(if (today) colors.accent2.fade(9f) else Color.Transparent).padding(top = 3.2.dp, bottom = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(0.8.dp),
                ) {
                    T(
                        weekday(d.s("date") ?: "", loc, short = true).replace(".", "").uppercase(loc),
                        style = textStyle(0.6f, weight = 700, letterSpacing = 0.04f),
                        color = if (today) colors.accent2 else colors.fgSubtle,
                        maxLines = 1,
                    )
                    SkyIcon(d.s("sky"), size = 26.dp, animated = false, label = d.s("text"))
                    T(fmtTemp(d.n("max")), style = textStyle(0.78f, weight = 650).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
                    T(fmtTemp(d.n("min")), style = textStyle(0.68f).copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
                }
            }
        }
    }
    WidgetTile(
        side = {
            TileCaption(caption)
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            dayList()
        },
    ) {
        TileLabel(prettyPlace(data.s("place") ?: ""), Lucide.CalendarDays)
        if (!wide) dayList()
        // Wide, the first day gets the main column and the days move aside.
        if (wide && first != null) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                T(fmtTemp(first.n("max")), Modifier.weight(1f), style = tileHero(), color = colors.fg)
                SkyIcon(first.s("sky"), size = 40.dp, animated = false, label = first.s("text"))
            }
            T("${dayName(first.s("date") ?: "", loc).capitalized(loc)} · ${fmtTemp(first.n("min"))}", style = textStyle(0.75f, weight = 600), color = colors.fg, maxLines = 1)
        }
        if (!wide) TileFoot { FootLine(caption) }
    }
}
