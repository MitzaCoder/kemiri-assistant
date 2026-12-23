package dev.kemiri.assistant.ui.markdown

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.kemiri.assistant.ui.theme.AssistantColors
import dev.kemiri.assistant.ui.theme.JetBrainsMono
import dev.kemiri.assistant.ui.theme.fade

private enum class Deco { Code, Link, Mark, Kbd }

private data class Decoration(val kind: Deco, val start: Int, val end: Int)

private class Built(val text: AnnotatedString, val decorations: List<Decoration>, val inline: Map<String, InlineTextContent>)

/** Padding either side of a code span, as spaces outside the mono text (`padding: .15em .4em`). */
private const val PAD = "\u2009"

/**
 * One paragraph's (or heading's, or cell's) inline markdown as the web's
 * `.md` styles draw it: code in rounded pills, links underlined at 35%,
 * marks and keys boxed, math inline, and the streaming caret at the end.
 */
@Composable
fun MdText(
    inlines: List<Inline>,
    style: TextStyle,
    colors: AssistantColors,
    modifier: Modifier = Modifier,
    caret: Boolean = false,
    maxLines: Int = Int.MAX_VALUE,
) {
    val density = LocalDensity.current
    val fontSize = style.fontSize
    val built = remember(inlines, colors, fontSize, caret, style.color) {
        build(inlines, colors, fontSize, style.color, caret, density)
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        built.text,
        modifier = modifier.drawBehind {
            val result = layout ?: return@drawBehind
            // A layout of an older text would put the boxes in the wrong places.
            if (result.layoutInput.text.length != built.text.length) return@drawBehind
            for (d in built.decorations) decorate(result, d, colors, fontSize.toPx())
        },
        style = style,
        inlineContent = built.inline,
        onTextLayout = { layout = it },
        maxLines = maxLines,
    )
}

private fun build(
    inlines: List<Inline>,
    colors: AssistantColors,
    fontSize: TextUnit,
    base: Color,
    caret: Boolean,
    density: Density,
): Built {
    val decorations = mutableListOf<Decoration>()
    val inline = HashMap<String, InlineTextContent>()
    val linkStyles = TextLinkStyles(SpanStyle(color = colors.link))
    val text = buildAnnotatedString {
        fun linked(url: String?, block: () -> Unit) {
            if (url == null) return block()
            // In-page anchors (footnote back-links) only take the link look.
            if (url.startsWith("#")) {
                val start = length
                withStyle(SpanStyle(color = colors.link)) { block() }
                decorations.add(Decoration(Deco.Link, start, length))
                return
            }
            val start = length
            withLink(LinkAnnotation.Url(url, linkStyles)) { block() }
            decorations.add(Decoration(Deco.Link, start, length))
        }
        for ((i, part) in inlines.withIndex()) when (part) {
            is Inline.Run -> linked(part.link) {
                val s = part.styles
                val span = SpanStyle(
                    fontWeight = if (s and STRONG != 0) FontWeight(650) else null,
                    color = if (s and STRONG != 0) colors.fg else Color.Unspecified,
                    fontStyle = if (s and EM != 0) FontStyle.Italic else null,
                    textDecoration = when {
                        s and STRIKE != 0 && s and UNDERLINE != 0 -> TextDecoration.combine(listOf(TextDecoration.LineThrough, TextDecoration.Underline))
                        s and STRIKE != 0 -> TextDecoration.LineThrough
                        s and UNDERLINE != 0 -> TextDecoration.Underline
                        else -> null
                    },
                    fontFamily = if (s and KBD != 0) JetBrainsMono else null,
                    fontSize = if (s and KBD != 0) 0.8.em else if (s and (SUB or SUP) != 0) 0.75.em else TextUnit.Unspecified,
                    baselineShift = when {
                        s and SUP != 0 -> BaselineShift.Superscript
                        s and SUB != 0 -> BaselineShift.Subscript
                        else -> null
                    },
                )
                val start = length
                withStyle(span) { append(if (s and (KBD or MARK) != 0) "$PAD${part.text}$PAD" else part.text) }
                if (s and MARK != 0) decorations.add(Decoration(Deco.Mark, start, length))
                if (s and KBD != 0) decorations.add(Decoration(Deco.Kbd, start, length))
            }
            is Inline.CodeSpan -> linked(part.link) {
                val start = length
                withStyle(SpanStyle(letterSpacing = 0.1.em)) { append(PAD) }
                withStyle(SpanStyle(fontFamily = JetBrainsMono, fontSize = 0.85.em, fontFeatureSettings = "normal")) {
                    append(part.text)
                }
                withStyle(SpanStyle(letterSpacing = 0.1.em)) { append(PAD) }
                decorations.add(Decoration(Deco.Code, start, length))
            }
            is Inline.FootnoteRef -> withStyle(
                SpanStyle(color = colors.link, fontWeight = FontWeight(600), fontSize = 0.75.em, baselineShift = BaselineShift.Superscript),
            ) { append("\u2009${part.number}") }
            is Inline.Img -> linked(part.url) { append(part.alt.ifEmpty { part.url }) }
            is Inline.Math -> {
                val px = with(density) { fontSize.toPx() } * 1.08f
                val color = if (base.isUnspecifiedColor()) colors.fg else base
                val bitmap = MathRenderer.render(part.latex, px, color)
                if (bitmap == null) {
                    withStyle(SpanStyle(color = colors.danger)) { append(part.latex) }
                } else {
                    val id = "math$i"
                    val w = with(density) { bitmap.width.toSp() }
                    val h = with(density) { bitmap.height.toSp() }
                    inline[id] = InlineTextContent(Placeholder(w, h, PlaceholderVerticalAlign.TextCenter)) {
                        Image(bitmap, contentDescription = part.latex, modifier = Modifier.fillMaxSize())
                    }
                    appendInlineContent(id, part.latex)
                }
            }
        }
        if (caret) {
            inline["caret"] = InlineTextContent(Placeholder(0.85.em, 0.55.em, PlaceholderVerticalAlign.Center)) { Caret(colors) }
            appendInlineContent("caret", " ")
        }
    }
    return Built(text, decorations, inline)
}

