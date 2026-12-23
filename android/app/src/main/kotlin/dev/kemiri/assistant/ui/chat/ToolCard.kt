package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.components.windowWidthDp
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalUriHandler
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.guardNoteOf
import dev.kemiri.assistant.data.NoteLinks
import dev.kemiri.assistant.data.RunningTool
import dev.kemiri.assistant.data.TASK_EDIT_TOOLS
import dev.kemiri.assistant.data.ToolCall
import dev.kemiri.assistant.data.ToolResultMessage
import dev.kemiri.assistant.data.images
import dev.kemiri.assistant.data.langFromPath
import dev.kemiri.assistant.data.shortPath
import dev.kemiri.assistant.data.splitNotice
import dev.kemiri.assistant.data.stripWidgetLines
import dev.kemiri.assistant.data.text
import dev.kemiri.assistant.data.toolSummary
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.ShimmerText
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
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

private enum class Status { Preparing, Running, Done, Error, Interrupted }

private val toolIcons = mapOf(
    "bash" to Lucide.Terminal, "read" to Lucide.FileText, "edit" to Lucide.FilePenLine, "write" to Lucide.FilePlus,
    "grep" to Lucide.Search, "find" to Lucide.FolderSearch, "ls" to Lucide.FolderTree,
    "schedule_task" to Lucide.CalendarClock, "list_tasks" to Lucide.CalendarClock, "update_task" to Lucide.CalendarClock,
    "delete_task" to Lucide.CalendarClock, "run_task" to Lucide.CalendarClock,
)

fun toolIcon(name: String): LucideIcon = toolIcons[name] ?: Lucide.Wrench

private val PrettyJson = kotlinx.serialization.json.Json { prettyPrint = true; prettyPrintIndent = "  " }

private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

/** `.section-label`: a small uppercase caption with an optional copy button. */
@Composable
fun SectionCaption(text: String, copy: String? = null) {
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        T(text.uppercase(), Modifier.weight(1f), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.04f), color = AssistantTheme.colors.fgSubtle, truncate = true)
        if (copy != null) CopyButton({ copy })
    }
}

/** Plain output, pre-wrapped, as `.output`; red for errors. */
@Composable
fun Output(text: String, error: Boolean = false) {
    SelectionContainer {
        T(
            text,
            Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 14.dp),
            style = textStyle(0.78f, 1.6f, mono = true),
            color = if (error) AssistantTheme.colors.danger else AssistantTheme.colors.fgMuted,
        )
    }
}

/** At most 24rem tall, scrolling inside, like `max-h-96 overflow-auto`. */
@Composable
fun Scrolled(content: @Composable () -> Unit) {
    Box(Modifier.heightIn(max = 384.dp).verticalScroll(rememberScrollState())) { content() }
}

/**
 * A tool call, folded into a header (icon, name, a one-line summary, the
 * status); open, it shows the command or arguments and the output. Failed
 * calls open by themselves until the user decides otherwise.
 */
private val NOTE_TOOLS = setOf("read", "edit", "write")

