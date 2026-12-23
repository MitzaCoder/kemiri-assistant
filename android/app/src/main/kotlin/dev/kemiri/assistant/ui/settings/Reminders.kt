package dev.kemiri.assistant.ui.settings

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.TriageState
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.TriageChange
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.orThrow
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import kotlinx.coroutines.launch

/**
 * The web's `ReminderSettings.svelte`: whether the assistant reads new
 * notifications to suggest reminders, how its last run went, and the way
 * to the model that reads them ([onModels]).
 */
@Composable
internal fun RemindersSection(vm: AppViewModel, onSaved: () -> Unit, onModels: () -> Unit) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0]
    // The phone's copy until the server's comes; offline, it stays.
    var state by remember { mutableStateOf(vm.offline.triage) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { runCatching { vm.api.triage() }.onSuccess { state = it }.onFailure { if (state == null) error = it.message } }
    val failed = stringResource(R.string.settings_save_failed)
    val needsYou = stringResource(R.string.needs_you_toast)

    Heading(stringResource(R.string.settings_tab_reminders))
    Card {
        val current = state
        val detail = when {
            current?.enabled == true && current.lastError != null -> stringResource(R.string.settings_triage_failed, current.lastError)
            current?.enabled == true && current.lastRunAt != null ->
                stringResource(R.string.settings_triage_last, Schedule.formatRunTime(current.lastRunAt, locale))
            else -> null
        }
        SettingRow(stringResource(R.string.settings_triage), stringResource(R.string.settings_triage_hint, LocalAssistantName.current)) {
            Switch(current?.enabled == true, stringResource(R.string.settings_triage), enabled = current != null && !busy) {
                busy = true
                error = null
                scope.launch {
                    runCatching {
                        val now = current!!
                        // Offline too: switched when the network is back, shown meanwhile.
                        when (val o = vm.offline.submit(TriageChange(changeId(), System.currentTimeMillis(), !now.enabled, now.enabled)).orThrow(needsYou)) {
                            is Outcome.Sent -> o.result as TriageState
                            else -> now.copy(enabled = !now.enabled)
                        }
                    }
                        .onSuccess { state = it; onSaved(); vm.offline.pull("settings") }
                        .onFailure { error = failed.format(it.message ?: "") }
                    busy = false
                }
            }
        }
        if (detail != null)
            T(
                detail,
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
                style = Text.xs,
                color = if (current?.lastError != null) colors.danger else colors.fgSubtle,
            )
        Divider()
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button, onClick = onModels).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            T(stringResource(R.string.settings_triage_model), Modifier.weight(1f), style = Text.sm, color = colors.fgMuted)
            Icon(Lucide.ArrowRight, size = 16.dp, tint = colors.fgSubtle)
        }
    }
    error?.let { T(it, Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.sm, color = colors.danger) }
}
