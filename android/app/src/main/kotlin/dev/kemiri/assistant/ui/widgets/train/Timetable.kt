package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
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
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.b
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.o
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.strings
import dev.kemiri.assistant.ui.widgets.widgetCard
import java.text.Normalizer

private const val COLLAPSE_OVER = 12

private fun norm(s: String) = Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase()

/** Index of the stop the train last left, from "between A and B" or "passing X". */
private fun position(data: W): Int {
    val live = data.o("live")?.takeIf { it.b("tracking") == true } ?: return -1
    val name = live.strings("between").firstOrNull() ?: live.s("passing") ?: return -1
    return data.objects("stops").indexOfFirst { norm(it.s("station") ?: "") == norm(name) }
}

/**
 * A train's run (`TrainTimetable.svelte`): live status, then its stops on a
 * rail colored like the train, the stretch already run filled in, the
 * train bobbing where it is. Long routes show the ends and the stretch
 * around the train until expanded.
 */
@Composable
fun TrainTimetableCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val rank = rankColor(data.s("rank"))
    val stops = data.objects("stops")
    val live = data.o("live")
    val pos = position(data)
    val moving = live?.strings("between")?.isNotEmpty() == true && pos >= 0
    var expanded by rememberSaveable { mutableStateOf(false) }
    val n = stops.size
    fun visible(i: Int) = expanded || n <= COLLAPSE_OVER || i < 2 || i >= n - 2 || (pos >= 0 && i in pos - 1..pos + 2)
    val hidden = (0 until n).count { !visible(it) }

    Column(Modifier.fillMaxWidth().widgetCard().animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))) {
        CardHeader(
            icon = { RankBadge(data.s("rank"), data.s("number") ?: "") },
            title = { Route(data.s("origin") ?: stops.firstOrNull()?.s("station") ?: "", data.s("destination") ?: stops.lastOrNull()?.s("station") ?: "") },
            subtitle = fmtDate(data.s("date") ?: "", loc) + (data.s("operator")?.let { " · $it" } ?: "") + (data.s("name")?.let { " · $it" } ?: ""),
            modifier = Modifier.padding(bottom = 2.4.dp),
        )
        if (live != null) LiveBox(live)
        Column(Modifier.padding(start = 9.6.dp, end = 9.6.dp, top = 1.6.dp, bottom = 12.dp)) {
            for (i in 0 until n) {
                if (visible(i)) {
                    Stop(stops[i], first = i == 0, last = i == n - 1, passed = pos >= 0 && i <= pos, rank = rank)
                    if (moving && i == pos) TrainHere(rank)
                } else if (visible(i - 1)) {
                    RailRow(rank, dashed = true, dot = false) {
                        T(stringResource(R.string.t_more_stops, hidden.toString()), Modifier.clickable { expanded = true }.padding(vertical = 8.dp), style = textStyle(0.72f, weight = 600), color = colors.accent2)
                    }
                }
            }
        }
        if (expanded && n > COLLAPSE_OVER) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            Row(
                Modifier.fillMaxWidth().clickable { expanded = false }.padding(8.8.dp),
                horizontalArrangement = Arrangement.spacedBy(5.6.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Lucide.ChevronUp, size = 14.dp, tint = colors.fgMuted)
                T(stringResource(R.string.t_show_less), style = textStyle(0.75f, weight = 600), color = colors.fgMuted)
            }
        }
    }
}

