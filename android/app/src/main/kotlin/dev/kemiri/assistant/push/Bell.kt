package dev.kemiri.assistant.push

import dev.kemiri.assistant.ui.LocalAssistantName
import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme

/**
 * The bell in the chat list's footer (`Sidebar.svelte`): rings in indigo
 * when on, crossed out when the system blocks notifications, hidden where
 * push can't work.
 */
@Composable
fun Bell(push: Push) {
    if (push.state == PushState.Unsupported) return
    val colors = AssistantTheme.colors
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { push.enable(it) }
    val label = stringResource(
        when (push.state) {
            PushState.On -> R.string.notifications_disable
            PushState.Blocked -> R.string.notifications_blocked
            else -> R.string.notifications_enable
        }, LocalAssistantName.current,
    )
    Chip(
        {
            when {
                push.state == PushState.On -> push.disable()
                Build.VERSION.SDK_INT >= 33 -> permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                else -> push.enable(true)
            }
        },
        height = 28.dp,
        padding = PaddingValues(horizontal = 8.dp),
        enabled = !push.busy && push.state != PushState.Blocked,
        color = if (push.state == PushState.On) colors.accent2 else colors.fgSubtle,
        label = label,
    ) {
        AnimatedContent(push.state, transitionSpec = { (fadeIn() + scaleIn(initialScale = 0.6f)) togetherWith fadeOut() }, label = "bell") { state ->
            Icon(
                when (state) {
                    PushState.On -> Lucide.BellRing
                    PushState.Blocked -> Lucide.BellOff
                    else -> Lucide.Bell
                },
                size = 14.dp,
            )
        }
    }
}