@Composable
fun ToolCard(call: ToolCall, result: ToolResultMessage?, running: RunningTool?, streaming: Boolean, cwd: String?) {
    val colors = AssistantTheme.colors
    val status = when {
        result != null -> if (result.isError) Status.Error else Status.Done
        running != null -> Status.Running
        streaming -> Status.Preparing
        else -> Status.Interrupted
    }
    var open by rememberSaveable(call.id) { mutableStateOf(false) }
    var touched by rememberSaveable(call.id) { mutableStateOf(false) }
    LaunchedEffect(status) { if (status == Status.Error && !touched) open = true }

    val args = call.arguments
    val summary = remember(call.name, args, cwd) { toolSummary(call.name, args, cwd) }
    val content = result?.content ?: running?.partial
    // Widget lines only reach the app in partial output; finished results no longer have them.
    val output = remember(content) { splitNotice(stripWidgetLines(content?.text() ?: "")) }
    val path = args.str("path")
    // Reads and edits of a note link to it, through the app's `/notes/…` link handling.
    val note = if (call.name in NOTE_TOOLS && path != null && status != Status.Error && status != Status.Preparing) NoteLinks.notePathOf(path) else null
    val links = LocalUriHandler.current
    val label = stringResource(
        when (status) {
            Status.Preparing -> R.string.tool_preparing
            Status.Running -> R.string.tool_running
            Status.Done -> R.string.tool_done
            Status.Error -> R.string.tool_failed
            Status.Interrupted -> R.string.tool_interrupted
        },
    )
    val wide = windowWidthDp() >= 640
    val tint = if (status == Status.Error) colors.danger else colors.accent2
    val iconTint by animateColorAsState(tint, label = "tool-tint")
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val headBg by animateColorAsState(if (pressed) colors.surface2.fade(60f) else Color.Transparent, tween(150), label = "tool-head")
    val turn by animateFloatAsState(if (open) 90f else 0f, spring(stiffness = 600f), label = "tool-chevron")
    val shape = RoundedCornerShape(16.dp)

    Column(Modifier.padding(vertical = 8.dp).fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape)) {
        Row(
            Modifier.fillMaxWidth().background(headBg)
                .clickable(interaction, indication = null) { touched = true; open = !open }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(iconTint.fade(12f)), contentAlignment = Alignment.Center) {
                Icon(toolIcon(call.name), size = 14.dp, tint = iconTint)
            }
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                T(call.name.ifEmpty { "…" }, style = textStyle(0.8125f, weight = 600), color = colors.fg)
                T(summary, style = textStyle(0.75f, mono = true), color = colors.fgMuted, truncate = true)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                AnimatedContent(status, transitionSpec = { (fadeIn() + scaleIn(initialScale = 0.5f)) togetherWith fadeOut() }, label = "tool-status") { s ->
                    when (s) {
                        Status.Preparing, Status.Running -> Spinner(colors.accent2)
                        Status.Done -> Icon(Lucide.Check, size = 14.dp, tint = colors.success)
                        Status.Error -> Icon(Lucide.X, size = 14.dp, tint = colors.danger)
                        Status.Interrupted -> Icon(Lucide.CircleStop, size = 14.dp, tint = colors.fgSubtle)
                    }
                }
                if (wide) T(label, style = Text.xs, color = colors.fgSubtle)
                Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgSubtle)
            }
            if (note != null) IconButton(Lucide.NotebookText, stringResource(R.string.note_open), { links.openUri(NoteLinks.href(note)) }, iconSize = 14.dp)
        }
        // What the command checker said the call does, before it ran.
        guardNoteOf(result?.details)?.let { (explanation, asked) ->
            val checked = stringResource(if (asked) R.string.guard_checked_asked else R.string.guard_checked)
            Row(
                Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp).semantics { contentDescription = checked },
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(Lucide.ShieldCheck, Modifier.padding(top = 1.dp), size = 14.dp, tint = colors.accent2)
                T(explanation, style = Text.xs, color = colors.fgMuted, maxLines = if (open) Int.MAX_VALUE else 2)
            }
        }

        AnimatedVisibility(open, enter = expandVertically(spring(stiffness = 500f, dampingRatio = 0.9f)) + fadeIn(), exit = shrinkVertically(tween(180)) + fadeOut(tween(120))) {
            Column(Modifier.fillMaxWidth().background(colors.bg.fade(40f))) {
                Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
                ToolBody(call, status, output, content?.images() ?: emptyList(), result, path, cwd)
            }
        }
    }
}

@Composable
private fun ToolBody(
    call: ToolCall,
    status: Status,
    output: Pair<String, String?>,
    images: List<dev.kemiri.assistant.data.ImageContent>,
    result: ToolResultMessage?,
    path: String?,
    cwd: String?,
) {
    val colors = AssistantTheme.colors
    val args = call.arguments
    when {
        call.name == "bash" -> {
            val command = args.str("command") ?: ""
            SectionCaption(stringResource(R.string.tool_command), command)
            CodeBlock(command, "bash", bare = true, streaming = status == Status.Preparing)
        }
        call.name == "edit" -> {
            val diff = (result?.details as? JsonObject)?.str("diff")
            if (diff != null) DiffView(diff)
            else (args["edits"] as? JsonArray)?.forEachIndexed { i, edit ->
                val e = edit as? JsonObject ?: return@forEachIndexed
                SectionCaption(stringResource(R.string.tool_edit_n, (i + 1).toString()))
                DiffView(
                    ((e.str("oldText") ?: "").lines().map { "- $it" } + (e.str("newText") ?: "").lines().map { "+ $it" }).joinToString("\n"),
                )
            }
        }
        call.name == "write" -> {
            val text = args.str("content") ?: ""
            SectionCaption(shortPath(path ?: "", cwd), text)
            Scrolled { CodeBlock(text, langFromPath(path), bare = true, streaming = status == Status.Preparing) }
        }
        call.name in TASK_EDIT_TOOLS -> TaskFields(args, status)
        call.name != "read" -> {
            SectionCaption(stringResource(R.string.tool_arguments))
            CodeBlock(PrettyJson.encodeToString(JsonElement.serializer(), args), "json", bare = true)
        }
    }

    val hasContent = result != null || output.first.isNotEmpty() || images.isNotEmpty()
    if (hasContent && call.name != "write" && (call.name != "edit" || status == Status.Error)) {
        val (body, notice) = output
        if (body.isNotEmpty()) {
            SectionCaption(stringResource(if (status == Status.Error) R.string.tool_error else R.string.tool_output), body)
            Scrolled {
                if (call.name == "read" && status != Status.Error) CodeBlock(body, langFromPath(path), bare = true)
                else Output(body, status == Status.Error)
            }
        }
        for (image in images) {
            val shape = RoundedCornerShape(12.dp)
            MessageImage(image, Modifier.padding(12.dp).clip(shape).border(1.dp, colors.border, shape), 320.dp)
        }
        if (notice != null) {
            T(notice, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp), style = Text.xs.copy(fontStyle = FontStyle.Italic), color = colors.fgSubtle)
        }
    } else if (status == Status.Running) {
        ShimmerText("${stringResource(R.string.tool_running)}…", Text.xs, Modifier.padding(horizontal = 14.dp, vertical = 10.dp))
    }
}

