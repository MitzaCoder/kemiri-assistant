package dev.kemiri.assistant.phone

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.provider.Settings as AndroidSettings
import android.service.notification.NotificationListenerService
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Session
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.data.SignIn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.withContext
import java.io.File

/** Events go in batches of at most this many (the server takes 500). */
const val BATCH = 200

/** How long to wait before retrying after [attempt] failures in a row: 15 s, doubling, at most 15 min. */
fun retryDelay(attempt: Int): Long = (15_000L shl attempt.coerceIn(0, 6)).coerceAtMost(15 * 60_000L)

/**
 * Whether a refused batch is refused for good, so waiting would only hold
 * back the events after it: the server read it and said no. Not a 404 (a
 * server without the notifications app yet), 408 or 429, which pass.
 */
fun refusedForGood(status: Int): Boolean = status == 400 || status == 413 || status == 422

/**
 * The phone has no session (`AUTH.md`): nothing is sent, and nothing is
 * dropped, until the owner signs in again.
 */
class SignedOut : java.io.IOException("Signed out")

/** How long each way of reconnecting the listener gets to work. */
const val RECONNECT_WAIT = 10_000L

/**
 * Brings the listener back: waits for Android to connect it, then tries
 * each of [steps] in turn, waiting [wait] ms after each, until [connected]
 * turns true. Whether it did.
 */
suspend fun reconnect(connected: StateFlow<Boolean>, steps: List<suspend () -> Unit>, wait: Long = RECONNECT_WAIT): Boolean {
    suspend fun waited() = withTimeoutOrNull(wait) { connected.first { it } } != null
    // Android may be connecting it already, e.g. in a process it just started for it.
    if (waited()) return true
    for (step in steps) {
        step()
        if (waited()) return true
    }
    return false
}

/** Whether Android passes the listener notifications, as far as this process knows. */
enum class ListenerState {
    /** Not yet known, or being reconnected. */
    Connecting,
    Connected,
    /** Reconnecting failed; [ListenerWatchdog] tries again later. */
    Disconnected,
}

/**
 * How the listener is, as the server takes it (`ListenerState` in
 * `web/src/lib/apps/notifications/types.ts`); null while not
 * yet known, which the server leaves as it was.
 */
fun listenerWire(enabled: Boolean, hasAccess: Boolean, state: ListenerState): String? = when {
    !enabled -> "off"
    !hasAccess -> "no-access"
    state == ListenerState.Connected -> "connected"
    state == ListenerState.Disconnected -> "disconnected"
    else -> null
}

/**
 * Sends this phone's notifications to the server (the notifications app,
 * `web/src/lib/server/apps/notifications`): the listener hands
 * them over, they wait in an [Outbox], and go out in batches, again and
 * again until the server has them. Off unless turned on in Settings, and
 * it needs Android's notification access, which only the user can give.
 *
 * Access is not enough: some phones (ColorOS) stop the listener and Android
 * does not bring it back, so no notification comes while all looks well.
 * [check] notices and reconnects it, when the app starts or comes to the
 * front and every 15 minutes ([ListenerWatchdog]), and tells the server how
 * the listener is, so the web page can say when a phone went quiet.
 */
