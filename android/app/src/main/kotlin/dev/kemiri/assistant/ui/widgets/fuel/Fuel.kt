package dev.kemiri.assistant.ui.widgets.fuel

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.core.net.toUri
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.CardHeader
import dev.kemiri.assistant.ui.widgets.FootLine
import dev.kemiri.assistant.ui.widgets.LocalTile
import dev.kemiri.assistant.ui.widgets.TileCaption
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
import dev.kemiri.assistant.ui.widgets.tileHero
import dev.kemiri.assistant.ui.widgets.widgetCard
import java.text.NumberFormat
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

// The card the carburanti CLI prints (`fuel.ts` on the web, `result` in its search.go).

private const val SHOWN = 5

/** Closer to the route than this: by the road (`onRoadKm` in search.go). */
private const val ON_ROAD_KM = 0.3

@Composable
private fun fuelName(data: W): String {
    val fuel = data.o("fuel")
    val name = when (fuel?.s("category")) {
        "11" -> stringResource(R.string.f_petrol)
        "12" -> stringResource(R.string.f_petrol_premium)
        "21" -> stringResource(R.string.f_diesel)
        "22" -> stringResource(R.string.f_diesel_premium)
        "31" -> stringResource(R.string.f_lpg)
        else -> fuel?.s("label") ?: ""
    }
    val octane = fuel?.n("minOctane")?.toInt()
    return if (octane != null) "$name $octane+" else name
}

/** Network colours, for the dot beside a brand. */
private fun brandColor(network: String?) = when (network) {
    "PETROM" -> Color(0xFF2A4A9B)
    "OMV" -> Color(0xFF0A7CC2)
    "MOL" -> Color(0xFF0F9D58)
    "LUKOIL" -> Color(0xFFE3262F)
    "ROMPETROL" -> Color(0xFFF28C1B)
    "SOCAR" -> Color(0xFF18A5D6)
    "GAZPROM" -> Color(0xFF1C6FB8)
    else -> null
}

private fun fmtPrice(value: Double, loc: Locale): String =
    NumberFormat.getNumberInstance(loc).apply { minimumFractionDigits = 2; maximumFractionDigits = 2 }.format(value)

private fun fmtKm(km: Double, loc: Locale): String =
    NumberFormat.getNumberInstance(loc).apply { maximumFractionDigits = if (km < 10) 1 else 0 }.format(km)

private fun fmtDuration(min: Double): String {
    val h = (min / 60).toInt()
    val rest = (min % 60).roundToInt()
    return if (h > 0) "$h h ${rest.toString().padStart(2, '0')}" else "$rest min"
}

@Composable
private fun compass(bearing: Double): String =
    stringResource(R.string.f_compass).split(",")[(bearing / 45).roundToInt() % 8]

/** When a network reported the price: the time today, else the day too. */
private fun fmtReported(iso: String?, loc: Locale): String {
    val at = runCatching { OffsetDateTime.parse(iso).atZoneSameInstant(ZoneId.systemDefault()) }.getOrNull() ?: return ""
    val pattern = if (at.toLocalDate() == LocalDate.now()) "HH:mm" else "d MMM, HH:mm"
    return at.format(DateTimeFormatter.ofPattern(pattern, loc))
}

/** Where the station is: along the route and off it, or how far and which way. */
@Composable
private fun where(data: W, s: W): String {
    val loc = locale()
    val along = s.n("alongKm")
    if (data.s("mode") == "route" && along != null) {
        val off = s.n("offKm") ?: 0.0
        val km = stringResource(R.string.f_along, along.roundToInt().toString())
        return if (off < ON_ROAD_KM) "$km · ${stringResource(R.string.f_on_road)}"
        else "$km · ${stringResource(R.string.f_off_road, fmtKm(off, loc))}"
    }
    return "${fmtKm(s.n("distanceKm") ?: 0.0, loc)} km ${compass(s.n("bearing") ?: 0.0)}"
}

/** Directions in Google Maps (the app, when installed): to the station, or through it on a route. */
private fun directions(data: W, s: W): String {
    val here = data.o("origin")
    val dest = data.o("destination")
    val url = "https://www.google.com/maps/dir/".toUri().buildUpon()
        .appendQueryParameter("api", "1")
        .appendQueryParameter("travelmode", "driving")
    val station = "${s.n("lat")},${s.n("lon")}"
    if (data.s("mode") == "route" && dest != null && here != null) {
        url.appendQueryParameter("origin", "${here.n("lat")},${here.n("lon")}")
            .appendQueryParameter("waypoints", station)
            .appendQueryParameter("destination", "${dest.n("lat")},${dest.n("lon")}")
    } else url.appendQueryParameter("destination", station)
    return url.build().toString()
}

