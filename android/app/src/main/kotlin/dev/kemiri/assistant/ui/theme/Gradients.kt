package dev.kemiri.assistant.ui.theme

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.RadialGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * CSS `linear-gradient(<angle>deg, …)`: 0° points up, 90° right, and the
 * gradient line is long enough that the corners get the end colors.
 */
fun cssLinearGradient(angle: Float, vararg stops: Pair<Float, Color>): Brush =
    CssLinearGradient(angle, stops.map { it.first }, stops.map { it.second })

private class CssLinearGradient(
    private val angle: Float,
    private val offsets: List<Float>,
    private val colors: List<Color>,
) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val rad = angle * PI / 180
        val dx = sin(rad).toFloat()
        val dy = -cos(rad).toFloat()
        val half = (abs(size.width * dx) + abs(size.height * dy)) / 2
        val center = Offset(size.width / 2, size.height / 2)
        return LinearGradientShader(
            from = center - Offset(dx, dy) * half,
            to = center + Offset(dx, dy) * half,
            colors = colors,
            colorStops = offsets,
        )
    }

    override fun equals(other: Any?) =
        other is CssLinearGradient && other.angle == angle && other.offsets == offsets && other.colors == colors

    override fun hashCode() = (angle.hashCode() * 31 + offsets.hashCode()) * 31 + colors.hashCode()
}

/**
 * CSS `radial-gradient(<rx>% <ry>% at <x>% <y>%, …)`: an ellipse sized and
 * placed relative to the box, e.g. the tint in the corner of widget cards.
 */
fun cssRadialGradient(
    radiusX: Float,
    radiusY: Float,
    atX: Float,
    atY: Float,
    vararg stops: Pair<Float, Color>,
): Brush = CssRadialGradient(radiusX, radiusY, atX, atY, stops.map { it.first }, stops.map { it.second })

private class CssRadialGradient(
    private val rx: Float,
    private val ry: Float,
    private val x: Float,
    private val y: Float,
    private val offsets: List<Float>,
    private val colors: List<Color>,
) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val radiusX = size.width * rx
        val radiusY = size.height * ry
        val center = Offset(size.width * x, size.height * y)
        return RadialGradientShader(center, radiusX, colors, offsets, TileMode.Clamp).also { shader ->
            // Stretch the circle vertically into the ellipse, around its center.
            if (radiusX > 0f && radiusY != radiusX) {
                val matrix = android.graphics.Matrix()
                matrix.setScale(1f, radiusY / radiusX, center.x, center.y)
                shader.setLocalMatrix(matrix)
            }
        }
    }

    override fun equals(other: Any?) =
        other is CssRadialGradient && other.rx == rx && other.ry == ry && other.x == x && other.y == y &&
            other.offsets == offsets && other.colors == colors

    override fun hashCode() = listOf(rx, ry, x, y, offsets, colors).hashCode()
}
