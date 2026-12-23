package dev.kemiri.assistant.phone

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import dev.kemiri.assistant.app
import kotlinx.coroutines.launch

/**
 * Every 15 minutes while "Send notifications" is on, even with the app
 * closed and after a restart: [PhoneNotifications.check] reconnects the
 * listener if Android dropped it and tells the server the phone is there.
 * Waking the process is the point: a phone that stopped the listener does
 * not start it again by itself.
 */
class ListenerWatchdog : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        app.scope.launch {
            try {
                app.phoneNotifications.check()
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    // The next run checks again.
    override fun onStopJob(params: JobParameters) = false

    companion object {
        private const val ID = 1
        private const val EVERY = 15 * 60_000L

        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java) ?: return
            if (jobs.getPendingJob(ID) != null) return
            jobs.schedule(
                JobInfo.Builder(ID, ComponentName(context, ListenerWatchdog::class.java))
                    .setPeriodic(EVERY)
                    .setPersisted(true)
                    .build(),
            )
        }

        fun cancel(context: Context) {
            context.getSystemService(JobScheduler::class.java)?.cancel(ID)
        }
    }
}
