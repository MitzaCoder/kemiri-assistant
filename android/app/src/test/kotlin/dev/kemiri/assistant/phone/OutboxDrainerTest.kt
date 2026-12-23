package dev.kemiri.assistant.phone

import dev.kemiri.assistant.data.ApiException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.nio.file.Files

class OutboxDrainerTest {
    private fun file() = File(Files.createTempDirectory("outbox").toFile(), "outbox.jsonl")

    private fun removed(i: Int) = Removed("k$i", i.toLong(), "dismissed")

    /** An ask while a drain is under way joins it: the batch in flight is not dropped twice, and what queued beside it still goes. */
    @Test
    fun oneDrainAtATimeNeverDropsWhatItDidNotSend() = runBlocking {
        val box = Outbox(file())
        box.add(listOf(removed(1), removed(2)))
        val firstSendEntered = CompletableDeferred<Unit>()
        val releaseFirst = CompletableDeferred<Unit>()
        val sent = mutableListOf<List<NotificationEvent>>()
        val drainer = OutboxDrainer(box, retryDelay = { 10 }) { batch ->
            sent += batch
            if (sent.size == 1) {
                firstSendEntered.complete(Unit)
                releaseFirst.await()
            }
        }
        val first = launch { drainer.drain() }
        withTimeout(5_000) { firstSendEntered.await() }
        // Queued while the first send is in flight, and asked for again there.
        box.add(listOf(removed(3), removed(4)))
        val second = launch { drainer.drain() }
        releaseFirst.complete(Unit)
        first.join()
        second.join()
        assertEquals(listOf(listOf(removed(1), removed(2)), listOf(removed(3), removed(4))), sent)
        assertEquals(0, box.size)
    }

    /** Events queued during a send wait for the next batch rather than going with the one dropped. */
    @Test
    fun eventsQueuedDuringASendWaitForTheNextBatch() = runBlocking {
        val box = Outbox(file())
        box.add((1..3).map(::removed))
        val sent = mutableListOf<List<NotificationEvent>>()
        val drainer = OutboxDrainer(box, retryDelay = { 10 }) { batch ->
            sent += batch
            if (sent.size == 1) box.add(listOf(removed(4)))
        }
        drainer.drain()
        assertEquals(listOf((1..3).map(::removed), listOf(removed(4))), sent)
        assertEquals(0, box.size)
    }

    /** A send interrupted in flight drops nothing: the server may not have taken the batch. */
    @Test
    fun aSendCancelledInFlightDropsNothing() = runBlocking {
        val box = Outbox(file())
        box.add((1..3).map(::removed))
        val entered = CompletableDeferred<Unit>()
        val drainer = OutboxDrainer(box) {
            entered.complete(Unit)
            CompletableDeferred<Unit>().await()
        }
        val job = launch { drainer.drain() }
        withTimeout(5_000) { entered.await() }
        job.cancel()
        job.join()
        assertEquals((1..3).map(::removed), box.peek(10))
        assertEquals(3, box.size)
    }

    /** A batch the server read and refused for good is dropped, and the next one goes. */
    @Test
    fun aRefusedBatchIsDroppedAndTheRestGo() = runBlocking {
        val box = Outbox(file())
        box.add((1..250).map(::removed))
        val sent = mutableListOf<Int>()
        val drainer = OutboxDrainer(box, retryDelay = { 10 }) { batch ->
            sent += batch.size
            if (sent.size == 1) throw ApiException(400, "bad")
        }
        drainer.drain()
        assertEquals(listOf(200, 50), sent)
        assertEquals(0, box.size)
    }

    /** A restart wakes a drain from its backoff and sends again at once, rather than after the long wait. */
    @Test
    fun restartSendsNowRatherThanAfterTheBackoff() = runBlocking {
        val box = Outbox(file())
        box.add(listOf(removed(1)))
        var fail = true
        val sent = mutableListOf<Int>()
        val drainer = OutboxDrainer(box, retryDelay = { 60_000 }) { batch ->
            sent += batch.size
            if (fail) throw Exception("offline")
        }
        val job = launch { drainer.drain() }
        withTimeout(5_000) { while (sent.isEmpty()) delay(5) }
        fail = false
        drainer.restart()
        withTimeout(5_000) { job.join() }
        assertEquals(listOf(1, 1), sent)
        assertEquals(0, box.size)
    }

    /** A phone that is signed out sends nothing and drops nothing: the batch waits for the next sign-in (AUTH.md). */
    @Test
    fun aSignedOutDrainKeepsTheBatchUntilTheNextSignIn() = runBlocking {
        val box = Outbox(file())
        box.add(listOf(removed(1), removed(2)))
        var signedIn = false
        var attempts = 0
        val sent = mutableListOf<Int>()
        val drainer = OutboxDrainer(box, retryDelay = { 60_000 }) { batch ->
            attempts++
            if (!signedIn) throw SignedOut()
            sent += batch.size
        }
        val job = launch { drainer.drain() }
        withTimeout(5_000) { while (attempts == 0) delay(5) }
        // Waiting, not retrying with a backoff, and nothing was taken out of the box.
        delay(50)
        assertEquals(2, box.size)
        assertEquals(1, attempts)
        signedIn = true
        drainer.restart()
        withTimeout(5_000) { job.join() }
        assertEquals(listOf(2), sent)
        assertEquals(0, box.size)
    }
}
