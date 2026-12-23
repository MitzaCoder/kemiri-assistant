package dev.kemiri.assistant.ui.chat

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.components.GradientText
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import java.util.Calendar

/** The start page: a greeting by the hour and prompts that exercise the box's skills. */
@Composable
fun EmptyState(onPick: (String) -> Unit, modifier: Modifier = Modifier) {
    val hour = remember { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) }
    val greeting = stringResource(
        when {
            hour < 5 -> R.string.greeting_night
            hour < 12 -> R.string.greeting_morning
            hour < 18 -> R.string.greeting_afternoon
            else -> R.string.greeting_evening
        },
    )
    // vremea, cfr-trains, olx, internet-search.
    val suggestions = listOf(
        Lucide.CloudSun to stringResource(R.string.suggestion_weather),
        Lucide.TrainFront to stringResource(R.string.suggestion_trains),
        Lucide.ShoppingBag to stringResource(R.string.suggestion_olx),
        Lucide.Newspaper to stringResource(R.string.suggestion_news),
    )

    BoxWithConstraints(modifier.fillMaxWidth().padding(vertical = 40.dp), contentAlignment = Alignment.Center) {
        val wide = maxWidth >= 640.dp
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            // The web's aura behind the orb sits under the page background (-z-10), so none shows.
            Box(Modifier.padding(bottom = 24.dp).rise("orb"), contentAlignment = Alignment.Center) {
                Orb(size = 64.dp)
            }
            GradientText(
                greeting,
                style = (if (wide) Text.xl4 else Text.xl3).copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.025).em),
                modifier = Modifier.rise("greeting", 60),
            )
            T(
                stringResource(R.string.empty_subtitle),
                Modifier.padding(top = 8.dp).rise("subtitle", 100),
                style = Text.base,
                color = AssistantTheme.colors.fgMuted,
            )
            Spacer(Modifier.height(32.dp))
            val rows = if (wide) suggestions.chunked(2) else suggestions.map { listOf(it) }
            Column(Modifier.widthIn(max = 576.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                var index = 0
                for (row in rows) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for ((icon, text) in row) {
                            Suggestion(icon, text, Modifier.weight(1f).rise(text, 140 + 50 * index++)) { onPick(text) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Suggestion(icon: LucideIcon, text: String, modifier: Modifier, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val lift by animateFloatAsState(if (pressed) -2f else 0f, tween(150), label = "lift")
    val border by animateColorAsState(if (pressed) colors.borderStrong else colors.border, label = "border")
    val bg by animateColorAsState(if (pressed) colors.surface else colors.surface.fade(50f), label = "bg")
    val fg by animateColorAsState(if (pressed) colors.fg else colors.fgMuted, label = "fg")
    val tint by animateColorAsState(if (pressed) colors.accent3 else colors.accent2, label = "tint")
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier
            .graphicsLayer { translationY = lift * density }
            .clip(shape)
            .background(bg)
            .border(1.dp, border, shape)
            .clickable(interaction, indication = null, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, size = 16.dp, tint = tint)
        T(text, style = Text.sm.copy(textAlign = TextAlign.Start), color = fg)
    }
}
