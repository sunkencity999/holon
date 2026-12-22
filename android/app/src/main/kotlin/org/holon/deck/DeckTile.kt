package org.holon.deck

import android.annotation.TargetApi
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.TileService

@TargetApi(24)
class DeckTile : TileService() {
    @android.annotation.SuppressLint("StartActivityAndCollapseDeprecated") // Intent overload is required before 34.
    override fun onClick() {
        super.onClick()
        val launch = Intent(this,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val show = Runnable {
            if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this,42,launch,PendingIntent.FLAG_IMMUTABLE))
            else @Suppress("DEPRECATION") startActivityAndCollapse(launch)
        }
        if (isLocked) unlockAndRun(show) else show.run()
    }
}
