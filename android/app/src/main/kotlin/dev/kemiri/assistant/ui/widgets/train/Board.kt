package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.innerShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow as TextShadow
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.RiseEasing
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.cssLinearGradient
import dev.kemiri.assistant.ui.theme.cssRadialGradient
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.LocalTile
import dev.kemiri.assistant.ui.widgets.TileInk
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.b
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import kotlinx.coroutines.delay
import java.time.LocalTime

private val Amber = Color(0xFFFFB52E)
private val AmberDim = Color(0xFFD99A2B)
private val Ink = Color(0xFFE8EDF7)
private val Muted = Color(0xFF8A93A8)
private val Line = Color(0xFF1C2438)
private val Green = Color(0xFF4ADE80)
private val Orange = Color(0xFFFB923C)
private val Red = Color(0xFFF87171)

private fun glow(color: Color, radius: Float, alpha: Float) = TextShadow(color.copy(alpha = alpha), Offset.Zero, radius)

private fun led(rem: Float, weight: Int = 500, color: Color = Amber) =
    textStyle(rem, weight = weight, mono = true).copy(color = color, shadow = glow(Amber, 6f, 0.45f), fontFeatureSettings = "tnum")

private val BoardBackground = listOf(
    cssRadialGradient(1.2f, 0.6f, 0.5f, -0.1f, 0f to Amber.copy(alpha = 0.08f), 0.6f to Color.Transparent),
    cssLinearGradient(180f, 0f to Color(0xFF0D1322), 1f to Color(0xFF080C16)),
)

/** Faint scanlines over the board, like an LED matrix. */
fun Modifier.scanlines() = drawWithContent {
    drawContent()
    val step = 3 * density
    var y = 0f
    while (y < size.height) {
        drawRect(Color.Black.copy(alpha = 0.16f), Offset(0f, y), Size(size.width, density), blendMode = BlendMode.Multiply)
        y += step
    }
}

/** The clock ticks on today's board; its colon blinks each second. */
@Composable
private fun Clock() {
    var now by remember { mutableStateOf(LocalTime.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = LocalTime.now()
            delay(1000L - System.currentTimeMillis() % 1000)
        }
    }
    val colon by animateFloatAsState(if (now.second % 2 == 1) 0.2f else 1f, tween(200), label = "colon")
    val style = textStyle(1.6f, 1f, weight = 600, mono = true).copy(color = Amber, shadow = glow(Amber, 10f, 0.55f), fontFeatureSettings = "tnum")
    Row {
        T("%02d".format(now.hour), style = style)
        T(":", Modifier.graphicsLayer { alpha = colon }, style = style)
        T("%02d".format(now.minute), style = style)
    }
}

/** Grid columns: time, train, destination, platform, status (narrower under 480px). */
private class Columns(val time: Dp, val train: Dp, val platform: Dp, val status: Dp, val gap: Dp, val pad: Dp)

@Composable
private fun columns(): Columns = if (windowWidthDp() <= 480f) {
    Columns(46.4.dp, 80.dp, 27.2.dp, 49.6.dp, 5.6.dp, 12.dp)
} else Columns(49.6.dp, 105.6.dp, 41.6.dp, 62.4.dp, 8.dp, 17.6.dp)

@Composable
private fun GridRow(c: Columns, modifier: Modifier = Modifier, time: @Composable RowScope.() -> Unit, train: @Composable RowScope.() -> Unit, dest: @Composable RowScope.() -> Unit, platform: @Composable RowScope.() -> Unit, status: @Composable RowScope.() -> Unit) {
    Row(modifier.fillMaxWidth().padding(horizontal = c.pad), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(c.gap)) {
        Row(Modifier.width(c.time), content = time)
        Row(Modifier.width(c.train), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.6.dp), content = train)
        Row(Modifier.weight(1f), content = dest)
        Row(Modifier.width(c.platform), horizontalArrangement = Arrangement.End, content = platform)
        Row(Modifier.width(c.status), horizontalArrangement = Arrangement.End, content = status)
    }
}

