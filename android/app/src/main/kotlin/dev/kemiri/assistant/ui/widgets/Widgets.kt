package dev.kemiri.assistant.ui.widgets

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.artifacts.ArtifactChatCard
import dev.kemiri.assistant.ui.components.RiseEasing
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.pressScale
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.fuel.FuelStationsCard
import dev.kemiri.assistant.ui.widgets.fuel.FuelTile
import dev.kemiri.assistant.ui.widgets.train.BoardTile
import dev.kemiri.assistant.ui.widgets.train.JourneysTile
import dev.kemiri.assistant.ui.widgets.train.SeatsTile
import dev.kemiri.assistant.ui.widgets.image.ImageCard
import dev.kemiri.assistant.ui.widgets.image.ImageTile
import dev.kemiri.assistant.ui.widgets.train.PaymentTile
import dev.kemiri.assistant.ui.widgets.train.TicketTile
import dev.kemiri.assistant.ui.widgets.train.TimetableTile
import dev.kemiri.assistant.ui.widgets.train.TrainBoardCard
import dev.kemiri.assistant.ui.widgets.train.TrainJourneysCard
import dev.kemiri.assistant.ui.widgets.train.TrainPaymentCard
import dev.kemiri.assistant.ui.widgets.train.TrainSeatsCard
import dev.kemiri.assistant.ui.widgets.train.TrainTicketCard
import dev.kemiri.assistant.ui.widgets.train.TrainTimetableCard
import dev.kemiri.assistant.ui.widgets.weather.AlertsTile
import dev.kemiri.assistant.ui.widgets.weather.ComfortTile
import dev.kemiri.assistant.ui.widgets.weather.ForecastTile
import dev.kemiri.assistant.ui.widgets.weather.NowTile
import dev.kemiri.assistant.ui.widgets.weather.UvTile
import dev.kemiri.assistant.ui.widgets.weather.WeatherAlertsCard
import dev.kemiri.assistant.ui.widgets.weather.WeatherComfortCard
import dev.kemiri.assistant.ui.widgets.weather.WeatherForecastCard
import dev.kemiri.assistant.ui.widgets.weather.WeatherNowCard
import dev.kemiri.assistant.ui.widgets.weather.WeatherUvCard
import kotlin.math.ceil
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A card type's two faces: the card, and the tile it folds into. */
class Face(val card: @Composable (W) -> Unit, val tile: @Composable (W) -> Unit, val lightInk: Boolean = false)

/** The cards the app draws, by type (`WIDGET_TYPES` in `src/lib/widgets/protocol.ts`). */
val REGISTRY: Map<String, Face> = mapOf(
    "weather.now" to Face({ WeatherNowCard(it) }, { NowTile(it) }, lightInk = true),
    "weather.forecast" to Face({ WeatherForecastCard(it) }, { ForecastTile(it) }),
    "weather.alerts" to Face({ WeatherAlertsCard(it) }, { AlertsTile(it) }),
    "weather.uv" to Face({ WeatherUvCard(it) }, { UvTile(it) }),
    "weather.comfort" to Face({ WeatherComfortCard(it) }, { ComfortTile(it) }),
    "train.journeys" to Face({ TrainJourneysCard(it) }, { JourneysTile(it) }),
    "train.board" to Face({ TrainBoardCard(it) }, { BoardTile(it) }, lightInk = true),
    "train.timetable" to Face({ TrainTimetableCard(it) }, { TimetableTile(it) }),
    "train.seats" to Face({ TrainSeatsCard(it) }, { SeatsTile(it) }),
    "train.ticket" to Face({ TrainTicketCard(it) }, { TicketTile(it) }),
    "train.payment" to Face({ TrainPaymentCard(it) }, { PaymentTile(it) }),
    "fuel.stations" to Face({ FuelStationsCard(it) }, { FuelTile(it) }),
    "image" to Face({ ImageCard(it) }, { ImageTile(it) }),
    "artifact" to Face({ ArtifactChatCard(it) }, { ArtifactChatCard(it) }),
)

private const val GAP = 10f

/** Tiles per row for a run of n, at most max: rows as even as they can be (5 → 3 + 2). */
private fun perRow(n: Int, max: Int) = ceil(n / ceil(n / max.toDouble())).toInt()

