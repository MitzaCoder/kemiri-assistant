package dev.kemiri.assistant.ui.markdown

import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.theme.AssistantColors
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * A GFM table as `.md .md-table` draws it: rounded and bordered, scrolling
 * sideways when too wide, the header on `--surface`, rows split by
 * hairlines. Columns are sized like a browser's `width: 100%` table:
 * content-wide when it fits, stretched to fill, never below their minimum.
 */
@Composable
fun MdTable(table: Block.Table, style: TextStyle, colors: AssistantColors, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(14.dp)
    val cell = style.copy(fontSize = style.fontSize * 0.9f, fontFeatureSettings = "tnum")
    val padding = Modifier.padding(horizontal = (cell.fontSize.value * 0.9f).dp, vertical = (cell.fontSize.value * 0.55f).dp)
    val columns = max(table.header.size, table.rows.maxOfOrNull { it.size } ?: 0)
    BoxWithConstraints(modifier.clip(shape).border(1.dp, colors.border, shape)) {
        val available = maxWidth
        Box(Modifier.horizontalScroll(rememberScrollState())) {
            TableLayout(columns, available, colors) {
                for (c in 0 until columns) {
                    MdText(
                        table.header.getOrNull(c) ?: emptyList(),
                        cell.copy(fontWeight = FontWeight(600), textAlign = align(table.aligns.getOrNull(c))),
                        colors,
                        padding,
                        maxLines = 1,
                    )
                }
                for (row in table.rows) for (c in 0 until columns) {
                    MdText(row.getOrNull(c) ?: emptyList(), cell.copy(textAlign = align(table.aligns.getOrNull(c))), colors, padding)
                }
            }
        }
    }
}

private fun align(a: Align?) = when (a) {
    Align.Center -> TextAlign.Center
    Align.End -> TextAlign.End
    else -> TextAlign.Start
}

/** Row edges from the last measure, for drawing. */
private class Rows {
    var bottoms = FloatArray(0)
}

@Composable
private fun TableLayout(columns: Int, available: Dp, colors: AssistantColors, content: @Composable () -> Unit) {
    val rows = remember { Rows() }
    Layout(
        content = content,
        modifier = Modifier.drawBehind {
            val bottoms = rows.bottoms
            if (bottoms.isEmpty()) return@drawBehind
            drawRect(colors.surface, Offset.Zero, Size(size.width, bottoms[0]))
            for (i in 0 until bottoms.size - 1) drawRect(colors.border, Offset(0f, bottoms[i]), Size(size.width, density))
        },
    ) { measurables, _ ->
        if (columns == 0 || measurables.isEmpty()) return@Layout layout(0, 0) {}
        val count = measurables.size / columns
        val minCell = 96.dp.roundToPx() // td { min-width: 6rem }
        val min = IntArray(columns)
        val most = IntArray(columns)
        measurables.forEachIndexed { i, m ->
            val c = i % columns
            val widest = m.maxIntrinsicWidth(Constraints.Infinity)
            // Headers don't wrap; cells wrap down to their longest word, but not below 6rem.
            val narrowest = if (i < columns) widest else
                max(minOf(m.minIntrinsicWidth(Constraints.Infinity), widest), minOf(minCell, widest))
            min[c] = max(min[c], narrowest)
            most[c] = max(most[c], widest)
        }
        val target = available.roundToPx() - 2.dp.roundToPx()
        val sumMin = min.sum()
        val sumMost = most.sum()
        val widths = when {
            sumMost <= target -> most.map { (it + (target - sumMost).toFloat() * it / max(sumMost, 1)).roundToInt() }
            sumMin >= target -> min.toList()
            else -> {
                val slack = (sumMost - sumMin).toFloat()
                (0 until columns).map { c -> (min[c] + (target - sumMin) * (most[c] - min[c]) / max(slack, 1f)).roundToInt() }
            }
        }
        val placeables = measurables.mapIndexed { i, m ->
            val w = widths[i % columns]
            m.measure(Constraints.fixedWidth(w))
        }
        val line = 1.dp.roundToPx()
        val heights = (0 until count).map { r -> (0 until columns).maxOf { c -> placeables[r * columns + c].height } }
        rows.bottoms = FloatArray(count) { r -> (heights.take(r + 1).sum() + line * r).toFloat() }
        layout(widths.sum(), heights.sum() + line * (count - 1)) {
            var y = 0
            for (r in 0 until count) {
                var x = 0
                for (c in 0 until columns) {
                    placeables[r * columns + c].place(x, y)
                    x += widths[c]
                }
                y += heights[r] + line
            }
        }
    }
}
