package org.holon.deck

import android.app.Application
import android.os.Handler
import android.os.Looper
import android.util.Base64
import holon.engine.Engine
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

class HolonApp : Application() {
    override fun onCreate() {
        super.onCreate()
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
            made = Engine(platform, PORT, gate)
            ready.countDown()
        }
    }

    /** The engine, waited for if it is still starting. Not for the main thread; use [whenReady] there. */
    val engine: Engine get() { ready.await(); return made!! }

    fun whenReady(then: (Engine) -> Unit) {
        made?.let { if (Looper.myLooper() == Looper.getMainLooper()) { then(it); return } }
        thread(name = "holon-wait") { val e = engine; main.post { then(e) } }
    }

    /** Is there anything under way that should go on while the deck is not on screen? */
    fun busy(): Boolean = made?.harness?.busy() == true || platform.local?.fetching() == true

    /** What is under way, in a few words, for the notification. */
    fun doing(): String = when {
        made?.harness?.busy() == true -> "a turn is in progress"
        platform.local?.fetching() == true -> "fetching a model"
        platform.local?.alive() == true -> "a model is running on this device"
        else -> "ready"
    }

    /** Stop everything under way: the turn, the download, the model. */
    fun quiet() {
        made?.harness?.stopAll()
        platform.local?.cancelDownload()
        platform.local?.stop()
    }
}
