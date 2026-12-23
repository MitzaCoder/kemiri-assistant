package dev.kemiri.assistant.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class OutboxTest {
    private fun file() = File(Files.createTempDirectory("outbox").toFile(), "outbox.jsonl")

    private fun removed(i: Int) = Removed("k$i", i.toLong(), "dismissed")

    @Test
    fun handsOutTheOldestFirstAndKeepsThemUntilDropped() {
        val box = Outbox(file())
        box.add((1..5).map(::removed))
        assertEquals((1..3).map(::removed), box.peek(3))
        assertEquals((1..3).map(::removed), box.peek(3))
        box.drop(3)
        assertEquals(listOf(removed(4), removed(5)), box.peek(10))
        assertEquals(2, box.size)
    }

    @Test
    fun survivesTheAppBeingKilled() {
        val file = file()
        Outbox(file).apply {
            add(listOf(removed(1), Posted("k", "com.whatsapp", "WhatsApp", 1, messages = listOf(Message("Ana", "hi", 1)))))
            drop(1)
        }
        assertEquals(listOf(Posted("k", "com.whatsapp", "WhatsApp", 1, messages = listOf(Message("Ana", "hi", 1)))), Outbox(file).peek(10))
    }

    @Test
    fun dropsTheOldestPastItsCapacity() {
        val box = Outbox(file(), capacity = 3)
        box.add((1..5).map(::removed))
        assertEquals((3..5).map(::removed), box.peek(10))
    }

    @Test
    fun skipsALineCutShortByACrash() {
        val file = file()
        Outbox(file).add(listOf(removed(1), removed(2)))
        file.appendText("{\"type\":\"removed\",\"key\":\"k3\",\"at\":")
        assertEquals(listOf(removed(1), removed(2)), Outbox(file).peek(10))
    }

    @Test
    fun emptiesItsFile() {
        val file = file()
        Outbox(file).apply { add(listOf(removed(1))); drop(5) }
        assertTrue(file.exists())
        assertEquals("", file.readText())
        assertFalse(File(file.parentFile, "${file.name}.tmp").exists())
        assertEquals(0, Outbox(file).size)
    }

    @Test
    fun takesEventsFromSeveralThreads() {
        val box = Outbox(file(), capacity = 10_000)
        (1..8).map { t -> Thread { repeat(50) { box.add(listOf(removed(t * 1000 + it))) } } }.onEach { it.start() }.forEach { it.join() }
        assertEquals(400, box.size)
    }
}
