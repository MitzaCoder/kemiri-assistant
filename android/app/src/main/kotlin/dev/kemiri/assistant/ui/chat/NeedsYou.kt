package dev.kemiri.assistant.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.offline.ChatModel
import dev.kemiri.assistant.offline.CheckinsChange
import dev.kemiri.assistant.offline.DeleteChat
import dev.kemiri.assistant.offline.NeedsYou
import dev.kemiri.assistant.offline.NeedsYouKind
import dev.kemiri.assistant.offline.NewChat
import dev.kemiri.assistant.offline.ReminderAction
import dev.kemiri.assistant.offline.ReminderChange
import dev.kemiri.assistant.offline.SendMessage
import dev.kemiri.assistant.offline.SettingsChange
import dev.kemiri.assistant.offline.TagsChange
import dev.kemiri.assistant.offline.TaskAction
import dev.kemiri.assistant.offline.TaskChange
import dev.kemiri.assistant.offline.TriageChange
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.components.Sheet
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * What the user decides about (`docs/OFFLINE.md`): changes made offline that
 * met others made elsewhere, changes to what was deleted elsewhere, and
 * changes the server refused. Each says what the user did, what happened,
 * and offers to keep theirs or let it go.
 */
@Composable
fun NeedsYouSheet(vm: AppViewModel, open: Boolean, onClose: () -> Unit) {
    val entries = vm.offline.needsYou
    // Closes by itself once the last is decided.
    Sheet(open && entries.isNotEmpty(), onClose, stringResource(R.string.needs_you_title)) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            T(stringResource(R.string.needs_you_intro), style = Text.sm, color = AssistantTheme.colors.fgMuted)
            for (entry in entries) Entry(vm, entry)
        }
    }
}

@Composable
private fun Entry(vm: AppViewModel, entry: NeedsYou) {
    val colors = AssistantTheme.colors
    val locale = LocalConfiguration.current.locales[0]
    val change = entry.change
    val current = entry.current as? JsonObject
    fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    val chatTitle = { id: String -> vm.sessions?.firstOrNull { it.id == id }?.title ?: "" }
    val reminder = (change as? ReminderChange)?.let { c -> vm.offline.reminders?.firstOrNull { it.id == c.reminder } }
    val time = { ms: Long -> Schedule.formatRunTime(ms, locale) }

    val what = when (change) {
        is ReminderChange -> stringResource(R.string.needs_you_reminder, change.text ?: reminder?.text ?: current?.str("text") ?: "")
        is TaskChange -> stringResource(R.string.needs_you_task, change.input?.title ?: current?.str("title") ?: "")
        is SendMessage -> chatTitle(change.chat).takeIf { it.isNotEmpty() }
            ?.let { stringResource(R.string.needs_you_message, it) } ?: stringResource(R.string.needs_you_message_deleted)
        is NewChat -> stringResource(R.string.needs_you_new_chat)
        is TagsChange, is ChatModel, is DeleteChat -> stringResource(R.string.needs_you_chat, chatTitle((change as? TagsChange)?.chat ?: (change as? ChatModel)?.chat ?: (change as DeleteChat).chat))
        is SettingsChange -> stringResource(R.string.needs_you_settings_models)
        is CheckinsChange -> stringResource(R.string.needs_you_settings_checkins)
        is TriageChange -> stringResource(R.string.needs_you_settings_triage)
    }
    val did = when (change) {
        is ReminderChange -> when (change.action) {
            ReminderAction.Create -> stringResource(R.string.needs_you_did_set, time(change.at ?: 0))
            ReminderAction.Set -> change.at?.let { stringResource(R.string.needs_you_did_moved, time(it)) } ?: stringResource(R.string.needs_you_did_accepted)
            ReminderAction.Done -> stringResource(R.string.needs_you_did_done)
            ReminderAction.Cancel -> stringResource(R.string.needs_you_did_cancelled)
            ReminderAction.Delete -> stringResource(R.string.needs_you_did_deleted)
        }
        is TaskChange -> when (change.action) {
            TaskAction.Create, TaskAction.Save -> stringResource(R.string.needs_you_did_changed)
            TaskAction.Enabled -> stringResource(if (change.enabled == true) R.string.needs_you_did_resumed else R.string.needs_you_did_paused)
            TaskAction.Delete -> stringResource(R.string.needs_you_did_deleted)
        }
        is SendMessage -> "“${change.text.take(200)}”"
        is DeleteChat -> stringResource(R.string.needs_you_did_deleted)
        else -> stringResource(R.string.needs_you_did_changed)
    }
    val happened = when (entry.kind) {
        NeedsYouKind.Conflict -> when {
            change is ReminderChange && current != null -> {
                val status = when (current.str("status")) {
                    "fired" -> stringResource(R.string.reminder_status_fired)
                    "done" -> stringResource(R.string.reminder_status_done)
                    "dismissed" -> stringResource(R.string.reminder_status_dismissed)
                    "cancelled" -> stringResource(R.string.reminder_status_cancelled)
                    "suggested" -> stringResource(R.string.needs_you_status_suggested)
                    else -> stringResource(R.string.needs_you_status_set)
                }
                stringResource(R.string.needs_you_now_reminder, status, current.str("at")?.toLongOrNull()?.let(time) ?: "")
            }
            change is DeleteChat -> stringResource(R.string.needs_you_now_chat_changed)
            entry.fields.isNotEmpty() -> stringResource(R.string.needs_you_now_fields, entry.fields.joinToString(", "))
            else -> stringResource(R.string.needs_you_now_changed)
        }
        NeedsYouKind.Gone -> stringResource(R.string.needs_you_now_gone)
        NeedsYouKind.Refused -> stringResource(R.string.needs_you_now_refused, entry.message)
    }

    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().background(colors.surface.fade(60f), shape).border(1.dp, colors.border, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(if (entry.kind == NeedsYouKind.Refused) Lucide.CircleAlert else Lucide.TriangleAlert, size = 14.dp, tint = colors.warning)
            T(what, Modifier.weight(1f), style = Text.sm.copy(fontWeight = FontWeight.SemiBold), color = colors.fg, maxLines = 2)
        }
        T(stringResource(R.string.needs_you_yours, timeText(change.madeAt), did), style = Text.sm, color = colors.fg)
        T(happened, style = Text.sm, color = colors.fgMuted)
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            val theirs = if (entry.kind == NeedsYouKind.Conflict) R.string.needs_you_keep_theirs else R.string.needs_you_let_go
            DialogButton(stringResource(theirs)) { vm.offline.letGo(entry) }
            if (vm.offline.canKeep(entry)) {
                val mine = when {
                    entry.kind == NeedsYouKind.Conflict -> R.string.needs_you_keep_mine
                    entry.kind == NeedsYouKind.Refused -> R.string.needs_you_try_again
                    change is SendMessage -> R.string.needs_you_new_chat_send
                    else -> R.string.needs_you_set_again
                }
                DialogButton(stringResource(mine), primary = true) { vm.offline.keepMine(entry) }
            }
        }
    }
}
