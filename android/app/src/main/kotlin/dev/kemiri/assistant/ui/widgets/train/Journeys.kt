package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.Badge
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.LocalTile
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
import dev.kemiri.assistant.ui.widgets.widgetCard

private const val SHOWN = 6

private fun sorted(data: W) = data.objects("journeys").sortedBy { it.s("dep") ?: "" }
private fun key(j: W) = (j.s("dep") ?: "") + j.objects("legs").joinToString(",") { it.s("number") ?: "" }

@Composable
fun changesText(changes: Int) = when (changes) {
    0 -> stringResource(R.string.t_direct)
    1 -> stringResource(R.string.t_change_one)
    else -> stringResource(R.string.t_changes, changes.toString())
}

/** A time with a small "+1" for the next day. */
@Composable
private fun TimeWithDay(time: String, plus: Long, style: androidx.compose.ui.text.TextStyle, color: Color, supRem: Float = 0.6f) {
    val warning = AssistantTheme.colors.warning
    androidx.compose.material3.Text(
        buildAnnotatedString {
            append(time)
            if (plus > 0) withStyle(SpanStyle(fontSize = (supRem * 16 / style.fontSize.value).em, color = warning, baselineShift = BaselineShift.Superscript)) { append("+$plus") }
        },
        style = style,
        color = color,
        maxLines = 1,
    )
}

/**
 * Journeys between two stations (`TrainJourneys.svelte`): each as a line
 * from departure to arrival with its legs in the trains' colors and the
 * waits dashed, tagged fastest, cheapest or next to leave.
 */
@Composable
fun TrainJourneysCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val journeys = sorted(data)
    var expanded by rememberSaveable { mutableStateOf(false) }
    val shown = if (expanded) journeys else journeys.take(SHOWN)
    // The lowest value, when there is a real winner (two or more distinct values).
    fun <T : Comparable<T>> best(values: List<T>) = if (values.toSet().size > 1) values.min() else null
    val fastest = best(journeys.mapNotNull { it.n("duration_min") }.filter { it > 0 })
    val cheapest = best(journeys.mapNotNull { it.n("price_lei") })
    val next = if (data.s("date") == todayIso()) journeys.firstOrNull { localMillis(it.s("dep") ?: "") >= System.currentTimeMillis() } else null

    Column(Modifier.fillMaxWidth().widgetCard().animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))) {
        CardHeader(
            icon = { WidgetIcon(Lucide.TrainFront) },
            title = { Route(data.s("from") ?: "", data.s("to") ?: "") },
            subtitle = "${fmtDate(data.s("date") ?: "", loc)} · ${stringResource(R.string.t_options, journeys.size.toString())}",
        ) { Badge(if (data.s("source") == "cfr") "Mersul Trenurilor" else "Interregional") }
        if (journeys.isEmpty()) T(stringResource(R.string.t_no_journeys), Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), style = textStyle(0.875f), color = colors.fgMuted)
        Column(Modifier.padding(start = 10.dp, end = 10.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            shown.forEachIndexed { i, j ->
                androidx.compose.runtime.key(key(j)) { Journey(j, i, j === next, fastest, cheapest) }
            }
        }
        if (journeys.size > SHOWN) {
            val turn by animateFloatAsState(if (expanded) 180f else 0f, spring(stiffness = 600f), label = "more")
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(8.8.dp),
                horizontalArrangement = Arrangement.spacedBy(5.6.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Lucide.ChevronDown, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgMuted)
                T(if (expanded) stringResource(R.string.t_show_less) else stringResource(R.string.t_show_all, journeys.size.toString()), style = textStyle(0.78f, weight = 600), color = colors.fgMuted)
            }
        }
    }
}

