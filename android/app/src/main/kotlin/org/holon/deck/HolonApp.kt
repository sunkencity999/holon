package org.holon.deck

import android.app.Application
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import holon.engine.AskWatcher
import holon.engine.Engine
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

class HolonApp : Application() {
    override fun onCreate() {
        super.onCreate()
        OldTrust.install(this)
        Holon.begin(this)
    }
}

/**
 * The one deck this app is: its engine (the harness, and the server its page is
 * read from), the key that page must carry, and the window it is shown in.
 *
 * The engine listens on this device only (127.0.0.1) and answers nothing that
 * does not carry the key, which is made anew each time the app starts and is
 * given to the app's own window and to nothing else.
 */
object Holon {
    /** The deck's usual port; another is taken when something else has it. */
    private const val PORT = 7750

    lateinit var app: Application
        private set
    lateinit var platform: AndroidPlatform
        private set
    val main = Handler(Looper.getMainLooper())
    val gate: String = ByteArray(32).also { SecureRandom().nextBytes(it) }
        .let { Base64.encodeToString(it, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING) }

    @Volatile private var made: Engine? = null
    private val ready = CountDownLatch(1)

    /** The window, from when it is made until it is gone; [visible] while it is in front. */
    @Volatile var activity: MainActivity? = null
    @Volatile var visible = false

    fun begin(app: Application) {
        this.app = app
        platform = AndroidPlatform(app)
        thread(name = "holon-engine") {
            val snapshot = Upgrade.checkpoint(app)
            val engine = Engine(platform, PORT, gate)
            try { snapshot?.after() } catch (_: Exception) { android.util.Log.w("HolonUpgrade","Checkpoint verification incomplete") }
            // A step that needs a yes is asked on the deck's page. When the page is not what the person is looking at,
            // it is asked where they are: over the app in front (the deck's hands can draw there), else in a notification.
            engine.harness.watch(object : AskWatcher {
                override fun asked(id: String, tool: String, why: String, pauseMs: Long) {
                    main.post {
                        waiting = Waiting(id, tool, why, if (pauseMs > 0) SystemClock.uptimeMillis() + pauseMs else 0)
                        if (!visible) askAway()
                    }
                }
                override fun settled(id: String) {
                    main.post {
                        if (waiting?.id == id) waiting = null
                        DeckHands.live?.closeCard(id)
                        DeckService.asked(app, id)
                    }
                }
            })
            made = engine
            ready.countDown()
            engine.heartbeat.start()
        }
    }

    /** The step that is waiting for a yes, if one is. [until]: when it goes ahead by itself; 0 when it waits to be answered. */
    private class Waiting(val id: String, val tool: String, val why: String, val until: Long)
    private var waiting: Waiting? = null            // the main thread's

    /** Put the waiting question where the person is, when that is not the deck's page. */
    private fun askAway() {
        val w = waiting ?: return
        val left = if (w.until > 0) maxOf(1000, w.until - SystemClock.uptimeMillis()) else 0
        val hands = DeckHands.live
        if (hands != null && hands.seen() && hands.ask(w.id, w.tool, w.why, left)) return
        if (!DeckService.ask(app, w.id, w.why, left)) answer(w.id,false)
    }

    /**
     * The window came to the front, or went behind something. A question that is
     * waiting follows the person: on the page while the page is what they see,
     * over the other app (or in a notification) once it is not.
     */
    fun shown(on: Boolean) {
        visible = on
        main.post {
            if (on) DeckService.heard(app)
            val w = waiting ?: return@post
            if (on) { DeckHands.live?.closeCard(w.id); DeckService.asked(app, w.id) } else askAway()
        }
    }

    /** The person's answer to a step that asked, given somewhere other than the page. */
    fun answer(id: String, yes: Boolean) {
        main.post { DeckHands.live?.closeCard(id) }
        thread(name = "holon-answer") { made?.harness?.answer(id, yes) }
    }

    // Forward app identity only, never the notification text.
    private val notices=java.util.concurrent.Executors.newSingleThreadExecutor()
    private val queued=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    fun watchesApp(pkg:String)=made?.life?.watchesApp(pkg)==true
    fun posted(pkg:String){
        val life=made?.life ?: return
        if(!queued.add(pkg))return
        notices.execute {
            try { life.incoming(pkg) }
            catch (_:Exception) { /* A revoked grant must not interrupt the system listener. */ }
            finally { queued.remove(pkg) }
        }
    }

    fun controlling(): Boolean = made?.harness?.hasControl() == true
    /** Stop the turn under way. */
    fun stopTurns() {
        VoiceService.stop()
        thread(name = "holon-stop") { made?.harness?.stopAll() }
    }

    /** The engine, waited for if it is still starting. Not for the main thread; use [whenReady] there. */
    val engine: Engine get() { ready.await(); return made!! }

    fun whenReady(then: (Engine) -> Unit) {
        made?.let { if (Looper.myLooper() == Looper.getMainLooper()) { then(it); return } }
        thread(name = "holon-wait") { val e = engine; main.post { then(e) } }
    }

    /** Is there anything under way that should go on while the deck is not on screen? */
    fun busy(): Boolean = made?.harness?.busy() == true || platform.local?.fetching() == true || VoiceService.active()

    /** What is under way, in a few words, for the notification. */
    fun doing(): String = when {
        made?.harness?.busy() == true -> "a turn is in progress"
        platform.local?.fetching() == true -> "fetching a model"
        platform.local?.alive() == true -> "a model is running on this device"
        else -> "ready"
    }

    /** Stop everything under way: the turn, the download, the model. */
    fun quiet() {
        VoiceService.stop()
        made?.harness?.stopAll()
        platform.local?.cancelDownload()
        platform.local?.stop()
    }
}
