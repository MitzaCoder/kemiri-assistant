package dev.kemiri.assistant.ui.artifacts

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactReloadTest {
    @Test
    fun reloadsOnlyForABuildIdThePageDoesNotShowYet() {
        assertTrue(reloadsFor(null, "b1"))
        assertTrue(reloadsFor("", "b1"))
        assertTrue(reloadsFor("b1", "b2"))
    }

    @Test
    fun aRebuildWithTheSameIdDoesNotReload() {
        assertFalse(reloadsFor("b1", "b1"))
    }

    @Test
    fun aFailedBuildOrAnEmptyIdDoesNotReload() {
        assertFalse(reloadsFor("b1", null))
        assertFalse(reloadsFor("b1", ""))
    }
}
