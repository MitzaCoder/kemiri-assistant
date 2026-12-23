package dev.kemiri.assistant.ui.widgets

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.offset
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.theme.Accent2
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.cssRadialGradient
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.util.Locale
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// ------------------------------------------------------------------- data

/**
 * Card data as the CLIs print it. Like the web, cards validate nothing:
 * the CLI owns the shape, and a missing field just leaves a gap.
 */
typealias W = JsonObject

fun W.s(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
fun W.n(key: String): Double? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull }?.doubleOrNull
fun W.b(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
fun W.o(key: String): W? = this[key] as? JsonObject
fun W.a(key: String): List<JsonElement> = (this[key] as? JsonArray) ?: emptyList()
fun W.objects(key: String): List<W> = a(key).filterIsInstance<JsonObject>()
fun W.strings(key: String): List<String> = a(key).mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
fun W.has(key: String) = this[key] != null && this[key] !is JsonNull
val W.type get() = s("type") ?: ""

/** The UI language, for dates and numbers (the web's `getLocale()`). */
@Composable
@ReadOnlyComposable
fun locale(): Locale = LocalConfiguration.current.locales[0]

// ------------------------------------------------------------------ frames

/** CSS px → dp, rem → dp. */
val Float.rem get() = (this * 16).dp

/** `.widget-card`: rounded 24, a hairline, an indigo tint in the top-right corner, a violet shadow. */
@Composable
fun Modifier.widgetCard(): Modifier {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(24.dp)
    return dropShadow(shape, Shadow(radius = 32.dp, spread = (-20).dp, offset = DpOffset(0.dp, 12.dp), color = Color(76, 29, 149).copy(alpha = 0.35f)))
        .clip(shape)
        .background(colors.surface)
        .background(cssRadialGradient(1.2f, 0.8f, 1f, 0f, 0f to Accent2.fade(7f), 0.6f to Color.Transparent))
        .border(1.dp, colors.border, shape)
}

/** `.widget-icon`: a 28 dp rounded square tinted with [tint]. */
@Composable
fun WidgetIcon(icon: LucideIcon, tint: Color = AssistantTheme.colors.accent2) {
    Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.6.dp)).background(tint.fade(13f)), contentAlignment = Alignment.Center) {
        Icon(icon, size = 14.dp, tint = tint)
    }
}

/** `.badge`, or `.badge.official` in green. */
@Composable
fun Badge(text: String, icon: LucideIcon? = null, official: Boolean = false) {
    val colors = AssistantTheme.colors
    val fg = if (official) colors.success else colors.fgMuted
    val bg = if (official) colors.success.fade(10f) else colors.surface2
    val border = if (official) colors.success.fade(25f) else colors.border
    Row(
        Modifier.height(24.dp).clip(CircleShape).background(bg).border(1.dp, border, CircleShape).padding(horizontal = 8.8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.8.dp),
    ) {
        if (icon != null) Icon(icon, size = 12.dp, tint = fg)
        T(text, style = textStyle(0.68f, weight = 600), color = fg, truncate = true)
    }
}

/** A card's header: icon, title and subtitle, and something on the right. */
@Composable
fun CardHeader(
    icon: @Composable () -> Unit,
    title: @Composable () -> Unit,
    subtitle: String?,
    modifier: Modifier = Modifier,
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            icon()
            Column(Modifier.weight(1f, fill = false)) {
                CompositionLocalProvider(LocalTextStyle provides textStyle(0.875f, 1.25f / 0.875f, weight = 600)) { title() }
                if (subtitle != null) T(subtitle, style = textStyle(0.75f, 1f / 0.75f), color = AssistantTheme.colors.fgSubtle, truncate = true)
            }
        }
        trailing()
    }
}

// -------------------------------------------------------------------- tiles

/** How a tile lays itself out: by its own width, as its CSS container query does. */
data class TileSize(val width: Dp) {
    /** `@container tile (min-width: 18rem)`: a side column. */
    val wide get() = width >= 288.dp
}

val LocalTile = compositionLocalOf { TileSize(160.dp) }

/** What a tile's text is drawn on: the surface, or a scene or board (light ink). */
data class TileInk(val label: Color, val foot: Color, val caption: Color, val divider: Color)

val LocalTileInk = compositionLocalOf<TileInk?> { null }

/**
 * `.widget-tile`: a label, one big value and a line or two under it; from
 * 18rem wide, a side column with what the width has room for. [background]
 * replaces the surface and corner tint (scenes, the board, alerts).
 */
@Composable
fun WidgetTile(
    modifier: Modifier = Modifier,
    accent: Color = AssistantTheme.colors.accent2,
    background: Brush? = null,
    border: Color = AssistantTheme.colors.border,
    shadow: Color = Color(76, 29, 149).copy(alpha = 0.4f),
    ink: TileInk? = null,
    /** Drawn inside the tile's rounded clip, e.g. the board's scanlines. */
    overlay: Modifier = Modifier,
    side: (@Composable ColumnScope.() -> Unit)? = null,
    main: @Composable ColumnScope.() -> Unit,
) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(20.dp)
    val wide = LocalTile.current.wide && side != null
    Box(
        modifier
            .fillMaxHeight()
            .heightIn(min = 140.dp)
            .dropShadow(shape, Shadow(radius = 26.dp, spread = (-20).dp, offset = DpOffset(0.dp, 10.dp), color = shadow))
            .clip(shape)
            .then(
                if (background != null) Modifier.background(background)
                else Modifier.background(colors.surface).background(cssRadialGradient(1.2f, 0.8f, 1f, 0f, 0f to accent.fade(8f), 0.6f to Color.Transparent)),
            )
            .then(overlay)
            .border(1.dp, border, shape)
            .padding(start = 12.8.dp, end = 12.8.dp, top = 11.2.dp, bottom = 12.dp),
    ) {
        CompositionLocalProvider(LocalTileInk provides ink, LocalTileAccent provides accent) {
            if (wide) {
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(14.4.dp)) {
                    Column(Modifier.width(140.dp).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(4.8.dp), content = main)
                    // border-left: 1px of currentColor at 10%.
                    Box(Modifier.width(1.dp).fillMaxHeight().background(ink?.divider ?: colors.fg.fade(10f)))
                    Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(5.6.dp), content = side!!)
                }
            } else {
                Column(Modifier.fillMaxWidth().fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(4.8.dp), content = main)
            }
        }
    }
}

