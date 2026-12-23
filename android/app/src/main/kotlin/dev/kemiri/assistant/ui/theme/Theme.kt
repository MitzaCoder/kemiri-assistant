package dev.kemiri.assistant.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp

/**
 * The web app's design tokens (`web/src/routes/layout.css`), so
 * both apps look the same: a violet-tinted neutral scale, four accents and
 * the gradient running through them.
 */
@Immutable
data class AssistantColors(
    val dark: Boolean,
    val bg: Color,
    /** Glass surfaces: `bg` at 80%, over a blur of what is behind. */
    val bgElev: Color,
    val surface: Color,
    val surface2: Color,
    val border: Color,
    val borderStrong: Color,
    val fg: Color,
    val fgMuted: Color,
    val fgSubtle: Color,
    val userBubbleFrom: Color,
    val userBubbleTo: Color,
    val userBorder: Color,
    val ring: Color,
    val danger: Color,
    val success: Color,
    val warning: Color,
    /** The color of `--shadow-lg`'s large, soft layer. */
    val shadow: Color,
    /** Links in markdown: `accent2`, lighter in the dark. */
    val link: Color,
) {
    val accent1 get() = Accent1
    val accent2 get() = Accent2
    val accent3 get() = Accent3
    val accent4 get() = Accent4

    /** `--grad`: cyan, indigo, fuchsia, orange. */
    val gradStops get() = GradStops

    fun grad(angle: Float = 120f): Brush = cssLinearGradient(angle, *GradStops)

    fun userBubble(): Brush = cssLinearGradient(135f, 0f to userBubbleFrom, 1f to userBubbleTo)
}

val Accent1 = Color(0xFF22D3EE)
val Accent2 = Color(0xFF6366F1)
val Accent3 = Color(0xFFD946EF)
val Accent4 = Color(0xFFFB923C)

val GradStops = arrayOf(0f to Accent1, 0.4f to Accent2, 0.75f to Accent3, 1f to Accent4)

val LightColors = AssistantColors(
    dark = false,
    bg = Color(0xFFFBFAFF),
    bgElev = Color(0xCCFFFFFF),
    surface = Color(0xFFF3F1FB),
    surface2 = Color(0xFFEAE7F6),
    border = Color(0xFFE3DFF0),
    borderStrong = Color(0xFFD2CCE6),
    fg = Color(0xFF1A1830),
    fgMuted = Color(0xFF5D5A78),
    fgSubtle = Color(0xFF8C89A6),
    userBubbleFrom = Color(0xFFEEF2FF),
    userBubbleTo = Color(0xFFFAE8FF),
    userBorder = Color(0xFFDDD6FE),
    ring = Color(0xFF8B5CF6),
    danger = Color(0xFFE11D48),
    success = Color(0xFF059669),
    warning = Color(0xFFD97706),
    shadow = Color(76, 29, 149).copy(alpha = 0.25f),
    link = Accent2,
)

val DarkColors = AssistantColors(
    dark = true,
    bg = Color(0xFF09090F),
    bgElev = Color(0xCC13121D),
    surface = Color(0xFF15141F),
    surface2 = Color(0xFF1D1B2B),
    border = Color(0xFF262437),
    borderStrong = Color(0xFF34314B),
    fg = Color(0xFFECEBF5),
    fgMuted = Color(0xFFA3A0BD),
    fgSubtle = Color(0xFF6E6B88),
    userBubbleFrom = Color(0xFF1E1B4B),
    userBubbleTo = Color(0xFF3B0F4A),
    userBorder = Color(0xFF3F3470),
    ring = Color(0xFFA78BFA),
    danger = Color(0xFFFB7185),
    success = Color(0xFF34D399),
    warning = Color(0xFFFBBF24),
    shadow = Color.Black.copy(alpha = 0.7f),
    link = Color(0xFFA5B4FC),
)

/** `color-mix(in oklab, this p%, other)`; Compose's `lerp` works in Oklab too. */
fun Color.mix(other: Color, percent: Float): Color = lerp(other, this, percent / 100f)

/** `color-mix(in oklab, this p%, transparent)`. */
fun Color.fade(percent: Float): Color = copy(alpha = alpha * percent / 100f)

val LocalAssistantColors = staticCompositionLocalOf { LightColors }

object AssistantTheme {
    val colors: AssistantColors
        @Composable @ReadOnlyComposable get() = LocalAssistantColors.current
}

@Composable
fun WithAssistantTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (darkTheme) DarkColors else LightColors
    // Material components (text fields, ripples, sliders) take the same tokens.
    val scheme = if (darkTheme) {
        darkColorScheme(
            primary = Accent2, onPrimary = Color.White, secondary = Accent3, tertiary = Accent1,
            background = colors.bg, onBackground = colors.fg, surface = colors.bg, onSurface = colors.fg,
            surfaceVariant = colors.surface, onSurfaceVariant = colors.fgMuted,
            surfaceContainer = colors.surface, surfaceContainerHigh = colors.surface2,
            outline = colors.border, outlineVariant = colors.border, error = colors.danger,
        )
    } else {
        lightColorScheme(
            primary = Accent2, onPrimary = Color.White, secondary = Accent3, tertiary = Accent1,
            background = colors.bg, onBackground = colors.fg, surface = colors.bg, onSurface = colors.fg,
            surfaceVariant = colors.surface, onSurfaceVariant = colors.fgMuted,
            surfaceContainer = colors.surface, surfaceContainerHigh = colors.surface2,
            outline = colors.border, outlineVariant = colors.border, error = colors.danger,
        )
    }
    CompositionLocalProvider(
        LocalAssistantColors provides colors,
        // `::selection`: indigo at 30%.
        LocalTextSelectionColors provides TextSelectionColors(Accent2, Accent2.fade(30f)),
    ) {
        MaterialTheme(colorScheme = scheme, typography = AssistantTypography, content = content)
    }
}
