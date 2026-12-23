package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.cssLinearGradient
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.TileFoot
import dev.kemiri.assistant.ui.widgets.TileLabel
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.WidgetIcon
import dev.kemiri.assistant.ui.widgets.WidgetTile
import dev.kemiri.assistant.ui.widgets.locale
import dev.kemiri.assistant.ui.widgets.n
import dev.kemiri.assistant.ui.widgets.o
import dev.kemiri.assistant.ui.widgets.objects
import dev.kemiri.assistant.ui.widgets.s
import dev.kemiri.assistant.ui.widgets.strings
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import java.time.format.DateTimeFormatter
import java.util.Locale

fun levelColor(level: String?) = when (level) {
    "yellow" -> Color(0xFFEAB308)
    "orange" -> Color(0xFFF97316)
    "red" -> Color(0xFFEF4444)
    else -> Color(0xFF0EA5E9)
}

private val RANK = mapOf("info" to 0, "yellow" to 1, "orange" to 2, "red" to 3)

@Composable
private fun levelLabel(level: String?) = stringResource(
    when (level) {
        "yellow" -> R.string.w_level_yellow
        "orange" -> R.string.w_level_orange
        "red" -> R.string.w_level_red
        else -> R.string.w_level_info
    },
)

/** ANM writes "conform textului" (as in the text) when a field is only in the message. */
private fun meaningful(s: String?) = !s.isNullOrBlank() && !s.lowercase().startsWith("conform textului")

private fun String.firstUpper() = replaceFirstChar { it.uppercase() }

/** Opacity dipping to 35% and back, as the web's `beacon`. */
@Composable
private fun beacon(periodMillis: Int): Float {
    val a by rememberInfiniteTransition(label = "beacon").animateFloat(
        1f, 0.35f, infiniteRepeatable(tween(periodMillis / 2), RepeatMode.Reverse), label = "beacon-alpha",
    )
    return a
}

/** The level as an uppercase pill: dark ink on the level's light tint. */
@Composable
private fun LevelPill(level: String?, small: Boolean = false) {
    val c = levelColor(level)
    T(
        levelLabel(level).uppercase(locale()),
        Modifier.clip(CircleShape).background(c.mix(Color.White, 85f)).padding(horizontal = if (small) 7.2.dp else 8.dp, vertical = 1.6.dp),
        style = textStyle(if (small) 0.6f else 0.66f, weight = 750, letterSpacing = 0.05f),
        color = c.mix(Color.Black, 70f),
        maxLines = 1,
    )
}

private data class Alert(val data: W, val live: Boolean)

/**
 * Weather warnings (`WeatherAlerts.svelte`): ANM's nowcasting and general
 * warnings, most immediate first, each with where, when and how far along,
 * and MeteoAlarm's counts. Calm, a single reassuring line.
 */
