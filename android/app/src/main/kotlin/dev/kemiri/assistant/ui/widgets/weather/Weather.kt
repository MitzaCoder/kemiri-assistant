package dev.kemiri.assistant.ui.widgets.weather

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import dev.kemiri.assistant.ui.theme.cssLinearGradient
import java.text.NumberFormat
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** Weather card helpers (`web/src/lib/components/widgets/weather/weather.ts`). */

private val TEMP_STOPS = listOf(
    -20.0 to intArrayOf(129, 140, 248),
    -8.0 to intArrayOf(96, 165, 250),
    2.0 to intArrayOf(34, 211, 238),
    10.0 to intArrayOf(52, 211, 153),
    17.0 to intArrayOf(163, 230, 53),
    23.0 to intArrayOf(250, 204, 21),
    29.0 to intArrayOf(251, 146, 60),
    36.0 to intArrayOf(239, 68, 68),
    42.0 to intArrayOf(190, 18, 60),
)

private fun rgb(c: IntArray) = Color(c[0], c[1], c[2])

/** A color for a temperature, from indigo (cold) through green to red (hot). */
fun tempColor(t: Double): Color {
    if (t <= TEMP_STOPS[0].first) return rgb(TEMP_STOPS[0].second)
    for (i in 1 until TEMP_STOPS.size) {
        val (t1, c1) = TEMP_STOPS[i]
        if (t <= t1) {
            val (t0, c0) = TEMP_STOPS[i - 1]
            val k = (t - t0) / (t1 - t0)
            return Color(
                (c0[0] + (c1[0] - c0[0]) * k).roundToInt(),
                (c0[1] + (c1[1] - c0[1]) * k).roundToInt(),
                (c0[2] + (c1[2] - c0[2]) * k).roundToInt(),
            )
        }
    }
    return rgb(TEMP_STOPS.last().second)
}

/** A horizontal gradient through the temperature colors between two values. */
fun tempGradient(lo: Double, hi: Double): Brush =
    Brush.horizontalGradient((0 until 5).map { tempColor(lo + (hi - lo) * it / 4) })

val UV_COLORS = listOf(Color(0xFF4ADE80), Color(0xFFFACC15), Color(0xFFFB923C), Color(0xFFEF4444), Color(0xFFA855F7))

/** WHO UV category, 0 (low) … 4 (extreme). */
fun uvLevel(uv: Double) = when {
    uv < 3 -> 0
    uv < 6 -> 1
    uv < 8 -> 2
    uv < 11 -> 3
    else -> 4
}

// -------------------------------------------------------------- formatting

/** "21°", "−3°" with a real minus sign; "–" when unknown. */
fun fmtTemp(t: Double?, digits: Int = 0): String {
    if (t == null || t.isNaN()) return "–"
    var v = if (digits > 0) String.format(Locale.ROOT, "%.${digits}f", t).removeSuffix(".0") else jsRound(t).toString()
    if (v == "-0") v = "0"
    return v.replace("-", "−") + "°"
}

/** `Math.round`: halves go up, also below zero. */
fun jsRound(v: Double): Long = kotlin.math.floor(v + 0.5).toLong()

fun fmtNumber(v: Double, locale: Locale, digits: Int = 0): String =
    NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = digits }.format(v)

/** "03:00" from a local ISO time ("2026-09-24T03:00"). */
fun hourOf(iso: String?): String = if (iso != null && iso.length >= 16) iso.substring(11, 16) else ""

/** A local wall-clock time from the CLI (the place's own zone), taken as is. */
fun localDate(iso: String): LocalDateTime {
    val date = LocalDate.parse(iso.take(10))
    return if (iso.length >= 16) date.atTime(iso.substring(11, 13).toInt(), iso.substring(14, 16).toInt()) else date.atTime(12, 0)
}

fun weekday(iso: String, locale: Locale, short: Boolean = false): String =
    localDate(iso).dayOfWeek.getDisplayName(if (short) TextStyle.SHORT else TextStyle.FULL, locale)

/** "24 Sep" / "24 sept."; Intl's `{ day: 'numeric', month: 'short' }`. */
fun dayMonth(iso: String, locale: Locale): String {
    val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, "dMMM")
    return java.time.format.DateTimeFormatter.ofPattern(pattern, locale).format(localDate(iso))
}

fun daysBetween(fromIso: String, toIso: String): Long =
    ChronoUnit.DAYS.between(LocalDate.parse(fromIso.take(10)), LocalDate.parse(toIso.take(10)))

