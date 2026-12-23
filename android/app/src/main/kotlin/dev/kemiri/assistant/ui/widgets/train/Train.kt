package dev.kemiri.assistant.ui.widgets.train

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import java.text.NumberFormat
import java.time.Duration
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Train card helpers (`web/src/lib/components/widgets/train/train.ts`). */

private val RANK_COLORS = mapOf(
    "IC" to 0xFF2563EB, "ICN" to 0xFF1D4ED8, "IR" to 0xFFDC2626, "IRN" to 0xFF7C3AED,
    "IRC" to 0xFFEA580C, "R-E" to 0xFF059669, "R" to 0xFF64748B, "R-M" to 0xFF0D9488,
)

/** Badge color for a train category (IR, IC, R-E, …). */
fun rankColor(rank: String?): Color = Color(RANK_COLORS[(rank ?: "").uppercase()] ?: 0xFF6366F1)

/** "08:05" from "2026-09-24T08:05" (or an "8:05" time). */
fun hm(value: String?): String {
    if (value.isNullOrEmpty()) return ""
    if (value.length >= 16 && value[10] == 'T') return value.substring(11, 16)
    return if (value.length == 4 && value[1] == ':') "0$value" else value
}

fun fmtDuration(minutes: Double?): String {
    val m = minutes?.toInt() ?: 0
    if (m <= 0) return "–"
    val h = m / 60
    return if (h > 0) "$h h ${(m % 60).toString().padStart(2, '0')}" else "$m min"
}

fun toDate(iso: String): LocalDateTime {
    val date = LocalDate.parse(iso.take(10))
    if (iso.length < 16) return date.atStartOfDay()
    val sec = if (iso.length >= 19) iso.substring(17, 19).toIntOrNull() ?: 0 else 0
    return date.atTime(iso.substring(11, 13).toInt(), iso.substring(14, 16).toInt(), sec)
}

/** Minutes from a to b (local ISO date-times). */
fun minutesBetween(a: String, b: String): Long = Duration.between(toDate(a), toDate(b)).toMinutes()

/** Whole days b is after a (for "+1" next-day arrivals). */
fun dayOffset(a: String, b: String): Long =
    java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(a.take(10)), LocalDate.parse(b.take(10)))

/** "Thu, 24 Sep"; Intl's `{ weekday: 'short', day: 'numeric', month: 'short' }`. */
fun fmtDate(iso: String, locale: Locale, withWeekday: Boolean = true): String {
    if (iso.length < 10) return ""
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, if (withWeekday) "EEEdMMM" else "dMMM")
    return DateTimeFormatter.ofPattern(pattern, locale).format(toDate(iso))
}

fun fmtLei(value: Double, locale: Locale): String =
    NumberFormat.getNumberInstance(locale).apply { minimumFractionDigits = 2; maximumFractionDigits = 2 }.format(value)

fun localMillis(iso: String): Long = toDate(iso).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

fun todayIso(): String = LocalDate.now().toString()

/** A train's category and number, colored by category: "IR 16593". */
@Composable
fun RankBadge(rank: String?, number: String, modifier: Modifier = Modifier, small: Boolean = false) {
    val colors = AssistantTheme.colors
    val c = rankColor(rank)
    val shape = RoundedCornerShape(7.2.dp)
    val style = textStyle(if (small) 0.64f else 0.72f, 1f, weight = 650, mono = true)
    val pad = if (small) Modifier.padding(horizontal = 4.8.dp, vertical = 2.56.dp) else Modifier.padding(horizontal = 6.08.dp, vertical = 3.52.dp)
    Row(
        modifier.height(IntrinsicSize.Min).clip(shape).background(c.fade(10f)).border(1.dp, c.fade(45f), shape),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!rank.isNullOrEmpty()) {
            Box(Modifier.fillMaxHeight().background(c).then(pad), contentAlignment = Alignment.Center) {
                T(rank, style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight(750), letterSpacing = style.letterSpacing), color = Color.White, maxLines = 1)
            }
        }
        Box(pad, contentAlignment = Alignment.Center) {
            T(number, style = style, color = c.mix(colors.fg, 55f), maxLines = 1)
        }
    }
}
