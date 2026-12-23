package dev.kemiri.assistant.phone

import dev.kemiri.assistant.data.ApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Sends what waits in an [Outbox] to the server, a [BATCH] at a time,
 * again and again until the box is empty. One drain runs at a time, so a
 * batch is never sent and dropped twice; a batch leaves the box only once
 * [send] returns, so events queued while a send is in flight wait for the
 * next batch, and a send cancelled in flight drops nothing.
 *
 * A failed send waits [retryDelay], longer after each failure in a row,
 * until [restart] says the reason for the failure is gone (a new network,
 * another server, a session) and sends again at once. A phone that is signed
 * out sends nothing and drops nothing: the batch waits for the next sign-in.
 */
class OutboxDrainer(
    private val outbox: Outbox,
    private val retryDelay: (Int) -> Long = ::retryDelay,
    private val send: suspend (List<NotificationEvent>) -> Unit,
) {
    private val wake = Channel<Unit>(Channel.CONFLATED)
    // One send at a time; a drain asked for while one runs makes it loop,
    // and a new ask cuts a failed send's backoff short rather than waiting it out.
    private val flight = SingleFlight { wake.trySend(Unit) }
    private var attempt = 0

    /**
     * Asks for a drain now, rather than after the retry backoff: one under
     * way wakes from its wait and sends again; one not running is started
     * by the next [drain].
     */
    fun restart() {
        flight.request()
        wake.trySend(Unit)
    }

    /**
     * Drains the box. A drain asked for while one runs only marks the
     * running one, and it picks the rest up, so two never take the same
     * batch. [onSent] gets how many events still wait after a batch went,
     * [onFailed] why a send failed, [onRefused] how many wait after a
     * batch the server read and refused for good (which is dropped).
     */
    suspend fun drain(
        onSent: suspend (Int) -> Unit = {},
        onFailed: suspend (String?) -> Unit = {},
        onRefused: suspend (Int) -> Unit = {},
    ) {
        flight.run { sendPending(onSent, onFailed, onRefused) }
    }

    private suspend fun sendPending(
        onSent: suspend (Int) -> Unit,
        onFailed: suspend (String?) -> Unit,
        onRefused: suspend (Int) -> Unit,
    ) {
        while (true) {
            val batch = outbox.peek(BATCH)
            if (batch.isEmpty()) return
            try {
                send(batch)
                outbox.drop(batch.size)
                attempt = 0
                onSent(outbox.size)
            } catch (e: CancellationException) {
                // The box keeps the batch: it was not taken.
                throw e
            } catch (e: SignedOut) {
                // Paused, not failed: everything stays in the box (AUTH.md).
                onFailed(e.message)
                attempt = 0
                wake.receive()
                continue
            } catch (e: Exception) {
                onFailed(e.message ?: e.javaClass.simpleName)
                if (e is ApiException && refusedForGood(e.status)) {
                    outbox.drop(batch.size)
                    onRefused(outbox.size)
                    continue
                }
                val restarted = withTimeoutOrNull(retryDelay(attempt++)) {
                    wake.receive()
                    true
                } ?: false
                if (restarted) attempt = 0
            }
        }
    }
}
