package dev.kemiri.assistant.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppDrawerGestureTest {
    @Test
    fun theArtifactViewerDoesNotOpenTheDrawerBySwipe() {
        assertFalse(drawerGesturesEnabled(onArtifactViewer = true, drawerOpen = false))
    }

    @Test
    fun otherScreensStillOpenTheDrawerBySwipe() {
        assertTrue(drawerGesturesEnabled(onArtifactViewer = false, drawerOpen = false))
    }

    @Test
    fun anOpenDrawerCanAlwaysBeClosedBySwipe() {
        assertTrue(drawerGesturesEnabled(onArtifactViewer = true, drawerOpen = true))
        assertTrue(drawerGesturesEnabled(onArtifactViewer = false, drawerOpen = true))
    }
}
