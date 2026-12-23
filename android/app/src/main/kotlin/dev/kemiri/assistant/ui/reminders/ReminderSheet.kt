package dev.kemiri.assistant.ui.reminders

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.offline.ReminderAction
import dev.kemiri.assistant.offline.orThrow
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.Reminders
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.chat.DialogButton
import dev.kemiri.assistant.ui.chat.timeText
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.Sheet
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.phone.whoOf
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * What the reminder editor is for: a new reminder, about notifications
 * (which the assistant drafts it from) or from scratch, or one to change: a
 * suggestion to accept, one set, or one from the history to set again.
 */
sealed interface ReminderTarget {
    val key: String

    data class New(val sources: List<PhoneNotification> = emptyList()) : ReminderTarget {
        override val key get() = sources.firstOrNull()?.let { "n${it.id}" } ?: "new"
    }

    data class Edit(val reminder: Reminder) : ReminderTarget {
        override val key get() = "r${reminder.id}:${reminder.status}"
    }
}

/** Where picking another time starts: [at] while it is to come, else the first quick time. */
fun pickStart(at: Long, now: Long): Long = if (at > now) at else Reminders.presets(now).first().at

private enum class Drafting { New, Change }

private enum class Tone { Info, Warning, Danger }

private data class Note(val text: String, val tone: Tone)

/**
 * The web's `ReminderEditor.svelte` as a bottom sheet: a reminder's text,
 * its time from quick choices or any other, and what the user tells the assistant
 * to write or change, which a model drafts for them to look over. A new
 * one about notifications starts as the assistant's draft of them. [onClose] says
 * whether anything was saved.
 */
