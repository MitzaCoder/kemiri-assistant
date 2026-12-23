package dev.kemiri.assistant.data

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * The pairing link (`AUTH.md`): `kemiri-assistant://pair?server=…&id=…#token=…`, what
 * the server's QR code holds and the phone's camera opens.
 */
class PairLinkTest {
    @Test
    fun aLinkRoundTrips() {
        val link = PairLink.of("https://kemiri-assistant.example.ts.net", "id-1", "token_ABC-123")
        assertEquals(PairLink("https://kemiri-assistant.example.ts.net", "id-1", "token_ABC-123"), PairLink.parse(link))
        assertTrue(link.startsWith(PairLink.SCHEME))
    }

    @Test
    fun anAddressWithItsOwnPunctuationSurvives() {
        val server = "http://100.64.0.1:5199/"
        val link = PairLink.of(server, "a+b/c==", "t")
        assertEquals(PairLink(server, "a+b/c==", "t"), PairLink.parse(link))
    }

    @Test
    fun spacesAroundAPastedLinkAreFine() {
        val link = PairLink.of("https://kemiri-assistant.example", "id", "token")
        assertNotNull(PairLink.parse("\n  $link  \n"))
    }

    @Test
    fun otherParametersAreIgnored() {
        val link = PairLink.SCHEME + "://pair?x=1&server=https://kemiri-assistant.example&id=id-1#token=t&y=2"
        assertEquals(PairLink("https://kemiri-assistant.example", "id-1", "t"), PairLink.parse(link))
    }

    @Test
    fun aLinkOfAnotherSchemeOrHostIsNotAPairingLink() {
        assertNull(PairLink.parse("https://pair?server=https://kemiri-assistant.example&id=id#token=t"))
        assertNull(PairLink.parse("${PairLink.SCHEME}://web?server=https://kemiri-assistant.example&id=id#token=t"))
    }

    @Test
    fun everyPartIsNeeded() {
        // Built from the scheme the build gives the app and the manifest, so a rename needs no edit here.
        val prefix = "${PairLink.SCHEME}://pair"
        assertNull(PairLink.parse("$prefix?id=id#token=t"))
        assertNull(PairLink.parse("$prefix?server=https://kemiri-assistant.example#token=t"))
        assertNull(PairLink.parse("$prefix?server=https://kemiri-assistant.example&id=id"))
        // The token is in the fragment, which the server never sees; not in the query.
        assertNull(PairLink.parse("$prefix?server=https://kemiri-assistant.example&id=id&token=t"))
        assertNull(PairLink.parse(prefix))
        assertNull(PairLink.parse(""))
    }

    @Test
    fun theSchemeIsWhatTheBuildGives() {
        // Renaming the project changes pairScheme in app/build.gradle.kts alone: the
        // manifest and this parsing both take it from there.
        assertTrue(PairLink.SCHEME.isNotBlank())
        assertFalse(PairLink.SCHEME.contains("://"))
    }
}

/**
 * Pairing with a server (`AUTH.md`) against a fake: the description is read
 * first and the id checked, and only then does the one-use token leave.
 */
class PairingTest {
    private val fakes = mutableListOf<FakeServer>()

    @After
    fun stop() {
        fakes.forEach { it.stop() }
    }

    private fun fake(
        id: String = "server-1",
        name: String = "Kemiri Assistant",
        routes: List<Pair<String, String>> = emptyList(),
        pairStatus: Int = 200,
        session: String? = "session-token",
    ): FakeServer = FakeServer(id, name, routes, pairStatus, session).start().also { fakes += it }

    private fun api(server: HttpUrl) = AssistantApi(base = { server }, token = { null })

    private fun link(fake: FakeServer, id: String = "server-1", token: String = "one-use") =
        PairLink(fake.url.toString(), id, token)

    // A fake server has no certificate to validate, which is what the trust rule is about:
    // these tests are about what pairing sends, so they trust the fake (TrustTest covers the rule).
    private fun pair(server: HttpUrl, link: PairLink, deviceName: String = "Pixel"): PairedDevice =
        runBlocking { pairDevice(api(server), link, deviceName, trust = { true }) }

