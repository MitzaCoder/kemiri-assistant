package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.AssistantColors
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.Badge
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.a
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.strings
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

private const val FREE = 1
private const val TABLE = 4
private const val FACES_FRONT = 8
private const val FIRST_CLASS = 16

// Geometry: rows run left (the car's front) to right; columns 1–2 above the aisle, 3–4 below.
private const val SW = 24f
private const val SH = 21f
private const val STEP = 30f
private const val CABIN_GAP = 10f
private const val PAD_X = 34f
private const val TOP = 16f
private val LANE_Y = mapOf(1 to 0f, 2 to 24f, 3 to 62f, 4 to 86f)
private const val HEIGHT = TOP * 2 + 86f + SH
private val TABLE_BROWN = Color(0xFFB45309)

/** One seat of a car: [number, row, col, flags, cabin]. */
private data class Seat(val num: String, val row: Int, val col: Int, val flags: Int, val cabin: String)

private fun seats(car: W): List<Seat> = car.a("seats").mapNotNull { e ->
    val t = e as? JsonArray ?: return@mapNotNull null
    fun str(i: Int) = (t.getOrNull(i) as? JsonPrimitive)?.contentOrNull ?: ""
    fun num(i: Int) = (t.getOrNull(i) as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0
    Seat(str(0), num(1), num(2), num(3), str(4))
}

private class Placed(val seat: Seat, val x: Float, val y: Float)

private class CarLayout(val seats: List<Placed>, val width: Float, val dividers: List<Float>, val tables: List<Offset>)

private fun layout(car: W): CarLayout {
    val list = seats(car)
    val rows = list.map { it.row }.distinct().sorted()
    val x = HashMap<Int, Float>()
    val dividers = mutableListOf<Float>()
    var cursor = PAD_X
    var lastCabin: String? = null
    for (r in rows) {
        val cabin = list.firstOrNull { it.row == r }?.cabin
        if (lastCabin != null && cabin != lastCabin) {
            dividers.add(cursor - (STEP - SW) / 2 + CABIN_GAP / 2)
            cursor += CABIN_GAP
        }
        lastCabin = cabin
        x[r] = cursor
        cursor += STEP
    }
    val placed = list.map { Placed(it, x[it.row] ?: 0f, TOP + (LANE_Y[it.col] ?: 0f)) }
    // A table sits in front of a table seat: toward the car front (left) if it faces front.
    val tables = placed.filter { it.seat.flags and TABLE != 0 }.map {
        Offset(if (it.seat.flags and FACES_FRONT != 0) it.x - (STEP - SW) / 2 - 2 else it.x + SW + (STEP - SW) / 2 - 2, it.y)
    }
    return CarLayout(placed, cursor + PAD_X / 2, dividers, tables)
}

/**
 * The free seats of a train (`TrainSeats.svelte`): tabs for its cars, a
 * map of the chosen car from above, and the suggested seats, each of
 * which shows where it is when picked.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TrainSeatsCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val cars = data.objects("cars")
    val candidates = data.objects("candidates")
    var picked by rememberSaveable { mutableIntStateOf(0) }
    var carOverride by rememberSaveable { mutableStateOf<String?>(null) }
    val candidate = candidates.getOrNull(picked)
    val bestCar = cars.maxByOrNull { it.n("free") ?: 0.0 }?.s("car") ?: cars.firstOrNull()?.s("car")
    val carNo = carOverride ?: candidate?.s("car") ?: bestCar
    val car = cars.firstOrNull { it.s("car") == carNo } ?: cars.firstOrNull()
    val chosen = candidate?.strings("seats")?.toSet() ?: emptySet()
    val klass = data.n("class")?.toInt()

    Column(Modifier.fillMaxWidth().widgetCard()) {
        CardHeader(
            icon = { RankBadge(data.s("rank"), data.s("train") ?: "") },
            title = { Route(data.s("from") ?: "", data.s("to") ?: "") },
            subtitle = "${fmtDate(data.s("departs") ?: "", loc)} · ${hm(data.s("departs"))}" + (klass?.let { " · ${stringResource(R.string.t_class_n, it.toString())}" } ?: ""),
        ) { Badge(stringResource(R.string.t_seat_map), Lucide.Armchair) }

        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 3.2.dp, bottom = 9.6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.4.dp),
        ) {
            for (c in cars) CarTab(c, active = c.s("car") == car?.s("car"), hasPick = candidate?.s("car") == c.s("car")) { carOverride = c.s("car") }
        }

        if (car != null) {
            val plan = remember(car) { layout(car) }
            val measurer = rememberTextMeasurer()
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val inner = maxWidth - 24.dp
                Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
                    // Centered when narrower than the card, as `margin: 0 auto`.
                    Box(Modifier.widthIn(min = inner), contentAlignment = Alignment.Center) {
                        Canvas(Modifier.size(plan.width.dp, HEIGHT.dp)) {
                            drawCar(plan, chosen, car.s("car") ?: "", klass, colors, measurer)
                        }
                    }
                }
            }
        }

        FlowRow(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 9.6.dp, bottom = 3.2.dp),
            horizontalArrangement = Arrangement.spacedBy(14.4.dp),
            verticalArrangement = Arrangement.spacedBy(6.4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            Legend(stringResource(R.string.t_free)) { Box(Modifier.size(12.8.dp, 12.dp).clip(RoundedCornerShape(3.2.dp)).background(colors.surface).border(1.2.dp, colors.success.mix(colors.borderStrong, 55f), RoundedCornerShape(3.2.dp))) }
            Legend(stringResource(R.string.t_taken)) { Box(Modifier.size(12.8.dp, 12.dp).clip(RoundedCornerShape(3.2.dp)).background(colors.fg.fade(14f))) }
            if (candidates.isNotEmpty()) Legend(stringResource(R.string.t_suggested)) { Box(Modifier.size(12.8.dp, 12.dp).clip(RoundedCornerShape(3.2.dp)).background(colors.accent2)) }
            Legend(stringResource(R.string.t_table)) { Box(Modifier.size(4.8.dp, 12.dp).clip(RoundedCornerShape(3.2.dp)).background(TABLE_BROWN.mix(colors.fgSubtle, 55f))) }
            // margin-left: auto: pushed to the end of whichever line it lands on.
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
                T("◀ ${stringResource(R.string.t_car_front)}", style = textStyle(0.7f), color = colors.fgSubtle, maxLines = 1)
                Icon(Lucide.Info, size = 12.dp, tint = colors.fgSubtle)
            }
        }

        if (candidates.isNotEmpty()) {
            Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 12.8.dp), verticalArrangement = Arrangement.spacedBy(4.8.dp)) {
                candidates.forEachIndexed { i, c ->
                    Candidate(c, active = i == picked) {
                        picked = i
                        carOverride = null
                    }
                }
            }
        }
    }
}

@Composable
private fun Legend(label: String, swatch: @Composable () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.6.dp)) {
        swatch()
        T(label, style = textStyle(0.7f), color = AssistantTheme.colors.fgSubtle, maxLines = 1)
    }
}

@Composable
private fun CarTab(c: W, active: Boolean, hasPick: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(topStart = 11.2.dp, topEnd = 11.2.dp, bottomStart = 7.2.dp, bottomEnd = 7.2.dp)
    val border by animateColorAsState(
        when {
            active -> colors.accent2
            hasPick -> colors.accent2.mix(colors.border, 45f)
            else -> colors.border
        },
        label = "car-border",
    )
    val bg by animateColorAsState(if (active) colors.accent2.mix(colors.surface, 10f) else colors.surface2, label = "car-bg")
    val free = c.n("free") ?: 0.0
    val total = maxOf(c.n("total") ?: 1.0, 1.0)
    Column(
        Modifier.widthIn(min = 62.4.dp).clip(shape).background(bg).border(1.dp, border, shape).clickable(onClick = onClick).padding(horizontal = 8.8.dp, vertical = 6.4.dp),
        verticalArrangement = Arrangement.spacedBy(3.2.dp),
    ) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            T(c.s("car") ?: "", style = textStyle(0.8f, weight = 700), color = colors.fg)
            if (c.a("classes").any { (it as? JsonPrimitive)?.doubleOrNull == 1.0 }) {
                T("1", Modifier.clip(RoundedCornerShape(4.dp)).background(Color(0xFFF59E0B).fade(20f)).padding(horizontal = 4.dp), style = textStyle(0.64f, weight = 700), color = TABLE_BROWN)
            }
        }
        Box(Modifier.width(44.dp).height(3.dp).clip(CircleShape).background(colors.fg.fade(12f))) {
            Box(Modifier.fillMaxWidth((free / total).toFloat()).fillMaxHeight().background(colors.success))
        }
        T("${free.toInt()}/${total.toInt()}", style = textStyle(0.64f).copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle)
    }
}

@Composable
private fun Candidate(c: W, active: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.8.dp)
    val border by animateColorAsState(if (active) colors.accent2.fade(45f) else Color.Transparent, label = "cand-border")
    val bg by animateColorAsState(if (active) colors.accent2.mix(colors.surface, 8f) else Color.Transparent, label = "cand-bg")
    Row(
        Modifier.fillMaxWidth().clip(shape).background(bg).border(1.dp, border, shape).clickable(onClick = onClick).padding(horizontal = 9.6.dp, vertical = 7.2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.6.dp),
    ) {
        Box(Modifier.size(22.4.dp).clip(CircleShape).background(if (active) colors.accent2 else colors.surface2), contentAlignment = Alignment.Center) {
            T((c.n("rank")?.toInt() ?: 0).toString(), style = textStyle(0.7f, weight = 700), color = if (active) Color.White else colors.fg)
        }
        Column(Modifier.weight(1f)) {
            T(c.strings("seats").joinToString(" · "), style = textStyle(0.8f, weight = 650, mono = true), color = colors.fg, truncate = true)
            val unmet = c.strings("unmet")
            T(
                (c.s("arrangement") ?: "").replace("-", " ") + if (unmet.isNotEmpty()) " · ${stringResource(R.string.t_gave_up, unmet.joinToString(", "))}" else "",
                style = textStyle(0.68f),
                color = colors.fgSubtle,
                truncate = true,
            )
        }
        val score = (c.n("score") ?: 0.0).toFloat()
        Box(Modifier.width(56.dp).height(4.dp).clip(CircleShape).background(colors.fg.fade(10f))) {
            Box(Modifier.fillMaxWidth((score / 100f).coerceIn(0f, 1f)).fillMaxHeight().background(Brush.horizontalGradient(listOf(colors.accent1, colors.accent2))))
        }
        T(score.toInt().toString(), style = textStyle(0.75f, weight = 700).copy(fontFeatureSettings = "tnum"), color = colors.fg)
    }
}

private fun DrawScope.drawCar(plan: CarLayout, chosen: Set<String>, car: String, klass: Int?, colors: AssistantColors, measurer: TextMeasurer) {
    val u = density
    fun r(x: Float, y: Float, w: Float, h: Float) = Offset(x * u, y * u) to Size(w * u, h * u)
    // The car body, with windows along both sides.
    val (bo, bs) = r(6f, 3f, plan.width - 10, HEIGHT - 6)
    drawRoundRect(colors.surface2.mix(colors.bg, 70f), bo, bs, CornerRadius(18 * u))
    drawRoundRect(colors.borderStrong, bo, bs, CornerRadius(18 * u), style = Stroke(1.5f * u))
    val window = Color(0xFF38BDF8).fade(45f)
    for (p in plan.seats) {
        if (p.y == TOP) r(p.x + 3, 4.5f, SW - 6, 3f).let { (o, s) -> drawRoundRect(window, o, s, CornerRadius(1.5f * u)) }
        if (p.y == TOP + 86f) r(p.x + 3, HEIGHT - 7.5f, SW - 6, 3f).let { (o, s) -> drawRoundRect(window, o, s, CornerRadius(1.5f * u)) }
    }
    val front = measurer.measure("◀", textStyle(0.625f).copy(fontSize = 10.sp, color = colors.fgSubtle))
    drawText(front, topLeft = Offset(14 * u, (HEIGHT / 2 + 3) * u - front.firstBaseline))
    for (x in plan.dividers) {
        drawLine(colors.borderStrong, Offset(x * u, 10 * u), Offset(x * u, (HEIGHT - 10) * u), 1.5f * u, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3 * u, 3 * u)))
    }
    for (t in plan.tables) r(t.x, t.y + 3, 4f, SH - 6).let { (o, s) -> drawRoundRect(TABLE_BROWN.mix(colors.fgSubtle, 55f), o, s, CornerRadius(1.5f * u)) }
    for (p in plan.seats) {
        val s = p.seat
        val free = s.flags and FREE != 0
        val faces = s.flags and FACES_FRONT != 0
        val first = s.flags and FIRST_CLASS != 0
        val pick = "$car/${s.num}" in chosen
        val dim = klass != null && (klass == 1) != first
        val alpha = if (dim) 0.35f else 1f
        val (o, size) = r(p.x, p.y, SW, SH)
        val cushion = CornerRadius(5 * u)
        when {
            pick -> {
                drawRoundRect(Brush.radialGradient(listOf(colors.accent2.fade(80f), Color.Transparent), o + Offset(size.width / 2, size.height / 2), size.width), o - Offset(5 * u, 5 * u), Size(size.width + 10 * u, size.height + 10 * u), CornerRadius(10 * u), alpha = alpha * 0.6f)
                drawRoundRect(colors.accent2, o, size, cushion, alpha = alpha)
                drawRoundRect(Color.White, o, size, cushion, style = Stroke(1.5f * u), alpha = alpha)
            }
            free -> {
                drawRoundRect(colors.surface, o, size, cushion, alpha = alpha)
                drawRoundRect(colors.success.mix(colors.borderStrong, 55f), o, size, cushion, style = Stroke(1.2f * u), alpha = alpha)
            }
            else -> drawRoundRect(colors.fg.fade(14f), o, size, cushion, alpha = alpha)
        }
        // The backrest is behind the passenger: right if they face the car front.
        val back = when {
            pick -> colors.accent2.mix(Color.Black, 60f)
            free -> colors.success.mix(colors.borderStrong, 45f)
            else -> colors.fg.fade(22f)
        }
        r(if (faces) p.x + SW - 5 else p.x, p.y, 5f, SH).let { (bo2, bs2) -> drawRoundRect(back, bo2, bs2, CornerRadius(2.5f * u), alpha = alpha) }
        val ink = when {
            pick -> Color.White
            free -> colors.fg
            else -> colors.fgSubtle
        }
        val label = measurer.measure(s.num, textStyle(0.53f, weight = 650).copy(fontSize = 8.5.sp, color = ink.copy(alpha = ink.alpha * alpha), fontFeatureSettings = "tnum"))
        val cx = p.x + if (faces) (SW - 5) / 2 else 5 + (SW - 5) / 2
        drawText(label, topLeft = Offset(cx * u - label.size.width / 2f, (p.y + SH / 2 + 3.2f) * u - label.firstBaseline))
    }
}

/** Seats folded: free seats and the best suggestion; the cars as bars of free seats. */
@Composable
fun SeatsTile(data: W) {
    val colors = AssistantTheme.colors
    val cars = data.objects("cars")
    val free = cars.sumOf { it.n("free") ?: 0.0 }.toInt()
    val best = data.objects("candidates").firstOrNull()
    fun share(c: W) = ((c.n("free") ?: 0.0) / maxOf(c.n("total") ?: 1.0, 1.0)).toFloat()
    WidgetTile(
        side = {
            TileCaption(stringResource(R.string.t_cars))
            Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.4.dp)) {
                for (c in cars) {
                    val pick = best?.s("car") == c.s("car")
                    Column(Modifier.weight(1f).widthIn(max = 56.dp).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.2.dp)) {
                        val style = textStyle(0.64f).copy(fontFeatureSettings = "tnum")
                        T((c.n("free")?.toInt() ?: 0).toString(), style = style, color = if (pick) colors.success else colors.fgSubtle)
                        Box(Modifier.weight(1f).heightIn(min = 24.dp).fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(colors.fg.fade(8f)), contentAlignment = Alignment.BottomCenter) {
                            Box(Modifier.fillMaxWidth().fillMaxHeight(share(c)).background(if (pick) colors.success else colors.accent2.fade(55f)))
                        }
                        val first = c.a("classes").any { (it as? JsonPrimitive)?.doubleOrNull == 1.0 }
                        T((c.s("car") ?: "") + if (first) "¹" else "", style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(700)), color = if (pick) colors.success else colors.fgMuted)
                    }
                }
            }
        },
    ) {
        Row(Modifier.padding(end = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.6.dp)) {
            RankBadge(data.s("rank"), data.s("train") ?: "", small = true)
            T(hm(data.s("departs")), style = textStyle(0.72f, weight = 600), color = colors.fgMuted, maxLines = 1)
        }
        // The origin gives way first: the destination says more.
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            val style = textStyle(0.78f, weight = 650)
            T(data.s("from") ?: "", Modifier.weight(1f, fill = false), style = style, color = colors.fg, truncate = true)
            T("→ ${data.s("to") ?: ""}", Modifier.widthIn(max = 200.dp), style = style, color = colors.fg, truncate = true)
        }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            T(free.toString(), style = tileHero(500), color = colors.fg)
            T(stringResource(R.string.t_free_seats), Modifier.padding(bottom = 2.dp), style = textStyle(0.75f, weight = 600), color = colors.fgMuted, maxLines = 1)
        }
        if (!dev.kemiri.assistant.ui.widgets.LocalTile.current.wide) {
            Row(Modifier.padding(top = 2.4.dp).height(14.4.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                for (c in cars) {
                    Box(Modifier.weight(1f).widthIn(max = 22.4.dp).fillMaxHeight().clip(RoundedCornerShape(3.dp)).background(colors.fg.fade(8f)), contentAlignment = Alignment.BottomCenter) {
                        Box(Modifier.fillMaxWidth().fillMaxHeight(share(c)).background(if (best?.s("car") == c.s("car")) colors.success else colors.accent2.fade(55f)))
                    }
                }
            }
        }
        TileFoot {
            best?.let {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Lucide.Armchair, size = 12.dp, tint = colors.success)
                    T(it.strings("seats").joinToString(" · "), style = textStyle(0.7f, weight = 600), color = colors.success, truncate = true)
                }
            }
        }
    }
}
