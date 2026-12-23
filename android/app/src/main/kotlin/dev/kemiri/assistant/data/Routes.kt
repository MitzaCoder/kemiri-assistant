package dev.kemiri.assistant.data

import kotlinx.coroutines.CancellationException
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

/**
 * The address the app calls, and the addresses its session may go to
 * (`AUTH.md`): the server this phone paired with, and the routes its
 * description gives.
 *
 * On each connection ([refresh]) the routes are asked in turn for their
 * description, and the first that answers with the paired server's id becomes
 * the route the app uses; the description's routes take the place of the ones
 * kept. A route that answers as another server is not this phone's, and
 * nothing is sent to it — the same check pairing makes before the token.
 *
 * Only routes [mayCarrySession] allows are used or learned: https ones, whose
 * certificate the platform validated, and never one on the phone itself. Plain
 * http and `loopback` routes from a description are dropped, so a server's
 * public id cannot be answered for by another device on the LAN or by an app
 * on the phone, and a description is only ever read over a route already
 * trusted.
 *
 * With no pairing nothing is trusted and nothing is called: the app shows the
 * pairing screen.
 */
class Routes(private val settings: Settings, private val describe: suspend (HttpUrl) -> ServerDescription) {
    /**
     * Where calls go: the route that answered last, then the server's others,
     * else the address in settings (nothing paired yet), else nowhere.
     */
    fun current(): HttpUrl =
        origins().firstOrNull()
            ?: AssistantApi.normalize(settings.server.value)?.takeIf { mayCarrySession(it) }
            ?: nowhere

    /** The origins the session may be sent to: the paired server's trusted routes, and nothing else. */
    fun origins(): List<HttpUrl> = settings.activeServer.value?.addresses().orEmpty().filter { mayCarrySession(it) }

    /** Whether [url] is one of those routes, and so may carry the session. */
    fun trusts(url: HttpUrl): Boolean = sameOrigin(url, origins())

    /**
     * An install from before pairing kept a session for an address and no id.
     * The address is asked for its description, without the session, and if it
     * answers it becomes the pairing: the id is checked on every route from
     * then on. Returns whether there was such an address to adopt.
     */
    suspend fun adopt(): Boolean {
        if (settings.activeServer.value != null) return false
        val address = AssistantApi.normalize(settings.server.value) ?: return false
        // An address from before the TLS rule (a plain-http one) is not adopted: pairing again is.
        if (!mayCarrySession(address)) return false
        val description = try {
            describe(address)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return false
        }
        settings.setPaired(routesOf(address, description))
        return true
    }

    /**
     * Asks each known route for its description and takes the first that
     * answers with the paired server's id, moving it first and keeping the
     * description's routes. Returns the route now in use, or null when none
     * answered as this phone's server (offline, or every route moved).
     */
    suspend fun refresh(): HttpUrl? {
        val paired = settings.activeServer.value ?: return null
        // Only a route already trusted is asked, and only it may teach the app new ones: a
        // description read over plain http could name whatever route its reader liked.
        for (route in paired.addresses().filter { mayCarrySession(it) }) {
            // A route that does not answer is this route's business: another may (the
            // tailnet at home, the LAN here), so the next one is tried.
            val description = try {
                describe(route)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                continue
            }
            // Another server at this address: the token does not go to it.
            if (description.id != paired.id) continue
            // Kept only when it says something new, so coming to the front is not a write.
            val known = routesOf(route, description)
            if (known != paired) settings.setPaired(known)
            return route
        }
        return null
    }

    private companion object {
        /** With no address at all: nothing is called before a phone is paired. */
        val nowhere = "http://localhost/".toHttpUrl()
    }
}
