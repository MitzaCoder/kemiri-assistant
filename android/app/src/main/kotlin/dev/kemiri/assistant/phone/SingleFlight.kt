package dev.kemiri.assistant.phone

import kotlinx.coroutines.sync.Mutex

/**
 * Runs [block] one at a time: a call while one runs is not dropped, it runs
 * once more after (several such calls collapse into that one run). The
 * [onContended] callback fires when a call finds one already running, so a
 * caller can prod it (e.g. wake a backoff) as well as queue the next run.
 */
class SingleFlight(private val onContended: () -> Unit = {}) {
    private val running = Mutex()

    @Volatile
    private var again = false

    /** Runs just before [run] releases the lock, so a test can race its last-check window. */
    internal var beforeUnlock: (() -> Unit)? = null

    /** Asks for one more run: a running [run] loops, or the next one does. */
    fun request() {
        again = true
    }

    suspend fun run(block: suspend () -> Unit) {
        while (true) {
            if (!running.tryLock()) {
                request()
                onContended()
                return
            }
            try {
                do {
                    again = false
                    block()
                } while (again)
            } finally {
                beforeUnlock?.invoke()
                running.unlock()
            }
            // Asked for between the loop's last check and the unlock: run it now.
            if (!again) return
        }
    }
}