@Composable
fun ReminderSheet(vm: AppViewModel, target: ReminderTarget?, onClose: (Boolean) -> Unit) {
    // Kept while the sheet slides away.
    var shown by remember { mutableStateOf(target) }
    if (target != null) shown = target
    Sheet(target != null, { onClose(false) }) {
        val current = shown ?: return@Sheet
        key(current.key) { ReminderEditor(vm, current, onClose) }
    }
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun ReminderEditor(vm: AppViewModel, target: ReminderTarget, onClose: (Boolean) -> Unit) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0]
    val reminder = (target as? ReminderTarget.Edit)?.reminder
    val sources = when (target) {
        is ReminderTarget.New -> target.sources
        is ReminderTarget.Edit -> target.reminder.notifications.map { it.asNotification() }
    }
    val ids = remember(target) { sources.map { it.id } }
    /** A reminder the user writes themselves, with nothing for the assistant to draft from. */
    val blank = target is ReminderTarget.New && ids.isEmpty()
    /** Setting one from the history again. */
    val again = reminder?.past == true

    val text = rememberTextFieldState(reminder?.text ?: "")
    /** What the text was last set to from here; typed over, a later draft leaves it alone. */
    var written by remember { mutableStateOf(reminder?.text ?: "") }
    var at by remember { mutableLongStateOf(reminder?.at ?: 0L) }
    var picked by remember { mutableStateOf(false) }
    val asking = rememberTextFieldState()
    var drafting by remember { mutableStateOf<Drafting?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf<String?>(null) }
    var pickedDay by remember { mutableStateOf<LocalDate?>(null) }
    val now = System.currentTimeMillis()
    val presets = Reminders.presets(now)

    fun write(value: String) {
        text.setTextAndPlaceCursorAtEnd(value)
        written = value
    }

    val assistant = LocalAssistantName.current
    val failedDraft = stringResource(R.string.reminder_draft_failed)
    val failedChange = stringResource(R.string.reminder_change_failed)
    val failedNew = stringResource(R.string.reminder_draft_new_failed)
    val changed = stringResource(R.string.reminder_changed, LocalAssistantName.current)
    val drafted = stringResource(R.string.reminder_drafted, LocalAssistantName.current)

    if (target is ReminderTarget.New && !blank) {
        LaunchedEffect(Unit) {
            drafting = Drafting.New
            runCatching { vm.api.draftReminder(ids) }
                .onSuccess { draft ->
                    if (text.text.toString() == written) write(draft.text)
                    if (!picked) at = draft.at
                    if (!draft.drafted) note = Note(failedDraft.format(assistant, draft.error ?: ""), Tone.Warning)
                }
                .onFailure { note = Note(it.message ?: it.javaClass.simpleName, Tone.Danger) }
            drafting = null
        }
    }

    fun ask() {
        val instruction = asking.text.toString().trim()
        if (instruction.isEmpty() || drafting != null) return
        drafting = Drafting.Change
        note = null
        val fresh = text.text.isBlank()
        val failed = if (fresh) failedNew else failedChange
        scope.launch {
            val so = text.text.toString().trim().takeIf { it.isNotEmpty() && at > 0 }?.let { it to at }
            runCatching { vm.api.draftReminder(ids, so, instruction) }
                .onSuccess { draft ->
                    if (draft.drafted) {
                        write(draft.text)
                        at = draft.at
                        picked = true
                        asking.clearText()
                        note = Note(if (fresh) drafted else changed, Tone.Info)
                    } else note = Note(failed.format(assistant, draft.error ?: ""), Tone.Danger)
                }
                .onFailure { note = Note(failed.format(assistant, it.message ?: ""), Tone.Danger) }
            drafting = null
        }
    }

    fun run(block: suspend () -> Unit) {
        busy = true
        note = null
        scope.launch {
            runCatching { block() }
                .onSuccess { onClose(true) }
                .onFailure { note = Note(it.message ?: it.javaClass.simpleName, Tone.Danger) }
            busy = false
        }
    }

    val needsYou = stringResource(R.string.needs_you_toast)
    /** Does [action] to the reminder, offline too; a refusal shows as the note. */
    fun act(action: ReminderAction, text: String? = null, at: Long? = null, notifications: List<Long> = emptyList()) = run {
        vm.offline.remind(if (action == ReminderAction.Create) null else reminder, action, text, at, notifications).orThrow(needsYou)
    }

    val typed = text.text.toString().trim()
    val past = at in 1..now
    val ready = typed.isNotEmpty() && at > now && !busy
    fun save() = if (reminder != null) act(ReminderAction.Set, typed, at) else act(ReminderAction.Create, typed, at, ids)

    // A form reads better without the list showing through the glass.
    Column(Modifier.fillMaxWidth().background(colors.bg.fade(85f))) {
        Row(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(32.dp).clip(CircleShape).background(colors.accent2.fade(14f)), contentAlignment = Alignment.Center) {
                Icon(Lucide.AlarmClock, size = 16.dp, tint = colors.accent2)
            }
            T(
                stringResource(
                    when {
                        again -> R.string.reminder_again
                        target is ReminderTarget.New -> R.string.reminder_new
                        else -> R.string.reminder_edit
                    },
                ),
                Modifier.weight(1f),
                style = textStyle(1f, weight = 600),
                color = colors.fg,
                truncate = true,
            )
            IconButton(Lucide.X, stringResource(R.string.reminder_close), { onClose(false) }, size = 40.dp, iconSize = 18.dp)
        }

        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (sources.isNotEmpty()) {
                val newest = sources.reversed()
                Sources(newest.take(3))
                if (newest.size > 3)
                    T(
                        stringResource(R.string.reminder_sources_more, newest.size - 3),
                        Modifier.padding(horizontal = 12.dp),
                        style = Text.xs,
                        color = colors.fgSubtle,
                    )
            }
            if (reminder != null) ReminderOrigin(reminder, onOpen = { onClose(false); openOrigin(vm, it) })
            if (reminder?.suspect == true) Suspect()

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Label(stringResource(R.string.reminder_text))
                val interaction = remember { MutableInteractionSource() }
                val focused by interaction.collectIsFocusedAsState()
                val shape = RoundedCornerShape(12.dp)
                val waiting = drafting == Drafting.New && text.text.isEmpty()
                Box(
                    Modifier.fillMaxWidth().clip(shape).background(if (waiting) shimmer() else colors.bg)
                        .border(1.dp, if (focused) colors.accent2 else colors.border, shape)
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    if (text.text.isEmpty())
                        T(stringResource(if (waiting) R.string.reminder_drafting else R.string.reminder_text_placeholder, LocalAssistantName.current), style = Text.base, color = colors.fgSubtle)
                    BasicTextField(
                        text,
                        Modifier.fillMaxWidth().alpha(if (drafting == Drafting.Change) 0.6f else 1f),
                        enabled = drafting != Drafting.Change,
                        textStyle = Text.base.copy(color = colors.fg),
                        cursorBrush = SolidColor(colors.accent2),
                        lineLimits = TextFieldLineLimits.MultiLine(1, 5),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        onKeyboardAction = { if (ready) save() },
                        interactionSource = interaction,
                    )
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Label(stringResource(R.string.reminder_time))
                    when {
                        at > 0 -> T(Schedule.formatRunTime(at, locale), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = if (past) colors.warning else colors.fg)
                        drafting == Drafting.New -> Box(Modifier.width(112.dp).height(16.dp).clip(RoundedCornerShape(4.dp)).background(shimmer()))
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val labels = mapOf(
                        Reminders.Preset.Hour to stringResource(R.string.reminder_preset_hour),
                        Reminders.Preset.Evening to stringResource(R.string.reminder_preset_evening),
                        Reminders.Preset.Tomorrow to stringResource(R.string.reminder_preset_tomorrow),
                    )
                    for (preset in presets) {
                        Option(at == preset.at, enabled = drafting != Drafting.Change, onClick = { at = preset.at; picked = true }) {
                            T(labels.getValue(preset.id))
                            T(hourOf(preset.at), color = colors.fgSubtle, style = textStyle(0.8125f, weight = 500).copy(fontFeatureSettings = "tnum"))
                        }
                    }
                    Option(at > 0 && presets.none { it.at == at }, enabled = drafting != Drafting.Change, onClick = { picking = "date" }) {
                        Icon(Lucide.CalendarClock, size = 14.dp)
                        T(stringResource(R.string.reminder_preset_other))
                    }
                }
                if (past) T(stringResource(R.string.reminder_past), style = Text.xs, color = colors.warning)
            }

            Ask(asking, drafting, blank, ::ask)
            if (drafting == Drafting.Change)
                T(stringResource(if (text.text.isBlank()) R.string.reminder_drafting else R.string.reminder_changing, LocalAssistantName.current), Modifier.padding(horizontal = 4.dp).padding(top = 0.dp), style = Text.xs, color = colors.fgSubtle)
            note?.let {
                val tint = when (it.tone) {
                    Tone.Info -> colors.fgSubtle
                    Tone.Warning -> colors.warning
                    Tone.Danger -> colors.danger
                }
                T(it.text, Modifier.padding(horizontal = 4.dp), style = Text.xs, color = tint)
            }
        }

        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            when {
                reminder?.suggested == true -> Chip({ act(ReminderAction.Cancel) }, height = 40.dp, enabled = !busy) {
                    Icon(Lucide.X, size = 16.dp)
                    T(stringResource(R.string.reminder_dismiss), style = textStyle(0.875f, weight = 550))
                }
                reminder?.set == true -> {
                    Chip({ act(ReminderAction.Cancel) }, height = 40.dp, enabled = !busy) {
                        Icon(Lucide.X, size = 16.dp)
                        T(stringResource(R.string.cancel), style = textStyle(0.875f, weight = 550))
                    }
                    Chip({ act(ReminderAction.Done) }, height = 40.dp, enabled = !busy) {
                        Icon(Lucide.CircleCheck, size = 16.dp)
                        T(stringResource(R.string.reminder_mark_done), style = textStyle(0.875f, weight = 550))
                    }
                }
                again -> Chip({ act(ReminderAction.Delete) }, height = 40.dp, enabled = !busy) {
                    Icon(Lucide.Trash2, size = 16.dp)
                    T(stringResource(R.string.reminder_remove), style = textStyle(0.875f, weight = 550))
                }
            }
            Box(Modifier.weight(1f))
            val saveLabel = when {
                again -> R.string.reminder_again
                reminder?.set == true -> R.string.reminder_save
                reminder?.suggested == true -> R.string.reminder_accept
                else -> R.string.reminder_set
            }
            DialogButton(stringResource(saveLabel), primary = true, enabled = ready) { save() }
        }
    }

    when (picking) {
        "date" -> {
            val start = LocalDate.parse(Schedule.toLocalTime(pickStart(at, now)).take(10))
            val state = rememberDatePickerState(start.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
            DatePickerDialog(
                onDismissRequest = { picking = null },
                confirmButton = {
                    TextButton({
                        pickedDay = state.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() } ?: start
                        picking = "time"
                    }) { T(stringResource(R.string.task_save), color = colors.accent2) }
                },
                dismissButton = { TextButton({ picking = null }) { T(stringResource(R.string.cancel), color = colors.fgMuted) } },
            ) { DatePicker(state) }
        }
        "time" -> {
            val start = LocalTime.parse(Schedule.toLocalTime(pickStart(at, now)).takeLast(5))
            val state = rememberTimePickerState(start.hour, start.minute, is24Hour = true)
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { picking = null },
                confirmButton = {
                    TextButton({
                        val day = pickedDay ?: LocalDate.now(Schedule.zone)
                        Schedule.fromLocalTime("${day}T%02d:%02d".format(state.hour, state.minute))?.let { at = it; picked = true }
                        picking = null
                    }) { T(stringResource(R.string.task_save), color = colors.accent2) }
                },
                dismissButton = { TextButton({ picking = null }) { T(stringResource(R.string.cancel), color = colors.fgMuted) } },
                text = { TimePicker(state) },
                containerColor = colors.bg,
            )
        }
    }
}

