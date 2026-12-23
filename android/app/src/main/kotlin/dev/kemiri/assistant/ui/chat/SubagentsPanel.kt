package dev.kemiri.assistant.ui.chat

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.SubagentInfo
import dev.kemiri.assistant.data.SubagentStatus
import dev.kemiri.assistant.data.SubagentTranscript
import dev.kemiri.assistant.data.SubagentView
import dev.kemiri.assistant.data.TranscriptItem
import dev.kemiri.assistant.data.buildTranscript
import dev.kemiri.assistant.data.images
import dev.kemiri.assistant.data.subagentViews
import dev.kemiri.assistant.data.toolResults
import dev.kemiri.assistant.data.userText
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Overlay
import dev.kemiri.assistant.ui.components.Scrim
import dev.kemiri.assistant.ui.components.ShimmerText
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.hairline
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.components.windowHeightDp
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle

/**
 * A chat's background children, above the composer (`SubagentsPanel.svelte`):
 * each child's title, model, status, working time and current tool,
 * expanding to its task, activity, result and error. It replaces the
 * `subagents` `setWidget` lines once the server sends structured state; the
 * lines stay the fallback for an older server (`Above` in `ChatScreen.kt`).
 * Online only, a child's own transcript opens from
 * `GET /api/sessions/<id>/subagents/<childId>/transcript`.
 */
@Composable
fun SubagentsPanel(
    subagents: List<SubagentInfo>,
    /** Child ids a guard question waits on, so the panel marks them. */
    waiting: Set<String>,
    /** `provider/model` shortened through the catalog's name. */
    modelName: (String, String) -> String,
    /** The parent chat, to fetch a child's transcript; null offline or when it is a local chat. */
    parentId: String?,
    online: Boolean,
    fetch: suspend (String) -> SubagentTranscript,
    cwd: String?,
    modifier: Modifier = Modifier,
) {
    val colors = AssistantTheme.colors
    val views = subagentViews(subagents, waiting)
    if (views.isEmpty()) return
    // The user opens and closes children from here on.
    var expandedId by rememberSaveable { mutableStateOf<String?>(null) }
    var transcriptId by rememberSaveable { mutableStateOf<String?>(null) }

    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(50f)).border(1.dp, colors.border, shape),
    ) {
        SectionLabel(stringResource(R.string.subagents), Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp))
        for (view in views) {
            val expanded = expandedId == view.info.id
            ChildRow(
                view = view,
                expanded = expanded,
                model = model(view.info.model, modelName),
                onToggle = { expandedId = if (expanded) null else view.info.id },
                onTranscript = { transcriptId = view.info.id },
                canTranscript = parentId != null && online && view.info.status != SubagentStatus.Interrupted,
                cwd = cwd,
            )
        }
    }

    val transcript = views.firstOrNull { it.info.id == transcriptId }
    if (transcript != null && parentId != null) {
        ChildTranscript(parentId, transcript, modelName, cwd, fetch) { transcriptId = null }
    }
}

