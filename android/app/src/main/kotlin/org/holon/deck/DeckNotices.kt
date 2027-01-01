package org.holon.deck

import android.app.ActivityOptions
import android.app.Application
import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import holon.engine.Notice
import holon.engine.Notices
import holon.engine.Refused

/**
 * The deck's ear for what the other apps on this device tell the person:
 * Android's notification listener. Off until the person allows it in Android's
 * own settings.
 *
 * What is showing is read when a step asks. What has come and gone is kept in
 * memory only, a few dozen at most, and is gone when the app is.
 */
class DeckNotices : NotificationListenerService() {
    override fun onListenerConnected() { live = this }
    override fun onListenerDisconnected() { if (live === this) live = null; clearRecent() }
    override fun onDestroy() { if (live === this) live = null; super.onDestroy() }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n=sbn ?: return
        if(n.packageName!=packageName&&Holon.watchesApp(n.packageName)&&eligible(n,this))Holon.posted(n.packageName)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        if (!eligible(n, this)) return
        val notice = notice(n, this)
        if (notice.title.isBlank() && notice.text.isBlank()) return
        synchronized(past) {
            past.addFirst(notice)
            while (past.size > KEPT) past.removeLast()
        }
    }

    /** What is showing, as Android gives it; empty when Android gives nothing. */
    fun now(): List<StatusBarNotification> = try { activeNotifications?.toList() ?: emptyList() } catch (e: Exception) { emptyList() }

    companion object {
        @Volatile var live: DeckNotices? = null
        private const val KEPT = 12
        private val past = java.util.ArrayDeque<Notice>()

        fun clearRecent() = synchronized(past) { past.clear() }

        fun eligible(sbn: StatusBarNotification, context: Context): Boolean {
            if (!worth(sbn,context)) return false
            val scope = context.getSharedPreferences("notice-scope",0).getString("scope",null) ?: return true
            return scope==sbn.packageName+"\n"+notice(sbn,context).title
        }

        fun gone(): List<Notice> = synchronized(past) {
            past.filter { System.currentTimeMillis()-it.at in 0..300000 }
        }

        /** Is the listener allowed in Android's settings (whether or not Android has started it yet)? */
        fun allowed(context: Context): Boolean {
            val on = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
            val mine = ComponentName(context, DeckNotices::class.java)
            return on.split(':').any { ComponentName.unflattenFromString(it) == mine }
        }

        /** The deck's own, and the line an app shows only to gather its others under, are not for the list. */
        fun worth(sbn: StatusBarNotification, context: Context): Boolean {
            val n=sbn.notification
            if (sbn.user!=android.os.Process.myUserHandle() || sbn.packageName==context.packageName ||
                n.flags and Notification.FLAG_GROUP_SUMMARY!=0 || n.visibility==Notification.VISIBILITY_SECRET ||
                n.category in setOf(Notification.CATEGORY_CALL,Notification.CATEGORY_ALARM,Notification.CATEGORY_SYSTEM)) return false
            val item=notice(sbn,context)
            return !Regex("(?i)one[- ]time|verification code|passcode|password|\\bOTP\\b|\\b[0-9]{4,8}\\b")
                .containsMatchIn(item.title+" "+item.text)
        }

        private fun appName(context: Context, pkg: String): String = try {
            context.packageManager.getApplicationLabel(context.packageManager.getApplicationInfo(pkg, 0)).toString()
        } catch (e: PackageManager.NameNotFoundException) { pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() } }

        /** What a notification says: a conversation's last lines where it is one, else its longer text, else its short one. */
        private fun words(extras: Bundle): String {
            if (Build.VERSION.SDK_INT >= 24) {
                @Suppress("DEPRECATION")
                val lines = extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.mapNotNull { m ->
                    val b = m as? Bundle ?: return@mapNotNull null
                    val text = b.getCharSequence("text")?.toString()?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                    val who = b.getCharSequence("sender")?.toString()
                    if (who.isNullOrBlank()) text else "$who: $text"
                }
                if (!lines.isNullOrEmpty()) return lines.takeLast(4).joinToString(" / ")
            }
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf { it.isNotBlank() }?.let { return it }
            extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }?.let { return it }
            extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.takeIf { it.isNotEmpty() }?.let { return it.joinToString(" / ") }
            return ""
        }

        fun notice(sbn: StatusBarNotification, context: Context): Notice {
            val n = sbn.notification
            val extras = n.extras ?: Bundle.EMPTY
            val title = (extras.getCharSequence(Notification.EXTRA_TITLE_BIG) ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString().orEmpty()
            val actions = n.actions?.toList() ?: emptyList()
            return Notice(
                key = sbn.key, app = appName(context, sbn.packageName), title = title.trim(), text = words(extras).trim().take(1200), at = sbn.postTime,
                ongoing = sbn.isOngoing || !sbn.isClearable,
                buttons = actions.filter { a -> a.remoteInputs.isNullOrEmpty() }.mapNotNull { it.title?.toString()?.trim()?.takeIf { t -> t.isNotEmpty() } },
                answerable = actions.any { a -> a.remoteInputs?.any { it.allowFreeFormInput } == true },
            )
        }
    }
}