@Composable
private fun LiveBox(live: W) {
    val colors = AssistantTheme.colors
    val tracking = live.b("tracking") == true
    val late = (live.n("delay_min") ?: 0.0) > 0
    val ink = when {
        tracking && late -> colors.warning.mix(colors.fg, 75f)
        tracking -> colors.success.mix(colors.fg, 70f)
        else -> colors.fgMuted
    }
    val bg = when {
        tracking && late -> colors.warning.fade(12f)
        tracking -> colors.success.fade(11f)
        else -> colors.surface2
    }
    Row(
        Modifier.padding(start = 13.6.dp, end = 13.6.dp, bottom = 8.dp).fillMaxWidth().clip(RoundedCornerShape(14.4.dp)).background(bg).padding(horizontal = 12.8.dp, vertical = 8.8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.4.dp),
    ) {
        Pulse(ink, ping = tracking)
        CompositionLocalProvider(LocalContentColor provides ink) {
            if (tracking) {
                Column(Modifier.weight(1f)) {
                    T(
                        if (late) stringResource(R.string.t_delayed, (live.n("delay_min")?.toInt() ?: 0).toString()) else stringResource(R.string.t_on_time_long),
                        style = textStyle(0.875f, weight = 600),
                    )
                    val between = live.strings("between")
                    val where = when {
                        between.size >= 2 -> stringResource(R.string.t_between, between[0], between[1])
                        live.s("passing") != null -> stringResource(R.string.t_passing, live.s("passing")!!)
                        else -> null
                    }
                    val reported = live.s("report_time")?.let { stringResource(R.string.t_reported, it) }
                    T(listOfNotNull(where, reported).joinToString(" · "), Modifier.graphicsLayer { alpha = 0.8f }, style = textStyle(0.75f), truncate = true)
                }
            } else T(stringResource(R.string.t_no_live), style = textStyle(0.75f))
        }
    }
}

/** The radio in a soft circle; tracking, a ring pings out from it. */
@Composable
private fun Pulse(color: Color, ping: Boolean) {
    val t by rememberInfiniteTransition(label = "ping").animateFloat(
        0f, 1f, infiniteRepeatable(tween(1800, easing = CubicBezierEasing(0f, 0f, 0.2f, 1f)), RepeatMode.Restart), label = "ping-t",
    )
    Box(Modifier.size(28.8.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.fillMaxSize().clip(CircleShape).background(color.fade(16f)))
        if (ping) {
            // scale 1 → 1.7 and fade out by 75% of the cycle.
            val k = (t / 0.75f).coerceAtMost(1f)
            Canvas(Modifier.fillMaxSize().graphicsLayer { scaleX = 1 + 0.7f * k; scaleY = scaleX; alpha = 1 - k }) {
                drawCircle(color, size.minDimension / 2 - 1.dp.toPx(), style = Stroke(2.dp.toPx()))
            }
        }
        Icon(Lucide.Radio, size = 14.dp, tint = color)
    }
}

/** A row of the stop list: the time, the rail with its dot, and the rest. */
@Composable
private fun RailRow(
    rank: Color,
    dashed: Boolean = false,
    dot: Boolean = true,
    first: Boolean = false,
    last: Boolean = false,
    filled: Boolean = false,
    end: Boolean = false,
    passed: Boolean = false,
    minHeight: androidx.compose.ui.unit.Dp = 33.6.dp,
    time: @Composable () -> Unit = {},
    rail: (@Composable () -> Unit)? = null,
    side: @Composable () -> Unit = {},
    content: @Composable () -> Unit,
) {
    val colors = AssistantTheme.colors
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = minHeight).padding(horizontal = 6.4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.8.dp),
    ) {
        Box(Modifier.width(52.8.dp), contentAlignment = Alignment.CenterEnd) { time() }
        Box(
            Modifier.width(20.dp).fillMaxHeight().drawBehind {
                val line = if (filled) rank else rank.mix(colors.border, 35f)
                val w = 3.dp.toPx()
                val top = if (first) size.height / 2 else 0f
                val bottom = if (last) size.height / 2 else size.height
                if (dashed) {
                    var y = top
                    while (y < bottom) {
                        drawRect(rank.mix(colors.border, 40f), Offset(size.width / 2 - w / 2, y), Size(w, minOf(3.dp.toPx(), bottom - y)))
                        y += 6.dp.toPx()
                    }
                } else drawRect(line, Offset(size.width / 2 - w / 2, top), Size(w, bottom - top))
            },
            contentAlignment = Alignment.Center,
        ) {
            if (rail != null) rail()
            else if (dot) {
                val d = if (end) 15.2.dp else 11.2.dp
                Box(
                    Modifier.size(d).clip(CircleShape).background(if (passed) rank else colors.surface)
                        .border(if (end) 3.dp else 2.5.dp, if (passed || end) rank else rank.mix(colors.fgSubtle, 60f), CircleShape),
                )
            }
        }
        Box(Modifier.weight(1f)) { content() }
        side()
    }
}

