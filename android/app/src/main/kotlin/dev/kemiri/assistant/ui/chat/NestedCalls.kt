package dev.kemiri.assistant.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.NestedCallView
import dev.kemiri.assistant.data.NestedStatus
import dev.kemiri.assistant.data.duration
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle

/**
 * The calls a codemode script made, under its card (`NestedCalls.svelte`):
 * each row names the tool and its arguments and shows running, done, failed
 * or unfinished; the one a guard asks about is marked as waiting for the
 * user. A finished script's calls come from its result, a running one's
 * from the stream.
 */
@Composable
fun NestedCalls(calls: List<NestedCallView>) {
    if (calls.isEmpty()) return
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.padding(vertical = 8.dp).fillMaxWidth().border(1.dp, colors.border, shape).background(colors.surface.fade(40f), shape),
    ) {
        SectionCaption(stringResource(R.string.nested_calls))
        for (call in calls) {
            Row(
                Modifier.fillMaxWidth()
                    .then(if (call.status == NestedStatus.Waiting) Modifier.background(colors.warning.fade(8f)) else Modifier)
                    .padding(start = (12 + call.depth * 16).dp, end = 12.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(toolIcon(call.name), size = 14.dp, tint = colors.fgSubtle)
                T(call.name, style = textStyle(0.75f, weight = 600, mono = true), color = colors.fg, maxLines = 1)
                T(
                    call.summary ?: stringResource(R.string.nested_arguments_large, call.argumentsBytes ?: 0L),
                    Modifier.weight(1f),
                    style = textStyle(0.75f, mono = true),
                    color = colors.fgMuted,
                    truncate = true,
                )
                if (call.durationMs != null && call.status != NestedStatus.Running && call.status != NestedStatus.Waiting) {
                    T(duration(call.durationMs), style = textStyle(0.6875f), color = colors.fgSubtle, maxLines = 1)
                }
                NestedStatusIcon(call.status)
                if (call.status == NestedStatus.Waiting) {
                    T(stringResource(R.string.nested_waiting), style = Text.xs, color = colors.warning, maxLines = 1)
                }
            }
            if (call.error != null) {
                T(
                    call.error,
                    Modifier.padding(start = (36 + call.depth * 16).dp, end = 12.dp, bottom = 4.dp),
                    style = Text.xs,
                    color = colors.danger,
                )
            }
        }
    }
}

/** The row's status mark, as `NestedCalls.svelte`'s icons. */
@Composable
private fun NestedStatusIcon(status: NestedStatus) {
    val colors = AssistantTheme.colors
    when (status) {
        NestedStatus.Running -> Spinner(colors.accent2)
        NestedStatus.Waiting -> Icon(Lucide.ShieldAlert, size = 14.dp, tint = colors.warning)
        NestedStatus.Done -> Icon(Lucide.Check, size = 14.dp, tint = colors.success)
        NestedStatus.Error -> Icon(Lucide.X, size = 14.dp, tint = colors.danger)
        NestedStatus.Unfinished -> Icon(Lucide.CircleStop, size = 14.dp, tint = colors.fgSubtle)
    }
}
