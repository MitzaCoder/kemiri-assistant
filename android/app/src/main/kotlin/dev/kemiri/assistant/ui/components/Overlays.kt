package dev.kemiri.assistant.ui.components

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * A layer above the screens for sheets, dialogs and toasts, like the web's
 * portal. Everything here draws in the app's window, so its glass can blur
 * the screen below (Material's sheets and dialogs open windows of their own).
 */
@Stable
class Overlays {
    internal val entries = mutableStateListOf<Pair<String, @Composable () -> Unit>>()

    fun set(key: String, content: @Composable () -> Unit) {
        val i = entries.indexOfFirst { it.first == key }
        if (i >= 0) entries[i] = key to content else entries.add(key to content)
    }

    fun remove(key: String) {
        entries.removeAll { it.first == key }
    }
}

val LocalOverlays = staticCompositionLocalOf { Overlays() }

@Composable
fun OverlayHost(overlays: Overlays, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize()) {
        for ((key, content) in overlays.entries) {
            androidx.compose.runtime.key(key) { content() }
        }
    }
}

/** Shows [content] in the overlay layer for as long as this is composed. */
@Composable
fun Overlay(content: @Composable () -> Unit) {
    val overlays = LocalOverlays.current
    val key = remember { UUID.randomUUID().toString() }
    val latest by rememberUpdatedState(content)
    DisposableEffect(key) {
        overlays.set(key) { latest() }
        onDispose { overlays.remove(key) }
    }
}

/** The dimmed backdrop under sheets and dialogs: black at 40%, tap to close. */
@Composable
fun BoxScope.Scrim(visible: MutableTransitionState<Boolean>, alpha: Float = 0.4f, onClick: () -> Unit) {
    AnimatedVisibility(visible, enter = fadeIn(tween(150)), exit = fadeOut(tween(150)), modifier = Modifier.matchParentSize()) {
        Box(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = alpha))
                .clickable(remember { MutableInteractionSource() }, indication = null, onClick = onClick),
        )
    }
}

/**
 * The web Menu's phone form: a glass bottom sheet with a handle and an
 * optional title, sliding up over a dimmed screen. It follows the finger
 * when dragged down, closes past a third of its height or on a flick, and
 * shrinks with the predictive back gesture.
 */
@Composable
fun Sheet(open: Boolean, onDismiss: () -> Unit, title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val scrim = remember { MutableTransitionState(false) }
    val visible = remember { MutableTransitionState(false) }
    scrim.targetState = open
    visible.targetState = open
    if (!open && visible.isIdle && !visible.currentState && scrim.isIdle && !scrim.currentState) return
    val dismiss by rememberUpdatedState(onDismiss)
    Overlay {
        val density = LocalDensity.current
        val offset = remember { Animatable(0f) }
        val backProgress = remember { Animatable(0f) }
        val scope = rememberCoroutineScope()
        LaunchedEffect(open) { if (open) { offset.snapTo(0f); backProgress.snapTo(0f) } }
        var height = 0f
        if (open) {
            PredictiveBackHandler { progress ->
                try {
                    progress.collect { backProgress.snapTo(it.progress) }
                    dismiss()
                } catch (e: CancellationException) {
                    backProgress.animateTo(0f)
                }
            }
        }
        Box(Modifier.fillMaxSize().zIndex(10f)) {
            Scrim(scrim) { dismiss() }
            AnimatedVisibility(
                visible,
                enter = slideInVertically(spring(dampingRatio = 0.86f, stiffness = Spring.StiffnessMediumLow)) { it } + fadeIn(tween(120)),
                exit = slideOutVertically(tween(220)) { it } + fadeOut(tween(200)),
                modifier = Modifier.align(Alignment.BottomCenter),
            ) {
                val maxHeight = (windowHeightDp() * 0.8f).dp
                val shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
                Column(
                    Modifier
                        .graphicsLayer {
                            translationY = offset.value
                            val shrink = 1f - 0.08f * backProgress.value
                            scaleX = shrink
                            scaleY = shrink
                            transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0.5f, 1f)
                            height = size.height
                        }
                        .fillMaxWidth()
                        .heightIn(max = maxHeight)
                        .shadowLg(shape)
                        .glass(shape)
                        .hairline(shape)
                        .draggable(
                            rememberDraggableState { delta -> scope.launch { offset.snapTo((offset.value + delta).coerceAtLeast(0f)) } },
                            Orientation.Vertical,
                            onDragStopped = { velocity ->
                                if (offset.value > height / 3 || velocity > with(density) { 800.dp.toPx() }) dismiss()
                                else offset.animateTo(0f, spring(dampingRatio = Spring.DampingRatioMediumBouncy))
                            },
                        )
                        .windowInsetsPadding(WindowInsets.navigationBars)
                        .imePadding(),
                ) {
                    Box(
                        Modifier.padding(top = 10.dp, bottom = 4.dp).align(Alignment.CenterHorizontally)
                            .size(40.dp, 4.dp).clip(CircleShape).background(AssistantTheme.colors.borderStrong),
                    )
                    if (title != null) {
                        T(title, Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 8.dp), style = Text.sm.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold))
                    }
                    CompositionLocalProvider { content() }
                }
            }
        }
    }
}