private fun Color.isUnspecifiedColor() = this == Color.Unspecified

/** The pulsing gradient dot after streaming text (`.md.streaming > :last-child::after`). */
@Composable
private fun Caret(colors: AssistantColors) {
    val pulse by rememberInfiniteTransition(label = "caret").animateFloat(
        1f, 0f, infiniteRepeatable(tween(500), RepeatMode.Reverse), label = "caret-pulse",
    )
    val brush = remember(colors) { Brush.linearGradient(colors.gradStops.map { it.second }) }
    Canvas(
        Modifier.fillMaxSize().graphicsLayer {
            alpha = 0.35f + 0.65f * pulse
            scaleX = 0.8f + 0.2f * pulse
            scaleY = scaleX
        },
    ) {
        val d = size.height
        drawCircle(brush, radius = d / 2, center = Offset(size.width - d / 2, size.height / 2))
    }
}

/** The boxes of [start, end) line by line, with each line's baseline, in text coordinates. */
private fun boxes(layout: TextLayoutResult, start: Int, end: Int): List<Pair<Rect, Float>> {
    if (start >= end) return emptyList()
    val first = layout.getLineForOffset(start)
    val last = layout.getLineForOffset(end - 1)
    return (first..last).map { line ->
        val left = if (line == first) layout.getHorizontalPosition(start, true) else layout.getLineLeft(line)
        val right = if (line == last) layout.getHorizontalPosition(end, true) else layout.getLineRight(line)
        Rect(left, layout.getLineTop(line), right, layout.getLineBottom(line)) to layout.getLineBaseline(line)
    }.filter { it.first.width > 0.5f }
}

private fun DrawScope.decorate(layout: TextLayoutResult, d: Decoration, colors: AssistantColors, fontPx: Float) {
    for ((box, baseline) in boxes(layout, d.start, d.end)) {
        when (d.kind) {
            Deco.Code -> {
                // A 0.85em mono span with .15em padding: about 1.3 of its size tall, sitting on the baseline.
                val h = fontPx * 0.85f * 1.45f
                val top = baseline - fontPx * 0.85f * 1.08f
                val r = CornerRadius(fontPx * 0.85f * 0.4f)
                drawRoundRect(colors.surface, Offset(box.left, top), Size(box.width, h), r)
                drawRoundRect(colors.border, Offset(box.left, top), Size(box.width, h), r, style = Stroke(density))
            }
            Deco.Mark -> drawRoundRect(
                colors.accent4.fade(35f),
                Offset(box.left, baseline - fontPx * 0.95f),
                Size(box.width, fontPx * 1.25f),
                CornerRadius(fontPx * 0.25f),
            )
            Deco.Kbd -> {
                val top = baseline - fontPx * 0.9f
                val h = fontPx * 1.2f
                val r = CornerRadius(fontPx * 0.8f * 0.35f)
                drawRoundRect(colors.borderStrong, Offset(box.left, top), Size(box.width, h + density), r)
                drawRoundRect(colors.bg, Offset(box.left + density, top + density), Size(box.width - 2 * density, h - 2 * density), r)
            }
            Deco.Link -> {
                val y = baseline + 3 * density
                drawLine(colors.link.fade(35f), Offset(box.left, y), Offset(box.right, y), strokeWidth = density)
            }
        }
    }
}

/** Font size helper for callers: rem → sp. */
fun rem(value: Float) = (value * 16).sp