private val HOUR = DateTimeFormatter.ofPattern("HH:mm")

/** A quick time's hour: its label says the day. */
private fun hourOf(ms: Long) = HOUR.format(Instant.ofEpochMilli(ms).atZone(Schedule.zone))

/** The accent pulsing faintly, where the assistant is still writing. */
@Composable
private fun shimmer(): Color {
    val colors = AssistantTheme.colors
    val pulse by rememberInfiniteTransition(label = "drafting").animateFloat(4f, 14f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse")
    return colors.accent2.fade(pulse)
}

@Composable
private fun Label(text: String) = T(
    text.uppercase(LocalConfiguration.current.locales[0]),
    style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f),
    color = AssistantTheme.colors.fgSubtle,
)

/** The notifications a reminder is about, newest first; the page shows every one, the editor the newest [maxLines]. */
@Composable
internal fun Sources(sources: List<PhoneNotification>, maxLines: Int = 2) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().background(colors.fg.fade(4f), shape).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for (n in sources) {
            Column {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    T("${n.app} · ${whoOf(n)}", Modifier.weight(1f), style = Text.xs, color = colors.fgSubtle, truncate = true)
                    T(timeText(n.postedAt), style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
                }
                n.text?.let { T(it, style = Text.sm, color = colors.fgMuted, maxLines = maxLines) }
            }
        }
    }
}

