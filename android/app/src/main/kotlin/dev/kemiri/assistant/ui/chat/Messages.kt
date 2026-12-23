package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.data.NoteAction
import dev.kemiri.assistant.data.NoteLinks
import dev.kemiri.assistant.data.TouchedNote
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.height
import dev.kemiri.assistant.ui.components.windowWidthDp
import android.graphics.BitmapFactory
import android.text.format.DateFormat
import android.util.Base64
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.AssistantMessage
import dev.kemiri.assistant.data.ImageContent
import dev.kemiri.assistant.data.NestedCall
import dev.kemiri.assistant.data.RunningTool
import dev.kemiri.assistant.data.TextContent
import dev.kemiri.assistant.data.ThinkingContent
import dev.kemiri.assistant.data.ToolCall
import dev.kemiri.assistant.data.ToolResultMessage
import dev.kemiri.assistant.data.assistantText
import dev.kemiri.assistant.data.clockTime
import dev.kemiri.assistant.data.compact
import dev.kemiri.assistant.data.duration
import dev.kemiri.assistant.data.historyNestedCalls
import dev.kemiri.assistant.data.liveNestedCalls
import dev.kemiri.assistant.data.parseSkillBlock
import dev.kemiri.assistant.data.parseCheckinPrompt
import dev.kemiri.assistant.data.parseTaskRun
import dev.kemiri.assistant.data.widgetsOf
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.Overlay
import dev.kemiri.assistant.ui.components.ShimmerText
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import dev.kemiri.assistant.ui.widgets.Widgets
import dev.kemiri.assistant.ui.widgets.image.rememberMedia

private val imageCache = object : LinkedHashMap<String, ImageBitmap?>(16, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ImageBitmap?>?) = size > 40
}

/** A base64 image from a message, decoded once. */
@Composable
fun rememberImage(image: ImageContent): ImageBitmap? = remember(image.data) {
    val key = image.data.length.toString() + image.data.takeLast(64)
    synchronized(imageCache) {
        imageCache.getOrPut(key) {
            runCatching {
                val bytes = Base64.decode(image.data, Base64.DEFAULT)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
            }.getOrNull()
        }
    }
}

/**
 * A message image; tapping opens it full screen, where it zooms. In a
 * chat's offline copy it is a media id, read from the phone's copy.
 */
@Composable
fun MessageImage(image: ImageContent, modifier: Modifier = Modifier, maxHeight: androidx.compose.ui.unit.Dp = 224.dp) {
    val bitmap = (if (image.media != null) rememberMedia(image.media) else rememberImage(image)) ?: return
    var open by remember { mutableStateOf(false) }
    Image(
        bitmap,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = modifier.heightIn(max = maxHeight).clickable { open = true },
    )
    if (open) ImageViewer(bitmap) { open = false }
}

/** An image full screen over everything: pinch or double-tap to zoom, tap or back to close. */
@Composable
fun ImageViewer(bitmap: ImageBitmap, onClose: () -> Unit) {
    Overlay {
        val shown = remember { MutableTransitionState(false) }.apply { targetState = true }
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        val transform = rememberTransformableState { zoom, pan, _ ->
            scale = (scale * zoom).coerceIn(1f, 6f)
            offset = if (scale == 1f) Offset.Zero else offset + pan
        }
        androidx.activity.compose.BackHandler(onBack = onClose)
        AnimatedVisibility(shown, enter = fadeIn(tween(180)) + scaleIn(initialScale = 0.92f), exit = fadeOut() + scaleOut()) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.92f))
                    .pointerInput(Unit) { detectTapGestures(onDoubleTap = { scale = if (scale > 1f) 1f else 2.5f; offset = Offset.Zero }, onTap = { onClose() }) }
                    .transformable(transform),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    bitmap,
                    null,
                    Modifier.fillMaxWidth().graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                        translationX = offset.x
                        translationY = offset.y
                    },
                    contentScale = ContentScale.Fit,
                )
            }
        }
    }
}

@Composable
fun timeText(ms: Long): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    return clockTime(ms, locale, DateFormat.is24HourFormat(context))
}

/** A pill above a user message, for skills and scheduled runs. */
@Composable
private fun Pill(icon: dev.kemiri.assistant.ui.icons.LucideIcon, text: String, onClick: (() -> Unit)? = null) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(50)
    Row(
        Modifier.widthIn(max = 320.dp).clip(shape).border(1.dp, colors.userBorder, shape)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, size = 14.dp, tint = colors.accent3)
        T(text, style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.fgMuted, truncate = true)
    }
}