/** The device's notifications, as the engine is given them. */
class AndroidNotices(private val app: Application) : Notices {
    private fun ear(): DeckNotices = DeckNotices.live ?: throw Refused(unavailable() ?: "the deck's notification reader is not ready")

    override fun unavailable(): String? = when {
        DeckNotices.live != null -> null
        DeckNotices.allowed(app) -> "the deck is allowed this device's notifications but Android has not started its reader yet. Try again in a moment"
        else -> "the deck has not been let read this device's notifications. The person can allow it under connections, in \"this device\" (Android's settings: notification access, then Holon)"
    }

    override fun showing(): List<Notice> =
        ear().now().filter { DeckNotices.eligible(it, app) }.sortedByDescending { it.postTime }.map { DeckNotices.notice(it, app) }
            .filter { it.title.isNotBlank() || it.text.isNotBlank() }

    override fun gone(): List<Notice> = DeckNotices.gone()

    private fun find(key: String): StatusBarNotification? = DeckNotices.live?.now()?.firstOrNull {
        it.key == key && Holon.controlling() && DeckNotices.eligible(it,app)
    }

    /** Send what a notification carries. From Android 14 it must be said outright that this may bring an app to the front. */
    private fun send(intent: PendingIntent, fill: Intent? = null): Boolean = try {
        if (Build.VERSION.SDK_INT >= 34) {
            val may = ActivityOptions.makeBasic()
            @Suppress("DEPRECATION")
            may.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
            intent.send(app, 0, fill, null, null, null, may.toBundle())
        } else intent.send(app, 0, fill)
        true
    } catch (e: Exception) { false }

    override fun open(key: String): Boolean {
        val sbn = find(key) ?: return false
        val go = sbn.notification.contentIntent ?: return false
        if (!send(go)) return false
        // As when the person presses it: one that clears itself when opened is cleared.
        if (sbn.notification.flags and Notification.FLAG_AUTO_CANCEL != 0) try { DeckNotices.live?.cancelNotification(key) } catch (e: Exception) { }
        return true
    }

    override fun dismiss(key: String): Boolean {
        val sbn = find(key) ?: return false
        if (sbn.isOngoing || !sbn.isClearable) return false
        return try { DeckNotices.live?.cancelNotification(key); true } catch (e: Exception) { false }
    }

    override fun answer(key: String, text: String): Boolean {
        val sbn = find(key) ?: return false
        val action = sbn.notification.actions?.firstOrNull { a -> a.remoteInputs?.any { it.allowFreeFormInput } == true } ?: return false
        val inputs = action.remoteInputs ?: return false
        val fill = Intent().addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
        val said = Bundle()
        for (input in inputs) if (input.allowFreeFormInput) said.putCharSequence(input.resultKey, text)
        RemoteInput.addResultsToIntent(inputs, fill, said)
        return send(action.actionIntent ?: return false, fill)
    }

    override fun press(key: String, button: String): Boolean {
        val sbn = find(key) ?: return false
        val action = sbn.notification.actions?.firstOrNull { it.remoteInputs.isNullOrEmpty() && it.title?.toString()?.trim().equals(button, ignoreCase = true) } ?: return false
        return send(action.actionIntent ?: return false)
    }
}