@Composable
fun WeatherAlertsCard(data: W) {
    val colors = AssistantTheme.colors
    val alerts = data.objects("nowcasting").map { Alert(it, true) } + data.objects("general").map { Alert(it, false) }
    val errors = data.strings("errors")
    val ma = data.o("meteoalarm")?.takeIf { it.s("error") == null }
    if (alerts.isEmpty() && errors.isEmpty()) {
        Row(
            Modifier.fillMaxWidth().widgetCard().padding(horizontal = 16.dp, vertical = 11.2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OkBadge(32.dp, 16.dp)
            Column(Modifier.weight(1f)) {
                T(stringResource(R.string.w_no_alerts), style = textStyle(0.875f, weight = 600), color = colors.fg)
                T(stringResource(R.string.w_no_nowcasting), style = textStyle(0.75f), color = colors.fgSubtle)
            }
            if (ma != null) Counts(ma)
        }
        return
    }
    Column(Modifier.fillMaxWidth().widgetCard()) {
        CardHeader(
            icon = { WidgetIcon(Lucide.TriangleAlert, colors.warning) },
            title = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    T(stringResource(R.string.w_alerts_title), color = colors.fg, maxLines = 1)
                    if (alerts.isNotEmpty()) {
                        T(
                            alerts.size.toString(),
                            Modifier.heightIn(min = 20.dp).widthIn(min = 20.dp).clip(CircleShape).background(colors.surface2).padding(horizontal = 4.8.dp, vertical = 2.dp),
                            style = textStyle(0.68f, weight = 700).copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                            color = colors.fgMuted,
                        )
                    }
                }
            },
            subtitle = null,
            modifier = Modifier.padding(bottom = 2.dp),
        ) { if (ma != null) Counts(ma) }
        Column(Modifier.padding(start = 10.dp, end = 10.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            alerts.forEachIndexed { i, a -> AlertBox(a, i) }
            errors.forEach { T("⚠ $it", Modifier.padding(horizontal = 8.dp), style = textStyle(0.75f), color = colors.warning) }
        }
        val entries = ma?.objects("entries") ?: emptyList()
        if (entries.isNotEmpty()) {
            Folding(
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                summary = {
                    Icon(Lucide.Globe, size = 14.dp, tint = colors.fgMuted)
                    T("MeteoAlarm", style = textStyle(0.75f, weight = 600), color = colors.fgMuted)
                },
            ) {
                Column(Modifier.padding(top = 8.dp).heightIn(max = 224.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (e in entries) {
                        val level = listOf("info", "info", "yellow", "orange", "red").getOrElse(e.n("level")?.toInt() ?: 0) { "info" }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(levelColor(level)))
                            T(e.strings("areas").joinToString(", "), Modifier.weight(1f), style = textStyle(0.75f), color = colors.fg, truncate = true)
                            T(e.s("severity") ?: "", style = textStyle(0.75f), color = colors.fgSubtle, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OkBadge(size: androidx.compose.ui.unit.Dp, icon: androidx.compose.ui.unit.Dp) {
    val colors = AssistantTheme.colors
    // box-shadow: 0 0 0 4px success at 6%: a ring.
    Box(Modifier.size(size + 8.dp).clip(CircleShape).background(colors.success.fade(6f)), contentAlignment = Alignment.Center) {
        Box(Modifier.size(size).clip(CircleShape).background(colors.success.fade(13f)), contentAlignment = Alignment.Center) {
            Icon(Lucide.ShieldCheck, size = icon, tint = colors.success)
        }
    }
}

@Composable
private fun Counts(ma: W) {
    val colors = AssistantTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
        Icon(Lucide.Globe, size = 12.dp, tint = colors.fgSubtle)
        for (level in listOf("yellow", "orange", "red")) {
            val c = levelColor(level)
            T(
                (ma.n(level)?.toInt() ?: 0).toString(),
                Modifier.widthIn(min = 21.6.dp).height(21.6.dp).clip(RoundedCornerShape(7.2.dp)).background(c.fade(16f)).padding(horizontal = 4.8.dp, vertical = 3.dp),
                style = textStyle(0.7f, weight = 700).copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                color = c.mix(colors.fg, 75f),
            )
        }
    }
}

/** `<details>`: a summary with a turning chevron that folds out its content. */
@Composable
private fun Folding(modifier: Modifier = Modifier, summary: @Composable () -> Unit, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    val turn by animateFloatAsState(if (open) 90f else 0f, spring(stiffness = 600f), label = "chev")
    Column(modifier) {
        Row(
            Modifier.padding(top = 3.2.dp).clickable(remember { MutableInteractionSource() }, indication = null) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.8.dp),
        ) {
            Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = AssistantTheme.colors.fgMuted)
            summary()
        }
        AnimatedVisibility(open, enter = expandVertically(spring(stiffness = 500f, dampingRatio = 0.9f)) + fadeIn(), exit = shrinkVertically(tween(180)) + fadeOut()) {
            content()
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AlertBox(alert: Alert, index: Int) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val a = alert.data
    val level = a.s("level")
    val c = levelColor(level)
    val shape = RoundedCornerShape(16.dp)
    val glow = if (level == "red") beacon(1800) else 1f
    Row(
        Modifier.rise("alert$index", index * 60).fillMaxWidth().height(IntrinsicSize.Min).clip(shape)
            .background(cssLinearGradient(100f, 0f to c.fade(13f), 0.7f to c.fade(4f)))
            .border(1.dp, c.fade(24f), shape),
    ) {
        // The level's edge, glowing; red ones pulse.
        Box(
            Modifier.graphicsLayer { alpha = glow }.width(4.dp).fillMaxHeight()
                .dropShadow(androidx.compose.ui.graphics.RectangleShape, Shadow(radius = 14.dp, spread = 1.dp, color = c))
                .background(c),
        )
        Column(Modifier.weight(1f).padding(start = 12.8.dp, end = 13.6.dp, top = 11.2.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(4.8.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                LevelPill(level)
                T(a.s("kind") ?: "", style = textStyle(0.75f, weight = 500), color = colors.fgMuted, maxLines = 1)
                if (alert.live) {
                    val blink = beacon(1200)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.8.dp)) {
                        Box(Modifier.graphicsLayer { alpha = blink }.size(7.2.dp).clip(CircleShape).background(colors.danger))
                        T(stringResource(R.string.w_live).uppercase(loc), style = textStyle(0.66f, weight = 700, letterSpacing = 0.05f), color = colors.danger)
                    }
                }
            }
            if (meaningful(a.s("phenomena"))) T(a.s("phenomena")!!.firstUpper(), style = textStyle(0.92f, 1.35f, weight = 600), color = colors.fg)
            if (meaningful(a.s("zone"))) {
                Row(horizontalArrangement = Arrangement.spacedBy(5.6.dp)) {
                    Icon(Lucide.MapPin, Modifier.padding(top = 2.dp), size = 12.dp, tint = colors.fgMuted)
                    T(a.s("zone")!!, style = textStyle(0.78f), color = colors.fgMuted)
                }
            }
            if (meaningful(a.s("interval"))) T(a.s("interval")!!, style = textStyle(0.75f), color = colors.fgMuted)
            val from = a.s("from")
            val until = a.s("until")
            if (from != null && until != null) Timeline(from, until, c, loc)
            val body = a.strings("body")
            if (body.isNotEmpty()) {
                Folding(summary = { T(stringResource(R.string.w_full_text), style = textStyle(0.75f, weight = 600), color = colors.fgMuted) }) {
                    Column {
                        body.forEach { T(it, Modifier.padding(top = 7.2.dp), style = textStyle(0.8f, 1.55f), color = colors.fgMuted) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Timeline(from: String, until: String, c: Color, loc: Locale) {
    val colors = AssistantTheme.colors
    val now = System.currentTimeMillis()
    val start = localMillis(from)
    val end = localMillis(until)
    val progress = ((now - start).toFloat() / maxOf(end - start, 1)).coerceIn(0f, 1f)
    val active = now in start..end
    val status = when {
        now < start -> stringResource(R.string.w_starts, relativeTime(from, loc))
        now > end -> stringResource(R.string.w_ended)
        else -> stringResource(R.string.w_ends, relativeTime(until, loc))
    }
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(loc, "dMMMjjmm")
    fun at(iso: String) = DateTimeFormatter.ofPattern(pattern, loc).format(localDate(iso))
    Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val style = textStyle(0.68f).copy(fontFeatureSettings = "tnum")
        T(at(from), style = style, color = colors.fgSubtle, maxLines = 1)
        Box(Modifier.weight(1f).height(4.dp).clip(CircleShape).background(colors.fg.fade(10f))) {
            Box(
                Modifier.fillMaxWidth(progress).height(4.dp)
                    .then(if (active) Modifier.dropShadow(CircleShape, Shadow(radius = 8.dp, color = c)) else Modifier)
                    .clip(CircleShape).background(if (active) c else c.mix(colors.fgSubtle, 55f)),
            )
        }
        T(at(until), style = style, color = colors.fgSubtle, maxLines = 1)
    }
    T(status, style = textStyle(0.72f, weight = 600), color = c.mix(colors.fg, 60f))
}

/** Warnings folded: how many, the worst level, and the worst ones beside when wide. */
@Composable
fun AlertsTile(data: W) {
    val colors = AssistantTheme.colors
    val nowcasting = data.objects("nowcasting")
    val alerts = (nowcasting.map { Alert(it, true) } + data.objects("general").map { Alert(it, false) })
        .sortedByDescending { RANK[it.data.s("level")] ?: 0 }
    val top = alerts.firstOrNull()
    if (top == null) {
        WidgetTile(
            accent = colors.success,
            side = {
                Column(Modifier.fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    T(stringResource(R.string.w_no_alerts), style = textStyle(0.875f, weight = 600), color = colors.fg)
                    T(stringResource(R.string.w_no_nowcasting), style = textStyle(0.75f), color = colors.fgSubtle)
                }
            },
        ) {
            TileLabel(stringResource(R.string.w_alerts_short), Lucide.ShieldCheck)
            Box(Modifier.padding(top = 2.4.dp)) { OkBadge(36.dp, 20.dp) }
            if (!dev.kemiri.assistant.ui.widgets.LocalTile.current.wide) TileFoot { FootLine(stringResource(R.string.w_no_alerts), lines = 2) }
        }
        return
    }
    val level = top.data.s("level")
    val c = levelColor(level)
    WidgetTile(
        accent = c,
        background = cssLinearGradient(160f, 0f to c.mix(colors.surface, 16f), 0.75f to c.mix(colors.surface, 4f)),
        border = c.fade(30f),
        side = {
            Column(Modifier.padding(top = 17.6.dp), verticalArrangement = Arrangement.spacedBy(7.2.dp)) {
                alerts.take(3).forEach { a ->
                    val lc = levelColor(a.data.s("level"))
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.4.dp)) {
                            Box(Modifier.size(7.2.dp).dropShadow(CircleShape, Shadow(radius = 6.dp, color = lc)).clip(CircleShape).background(lc))
                            val phen = a.data.s("phenomena")
                            T(if (meaningful(phen)) phen!!.firstUpper() else levelLabel(a.data.s("level")), style = textStyle(0.76f, weight = 600), color = colors.fg, truncate = true)
                        }
                        listOf(Lucide.MapPin to a.data.s("zone"), Lucide.Clock to a.data.s("interval")).forEach { (icon, text) ->
                            if (meaningful(text)) {
                                Row(Modifier.padding(start = 13.6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Icon(icon, size = 12.dp, tint = colors.fgSubtle)
                                    T(text!!, style = textStyle(0.68f), color = colors.fgSubtle, truncate = true)
                                }
                            }
                        }
                        if (alerts.size == 1) a.data.strings("body").firstOrNull()?.let {
                            T(it, Modifier.padding(start = 13.6.dp, top = 4.8.dp), style = textStyle(0.7f, 1.4f), color = colors.fgMuted, maxLines = 2)
                        }
                    }
                }
            }
        },
    ) {
        TileLabel(stringResource(R.string.w_alerts_short), Lucide.TriangleAlert) {
            if (nowcasting.isNotEmpty()) {
                val blink = beacon(1200)
                Box(Modifier.graphicsLayer { alpha = blink }.size(7.2.dp).clip(CircleShape).background(colors.danger))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            T(alerts.size.toString(), style = tileHero(600), color = c.mix(colors.fg, 75f))
            LevelPill(level, small = true)
        }
        if (!dev.kemiri.assistant.ui.widgets.LocalTile.current.wide) {
            TileFoot {
                val phen = top.data.s("phenomena")
                if (meaningful(phen)) FootLine(phen!!, lines = 2, color = colors.fgMuted)
            }
        }
    }
}