/**
 * A station board (`TrainBoard.svelte`) in the style of the LED panels in
 * Romanian stations: amber glowing text, scanlines, a ticking clock, and
 * rows that flip into place.
 */
@Composable
fun TrainBoardCard(data: W) {
    val loc = locale()
    var tab by rememberSaveable { mutableStateOf("departures") }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val rows = data.objects(tab)
    val shown = if (expanded) rows else rows.take(10)
    val more = data.n(if (tab == "departures") "more_departures" else "more_arrivals")?.toInt() ?: 0
    val today = data.s("date") == todayIso()
    val c = columns()
    val shape = RoundedCornerShape(20.dp)

    Box(
        Modifier.fillMaxWidth()
            .dropShadow(shape, Shadow(radius = 40.dp, spread = (-20).dp, offset = DpOffset(0.dp, 18.dp), color = Color.Black.copy(alpha = 0.7f)))
            .clip(shape)
            .background(BoardBackground[1]).background(BoardBackground[0])
            .innerShadow(shape, Shadow(radius = 0.dp, offset = DpOffset(0.dp, 1.dp), color = Color.White.copy(alpha = 0.05f)))
            .border(1.dp, Line, shape)
            .scanlines(),
    ) {
        Column(Modifier.animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))) {
            Row(Modifier.fillMaxWidth().padding(start = 17.6.dp, end = 17.6.dp, top = 14.4.dp, bottom = 9.6.dp), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    T(data.s("station") ?: "", style = textStyle(1.1f, weight = 700, letterSpacing = 0.01f), color = Ink, truncate = true)
                    T(
                        if (today) stringResource(R.string.w_today) else fmtDate(data.s("date") ?: "", loc).replaceFirstChar { it.uppercase() },
                        style = textStyle(0.72f),
                        color = Muted,
                    )
                }
                if (today) Clock()
            }
            Tabs(data, tab) { tab = it; expanded = false }
            GridRow(
                c,
                Modifier.padding(top = 10.4.dp).drawWithContent { drawContent(); drawRect(Line, Offset(0f, size.height - density), Size(size.width, density)) }.padding(bottom = 5.6.dp),
                time = { Head(stringResource(R.string.t_time)) },
                train = { Head(stringResource(R.string.t_train)) },
                dest = { Head(stringResource(if (tab == "departures") R.string.t_to else R.string.t_from)) },
                platform = { Head(stringResource(R.string.t_platform), TextAlign.End) },
                status = { Head(stringResource(R.string.t_status), TextAlign.End) },
            )
            if (rows.isEmpty()) T(stringResource(R.string.t_board_empty), Modifier.padding(horizontal = 17.6.dp, vertical = 16.dp), style = textStyle(0.85f), color = Muted)
            shown.forEachIndexed { i, r ->
                androidx.compose.runtime.key(tab, i, r.s("train")) { BoardRow(r, i, c) }
            }
            if (rows.size > 10 || more > 0) {
                val turn by animateFloatAsState(if (expanded) 180f else 0f, spring(stiffness = 600f), label = "more")
                Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = rows.size > 10) { expanded = !expanded }.padding(9.6.dp),
                    horizontalArrangement = Arrangement.spacedBy(5.6.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (rows.size > 10) {
                        Icon(Lucide.ChevronDown, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = Muted)
                        T(if (expanded) stringResource(R.string.t_show_less) else stringResource(R.string.t_show_all, rows.size.toString()), style = textStyle(0.75f, weight = 600), color = Muted)
                    }
                    if (more > 0 && (expanded || rows.size <= 10)) {
                        T("· ${stringResource(R.string.t_more_later, more.toString())}", Modifier.graphicsLayer { alpha = 0.7f }, style = textStyle(0.75f, weight = 600), color = Muted)
                    }
                }
            }
        }
    }
}

