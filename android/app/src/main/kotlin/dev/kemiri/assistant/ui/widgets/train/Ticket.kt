package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.ticketCodes
import dev.kemiri.assistant.tickets.TicketKeeper
import kotlinx.coroutines.launch
import dev.kemiri.assistant.ui.components.PdfViewer
import dev.kemiri.assistant.ui.components.QrCode
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.AssistantColors
import dev.kemiri.assistant.ui.theme.cssLinearGradient
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.AutoGrid
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileCaption
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.o
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.strings
import kotlinx.coroutines.delay

private fun stageColor(stage: String?, colors: AssistantColors) = when (stage) {
    "held", "paying" -> colors.warning
    "paid" -> colors.success
    "released", "canceled" -> colors.fgSubtle
    else -> colors.accent2
}

@Composable
private fun stamp(stage: String?) = stringResource(
    when (stage) {
        "held" -> R.string.t_stage_held
        "released" -> R.string.t_stage_released
        "paying" -> R.string.t_stage_paying
        "paid" -> R.string.t_stage_paid
        "canceled" -> R.string.t_stage_canceled
        else -> R.string.t_stage_draft
    },
)

/** "Hold: 4:59 left", ticking while seats are held. */
@Composable
private fun holdText(data: W): Pair<String, Boolean>? {
    val until = data.s("hold_until") ?: return null
    if (data.s("stage") != "held") return null
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(until) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1000)
        }
    }
    val left = localMillis(until) - now
    if (left <= 0) return stringResource(R.string.t_hold_expired) to true
    val s = left / 1000
    return stringResource(R.string.t_hold_left, "${s / 60}:${(s % 60).toString().padStart(2, '0')}") to false
}

private const val STUB = 136f

/** A rounded ticket with semicircular notches where the stub tears off. */
private fun ticketShape(stubFromRight: Float, notch: Float, radius: Float) = GenericShape { size, _ ->
    val body = Path().apply { addRoundRect(RoundRect(Rect(Offset.Zero, size), CornerRadius(radius))) }
    val x = size.width - stubFromRight
    val holes = Path().apply {
        addOval(Rect(Offset(x, 0f), notch))
        addOval(Rect(Offset(x, size.height), notch))
    }
    addPath(Path.combine(PathOperation.Difference, body, holes))
}

/** A small link on the stub: "Show to the conductor", "PDF". */
@Composable
private fun StubLink(icon: dev.kemiri.assistant.ui.icons.LucideIcon, text: String, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    Row(
        Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = onClick).padding(horizontal = 4.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(icon, size = 12.dp, tint = colors.accent2)
        T(text, style = textStyle(0.66f, weight = 650), color = colors.accent2, maxLines = 1)
    }
}

