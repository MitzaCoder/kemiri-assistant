package dev.kemiri.assistant.offline

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import dev.kemiri.assistant.app
import kotlinx.coroutines.launch

/**
 * Syncs what the phone keeps in the background ([Offline.sync]): every 15
 * minutes while the phone has a network, even with the app closed and
 * after a restart, and soon after the server nudges, so what changed is
 * on the phone before it goes offline.
 */
class SyncJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        app.scope.launch {
            val ok = app.offline.sync()
            // A one-off that failed goes again when the network allows; the periodic one comes anyway.
            jobFinished(params, !ok && params.jobId == NOW)
        }
        return true
    }

    // Stopped (the network went): try again.
    override fun onStopJob(params: JobParameters) = true

    companion object {
        private const val PERIODIC = 2
        private const val NOW = 3
        private const val EVERY = 15 * 60_000L

        private fun builder(context: Context, id: Int) =
            JobInfo.Builder(id, ComponentName(context, SyncJob::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)

        /** Every 15 minutes from now on, across restarts. */
        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java) ?: return
            if (jobs.getPendingJob(PERIODIC) != null) return
            jobs.schedule(builder(context, PERIODIC).setPeriodic(EVERY).setPersisted(true).build())
        }

        /** As soon as there is a network: the server nudged. Expedited, as the nudge's window is short. */
        fun now(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java) ?: return
            val expedited = runCatching { jobs.schedule(builder(context, NOW).setExpedited(true).build()) }.getOrNull()
            if (expedited != JobScheduler.RESULT_SUCCESS) jobs.schedule(builder(context, NOW).build())
        }
    }
}
