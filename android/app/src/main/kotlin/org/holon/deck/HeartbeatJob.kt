package org.holon.deck

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import holon.engine.Heartbeat
import kotlin.concurrent.thread

/** Only enabled decks register a job. Android may batch or delay it in Doze. */
class HeartbeatJob : JobService() {
    @Volatile private var current: JobParameters? = null
    override fun onStartJob(params: JobParameters): Boolean {
        current=params
        thread(name="holon-hourly") {
            try {
                Holon.engine.heartbeat.due { current!==params }
                if(current===params)Holon.engine.life.due { current!==params }
            }
            finally {
                Holon.main.post {
                    if (current===params) {
                        current=null
                        jobFinished(params,false)
                    }
                }
            }
        }
        return true
    }
    override fun onStopJob(params:JobParameters): Boolean {
        current=null
        return false
    }
    companion object {
        private const val ID=775010
        fun schedule(context: Context, enabled: Boolean) {
            val jobs=context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
            if (!enabled) { jobs.cancel(ID); return }
            if (jobs.allPendingJobs.any { it.id==ID }) return
            val info=JobInfo.Builder(ID,ComponentName(context,HeartbeatJob::class.java))
                .setPeriodic(Heartbeat.HOUR).setPersisted(true).build()
            check(jobs.schedule(info)==JobScheduler.RESULT_SUCCESS)
        }
    }
}