fun todayIso(): String = LocalDate.now().toString()

fun localMillis(iso: String): Long = localDate(iso).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

/** "in 5 hours" / "peste 5 ore", like `Intl.RelativeTimeFormat` with `numeric: 'auto'`. */
fun relativeTime(iso: String, locale: Locale, now: Long = System.currentTimeMillis()): String {
    val diff = localMillis(iso) - now
    val format = android.icu.text.RelativeDateTimeFormatter.getInstance(locale)
    val minutes = (diff / 60_000.0).roundToLong()
    fun rel(n: Long, unit: android.icu.text.RelativeDateTimeFormatter.RelativeDateTimeUnit) = format.format(n.toDouble(), unit)
    if (abs(minutes) < 60) return rel(minutes, android.icu.text.RelativeDateTimeFormatter.RelativeDateTimeUnit.MINUTE)
    val hours = (minutes / 60.0).roundToLong()
    if (abs(hours) < 48) return rel(hours, android.icu.text.RelativeDateTimeFormatter.RelativeDateTimeUnit.HOUR)
    return rel((hours / 24.0).roundToLong(), android.icu.text.RelativeDateTimeFormatter.RelativeDateTimeUnit.DAY)
}

/** "CLUJ-NAPOCA" → "Cluj-Napoca"; leaves mixed-case names alone. */
fun prettyPlace(name: String): String {
    if (name != name.uppercase()) return name
    return name.lowercase().replace(Regex("(^|[\\s-])\\p{L}")) { it.value.uppercase() }
}

private val POINTS = mapOf(
    "en" to listOf("N", "NE", "E", "SE", "S", "SW", "W", "NW"),
    // Romanian: V is west (vest).
    "ro" to listOf("N", "NE", "E", "SE", "S", "SV", "V", "NV"),
)

/** Eight-point compass name for the direction the wind blows from. */
fun compass(deg: Double, locale: Locale): String {
    val points = POINTS[locale.language] ?: POINTS.getValue("en")
    return points[(((deg % 360 + 360) % 360) / 45).roundToInt() % 8]
}

// ------------------------------------------------------------------ curves

/** A smooth path through points (Catmull-Rom as cubic Béziers). */
fun smoothPath(points: List<Offset>): Path = Path().apply {
    if (points.isEmpty()) return@apply
    moveTo(points[0].x, points[0].y)
    for (i in 0 until points.size - 1) {
        val p0 = points.getOrElse(i - 1) { points[i] }
        val p1 = points[i]
        val p2 = points[i + 1]
        val p3 = points.getOrElse(i + 2) { p2 }
        cubicTo(
            p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6,
            p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6,
            p2.x, p2.y,
        )
    }
}

// ------------------------------------------------------------------ scenes

private fun hex(v: Long) = Color(0xFF000000 or v)

/** Background of the current-conditions card for a sky and time of day. */
fun sceneGradient(sky: String, day: Boolean): Brush {
    fun g(a: Long, b: Long, c: Long) = cssLinearGradient(165f, 0f to hex(a), 0.52f to hex(b), 1f to hex(c))
    return when (sky) {
        "clear" -> if (day) g(0x1766d1, 0x3a8ff0, 0x7fc2ff) else g(0x060a1d, 0x111a3f, 0x2a2f6e)
        "partly" -> if (day) g(0x2465bd, 0x5594dc, 0x9dc3ec) else g(0x0a1230, 0x1d2853, 0x3a4479)
        "cloudy", "overcast" -> if (day) g(0x4d6684, 0x6f86a2, 0x9aabc0) else g(0x131926, 0x222c3d, 0x384356)
        "fog" -> if (day) g(0x6b7784, 0x8b96a2, 0xaab3bd) else g(0x1b2027, 0x2b323b, 0x414953)
        "drizzle", "rain", "showers", "sleet" -> if (day) g(0x34475d, 0x4f6378, 0x76889b) else g(0x0d141c, 0x19232e, 0x2a3744)
        "snow" -> if (day) g(0x557595, 0x7c99b6, 0xa9bfd4) else g(0x18202e, 0x2a3649, 0x43526b)
        "storm" -> g(0x17152a, 0x2a2641, 0x453d62)
        else -> if (day) g(0x3d5f8a, 0x6388b5, 0x96b4d8) else g(0x10152a, 0x1f2745, 0x353f66)
    }
}
