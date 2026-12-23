package dev.kemiri.assistant.data

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The session is a year of full access to the agent, so it goes to the paired
 * server's routes and nowhere else (`AUTH.md`): the shared client also loads
 * images from any host a chat, an artifact or a widget names, and a 401 from
 * such a host is its own refusal, not the session ending.
 */
class OriginTest {
    /** Every request a test server saw: its path and the `Authorization` header it carried. */
    private val seen = CopyOnWriteArrayList<Pair<String, String?>>()
    private val servers = mutableListOf<HttpServer>()

    /** A server on its own port that answers 401 to everything, which is what a server without the session does. */
    private fun serve(): HttpUrl {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            seen += exchange.requestURI.path to exchange.requestHeaders.getFirst("Authorization")
            exchange.sendResponseHeaders(401, -1)
            exchange.close()
        }
        server.start()
        servers += server
        return "http://127.0.0.1:${server.address.port}/".toHttpUrl()
    }

    @After
    fun stop() {
        servers.forEach { it.stop(0) }
    }

    private fun AssistantApi.get(url: HttpUrl) = httpClient.newCall(Request.Builder().url(url).build()).execute().close()

    @Test
    fun theSessionGoesOnlyToTheConfiguredServer() {
        val mine = serve()
        val other = serve()
        var signedOut = 0
        val api = AssistantApi(base = { mine }, token = { "session" })
        api.onUnauthorized = { signedOut++ }

        api.get(mine.resolve("api/models")!!)
        // What an image in a reply, a widget or a page names: any other host.
        api.get(other.resolve("picture.png")!!)

        assertEquals(listOf("/api/models" to "Bearer session", "/picture.png" to null), seen.toList())
        // The other host's 401 is its own: only the configured server's ends the session.
        assertEquals(1, signedOut)
    }

    @Test
    fun anotherHostsRefusalDoesNotSignOut() {
        val mine = serve()
        val other = serve()
        var signedOut = 0
        val api = AssistantApi(base = { mine }, token = { "session" })
        api.onUnauthorized = { signedOut++ }

        api.get(other.resolve("api/models")!!)

        assertEquals(0, signedOut)
    }

    @Test
    fun theConfiguredServerIsReadPerCall() {
        val first = serve()
        val second = serve()
        var configured = first
        val api = AssistantApi(base = { configured }, token = { "session" })

        api.get(first.resolve("a")!!)
        configured = second
        api.get(second.resolve("b")!!)
        // The one the app left behind is another host now.
        api.get(first.resolve("c")!!)

        assertEquals(
            listOf("/a" to "Bearer session", "/b" to "Bearer session", "/c" to null),
            seen.toList(),
        )
    }

    @Test
    fun theSessionGoesToEveryRouteOfThePairedServer() {
        val tailscale = serve()
        val lan = serve()
        val other = serve()
        var signedOut = 0
        val api = AssistantApi(base = { tailscale }, token = { "session" }, origins = { listOf(tailscale, lan) })
        api.onUnauthorized = { signedOut++ }

        api.get(tailscale.resolve("api/models")!!)
        // The route the app uses away from home is as much the server's.
        api.get(lan.resolve("api/models")!!)
        api.get(other.resolve("api/models")!!)

        assertEquals(
            listOf("/api/models" to "Bearer session", "/api/models" to "Bearer session", "/api/models" to null),
            seen.toList(),
        )
        // Its own 401 ends nothing here either: only the paired server's routes carry the session.
        assertEquals(2, signedOut)
    }

    @Test
    fun noRouteTrustsAnythingWithoutAPairing() {
        val other = serve()
        var signedOut = 0
        val api = AssistantApi(base = { other }, token = { "session" }, origins = { emptyList() })
        api.onUnauthorized = { signedOut++ }

        api.get(other.resolve("api/models")!!)

        assertEquals(listOf("/api/models" to null), seen.toList())
        assertEquals(0, signedOut)
    }

    @Test
    fun anOriginIsSchemeHostAndPort() {
        val server = "https://kemiri-assistant.example".toHttpUrl()
        assertTrue(sameOrigin("https://kemiri-assistant.example".toHttpUrl(), server))
        assertTrue(sameOrigin("https://kemiri-assistant.example:443".toHttpUrl(), server))
        assertTrue(sameOrigin("https://kemiri-assistant.example/api/models".toHttpUrl(), server))
        assertFalse(sameOrigin("http://kemiri-assistant.example".toHttpUrl(), server))
        assertFalse(sameOrigin("https://kemiri-assistant.example:8443".toHttpUrl(), server))
        assertFalse(sameOrigin("https://other.example".toHttpUrl(), server))
        assertFalse(sameOrigin("https://kemiri-assistant.example.evil.test".toHttpUrl(), server))
        assertFalse(sameOrigin(server, null))
    }
}