@Composable
fun Route(from: String, to: String) {
    val colors = AssistantTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        T(from, Modifier.weight(1f, fill = false), style = textStyle(0.875f, weight = 600), color = colors.fg, truncate = true)
        Icon(Lucide.ArrowRight, size = 14.dp, tint = colors.fgSubtle)
        T(to, Modifier.weight(1f, fill = false), style = textStyle(0.875f, weight = 600), color = colors.fg, truncate = true)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Journey(j: W, i: Int, next: Boolean, fastest: Double?, cheapest: Double?) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val dep = j.s("dep") ?: ""
    val arr = j.s("arr") ?: ""
    val legs = j.objects("legs")
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.rise(key(j), minOf(i, 8) * 40).fillMaxWidth().clip(shape)
            .background(if (next) colors.accent2.mix(colors.surface, 7f) else colors.surface2.fade(55f))
            .border(1.dp, if (next) colors.accent2.fade(45f) else Color.Transparent, shape)
            .padding(start = 12.8.dp, end = 12.8.dp, top = 10.4.dp, bottom = 9.6.dp),
        verticalArrangement = Arrangement.spacedBy(5.6.dp),
    ) {
        val timeStyle = textStyle(1.15f, weight = 650, letterSpacing = -0.01f).copy(fontFeatureSettings = "tnum")
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            T(hm(dep), style = timeStyle, color = colors.fg)
            Track(j, Modifier.weight(1f))
            TimeWithDay(hm(arr), if (dep.length >= 10 && arr.length >= 10) dayOffset(dep, arr) else 0, timeStyle, colors.fg)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val style = textStyle(0.74f)
            T(j.s("from") ?: "", Modifier.weight(1f), style = style, color = colors.fgMuted, truncate = true)
            T("${fmtDuration(j.n("duration_min"))} · ${changesText(j.n("changes")?.toInt() ?: 0)}", style = style, color = colors.fgSubtle, maxLines = 1)
            T(j.s("to") ?: "", Modifier.weight(1f), style = style.copy(textAlign = TextAlign.End), color = colors.fgMuted, truncate = true)
        }
        Row(Modifier.padding(top = 1.6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                legs.forEach { l ->
                    RankBadge(l.s("rank"), l.s("number") ?: "", small = true)
                    l.n("delay_min")?.takeIf { it > 0 }?.let { T("+${it.toInt()}′", style = textStyle(0.7f, weight = 700), color = colors.warning) }
                }
                if (legs.size == 1) legs[0].s("operator")?.let { T(it, style = textStyle(0.75f), color = colors.fgSubtle, truncate = true) }
                if (legs.any { it.b("seat_choice") == true }) Icon(Lucide.Armchair, size = 14.dp, tint = colors.fgSubtle)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (next) Tag(stringResource(R.string.t_next), Color.White, colors.accent2)
                if (fastest != null && j.n("duration_min") == fastest) Tag(stringResource(R.string.t_fastest), colors.accent2, colors.accent2.fade(12f))
                if (cheapest != null && j.n("price_lei") == cheapest) Tag(stringResource(R.string.t_cheapest), colors.success, colors.success.fade(12f))
                j.n("price_lei")?.let { price ->
                    androidx.compose.material3.Text(
                        buildAnnotatedString {
                            append(fmtLei(price, loc))
                            withStyle(SpanStyle(fontSize = 0.68.em / 0.95f, fontWeight = androidx.compose.ui.text.font.FontWeight(500), color = colors.fgSubtle)) { append(" lei") }
                        },
                        style = textStyle(0.95f, weight = 700).copy(fontFeatureSettings = "tnum"),
                        color = colors.fg,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
private fun Tag(text: String, fg: Color, bg: Color) {
    T(
        text.uppercase(locale()),
        Modifier.clip(CircleShape).background(bg).padding(horizontal = 7.2.dp, vertical = 1.6.dp),
        style = textStyle(0.64f, weight = 700, letterSpacing = 0.03f),
        color = fg,
        maxLines = 1,
    )
}

/** The journey as a line: legs in their trains' colors, waits dashed, dots at the ends. */
@Composable
private fun Track(j: W, modifier: Modifier) {
    val colors = AssistantTheme.colors
    val dep = j.s("dep") ?: ""
    val arr = j.s("arr") ?: ""
    val legs = j.objects("legs")
    Canvas(modifier.height(10.dp)) {
        val h = 6.dp.toPx()
        val top = (size.height - h) / 2
        val r = CornerRadius(h / 2)
        drawRoundRect(colors.fg.fade(7f), Offset(0f, top), Size(size.width, h), r)
        val total = runCatching { maxOf(minutesBetween(dep, arr), 1).toFloat() }.getOrDefault(1f)
        var drew = false
        legs.forEachIndexed { i, l ->
            val ld = l.s("dep") ?: return@forEachIndexed
            val la = l.s("arr") ?: return@forEachIndexed
            val start = minutesBetween(dep, ld) / total
            val width = minutesBetween(ld, la) / total
            drawRoundRect(rankColor(l.s("rank")), Offset(start * size.width, top), Size(width * size.width, h), r)
            drew = true
            val nextDep = legs.getOrNull(i + 1)?.s("dep") ?: return@forEachIndexed
            val wait = minutesBetween(la, nextDep) / total
            // repeating-linear-gradient(90deg, fg-subtle 0 3px, transparent 3px 6px), inset 2px.
            val x0 = (start + width) * size.width
            val x1 = x0 + wait * size.width
            var x = x0
            while (x < x1) {
                drawRect(colors.fgSubtle.copy(alpha = 0.7f), Offset(x, top + 2.dp.toPx()), Size(minOf(3.dp.toPx(), x1 - x), h - 4.dp.toPx()))
                x += 6.dp.toPx()
            }
        }
        if (!drew) drawRoundRect(rankColor(legs.firstOrNull()?.s("rank")), Offset(0f, top), Size(size.width, h), r)
        val dot = 5.dp.toPx()
        val cy = size.height / 2
        drawCircle(colors.surface, dot, Offset(0f, cy))
        drawCircle(colors.fg, dot - 1.25.dp.toPx(), Offset(0f, cy), style = Stroke(2.5.dp.toPx()))
        drawCircle(colors.fg, dot, Offset(size.width, cy))
    }
}

/** Journeys folded: the next to leave, large; wide, the ones after it. */
@Composable
fun JourneysTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val journeys = sorted(data)
    val lead = (if (data.s("date") == todayIso()) journeys.firstOrNull { localMillis(it.s("dep") ?: "") >= System.currentTimeMillis() } else null) ?: journeys.firstOrNull()
    val later = lead?.let { journeys.drop(journeys.indexOf(it) + 1).take(4) } ?: emptyList()
    val prices = journeys.mapNotNull { it.n("price_lei") }
    val fastest = journeys.mapNotNull { it.n("duration_min") }.filter { it > 0 }.minOrNull()
    // Short of room, the price stays and the duration goes.
    val roomy = LocalTile.current.width > 416.dp
    WidgetTile(
        side = if (later.isEmpty()) null else ({
            TileCaption(stringResource(R.string.t_later))
            Column(verticalArrangement = Arrangement.spacedBy(3.2.dp)) {
                later.forEach { j ->
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.surface2.fade(60f)).padding(horizontal = 7.2.dp, vertical = 3.2.dp),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        val style = textStyle(0.74f).copy(fontFeatureSettings = "tnum")
                        T(hm(j.s("dep")), style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(650)), color = colors.fg, maxLines = 1)
                        T("→ ${hm(j.s("arr"))}", style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(500)), color = colors.fgMuted, maxLines = 1)
                        val price = j.n("price_lei")
                        T(
                            "${fmtDuration(j.n("duration_min"))} · ${changesText(j.n("changes")?.toInt() ?: 0)}",
                            Modifier.weight(1f).graphicsLayer { alpha = if (price != null && !roomy) 0f else 1f },
                            style = textStyle(0.68f),
                            color = colors.fgSubtle,
                            truncate = true,
                        )
                        price?.let { T(fmtLei(it, loc), style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(650)), color = colors.fg, maxLines = 1) }
                    }
                }
            }
        }),
    ) {
        TileLabel(fmtDate(data.s("date") ?: "", loc), Lucide.TrainFront)
        Column {
            val style = textStyle(0.8f, 1.3f, weight = 650)
            T(data.s("from") ?: "", style = style, color = colors.fg, truncate = true)
            T("→ ${data.s("to") ?: ""}", style = style, color = colors.fg, truncate = true)
        }
        if (lead != null) {
            Row(Modifier.padding(top = 2.4.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
                T(hm(lead.s("dep")), style = textStyle(1.45f, 1f, weight = 650, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
                val dep = lead.s("dep") ?: ""
                val arr = lead.s("arr") ?: ""
                TimeWithDay("→ ${hm(arr)}", if (dep.length >= 10 && arr.length >= 10) dayOffset(dep, arr) else 0, textStyle(0.8f, weight = 600).copy(fontFeatureSettings = "tnum"), colors.fgMuted)
            }
        }
        TileFoot {
            FootLine(stringResource(R.string.t_options, journeys.size.toString()))
            if (prices.isNotEmpty()) FootLine(stringResource(R.string.t_from_price, fmtLei(prices.min(), loc)))
            else if (fastest != null) FootLine("${stringResource(R.string.t_fastest)} · ${fmtDuration(fastest)}")
        }
    }
}
