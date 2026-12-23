package dev.kemiri.assistant.speech

import dev.kemiri.assistant.data.DEFAULT_ASSISTANT_NAME
import android.content.ComponentName
import android.content.Context
import androidx.annotation.OptIn
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.offline.Offline
import dev.kemiri.assistant.offline.speechKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

enum class SpeechStatus { Idle, Loading, Playing, Paused, Error }

/** Speeds the speed button goes through, in order (`SPEEDS` on the web). */
val SPEEDS = listOf(1f, 1.25f, 1.5f, 1.75f, 2f, 0.75f)

fun nextSpeed(rate: Float): Float = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.size]

/** The chat and turn a [speechKey] names, or null when it names none. */
fun parseSpeechKey(key: String): Pair<String, Long>? {
    val match = Regex("^([0-9A-Za-z-]{1,64})/(\\d{1,15})$").matchEntire(key) ?: return null
    return match.groupValues[1] to match.groupValues[2].toLong()
}

/** What the button shows for the player's state. */
fun speechStatus(state: Int, playWhenReady: Boolean, isPlaying: Boolean): SpeechStatus = when {
    state == Player.STATE_IDLE || state == Player.STATE_ENDED -> SpeechStatus.Idle
    isPlaying -> SpeechStatus.Playing
    state == Player.STATE_BUFFERING && playWhenReady -> SpeechStatus.Loading
    else -> SpeechStatus.Paused
}

/** How long to keep asking the server for a reply's whole audio after it started. */
private const val KEEP_FOR_MS = 15 * 60_000L
private const val KEEP_EVERY_MS = 5_000L

/**
 * Replies read aloud (`docs/VOICE.md`; `speech.svelte.ts` on the web): one
 * player for the app, so a reply started in one chat stops when another
 * starts. It plays in [SpeechService], so it goes on in the background.
 * While a reply is read the audio is the server's stream, from its first
 * sentence, of a reply still being written too; once the server kept it
 * whole, the phone keeps it with the chat's copy, for replay offline.
 */
@Stable
class SpeechPlayer(
    private val context: Context,
    private val api: AssistantApi,
    private val offline: Offline,
    private val settings: Settings,
    private val scope: CoroutineScope,
) {
    /** The reply playing, paused, or that failed, by [speechKey]. */
    var current by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf(SpeechStatus.Idle)
        private set
    /** The name of the chat whose reply is [current], for the bar shown elsewhere in the app. */
    var title by mutableStateOf<String?>(null)
        private set
    /** How fast replies are read, remembered on the phone. */
    var rate by mutableFloatStateOf(settings.speechRate.value.takeIf { it in SPEEDS } ?: 1f)
        private set

    private var controller: MediaController? = null
    private var connecting: ListenableFuture<MediaController>? = null
    private val waiting = mutableListOf<(MediaController) -> Unit>()
    private val keeping = mutableMapOf<String, Job>()

    /** Whether the reply can play: online, or kept. */
    fun available(chat: String, turn: Long) = offline.reachable || speechKey(chat, turn) in offline.speech

    /** Plays a reply from its start; [title] names it on the lock screen. */
    fun play(chat: String, turn: Long, title: String?) {
        val key = speechKey(chat, turn)
        current = key
        this.title = title
        status = SpeechStatus.Loading
        val item = MediaItem.Builder()
            .setMediaId(key)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(title ?: "Kemiri Assistant").setArtist(offline.catalog?.assistantName ?: DEFAULT_ASSISTANT_NAME).build())
            .build()
        withController {
            it.setMediaItem(item)
            it.setPlaybackSpeed(rate)
            it.prepare()
            it.play()
        }
        keep(chat, turn)
    }

    /** Plays, pauses or resumes a reply, as its button does. */
    fun toggle(chat: String, turn: Long, title: String?) {
        when {
            current != speechKey(chat, turn) || status == SpeechStatus.Idle || status == SpeechStatus.Error -> play(chat, turn, title)
            status == SpeechStatus.Paused -> resume()
            else -> pause()
        }
    }

    fun pause() {
        controller?.pause()
    }

    fun resume() {
        controller?.play()
    }

    /** Stops reading, as dictation does: the reply starts over when played again. */
    fun stop() {
        if (current == null) return
        current = null
        status = SpeechStatus.Idle
        controller?.run {
            stop()
            clearMediaItems()
        }
    }

    /** The next speed; the one playing changes at once. */
    fun nextRate() {
        rate = nextSpeed(rate)
        val next = rate
        scope.launch { settings.setSpeechRate(next) }
        controller?.setPlaybackSpeed(next)
    }

    @OptIn(UnstableApi::class)
    private fun withController(block: (MediaController) -> Unit) {
        controller?.let { return block(it) }
        waiting += block
        if (connecting != null) return
        val token = SessionToken(context, ComponentName(context, SpeechService::class.java))
        val future = MediaController.Builder(context, token)
            .setListener(object : MediaController.Listener {
                override fun onDisconnected(controller: MediaController) {
                    this@SpeechPlayer.controller = null
                    if (status != SpeechStatus.Error) {
                        current = null
                        status = SpeechStatus.Idle
                    }
                }
            })
            .buildAsync()
        connecting = future
        future.addListener({
            connecting = null
            val c = runCatching { future.get() }.getOrNull()
            if (c == null) {
                waiting.clear()
                status = SpeechStatus.Error
                return@addListener
            }
            controller = c
            c.addListener(Events(c))
            val queued = waiting.toList()
            waiting.clear()
            queued.forEach { it(c) }
        }, ContextCompat.getMainExecutor(context))
    }

    private inner class Events(private val c: MediaController) : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            if (status == SpeechStatus.Error) return
            val key = c.currentMediaItem?.mediaId
            if (c.playbackState == Player.STATE_ENDED) {
                // Read to the end: the service lets go of the notification.
                c.clearMediaItems()
                current = null
                status = SpeechStatus.Idle
                return
            }
            if (key == null) {
                if (c.playbackState == Player.STATE_IDLE) {
                    current = null
                    status = SpeechStatus.Idle
                }
                return
            }
            current = key
            status = speechStatus(c.playbackState, c.playWhenReady, c.isPlaying)
        }

        override fun onPlayerError(error: PlaybackException) {
            status = SpeechStatus.Error
            c.stop()
            c.clearMediaItems()
        }
    }

    /** Keeps the reply's audio for offline once the server has it whole, played to the end or not. */
    private fun keep(chat: String, turn: Long) {
        val key = speechKey(chat, turn)
        if (key in offline.speech || keeping[key]?.isActive == true) return
        keeping[key] = scope.launch {
            withTimeoutOrNull(KEEP_FOR_MS) {
                while (true) {
                    val bytes = try {
                        api.keptSpeech(chat, turn)
                    } catch (e: ApiException) {
                        // Gone (the chat deleted) or refused: nothing to keep. Out of reach: later.
                        if (e.status in 400..499) return@withTimeoutOrNull
                        null
                    } catch (_: IOException) {
                        null
                    }
                    if (bytes != null) {
                        offline.keepSpeech(chat, turn, bytes)
                        return@withTimeoutOrNull
                    }
                    delay(KEEP_EVERY_MS)
                }
            }
            keeping.remove(key)
        }
    }
}
