package dev.kemiri.assistant.ui.tasks

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.kemiri.assistant.R
import dev.kemiri.assistant.offline.TaskAction
import dev.kemiri.assistant.offline.orThrow
import dev.kemiri.assistant.data.Cron
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ModelUse
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.data.TaskInfo
import dev.kemiri.assistant.data.TaskInput
import dev.kemiri.assistant.data.TaskSchedule
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.DialogButton
import dev.kemiri.assistant.ui.chat.MenuRow
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.chat.Spinner
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Menu
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.Scrim
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset

/** Tasks' state for the page: the form that is open; the list is the phone's copy. */
private class TasksState {
    /** A task id, "new", or null: at most one form is open. */
    var editing by mutableStateOf<String?>(null)
}

/**
 * Scheduled tasks (`TasksView.svelte`): what runs when, with run now, edit,
 * pause and delete, and a form to create or change one.
 */
@Composable
fun TasksScreen(vm: AppViewModel, chrome: Chrome) {
    val colors = AssistantTheme.colors
    val state = remember { TasksState() }
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // The phone's copy, got again if it changed; offline, the list as it was.
    suspend fun refresh() {
        vm.offline.pull("tasks")
    }
    val error = vm.offline.error.takeIf { vm.offline.tasks == null && vm.offline.loaded }
    // Runs start and finish on the server; poll while the page is on screen.
    LaunchedEffect(Unit) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                refresh()
                delay(10_000)
            }
        }
    }
    val done: () -> Unit = {
        state.editing = null
        scope.launch { refresh() }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        PageHeader(chrome, stringResource(R.string.tasks_title)) {
            IconButton(Lucide.Plus, stringResource(R.string.task_new), { state.editing = "new" }, size = 36.dp, iconSize = 20.dp)
        }
        val width = dev.kemiri.assistant.ui.components.windowWidthDp()
        val side = ((width - 768) / 2).coerceAtLeast(0f).dp + if (width >= 640) 24.dp else 16.dp
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
            contentPadding = PaddingValues(start = side, end = side, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { T(stringResource(R.string.tasks_intro, LocalAssistantName.current), style = Text.sm, color = colors.fgMuted) }
            if (state.editing == "new") item(key = "new") { TaskForm(vm, null, done, Modifier.animateItem()) }
            val tasks = vm.offline.tasks
            when {
                tasks == null && error == null -> item { Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 32.dp, active = true) } }
                tasks == null -> item { T(error ?: "", style = Text.sm, color = colors.danger) }
                tasks.isEmpty() && state.editing != "new" -> item {
                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Lucide.CalendarClock, size = 32.dp, tint = colors.fgSubtle)
                        T(stringResource(R.string.tasks_empty), style = Text.sm, color = colors.fgSubtle)
                        Chip({ state.editing = "new" }, Modifier.border(1.dp, colors.border, CircleShape)) {
                            Icon(Lucide.Plus, size = 16.dp)
                            T(stringResource(R.string.task_new))
                        }
                    }
                }
                else -> items(tasks, key = { it.id }) { task ->
                    AnimatedContent(state.editing == task.id, Modifier.animateItem(), transitionSpec = { fadeIn(tween(200)) togetherWith fadeOut(tween(120)) }, label = "task") { editing ->
                        if (editing) TaskForm(vm, task, done)
                        else TaskCard(vm, task, onEdit = { state.editing = task.id }, onChanged = { scope.launch { refresh() } })
                    }
                }
            }
        }
    }
}

@Composable
private fun badge(task: TaskInfo, expired: Boolean): Pair<String, Boolean> {
    val loc = LocalConfiguration.current.locales[0]
    return when {
        task.enabled && task.nextRunAt != null -> stringResource(R.string.task_next, Schedule.formatRunTime(task.nextRunAt, loc)) to true
        expired -> stringResource(R.string.task_finished) to false
        else -> stringResource(R.string.task_paused) to false
    }
}

