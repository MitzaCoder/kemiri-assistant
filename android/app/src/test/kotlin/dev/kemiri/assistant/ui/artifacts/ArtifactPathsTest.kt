package dev.kemiri.assistant.ui.artifacts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactPathsTest {
    @Test
    fun servesTheFrameAndItsFilesAndTheTiles() {
        assertTrue(allowedPath("/api/apps/artifacts/trip/frame/"))
        assertTrue(allowedPath("/api/apps/artifacts/trip/frame/index.html"))
        assertTrue(allowedPath("/api/apps/artifacts/trip/frame/public/map.png"))
        assertTrue(allowedPath("/api/apps/artifacts/tiles/12/2048/1361.png"))
    }

    @Test
    fun servesRemoteImagesThroughTheServer() {
        assertTrue(allowedPath("/api/apps/artifacts/trip/image"))
        assertFalse(allowedPath("/api/apps/artifacts/trip/image/extra"))
        assertFalse(allowedPath("/api/apps/artifacts/trip/imagex"))
    }

    @Test
    fun theImageQueryReachesTheServer() {
        val query = "url=https%3A%2F%2Fcdn.example%2Fp.jpg"
        assertEquals(
            "/api/apps/artifacts/trip/image?$query",
            serverResourcePath("/api/apps/artifacts/trip/image", query),
        )
        assertEquals("/api/apps/artifacts/trip/frame/", serverResourcePath("/api/apps/artifacts/trip/frame/", null))
        assertEquals("/api/apps/artifacts/trip/frame/", serverResourcePath("/api/apps/artifacts/trip/frame/", ""))
    }

    @Test
    fun refusesEverythingElse() {
        assertFalse(allowedPath("/"))
        assertFalse(allowedPath("/api/apps/artifacts/"))
        assertFalse(allowedPath("/api/apps/artifacts/trip/data/plan"))
        assertFalse(allowedPath("/api/apps/artifacts/trip/state"))
        assertFalse(allowedPath("/api/apps/artifacts/trip/frames"))
        assertFalse(allowedPath("/api/apps/notifications"))
        assertFalse(allowedPath("https://evil.example/x"))
    }

    @Test
    fun contentTypeComesFromTheServerElseThePath() {
        assertEquals("text/html", mimeType("/api/apps/artifacts/trip/frame/", "text/html; charset=utf-8"))
        assertEquals("text/html", mimeType("/api/apps/artifacts/trip/frame/", null))
        assertEquals("image/png", mimeType("/api/apps/artifacts/trip/frame/public/a.png", null))
        assertEquals("application/pdf", mimeType("/api/apps/artifacts/trip/frame/public/a.pdf", null))
        assertEquals("application/octet-stream", mimeType("/api/apps/artifacts/trip/frame/public/a.bin", null))
    }

    @Test
    fun recognisesTheArtifactsOwnPublicFiles() {
        assertEquals("ticket.pdf", artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/trip/frame/public/ticket.pdf", "trip"))
        assertEquals("maps/day.png", artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/trip/frame/public/maps/day.png", "trip"))
        assertEquals("a%20b.pdf", artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/trip/frame/public/a%20b.pdf", "trip"))
    }

    @Test
    fun refusesUrlsThatAreNotTheArtifactsOwnPublicFiles() {
        assertNull(artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/other/frame/public/ticket.pdf", "trip"))
        assertNull(artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/trip/frame/index.html", "trip"))
        assertNull(artifactOwnPublicPath("https://appassets.androidplatform.net/api/apps/artifacts/trip/data/plan", "trip"))
        assertNull(artifactOwnPublicPath("https://evil.test/api/apps/artifacts/trip/frame/public/ticket.pdf", "trip"))
        assertNull(artifactOwnPublicPath("https://example.com/ticket.pdf", "trip"))
        assertNull(artifactOwnPublicPath("", "trip"))
    }
}
