package dev.kemiri.assistant

import android.app.Application
import android.content.Context
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import dev.kemiri.assistant.data.DeviceLocation
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Routes
import dev.kemiri.assistant.data.Session
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.offline.Offline
import dev.kemiri.assistant.offline.ReminderAlarms
import dev.kemiri.assistant.offline.SyncJob
import dev.kemiri.assistant.phone.PhoneNotifications
import dev.kemiri.assistant.push.Push
import dev.kemiri.assistant.push.PushMessage
import dev.kemiri.assistant.speech.SpeechPlayer
import dev.kemiri.assistant.tickets.TicketKeeper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Holds what lives as long as the process: settings, the API client, what
 * the phone keeps offline, push, location, the phone's notifications, the
 * train tickets, the reminders' alarms and the replies read aloud.
 */
class AssistantApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    lateinit var settings: Settings
        private set
    /** This phone's session, which every call carries (`AUTH.md`). */
    lateinit var session: Session
        private set
    /** The paired server's routes: where calls go, and the only hosts they carry the session to. */
    lateinit var routes: Routes
        private set
    lateinit var api: AssistantApi
        private set
    lateinit var offline: Offline
        private set
    lateinit var push: Push
        private set
    lateinit var location: DeviceLocation
        private set
    lateinit var phoneNotifications: PhoneNotifications
        private set
    lateinit var tickets: TicketKeeper
        private set
    lateinit var reminderAlarms: ReminderAlarms
        private set
    lateinit var speech: SpeechPlayer
        private set

    /** The app is on screen: a change waiting for the user shows there, not as a notification. */
    var foreground = false

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this, scope)
        session = Session(this, scope)
        // The address calls go to, and the only hosts they carry the session to:
        // the routes of the server this phone paired with, checked against its id
        // on each connection (AUTH.md). Before a pairing there is nowhere to call.
        routes = Routes(settings) { route -> api.description(route) }
        api = AssistantApi(
            base = routes::current,
            token = session::token,
            origins = routes::origins,
        )
        // The session ended (expired, or revoked in Settings on another device): ask
        // for a pairing link rather than dropping what waits to be sent. Called on a
        // network thread.
        api.onUnauthorized = { scope.launch { session.expire() } }
        // An image in a reply loads its own URL, so it needs the session as well.
        SingletonImageLoader.setSafe { context ->
            ImageLoader.Builder(context)
                .components { add(OkHttpNetworkFetcherFactory(callFactory = { api.httpClient })) }
                .build()
        }
        offline = Offline(this, api, settings, scope)
        push = Push(this, api, settings, scope)
        location = DeviceLocation(this, settings, scope)
        phoneNotifications = PhoneNotifications(this, api, settings, session, scope)
        tickets = TicketKeeper(this, offline, scope)
        reminderAlarms = ReminderAlarms(this, offline, push)
        speech = SpeechPlayer(this, api, offline, settings, scope)
        offline.onReminderMade = reminderAlarms::moved
        offline.onNeedsYou = {
            if (!foreground) push.show(
                PushMessage(getString(R.string.needs_you_notification_title), getString(R.string.needs_you_notification_text), "needs-you", "needs-you"),
            )
        }
        SyncJob.schedule(this)
        scope.launch {
            // An install from before pairing has a session for an address that answered,
            // and no id: that address becomes the pairing (Routes.adopt). Otherwise the
            // routes may have moved since the last start (the tailnet at home, the LAN
            // here); MainActivity asks again each time the app comes to the front.
            val adopted = session.token() != null && settings.activeServer.value == null && routes.adopt()
            if (!adopted) routes.refresh()
            // No path the session may travel (never paired, or an address from before the
            // TLS rule): the pairing screen is the only way on, not calls that all 401.
            if (session.token() != null && routes.origins().isEmpty()) session.expire()
            offline.request()
        }
    }

    /**
     * After pairing: what the server forgot while no phone was paired, and what
     * waited. Push and the background sync's tokens registered before auth were
     * deleted by the server's migrations, so both register again here
     * (`AUTH.md`); the notifications outbox goes out with the session, and the
     * sync catches up.
     */
    fun signedIn() {
        push.sync()
        offline.registerNudges()
        phoneNotifications.resume()
        offline.request()
    }
}

val Context.app get() = applicationContext as AssistantApp
