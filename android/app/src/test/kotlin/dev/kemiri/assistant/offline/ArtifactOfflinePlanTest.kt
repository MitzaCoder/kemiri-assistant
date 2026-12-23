package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.ArtifactBuild
import dev.kemiri.assistant.data.ArtifactDataFile
import dev.kemiri.assistant.data.ArtifactOfflineSummary
import dev.kemiri.assistant.data.ArtifactPublicFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ArtifactOfflinePlanTest {
    private fun summary(
        build: String? = "b1",
        offline: Boolean = true,
        data: List<ArtifactDataFile> = emptyList(),
        public: List<ArtifactPublicFile> = emptyList(),
        stateVersion: String = "s1",
    ) = ArtifactOfflineSummary(
        id = "trip",
        title = "Prague",
        offline = offline,
        build = build?.let { ArtifactBuild(it, true, 1) },
        data = data,
        public = public,
        stateVersion = stateVersion,
    )

    private fun plan(
        kept: KeptOffline = KeptOffline(),
        summary: ArtifactOfflineSummary,
        frameCached: Boolean = false,
        cachedData: Set<String> = emptySet(),
        cachedPublic: Set<String> = emptySet(),
        stateCached: Boolean = false,
    ) = artifactOfflinePlan(kept, summary, frameCached, cachedData, cachedPublic, stateCached)

    @Test
    fun fetchesTheFrameWhenItsBuildChangedOrItIsMissing() {
        assertEquals("b1", plan(summary = summary()).frame)
        assertEquals("b2", plan(KeptOffline(build = "b1"), summary(build = "b2"), frameCached = true).frame)
        assertNull(plan(KeptOffline(build = "b1"), summary(build = "b1"), frameCached = true).frame)
        assertNull(plan(summary = summary(build = null)).frame)
        assertNull(plan(summary = summary(offline = false)).frame)
    }

    @Test
    fun fetchesOnlyDataFilesWhoseVersionChanged() {
        val s = summary(data = listOf(ArtifactDataFile("places", "v2"), ArtifactDataFile("food", "v1")))
        val kept = KeptOffline(data = mapOf("places" to "v1", "food" to "v1"))
        val outcome = plan(kept, s, cachedData = setOf("places", "food"))
        assertEquals(listOf("places"), outcome.data.map { it.name })
        assertEquals(setOf("places", "food"), outcome.keepData.keys)
        assertEquals(emptySet<String>(), outcome.dropData)
    }

    @Test
    fun refetchesDataThatIsListedButMissing() {
        val s = summary(data = listOf(ArtifactDataFile("places", "v1")))
        val kept = KeptOffline(data = mapOf("places" to "v1"))
        assertEquals(listOf("places"), plan(kept, s, cachedData = emptySet()).data.map { it.name })
    }

    @Test
    fun dropsDataTheManifestNoLongerNames() {
        val s = summary(data = listOf(ArtifactDataFile("food", "v1")))
        val kept = KeptOffline(data = mapOf("places" to "v1", "food" to "v1"))
        val outcome = plan(kept, s, cachedData = setOf("places", "food"))
        assertEquals(setOf("places"), outcome.dropData)
    }

    @Test
    fun fetchesOnlyPublicFilesWhoseVersionChanged() {
        val s = summary(public = listOf(ArtifactPublicFile("map.png", "v2"), ArtifactPublicFile("a.pdf", "v1")))
        val kept = KeptOffline(public = mapOf("map.png" to "v1", "a.pdf" to "v1"))
        val outcome = plan(kept, s, cachedPublic = setOf("map.png", "a.pdf"))
        assertEquals(listOf("map.png"), outcome.public.map { it.path })
        assertEquals(emptySet<String>(), outcome.dropPublic)
    }

    @Test
    fun dropsPublicFilesTheManifestNoLongerNames() {
        val s = summary(public = listOf(ArtifactPublicFile("map.png", "v1")))
        val kept = KeptOffline(public = mapOf("map.png" to "v1", "old.png" to "v1"))
        val outcome = plan(kept, s, cachedPublic = setOf("map.png", "old.png"))
        assertEquals(setOf("old.png"), outcome.dropPublic)
    }

    @Test
    fun fetchesTheStateOnlyWhenItChangedOrIsMissing() {
        assertEquals("s1", plan(summary = summary()).state)
        assertEquals("s2", plan(KeptOffline(stateVersion = "s1"), summary(stateVersion = "s2"), stateCached = true).state)
        assertNull(plan(KeptOffline(stateVersion = "s1"), summary(stateVersion = "s1"), stateCached = true).state)
        assertEquals("s1", plan(KeptOffline(stateVersion = "s1"), summary(stateVersion = "s1"), stateCached = false).state)
    }
}
