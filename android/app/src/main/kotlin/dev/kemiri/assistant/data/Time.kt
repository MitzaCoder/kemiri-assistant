package dev.kemiri.assistant.data

import android.text.format.DateFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Time formatting for the chat (`web/src/lib/chat/time.ts`). */

/** "14:32" today, "23 Sep, 14:32" otherwise (with the year if it differs). */
fun clockTime(ms: Long, locale: Locale, is24Hour: Boolean, now: Long = System.currentTimeMillis()): String {
    val zone = ZoneId.systemDefault()
    val date = Instant.ofEpochMilli(ms).atZone(zone)
    val today = Instant.ofEpochMilli(now).atZone(zone)
    val sameDay = date.toLocalDate() == today.toLocalDate()
    val sameYear = date.year == today.year
    val skeleton = buildString {
        if (!sameDay) append("dMMM")
        if (!sameYear) append("y")
        append(if (is24Hour) "HHmm" else "hmma")
    }
    return DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(date)
}

/** Full date and time, for long-press details. */
fun fullTime(ms: Long, locale: Locale): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.FULL, FormatStyle.MEDIUM).withLocale(locale)
        .format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))

/** "0.8s", "12s", "3m 05s", "1h 02m". */
fun duration(ms: Long): String {
    if (ms < 10_000) return String.format(Locale.ROOT, "%.1fs", ms / 1000.0)
    val s = Math.round(ms / 1000.0)
    if (s < 60) return "${s}s"
    fun pad(n: Long) = n.toString().padStart(2, '0')
    if (s < 3600) return "${s / 60}m ${pad(s % 60)}s"
    return "${s / 3600}h ${pad(s / 60 % 60)}m"
}

/** `Intl.NumberFormat(…, { notation: 'compact' })`: 1.2K, 34K, 1.5M. */
fun compact(n: Long, digits: Int = 1): String {
    val formatter = android.icu.text.CompactDecimalFormat.getInstance(Locale.getDefault(), android.icu.text.CompactDecimalFormat.CompactStyle.SHORT)
    formatter.maximumFractionDigits = digits
    return formatter.format(n)
}
