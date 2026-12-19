package org.holon.deck

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import kotlin.concurrent.thread

/**
 * Keeps the deck going while it is not on screen: a turn the mind is still
 * answering, a model running on the device, a model file on its way down.
 *
 * It runs while the window is in front or something is under way, says so in
 * one quiet notification (with a way to stop everything), tells the person
 * when an answer came while they were elsewhere, and ends itself shortly
 * after there is nothing left to keep.
 */
class DeckService : Service() {
    private var wasBusy = false
    private var idleSince = 0L
    private var shown = ""
    private var awake: PowerManager.WakeLock? = null
    private val look = object : Runnable {
        override fun run() {
            tick()
            Holon.main.postDelayed(this, 3000)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            thread(name = "holon-quiet") { Holon.quiet() }
            end()
            return START_NOT_STICKY
        }
        channels(this)
        shown = Holon.doing()
        val n = ongoing(shown)
        if (Build.VERSION.SDK_INT >= 34) startForeground(ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(ONGOING, n)
        Holon.main.removeCallbacks(look)
        Holon.main.postDelayed(look, 3000)
        return START_NOT_STICKY
    }

    private fun tick() {
        val busy = Holon.busy()
        if (wasBusy && !busy && !Holon.visible) answered(this)
        wasBusy = busy
        hold(busy)
        val local = Holon.platform.local
        local?.rest(busy, Holon.visible)
        val doing = Holon.doing()
        if (doing != shown) {
            shown = doing
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(ONGOING, ongoing(doing))
        }
        // A model in memory is kept company too: without this app in the foreground, Android would end it mid-thought.
        if (busy || Holon.visible || local?.alive() == true) { idleSince = 0; return }
        val now = System.currentTimeMillis()
        if (idleSince == 0L) idleSince = now
        if (now - idleSince > 20_000) end()
    }

    /** While something is under way the processor is kept awake: a turn does not stall because the screen went dark. */
    private fun hold(busy: Boolean) {
        if (busy && awake == null) {
            awake = (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "holon:turn").apply {
                setReferenceCounted(false)
                acquire(2 * 60 * 60 * 1000L)
            }
        } else if (!busy) {
            awake?.let { if (it.isHeld) it.release() }
            awake = null
        }
    }

    private fun end() {
        Holon.main.removeCallbacks(look)
        hold(false)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 33) stopForeground(STOP_FOREGROUND_REMOVE) else stopForeground(true)
        stopSelf()
    }

    override fun onDestroy() {
        Holon.main.removeCallbacks(look)
        hold(false)
        super.onDestroy()
    }

    private fun ongoing(doing: String): Notification {
        val stop = PendingIntent.getService(this, 1, Intent(this, DeckService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, CHANNEL_DECK)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(0xFF36E6FF.toInt())
            .setContentTitle("Holon")
            .setContentText("The deck: $doing.")
            .setContentIntent(toDeck(this))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    companion object {
        private const val STOP = "org.holon.deck.STOP"
        private const val ONGOING = 1
        private const val ANSWER = 2
        const val CHANNEL_DECK = "deck"
        const val CHANNEL_WORDS = "words"

        /** Start keeping the deck. Called by the window when it comes to the front, which is when Android allows it. */
        fun keep(context: Context) {
            try {
                context.startForegroundService(Intent(context, DeckService::class.java))
            } catch (e: RuntimeException) {
                // Android would not start it just now (the window is not quite in front): the next time will do.
            }
        }

        fun channels(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(NotificationChannel(CHANNEL_DECK, context.getString(R.string.channel_deck), NotificationManager.IMPORTANCE_LOW)
                .apply { description = context.getString(R.string.channel_deck_about); setShowBadge(false) })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_WORDS, context.getString(R.string.channel_words), NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = context.getString(R.string.channel_words_about) })
        }

        fun toDeck(context: Context): PendingIntent = PendingIntent.getActivity(context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /** Something the person should see, from the deck. False when Android has not let the deck tell them. */
        fun tell(context: Context, id: Int, title: String, text: String): Boolean {
            if (!Holon.platform.granted("notifications")) return false
            channels(context)
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (!nm.areNotificationsEnabled()) return false
            nm.notify(id, Notification.Builder(context, CHANNEL_WORDS)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(0xFF36E6FF.toInt())
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setContentIntent(toDeck(context))
                .setAutoCancel(true)
                .build())
            return true
        }

        private fun answered(context: Context) {
            tell(context, ANSWER, "Holon", "The deck has answered.")
        }
    }
}
