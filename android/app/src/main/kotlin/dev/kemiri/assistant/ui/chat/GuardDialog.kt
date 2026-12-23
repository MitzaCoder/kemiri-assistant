package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.GuardCheck
import dev.kemiri.assistant.data.GuardReason
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowHeightDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The dialog's title for a call the guard asks about. */
@Composable
fun guardTitle(check: GuardCheck): String = when (check.tool) {
    "bash" -> stringResource(R.string.guard_title_bash)
    "write" -> stringResource(R.string.guard_title_write)
    "edit" -> stringResource(R.string.guard_title_edit)
    else -> stringResource(R.string.guard_title_tool, check.tool)
}

/** A reason the guard asks, in words: the checker's own when it gave them. */
@Composable
private fun reasonText(reason: GuardReason): String {
    if (reason.code == "checker" && reason.text != null) return reason.text
    return stringResource(
        when (reason.code) {
            "sends-data" -> R.string.guard_reason_sends_data
            "deletes" -> R.string.guard_reason_deletes
            "system" -> R.string.guard_reason_system
            "assistant-files" -> R.string.guard_reason_assistant_files
            "runs-written-file" -> R.string.guard_reason_runs_written_file
            "train-order" -> R.string.guard_reason_train_order
            "serves-network" -> R.string.guard_reason_serves_network
            "unchecked" -> R.string.guard_reason_unchecked
            else -> R.string.guard_reason_checker
        },
    )
}

@Composable
private fun Caption(text: String, modifier: Modifier = Modifier) =
    T(text.uppercase(), modifier, style = textStyle(0.6875f, weight = 600, letterSpacing = 0.04f), color = AssistantTheme.colors.fgSubtle)

/**
 * The guard asking about a call (the web's `UiDialog` with `check`): what
 * it does in plain words, why it asks, and exactly what would run, open by
 * default and foldable; then "Allow for this chat" when it is offered,
 * "Don't allow" and "Allow".
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GuardBody(check: GuardCheck, onRespond: (JsonObject) -> Unit) {
    val colors = AssistantTheme.colors
    var open by rememberSaveable(check.action) { mutableStateOf(true) }
    val turn by animateFloatAsState(if (open) 90f else 0f, spring(stiffness = 600f), label = "guard-chevron")
    // Long commands scroll; the buttons stay.
    Column(
        Modifier.padding(top = 8.dp).heightIn(max = (windowHeightDp() * 0.6f).dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        check.explanation?.let { T(it, style = Text.base, color = colors.fg) }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Caption(stringResource(R.string.guard_why))
            for (reason in check.reasons) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Lucide.TriangleAlert, Modifier.padding(top = 2.dp), size = 14.dp, tint = colors.warning)
                    T(reasonText(reason), style = Text.sm, color = colors.fgMuted)
                }
            }
        }
        if (check.sources.isNotEmpty())
            T(stringResource(R.string.guard_sources, check.sources.joinToString(", "), LocalAssistantName.current), style = Text.xs, color = colors.fgSubtle)
        val shape = RoundedCornerShape(12.dp)
        Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.border, shape)) {
            Row(
                Modifier.fillMaxWidth().clickable { open = !open }.padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(Lucide.ChevronRight, Modifier.graphicsLayer { rotationZ = turn }, size = 14.dp, tint = colors.fgSubtle)
                Caption(stringResource(R.string.guard_action), Modifier.weight(1f))
                CopyButton({ check.action })
            }
            AnimatedVisibility(open, enter = expandVertically(), exit = shrinkVertically()) {
                SelectionContainer {
                    T(
                        check.action,
                        Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
                        style = textStyle(0.75f, 1.6f, mono = true),
                        color = colors.fgMuted,
                    )
                }
            }
        }
        check.skipsAt?.let { T(stringResource(R.string.guard_skips_at, timeText(it)), style = Text.xs, color = colors.fgSubtle) }
    }
    // Offline, the answer waits for the network (`docs/OFFLINE.md`): a late Allow is what the guard exists to prevent.
    val offline = !LocalContext.current.app.offline.reachable
    if (offline) T(stringResource(R.string.guard_offline), Modifier.padding(top = 16.dp), style = Text.sm, color = colors.warning)
    FlowRow(
        Modifier.fillMaxWidth().padding(top = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        check.scope?.let { scope ->
            DialogButton(stringResource(R.string.guard_allow_chat, scope.joinToString(", ")), enabled = !offline) {
                onRespond(buildJsonObject { put("confirmed", true); put("forChat", true) })
            }
        }
        DialogButton(stringResource(R.string.guard_deny), enabled = !offline) { onRespond(buildJsonObject { put("confirmed", false) }) }
        DialogButton(stringResource(R.string.guard_allow), primary = true, enabled = !offline) { onRespond(buildJsonObject { put("confirmed", true) }) }
    }
}
