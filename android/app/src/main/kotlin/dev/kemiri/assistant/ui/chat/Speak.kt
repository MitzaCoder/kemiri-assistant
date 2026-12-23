package dev.kemiri.assistant.ui.chat

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.offline.speechKey
import dev.kemiri.assistant.speech.SpeechStatus
import dev.kemiri.assistant.speech.parseSpeechKey
import dev.kemiri.assistant.ui.components.Pressable
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.glass
import dev.kemiri.assistant.ui.components.hairline
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text

/**
 * Reads a reply aloud (`SpeakButton.svelte`): play, then pause, stop and
 * speed while it plays. [turn] is when the reply's first message started,
 * which names it on the server; [title], the chat's name, shows on the
 * lock screen.
 */
@Composable
fun SpeakButton(chat: String, turn: Long, title: String?, modifier: Modifier = Modifier) {
    val app = LocalContext.current.app
    val speech = app.speech
    val status = if (speech.current == speechKey(chat, turn)) speech.status else SpeechStatus.Idle
    val active = status == SpeechStatus.Loading || status == SpeechStatus.Playing || status == SpeechStatus.Paused
    // Offline, only what was kept can play.
    val unavailable = !speech.available(chat, turn)
    val label = stringResource(
        when {
            unavailable -> R.string.speech_unkept
            status == SpeechStatus.Error -> R.string.speech_failed
            status == SpeechStatus.Playing || status == SpeechStatus.Loading -> R.string.speech_pause
            status == SpeechStatus.Paused -> R.string.speech_resume
            else -> R.string.speech_play
        },
    )
    val colors = AssistantTheme.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Pressable(
            { speech.toggle(chat, turn, title) },
            Modifier.size(28.dp),
            enabled = !unavailable || active,
            color = if (status == SpeechStatus.Error) colors.danger else colors.fgSubtle,
            label = label,
        ) {
            when (status) {
                SpeechStatus.Loading -> {
                    val spin by rememberInfiniteTransition(label = "speech").animateFloat(
                        0f, 360f, infiniteRepeatable(tween(1000, easing = LinearEasing), RepeatMode.Restart), label = "spin",
                    )
                    Icon(Lucide.LoaderCircle, Modifier.graphicsLayer { rotationZ = spin }, size = 14.dp)
                }
                SpeechStatus.Playing -> Icon(Lucide.Pause, size = 14.dp)
                SpeechStatus.Paused -> Icon(Lucide.Play, size = 14.dp)
                else -> Icon(Lucide.Volume2, size = 14.dp)
            }
        }
        if (active) {
            Pressable({ speech.stop() }, Modifier.size(28.dp), label = stringResource(R.string.speech_stop)) {
                Icon(Lucide.Square, size = 12.dp)
            }
            val speed = "%s×".format(speech.rate.let { if (it % 1f == 0f) it.toInt().toString() else it.toString() })
            Pressable({ speech.nextRate() }, Modifier.height(28.dp), label = stringResource(R.string.speech_speed, speed)) {
                T(speed, Modifier.padding(horizontal = 6.dp), style = Text.xs)
            }
        }
    }
}

/**
 * The reply being read, from anywhere else in the app: a bar under the
 * header with its chat's name, which opens the chat, pause or resume, and
 * stop. Hidden on the chat itself, whose reply has its own buttons
 * ([hidden] says which chat that is), and when nothing is read.
 */
@Composable
fun SpeechBar(hidden: String?, onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val speech = LocalContext.current.app.speech
    val reply = speech.current?.let(::parseSpeechKey)
    val status = speech.status
    val shown = reply != null && reply.first != hidden &&
        (status == SpeechStatus.Loading || status == SpeechStatus.Playing || status == SpeechStatus.Paused)
    val colors = AssistantTheme.colors
    AnimatedVisibility(
        shown,
        modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 60.dp),
        enter = fadeIn() + slideInVertically { -it / 2 },
        exit = fadeOut() + slideOutVertically { -it / 2 },
    ) {
        // The last reply shown, so the bar keeps its words while it goes.
        val chat = reply?.first ?: return@AnimatedVisibility
        Row(
            Modifier.widthIn(max = 420.dp).padding(horizontal = 16.dp).shadowLg(CircleShape).glass(CircleShape).hairline(CircleShape)
                .padding(start = 14.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                Modifier.weight(1f, fill = false).height(40.dp)
                    .clickable(role = Role.Button, onClickLabel = stringResource(R.string.speech_open)) { onOpen(chat) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Lucide.Volume2, size = 14.dp, tint = colors.accent2)
                T(speech.title ?: "Kemiri Assistant", style = Text.sm, color = colors.fg, truncate = true)
            }
            val playing = status != SpeechStatus.Paused
            Pressable(
                { if (playing) speech.pause() else speech.resume() },
                Modifier.size(36.dp),
                shape = CircleShape,
                color = colors.fg,
                label = stringResource(if (playing) R.string.speech_pause else R.string.speech_resume),
            ) { Icon(if (playing) Lucide.Pause else Lucide.Play, size = 14.dp) }
            Pressable({ speech.stop() }, Modifier.size(36.dp), shape = CircleShape, color = colors.fg, label = stringResource(R.string.speech_stop)) {
                Icon(Lucide.Square, size = 12.dp)
            }
        }
    }
}
