package dev.kemiri.assistant.ui.markdown

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.Inter
import dev.kemiri.assistant.ui.theme.INTER_FEATURES
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.AssistantColors
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import androidx.compose.ui.res.stringResource
import dev.kemiri.assistant.R

/**
 * Streaming markdown as the web's `.md` draws it (`src/routes/layout.css`):
 * GFM, math, footnotes, alerts, highlighted code and Mermaid diagrams.
 * Blocks are keyed by position and cached by source, so earlier blocks
 * stay put while a reply streams in.
 *
 * [fontSize] and [lineHeight] are the web's `.md` 0.975rem and 1.72 by
 * default; [compactHeadings] shrinks headings for task prompts, whose
 * headings stay below the task's own title.
 */
@Composable
fun Markdown(
    source: String,
    modifier: Modifier = Modifier,
    streaming: Boolean = false,
    fontSize: TextUnit = 15.6.sp,
    lineHeight: Float = 1.72f,
    color: Color = LocalContentColor.current,
    compactHeadings: Boolean = false,
) {
    val colors = AssistantTheme.colors
    val blocks = remember(source, streaming) { toBlocks(source, streaming) }
    val style = remember(fontSize, lineHeight, color) {
        TextStyle(
            fontFamily = Inter,
            fontFeatureSettings = INTER_FEATURES,
            fontSize = fontSize,
            lineHeight = (fontSize.value * lineHeight).sp,
            color = color,
            // CSS spreads the leading above and below every line, first and last included.
            lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
            platformStyle = PlatformTextStyle(includeFontPadding = false),
        )
    }
    val ctx = Ctx(colors, style, compactHeadings)
    Column(modifier) {
        Blocks(blocks.map { it.block }, ctx, caret = streaming, top = true)
    }
}

private class Ctx(val colors: AssistantColors, val style: TextStyle, val compact: Boolean) {
    val em get() = style.fontSize.value
    fun withStyle(style: TextStyle) = Ctx(colors, style, compact)
}

/** Top and bottom margins in em of the body font; CSS collapses the larger of two neighbours'. */
private fun margins(block: Block, ctx: Ctx): Pair<Float, Float> = when (block) {
    is Block.Head -> {
        val scale = headingScale(block.level, ctx)
        if (ctx.compact) 0.5f * scale to 0.25f * scale else 1.4f * scale to 0.5f * scale
    }
    is Block.CodeBlock -> 0.9f to 0.9f
    is Block.MathBlock -> 1f to 1f
    is Block.Rule -> 1.75f to 1.75f
    is Block.Footnotes -> 2f * 0.875f to 0f
    else -> 0.75f to 0.75f
}

private fun headingScale(level: Int, ctx: Ctx) = if (ctx.compact) 0.9375f * 16f / ctx.em else when (level) {
    1 -> 1.6f
    2 -> 1.35f
    3 -> 1.15f
    else -> 1f
}

/** Blocks with collapsed margins; the first has no top margin and the last no bottom one, as `.md > :first-child`. */
@Composable
private fun Blocks(blocks: List<Block>, ctx: Ctx, caret: Boolean, top: Boolean = false, gapOverride: Float? = null) {
    var previousBottom = 0f
    blocks.forEachIndexed { i, block ->
        val (mt, mb) = margins(block, ctx)
        if (i > 0) Spacer(Modifier.height(((gapOverride ?: maxOf(previousBottom, mt)) * ctx.em).dp))
        BlockView(block, ctx, caret = caret && i == blocks.lastIndex, first = top && i == 0)
        previousBottom = mb
    }
}