@Composable
private fun Stop(s: W, first: Boolean, last: Boolean, passed: Boolean, rank: Color) {
    val colors = AssistantTheme.colors
    val ends = first || last
    val arr = s.s("arr")
    val dep = s.s("dep")
    RailRow(
        rank,
        first = first,
        last = last,
        filled = passed,
        end = ends,
        passed = passed,
        time = {
            Column(horizontalAlignment = Alignment.End) {
                if (arr != null && dep != null && arr != dep) T(hm(arr), style = textStyle(0.64f, 1.1f).copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle)
                T(hm(dep ?: arr), style = textStyle(0.85f, 1.1f, weight = 650).copy(fontFeatureSettings = "tnum"), color = if (passed) colors.fgSubtle else colors.fg)
            }
        },
        side = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.4.dp)) {
                val style = textStyle(0.7f).copy(fontFeatureSettings = "tnum")
                s.n("delay_min")?.takeIf { it > 0 }?.let { T("+${it.toInt()}′", style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(700)), color = colors.warning) }
                s.s("platform")?.let {
                    T(stringResource(R.string.t_platform_n, it), Modifier.clip(RoundedCornerShape(4.8.dp)).background(colors.surface2).padding(horizontal = 5.6.dp, vertical = 0.8.dp), style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(600)), color = colors.fgMuted, maxLines = 1)
                }
                s.n("km")?.let { T("${it.toInt()} km", Modifier.width(48.dp), style = style.copy(textAlign = TextAlign.End), color = colors.fgSubtle, maxLines = 1) }
            }
        },
    ) {
        Column {
            T(s.s("station") ?: "", style = textStyle(0.86f, weight = if (ends) 700 else 500), color = if (passed) colors.fgSubtle else colors.fg, truncate = true)
            s.s("note")?.let { T(it, style = textStyle(0.68f), color = colors.fgSubtle) }
        }
    }
}

/** The train between two stops, bobbing on the rail. */
@Composable
private fun TrainHere(rank: Color) {
    val bob by rememberInfiniteTransition(label = "bob").animateFloat(
        0f, 0f,
        infiniteRepeatable(keyframes { durationMillis = 1600; 3f at 800 using CubicBezierEasing(0.42f, 0f, 0.58f, 1f) }, RepeatMode.Restart),
        label = "bob-y",
    )
    RailRow(
        rank,
        filled = true,
        minHeight = 30.4.dp,
        rail = {
            // box-shadow: 0 0 0 4px rank at 20%: a ring around the badge.
            Box(Modifier.offset { androidx.compose.ui.unit.IntOffset(0, bob.dp.roundToPx()) }, contentAlignment = Alignment.Center) {
                Box(Modifier.size(21.6.dp + 8.dp).clip(RoundedCornerShape(11.2.dp)).background(rank.fade(20f)))
                Box(Modifier.size(21.6.dp).clip(RoundedCornerShape(7.2.dp)).background(rank), contentAlignment = Alignment.Center) {
                    Icon(Lucide.TrainFront, size = 16.dp, tint = Color.White)
                }
            }
        },
    ) {
        T(stringResource(R.string.t_train_here), style = textStyle(0.75f, weight = 600), color = rank)
    }
}

