package org.holon.deck

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import holon.engine.Deck
import holon.engine.Engine
import holon.engine.get
import holon.engine.obj
import holon.engine.parseJson
import holon.engine.str
import org.json.JSONObject

/**
 * The deck's window: one page, the deck's own, edge to edge.
 *
 * The page is the same file a deck on a computer serves. Here it is read from
 * the engine inside this app (127.0.0.1), and this window gives it what a
 * browser tab would not: the screen's edges and the keyboard as margins, the
 * way back, the whole screen when FULL is pressed, and Android's own dialogs
 * when the deck needs to be allowed something.
 */
class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private var web: WebView? = null
    private var base = ""
    private var port = 0
    private var full = false
    private var words: String? = null              // words shared to the deck before its page was up
    private var retries = 0
    private val asked = HashMap<Int, () -> Unit>()
    private var nextAsk = 100

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        // (Where the device has no web view at all, this is the first thing to say so; open() tells the person.)
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) try { WebView.setWebContentsDebuggingEnabled(true) } catch (e: RuntimeException) { }
        root = FrameLayout(this)
        root.setBackgroundColor(BG)
        setContentView(root)
        edges()
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        Holon.activity = this
        words = wordsIn(intent)
        Holon.whenReady { engine -> if (!isDestroyed) open(engine) }
    }

    // ── the page ──

    /**
     * The page is drawn by the device's web view: a part of Android that is an app of its own, and on an old or
     * stripped-down device can be missing or switched off. Then there is nothing to draw the deck with, and the
     * window says so in plain words rather than closing.
     */
    private fun open(engine: Engine) {
        try {
            show(engine)
        } catch (e: RuntimeException) {
            web?.let { try { root.removeView(it) } catch (x: RuntimeException) { } }
            web = null
            root.removeAllViews()
            val d = resources.displayMetrics.density
            root.addView(TextView(this).apply {
                text = getString(R.string.no_web_view)
                setTextColor(0xFFD9E4FF.toInt())
                textSize = 16f
                setLineSpacing(0f, 1.25f)
                setPadding((24 * d).toInt(), (48 * d).toInt(), (24 * d).toInt(), (24 * d).toInt())
            }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun show(engine: Engine) {
        port = engine.port
        base = "http://127.0.0.1:$port"
        // The key the engine asks of every request: given to this app's own pages, by cookie,
        // where a page's script cannot read it and another site's request does not carry it.
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setCookie(base, "${Deck.COOKIE}=${Holon.gate}; Path=/; HttpOnly; SameSite=Strict")

        val w = WebView(this)
        w.setBackgroundColor(BG)
        w.overScrollMode = View.OVER_SCROLL_NEVER
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            setSupportMultipleWindows(false)
            setGeolocationEnabled(false)
            textZoom = 100
            if (Build.VERSION.SDK_INT >= 26) safeBrowsingEnabled = false            // this view only ever shows the deck's own page
        }
        w.addJavascriptInterface(Window(), "holonWindow")
        w.webViewClient = client
        w.webChromeClient = chrome
        root.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web = w
        val said = words
        words = null
        w.loadUrl(base + "/" + (if (said != null) "#say=" + Uri.encode(said) else ""))
    }

    private fun mine(url: Uri?): Boolean = url != null && url.scheme == "http" && url.host == "127.0.0.1" && url.port == port

    /** Anything that is not the deck's own page is opened by the app the person has for it. */
    private fun outside(url: Uri) {
        if (url.scheme !in setOf("http", "https", "mailto", "tel", "geo")) return
        try { startActivity(Intent(Intent.ACTION_VIEW, url)) } catch (e: ActivityNotFoundException) { }
    }

    private val client = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (mine(request.url)) return false
            outside(request.url)
            return true
        }

        @Deprecated("How Android before 7 asks.")
        override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
            val to = Uri.parse(url)
            if (mine(to)) return false
            outside(to)
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            retries = 0
            if (Uri.parse(url).path == "/") view.clearHistory()      // the deck's page is where the way back ends
            tellWindow()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) again(view, request.url.toString())
        }

        @Deprecated("How Android before 6 says a page did not load.")
        override fun onReceivedError(view: WebView, code: Int, description: String?, failingUrl: String?) {
            if (Build.VERSION.SDK_INT < 23 && failingUrl != null) again(view, failingUrl)
        }

        /** The deck's own server not answering yet (the app was only just started): ask again, a few times. */
        private fun again(view: WebView, url: String) {
            if (!mine(Uri.parse(url)) || retries >= 8) return
            retries++
            view.postDelayed({ if (web === view) view.loadUrl(url) }, 400L * retries)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // Android took the page's process back (memory). The page is made again; the conversation is the engine's, and kept.
            root.removeView(view)
            view.destroy()
            if (web === view) web = null
            Holon.whenReady { engine -> if (!isDestroyed && web == null) open(engine) }
            return true
        }
    }

    private val chrome = object : WebChromeClient() {
        /** The page asks for the microphone only where the deck's ears are a speech server (it records, and sends). */
        override fun onPermissionRequest(request: PermissionRequest) {
            val microphone = arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
            if (!mine(request.origin) || PermissionRequest.RESOURCE_AUDIO_CAPTURE !in request.resources) { request.deny(); return }
            if (Holon.platform.granted("microphone")) { request.grant(microphone); return }
            ask("microphone", listOf(android.Manifest.permission.RECORD_AUDIO)) {
                if (Holon.platform.granted("microphone")) request.grant(microphone) else request.deny()
            }
        }
    }

    /** What the page may say to its window: the same few words as Holon's window on a Mac. */
    private inner class Window {
        @JavascriptInterface
        fun postMessage(text: String) {
            val said = parseJson(text).obj() ?: return
            runOnUiThread {
                if (!mine(web?.url?.let { Uri.parse(it) })) return@runOnUiThread
                when {
                    said["ask"].str() == "window" -> tellWindow()
                    said["do"].str() == "fullscreen" -> fill(!full)
                }
            }
        }
    }

    private fun tellWindow() {
        web?.evaluateJavascript("window.dispatchEvent(new CustomEvent('holon:window',{detail:{fullscreen:$full,fixed:false}}))", null)
    }

    // ── the screen: its edges, the keyboard, the whole of it ──

    private fun edges() {
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        else @Suppress("DEPRECATION") { window.decorView.systemUiVisibility = LAID_OUT }
        // The bars, a cutout and the keyboard become margins of the page's own colour, so the
        // page is never under any of them and is given what is left when the keyboard comes up.
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(i.left, i.top, i.right, i.bottom)
            } else @Suppress("DEPRECATION") {
                view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
    }

    /** FULL: the system's bars are put away (a swipe from an edge shows them for a moment) and the screen stays on. */
    private fun fill(on: Boolean) {
        full = on
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = window.insetsController
            if (on) {
                bars?.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                bars?.hide(WindowInsets.Type.systemBars())
            } else bars?.show(WindowInsets.Type.systemBars())
        } else @Suppress("DEPRECATION") {
            window.decorView.systemUiVisibility = if (on) LAID_OUT or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY else LAID_OUT
        }
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        tellWindow()
    }

    // ── the way back ──
    // First whatever is open over the page (its settings, the readouts' sheet); then, from
    // the connections, the deck; then out of FULL; and from the deck itself, out of the app —
    // which is left as it is, not closed.

    private fun back() {
        val w = web
        if (w == null) { moveTaskToBack(true); return }
        val path = w.url?.let { Uri.parse(it).path }
        w.evaluateJavascript("(function(){try{return !!(window.holon&&window.holon.back&&window.holon.back()===true)}catch(e){return false}})()") { closed ->
            when {
                closed == "true" -> { }
                path != null && path != "/" -> w.loadUrl("$base/")
                full -> fill(false)
                else -> moveTaskToBack(true)
            }
        }
    }

    @Deprecated("Android before 13 gives the way back here.")
    @Suppress("OVERRIDE_DEPRECATION")
    @SuppressLint("GestureBackNavigation")          // from Android 13 the way back comes through the callback registered in onCreate
    override fun onBackPressed() = back()

    // ── words from another app ──

    private fun wordsIn(intent: Intent?): String? =
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") intent.getStringExtra(Intent.EXTRA_TEXT)?.take(8000)?.takeIf { it.isNotBlank() }
        else null

    /** Shared words fill the box and stop there: they are sent only by a hand, as the page's own rule has it. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val said = wordsIn(intent) ?: return
        val w = web
        if (w == null) { words = said; return }
        w.evaluateJavascript("(function(t){var b=document.getElementById('box');if(!b){location.href='/#say='+encodeURIComponent(t);return}" +
            "b.value=t;b.dispatchEvent(new Event('input'))})(${JSONObject.quote(said)})", null)
    }

    // ── being allowed things ──

    /**
     * Has Android ask for something. Where Android no longer shows its dialog for it (it was
     * refused twice), the app's page in the system settings is opened instead: that is where it is allowed now.
     */
    fun ask(name: String, permissions: List<String>, then: () -> Unit) {
        if (Build.VERSION.SDK_INT < 23) { then(); return }          // before Android 6 there is nothing to ask: it was given when the app was installed
        val before = getSharedPreferences("asked", Context.MODE_PRIVATE)
        if (before.getBoolean(name, false) && permissions.none { shouldShowRequestPermissionRationale(it) }) {
            try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) } catch (e: ActivityNotFoundException) { }
            then()
            return
        }
        before.edit().putBoolean(name, true).apply()
        val code = nextAsk++
        asked[code] = then
        requestPermissions(permissions.toTypedArray(), code)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        asked.remove(code)?.invoke()
    }

    // ── being on screen ──

    override fun onStart() {
        super.onStart()
        Holon.activity = this
        Holon.shown(true)
        DeckService.keep(this)
    }

    override fun onStop() {
        Holon.shown(false)
        super.onStop()
    }

    override fun onDestroy() {
        if (Holon.activity === this) Holon.activity = null
        web?.let { root.removeView(it); it.destroy() }
        web = null
        super.onDestroy()
    }

    private companion object {
        const val BG = 0xFF05060C.toInt()
        @Suppress("DEPRECATION")
        const val LAID_OUT = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }
}