/**
 * The user's message: a gradient bubble on the right, with images above it,
 * a skill or scheduled-task label, and the time and copy button below. A
 * scheduled run's prompt is written like a document, so it renders as one.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UserMessage(
    raw: String,
    images: List<ImageContent>,
    timestamp: Long?,
    modifier: Modifier = Modifier,
    pending: Boolean = false,
    onTasks: () -> Unit = {},
    onCheckins: () -> Unit = {},
) {
    val colors = AssistantTheme.colors
    val skill = remember(raw) { parseSkillBlock(raw) }
    val run = remember(raw) { if (skill != null) null else parseTaskRun(raw) }
    // A check-in: the assistant wrote the message for the model, so only its label shows.
    val checkin = remember(raw) { if (skill != null || run != null) null else parseCheckinPrompt(raw) }
    val text = when {
        checkin != null -> ""
        else -> skill?.userMessage ?: run?.prompt ?: if (skill != null) "" else raw
    }
    val wide = windowWidthDp() >= 640
    val alpha by animateFloatAsState(if (pending) 0.7f else 1f, label = "pending")

    Column(
        modifier.fillMaxWidth().graphicsLayer { this.alpha = alpha },
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (skill != null) Pill(Lucide.Sparkles, stringResource(R.string.skill_used, skill.name))
        if (run != null) Pill(Lucide.CalendarClock, stringResource(R.string.task_run_label, run.title), onTasks)
        if (checkin != null) {
            val label = when (checkin.kind) {
                "evening" -> stringResource(R.string.checkin_label_evening)
                "manual" -> stringResource(R.string.checkin_label_manual)
                else -> stringResource(R.string.checkin_label, checkin.slot)
            }
            Pill(Lucide.MessageCircleHeart, label, onCheckins)
        }
        if (images.isNotEmpty()) {
            FlowRow(Modifier.fillMaxWidth(0.85f), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (image in images) {
                    val shape = RoundedCornerShape(16.dp)
                    MessageImage(image, Modifier.clip(shape).border(1.dp, colors.userBorder, shape), if (wide) 256.dp else 224.dp)
                }
            }
        }
        if (text.isNotEmpty()) {
            val shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp, bottomStart = 24.dp, bottomEnd = 8.dp)
            Box(Modifier.fillMaxWidth(if (wide) 0.75f else 0.85f).wrapContentWidth(Alignment.End)) {
                Box(
                    Modifier.clip(shape).background(colors.userBubble()).border(1.dp, colors.userBorder, shape)
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                ) {
                    SelectionContainer {
                        if (run != null) Markdown(text, color = colors.fg)
                        else T(text, style = textStyle(0.975f, 1.625f), color = colors.fg)
                    }
                }
            }
        }
        if (text.isNotEmpty() || timestamp != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (text.isNotEmpty()) CopyButton({ text })
                if (timestamp != null) T(timeText(timestamp), style = Text.xs, color = colors.fgSubtle)
            }
        }
    }
}

/**
 * One assistant turn: thinking, text, tool calls and their cards, then a
 * footer with copy, read aloud, time, duration, models, tokens and cost
 * once it ends. [latest] is the chat's last turn, whose cards open
 * unfolded. With [chat], the server's chat it is in, it can be read aloud,
 * while it is written too; [title] names it on the lock screen.
 */