@Composable
private fun BlockView(block: Block, ctx: Ctx, caret: Boolean, first: Boolean) {
    val colors = ctx.colors
    when (block) {
        is Block.Para -> {
            val image = (block.inlines.singleOrNull() as? Inline.Img)?.takeIf { loadsInline(it.url) }
            if (image != null) MdImage(image) else MdText(block.inlines, ctx.style, colors, caret = caret)
        }
        is Block.Head -> {
            val scale = headingScale(block.level, ctx)
            val size = ctx.style.fontSize * scale
            var style = ctx.style.copy(
                fontSize = size,
                lineHeight = size * 1.3f,
                fontWeight = FontWeight(650),
                letterSpacing = (-0.015).em,
                color = colors.fg,
            )
            // `.md h1:first-child, .md h2:first-child`: the brand gradient.
            if (first && block.level <= 2 && !ctx.compact) style = style.copy(brush = colors.grad())
            MdText(block.inlines, style, colors, caret = caret)
        }
        is Block.CodeBlock ->
            if (block.lang.trim().lowercase() == "mermaid") MermaidBlock(block)
            else CodeBlock(block.code, block.lang, streaming = !block.closed)
        is Block.MathBlock -> DisplayMath(block.latex, ctx.style.fontSize, ctx.style.color.takeOrElse(colors.fg))
        is Block.Quote -> Row(
            Modifier.height(IntrinsicSize.Min).drawBehind {
                // border-left: 3px with border-image: the 120° gradient laid over the whole box, sliced to its left edge.
                val shader = (colors.grad() as ShaderBrush).createShader(size)
                drawRect(ShaderBrush(shader), size = Size(3.dp.toPx(), size.height))
            },
        ) {
            Column(Modifier.padding(horizontal = ctx.em.dp, vertical = (ctx.em * 0.1f).dp)) {
                Blocks(block.blocks, ctx.withStyle(ctx.style.copy(color = colors.fgMuted)), caret)
            }
        }
        is Block.Alert -> Alert(block, ctx, caret)
        is Block.Items -> Items(block, ctx, caret)
        is Block.Table -> MdTable(block, ctx.style, colors, Modifier.fillMaxWidth())
        is Block.Rule -> Canvas(Modifier.fillMaxWidth().height(1.dp)) {
            drawRect(Brush.horizontalGradient(listOf(Color.Transparent, colors.borderStrong, Color.Transparent)))
        }
        is Block.Footnotes -> Footnotes(block, ctx)
    }
}

private fun Color.takeOrElse(other: Color) = if (this == Color.Unspecified) other else this

@Composable
private fun MdImage(image: Inline.Img) {
    AsyncImage(
        model = image.url,
        contentDescription = image.alt,
        contentScale = ContentScale.FillWidth,
        modifier = Modifier.widthIn(max = 640.dp).clip(RoundedCornerShape(12.dp)),
    )
}

@Composable
private fun Items(list: Block.Items, ctx: Ctx, caret: Boolean) {
    val colors = ctx.colors
    val em = ctx.em
    Column(verticalArrangement = Arrangement.spacedBy((em * if (list.tight) 0.3f else 0.75f).dp)) {
        list.items.forEachIndexed { i, item ->
            val last = i == list.items.lastIndex
            Row {
                val gutter = if (item.checked != null) (em * 0.15f).dp else (em * 1.7f).dp
                Box(Modifier.width(gutter), contentAlignment = Alignment.TopEnd) {
                    when {
                        item.checked != null -> Unit
                        list.ordered -> T(
                            "${list.start + i}.",
                            Modifier.padding(end = (em * 0.45f).dp),
                            style = ctx.style.copy(color = colors.fgSubtle, fontFeatureSettings = "tnum", textAlign = TextAlign.End),
                        )
                        else -> T("•", Modifier.padding(end = (em * 0.55f).dp), style = ctx.style.copy(color = colors.fgSubtle))
                    }
                }
                if (item.checked != null) Checkbox(item.checked, ctx)
                Column(Modifier.weight(1f)) {
                    // Nested lists sit closer: `li > ul { margin: .25em 0 }`.
                    Blocks(item.blocks, ctx, caret && last, gapOverride = if (list.tight) 0.25f else null)
                }
            }
        }
    }
}