private sealed interface Line {
    data class Card(val index: Int) : Line
    data class Tiles(val indices: List<Int>) : Line
}

/** Unfolded cards take a row of their own; the tiles between them share rows evenly. */
private fun lines(open: List<Boolean>, columns: Int): List<Line> {
    val out = mutableListOf<Line>()
    var run = mutableListOf<Int>()
    fun flush() {
        if (run.isEmpty()) return
        run.chunked(perRow(run.size, columns)).forEach { out.add(Line.Tiles(it)) }
        run = mutableListOf()
    }
    open.forEachIndexed { i, isOpen ->
        if (isOpen) { flush(); out.add(Line.Card(i)) } else run.add(i)
    }
    flush()
    return out
}

/**
 * The cards a tool call produced (`Widgets.svelte`). Each folds into a
 * tile; tiles share each row, up to two on a phone and four at full width,
 * and unfold in place. Folding and unfolding morphs between the two faces:
 * each keeps its size, pinned top left, while its box grows or shrinks,
 * and the rest of the chat moves at once. [collapsed] only sets the start.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Widgets(widgets: List<W>, collapsed: Boolean, modifier: Modifier = Modifier) {
    val shown = remember(widgets) { widgets.filter { it.type in REGISTRY } }
    if (shown.isEmpty()) return
    var open by remember(shown) { mutableStateOf(List(shown.size) { !collapsed }) }
    val reveals = remember(shown) { List(shown.size) { Reveal() } }
    val group = remember { Reveal() }
    val margin = with(LocalDensity.current) { REVEAL_MARGIN.toPx() }
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current

    fun set(indices: List<Int>, value: Boolean, reveal: Reveal) {
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        open = open.mapIndexed { i, v -> if (i in indices) value else v }
        // After the morph, show what was folded or unfolded, top first.
        scope.launch {
            delay(380)
            reveal.show(margin)
        }
    }

    Column(modifier.padding(vertical = 12.dp).reveal(group)) {
        if (shown.size > 1) {
            val anyOpen = open.any { it }
            Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.End) {
                Chip(
                    { set(shown.indices.toList(), !anyOpen, group) },
                    height = 24.dp,
                    padding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.8.dp),
                    color = AssistantTheme.colors.fgSubtle,
                ) {
                    Icon(if (anyOpen) Lucide.ChevronsDownUp else Lucide.ChevronsUpDown, size = 14.dp)
                    T(stringResource(if (anyOpen) R.string.widgets_collapse_all else R.string.widgets_expand_all), style = textStyle(0.72f, weight = 600))
                }
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val width = maxWidth
            // The group is its own container: 29rem wide fits three tiles a row, 38rem four.
            val columns = when {
                width >= 608.dp -> 4
                width >= 464.dp -> 3
                else -> 2
            }
            SharedTransitionLayout {
                AnimatedContent(
                    open,
                    transitionSpec = { fadeIn(snap()) togetherWith fadeOut(snap()) using SizeTransform(clip = false) { _, _ -> snap() } },
                    contentAlignment = Alignment.TopStart,
                    label = "widgets",
                ) { state ->
                    CompositionLocalProvider(LocalWidgetScopes provides (this@SharedTransitionLayout to this@AnimatedContent)) {
                    // Only the face being shown takes the requester: one shared with the face on
                    // its way out loses a node halfway through a bringIntoView, and crashes.
                    fun revealed(i: Int) = if (state == open) Modifier.reveal(reveals[i]) else Modifier
                    Column(verticalArrangement = Arrangement.spacedBy(GAP.dp)) {
                        for (line in lines(state, columns)) {
                            when (line) {
                                is Line.Card -> {
                                    val i = line.index
                                    Item(i, Modifier.fillMaxWidth().then(revealed(i))) {
                                        OpenCard(shown[i]) { set(listOf(i), false, reveals[i]) }
                                    }
                                }
                                is Line.Tiles -> {
                                    val k = line.indices.size
                                    val tileWidth = (width - (GAP * (k - 1)).dp) / k
                                    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(GAP.dp)) {
                                        for (i in line.indices) {
                                            Item(i, Modifier.weight(1f).fillMaxHeight().then(revealed(i))) {
                                                Tile(shown[i], tileWidth) { set(listOf(i), true, reveals[i]) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    }
                }
            }
        }
    }
}

// Room kept around an item scrolled into view, clearing the handle above a card (`scroll-my-3`).
private val REVEAL_MARGIN = 12.dp

/** Scrolls an item into view, with a margin, once it knows its size. */
private class Reveal {
    val requester = BringIntoViewRequester()
    var size = IntSize.Zero

