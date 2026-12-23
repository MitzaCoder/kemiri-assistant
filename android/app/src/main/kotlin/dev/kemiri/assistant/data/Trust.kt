package dev.kemiri.assistant.data

import dev.kemiri.assistant.BuildConfig
import okhttp3.HttpUrl

/** The host an emulator reaches its own machine at, for development over plain http. */
private const val EMULATOR_HOST = "10.0.2.2"

/**
 * Whether a pairing token or the session may go to [url] (`AUTH.md`).
 *
 * Only TLS keeps them from whoever answers at an address: the server's id is
 * public (it is in `/.well-known/kemiri-assistant`), so the id check catches a mistake,
 * not an impostor. A route is therefore trusted only when it is `https` and
 * the platform validated its certificate, as it does for every other https
 * call; and never when it is on the phone itself, where any app listening
 * would take the session.
 *
 * A debug build also takes `http` to the emulator's host ([EMULATOR_HOST]),
 * which is how a phone in the emulator reaches a development server, and
 * nothing else.
 */
fun mayCarrySession(url: HttpUrl, debug: Boolean = BuildConfig.DEBUG): Boolean {
    if (isLoopback(url.host)) return false
    return when (url.scheme) {
        "https" -> true
        "http" -> debug && url.host == EMULATOR_HOST
        else -> false
    }
}

/** Whether [host] is the phone itself: the one place the app's own loopback must never be trusted. */
private fun isLoopback(host: String): Boolean =
    host.equals("localhost", ignoreCase = true) || host == "::1" || host.startsWith("127.")

/**
 * How routes are judged: [mayCarrySession], unless something else is given.
 * Tests pass their own to trust a fake server, which has no certificate.
 */
typealias RouteTrust = (HttpUrl) -> Boolean