    /** Why pairing [link] at [server] did not work; the test fails when it does. */
    private fun failure(server: HttpUrl, link: PairLink): PairingProblem {
        try {
            pair(server, link)
        } catch (e: PairingException) {
            return e.problem
        }
        fail("pairing should not have worked")
        error("unreachable")
    }

    @Test
    fun theTokenIsSentOnlyAfterTheServerSaysItIsTheOneTheLinkNames() {
        val fake = fake(id = "another-server")
        assertEquals(PairingProblem.WrongServer, failure(fake.url, link(fake, id = "server-1")))
        // Only the description was asked for: the token never left this phone.
        assertEquals(listOf("/.well-known/kemiri-assistant"), fake.requests.map { it.path })
    }

    @Test
    fun aGoodLinkLeavesTheSessionAndTheServerRoutes() {
        val fake = fake(
            id = "server-1",
            name = "Kemiri Assistant",
            routes = listOf(
                "https://kemiri-assistant.example.ts.net" to "tailscale",
                // The route the link named, as the server lists it too: kept once.
                "https://kemiri-assistant.example.ts.net" to "custom",
                "https://192.168.1.20:5199/" to "lan",
            ),
        )
        val paired = pair(fake.url, link(fake, token = "one-use"), "Google Pixel 8")

        assertEquals("session-token", paired.token)
        assertEquals(fake.url, paired.route)
        assertEquals("server-1", paired.server.id)
        assertEquals("Kemiri Assistant", paired.server.name)
        // The route that answered first, then the description's, each origin once.
        assertEquals(
            listOf(fake.url.toString(), "https://kemiri-assistant.example.ts.net/", "https://192.168.1.20:5199/"),
            paired.server.routes,
        )

        val exchange = fake.requests.last()
        assertEquals("/api/auth/pair", exchange.path)
        // The token is the request's, never a header: there is no session yet.
        assertNull(exchange.authorization)
        val body = WireJson.parseToJsonElement(exchange.body).jsonObject
        assertEquals("one-use", body.string("token"))
        assertEquals("Google Pixel 8", body.string("deviceName"))
        assertTrue(fake.requests.all { it.authorization == null })
    }

    @Test
    fun aTokenUsedAlreadyOrExpiredIsRefused() {
        val fake = fake(pairStatus = 401, session = null)
        assertEquals(PairingProblem.Refused, failure(fake.url, link(fake)))
    }

    @Test
    fun tooManyTriesIsRateLimited() {
        val fake = fake(pairStatus = 429, session = null)
        assertEquals(PairingProblem.RateLimited, failure(fake.url, link(fake)))
    }

    @Test
    fun aSessionTheServerDidNotAnswerWithIsAServerWithoutOne() {
        val fake = fake(session = null)
        assertEquals(PairingProblem.NoSession, failure(fake.url, link(fake)))
    }

    @Test
    fun aServerOutOfReachIsUnreachable() {
        val gone = fake()
        val route = gone.url
        gone.stop()
        fakes -= gone
        assertEquals(PairingProblem.Unreachable, failure(route, PairLink(route.toString(), "server-1", "one-use")))
    }

    @Test
    fun aServerPartThatIsNotAnAddressIsABadLink() {
        assertEquals(
            PairingProblem.BadLink,
            failure("http://127.0.0.1:1/".toHttpUrl(), PairLink("not an address", "id", "token")),
        )
    }

    @Test
    fun anAddressThatIsNotHttpsIsRefusedBeforeAnythingIsSent() {
        val fake = fake()
        // The rule itself, as in a release build: http to a LAN address is refused.
        val refused = try {
            runBlocking { pairDevice(api(fake.url), link(fake), "Pixel", trust = { mayCarrySession(it, debug = false) }) }
            null
        } catch (e: PairingException) {
            e.problem
        }
        assertEquals(PairingProblem.Insecure, refused)
        // Not even the description was asked for: the token could not have gone anywhere.
        assertTrue(fake.requests.isEmpty())
    }