/**
 * An order as a boarding pass (`TrainTicket.svelte`): route and times,
 * the facts, the passengers, the steps to a paid ticket, and a stub with
 * the stage stamped on it. Nothing here orders or pays; a paid one shows
 * the codes the conductor scans, full screen, and its PDF.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TrainTicketCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val context = LocalContext.current
    val extra = stringResource(R.string.t_code_extra)
    val reservation = stringResource(R.string.t_code_reservation)
    val codes = remember(data, extra, reservation) { ticketCodes(data, extra, reservation) }
    var showing by remember { mutableStateOf<Int?>(null) }
    // The PDF, from the phone's copy (fetched first when it has none), shown in the app.
    var pdfShown by remember { mutableStateOf<java.io.File?>(null) }
    var pdfError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val orderId = data.n("order_id")?.toLong()
    // A paid ticket the phone does not have yet: keep it, for offline and the reminder.
    LaunchedEffect(orderId, codes.isNotEmpty()) {
        val keeper = context.app.tickets
        if (orderId != null && codes.isNotEmpty() && keeper.find(orderId)?.let { TicketKeeper.hasCodes(it.card) } != true) keeper.refresh()
    }
    val stage = data.s("stage")
    val tint = stageColor(stage, colors)
    val legs = data.objects("legs")
    val first = legs.firstOrNull()
    val last = legs.lastOrNull()
    val narrow = windowWidthDp() <= 460f
    val shape = if (narrow) RoundedCornerShape(20.dp) else {
        val d = androidx.compose.ui.platform.LocalDensity.current
        with(d) { ticketShape(STUB.dp.toPx(), 9.dp.toPx(), 20.dp.toPx()) }
    }
    val amount = data.n("amount_lei") ?: data.n("fare_total_lei")
    val hold = holdText(data)

    val main: @Composable (Modifier) -> Unit = { modifier ->
        Column(
            modifier.background(cssLinearGradient(120f, 0f to tint.fade(7f), 0.55f to Color.Transparent))
                .padding(start = 17.6.dp, end = 16.dp, top = 14.4.dp, bottom = 14.4.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Lucide.TrainFront, size = 14.dp, tint = colors.fgSubtle)
                    T("Interregional Călători", style = textStyle(0.75f, weight = 600), color = colors.fgSubtle, truncate = true)
                }
                data.n("order_id")?.let { T("#${it.toLong()}", style = textStyle(0.68f, mono = true), color = colors.fgSubtle) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.6.dp)) {
                val big = textStyle(1.6f, 1f, weight = 700, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum")
                Column(Modifier.weight(1f)) {
                    T(hm(first?.s("dep")), style = big, color = colors.fg)
                    T(data.s("from") ?: "", Modifier.padding(top = 3.2.dp), style = textStyle(0.78f), color = colors.fgMuted, truncate = true)
                }
                // The route line: dashes either side of a train, in the stage's color.
                // minmax(3rem, 6rem): the line takes its 6rem, the names what is left.
                Row(Modifier.width(96.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
                    repeat(2) { i ->
                        Box(
                            Modifier.weight(1f).height(2.dp).drawBehind {
                                drawLine(tint.copy(alpha = 0.6f), Offset(0f, size.height / 2), Offset(size.width, size.height / 2), size.height, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4 * density, 3 * density)))
                            },
                        )
                        if (i == 0) Icon(Lucide.TrainFront, size = 16.dp, tint = tint)
                    }
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                    T(hm(last?.s("arr")).ifEmpty { "—" }, style = big, color = colors.fg)
                    T(data.s("to") ?: "", Modifier.padding(top = 3.2.dp), style = textStyle(0.78f), color = colors.fgMuted, truncate = true)
                }
            }
            val facts = buildList<Pair<String, @Composable () -> Unit>> {
                add(stringResource(R.string.t_date) to { T(fmtDate(data.s("date")?.ifEmpty { null } ?: first?.s("dep") ?: "", loc), style = textStyle(0.82f, weight = 650), color = colors.fg) })
                add(stringResource(R.string.t_train) to {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        legs.forEach { RankBadge(it.s("rank"), it.s("train") ?: "", small = true) }
                    }
                })
                first?.s("class")?.let { klass -> add(stringResource(R.string.t_class) to { T(klass, style = textStyle(0.82f, weight = 650), color = colors.fg) }) }
                add(stringResource(R.string.t_seats) to {
                    T(legs.flatMap { it.strings("seats") }.joinToString(" · ").ifEmpty { "—" }, style = textStyle(0.82f, weight = 650, mono = true), color = colors.fg)
                })
            }
            BoxWithConstraints {
                AutoGrid(maxWidth, 88.dp, 12.dp, facts.size) { i, modifier ->
                    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.4.dp)) {
                        T(facts[i].first.uppercase(loc), style = textStyle(0.6f, weight = 700, letterSpacing = 0.07f), color = colors.fgSubtle, maxLines = 1)
                        facts[i].second()
                    }
                }
            }
            val people = data.objects("passengers")
            if (people.isNotEmpty()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(5.6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Icon(Lucide.Users, size = 14.dp, tint = colors.fgSubtle)
                    people.forEach { p ->
                        androidx.compose.material3.Text(
                            buildAnnotatedString {
                                append(p.s("name") ?: "")
                                withStyle(SpanStyle(color = colors.fgSubtle)) {
                                    p.s("discount")?.takeIf { it != "intreg" }?.let { append("  · $it") }
                                    p.s("serial")?.let { append("  · $it") }
                                }
                            },
                            style = textStyle(0.8f),
                            color = colors.fg,
                        )
                    }
                }
            }
            Steps(stage, tint)
        }
    }

    val stub: @Composable (Modifier) -> Unit = { modifier ->
        val content: @Composable () -> Unit = {
            T(
                stamp(stage).uppercase(loc),
                Modifier.rotate(-6f).border(2.dp, tint, RoundedCornerShape(6.4.dp)).padding(horizontal = 8.8.dp, vertical = 3.2.dp),
                style = textStyle(0.64f, weight = 800, letterSpacing = 0.09f),
                color = tint,
                maxLines = 1,
            )
            if (amount != null) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    androidx.compose.material3.Text(
                        buildAnnotatedString {
                            append(fmtLei(amount, loc))
                            withStyle(SpanStyle(fontSize = (0.7f / 1.35f).em, fontWeight = androidx.compose.ui.text.font.FontWeight(600), color = colors.fgSubtle)) { append(" lei") }
                        },
                        Modifier.padding(top = if (narrow) 0.dp else 5.6.dp),
                        style = textStyle(1.35f, 1f, weight = 750).copy(fontFeatureSettings = "tnum"),
                        color = colors.fg,
                    )
                    T(stringResource(if (data.n("amount_lei") != null) R.string.t_total else R.string.t_fares_only), style = textStyle(0.62f), color = colors.fgSubtle)
                }
            }
            if (hold != null) T(hold.first, Modifier.padding(top = 3.2.dp), style = textStyle(0.7f, weight = 700).copy(fontFeatureSettings = "tnum"), color = if (hold.second) colors.fgSubtle else colors.warning)
            if (codes.isNotEmpty()) {
                val shape = RoundedCornerShape(8.dp)
                Box(Modifier.padding(top = 6.dp).size(88.dp).clip(shape).background(Color.White).border(1.dp, colors.border, shape).clickable { showing = 0 }.padding(2.dp)) {
                    QrCode(codes[0].qr, Modifier.fillMaxSize(), label = codes[0].title)
                }
                StubLink(Lucide.Maximize2, stringResource(R.string.t_codes_show)) { showing = 0 }
            }
            val pdf = data.o("pdf")
            val pdfId = pdf?.s("media")
            if (pdfId != null) StubLink(Lucide.FileDown, stringResource(R.string.t_pdf)) {
                pdfError = null
                scope.launch {
                    val offline = context.app.offline
                    runCatching { offline.mediaFile(pdfId) ?: offline.mediaBytes(pdfId).let { offline.mediaFile(pdfId) } }
                        .onSuccess { pdfShown = it }
                        .onFailure { pdfError = it.message ?: it.javaClass.simpleName }
                }
            }
            pdfError?.let { T(it, style = textStyle(0.62f), color = colors.danger, maxLines = 2) }
        }
        val bg = tint.mix(colors.surface2, 6f)
        if (narrow) {
            FlowRow(
                modifier.background(bg).drawBehind { dashedEdge(colors, horizontal = true) }.padding(horizontal = 9.6.dp, vertical = 14.4.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(4.8.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) { content() }
        } else {
            Column(
                modifier.background(bg).drawBehind { dashedEdge(colors, horizontal = false) }.padding(horizontal = 9.6.dp, vertical = 14.4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.8.dp, Alignment.CenterVertically),
            ) { content() }
        }
    }

    Box(
        Modifier.fillMaxWidth()
            .dropShadow(shape, Shadow(radius = 32.dp, spread = (-20).dp, offset = DpOffset(0.dp, 14.dp), color = Color(76, 29, 149).copy(alpha = 0.4f)))
            .clip(shape).background(colors.surface).border(1.dp, colors.border, shape),
    ) {
        if (narrow) Column { main(Modifier.fillMaxWidth()); stub(Modifier.fillMaxWidth()) }
        else Row(Modifier.height(IntrinsicSize.Min)) {
            main(Modifier.weight(1f))
            stub(Modifier.width(STUB.dp).fillMaxHeight())
        }
    }
    showing?.let { start -> TicketCodesDialog(codes, "${data.s("from") ?: ""} → ${data.s("to") ?: ""}", start) { showing = null } }
    pdfShown?.let { file -> PdfViewer(file, data.o("pdf")?.s("name") ?: "bilet.pdf") { pdfShown = null } }
}

/** The stub's torn edge: a 2 px dashed line. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.dashedEdge(colors: AssistantColors, horizontal: Boolean) {
    val w = 2 * density
    val dash = PathEffect.dashPathEffect(floatArrayOf(6 * density, 4 * density))
    if (horizontal) drawLine(colors.borderStrong, Offset(0f, w / 2), Offset(size.width, w / 2), w, pathEffect = dash)
    else drawLine(colors.borderStrong, Offset(w / 2, 0f), Offset(w / 2, size.height), w, pathEffect = dash)
}

@Composable
private fun Steps(stage: String?, tint: Color) {
    val colors = AssistantTheme.colors
    val labels = listOf(stringResource(R.string.t_step_cart), stringResource(R.string.t_step_reserved), stringResource(R.string.t_step_paid))
    val step = when (stage) {
        "draft" -> 0
        "paid" -> 2
        else -> 1
    }
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        labels.forEachIndexed { i, label ->
            val done = i < step || stage == "paid"
            val now = i == step && stage != "paid"
            val line = if (done || now) tint else colors.border
            val ink = when {
                now -> colors.fg
                done -> colors.fgMuted
                else -> colors.fgSubtle
            }
            Row(
                Modifier.weight(1f).drawBehind { drawRect(line, size = Size(size.width, 2 * density)) }.padding(top = 7.2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.8.dp),
            ) {
                Box(
                    Modifier.size(13.6.dp).clip(CircleShape).background(if (done) tint else Color.Transparent).border(1.5.dp, if (done) tint else ink, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { if (done) Icon(Lucide.Check, size = 10.dp, tint = Color.White) }
                T(label, style = textStyle(0.68f, weight = 600), color = ink, maxLines = 1)
            }
        }
    }
}

/** A ticket folded: route, times and stage; wide, the passengers and their seats. */
@Composable
fun TicketTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val stage = data.s("stage")
    val tint = stageColor(stage, colors)
    val legs = data.objects("legs")
    val amount = data.n("amount_lei") ?: data.n("fare_total_lei")
    val hold = holdText(data)
    val people = data.objects("passengers")
    WidgetTile(
        accent = tint,
        background = cssLinearGradient(150f, 0f to tint.mix(colors.surface, 10f), 0.6f to colors.surface),
        // The stub's torn edge, down the right side.
        overlay = Modifier.drawBehind {
            var y = 14.4f * density
            while (y < size.height - 14.4f * density) {
                drawCircle(colors.bg, 3 * density, Offset(size.width, y))
                y += 9 * density
            }
        },
        side = {
            TileCaption(stringResource(R.string.t_passengers))
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                people.take(4).forEachIndexed { i, p ->
                    Row(
                        Modifier.fillMaxWidth().drawBehind {
                            if (i < minOf(people.size, 4) - 1) drawLine(colors.borderStrong, Offset(0f, size.height), Offset(size.width, size.height), density, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3 * density, 3 * density)))
                        }.padding(bottom = 4.dp),
                        verticalAlignment = Alignment.Bottom,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        T(p.s("name") ?: "", Modifier.weight(1f), style = textStyle(0.76f, weight = 600), color = colors.fg, truncate = true)
                        p.s("seat")?.let { T(it, style = textStyle(0.7f, weight = 650, mono = true), color = tint, maxLines = 1) }
                    }
                }
            }
        },
    ) {
        TileLabel(fmtDate(data.s("date")?.ifEmpty { null } ?: legs.firstOrNull()?.s("dep") ?: "", loc), Lucide.Ticket)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            val style = textStyle(0.78f, weight = 650)
            T(data.s("from") ?: "", Modifier.weight(1f, fill = false), style = style, color = colors.fg, truncate = true)
            T("→ ${data.s("to") ?: ""}", Modifier.widthIn(max = 200.dp), style = style, color = colors.fg, truncate = true)
        }
        Row(Modifier.padding(top = 1.6.dp), verticalAlignment = Alignment.Bottom) {
            T(hm(legs.firstOrNull()?.s("dep")), style = textStyle(1.45f, 1f, weight = 700, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
            T(" → ${hm(legs.lastOrNull()?.s("arr")).ifEmpty { "—" }}", style = textStyle(0.8f, weight = 600).copy(fontFeatureSettings = "tnum"), color = colors.fgMuted, maxLines = 1)
        }
        T(
            stamp(stage).uppercase(loc),
            Modifier.padding(top = 2.4.dp).rotate(-3f).border(1.5.dp, tint, RoundedCornerShape(5.6.dp)).padding(horizontal = 7.2.dp, vertical = 0.8.dp),
            style = textStyle(0.6f, weight = 800, letterSpacing = 0.08f),
            color = tint,
            maxLines = 1,
        )
        TileFoot {
            if (hold != null) FootLine(hold.first, color = colors.warning, style = textStyle(0.7f, 1.35f, weight = 600).copy(fontFeatureSettings = "tnum"))
            else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (amount != null) {
                    FootLine("${fmtLei(amount, loc)} lei", color = colors.fg, style = textStyle(0.7f, 1.35f, weight = 700))
                    FootLine("·", color = colors.fgSubtle.copy(alpha = 0.5f))
                }
                Icon(Lucide.Users, size = 12.dp, tint = colors.fgSubtle)
                FootLine(people.size.toString())
            }
        }
    }
}