/** marked renders task boxes disabled, so the browser greys them out; so does this. */
@Composable
private fun Checkbox(checked: Boolean, ctx: Ctx) {
    val colors = ctx.colors
    val size = (ctx.em * 0.85f).dp
    val lineHeight = ctx.style.lineHeight.value
    val grey = colors.fgSubtle.fade(55f)
    Box(Modifier.padding(start = (ctx.em * 0.3f).dp, top = ((lineHeight - ctx.em * 0.85f) / 2).coerceAtLeast(0f).dp, end = (ctx.em * 0.65f).dp)) {
        Box(
            Modifier.size(size).clip(RoundedCornerShape(3.dp))
                .background(if (checked) grey else colors.bg)
                .border(1.dp, grey, RoundedCornerShape(3.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) dev.kemiri.assistant.ui.icons.Icon(Lucide.Check, size = size * 0.8f, tint = Color.White, strokeWidth = 3f)
        }
    }
}

private val OCTICONS = mapOf(
    "note" to "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
    "tip" to "M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z",
    "important" to "M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
    "warning" to "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
    "caution" to "M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
)

private val octicons = HashMap<String, ImageVector>()

private fun octicon(kind: String): ImageVector = octicons.getOrPut(kind) {
    ImageVector.Builder(kind, 16.dp, 16.dp, 16f, 16f).addPath(
        PathParser().parsePathString(OCTICONS[kind] ?: OCTICONS.getValue("note")).toNodes(),
        fill = SolidColor(Color.Black),
    ).build()
}

/** marked-alert's `.markdown-alert`: tinted, with a colored left edge and an octicon title. */
@Composable
private fun Alert(alert: Block.Alert, ctx: Ctx, caret: Boolean) {
    val colors = ctx.colors
    val tint = when (alert.kind) {
        "tip" -> colors.success
        "important" -> colors.accent3
        "warning" -> colors.warning
        "caution" -> colors.danger
        else -> colors.accent2
    }
    val shape = RoundedCornerShape((ctx.em * 0.75f).dp)
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(shape).background(tint.fade(7f))
            .border(1.dp, tint.fade(30f), shape),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(tint))
        Column(Modifier.padding(horizontal = ctx.em.dp, vertical = (ctx.em * 0.6f).dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy((ctx.em * 0.45f + 8).dp)) {
                Image(rememberVectorPainter(octicon(alert.kind)), null, Modifier.size(16.dp), colorFilter = ColorFilter.tint(tint))
                T(alert.kind.replaceFirstChar { it.uppercase() }, style = ctx.style.copy(fontWeight = FontWeight(600), color = tint))
            }
            if (alert.blocks.isNotEmpty()) {
                // The title's .25em bottom margin collapses into the body's .75em top one.
                Spacer(Modifier.height((ctx.em * maxOf(0.25f, margins(alert.blocks.first(), ctx).first)).dp))
                Blocks(alert.blocks, ctx, caret)
            }
        }
    }
}

@Composable
private fun Footnotes(notes: Block.Footnotes, ctx: Ctx) {
    val colors = ctx.colors
    val small = ctx.withStyle(ctx.style.copy(fontSize = ctx.style.fontSize * 0.875f, lineHeight = ctx.style.lineHeight * 0.875f, color = colors.fgMuted))
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Spacer(Modifier.height((ctx.em * 0.875f * 0.75f).dp))
        T(
            stringResource(R.string.md_footnotes),
            style = small.style.copy(fontSize = small.style.fontSize * 0.9f, fontWeight = FontWeight(650), color = colors.fgSubtle),
        )
        Spacer(Modifier.height((small.em * 0.5f).dp))
        Items(Block.Items(true, 1, true, notes.items.map { (_, blocks) -> Block.Item(blocks, null) }), small, caret = false)
    }
}

/**
 * A Mermaid block: the diagram once the fence closes, with its source a tap
 * away; the source while it streams or if it does not render.
 */
@Composable
private fun MermaidBlock(block: Block.CodeBlock) {
    val colors = AssistantTheme.colors
    var source by remember(block.code) { mutableStateOf(false) }
    var failed by remember(block.code) { mutableStateOf(false) }
    if (!block.closed || failed || source) {
        Box {
            CodeBlock(block.code, "mermaid", streaming = !block.closed)
            if (block.closed && !failed) {
                IconButton(
                    Lucide.Workflow,
                    stringResource(R.string.show_diagram),
                    { source = false },
                    Modifier.align(Alignment.TopEnd).padding(top = 4.dp, end = 38.dp),
                    iconSize = 14.dp,
                )
            }
        }
        return
    }
    val shape = RoundedCornerShape(14.dp)
    Column(Modifier.clip(shape).background(colors.surface).border(1.dp, colors.border, shape)) {
        Row(Modifier.fillMaxWidth().height(36.dp).padding(start = 14.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            T("mermaid", Modifier.weight(1f), style = textStyle(0.75f, mono = true), color = colors.fgSubtle)
            IconButton(Lucide.Code, stringResource(R.string.show_source), { source = true }, iconSize = 14.dp)
            CopyButton({ block.code })
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        MermaidDiagram(block.code, onFailed = { failed = true })
    }
}
