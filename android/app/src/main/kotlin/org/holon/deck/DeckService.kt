package org.holon.deck

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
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
        val stop = PendingIntent.getService(this, 1, Intent(this, DeckService::class.java).setAction(STOP), KEPT or PendingIntent.FLAG_UPDATE_CURRENT)
        return button(builder(this, CHANNEL_DECK)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(0xFF36E6FF.toInt())
            .setContentTitle("Holon")
            .setContentText("The deck: $doing.")
            .setContentIntent(toDeck(this))
            .setOngoing(true)
            .setOnlyAlertOnce(true), "Stop", stop)
            .build()
    }

    companion object {
        private const val STOP = "org.holon.deck.STOP"
        private const val ONGOING = 1
        private const val ANSWER = 2
        private const val ASK = 3
        const val CHANNEL_DECK = "deck"
        const val CHANNEL_WORDS = "words"
        const val CHANNEL_ASKS = "asks"

        /** What is handed to Android to send back later cannot be altered by whoever sends it, where Android knows of such a thing (6 and later). */
        val KEPT: Int = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0

        /** Start keeping the deck. Called by the window when it comes to the front, which is when Android allows it. */
        fun keep(context: Context) {
            try {
                val start = Intent(context, DeckService::class.java)
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(start) else context.startService(start)
            } catch (e: RuntimeException) {
                // Android would not start it just now (the window is not quite in front): the next time will do.
            }
        }

        /** The kinds of notification the deck shows, as Android 8 and later list them for the person to quieten one by one. */
        fun channels(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(NotificationChannel(CHANNEL_DECK, context.getString(R.string.channel_deck), NotificationManager.IMPORTANCE_LOW)
                .apply { description = context.getString(R.string.channel_deck_about); setShowBadge(false) })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_WORDS, context.getString(R.string.channel_words), NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = context.getString(R.string.channel_words_about) })
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ASKS, context.getString(R.string.channel_asks), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = context.getString(R.string.channel_asks_about) })
        }

        private fun builder(context: Context, channel: String): Notification.Builder =
            if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, channel)
            else @Suppress("DEPRECATION") Notification.Builder(context)

        private fun button(builder: Notification.Builder, label: String, does: PendingIntent): Notification.Builder =
            if (Build.VERSION.SDK_INT >= 23) builder.addAction(Notification.Action.Builder(null, label, does).apply {
                if (Build.VERSION.SDK_INT >= 31 && label in setOf("Allow","Go now")) setAuthenticationRequired(true)
            }.build())
            else @Suppress("DEPRECATION") builder.addAction(0, label, does)

        fun toDeck(context: Context): PendingIntent = PendingIntent.getActivity(context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK),
            KEPT or PendingIntent.FLAG_UPDATE_CURRENT)

        fun reviewAvailable(context: Context): Boolean {
            if (!Holon.platform.granted("notifications")) return false
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return false
            return Build.VERSION.SDK_INT < 26 || nm.getNotificationChannel(CHANNEL_ASKS)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        private fun mayTell(context: Context): NotificationManager? {
            if (!Holon.platform.granted("notifications")) return null
            channels(context)
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return null
            return nm
        }

        /** Something the person should see, from the deck. False when Android has not let the deck tell them. */
        fun tell(context: Context, id: Int, title: String, text: String): Boolean {
            val nm = mayTell(context) ?: return false
            nm.notify(id, builder(context, CHANNEL_WORDS)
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

        /** The person is back, or has spoken again: the note that the deck had answered has done its work. */
        fun heard(context: Context) {
            try { (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(ANSWER) } catch (e: Exception) { }
        }

        /**
         * A step that needs a yes, asked in a notification: for when the deck's page is not in front and the deck
         * cannot draw over what is. [pauseMs] > 0: it goes ahead by itself after that long unless it is stopped.
         */
        fun ask(context: Context, id: String, why: String, pauseMs: Long): Boolean {
            val nm = mayTell(context) ?: return false
            fun says(yes: Boolean) = PendingIntent.getBroadcast(context, (id.hashCode() and 0x3FFFFFFF) * 2 + (if (yes) 1 else 0),
                Intent(context, DeckAnswers::class.java).setAction(DeckAnswers.ANSWER).putExtra("id", id).putExtra("yes", yes),
                KEPT or PendingIntent.FLAG_UPDATE_CURRENT)
            val text = why.replaceFirstChar { it.uppercase() } + "."
            var b = builder(context, CHANNEL_ASKS)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(0xFFFF4438.toInt())
                .setVisibility(Notification.VISIBILITY_SECRET)
                .setContentTitle(if (pauseMs > 0) "Holon goes ahead in ${pauseMs / 1000} seconds" else "Holon asks first")
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setContentIntent(toDeck(context))
                .setAutoCancel(true)
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < 26) b = b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_SOUND)
            b = button(b, if (pauseMs > 0) "Stop it" else "Don't", says(false))
            b = button(b, if (pauseMs > 0) "Go now" else "Allow", says(true))
            nm.notify(id, ASK, b.build())
            return true
        }

        /** The question was answered, or its time ran out: it is taken down. */
        fun asked(context: Context, id: String) {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(id, ASK)
        }
    }
}

/** The person's answer to a step, given on its notification. */
class DeckAnswers : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ANSWER) return
        val id = intent.getStringExtra("id") ?: return
        DeckService.asked(context, id)
        Holon.answer(id, intent.getBooleanExtra("yes", false))
    }

    companion object {
        const val ANSWER = "org.holon.deck.ANSWER"
    }
}
