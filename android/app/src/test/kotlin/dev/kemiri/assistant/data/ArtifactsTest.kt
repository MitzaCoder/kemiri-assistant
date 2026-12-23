package dev.kemiri.assistant.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactsTest {
    @Test
    fun parsesTheListEnvelope() {
        val list = WireJson.decodeFromString(
            ArtifactsEnvelope.serializer(),
            """{"artifacts":[{"id":"trip","title":"Prague","description":"days","build":{"id":"b1","ok":true,"at":1},"pending":{"connect":["api.open-meteo.com"],"refresh":false}}]}""",
        ).artifacts
        assertEquals(1, list.size)
        assertEquals("Prague", list[0].title)
        assertTrue(list[0].build!!.ok)
        assertEquals(listOf("api.open-meteo.com"), list[0].pending.connect)
    }

    @Test
    fun parsesTheDetailAndIgnoresUnknownFields() {
        val detail = WireJson.decodeFromString(
            ArtifactEnvelope.serializer(),
            """{"artifact":{"id":"trip","title":"Prague","connect":[{"host":"api.open-meteo.com","approved":true}],"links":["example.com"],"chats":[{"id":"c1","title":"Prague trip","updatedAt":9}],"extra":1}}""",
        ).artifact
        assertEquals("Prague", detail.title)
        assertEquals(1, detail.connect.size)
        assertTrue(detail.connect[0].approved)
        assertTrue(detail.linkAllowed("EXAMPLE.com"))
        assertEquals(listOf("c1"), detail.chats.map { it.id })
        assertFalse(detail.awaitingApproval)
    }

    @Test
    fun awaitingApprovalNamesHostsAndRefresh() {
        val detail = ArtifactDetail(id = "a", title = "A", pending = ArtifactPending(connect = listOf("x.test")))
        assertTrue(detail.awaitingApproval)
        val refreshing = ArtifactDetail(id = "a", title = "A", pending = ArtifactPending(refresh = true))
        assertTrue(refreshing.awaitingApproval)
    }

    @Test
    fun parsesAnArtifactOfflineSummary() {
        val entry = WireJson.decodeFromString(
            ArtifactOfflineSummary.serializer(),
            """{"id":"prague","title":"Prague","build":{"id":"b1","ok":true,"at":1},"offline":true,"data":[{"name":"places","version":"v1"}],"stateVersion":"s1","public":[{"path":"map.png","version":"p1"}]}""",
        )
        assertEquals("b1", entry.build!!.id)
        assertEquals(listOf("places"), entry.data.map { it.name })
        assertEquals("s1", entry.stateVersion)
        assertEquals(listOf("map.png"), entry.public.map { it.path })
    }

    @Test
    fun readsTheRefreshScriptForTheApprovalDialog() {
        val detail = WireJson.decodeFromString(
            ArtifactEnvelope.serializer(),
            """{"artifact":{"id":"trip","title":"Prague","pending":{"connect":[],"refresh":true},"refresh":{"schedule":"0 7 * * *","script":"scripts/refresh.py","prompt":"Refresh the weather","approved":false,"scriptSource":"print('hi')","scriptTruncated":true}}}""",
        ).artifact
        assertTrue(detail.awaitingApproval)
        assertEquals("print('hi')", detail.refresh!!.scriptSource)
        assertTrue(detail.refresh!!.scriptTruncated)
        assertEquals("Refresh the weather", detail.refresh!!.prompt)
    }

    @Test
    fun readsAnArtifactCard() {
        val widget: JsonObject = buildJsonObject {
            put("type", "artifact")
            put("id", "trip")
            put("title", "Prague")
            put("description", "days")
            put("build", buildJsonObject { put("id", "b1"); put("ok", false) })
            put("errors", 3)
        }
        val card = artifactCardOf(widget)!!
        assertEquals("trip", card.id)
        assertEquals("Prague", card.title)
        assertFalse(card.ok)
        assertEquals(3, card.errors)
        assertNull(artifactCardOf(buildJsonObject { put("type", "weather.now") }))
    }
}