/** A task (`TaskCard.svelte`): its schedule and next run, the prompt folded, the last run, and actions. */
@Composable
private fun TaskCard(vm: AppViewModel, task: TaskInfo, onEdit: () -> Unit, onChanged: () -> Unit) {
    val colors = AssistantTheme.colors
    val loc = LocalConfiguration.current.locales[0]
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var expanded by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    var promptHeight by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val max = 128.dp
    val overflowing = with(density) { promptHeight.toDp() } > max + 16.dp
    val expired = (task.schedule as? TaskSchedule.Once)?.let { (Schedule.fromLocalTime(it.at) ?: 0) <= System.currentTimeMillis() } ?: false
    val schedule = when (val s = task.schedule) {
        is TaskSchedule.Cron -> stringResource(R.string.task_schedule_cron, s.cron)
        is TaskSchedule.Once -> stringResource(R.string.task_schedule_once, Schedule.fromLocalTime(s.at)?.let { Schedule.formatRunTime(it, loc) } ?: s.at)
    }
    val needsYou = stringResource(R.string.needs_you_toast)
    fun act(block: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            runCatching { block() }.onFailure { error = it.message }
            busy = false
            onChanged()
        }
    }
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.rise(task.id).fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape).padding(16.dp)) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                T(task.title, style = Text.base.copy(fontWeight = FontWeight.SemiBold), color = if (task.enabled) colors.fg else colors.fgMuted, truncate = true)
                androidx.compose.material3.Text(
                    androidx.compose.ui.text.buildAnnotatedString {
                        append(schedule)
                        pushStyle(androidx.compose.ui.text.SpanStyle(color = colors.fgSubtle))
                        append(" · ${stringResource(if (task.sessionId != null) R.string.task_runs_in_chat else R.string.task_runs_new_chat)}")
                        pop()
                    },
                    Modifier.padding(top = 2.dp),
                    style = Text.sm,
                    color = colors.fgMuted,
                )
            }
            val (label, live) = badge(task, expired)
            T(
                label,
                Modifier.clip(CircleShape).background(if (live) colors.accent2.fade(14f) else colors.surface2).padding(horizontal = 9.6.dp, vertical = 3.2.dp),
                style = textStyle(0.75f, weight = 550),
                color = if (live) colors.accent2 else colors.fgSubtle,
                maxLines = 1,
            )
        }
        // Prompts taller than 128 dp are cut off with a fade until expanded.
        Box(
            Modifier.padding(top = 12.dp).fillMaxWidth().animateContentSize(spring(stiffness = 500f, dampingRatio = 0.9f))
                .then(if (overflowing && !expanded) Modifier.heightIn(max = max).fadeBottom() else Modifier),
        ) {
            Markdown(
                task.prompt,
                Modifier.onSizeChanged { if (it.height > 0) promptHeight = maxOf(promptHeight, it.height) },
                fontSize = textStyle(0.875f).fontSize,
                lineHeight = 1.65f,
                color = colors.fgMuted,
                compactHeadings = true,
            )
        }
        if (overflowing) {
            T(
                stringResource(if (expanded) R.string.task_show_less else R.string.task_show_more),
                Modifier.padding(top = 4.dp).clickable { expanded = !expanded },
                style = textStyle(0.75f, weight = 500),
                color = colors.accent2,
            )
        }
        if (task.lastRunAt != null || task.running) {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                val style = textStyle(0.75f)
                if (task.running) Spinner(colors.accent3)
                task.lastRunAt?.let { T(stringResource(R.string.task_last_run, Schedule.formatRunTime(it, loc)), style = style, color = colors.fgSubtle) }
                task.lastStatus?.let { status ->
                    val label = stringResource(
                        when (status) {
                            "running" -> R.string.task_status_running
                            "done" -> R.string.task_status_done
                            "failed" -> R.string.task_status_failed
                            else -> R.string.task_status_missed
                        },
                    )
                    T("· $label", style = style, color = when (status) { "done" -> colors.success; "failed", "missed" -> colors.danger; else -> colors.fgSubtle })
                }
                task.lastSessionId?.let { id ->
                    T("· ${stringResource(R.string.task_open_chat)}", Modifier.clickable { vm.navigate(Route.Chat(id)) }, style = style, color = colors.fgSubtle)
                }
            }
            if (task.lastError != null && task.lastStatus != "done") T(task.lastError, Modifier.padding(top = 4.dp), style = textStyle(0.75f), color = colors.danger)
        }
        error?.let { T(it, Modifier.padding(top = 8.dp), style = textStyle(0.75f), color = colors.danger) }
        Row(Modifier.padding(top = 12.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Chip({ act { val id = vm.api.runTask(task.id); vm.navigate(Route.Chat(id)); vm.refreshSessions() } }, enabled = !busy && !task.running) {
                Icon(Lucide.Zap, size = 14.dp)
                T(stringResource(R.string.task_run_now))
            }
            Chip(onEdit, enabled = !busy) {
                Icon(Lucide.Pencil, size = 14.dp)
                T(stringResource(R.string.task_edit))
            }
            if (task.enabled || !expired) {
                Chip({ act { vm.offline.task(task, TaskAction.Enabled, enabled = !task.enabled).orThrow(needsYou) } }, enabled = !busy) {
                    Icon(if (task.enabled) Lucide.Pause else Lucide.Play, size = 14.dp)
                    T(stringResource(if (task.enabled) R.string.task_pause else R.string.task_resume))
                }
            }
            androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            Chip({ confirming = true }, enabled = !busy) {
                Icon(Lucide.Trash2, size = 14.dp)
                T(stringResource(R.string.task_delete))
            }
        }
    }
    if (confirming) {
        ConfirmDialog(
            stringResource(R.string.task_delete_confirm, task.title),
            confirm = stringResource(R.string.task_delete),
            onDismiss = { confirming = false },
        ) {
            confirming = false
            act { vm.offline.task(task, TaskAction.Delete).orThrow(needsYou) }
        }
    }
}

