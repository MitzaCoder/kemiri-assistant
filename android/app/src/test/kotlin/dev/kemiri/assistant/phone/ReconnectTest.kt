package dev.kemiri.assistant.phone

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectTest {
    private val wait = 200L

    @Test
    fun triesNothingWhenAndroidConnectsItAlready() = runBlocking {
        val connected = MutableStateFlow(false)
        val tried = mutableListOf<String>()
        launch { delay(50); connected.value = true }
        assertTrue(reconnect(connected, listOf({ tried += "rebind" }, { tried += "toggle" }), wait))
        assertEquals(emptyList<String>(), tried)
    }

    @Test
    fun stopsAtTheFirstStepThatWorks() = runBlocking {
        val connected = MutableStateFlow(false)
        val tried = mutableListOf<String>()
        val steps = listOf<suspend () -> Unit>(
            { tried += "rebind" },
            { tried += "toggle"; launch { delay(20); connected.value = true } },
            { tried += "never" },
        )
        assertTrue(reconnect(connected, steps, wait))
        assertEquals(listOf("rebind", "toggle"), tried)
    }

    @Test
    fun givesUpAfterEveryStepFailed() = runBlocking {
        val connected = MutableStateFlow(false)
        val tried = mutableListOf<String>()
        assertFalse(reconnect(connected, listOf({ tried += "rebind" }, { tried += "toggle" }), wait))
        assertEquals(listOf("rebind", "toggle"), tried)
    }

    @Test
    fun tellsTheServerOnlyWhatItKnows() {
        assertEquals("off", listenerWire(enabled = false, hasAccess = true, state = ListenerState.Connected))
        assertEquals("no-access", listenerWire(enabled = true, hasAccess = false, state = ListenerState.Connected))
        assertEquals("connected", listenerWire(enabled = true, hasAccess = true, state = ListenerState.Connected))
        assertEquals("disconnected", listenerWire(enabled = true, hasAccess = true, state = ListenerState.Disconnected))
        // Still reconnecting: the server keeps what it had.
        assertNull(listenerWire(enabled = true, hasAccess = true, state = ListenerState.Connecting))
    }
}
