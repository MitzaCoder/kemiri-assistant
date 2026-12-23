package dev.kemiri.assistant.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.SUBAGENT_RESULTS
import dev.kemiri.assistant.data.TranscriptItem
import dev.kemiri.assistant.data.compact
import dev.kemiri.assistant.data.images
import dev.kemiri.assistant.data.text
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.markdown.CodeBlock
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.Json

private val Pretty = Json { prettyPrint = true; prettyPrintIndent = "  " }

/** A 1 dp dashed rounded border in `--border-strong`, as `border-dashed`. */
private fun Modifier.dashed(color: Color) = drawBehind {
    val r = 16.dp.toPx()
    drawRoundRect(
        color,
        topLeft = Offset(density / 2, density / 2),
        size = Size(size.width - density, size.height - density),
        cornerRadius = CornerRadius(r),
        style = Stroke(density, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4 * density, 3 * density))),
    )
}

/**
 * Things in a chat that are not a turn (`EventCard.svelte`): a shell run,
 * an extension's message, a summary, changed tools, a stray tool result.
 */
@Composable
fun EventCard(item: TranscriptItem, modifier: Modifier = Modifier) {
    val colors = AssistantTheme.colors
    var open by rememberSaveable(item.key) { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    Column(modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(40f)).dashed(colors.borderStrong)) {
        when (item) {
            is TranscriptItem.Bash -> {
                val m = item.message
                val detail = "$ ${m.command}" + (if (m.exitCode != null && m.exitCode != 0) " · exit ${m.exitCode}" else "") +
                    (if (m.cancelled) " · ${stringResource(R.string.stopped)}" else "")
                Header(Lucide.Terminal, stringResource(R.string.bash_execution), detail, open) { open = !open }
                Body(open) {
                    CodeBlock(m.command, "bash", bare = true)
                    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), horizontalArrangement = Arrangement.End) { CopyButton({ m.output }) }
                    Scrolled { Output(m.output) }
                    if (m.excludeFromContext) {
                        T(stringResource(R.string.bash_excluded), Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp), style = Text.xs.copy(fontStyle = FontStyle.Italic), color = colors.fgSubtle)
                    }
                }
            }
            is TranscriptItem.Custom -> {
                val m = item.message
                val subagentResults = m.customType == SUBAGENT_RESULTS
                Row(Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(if (subagentResults) Lucide.Users else Lucide.Puzzle, size = 14.dp, tint = if (subagentResults) colors.accent2 else colors.accent3)
                    T(if (subagentResults) stringResource(R.string.subagent_results) else m.customType, style = Text.xs.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), color = colors.fgSubtle)
                }
                Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 12.dp)) {
                    Markdown(m.content.text(), color = colors.fg)
                    for (image in m.content.images()) {
                        MessageImage(image, Modifier.padding(top = 8.dp).clip(RoundedCornerShape(12.dp)), 320.dp)
                    }
                }
            }
            is TranscriptItem.Summary -> {
                val m = item.message
                val compaction = m.role == "compactionSummary"
                Header(
                    if (compaction) Lucide.Archive else Lucide.GitBranch,
                    stringResource(if (compaction) R.string.compaction_summary else R.string.branch_summary),
                    if (compaction) stringResource(R.string.compaction_tokens, compact(m.tokensBefore ?: 0)) else null,
                    open,
                ) { open = !open }
                Body(open) { Markdown(m.summary, Modifier.padding(horizontal = 14.dp, vertical = 12.dp), color = colors.fg) }
            }
            is TranscriptItem.System -> SystemRow(item)
            is TranscriptItem.OrphanResult -> {
                val m = item.message
                Header(Lucide.Wrench, m.toolName, m.content.text().lineSequence().firstOrNull(), open) { open = !open }
                Body(open) { Scrolled { Output(m.content.text()) } }
            }
            is TranscriptItem.Unknown -> {
                Header(Lucide.Puzzle, item.message.role, null, open) { open = !open }
                Body(open) { CodeBlock(Pretty.encodeToString(JsonElement.serializer(), item.message.raw), "json", bare = true) }
            }
            else -> Unit
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SystemRow(item: TranscriptItem.System) {
    val colors = AssistantTheme.colors
    FlowRow(
        Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Lucide.Settings2, size = 14.dp, tint = colors.fgSubtle)
        T(stringResource(R.string.tools_changed), style = Text.xs, color = colors.fgSubtle)
        item.message.toolsAdded.forEach { T("+$it", style = textStyle(0.75f, mono = true), color = colors.success) }
        item.message.toolsRemoved.forEach { T("−$it", style = textStyle(0.75f, mono = true), color = colors.danger) }
    }
}

@Composable
private fun Header(icon: LucideIcon, title: String, detail: String?, open: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(if (pressed) colors.surface2.fade(60f) else Color.Transparent, tween(150), label = "event-head")
    val turn by animateFloatAsState(if (open) 90f else 0f, spring(stiffness = 600f), label = "event-chevron")
    Row(
        Modifier.fillMaxWidth().background(bg).clickable(interaction, indication = null, onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(colors.surface2), contentAlignment = Alignment.Center) {
            Icon(icon, size = 14.dp, tint = colors.fgMuted)
        }
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            T(title, style = textStyle(0.8125f, weight = 600), color = colors.fg)
            if (detail != null) T(detail, style = textStyle(0.75f, mono = true), color = colors.fgMuted, truncate = true)
        }
        Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgSubtle)
    }
}

@Composable
private fun Body(open: Boolean, content: @Composable ColumnScope.() -> Unit) {
    AnimatedVisibility(open, enter = expandVertically(spring(stiffness = 500f, dampingRatio = 0.9f)) + fadeIn(), exit = shrinkVertically(tween(180)) + fadeOut(tween(120))) {
        Column(Modifier.fillMaxWidth()) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(AssistantTheme.colors.border))
            content()
        }
    }
}