/** A train folded: its route and status; wide, the stops along a line by distance, the train on it. */
@Composable
fun TimetableTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val rank = rankColor(data.s("rank"))
    val stops = data.objects("stops")
    val first = stops.firstOrNull()
    val last = stops.lastOrNull()
    val live = data.o("live")?.takeIf { it.b("tracking") == true }
    val late = (live?.n("delay_min") ?: 0.0) > 0
    val total = last?.n("km") ?: 0.0
    fun at(i: Int): Float = if (total > 0) ((stops[i].n("km") ?: 0.0) / total).toFloat() else i / maxOf(stops.size - 1, 1).toFloat()
    val between = live?.strings("between") ?: emptyList()
    val name = between.firstOrNull() ?: live?.s("passing")
    val index = if (name == null) -1 else stops.indexOfFirst { norm(it.s("station") ?: "") == norm(name) }
    val position = if (index < 0) null else if (between.isNotEmpty() && index < stops.size - 1) (at(index) + at(index + 1)) / 2 else at(index)

    WidgetTile(
        accent = rank,
        side = {
            TileCaption(stringResource(R.string.t_stops, stops.size.toString()) + if (total > 0) " · ${total.toInt()} km" else "")
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            BoxWithConstraints(Modifier.padding(horizontal = 5.6.dp).fillMaxWidth().height(24.dp)) {
                val w = maxWidth
                Box(Modifier.align(Alignment.CenterStart).fillMaxWidth().height(3.dp).clip(CircleShape).background(colors.fg.fade(12f)))
                if (position != null) Box(Modifier.align(Alignment.CenterStart).width(w * position).height(3.dp).clip(CircleShape).background(rank))
                stops.indices.forEach { i ->
                    val passed = position != null && at(i) <= position
                    Box(
                        Modifier.align(Alignment.CenterStart).offset(x = w * at(i) - 3.5.dp).size(7.dp).clip(CircleShape)
                            .background(if (passed) rank else colors.surface).border(1.5.dp, if (passed) rank else colors.fg.fade(30f), CircleShape),
                    )
                }
                if (position != null) {
                    Box(Modifier.align(Alignment.CenterStart).offset(x = w * position - 13.6.dp).size(27.2.dp).clip(CircleShape).background(rank.fade(25f)), contentAlignment = Alignment.Center) {
                        Box(Modifier.size(21.6.dp).clip(CircleShape).background(rank), contentAlignment = Alignment.Center) {
                            Icon(Lucide.TrainFront, size = 12.dp, tint = Color.White)
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                listOf(first to false, last to true).forEach { (stop, right) ->
                    Column(Modifier.weight(1f), horizontalAlignment = if (right) Alignment.End else Alignment.Start) {
                        T(hm(if (right) stop?.s("arr") else stop?.s("dep")), style = textStyle(0.8f, weight = 650).copy(fontFeatureSettings = "tnum"), color = colors.fg)
                        T(stop?.s("station") ?: "", style = textStyle(0.66f), color = colors.fgSubtle, truncate = true)
                    }
                }
            }
        },
    ) {
        Box(Modifier.padding(end = 20.dp)) { RankBadge(data.s("rank"), data.s("number") ?: "", small = true) }
        Column {
            val style = textStyle(0.8f, 1.3f, weight = 650)
            T(data.s("origin") ?: first?.s("station") ?: "", style = style, color = colors.fg, truncate = true)
            T("→ ${data.s("destination") ?: last?.s("station") ?: ""}", style = style, color = colors.fg, truncate = true)
        }
        if (live != null) {
            val state = if (late) colors.warning else colors.success
            val pulse by rememberInfiniteTransition(label = "status").animateFloat(3f, 5f, infiniteRepeatable(tween(800, easing = LinearEasing), RepeatMode.Reverse), label = "ring")
            Row(Modifier.padding(top = 2.4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.4.dp)) {
                Box(Modifier.size(8.dp + (pulse * 2).dp).clip(CircleShape).background(state.fade(if (pulse > 4) 8f else 22f)), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(state))
                }
                T(if (late) "+${live.n("delay_min")?.toInt()} min" else stringResource(R.string.t_on_time_long), style = textStyle(1.05f, weight = 700), color = state, maxLines = 1)
            }
        } else {
            Row(Modifier.padding(top = 2.4.dp), verticalAlignment = Alignment.Bottom) {
                T(hm(first?.s("dep")), style = textStyle(1.45f, 1f, weight = 650, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
                T(" → ${hm(last?.s("arr"))}", style = textStyle(0.8f, weight = 600).copy(fontFeatureSettings = "tnum"), color = colors.fgMuted, maxLines = 1)
            }
        }
        TileFoot {
            when {
                between.size >= 2 -> FootLine("${between[0]} – ${between[1]}")
                live?.s("passing") != null -> FootLine(stringResource(R.string.t_passing, live.s("passing")!!))
                else -> FootLine(fmtDate(data.s("date") ?: "", loc))
            }
        }
    }
}