class PhoneNotifications(
    context: Context,
    private val api: AssistantApi,
    val settings: Settings,
    private val session: Session,
    private val scope: CoroutineScope,
) {
    private val context = context.applicationContext
    private val outbox = Outbox(File(this.context.filesDir, "notifications-outbox.jsonl"))
    private val drainer = OutboxDrainer(outbox) { batch ->
        // A session that ended pauses the outbox: the batches wait, whole, for the
        // sign-in screen rather than being refused and dropped (AUTH.md).
        if (session.state.value != SignIn.In) throw SignedOut()
        api.sendNotifications(settings.deviceId(), batch, listenerWire())
    }

    /** Events waiting to be sent. */
    var pending by mutableIntStateOf(outbox.size)
        private set

    /** Why the last send failed; null once one succeeds. */
    var error by mutableStateOf<String?>(null)
        private set

    /** Android lets the listener read notifications. */
    var hasAccess by mutableStateOf(false)
        private set

    /** Whether Android passes the listener notifications. */
    var listener by mutableStateOf(ListenerState.Connecting)
        private set

    private val connected = MutableStateFlow(false)
    private val checking = SingleFlight()
    private val listenerComponent = ComponentName(this.context, NotificationListener::class.java)
    private val nudgeComponent = ComponentName(this.context, ListenerNudge::class.java)

    val enabled get() = settings.phoneNotifications.value

    init {
        refreshAccess()
        if (enabled) {
            ListenerWatchdog.schedule(this.context)
            // A process Android started for the listener, the watchdog or a push: all are chances.
            scope.launch { check() }
        }
        // Back online: send what waited, without waiting out the backoff.
        context.getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = flushSoon(0, restart = true)
        })
        flushSoon(0)
        // A new server: send what waits there at once, rather than after the backoff meant for the old one.
        scope.launch { settings.server.drop(1).collect { flushSoon(0, restart = true) } }
    }

    fun refreshAccess() {
        // Android's own answer: the secure setting it also writes can say yes after it took access away.
        hasAccess = context.getSystemService(NotificationManager::class.java)?.isNotificationListenerAccessGranted(listenerComponent) == true
    }

    /** From the listener: Android passes it notifications. */
    fun listenerConnected() {
        connected.value = true
        listener = ListenerState.Connected
        refreshAccess()
        // The server may have heard otherwise: say so now, not at the next check.
        if (enabled) scope.launch { checkIn() }
    }

    /** From the listener: Android stopped passing it notifications. */
    fun listenerDisconnected() {
        connected.value = false
        listener = ListenerState.Connecting
        refreshAccess()
        scope.launch { check() }
    }

    /**
     * Reconnects the listener if Android dropped it, then tells the server
     * how it is, sending what waits with it. Does nothing while sending is
     * off; asked while one runs, it runs once more after rather than drop it.
     */
    suspend fun check() {
        if (!enabled) return
        checking.run {
            refreshAccess()
            if (hasAccess && !connected.value) {
                listener = ListenerState.Connecting
                val back = reconnect(connected, listOf(::requestRebind, ::nudge))
                listener = if (back) ListenerState.Connected else ListenerState.Disconnected
                // Access may have gone meanwhile; the server should hear that, not "disconnected".
                refreshAccess()
            }
            checkIn()
        }
    }

    /** Android's way to ask for the listener back; it only undoes the listener's own `requestUnbind`. */
    private suspend fun requestRebind() {
        runCatching { NotificationListenerService.requestRebind(listenerComponent) }
    }

    /**
     * Flips [ListenerNudge] on or off. Android takes any change to the app's
     * components as a reason to bind its allowed listeners again, which
     * brings back one it gave up on. Never the listener's own component:
     * while that is off, Android takes the app's notification access away.
     */
    private suspend fun nudge() {
        val pm = context.packageManager
        runCatching {
            val on = pm.getComponentEnabledSetting(nudgeComponent) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            val next = if (on) PackageManager.COMPONENT_ENABLED_STATE_DEFAULT else PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            pm.setComponentEnabledSetting(nudgeComponent, next, PackageManager.DONT_KILL_APP)
        }
    }

    private fun listenerWire() = listenerWire(enabled, hasAccess, listener)

    /** Tells the server this phone is there and how its listener is: with what waits, or alone. */
    private suspend fun checkIn() {
        if (session.state.value != SignIn.In) return
        if (outbox.size > 0) return flushSoon(0, restart = true)
        withContext(Dispatchers.IO) {
            // Only a sign of life: a failure shows when events fail to go.
            runCatching { api.sendNotifications(settings.deviceId(), emptyList(), listenerWire()) }
        }
    }

    /** Android's page where the user gives Kemiri Assistant notification access. */
    fun accessIntent(): Intent =
        Intent(AndroidSettings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
            .putExtra(AndroidSettings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(context, NotificationListener::class.java).flattenToString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    suspend fun setEnabled(on: Boolean) {
        settings.setPhoneNotifications(on)
        if (on) {
            ListenerWatchdog.schedule(context)
            scope.launch { check() }
        } else {
            ListenerWatchdog.cancel(context)
            withContext(Dispatchers.IO) {
                // Off means no more notifications leave the phone, including what waited;
                // only that it is off, so the server stops expecting any.
                outbox.drop(outbox.size)
                withContext(Dispatchers.Main) { pending = 0; error = null }
                runCatching { api.sendNotifications(settings.deviceId(), emptyList(), listenerWire()) }
            }
        }
    }

    /** From the listener: what its notifications did. */
    fun record(events: List<NotificationEvent>) {
        if (!enabled || events.isEmpty()) return
        scope.launch(Dispatchers.IO) {
            outbox.add(events)
            withContext(Dispatchers.Main) { pending = outbox.size }
            // A moment's wait gathers a burst (a busy group chat) into one request.
            flushSoon(2_000)
        }
    }

    /** Sends what waited, now: after signing in, the session it needs is back. */
    fun resume() = flushSoon(0, restart = true)

    private fun flushSoon(wait: Long, restart: Boolean = false) {
        if (session.state.value != SignIn.In) return
        if (restart) drainer.restart()
        scope.launch(Dispatchers.IO) {
            delay(wait)
            drainer.drain(
                onSent = { waiting -> withContext(Dispatchers.Main) { pending = waiting; error = null } },
                onFailed = { message -> withContext(Dispatchers.Main) { error = message } },
                onRefused = { waiting -> withContext(Dispatchers.Main) { pending = waiting } },
            )
        }
    }
}