@Composable
private fun Head(text: String, align: TextAlign = TextAlign.Start) {
    T(text.uppercase(locale()), Modifier.fillMaxWidth(), style = textStyle(0.6f, weight = 700, letterSpacing = 0.08f).copy(textAlign = align), color = Color(0xFF6B7489), truncate = true)
}

/** Departures and arrivals, the chosen one lit amber; the light slides between them. */
@Composable
private fun Tabs(data: W, tab: String, onTab: (String) -> Unit) {
    val keys = listOf("departures" to stringResource(R.string.t_departures), "arrivals" to stringResource(R.string.t_arrivals))
    val index = keys.indexOfFirst { it.first == tab }
    val position by animateFloatAsState(index.toFloat(), spring(dampingRatio = 0.8f, stiffness = 500f), label = "tab")
    BoxWithConstraints(
        Modifier.padding(horizontal = 14.4.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.05f)).padding(3.2.dp),
    ) {
        val w = (maxWidth - 4.dp) / 2
        Box(
            Modifier.offset { androidx.compose.ui.unit.IntOffset(((w + 4.dp) * position).roundToPx(), 0) }.width(w).height(28.dp)
                .dropShadow(RoundedCornerShape(8.8.dp), Shadow(radius = 14.dp, spread = (-2).dp, color = Amber.copy(alpha = 0.6f)))
                .clip(RoundedCornerShape(8.8.dp)).background(Amber),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            keys.forEach { (key, label) ->
                val active = key == tab
                val color by animateColorAsState(if (active) Color(0xFF0B0F1A) else Muted, label = "tab-ink")
                val moreKey = if (key == "departures") "more_departures" else "more_arrivals"
                Row(
                    Modifier.weight(1f).height(28.dp).clip(RoundedCornerShape(8.8.dp)).clickable { onTab(key) },
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    T(label, style = textStyle(0.78f, weight = 650), color = color, maxLines = 1)
                    T(
                        " ${data.objects(key).size}${if ((data.n(moreKey) ?: 0.0) > 0) "+" else ""}",
                        Modifier.graphicsLayer { alpha = 0.7f },
                        style = textStyle(0.78f * 0.833f, weight = 600),
                        color = color,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

/** A row flipping down into place from its top edge, staggered by 30 ms. */
@Composable
private fun BoardRow(r: W, i: Int, c: Columns) {
    val flip = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(minOf(i, 12) * 30L)
        flip.animateTo(1f, tween(350, easing = RiseEasing))
    }
    val delay = r.n("delay_min")?.toInt() ?: 0
    GridRow(
        c,
        Modifier.height(35.2.dp)
            .graphicsLayer {
                alpha = flip.value
                rotationX = -70f * (1 - flip.value)
                cameraDistance = 400 * density / 8
                transformOrigin = TransformOrigin(0.5f, 0f)
            }
            .background(if (i % 2 == 1) Color.White.copy(alpha = 0.025f) else Color.Transparent),
        time = { T(r.s("time") ?: "", style = led(if (windowWidthDp() <= 480f) 0.84f else 0.95f, 600), maxLines = 1) },
        train = {
            T(
                r.s("rank") ?: "",
                Modifier.clip(RoundedCornerShape(4.8.dp)).background(rankColor(r.s("rank"))).padding(horizontal = 4.5.dp, vertical = 1.3.dp),
                style = textStyle(0.6f, weight = 800, mono = true),
                color = Color.White,
                maxLines = 1,
            )
            T(r.s("train") ?: "", style = led(if (windowWidthDp() <= 480f) 0.72f else 0.8f, color = AmberDim), truncate = true)
        },
        dest = { T(r.s("station") ?: "", style = led(if (windowWidthDp() <= 480f) 0.78f else 0.86f), truncate = true) },
        platform = { T(r.s("platform") ?: "", style = led(0.86f), maxLines = 1) },
        status = {
            when {
                delay > 0 -> {
                    val very = delay >= 30
                    val blink = if (very) {
                        val a by rememberInfiniteTransition(label = "late").animateFloat(1f, 0.45f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "late-alpha")
                        a
                    } else 1f
                    val color = if (very) Red else Orange
                    T("+$delay′", Modifier.graphicsLayer { alpha = blink }, style = textStyle(0.85f, weight = 700, mono = true).copy(shadow = glow(color, 6f, 0.45f)), color = color, maxLines = 1)
                }
                r.b("on_time") == true ->
                    T(stringResource(R.string.t_on_time), style = textStyle(if (windowWidthDp() <= 480f) 0.66f else 0.72f, weight = 700).copy(shadow = glow(Green, 6f, 0.4f)), color = Green, maxLines = 1)
            }
        },
    )
}

private val BoardInk = TileInk(label = Ink, foot = Muted, caption = Muted, divider = Color.White.copy(alpha = 0.1f))

/** The board shrunk to its next few departures; wider, it grows the train, platform and "on time". */
@Composable
fun BoardTile(data: W) {
    val loc = locale()
    val width = LocalTile.current.width
    val rows = data.objects("departures").take(3)
    WidgetTile(
        accent = Amber,
        background = Brush.verticalGradient(listOf(Color(0xFF0D1322), Color(0xFF080C16))),
        border = Line,
        shadow = Color.Black.copy(alpha = 0.7f),
        ink = BoardInk,
        overlay = Modifier.scanlines(),
    ) {
        T(data.s("station") ?: "", Modifier.padding(end = 20.dp), style = textStyle(0.85f, weight = 700), color = Ink, truncate = true)
        T(
            "${stringResource(R.string.t_departures)} · ${if (data.s("date") == todayIso()) stringResource(R.string.w_today) else fmtDate(data.s("date") ?: "", loc, withWeekday = false)}".uppercase(loc),
            Modifier.offset(y = (-3.2).dp),
            style = textStyle(0.62f, weight = 600, letterSpacing = 0.05f),
            color = Muted,
            maxLines = 1,
        )
        androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
        Column(verticalArrangement = Arrangement.spacedBy(3.2.dp)) {
            val wide = width >= 288.dp
            if (rows.isEmpty()) T(stringResource(R.string.t_board_empty), style = textStyle(0.7f), color = Color(0xFFC9D1E2))
            rows.forEach { r ->
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(if (wide) 9.6.dp else 6.4.dp)) {
                    val size = if (wide) 0.76f else 0.7f
                    T(r.s("time") ?: "", style = textStyle(size, weight = 600, mono = true).copy(shadow = glow(Amber, 8f, 0.45f)), color = Amber, maxLines = 1)
                    if (wide) {
                        Row(Modifier.width(67.2.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            T(r.s("rank") ?: "", Modifier.clip(RoundedCornerShape(3.2.dp)).background(rankColor(r.s("rank"))).padding(horizontal = 3.2.dp), style = textStyle(0.64f, weight = 750, mono = true), color = Color.White, maxLines = 1)
                            T(r.s("train") ?: "", style = textStyle(0.64f, mono = true), color = Color(0xFFAAB3C5), maxLines = 1)
                        }
                    }
                    T(r.s("station") ?: "", Modifier.weight(1f), style = textStyle(size), color = Color(0xFFC9D1E2), truncate = true)
                    if (width >= 416.dp) r.s("platform")?.let { T(it, style = textStyle(0.64f, mono = true), color = Color(0xFFAAB3C5), maxLines = 1) }
                    val delay = r.n("delay_min")?.toInt() ?: 0
                    if (delay > 0) T("+$delay′", style = textStyle(0.64f, weight = 700, mono = true), color = Color(0xFFFF6B6B), maxLines = 1)
                    else if (wide) T(stringResource(R.string.t_on_time), style = textStyle(0.64f, weight = 600), color = Green, maxLines = 1)
                }
            }
        }
    }
}
