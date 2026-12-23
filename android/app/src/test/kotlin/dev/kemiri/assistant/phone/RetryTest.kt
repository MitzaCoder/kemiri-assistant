package dev.kemiri.assistant.phone

import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.offline.unreachable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RetryTest {
    @Test
    fun waitsLongerAfterEachFailureUpToAQuarterHour() {
        assertEquals(listOf(15L, 30, 60, 120, 240, 480, 900, 900, 900), (0..8).map { retryDelay(it) / 1000 })
        assertEquals(15_000L, retryDelay(-3))
        assertEquals(900_000L, retryDelay(Int.MAX_VALUE))
    }

    @Test
    fun dropsOnlyWhatTheServerReadAndRefused() {
        for (status in listOf(400, 413, 422)) assertTrue("$status", refusedForGood(status))
        // Not there yet, busy, down or unreachable: the events wait.
        for (status in listOf(0, 401, 403, 404, 408, 429, 500, 502, 503)) assertFalse("$status", refusedForGood(status))
    }

    /** A 401 is the session that has to be signed in again, not a refusal of what waits (AUTH.md). */
    @Test
    fun aSessionThatEndedKeepsWhatWaits() {
        assertTrue(unreachable(ApiException(401, "Unauthorized")))
        assertFalse(unreachable(ApiException(400, "bad")))
    }
}