    suspend fun show(margin: Float) =
        requester.bringIntoView(Rect(0f, -margin, size.width.toFloat(), size.height + margin))
}

private fun Modifier.reveal(reveal: Reveal) =
    onSizeChanged { reveal.size = it }.bringIntoViewRequester(reveal.requester)

/** One card or tile, morphing between the two when folded or unfolded. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
private fun androidx.compose.animation.SharedTransitionScope.ItemIn(
    scope: androidx.compose.animation.AnimatedVisibilityScope,
    index: Int,
    modifier: Modifier,
    content: @Composable () -> Unit,
) {
    Box(
        modifier
            .rise("widget$index", delayMillis = index * 70)
            .sharedBounds(
                rememberSharedContentState("widget$index"),
                scope,
                // The old face gets out of the way early, so the two barely overlap.
                enter = fadeIn(tween(340, easing = RiseEasing)),
                exit = fadeOut(tween(160)),
                boundsTransform = { _, _ -> tween(340, easing = RiseEasing) },
                resizeMode = androidx.compose.animation.SharedTransitionScope.ResizeMode.scaleToBounds(ContentScale.None, Alignment.TopStart),
                clipInOverlayDuringTransition = OverlayClip(RoundedCornerShape(20.dp)),
            ),
    ) { content() }
}

// AnimatedContent's scope and the shared transition scope, for items built in helpers.
private val LocalWidgetScopes = androidx.compose.runtime.compositionLocalOf<Pair<androidx.compose.animation.SharedTransitionScope, androidx.compose.animation.AnimatedVisibilityScope>?> { null }

@Composable
private fun Item(index: Int, modifier: Modifier, content: @Composable () -> Unit) {
    val scopes = LocalWidgetScopes.current
    if (scopes == null) Box(modifier) { content() }
    else with(scopes.first) { ItemIn(scopes.second, index, modifier, content) }
}

/** An unfolded card, with a tab on its top edge that folds it. */
@Composable
private fun OpenCard(data: W, onFold: () -> Unit) {
    val colors = AssistantTheme.colors
    val label = stringResource(R.string.widget_collapse)
    Box {
        REGISTRY.getValue(data.type).card(data)
        val shape = CircleShape
        Box(
            Modifier.align(Alignment.TopCenter).offset(y = (-10).dp).size(40.dp, 20.dp)
                .dropShadow(shape, Shadow(radius = 8.dp, spread = (-3).dp, offset = DpOffset(0.dp, 2.dp), color = Color.Black.copy(alpha = 0.2f)))
                .clip(shape).background(colors.bg).border(1.dp, colors.border, shape)
                .clickable(onClickLabel = null, onClick = onFold)
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) { Icon(Lucide.ChevronUp, size = 14.dp, tint = colors.fgSubtle) }
    }
}

/** A folded card: presses in, and shows the expand icon in its corner. */
@Composable
private fun Tile(data: W, width: Dp, onUnfold: () -> Unit) {
    val face = REGISTRY.getValue(data.type)
    val interaction = remember { MutableInteractionSource() }
    Box(
        Modifier.fillMaxHeight().pressScale(interaction, 0.97f).clip(RoundedCornerShape(20.dp))
            .clickable(interaction, indication = null, onClickLabel = stringResource(R.string.widget_expand), onClick = onUnfold),
    ) {
        CompositionLocalProvider(LocalTile provides TileSize(width)) { face.tile(data) }
        val colors = AssistantTheme.colors
        Box(
            Modifier.align(Alignment.TopEnd).padding(9.6.dp).size(20.dp).clip(CircleShape)
                .background(if (face.lightInk) Color.White.copy(alpha = 0.16f) else colors.fg.fade(7f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Lucide.Maximize2, size = 12.dp, tint = if (face.lightInk) Color.White.copy(alpha = 0.85f) else colors.fgSubtle.copy(alpha = 0.8f))
        }
    }
}
