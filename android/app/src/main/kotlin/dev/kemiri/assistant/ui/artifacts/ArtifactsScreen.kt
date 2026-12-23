package dev.kemiri.assistant.ui.artifacts

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.ArtifactOfflineSummary
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.notes.sidePadding
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade

/**
 * The artifacts the assistant built (the web's artifacts list), from the phone's
 * copy so it shows offline, refreshed when the server is in reach. Tapping
 * one opens its page.
 */
@Composable
fun ArtifactsScreen(vm: AppViewModel, chrome: Chrome) {
    val colors = AssistantTheme.colors
    val artifacts = vm.artifacts
    LaunchedEffect(Unit) { vm.refreshArtifacts() }
    val list = artifacts.list
    val side = sidePadding()

    Column(Modifier.fillMaxSize()) {
        PageHeader(chrome, stringResource(R.string.artifacts), actions = {
            IconButton(Lucide.RotateCw, stringResource(R.string.refresh), { vm.refreshArtifacts() }, size = 36.dp, iconSize = 18.dp)
        })
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
            contentPadding = PaddingValues(start = side, end = side, top = 4.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "intro") {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    T(stringResource(R.string.artifacts_intro, LocalAssistantName.current), style = Text.sm, color = colors.fgMuted)
                    if (!LocalContext.current.app.offline.reachable) T(stringResource(R.string.artifacts_offline), style = Text.xs, color = colors.warning)
                }
            }
            when {
                list == null -> item(key = "loading") {
                    Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 36.dp, active = true) }
                }
                list.isEmpty() -> item(key = "empty") {
                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Lucide.Puzzle, size = 32.dp, tint = colors.fgSubtle)
                        T(stringResource(R.string.artifacts_empty), style = Text.sm, color = colors.fgSubtle)
                    }
                }
                else -> items(list, key = { it.id }) { artifact ->
                    ArtifactRow(artifact) { vm.push(Route.Artifact(artifact.id)) }
                }
            }
        }
    }
}

/** One artifact: its title, what it is, and whether it built or waits for the user. */
@Composable
fun ArtifactRow(artifact: ArtifactOfflineSummary, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape)
            .clickable(onClick = onClick).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.padding(6.dp).clip(RoundedCornerShape(10.dp)).background(colors.accent2.fade(10f)).padding(8.dp),
        ) { Icon(Lucide.Puzzle, size = 18.dp, tint = colors.accent2) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(artifact.title, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg, truncate = true)
            if (artifact.description.isNotEmpty()) T(artifact.description, style = Text.xs, color = colors.fgMuted, maxLines = 2)
            T(artifactStatus(artifact), style = Text.xs, color = statusColor(artifact))
        }
    }
}

/** How the build reads: failed, not built, built, or waiting for the user. */
@Composable
fun artifactStatus(artifact: ArtifactOfflineSummary): String = when {
    artifact.pending.connect.isNotEmpty() || artifact.pending.refresh -> stringResource(R.string.artifact_needs_approval)
    artifact.build == null || artifact.build.id.isEmpty() -> stringResource(R.string.artifact_not_built)
    !artifact.build.ok -> stringResource(R.string.artifact_build_failed)
    else -> stringResource(R.string.artifact_built)
}

@Composable
private fun statusColor(artifact: ArtifactOfflineSummary) = when {
    artifact.pending.connect.isNotEmpty() || artifact.pending.refresh -> AssistantTheme.colors.accent2
    artifact.build == null || artifact.build.id.isEmpty() -> AssistantTheme.colors.fgSubtle
    !artifact.build.ok -> AssistantTheme.colors.danger
    else -> AssistantTheme.colors.fgSubtle
}