@Composable
private fun ChildRow(
    view: SubagentView,
    expanded: Boolean,
    model: String,
    onToggle: () -> Unit,
    onTranscript: () -> Unit,
    canTranscript: Boolean,
    cwd: String?,
) {
    val colors = AssistantTheme.colors
    val info = view.info
    val turn = if (expanded) 90f else 0f
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SubagentStatusIcon(info.status, view.waiting)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    T(info.id, style = textStyle(0.75f, mono = true), color = colors.fgSubtle)
                    T(info.title, Modifier.weight(1f, fill = false), style = textStyle(0.8125f, weight = 600), color = colors.fg, truncate = true)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    T(stringResource(statusLabel(info.status)), style = Text.xs, color = colors.fgSubtle)
                    if (info.currentTool != null) T(info.currentTool, style = textStyle(0.75f, mono = true), color = colors.fgMuted, truncate = true)
                }
            }
            Column(horizontalAlignment = Alignment.End) {
                if (view.waiting) T(stringResource(R.string.subagent_waiting), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.warning)
                T(view.workingTime, style = Text.xs, color = colors.fgSubtle)
                T("$model/${info.thinking.wire}", style = Text.xs, color = colors.fgSubtle, truncate = true)
            }
            Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgSubtle)
        }
        AnimatedVisibility(
            expanded,
            enter = expandVertically(spring(stiffness = 500f, dampingRatio = 0.9f)) + fadeIn(),
            exit = shrinkVertically(tween(180)) + fadeOut(tween(120)),
        ) {
            Column(Modifier.fillMaxWidth()) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp)) {
                    SectionLabel(stringResource(R.string.subagent_task))
                    T(info.task, Modifier.padding(bottom = 8.dp), style = Text.sm, color = colors.fg)
                    SectionLabel(stringResource(R.string.subagent_activity))
                    T(
                        info.activity.joinToString("\n").ifEmpty { "…" },
                        Modifier.padding(bottom = 8.dp).heightIn(max = 200.dp).verticalScroll(rememberScrollState()),
                        style = textStyle(0.75f, 1.6f, mono = true),
                        color = colors.fgMuted,
                    )
                    if (info.error != null) {
                        SectionLabel(stringResource(R.string.tool_error))
                        T(info.error, Modifier.padding(bottom = 8.dp), style = Text.sm, color = colors.danger)
                    }
                    if (info.result != null) {
                        SectionLabel(stringResource(R.string.subagent_result))
                        Markdown(info.result, Modifier.padding(bottom = 8.dp), color = colors.fg)
                    }
                    if (canTranscript) {
                        Row(
                            Modifier.padding(top = 2.dp, bottom = 2.dp).clip(RoundedCornerShape(50))
                                .clickable(onClick = onTranscript).padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(Lucide.NotebookText, size = 14.dp, tint = colors.accent2)
                            T(stringResource(R.string.subagent_transcript), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.accent2)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String, modifier: Modifier = Modifier) =
    T(
        text.uppercase(),
        modifier,
        style = textStyle(0.6875f, weight = 600, letterSpacing = 0.04f),
        color = AssistantTheme.colors.fgSubtle,
    )

@Composable
private fun SubagentStatusIcon(status: SubagentStatus, waiting: Boolean) {
    val colors = AssistantTheme.colors
    val (icon, tint) = when {
        waiting -> Lucide.ShieldAlert to colors.warning
        status == SubagentStatus.Running -> Lucide.LoaderCircle to colors.accent2
        status == SubagentStatus.Done -> Lucide.Check to colors.success
        status == SubagentStatus.Failed -> Lucide.X to colors.danger
        status == SubagentStatus.Interrupted -> Lucide.CircleAlert to colors.warning
        else -> Lucide.CircleStop to colors.fgSubtle
    }
    Icon(icon, size = 14.dp, tint = tint)
}

private fun statusLabel(status: SubagentStatus): Int = when (status) {
    SubagentStatus.Running -> R.string.tool_running
    SubagentStatus.Done -> R.string.tool_done
    SubagentStatus.Failed -> R.string.tool_failed
    SubagentStatus.Stopped -> R.string.stopped
    SubagentStatus.Interrupted -> R.string.subagent_interrupted
}

/** `provider/model` shortened through the catalog's name. */
private fun model(ref: String, modelName: (String, String) -> String): String {
    val at = ref.indexOf('/')
    return if (at == -1) ref else modelName(ref.substring(0, at), ref.substring(at + 1))
}

/**
 * A child's own transcript, read-only and online only (`ChildTranscript.svelte`):
 * fetched from `GET /api/sessions/<id>/subagents/<childId>/transcript`, then
 * drawn like the chat's own messages, minus the composer.
 */
@Composable
private fun ChildTranscript(
    parentId: String,
    child: SubagentView,
    modelName: (String, String) -> String,
    cwd: String?,
    fetch: suspend (String) -> SubagentTranscript,
    onClose: () -> Unit,
) {
    val colors = AssistantTheme.colors
    var transcript by remember(child.info.id) { mutableStateOf<SubagentTranscript?>(null) }
    var failed by remember(child.info.id) { mutableStateOf(false) }
    LaunchedEffect(parentId, child.info.id) {
        failed = false
        transcript = null
        runCatching { fetch(child.info.id) }
            .onSuccess { transcript = it }
            .onFailure { failed = true }
    }

    Overlay {
        BackHandler(onBack = onClose)
        val scrim = remember { MutableTransitionState(false) }.apply { targetState = true }
        val card = remember { MutableTransitionState(false) }.apply { targetState = true }
        val wide = windowWidthDp() >= 640
        Box(Modifier.fillMaxSize().zIndex(16f)) {
            Scrim(scrim, alpha = 0.45f, onClick = onClose)
            AnimatedVisibility(
                card,
                Modifier.align(if (wide) Alignment.Center else Alignment.BottomCenter),
                enter = fadeIn(tween(150)) + scaleIn(tween(180), initialScale = 0.96f),
                exit = fadeOut(tween(150)) + scaleOut(targetScale = 0.96f),
            ) {
                val shape = RoundedCornerShape(24.dp)
                Column(
                    Modifier.padding(12.dp).fillMaxWidth().widthIn(max = 448.dp).heightIn(max = (windowHeightDp() * 0.85f).dp)
                        .shadowLg(shape).clip(shape).background(colors.bg).hairline(shape),
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        T(child.info.id, style = textStyle(0.75f, mono = true), color = colors.fgSubtle)
                        T(
                            transcript?.title?.ifEmpty { child.info.title } ?: child.info.title,
                            Modifier.weight(1f),
                            style = Text.sm.copy(fontWeight = FontWeight.SemiBold),
                            color = colors.fg,
                            truncate = true,
                        )
                        IconButton(Lucide.X, stringResource(R.string.dismiss), onClose, size = 32.dp, iconSize = 16.dp)
                    }
                    Box(Modifier.fillMaxWidth().padding(top = 1.dp).background(colors.border).height(1.dp)) {}
                    if (failed) {
                        T(stringResource(R.string.subagent_transcript_failed), Modifier.padding(16.dp), style = Text.sm, color = colors.danger)
                    } else if (transcript == null) {
                        ShimmerText(stringResource(R.string.working), Text.sm.copy(fontWeight = FontWeight.Medium), Modifier.padding(16.dp))
                    } else {
                        val rows = remember(transcript) { buildTranscript(transcript!!.messages, null) }
                        val results = remember(transcript) { toolResults(transcript!!.messages) }
                        LazyColumn(
                            Modifier.fillMaxWidth().weight(1f),
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(24.dp),
                        ) {
                            items(rows, key = { it.key }) { item ->
                                when (item) {
                                    is TranscriptItem.User -> UserMessage(
                                        userText(item.message),
                                        item.message.content.images(),
                                        item.message.timestamp,
                                    )
                                    is TranscriptItem.Turn -> AssistantTurn(
                                        item.messages, false, results, emptyMap(), cwd, modelName, latest = false,
                                    )
                                    else -> EventCard(item)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