/** Where the search started, in the reader's words. */
@Composable
private fun originName(data: W): String {
    val origin = data.o("origin")
    return if (origin?.s("source") == "gps") origin.s("place") ?: stringResource(R.string.f_here) else origin?.s("label") ?: ""
}

private fun key(s: W) = (s.s("id") ?: "") + (s.s("product") ?: "")

/**
 * The cheapest stations near the user or along a route
 * (`FuelStations.svelte`): each with its price, where it is, when its
 * network reported, and directions; the cheapest in green.
 */
@Composable
fun FuelStationsCard(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val stations = data.objects("stations")
    var expanded by rememberSaveable { mutableStateOf(false) }
    val shown = if (expanded) stations else stations.take(SHOWN)
    val prices = stations.mapNotNull { it.n("price") }
    val low = prices.minOrNull() ?: 0.0
    val high = prices.maxOrNull() ?: 0.0
    // Tagged only when prices differ: when all are equal, nothing is cheapest.
    val tagCheapest = high > low
    val route = data.o("route")
    val dest = data.o("destination")

    val subtitle = if (data.s("mode") == "route" && route != null && dest != null) {
        "${originName(data)} → ${dest.s("name") ?: ""} · ${fmtKm(route.n("distanceKm") ?: 0.0, loc)} km · ${fmtDuration(route.n("durationMin") ?: 0.0)}"
    } else {
        val place = if (data.o("origin")?.s("source") == "gps") originName(data) else stringResource(R.string.f_near, data.o("origin")?.s("label") ?: "")
        "$place · ${stringResource(R.string.f_radius, fmtKm(data.n("radiusKm") ?: 0.0, loc))}"
    }

    Column(Modifier.fillMaxWidth().widgetCard().animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))) {
        CardHeader(
            icon = { WidgetIcon(Lucide.Fuel) },
            title = { T(fuelName(data), color = colors.fg, truncate = true) },
            subtitle = subtitle,
        )
        val heading = data.o("origin")?.n("heading")
        if (data.s("mode") == "near" && heading != null) {
            val behind = data.n("behind")?.toInt() ?: 0
            val note = stringResource(R.string.f_heading, compass(heading)) +
                if (behind > 0) " · " + stringResource(R.string.f_behind, behind.toString()) else ""
            T(note, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 6.dp), style = textStyle(0.75f), color = colors.fgMuted)
        }
        if (stations.isEmpty()) T(stringResource(R.string.f_none), Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), style = textStyle(0.875f), color = colors.fgMuted)
        Column(Modifier.padding(start = 10.dp, end = 10.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            shown.forEachIndexed { i, s ->
                androidx.compose.runtime.key(key(s)) {
                    val cheapest = tagCheapest && s.n("price") == low
                    val nearest = data.s("mode") == "near" && stations.size > 1 && data.o("nearest")?.s("id") == s.s("id")
                    Station(data, s, i, cheapest, nearest)
                }
            }
        }
        if (stations.size > SHOWN) {
            val turn by animateFloatAsState(if (expanded) 180f else 0f, spring(stiffness = 600f), label = "more")
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(8.8.dp),
                horizontalArrangement = Arrangement.spacedBy(5.6.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Lucide.ChevronDown, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgMuted)
                T(if (expanded) stringResource(R.string.f_show_less) else stringResource(R.string.f_show_all, stations.size.toString()), style = textStyle(0.78f, weight = 600), color = colors.fgMuted)
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        val summary = buildList {
            if (stations.size > 1) {
                add(stringResource(R.string.f_stations, (data.n("total")?.toInt() ?: stations.size).toString()))
                add(if (high > low) stringResource(R.string.f_price_range, fmtPrice(low, loc), fmtPrice(high, loc)) else "${fmtPrice(low, loc)} lei")
            }
            add(stringResource(R.string.f_source))
        }.joinToString(" · ")
        T(summary, Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 11.dp), style = textStyle(0.7f), color = colors.fgSubtle)
    }
}

