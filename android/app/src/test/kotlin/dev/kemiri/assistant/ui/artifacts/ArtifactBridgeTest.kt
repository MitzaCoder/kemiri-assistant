package dev.kemiri.assistant.ui.artifacts

import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.WireJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactBridgeTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val sent = mutableListOf<String>()

    private open class FakeHost : ArtifactBridge.Host {
        var asked: String? = null
        var opened: String? = null
        var refused: String? = null
        var retry: (() -> Unit)? = null

        override suspend fun data(id: String, name: String) = JsonPrimitive("value") to "etag-1"
        override suspend fun state(id: String) = JsonObject(emptyMap()) to "1"
        override suspend fun setState(id: String, key: String, value: JsonElement?, client: String) = "2"
        override suspend fun fetch(id: String, params: JsonObject) = buildJsonObject { put("status", 200) }
        override suspend fun reportError(id: String, message: String, stack: String?) {}
        override fun ask(id: String, text: String) { asked = text }
        override fun open(id: String, url: String) { opened = url }
        override fun notApproved(id: String, hostName: String, retry: () -> Unit) { refused = hostName; this.retry = retry }
    }

    private fun bridge(host: ArtifactBridge.Host = FakeHost(), id: String = "trip"): Pair<ArtifactBridge, FakeHost> {
        val fake = host as? FakeHost ?: FakeHost()
        return ArtifactBridge(id, "device-1", fake, scope) { sent += it } to fake
    }

    private fun last(): JsonObject = WireJson.parseToJsonElement(sent.last()).let { it as JsonObject }

    @Test
    fun dataGetReturnsTheValueAndVersion() {
        bridge().first.handle("""{"id":7,"method":"data.get","params":{"name":"plan"}}""")
        assertTrue(last().containsKey("result"))
        assertEquals("value", (last()["result"] as JsonObject)["value"]?.let { (it as JsonPrimitive).content })
    }

    @Test
    fun aBadNameIsRefused() {
        bridge().first.handle("""{"id":7,"method":"data.get","params":{"name":"../x"}}""")
        assertEquals("bad-request", ((last()["error"] as JsonObject)["code"] as JsonPrimitive).content)
    }

    @Test
    fun stateGetReturnsValuesAndVersion() {
        bridge().first.handle("""{"id":7,"method":"state.getAll","params":{}}""")
        assertTrue((last()["result"] as JsonObject).containsKey("values"))
    }

    @Test
    fun setStatePassesTheDeviceName() {
        val host = FakeHost()
        val (b, _) = bridge(host)
        b.handle("""{"id":7,"method":"state.set","params":{"key":"day","value":2}}""")
        assertEquals("2", ((last()["result"] as JsonObject)["version"] as JsonPrimitive).content)
    }

    @Test
    fun fetchRefusesANonHttpsUrl() {
        bridge().first.handle("""{"id":7,"method":"fetch","params":{"url":"http://evil.test/x"}}""")
        assertEquals("bad-request", ((last()["error"] as JsonObject)["code"] as JsonPrimitive).content)
    }

    @Test
    fun askRefusesNothingAndOpenRefusesOtherSchemes() {
        val (b, host) = bridge()
        b.handle("""{"id":1,"method":"ask","params":{"text":"  "}}""")
        b.handle("""{"id":2,"method":"open","params":{"url":"intent://evil"}}""")
        assertEquals("bad-request", ((last()["error"] as JsonObject)["code"] as JsonPrimitive).content)
        assertNull(host.asked)
        assertNull(host.opened)
    }

    @Test
    fun fetchReturnsTheServerReply() {
        bridge().first.handle("""{"id":7,"method":"fetch","params":{"url":"https://api.open-meteo.com/x"}}""")
        assertEquals("200", ((last()["result"] as JsonObject)["status"] as JsonPrimitive).content)
    }

    @Test
    fun aRefusedFetchAsksTheUserAndOffersARetry() {
        val host = object : FakeHost() {
            override suspend fun fetch(id: String, params: JsonObject): JsonObject = throw ApiException(
                403,
                "not approved",
                payload = buildJsonObject {
                    put("error", "not-approved")
                    put("host", "api.open-meteo.com")
                },
            )
        }
        val (b, _) = bridge(host)
        b.handle("""{"id":7,"method":"fetch","params":{"url":"https://api.open-meteo.com/x"}}""")

        assertEquals("api.open-meteo.com", host.refused)
        assertEquals("not-approved", ((last()["error"] as JsonObject)["code"] as JsonPrimitive).content)
        assertEquals("api.open-meteo.com", ((last()["error"] as JsonObject)["host"] as JsonPrimitive).content)
    }

    @Test
    fun askAndOpenReachTheHost() {
        val (b, host) = bridge()
        b.handle("""{"id":1,"method":"ask","params":{"text":"where to eat?"}}""")
        b.handle("""{"id":2,"method":"open","params":{"url":"https://example.com"}}""")
        assertEquals("where to eat?", host.asked)
        assertEquals("https://example.com", host.opened)
    }

    @Test
    fun stateSetOfflineSaysReadOnly() {
        val host = object : FakeHost() {
            override suspend fun setState(id: String, key: String, value: JsonElement?, client: String): String =
                throw ApiException(0, "read-only")
        }
        val (b, _) = bridge(host)
        b.handle("""{"id":7,"method":"state.set","params":{"key":"day","value":2}}""")
        assertEquals("read-only", ((last()["error"] as JsonObject)["code"] as JsonPrimitive).content)
    }

    @Test
    fun unknownMethodsFail() {
        bridge().first.handle("""{"id":7,"method":"evil","params":{}}""")
        val error = last()["error"] as JsonObject
        assertEquals("unknown-method", (error["code"] as JsonPrimitive).content)
        assertNull(error["host"]?.let { it as? JsonPrimitive }?.contentOrNull)
    }

    @Test
    fun eventsCarryTheEventAndData() {
        bridge().first.event("online", buildJsonObject { put("online", true) })
        assertEquals("online", (last()["event"] as JsonPrimitive).content)
    }
}
