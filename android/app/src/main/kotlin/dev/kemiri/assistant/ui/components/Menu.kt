package dev.kemiri.assistant.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import dev.kemiri.assistant.ui.theme.AssistantTheme
import kotlin.math.roundToInt

/**
 * The web's `Menu`: a bottom sheet on phones, a popover above the trigger
 * (or [below] it) on wider screens (from 640 dp). [trigger] gets a function
 * that toggles it.
 */
@Composable
fun Menu(
    open: Boolean,
    onOpenChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
    width: Dp = 320.dp,
    alignEnd: Boolean = false,
    below: Boolean = false,
    trigger: @Composable (toggle: () -> Unit) -> Unit,
    content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
) {
    var anchor by remember { mutableStateOf(Rect.Zero) }
    val close = { onOpenChange(false) }
    Box(modifier.onGloballyPositioned { anchor = it.boundsInRoot() }) {
        trigger { onOpenChange(!open) }
    }
    val narrow = windowWidthDp() < 640
    if (narrow) {
        Sheet(open, close, title) { content(close) }
        return
    }
    val visible = remember { MutableTransitionState(false) }
    visible.targetState = open
    if (!open && visible.isIdle && !visible.currentState) return
    Overlay {
        if (open) BackHandler { close() }
        val density = LocalDensity.current
        BoxWithConstraints(Modifier.fillMaxSize().zIndex(10f)) {
            // Taps outside close it, as on the web.
            if (open) {
                Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, indication = null, onClick = close))
            }
            val w = with(density) { width.toPx() }
            val x = if (alignEnd) anchor.right - w else anchor.left
            val maxHeight = minOf(512.dp, maxHeight * 0.7f)
            val slide = with(density) { (if (below) -6 else 6).dp.roundToPx() }
            val gap = with(density) { 8.dp.toPx() }
            AnimatedVisibility(
                visible,
                enter = fadeIn(tween(160)) + slideInVertically(tween(160)) { slide },
                exit = fadeOut(tween(160)) + slideOutVertically(tween(160)) { slide },
            ) {
                val shape = RoundedCornerShape(16.dp)
                var height by remember { mutableIntStateOf(0) }
                Column(
                    Modifier
                        .offset { IntOffset(x.roundToInt().coerceAtLeast(8), (if (below) anchor.bottom + gap else anchor.top - gap - height).roundToInt()) }
                        .onGloballyPositioned { height = it.size.height }
                        .width(width)
                        .heightIn(max = maxHeight)
                        .shadowLg(shape)
                        .background(AssistantTheme.colors.bg, shape)
                        .hairline(shape)
                        .clickable(remember { MutableInteractionSource() }, indication = null) {},
                ) { content(close) }
            }
        }
    }
}
