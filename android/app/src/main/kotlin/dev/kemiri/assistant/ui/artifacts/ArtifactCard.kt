package dev.kemiri.assistant.ui.artifacts

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.artifactCardOf
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import kotlinx.serialization.json.JsonObject

/** How an artifact's card opens the viewer; a chat provides its own id, for `ask`. */
val LocalOpenArtifact = compositionLocalOf<(String) -> Unit> { {} }

/**
 * The `artifact` card a tool result carries (`docs/ARTIFACTS.md`, "In
 * chats"): the title, what it is, and whether it built. Tapping opens the
 * viewer, next to this chat.
 */
@Composable
fun ArtifactChatCard(widget: JsonObject) {
    val card = remember(widget) { artifactCardOf(widget) } ?: return
    val open = LocalOpenArtifact.current
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(20.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape)
            .clickable { open(card.id) }.padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(colors.accent2.fade(10f)).padding(9.dp)) {
            Icon(Lucide.Puzzle, size = 18.dp, tint = colors.accent2)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(card.title, style = Text.base.copy(fontWeight = FontWeight.SemiBold), color = colors.fg, truncate = true)
            card.description?.takeIf { it.isNotEmpty() }?.let { T(it, style = Text.xs, color = colors.fgMuted, maxLines = 2) }
            T(
                when {
                    !card.ok -> stringResource(R.string.artifact_build_failed)
                    card.errors > 0 -> stringResource(R.string.artifact_runtime_errors, card.errors)
                    else -> stringResource(R.string.artifact_open)
                },
                style = Text.xs,
                color = if (!card.ok) colors.danger else colors.fgSubtle,
            )
        }
        Icon(Lucide.ChevronRight, size = 18.dp, tint = colors.fgSubtle)
    }
}