@Composable
fun AssistantTurn(
    messages: List<AssistantMessage>,
    streaming: Boolean,
    results: Map<String, ToolResultMessage>,
    runningTools: Map<String, RunningTool>,
    cwd: String?,
    modelName: (String, String) -> String,
    latest: Boolean,
    modifier: Modifier = Modifier,
    chat: String? = null,
    title: String? = null,
    /** A codemode script's calls while it runs (history carries them on the result). */
    nestedCalls: List<NestedCall> = emptyList(),
    /** Nested calls a guard question is about, so they show they wait for the user. */
    waiting: Set<String> = emptySet(),
) {
    val colors = AssistantTheme.colors
    val wide = windowWidthDp() >= 640
    val last = messages.lastOrNull()
    val turn = messages.firstOrNull()?.timestamp
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(if (wide) 16.dp else 12.dp)) {
        if (wide) Box(Modifier.padding(top = 2.dp)) { Orb(size = 26.dp, active = streaming) }
        Column(Modifier.weight(1f)) {
            messages.forEachIndexed { mi, message ->
                val lastMessage = streaming && mi == messages.lastIndex
                message.content.forEachIndexed { bi, block ->
                    val live = lastMessage && bi == message.content.lastIndex
                    when (block) {
                        is ThinkingContent -> ThinkingBlock(block, live)
                        is TextContent -> if (block.text.isNotEmpty()) {
                            SelectionContainer {
                                Markdown(block.text, Modifier.padding(vertical = 8.dp), streaming = live, color = colors.fg)
                            }
                        }
                        is ToolCall -> {
                            val result = results[block.id]
                            ToolCard(block, result, runningTools[block.id], streaming = lastMessage, cwd = cwd)
                            // A running script's calls from the stream; a finished one's from its result.
                            val nested = remember(result, nestedCalls, waiting, cwd) {
                                if (result?.nestedCalls != null) historyNestedCalls(result.nestedCalls, block.id, cwd)
                                else liveNestedCalls(nestedCalls, block.id, cwd, waiting)
                            }
                            if (nested.isNotEmpty()) NestedCalls(nested)
                            val widgets = remember(result) { widgetsOf(result?.details) }
                            if (widgets.isNotEmpty()) Widgets(widgets, collapsed = !latest)
                        }
                        else -> Unit
                    }
                }
                when (message.stopReason) {
                    "error" -> ErrorBox(message.errorMessage ?: stringResource(R.string.error_generic))
                    "aborted" -> StopLine(Lucide.CircleStop, stringResource(R.string.stopped), colors.fgSubtle)
                    "length" -> StopLine(Lucide.Scissors, stringResource(R.string.truncated_length), colors.warning)
                }
            }
            val touched = remember(messages, results, NoteLinks.roots) { NoteLinks.touched(messages, results) }
            if (touched.isNotEmpty()) TurnNotes(touched)
            if (streaming && last != null && last.content.isEmpty()) {
                ShimmerText(stringResource(R.string.working), Text.sm.copy(fontWeight = FontWeight.Medium), Modifier.padding(vertical = 8.dp))
            }
            // Read while it is written: the audio keeps up with the reply.
            if (streaming && chat != null && turn != null) {
                SpeakButton(chat, turn, title, Modifier.padding(top = 4.dp).graphicsLayer { translationX = -6.dp.toPx() })
            }
            AnimatedVisibility(!streaming, enter = fadeIn(tween(300)) + expandVertically(), exit = fadeOut() + shrinkVertically()) {
                TurnFooter(messages, modelName, chat?.takeIf { turn != null }, title)
            }
        }
    }
}

