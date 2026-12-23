package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.AutoGrid
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.WidgetIcon
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.strings
import dev.kemiri.assistant.ui.widgets.widgetCard
import kotlinx.coroutines.delay

/** "Hold: 4:59 left", ticking while the seats are kept. */
@Composable
private fun heldText(until: String?): Pair<String, Boolean>? {
    if (until.isNullOrEmpty()) return null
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

/**
 * The operator's payment page, for the user to pay on (`TrainPayment.svelte`):
 * the order, the amount and one button that opens the page in the browser,
 * where the browser's saved card and the bank's 3-D Secure do the rest. The
 * card takes no card data and pays nothing by itself.
 */
@Composable
fun TrainPaymentCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val links = LocalUriHandler.current
    val legs = data.objects("legs")
    val first = legs.firstOrNull()
    val last = legs.lastOrNull()
    val amount = data.n("amount_lei") ?: 0.0
    val url = data.s("url")
    val hold = heldText(data.s("hold_until"))
    val open = stringResource(R.string.t_pay_open)

    Column(
        Modifier.widgetCard().padding(horizontal = 16.dp, vertical = 14.4.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(9.6.dp)) {
            WidgetIcon(Lucide.CreditCard)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.4.dp)) {
                T(
                    "Interregional Călători".uppercase(loc),
                    style = textStyle(0.72f, weight = 700, letterSpacing = 0.04f),
                    color = colors.fgSubtle,
                    maxLines = 1,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    val style = textStyle(0.95f, weight = 650)
                    T(data.s("from") ?: "", Modifier.weight(1f, fill = false), style = style, color = colors.fg, truncate = true)
                    T("→ ${data.s("to") ?: ""}", style = style, color = colors.fg, truncate = true, maxLines = 1)
                }
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(1.6.dp)) {
                data.n("order_id")?.let { T("#${it.toLong()}", style = textStyle(0.66f, mono = true), color = colors.fgSubtle, maxLines = 1) }
                Text(
                    buildAnnotatedString {
                        append(fmtLei(amount, loc))
                        withStyle(SpanStyle(fontSize = (0.68f / 1.5f).em, fontWeight = androidx.compose.ui.text.font.FontWeight(600), color = colors.fgSubtle)) { append(" lei") }
                    },
                    style = textStyle(1.5f, 1f, weight = 750, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum"),
                    color = colors.fg,
                    maxLines = 1,
                )
            }
        }

        val facts = buildList<Pair<String, String>> {
            add(stringResource(R.string.t_date) to fmtDate(data.s("date")?.ifEmpty { null } ?: first?.s("dep") ?: "", loc))
            add(stringResource(R.string.t_train) to legs.joinToString(" · ") { it.s("train") ?: "" }.trim(' ', '·'))
            add(stringResource(R.string.t_seats) to legs.flatMap { it.strings("seats") }.joinToString(" · ").ifEmpty { "—" })
            add(stringResource(R.string.t_time) to "${hm(first?.s("dep"))} → ${hm(last?.s("arr")).ifEmpty { "—" }}")
        }
        BoxWithConstraints {
            AutoGrid(maxWidth, 88.dp, 12.dp, facts.size) { i, modifier ->
                Column(modifier, verticalArrangement = Arrangement.spacedBy(2.4.dp)) {
                    T(facts[i].first.uppercase(loc), style = textStyle(0.6f, weight = 700, letterSpacing = 0.07f), color = colors.fgSubtle, maxLines = 1)
                    T(facts[i].second, style = textStyle(0.82f, weight = 650), color = colors.fg, maxLines = 1)
                }
            }
        }

        if (url != null) {
            val shape = RoundedCornerShape(14.4.dp)
            Row(
                Modifier.fillMaxWidth().heightIn(min = 42.dp).clip(shape).background(colors.accent2)
                    .clickable(role = Role.Button, onClickLabel = open) { links.openUri(url) }
                    .padding(horizontal = 14.4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(7.2.dp),
            ) {
                Icon(Lucide.CreditCard, size = 16.dp, tint = Color.White)
                T(open, Modifier.weight(1f, fill = false), style = textStyle(0.9f, weight = 700), color = Color.White, maxLines = 1)
                Icon(Lucide.ExternalLink, size = 14.dp, tint = Color.White.copy(alpha = 0.7f))
            }
        }

        T(
            stringResource(R.string.t_pay_safe),
            style = textStyle(0.68f, 1.4f),
            color = colors.fgSubtle,
            maxLines = 3,
        )
        if (hold != null) {
            T(hold.first, style = textStyle(0.7f, weight = 700).copy(fontFeatureSettings = "tnum"), color = if (hold.second) colors.fgSubtle else colors.warning, maxLines = 1)
        }
    }
}

/** The payment page folded: route, times, the amount, and that it is to be paid. */
@Composable
fun PaymentTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val legs = data.objects("legs")
    val amount = data.n("amount_lei") ?: 0.0
    WidgetTile(accent = colors.accent2) {
        TileLabel(fmtDate(data.s("date")?.ifEmpty { null } ?: legs.firstOrNull()?.s("dep") ?: "", loc), Lucide.CreditCard)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            val style = textStyle(0.78f, weight = 650)
            T(data.s("from") ?: "", Modifier.weight(1f, fill = false), style = style, color = colors.fg, truncate = true)
            T("→ ${data.s("to") ?: ""}", style = style, color = colors.fg, truncate = true, maxLines = 1)
        }
        Row(Modifier.padding(top = 1.6.dp), verticalAlignment = Alignment.Bottom) {
            T(hm(legs.firstOrNull()?.s("dep")), style = textStyle(1.45f, 1f, weight = 700, letterSpacing = -0.02f).copy(fontFeatureSettings = "tnum"), color = colors.fg, maxLines = 1)
            T(" → ${hm(legs.lastOrNull()?.s("arr")).ifEmpty { "—" }}", style = textStyle(0.8f, weight = 600).copy(fontFeatureSettings = "tnum"), color = colors.fgMuted, maxLines = 1)
        }
        TileFoot {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                FootLine("${fmtLei(amount, loc)} lei", color = colors.fg, style = textStyle(0.7f, 1.35f, weight = 700))
                FootLine("·", color = colors.fgSubtle.copy(alpha = 0.5f))
                FootLine(stringResource(R.string.t_pay_short), color = colors.accent2, style = textStyle(0.7f, 1.35f, weight = 700))
            }
        }
    }
}
