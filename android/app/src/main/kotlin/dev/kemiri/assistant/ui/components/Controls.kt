package dev.kemiri.assistant.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.textStyle

/**
 * A pressable surface that takes the web's hover look while pressed:
 * `--surface-2` behind, `--fg` in front, easing in over 150 ms.
 */
@Composable
fun Pressable(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(8.dp),
    enabled: Boolean = true,
    color: Color = AssistantTheme.colors.fgSubtle,
    activeColor: Color = AssistantTheme.colors.fg,
    background: Color = Color.Transparent,
    activeBackground: Color = AssistantTheme.colors.surface2,
    selected: Boolean = false,
    label: String? = null,
    haptic: Boolean = false,
    contentAlignment: Alignment = Alignment.Center,
    content: @Composable () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val on = (pressed || selected) && enabled
    val bg by animateColorAsState(if (on) activeBackground else background, tween(150), label = "bg")
    val fg by animateColorAsState(if (pressed && enabled) activeColor else color, tween(150), label = "fg")
    val haptics = LocalHapticFeedback.current
    Box(
        modifier
            .clip(shape)
            .background(bg)
            .clickable(interaction, indication = null, enabled = enabled, role = Role.Button) {
                if (haptic) haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
                onClick()
            }
            .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
            .alpha(if (enabled) 1f else 0.5f),
        contentAlignment = contentAlignment,
    ) {
        CompositionLocalProvider(LocalContentColor provides fg) { content() }
    }
}

/** `.icon-btn`: a 28 dp (or [size]) square with an 8 dp radius around a subtle icon. */
@Composable
fun IconButton(
    icon: LucideIcon,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 28.dp,
    iconSize: Dp = 16.dp,
    enabled: Boolean = true,
    tint: Color = AssistantTheme.colors.fgSubtle,
) {
    Pressable(onClick, modifier.size(size), enabled = enabled, color = tint, label = label) {
        Icon(icon, size = iconSize)
    }
}

/** `.chip`: a 32 dp pill with a small icon and 13 sp medium text in `--fg-muted`. */
@Composable
fun Chip(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 32.dp,
    padding: PaddingValues = PaddingValues(horizontal = 10.dp),
    enabled: Boolean = true,
    color: Color = AssistantTheme.colors.fgMuted,
    background: Color = Color.Transparent,
    label: String? = null,
    content: @Composable RowScope.() -> Unit,
) {
    Pressable(
        onClick,
        modifier.height(height).defaultMinSize(minWidth = height),
        shape = CircleShape,
        enabled = enabled,
        color = color,
        background = background,
        label = label,
    ) {
        CompositionLocalProvider(LocalTextStyle provides textStyle(0.8125f, 1.25f / 0.8125f, weight = 500)) {
            Row(
                Modifier.padding(padding),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
                content = content,
            )
        }
    }
}

/** A round button, e.g. send and stop in the composer. */
@Composable
fun RoundButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 36.dp,
    enabled: Boolean = true,
    label: String,
    content: @Composable () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val haptics = LocalHapticFeedback.current
    Box(
        modifier
            .pressScale(interaction)
            .size(size)
            .clip(CircleShape)
            .clickable(interaction, indication = null, enabled = enabled, role = Role.Button) {
                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                onClick()
            }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { content() }
}