/** The notes the turn's tool calls wrote, edited or read (`TurnNotes.svelte`), each opening it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TurnNotes(notes: List<TouchedNote>) {
    val colors = AssistantTheme.colors
    val links = LocalUriHandler.current
    FlowRow(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (note in notes) {
            val changed = note.action != NoteAction.Read
            val interaction = remember { MutableInteractionSource() }
            val pressed by interaction.collectIsPressedAsState()
            val tint = if (changed) colors.accent2 else if (pressed) colors.fg else colors.fgMuted
            val bg by animateColorAsState(
                when {
                    changed -> colors.accent2.fade(if (pressed) 14f else 8f)
                    pressed -> colors.surface2
                    else -> colors.surface.fade(60f)
                },
                tween(150), label = "turn-note",
            )
            Row(
                Modifier.height(28.dp).clip(CircleShape).background(bg)
                    .border(1.dp, if (changed) colors.accent2.fade(30f) else colors.border, CircleShape)
                    .clickable(interaction, indication = null) { links.openUri(NoteLinks.href(note.path)) }
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    when (note.action) {
                        NoteAction.Written -> Lucide.FilePlus
                        NoteAction.Edited -> Lucide.FilePenLine
                        NoteAction.Read -> Lucide.FileText
                    },
                    size = 14.dp, tint = tint,
                )
                T(note.title, Modifier.weight(1f, fill = false), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = tint, truncate = true)
                T(
                    stringResource(
                        when (note.action) {
                            NoteAction.Written -> R.string.note_written
                            NoteAction.Edited -> R.string.note_edited_by_turn
                            NoteAction.Read -> R.string.note_read
                        },
                    ),
                    style = Text.xs, color = colors.fgSubtle, maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun ErrorBox(message: String) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.padding(vertical = 8.dp).fillMaxWidth().clip(shape).background(colors.danger.fade(8f))
            .border(1.dp, colors.danger.fade(30f), shape).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.CircleAlert, Modifier.padding(top = 2.dp), size = 16.dp, tint = colors.danger)
        SelectionContainer { T(message, style = Text.sm, color = colors.danger) }
    }
}

@Composable
private fun StopLine(icon: dev.kemiri.assistant.ui.icons.LucideIcon, text: String, color: Color) {
    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, size = 14.dp, tint = color)
        T(text, style = Text.sm, color = color)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TurnFooter(messages: List<AssistantMessage>, modelName: (String, String) -> String, chat: String?, title: String?) {
    val colors = AssistantTheme.colors
    val text = remember(messages) { assistantText(messages) }
    val input = messages.sumOf { it.usage.input + it.usage.cacheRead }
    val output = messages.sumOf { it.usage.output }
    val cost = messages.sumOf { it.usage.costTotal }
    val endedAt = messages.lastOrNull()?.endedAt
    val elapsed = endedAt?.let { it - messages.first().timestamp }
    val models = messages.map { modelName(it.provider, it.model) }.distinct()
    CompositionLocalProvider(LocalContentColor provides colors.fgSubtle) {
        FlowRow(
            Modifier.padding(top = 4.dp).graphicsLayer { alpha = 0.8f },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            if (text.isNotEmpty()) Row(Modifier.graphicsLayer { translationX = -6.dp.toPx() }) {
                CopyButton({ text })
                if (chat != null) SpeakButton(chat, messages.first().timestamp, title)
            }
            if (endedAt != null) T(timeText(endedAt), style = Text.xs)
            if (elapsed != null) T(duration(elapsed), style = Text.xs)
            T(models.joinToString(" → "), style = Text.xs)
            if (output > 0) T("↑${compact(input)} ↓${compact(output)}", style = Text.xs)
            if (cost > 0) T("$" + if (cost < 0.01) "%.4f".format(cost) else "%.2f".format(cost), style = Text.xs)
        }
    }
}

/**
 * The model's reasoning, folded: "Thinking…" shimmers while it streams,
 * with its last two lines as a preview; tap to read it all.
 */
@Composable
fun ThinkingBlock(block: ThinkingContent, active: Boolean) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    val text = block.thinking.trim()
    val preview = remember(text) { text.lines().filter { it.isNotBlank() }.takeLast(2).joinToString(" ") }
    val turn by animateFloatAsState(if (open) 90f else 0f, spring(stiffness = 600f), label = "chevron")
    Column(Modifier.padding(vertical = 6.dp).animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))) {
        Row(
            Modifier.clip(RoundedCornerShape(50))
                .clickable(remember { MutableInteractionSource() }, indication = null, enabled = text.isNotEmpty() || block.redacted) { open = !open }
                .padding(vertical = 4.dp).padding(end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(Lucide.Brain, size = 14.dp, tint = if (active) colors.accent3 else colors.fgSubtle)
            if (active) ShimmerText(stringResource(R.string.thinking), textStyle(0.8125f, weight = 500))
            else T(stringResource(if (block.redacted) R.string.thinking_redacted else R.string.thought), style = textStyle(0.8125f, weight = 500), color = colors.fgSubtle)
            if (text.isNotEmpty()) Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgSubtle)
        }
        if (open && text.isNotEmpty()) {
            // border-left: 2px.
            Box(Modifier.padding(start = 6.dp, top = 4.dp).drawBehind { drawRect(colors.border, size = Size(2.dp.toPx(), size.height)) }) {
                SelectionContainer {
                    Markdown(text, Modifier.padding(start = 18.dp), streaming = active, fontSize = 14.4.sp, color = colors.fgMuted)
                }
            }
        } else if (active && preview.isNotEmpty()) {
            T(
                preview,
                Modifier.padding(start = 20.dp, top = 2.dp),
                style = textStyle(0.8125f, 1.625f).copy(fontStyle = FontStyle.Italic),
                color = colors.fgSubtle.copy(alpha = 0.8f),
                maxLines = 2,
            )
        }
    }
}
