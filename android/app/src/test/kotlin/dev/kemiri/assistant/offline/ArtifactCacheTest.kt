package dev.kemiri.assistant.offline

import java.nio.file.Files
import kotlin.io.path.createTempDirectory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactCacheTest {
    private val dir = createTempDirectory("artifact-cache").toFile()

    private fun cache() = ArtifactCache(dir)

    @Test
    fun writesAndReadsFiles() {
        val cache = cache()
        cache.putText(ArtifactCache.LIST, """{"artifacts":[]}""")
        cache.put(ArtifactCache.resource("/api/apps/artifacts/a/frame/"), byteArrayOf(1, 2, 3))

        assertEquals("""{"artifacts":[]}""", cache.text(ArtifactCache.LIST))
        assertEquals(listOf<Byte>(1, 2, 3), cache.bytes(ArtifactCache.resource("/api/apps/artifacts/a/frame/"))?.toList())
    }

    @Test
    fun refusesToEscapeItsDirectory() {
        val cache = cache()
        cache.putText("../escape", "nope")
        assertTrue(Files.list(dir.toPath()).use { it.noneMatch { f -> f.fileName.toString() == "escape" } })
        assertNull(cache.text("a/../../escape"))
    }

    @Test
    fun aResourceKeyDoesNotDependOnTraversal() {
        val cache = cache()
        cache.putText(ArtifactCache.resource("/api/apps/artifacts/a/frame/x.png"), "x")
        assertEquals("x", cache.text(ArtifactCache.resource("/api/apps/artifacts/a/frame/x.png")))
        assertNull(cache.text(ArtifactCache.resource("/api/apps/artifacts/a/frame/../../etc")))
    }

    @Test
    fun keepsARemoteImageByItsWholeQueryPath() {
        val cache = cache()
        val path = "/api/apps/artifacts/a/image?url=https%3A%2F%2Fcdn%2Fx.png"
        cache.put(ArtifactCache.resource(path), byteArrayOf(9, 8, 7))
        assertEquals(listOf<Byte>(9, 8, 7), cache.bytes(ArtifactCache.resource(path))?.toList())
        // Another URL is another file.
        assertNull(cache.bytes(ArtifactCache.resource("/api/apps/artifacts/a/image?url=https%3A%2F%2Fcdn%2Fy.png")))
    }

    @Test
    fun keepOnlyDropsDetailsOfGoneArtifacts() {
        val cache = cache()
        cache.putText(ArtifactCache.detail("a"), "a")
        cache.putText(ArtifactCache.detail("b"), "b")
        cache.putText(ArtifactCache.data("b", "plan"), "{}")
        cache.keepOnly(setOf("a"))

        assertEquals("a", cache.text(ArtifactCache.detail("a")))
        assertNull(cache.text(ArtifactCache.detail("b")))
        assertNull(cache.text(ArtifactCache.data("b", "plan")))
    }

    @Test
    fun keysAreThePageProtocol() {
        assertTrue(ArtifactCache.KEY.matches("weather.now"))
        assertTrue(ArtifactCache.KEY.matches("a-b_c"))
        assertTrue(!ArtifactCache.KEY.matches("a b"))
        assertTrue(!ArtifactCache.KEY.matches("../x"))
        assertTrue(!ArtifactCache.KEY.matches(""))
        assertTrue(!ArtifactCache.KEY.matches("a".repeat(65)))
    }

    @Test
    fun offlineManifestsAreListed() {
        val cache = cache()
        cache.putText(ArtifactCache.offline("trip"), "{}")
        cache.putText(ArtifactCache.offline("thinkpad"), "{}")
        assertEquals(setOf("trip", "thinkpad"), cache.offlineIds())
    }
}
