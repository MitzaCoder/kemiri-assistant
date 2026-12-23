package dev.kemiri.assistant.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** The web's `--animate-rise` curve: cubic-bezier(0.2, 0.8, 0.2, 1). */
val RiseEasing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/**
 * `animate-rise`: fade in while moving up 6 dp over 280 ms, once, when the
 * element first appears. Keyed so a message that scrolls away and back in
 * does not animate again.
 */
@Composable
fun Modifier.rise(key: Any? = Unit, delayMillis: Int = 0, distance: Float = 6f): Modifier {
    var done by rememberSaveable(key) { mutableStateOf(false) }
    val progress = remember(key) { Animatable(if (done) 1f else 0f) }
    LaunchedEffect(key) {
        if (done) return@LaunchedEffect
        if (delayMillis > 0) delay(delayMillis.toLong())
        progress.animateTo(1f, tween(280, easing = RiseEasing))
        done = true
    }
    return graphicsLayer {
        alpha = progress.value
        translationY = (1f - progress.value) * distance.dp.toPx()
    }
}

/** A springy press: `active:scale-95` on the web, with overshoot on release. */
@Composable
fun Modifier.pressScale(interaction: InteractionSource, pressed: Float = 0.95f): Modifier {
    val isPressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (isPressed) pressed else 1f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMedium),
        label = "press",
    )
    return graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}