@Composable
internal fun Suspect() {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().background(colors.warning.fade(8f), shape).border(1.dp, colors.warning.fade(40f), shape)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.TriangleAlert, Modifier.padding(top = 1.dp), size = 14.dp, tint = colors.warning)
        T(stringResource(R.string.reminder_suspect, LocalAssistantName.current), style = Text.xs, color = colors.fg)
    }
}

/** A quick time: a pill, outlined in the accent once chosen. */
@Composable
private fun Option(selected: Boolean, enabled: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) {
    val colors = AssistantTheme.colors
    val border by animateColorAsState(if (selected) colors.accent2 else colors.border, tween(150), label = "option")
    val bg by animateColorAsState(if (selected) colors.accent2.fade(10f) else Color.Transparent, tween(150), label = "option-bg")
    Row(
        Modifier.height(36.dp).clip(CircleShape).background(bg).border(1.dp, border, CircleShape)
            .clickable(enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .semantics { this.selected = selected }
            .alpha(if (enabled) 1f else 0.5f)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        androidx.compose.runtime.CompositionLocalProvider(
            androidx.compose.material3.LocalTextStyle provides textStyle(0.8125f, weight = 500),
            androidx.compose.material3.LocalContentColor provides if (selected) colors.fg else colors.fgMuted,
        ) { content() }
    }
}

/**
 * "Tell the assistant what to change", or, for a reminder from scratch
 * ([blank]), what to remind of: one line, sent with the round button or
 * the keyboard.
 */
@Composable
private fun Ask(field: androidx.compose.foundation.text.input.TextFieldState, drafting: Drafting?, blank: Boolean, onSend: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val shape = RoundedCornerShape(16.dp)
    val label = stringResource(if (blank) R.string.reminder_ask_new else R.string.reminder_ask, LocalAssistantName.current)
    val send = stringResource(R.string.reminder_ask_send, LocalAssistantName.current)
    val canSend = field.text.isNotBlank() && drafting == null
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(shape).background(colors.accent2.fade(4f))
            .border(1.dp, if (focused) colors.accent2 else colors.accent2.fade(30f), shape)
            .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.Sparkles, size = 16.dp, tint = colors.accent2)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (field.text.isEmpty())
                T(stringResource(if (blank) R.string.reminder_ask_new_placeholder else R.string.reminder_ask_placeholder), style = Text.base, color = colors.fgSubtle, truncate = true)
            BasicTextField(
                field,
                Modifier.fillMaxWidth().semantics { contentDescription = label },
                enabled = drafting == null,
                textStyle = Text.base.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2),
                lineLimits = TextFieldLineLimits.SingleLine,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                onKeyboardAction = { onSend() },
                interactionSource = interaction,
            )
        }
        Box(
            Modifier.size(36.dp).alpha(if (canSend || drafting == Drafting.Change) 1f else 0.35f).clip(CircleShape).background(colors.grad())
                .clickable(enabled = canSend, role = Role.Button, onClick = onSend)
                .semantics { contentDescription = send },
            contentAlignment = Alignment.Center,
        ) {
            if (drafting == Drafting.Change) Orb(size = 18.dp, active = true)
            else Icon(Lucide.ArrowUp, size = 16.dp, tint = Color.White)
        }
    }
}