/** schedule_task and update_task: their settings as a list, the prompt rendered. */
@Composable
private fun TaskFields(args: JsonObject, status: Status) {
    val colors = AssistantTheme.colors
    val fields = buildList {
        args.str("title")?.let { add(stringResource(R.string.task_title) to it) }
        args.str("at")?.let { add(stringResource(R.string.task_once) to it) }
        args.str("cron")?.let { add(stringResource(R.string.task_cron) to it) }
        when (args.str("chat")) {
            "this" -> add(stringResource(R.string.task_chat) to stringResource(R.string.task_runs_in_chat))
            "new" -> add(stringResource(R.string.task_chat) to stringResource(R.string.task_runs_new_chat))
        }
        (args["enabled"] as? JsonPrimitive)?.booleanOrNull?.let { add(stringResource(R.string.task_enabled) to stringResource(if (it) R.string.yes else R.string.no)) }
        args.str("id")?.let { add("ID" to it) }
    }
    if (fields.isNotEmpty()) {
        Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for ((name, value) in fields) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    T(name, style = textStyle(0.8125f), color = colors.fgSubtle)
                    T(value, Modifier.weight(1f), style = textStyle(0.8125f), color = colors.fg)
                }
            }
        }
    }
    args.str("prompt")?.let { prompt ->
        SectionCaption(stringResource(R.string.task_prompt), prompt)
        Scrolled {
            Markdown(prompt, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 12.dp), streaming = status == Status.Preparing, fontSize = textStyle(0.875f).fontSize, lineHeight = 1.65f, color = colors.fg, compactHeadings = true)
        }
    }
}

/** `LoaderCircle` spinning, as `animate-spin`. */
@Composable
fun Spinner(tint: Color, size: androidx.compose.ui.unit.Dp = 14.dp) {
    val angle by rememberInfiniteTransition(label = "spin").animateFloat(
        0f, 360f, infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart), label = "spin-angle",
    )
    Icon(Lucide.LoaderCircle, Modifier.graphicsLayer { rotationZ = angle }, size = size, tint = tint)
}

/** pi's display diff: `[+- ]<line number> <text>` lines, `...` for gaps. */
@Composable
fun DiffView(diff: String) {
    val colors = AssistantTheme.colors
    val lines = remember(diff) {
        diff.lines().map { line ->
            val marker = line.firstOrNull()
            val match = Regex("^[+\\- ](\\s*\\d+)?\\s?(.*)$").find(line)
            val kind = when (marker) { '+' -> 1; '-' -> -1; else -> 0 }
            if (match == null || Regex("^\\s*\\.\\.\\.$").matches(line)) Triple(2, "", "⋯")
            else Triple(kind, match.groupValues[1].trim(), match.groupValues[2])
        }
    }
    val style = textStyle(0.78f, 1.6f, mono = true)
    Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 8.dp)) {
        Column {
            for ((kind, number, text) in lines) {
                val bg = when (kind) { 1 -> colors.success.fade(13f); -1 -> colors.danger.fade(12f); else -> Color.Transparent }
                Row(Modifier.background(bg)) {
                    T(number, Modifier.width(40.dp).padding(end = 8.dp), style = style.copy(textAlign = androidx.compose.ui.text.style.TextAlign.End), color = colors.fgSubtle)
                    T(
                        when (kind) { 1 -> "+"; -1 -> "−"; else -> "" },
                        Modifier.width(16.dp),
                        style = style.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                        color = when (kind) { 1 -> colors.success; -1 -> colors.danger; else -> colors.fgSubtle },
                    )
                    T(text.replace("\t", "    "), Modifier.padding(end = 16.dp), style = style, color = if (kind == 2) colors.fgSubtle else colors.fg, truncate = false, maxLines = 1)
                }
            }
        }
    }
}