@Composable
private fun Station(data: W, s: W, i: Int, cheapest: Boolean, nearest: Boolean) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val links = LocalUriHandler.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.rise(key(s), minOf(i, 8) * 40).fillMaxWidth().clip(shape)
            .background(if (cheapest) colors.success.mix(colors.surface, 6f) else colors.surface2.fade(55f))
            .border(1.dp, if (cheapest) colors.success.fade(35f) else Color.Transparent, shape)
            .padding(start = 12.dp, end = 12.dp, top = 9.6.dp, bottom = 8.8.dp),
        verticalArrangement = Arrangement.spacedBy(3.2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            BrandName(s, Modifier.weight(1f), textStyle(0.85f))
            androidx.compose.material3.Text(
                buildAnnotatedString {
                    append(fmtPrice(s.n("price") ?: 0.0, loc))
                    withStyle(SpanStyle(fontSize = 0.66.em / 1.05f, fontWeight = FontWeight(500), color = colors.fgSubtle)) { append(" " + stringResource(R.string.f_lei_litre)) }
                },
                style = textStyle(1.05f, weight = 700).copy(fontFeatureSettings = "tnum"),
                color = if (cheapest) colors.success else colors.fg,
                maxLines = 1,
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            androidx.compose.material3.Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight(600))) { append(where(data, s)) }
                    append(" · " + (s.s("product") ?: ""))
                },
                Modifier.weight(1f),
                style = textStyle(0.74f).copy(fontFeatureSettings = "tnum"),
                color = colors.fgMuted,
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            )
            if (nearest) Tag(stringResource(R.string.f_nearest), colors.accent2)
            if (cheapest) Tag(stringResource(R.string.f_cheapest), colors.success)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val style = textStyle(0.7f).copy(fontFeatureSettings = "tnum")
            T(s.s("address") ?: "", Modifier.weight(1f), style = style, color = colors.fgSubtle, truncate = true)
            T(fmtReported(s.s("updated"), loc), style = style, color = colors.fgSubtle, maxLines = 1)
            val label = stringResource(R.string.f_navigate)
            Box(
                Modifier.size(25.6.dp).clip(CircleShape).background(colors.accent2.fade(12f))
                    .clickable { links.openUri(directions(data, s)) }
                    .semantics { contentDescription = label; role = Role.Button },
                contentAlignment = Alignment.Center,
            ) { Icon(Lucide.Navigation, size = 14.dp, tint = colors.accent2) }
        }
    }
}

/** The network's dot, the brand in bold and the station's name. */
@Composable
private fun BrandName(s: W, modifier: Modifier, style: androidx.compose.ui.text.TextStyle) {
    val colors = AssistantTheme.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(brandColor(s.s("network")) ?: colors.fgSubtle))
        T(s.s("brand") ?: "", style = style.copy(fontWeight = FontWeight(650)), color = colors.fg, maxLines = 1)
        T(s.s("name") ?: "", Modifier.weight(1f, fill = false), style = style, color = colors.fgMuted, truncate = true)
    }
}

@Composable
private fun Tag(text: String, color: Color) {
    T(
        text.uppercase(locale()),
        Modifier.clip(CircleShape).background(color.fade(12f)).padding(horizontal = 7.2.dp, vertical = 1.6.dp),
        style = textStyle(0.62f, weight = 700, letterSpacing = 0.03f),
        color = color,
        maxLines = 1,
    )
}

/** The stations folded: the cheapest, large; wide, the next few. */
@Composable
fun FuelTile(data: W) {
    val colors = AssistantTheme.colors
    val loc = locale()
    val stations = data.objects("stations")
    val best = stations.firstOrNull()
    val others = stations.drop(1).take(4)
    // Short of room, the price stays and the distance goes.
    val roomy = LocalTile.current.width > 416.dp
    WidgetTile(
        accent = colors.success,
        side = if (others.isEmpty()) null else ({
            TileCaption(data.o("destination")?.s("name") ?: stringResource(R.string.f_here))
            Column(verticalArrangement = Arrangement.spacedBy(3.2.dp)) {
                others.forEach { s ->
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.surface2.fade(60f)).padding(horizontal = 7.2.dp, vertical = 3.2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.2.dp),
                    ) {
                        val style = textStyle(0.74f).copy(fontFeatureSettings = "tnum")
                        Box(Modifier.size(8.dp).clip(CircleShape).background(brandColor(s.s("network")) ?: colors.fgSubtle))
                        T(s.s("name") ?: "", style = style.copy(fontWeight = FontWeight(600)), color = colors.fg, truncate = true, modifier = Modifier.weight(1f, fill = !roomy))
                        if (roomy) T(where(data, s), Modifier.weight(1f), style = textStyle(0.68f), color = colors.fgSubtle, truncate = true)
                        T(fmtPrice(s.n("price") ?: 0.0, loc), style = style.copy(fontWeight = FontWeight(650)), color = colors.fg, maxLines = 1)
                    }
                }
            }
        }),
    ) {
        TileLabel(fuelName(data), Lucide.Fuel)
        if (best == null) {
            TileFoot { FootLine(stringResource(R.string.f_none), lines = 2) }
            return@WidgetTile
        }
        androidx.compose.material3.Text(
            buildAnnotatedString {
                append(fmtPrice(best.n("price") ?: 0.0, loc))
                withStyle(SpanStyle(fontSize = 0.4.em, fontWeight = FontWeight(500), letterSpacing = 0.em, color = colors.fgSubtle)) { append(" lei") }
            },
            style = tileHero(),
            color = colors.fg,
            maxLines = 1,
        )
        BrandName(best, Modifier.fillMaxWidth(), textStyle(0.78f))
        TileFoot {
            FootLine(where(data, best))
            FootLine(stringResource(R.string.f_stations, (data.n("total")?.toInt() ?: stations.size).toString()))
        }
    }
}