val LocalTileAccent = compositionLocalOf { Accent2 }

/** `.tile-label`: a small icon in the accent and a truncated label, clear of the expand icon. */
@Composable
fun TileLabel(text: String, icon: LucideIcon?, modifier: Modifier = Modifier, trailing: @Composable RowScope.() -> Unit = {}) {
    val ink = LocalTileInk.current
    Row(
        modifier.fillMaxWidth().padding(end = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.6.dp),
    ) {
        if (icon != null) Icon(icon, size = 12.8.dp, tint = ink?.label ?: LocalTileAccent.current)
        T(text, Modifier.weight(1f, fill = false), style = textStyle(0.72f, 1.25f, weight = 600), color = ink?.label ?: AssistantTheme.colors.fgMuted, truncate = true)
        trailing()
    }
}

/** `.tile-hero`: 2rem, light, tight. */
fun tileHero(weight: Int = 300) = textStyle(2f, 1f, weight = weight, letterSpacing = -0.035f).copy(fontFeatureSettings = "cv11, ss01, ss03, tnum")

/** `.tile-foot`: pushed to the bottom, 0.7rem subtle lines. */
@Composable
fun ColumnScope.TileFoot(content: @Composable ColumnScope.() -> Unit) {
    Spacer(Modifier.weight(1f))
    val color = LocalTileInk.current?.foot ?: AssistantTheme.colors.fgSubtle
    CompositionLocalProvider(LocalContentColor provides color, LocalTextStyle provides textStyle(0.7f, 1.35f)) {
        Column(content = content)
    }
}

/** A line in a tile foot; [lines] 2 for `.clamp`. */
@Composable
fun FootLine(text: String, modifier: Modifier = Modifier, lines: Int = 1, color: Color = Color.Unspecified, style: TextStyle = LocalTextStyle.current) {
    T(text, modifier, style = style, color = if (color == Color.Unspecified) LocalContentColor.current else color, maxLines = lines)
}

/** `.tile-caption`: tiny uppercase, clear of the expand icon. */
@Composable
fun TileCaption(text: String) {
    T(
        text.uppercase(locale()),
        Modifier.padding(end = 22.4.dp),
        style = textStyle(0.62f, weight = 700, letterSpacing = 0.05f),
        color = LocalTileInk.current?.caption ?: AssistantTheme.colors.fgSubtle,
        truncate = true,
    )
}

// ------------------------------------------------------------------ layouts

/**
 * `.tile-fit`: one row of equal columns, as many as fit at [min] each,
 * stretched to fill; the rest are left out, as CSS wraps them out of sight.
 */
@Composable
fun FitRow(min: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Layout(content, modifier) { measurables, constraints ->
        val width = constraints.maxWidth
        val columns = max(1, min(measurables.size, floor(width / min.toPx()).toInt()))
        val cell = if (columns == 0) 0 else width / columns
        val placeables = measurables.take(columns).map { it.measure(Constraints.fixedWidth(cell)) }
        val height = placeables.maxOfOrNull { it.height } ?: 0
        layout(width, height) { placeables.forEachIndexed { i, p -> p.place(i * cell, 0) } }
    }
}

/**
 * `grid-template-columns: repeat(auto-fit, minmax(min, 1fr))`: as many
 * equal columns as fit, rows of equal height.
 */
@Composable
fun AutoGrid(width: Dp, min: Dp, gap: Dp, count: Int, modifier: Modifier = Modifier, cell: @Composable (Int, Modifier) -> Unit) {
    if (count == 0) return
    val columns = max(1, min(count, floor(((width + gap) / (min + gap)).toDouble()).toInt()))
    Column(modifier, verticalArrangement = Arrangement.spacedBy(gap)) {
        for (row in 0 until count step columns) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (i in row until minOf(row + columns, count)) cell(i, Modifier.weight(1f).fillMaxHeight())
                // Tracks stay even in a short last row.
                repeat(columns - (minOf(row + columns, count) - row)) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** CSS margins in dp, negative ones included (they pull the box's neighbours closer). */
fun Modifier.margins(start: Int = 0, top: Int = 0, end: Int = 0, bottom: Int = 0) = layout { measurable, constraints ->
    val h = (start + end).dp.roundToPx()
    val v = (top + bottom).dp.roundToPx()
    val placeable = measurable.measure(constraints.offset(-h.coerceAtLeast(0), -v.coerceAtLeast(0)))
    layout((placeable.width + h).coerceAtLeast(0), (placeable.height + v).coerceAtLeast(0)) {
        placeable.place(start.dp.roundToPx(), top.dp.roundToPx())
    }
}
