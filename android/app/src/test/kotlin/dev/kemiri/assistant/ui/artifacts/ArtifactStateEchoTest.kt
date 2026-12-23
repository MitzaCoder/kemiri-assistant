package dev.kemiri.assistant.ui.artifacts

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtifactStateEchoTest {
    @Test
    fun aStateEventTheDeviceWroteItselfIsDropped() {
        assertTrue(dropsOwnEcho("device-1", "device-1"))
    }

    @Test
    fun anotherDevicesStateEventIsForwarded() {
        assertFalse(dropsOwnEcho("device-2", "device-1"))
    }

    @Test
    fun anEventWithNoWriterIsForwarded() {
        // the assistant editing `state/<key>.json` with its tools sends no `by`.
        assertFalse(dropsOwnEcho(null, "device-1"))
        assertFalse(dropsOwnEcho("", "device-1"))
    }
}
