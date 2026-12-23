package dev.kemiri.assistant.ui.reminders

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.phone.whoOf
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text

/** Where a reminder came from, to open: the notification it is about, or the chat it was set in. */
sealed interface Origin {
    data class Notification(val id: Long) : Origin
    data class Chat(val id: String) : Origin
}

/** Opens a reminder's origin over the current screen, so back returns to the reminder. */
fun openOrigin(vm: AppViewModel, origin: Origin) = when (origin) {
    is Origin.Notification -> vm.push(Route.PhoneNotifications(origin.id))
    is Origin.Chat -> vm.push(Route.Chat(origin.id))
}

/**
 * Where a reminder came from, on one line (`ReminderOrigin.svelte`): the
 * newest notification it is about, the chat it was set in, or the user. A
 * tap opens the notification or chat while it is kept.
 */
@Composable
fun ReminderOrigin(reminder: Reminder, modifier: Modifier = Modifier, onOpen: (Origin) -> Unit) {
    val colors = AssistantTheme.colors
    val newest = reminder.notifications.lastOrNull()
    val chat = reminder.chat
    val (icon, label, origin) = when {
        newest != null -> {
            val who = whoOf(newest.asNotification())
            val more = reminder.notifications.size - 1
            Triple(
                if (reminder.by == "triage") Lucide.Sparkles else Lucide.Smartphone,
                (if (who == newest.app) newest.app else "${newest.app} · $who") + if (more > 0) " +$more" else "",
                Origin.Notification(newest.id).takeIf { newest.kept },
            )
        }
        chat != null -> Triple(Lucide.MessageSquare, chat.title ?: stringResource(R.string.reminder_origin_chat), Origin.Chat(chat.id).takeIf { chat.kept })
        else -> Triple(Lucide.UserRound, stringResource(R.string.reminder_origin_you), null)
    }
    val hint = when {
        newest != null && origin != null -> stringResource(R.string.reminder_open_notification)
        chat != null && origin != null -> stringResource(R.string.reminder_open_chat)
        else -> null
    }
    Row(
        modifier.clip(RoundedCornerShape(6.dp))
            .then(if (origin != null) Modifier.clickable(onClickLabel = hint, role = Role.Button) { onOpen(origin) } else Modifier)
            .padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(icon, size = 12.dp, tint = colors.fgSubtle)
        T(label, style = Text.xs, color = if (origin != null) colors.fgMuted else colors.fgSubtle, truncate = true)
        if (origin != null) Icon(Lucide.ChevronRight, size = 12.dp, tint = colors.fgSubtle)
    }
}
