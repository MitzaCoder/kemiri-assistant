package dev.kemiri.assistant.speech

import androidx.media3.common.Player
import dev.kemiri.assistant.offline.speechKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SpeechTest {
    @Test
    fun namesARepliesAsTheServerDoes() {
        val key = speechKey("01a0f641-aaaa-7000-8000-000000000000", 1_790_000_000_123)
        assertEquals("01a0f641-aaaa-7000-8000-000000000000" to 1_790_000_000_123L, parseSpeechKey(key))
        assertNull(parseSpeechKey("../etc/1"))
        assertNull(parseSpeechKey("chat/1/2"))
        assertNull(parseSpeechKey("chat/x"))
        assertNull(parseSpeechKey("https://example.com/a"))
    }

    @Test
    fun goesThroughTheSpeedsAsTheWebDoes() {
        assertEquals(1.25f, nextSpeed(1f))
        assertEquals(0.75f, nextSpeed(2f))
        assertEquals(1f, nextSpeed(0.75f))
        // A speed from elsewhere starts the list over.
        assertEquals(1f, nextSpeed(3f))
    }

    @Test
    fun showsWhatThePlayerDoes() {
        assertEquals(SpeechStatus.Idle, speechStatus(Player.STATE_IDLE, true, false))
        assertEquals(SpeechStatus.Idle, speechStatus(Player.STATE_ENDED, true, false))
        assertEquals(SpeechStatus.Loading, speechStatus(Player.STATE_BUFFERING, true, false))
        assertEquals(SpeechStatus.Playing, speechStatus(Player.STATE_READY, true, true))
        assertEquals(SpeechStatus.Paused, speechStatus(Player.STATE_READY, false, false))
        assertEquals(SpeechStatus.Paused, speechStatus(Player.STATE_BUFFERING, false, false))
        // Ready but held back, as by a call taking the audio: paused, not loading.
        assertEquals(SpeechStatus.Paused, speechStatus(Player.STATE_READY, true, false))
    }
}