/** `mask-image: linear-gradient(to bottom, black 55%, transparent)`. */
private fun Modifier.fadeBottom() = graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
    drawContent()
    drawRect(Brush.verticalGradient(0.55f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
}

/**
 * A yes-or-no question in the app's dialog style (`ConfirmDialog.svelte`; the
 * web's tasks ask with `confirm()`), with a line of [detail] under it and a
 * red button when it cannot be undone.
 */
@Composable
fun ConfirmDialog(
    message: String,
    confirm: String,
    onDismiss: () -> Unit,
    detail: String? = null,
    danger: Boolean = false,
    onConfirm: () -> Unit,
) {
    dev.kemiri.assistant.ui.components.Overlay {
        val colors = AssistantTheme.colors
        androidx.activity.compose.BackHandler(onBack = onDismiss)
        val scrim = remember { androidx.compose.animation.core.MutableTransitionState(false) }.apply { targetState = true }
        val card = remember { androidx.compose.animation.core.MutableTransitionState(false) }.apply { targetState = true }
        Box(Modifier.fillMaxSize()) {
            Scrim(scrim, 0.45f, onDismiss)
            AnimatedVisibility(card, Modifier.align(Alignment.Center), enter = fadeIn(tween(150)) + androidx.compose.animation.scaleIn(tween(180), 0.96f), exit = fadeOut()) {
                val shape = RoundedCornerShape(24.dp)
                Column(
                    Modifier.padding(12.dp).widthIn(max = 448.dp).fillMaxWidth()
                        .dropShadow(shape, Shadow(radius = 40.dp, spread = (-12).dp, offset = DpOffset(0.dp, 10.dp), color = colors.shadow))
                        .clip(shape).background(colors.bg).border(1.dp, colors.border, shape).padding(20.dp),
                ) {
                    T(message, style = Text.lg.copy(fontWeight = FontWeight.SemiBold), color = colors.fg)
                    if (detail != null) T(detail, Modifier.padding(top = 8.dp), style = Text.sm, color = colors.fgMuted)
                    Row(Modifier.padding(top = 20.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                        DialogButton(stringResource(R.string.cancel), onClick = onDismiss)
                        DialogButton(confirm, primary = true, danger = danger, onClick = onConfirm)
                    }
                }
            }
        }
    }
}

// --------------------------------------------------------------------- form

private val PRESETS = listOf(
    R.string.task_preset_weekdays to "0 8 * * 1-5",
    R.string.task_preset_daily to "0 8 * * *",
    R.string.task_preset_mondays to "0 9 * * 1",
    R.string.task_preset_hourly to "0 * * * *",
)

/** A task's form (`TaskForm.svelte`): creates a task, or edits [task]. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun TaskForm(vm: AppViewModel, task: TaskInfo?, onDone: () -> Unit, modifier: Modifier = Modifier) {
    val colors = AssistantTheme.colors
    val needsYou = stringResource(R.string.needs_you_toast)
    val loc = LocalConfiguration.current.locales[0]
    val scope = rememberCoroutineScope()
    val title = rememberTextFieldState(task?.title ?: "")
    val prompt = rememberTextFieldState(task?.prompt ?: "")
    var kind by remember { mutableStateOf(if (task?.schedule is TaskSchedule.Cron) "cron" else "once") }
    var at by remember {
        mutableStateOf((task?.schedule as? TaskSchedule.Once)?.at ?: Schedule.toLocalTime(Schedule.parseRunTime("tomorrow 08:00")!!))
    }
    val cron = rememberTextFieldState((task?.schedule as? TaskSchedule.Cron)?.cron ?: "0 8 * * 1-5")
    var sessionId by remember { mutableStateOf(task?.sessionId) }
    var modelKey by remember { mutableStateOf(task?.model?.let { "${it.provider}/${it.id}" }) }
    var enabled by remember { mutableStateOf(task?.enabled ?: true) }
    var previewing by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf<String?>(null) }

    // Changing the time is meant to schedule it: turn it back on.
    LaunchedEffect(Unit) { snapshotFlow { at }.collect { if (it != (task?.schedule as? TaskSchedule.Once)?.at) enabled = true } }

    val cronPreview = if (kind != "cron") null else runCatching {
        Cron(cron.text.toString()).nextRuns(3).joinToString(" · ") { Schedule.formatRunTime(it.toInstant().toEpochMilli(), loc) }
    }
    val models: List<ModelInfo> = (vm.catalog?.models ?: emptyList()).sortedWith(compareByDescending<ModelInfo> { it.favorite }.thenBy { it.name })
    // What a task without a model of its own runs with, as Settings → Models says.
    val defaultName = (vm.catalog?.uses?.get(ModelUse.Tasks.wire)?.runs?.model ?: vm.catalog?.defaultModel)?.let { d -> models.firstOrNull { it.provider == d.provider && it.id == d.id }?.name ?: d.id } ?: ""
    val chats = buildList {
        vm.sessions?.forEach { add(it.id to it.title) }
        task?.sessionId?.let { id -> if (none { it.first == id }) add(0, id to "") }
    }
    val errTitle = stringResource(R.string.task_error_title)
    val errPrompt = stringResource(R.string.task_error_prompt, LocalAssistantName.current)
    val errTime = stringResource(R.string.task_error_time)
    val errPast = stringResource(R.string.task_error_past)
    val errCron = cronPreview?.exceptionOrNull()?.message?.let { stringResource(R.string.task_error_cron, it) }

    fun problem(): String? = when {
        title.text.isBlank() -> errTitle
        prompt.text.isBlank() -> errPrompt
        kind == "once" && Schedule.fromLocalTime(at) == null -> errTime
        kind == "once" && enabled && (Schedule.fromLocalTime(at) ?: 0) <= System.currentTimeMillis() -> errPast
        kind == "cron" && errCron != null -> errCron
        else -> null
    }

    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(70f)).border(1.dp, colors.accent2.fade(40f), shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Field(stringResource(R.string.task_title)) { Input(title) }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T(stringResource(R.string.task_prompt), Modifier.weight(1f), style = textStyle(0.8125f, weight = 550), color = colors.fgMuted)
                Segments(listOf(false to stringResource(R.string.task_write), true to stringResource(R.string.task_preview)), previewing, small = true) { previewing = it }
            }
            AnimatedContent(previewing, transitionSpec = { fadeIn(tween(150)) togetherWith fadeOut(tween(100)) }, label = "preview") { preview ->
                if (preview) {
                    val fieldShape = RoundedCornerShape(12.dp)
                    Box(Modifier.fillMaxWidth().heightIn(min = 154.dp).clip(fieldShape).background(colors.bg).border(1.dp, colors.border, fieldShape).padding(horizontal = 14.dp, vertical = 8.dp)) {
                        if (prompt.text.isBlank()) T(stringResource(R.string.task_preview_empty), style = Text.base, color = colors.fgSubtle)
                        else Markdown(prompt.text.toString(), fontSize = Text.base.fontSize, lineHeight = 1.65f, color = colors.fg)
                    }
                } else Input(prompt, lines = 6)
            }
            Hint("${stringResource(R.string.task_prompt_hint, LocalAssistantName.current)} ${stringResource(R.string.task_prompt_markdown)}")
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Segments(listOf("once" to stringResource(R.string.task_once), "cron" to stringResource(R.string.task_repeat)), kind, fill = true) { kind = it }
            if (kind == "once") {
                val shown = Schedule.fromLocalTime(at)?.let { Schedule.formatRunTime(it, loc) } ?: at
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PickerField(shown.substringBeforeLast(",", shown), Modifier.weight(1f)) { picking = "date" }
                    PickerField(at.takeLast(5), Modifier.widthIn(min = 96.dp)) { picking = "time" }
                }
                Hint(stringResource(R.string.task_time_zone, Schedule.TIME_ZONE))
            } else {
                Input(cron, mono = true)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    PRESETS.forEach { (label, pattern) ->
                        Chip({ cron.edit { replace(0, length, pattern) } }, Modifier.border(1.dp, colors.border, CircleShape), height = 28.dp) {
                            T(stringResource(label), style = textStyle(0.75f, weight = 500))
                        }
                    }
                }
                Hint(errCron ?: stringResource(R.string.task_next_runs, cronPreview?.getOrNull() ?: ""), danger = errCron != null)
                Hint(stringResource(R.string.task_cron_hint, Schedule.TIME_ZONE))
            }
        }
        Field(stringResource(R.string.task_chat)) {
            val label = sessionId?.let { id ->
                val t = chats.firstOrNull { it.first == id }?.second.orEmpty()
                if (t.isNotEmpty()) stringResource(R.string.task_chat_this, t) else stringResource(R.string.task_chat_other, id.take(8))
            } ?: stringResource(R.string.task_chat_new)
            Select(label, stringResource(R.string.task_chat)) { close ->
                MenuRow(sessionId == null, { sessionId = null; close() }) { T(stringResource(R.string.task_chat_new), style = Text.sm, color = colors.fg) }
                chats.forEach { (id, t) ->
                    MenuRow(sessionId == id, { sessionId = id; close() }) {
                        T(if (t.isNotEmpty()) stringResource(R.string.task_chat_this, t) else stringResource(R.string.task_chat_other, id.take(8)), style = Text.sm, color = colors.fg, truncate = true)
                    }
                }
            }
        }
        AnimatedVisibility(sessionId == null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Field(stringResource(R.string.task_model)) {
                val current = models.firstOrNull { "${it.provider}/${it.id}" == modelKey }
                Select(current?.let { "${it.name} · ${it.provider}" } ?: "${stringResource(R.string.task_model_default)} · $defaultName", stringResource(R.string.task_model)) { close ->
                    MenuRow(modelKey == null, { modelKey = null; close() }) { T("${stringResource(R.string.task_model_default)} · $defaultName", style = Text.sm, color = colors.fg, truncate = true) }
                    models.forEach { m ->
                        val key = "${m.provider}/${m.id}"
                        MenuRow(modelKey == key, { modelKey = key; close() }) { T("${m.name} · ${m.provider}", style = Text.sm, color = colors.fg, truncate = true) }
                    }
                }
            }
        }
        Row(Modifier.clickable(remember { MutableInteractionSource() }, indication = null) { enabled = !enabled }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val bg by animateColorAsState(if (enabled) colors.accent2 else colors.bg, label = "check")
            Box(Modifier.size(16.dp).clip(RoundedCornerShape(4.dp)).background(bg).border(1.dp, if (enabled) colors.accent2 else colors.borderStrong, RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) {
                if (enabled) Icon(Lucide.Check, size = 12.dp, tint = Color.White, strokeWidth = 3f)
            }
            T(stringResource(R.string.task_enabled), style = Text.sm, color = colors.fg)
        }
        error?.let { T(it, style = Text.sm, color = colors.danger) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            DialogButton(stringResource(R.string.cancel), onClick = onDone)
            DialogButton(stringResource(R.string.task_save), primary = true, enabled = !saving) {
                error = problem()
                if (error != null) return@DialogButton
                saving = true
                val model = models.firstOrNull { "${it.provider}/${it.id}" == modelKey }
                scope.launch {
                    val input = TaskInput(
                        title = title.text.toString(),
                        prompt = prompt.text.toString(),
                        schedule = if (kind == "once") TaskSchedule.Once(at) else TaskSchedule.Cron(cron.text.toString()),
                        sessionId = sessionId,
                        model = model?.ref,
                        thinkingLevel = task?.thinkingLevel,
                        enabled = enabled,
                    )
                    // Offline too: saved when the network is back, shown meanwhile.
                    runCatching { vm.offline.task(task, if (task == null) TaskAction.Create else TaskAction.Save, input).orThrow(needsYou) }
                        .onSuccess { onDone() }.onFailure { error = it.message }
                    saving = false
                }
            }
        }
    }

    when (picking) {
        "date" -> {
            val current = LocalDate.parse(at.take(10))
            val dateState = rememberDatePickerState(current.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
            DatePickerDialog(
                onDismissRequest = { picking = null },
                confirmButton = {
                    TextButton({
                        dateState.selectedDateMillis?.let { ms ->
                            val d = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate()
                            at = "${d}T${at.takeLast(5)}"
                        }
                        picking = null
                    }) { T(stringResource(R.string.task_save), color = colors.accent2) }
                },
                dismissButton = { TextButton({ picking = null }) { T(stringResource(R.string.cancel), color = colors.fgMuted) } },
            ) { DatePicker(dateState) }
        }
        "time" -> {
            val time = LocalTime.parse(at.takeLast(5))
            val timeState = rememberTimePickerState(time.hour, time.minute, is24Hour = true)
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { picking = null },
                confirmButton = {
                    TextButton({
                        at = "${at.take(10)}T%02d:%02d".format(timeState.hour, timeState.minute)
                        picking = null
                    }) { T(stringResource(R.string.task_save), color = colors.accent2) }
                },
                dismissButton = { TextButton({ picking = null }) { T(stringResource(R.string.cancel), color = colors.fgMuted) } },
                text = { TimePicker(timeState) },
                containerColor = colors.bg,
            )
        }
    }
}

@Composable
private fun Field(label: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        T(label, style = textStyle(0.8125f, weight = 550), color = AssistantTheme.colors.fgMuted)
        content()
    }
}

@Composable
private fun Hint(text: String, danger: Boolean = false) =
    T(text, style = textStyle(0.75f), color = if (danger) AssistantTheme.colors.danger else AssistantTheme.colors.fgSubtle)

/** `.input`: a rounded field on --bg whose border turns indigo with focus. */
@Composable
private fun Input(state: TextFieldState, lines: Int = 1, mono: Boolean = false) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val border by animateColorAsState(if (focused) colors.accent2 else colors.border, tween(150), label = "input")
    val shape = RoundedCornerShape(12.dp)
    BasicTextField(
        state,
        Modifier.fillMaxWidth().clip(shape).background(colors.bg).border(1.dp, border, shape).padding(horizontal = 14.dp, vertical = 8.dp)
            .then(if (lines > 1) Modifier.heightIn(min = (lines * 26).dp) else Modifier),
        textStyle = Text.base.copy(color = colors.fg, fontFamily = if (mono) dev.kemiri.assistant.ui.theme.JetBrainsMono else Text.base.fontFamily),
        cursorBrush = SolidColor(colors.accent2),
        lineLimits = if (lines > 1) TextFieldLineLimits.MultiLine(lines) else TextFieldLineLimits.SingleLine,
        keyboardOptions = if (mono) KeyboardOptions(autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None) else KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        interactionSource = interaction,
    )
}

/** A field that opens a picker, drawn like the text inputs. */
@Composable
private fun PickerField(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.dp)
    T(
        text,
        modifier.clip(shape).background(colors.bg).border(1.dp, colors.border, shape).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        style = Text.base,
        color = colors.fg,
        maxLines = 1,
    )
}