    @Test
    fun onlyHttpsRoutesAreLearned() {
        val description = ServerDescription(
            id = "server-1",
            name = "Kemiri Assistant",
            routes = listOf(
                ServerRoute("https://kemiri-assistant.example.ts.net", "tailscale"),
                // A LAN address in the clear: another device could answer there, with the same id.
                ServerRoute("http://192.168.1.20:5199/", "lan"),
                // Plain http on the phone itself: any app listening there would take the session,
                // whatever kind the description gives it.
                ServerRoute("http://127.0.0.1:5199/", "custom"),
                // The kind alone rules a route out, https or no.
                ServerRoute("https://kemiri-assistant.example:8443/", "loopback"),
                // The route the app paired through, as the server lists it too: kept once.
                ServerRoute("https://kemiri-assistant.example.ts.net/", "custom"),
            ),
        )
        val paired = routesOf("https://kemiri-assistant.example/".toHttpUrl(), description)
        assertEquals(
            listOf("https://kemiri-assistant.example/", "https://kemiri-assistant.example.ts.net/"),
            paired.routes,
        )
    }

    @Test
    fun theEmulatorHostIsTheOnlyPlainHttpRouteADebugBuildKeeps() {
        val description = ServerDescription(
            id = "server-1",
            routes = listOf(
                ServerRoute("http://10.0.2.2:5199/", "lan"),
                ServerRoute("http://127.0.0.1:5199/", "loopback"),
                ServerRoute("http://192.168.1.20:5199/", "lan"),
            ),
        )
        val debug = routesOf("https://kemiri-assistant.example/".toHttpUrl(), description) { mayCarrySession(it, debug = true) }
        assertEquals(listOf("https://kemiri-assistant.example/", "http://10.0.2.2:5199/"), debug.routes)

        val release = routesOf("https://kemiri-assistant.example/".toHttpUrl(), description) { mayCarrySession(it, debug = false) }
        assertEquals(listOf("https://kemiri-assistant.example/"), release.routes)
    }
}

/** A server that answers its description and the exchange, recording what it saw. */
private class FakeServer(
    val id: String,
    val name: String,
    val routes: List<Pair<String, String>>,
    val pairStatus: Int,
    val session: String?,
) {
    data class Request(val path: String, val authorization: String?, val body: String)

    val requests = CopyOnWriteArrayList<Request>()
    lateinit var url: HttpUrl
    private lateinit var http: HttpServer

    fun start(): FakeServer {
        http = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        http.createContext("/") { exchange ->
            val body = exchange.requestBody.bufferedReader().readText()
            requests += Request(exchange.requestURI.path, exchange.requestHeaders.getFirst("Authorization"), body)
            when (exchange.requestURI.path) {
                "/.well-known/kemiri-assistant" -> respond(
                    exchange,
                    200,
                    buildJsonObject {
                        put("id", id)
                        put("name", name)
                        put("version", "1.0.0")
                        put("routes", buildJsonArray {
                            for ((route, kind) in routes) add(buildJsonObject { put("url", route); put("kind", kind) })
                        })
                    }.toString(),
                )
                "/api/auth/pair" -> respond(
                    exchange,
                    pairStatus,
                    if (pairStatus == 200) """{"ok":true}""" else """{"message":"no"}""",
                    if (pairStatus == 200 && session != null) mapOf("set-auth-token" to session) else emptyMap(),
                )
                else -> respond(exchange, 404, "{}")
            }
        }
        http.start()
        url = "http://127.0.0.1:${http.address.port}/".toHttpUrl()
        return this
    }

    fun stop() = http.stop(0)

    private fun respond(exchange: HttpExchange, status: Int, body: String, headers: Map<String, String> = emptyMap()) {
        headers.forEach { (name, value) -> exchange.responseHeaders.set(name, value) }
        exchange.responseHeaders.set("Content-Type", "application/json")
        val bytes = body.toByteArray()
        exchange.sendResponseHeaders(status, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }
}
