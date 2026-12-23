package dev.kemiri.assistant.phone

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class SingleFlightTest {
    @Test
    fun runsAgainWhenAskedWhileOneRuns() = runBlocking {
        val flight = SingleFlight()
        var runs = 0
        val firstStarted = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val first = launch {
            flight.run {
                runs++
                if (runs == 1) {
                    firstStarted.complete(Unit)
                    release.await()
                }
            }
        }
        firstStarted.await()
        // Asked while the first is still running: not dropped, one more run after.
        flight.run { runs++ }
        release.complete(Unit)
        first.join()
        assertEquals(2, runs)
    }

    @Test
    fun manyAsksWhileOneRunsCollapseIntoOneMore() = runBlocking {
        val flight = SingleFlight()
        var runs = 0
        val firstStarted = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val first = launch {
            flight.run {
                runs++
                firstStarted.complete(Unit)
                release.await()
            }
        }
        firstStarted.await()
        repeat(5) { flight.run { runs++ } }
        release.complete(Unit)
        first.join()
        assertEquals(2, runs)
    }

    @Test
    fun runsEachWhenTheyDoNotOverlap() = runBlocking {
        val flight = SingleFlight()
        var runs = 0
        repeat(3) { flight.run { runs++ } }
        assertEquals(3, runs)
    }

    /**
     * The window between the loop's last `while (again)` check and the
     * unlock: a request there must still run, not be lost. [SingleFlight.beforeUnlock]
     * puts the request exactly there.
     */
    @Test
    fun doesNotLoseARequestInTheLastCheckWindow() = runBlocking {
        val flight = SingleFlight()
        var runs = 0
        var raced = false
        flight.beforeUnlock = {
            if (!raced) {
                raced = true
                flight.request()
            }
        }
        flight.run { runs++ }
        assertEquals(2, runs)
    }

    @Test
    fun tellsWhenItWasBusy() = runBlocking {
        var contended = 0
        val flight = SingleFlight { contended++ }
        val firstStarted = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val first = launch {
            flight.run {
                firstStarted.complete(Unit)
                release.await()
            }
        }
        firstStarted.await()
        flight.run { }
        release.complete(Unit)
        first.join()
        assertEquals(1, contended)
    }
}