/** A `<select>`: the choice as a field, the options in the app's menu. */
@Composable
private fun Select(label: String, title: String, options: @Composable (close: () -> Unit) -> Unit) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    Menu(open, { open = it }, title = title, trigger = { toggle ->
        val shape = RoundedCornerShape(12.dp)
        Row(
            Modifier.fillMaxWidth().clip(shape).background(colors.bg).border(1.dp, colors.border, shape).clickable(onClick = toggle).padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            T(label, Modifier.weight(1f), style = Text.base, color = colors.fg, truncate = true)
            Icon(Lucide.ChevronDown, size = 16.dp, tint = colors.fgSubtle)
        }
    }) { close ->
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(6.dp)) { item { Column { options(close) } } }
    }
}

/** `.segment`s: a pill of choices, the chosen one lifted onto --bg. */
@Composable
private fun <T> Segments(options: List<Pair<T, String>>, value: T, small: Boolean = false, fill: Boolean = false, onChange: (T) -> Unit) {
    val colors = AssistantTheme.colors
    Row(
        (if (fill) Modifier.fillMaxWidth() else Modifier).clip(CircleShape).background(colors.surface2).padding(if (small) 2.dp else 4.dp),
        horizontalArrangement = Arrangement.spacedBy(if (small) 2.dp else 4.dp),
    ) {
        for ((key, label) in options) {
            val on = key == value
            val bg by animateColorAsState(if (on) colors.bg else Color.Transparent, tween(150), label = "segment")
            Box(
                (if (fill) Modifier.weight(1f) else Modifier).height(if (small) 24.dp else 32.dp)
                    .then(if (on) Modifier.dropShadow(CircleShape, Shadow(radius = 3.dp, offset = DpOffset(0.dp, 1.dp), color = Color.Black.copy(alpha = 0.15f))) else Modifier)
                    .clip(CircleShape).background(bg).clickable { onChange(key) }.padding(horizontal = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                T(label, style = (if (small) textStyle(0.75f) else Text.sm).copy(fontWeight = FontWeight.Medium), color = if (on) colors.fg else colors.fgMuted, maxLines = 1)
            }
        }
    }
}
