package dev.kemiri.assistant.speech

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import dev.kemiri.assistant.MainActivity
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.sameOrigin
import dev.kemiri.assistant.push.Push
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Plays replies read aloud (`docs/VOICE.md`), on with the screen locked or the
 * app in the background: a media session, so the lock screen, the
 * notification, headset buttons and Bluetooth control it, and the
 * notification has Stop beside pause, to cancel a reply from anywhere.
 * [SpeechPlayer] is the app's side.
 *
 * A reply is asked for by its [speechKey] alone, and the service makes its
 * address: the phone's copy when kept, else the server's stream. The
 * session is exported, as the system's controllers need; the others may
 * only play, pause and stop, never point the player somewhere.
 */
@UnstableApi
class SpeechService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        // The server's stream can be silent for a while: until the reply's first paragraph is
        // written, or between paragraphs while the model writes.
        // A reply that was not kept plays from the server, and needs the session
        // (AUTH.md): the bearer plugin reads `Authorization` off it as well, on any
        // of the paired server's routes and on no other host.
        val http = BearerHttp(
            DefaultHttpDataSource.Factory()
                .setConnectTimeoutMs(15_000)
                .setReadTimeoutMs(90_000)
                .setUserAgent("KemiriAssistant"),
            origins = { app.api.trusted },
            token = { app.session.token() },
        )
        // Speech comes faster than it plays: start on half a second of it, not the default 2.5 s.
        val load = DefaultLoadControl.Builder()
            .setBufferDurationsMs(5_000, 50_000, 500, 1_000)
            .build()
        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .setLoadControl(load)
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
                true,
            )
            // Unplugging the headphones pauses rather than reading the reply to the room.
            .setHandleAudioBecomingNoisy(true)
            // Keeps the stream coming with the screen off.
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this).setChannelName(R.string.speech_channel).build()
                .apply { setSmallIcon(R.drawable.ic_notification) },
        )
        val stop = CommandButton.Builder(CommandButton.ICON_STOP)
            .setDisplayName(getString(R.string.speech_stop))
            .setSessionCommand(STOP)
            // Where "next" would be, so it shows in the folded notification and on the lock screen too.
            .setSlots(CommandButton.SLOT_FORWARD)
            .build()
        session = MediaSession.Builder(this, player)
            .setSessionActivity(openApp(null))
            .setMediaButtonPreferences(listOf(stop))
            .setCallback(Callback())
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = session

    override fun onDestroy() {
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }

    /** Opens the app on [chat], as a tapped notification does; the app as it was when null. */
    private fun openApp(chat: String?): PendingIntent {
        val intent = Intent(this, MainActivity::class.java)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .apply { if (chat != null) putExtra(Push.EXTRA_URL, "c/$chat") }
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private inner class Callback : MediaSession.Callback {
        override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
            val commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon().add(STOP).build()
            if (controller.packageName == packageName || session.isMediaNotificationController(controller)) {
                return MediaSession.ConnectionResult.AcceptedResultBuilder(session).setAvailableSessionCommands(commands).build()
            }
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailablePlayerCommands(OTHERS)
                .setAvailableSessionCommands(commands)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            if (customCommand.customAction != STOP.customAction) {
                return Futures.immediateFuture(SessionResult(SessionError.ERROR_NOT_SUPPORTED))
            }
            // Cancelled, not paused: the reply goes, and its notification with it.
            session.player.stop()
            session.player.clearMediaItems()
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
        ): ListenableFuture<MutableList<MediaItem>> {
            val items = mediaItems.mapNotNull { item ->
                val reply = parseSpeechKey(item.mediaId) ?: return@mapNotNull null
                mediaSession.setSessionActivity(openApp(reply.first))
                item.buildUpon().setUri(uriOf(reply.first, reply.second)).build()
            }
            return Futures.immediateFuture(items.toMutableList())
        }
    }

    private fun uriOf(chat: String, turn: Long): Uri =
        app.offline.speechFile(chat, turn)?.let(Uri::fromFile) ?: app.api.speechUrl(chat, turn).toString().toUri()

    private companion object {
        /** Stop on the notification and the lock screen: the reply is cancelled, as the app's stop does. */
        val STOP = SessionCommand("dev.kemiri.assistant.speech.STOP", Bundle.EMPTY)

        /** What controllers other than the app's and the notification's may do. */
        val OTHERS: Player.Commands = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE,
            Player.COMMAND_STOP,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM,
            Player.COMMAND_GET_METADATA,
            Player.COMMAND_GET_TIMELINE,
        ).build()
    }
}

/**
 * Adds the session to the requests the player makes to the configured server,
 * and to no others (`AUTH.md`): a media source cannot carry a header of its
 * own, and a reply that was not kept plays from the server. Which URL is being
 * opened is only known per request, so the token is decided as each one opens
 * (and read then, so a new sign-in reaches it).
 */
@UnstableApi
private class BearerHttp(
    private val inner: HttpDataSource.Factory,
    private val origins: () -> List<HttpUrl>,
    private val token: () -> String?,
) : HttpDataSource.Factory {
    override fun createDataSource(): HttpDataSource = BearerSource(inner.createDataSource(), origins, token)

    override fun setDefaultRequestProperties(
        defaultRequestProperties: MutableMap<String, String>,
    ): HttpDataSource.Factory = apply { inner.setDefaultRequestProperties(defaultRequestProperties) }
}

/** One data source of [BearerHttp]: the header goes on the paired server's routes alone. */
@UnstableApi
private class BearerSource(
    private val inner: HttpDataSource,
    private val origins: () -> List<HttpUrl>,
    private val token: () -> String?,
) : HttpDataSource {
    override fun open(dataSpec: DataSpec): Long {
        val url = dataSpec.uri.toString().toHttpUrlOrNull()
        val bearer = if (url != null && sameOrigin(url, origins())) token() else null
        if (bearer == null) inner.clearRequestProperty("Authorization")
        else inner.setRequestProperty("Authorization", "Bearer $bearer")
        return inner.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int) = inner.read(buffer, offset, length)
    override fun close() = inner.close()
    override fun getUri(): Uri? = inner.uri
    override fun getResponseHeaders(): Map<String, List<String>> = inner.responseHeaders
    override fun getResponseCode(): Int = inner.responseCode
    override fun addTransferListener(transferListener: TransferListener) = inner.addTransferListener(transferListener)
    override fun setRequestProperty(name: String, value: String) = inner.setRequestProperty(name, value)
    override fun clearRequestProperty(name: String) = inner.clearRequestProperty(name)
    override fun clearAllRequestProperties() = inner.clearAllRequestProperties()
}
