package org.holon.deck

import android.annotation.SuppressLint
import android.annotation.TargetApi
import android.app.Application
import android.net.Uri
import android.net.http.SslError
import android.os.Looper
import android.view.View
import android.webkit.CookieManager
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerController
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import holon.engine.Abort
import holon.engine.Refused
import holon.engine.Rendered
import holon.engine.Renderer
import holon.engine.get
import holon.engine.obj
import holon.engine.parseJson
import holon.engine.str
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * A page as a browser shows it, after its scripts have run: Android's own
 * browser engine, in a view that is never put on screen.
 *
 * This is what stealth-siphon's headless Chrome is to PRE. One page at a time.
 * Every address the page asks for — itself, what it leads to, what it loads —
 * is put to the engine's own rule first (never this device, never the deck's
 * own port, never a link-local or metadata address), exactly as for a page
 * fetched without a browser.
 *
 * What it cannot do, said plainly: Android gives no hook at the moment a
 * connection is made, so a name that answers one address when it is checked
 * and another when it is loaded is not caught here. The deck's own server
 * does not depend on this check: it answers nothing without its key, and the
 * key is not something another site's page is given.
 *
 * Only on Android 7 and later (the platform makes one only there): that is the
 * first Android on which a page's background script can be kept from the network.
 */
@TargetApi(24)
class PageRenderer(private val app: Application) : Renderer {
    private val one = Semaphore(1, true)
    @Volatile private var prepared = false

    override fun render(url: String, allow: (String) -> Boolean, abort: Abort, timeoutMs: Long): Rendered {
        if (Looper.myLooper() == Looper.getMainLooper()) throw Refused("a page cannot be read from the main thread")
        if (!web(url)) throw Refused("only http and https addresses are read")
        if (!allow(url)) throw Refused("that address is never read")
        val until = System.currentTimeMillis() + timeoutMs
        while (!one.tryAcquire(200, TimeUnit.MILLISECONDS)) {
            if (abort.on) throw Refused("stopped")
            if (System.currentTimeMillis() > until) throw Refused("the deck's browser is busy with another page")
        }
        val job = Job(url, allow, until)
        val unhook = abort.hook { job.end("stopped") }
        try {
            Holon.main.post { job.begin() }
            job.done.await(timeoutMs + 4000, TimeUnit.MILLISECONDS)
            job.failure?.let { throw Refused(it) }
            return job.result?.takeIf { it.text.isNotBlank() || it.html.isNotBlank() } ?: throw Refused("the page took too long to load")
        } finally {
            unhook()
            Holon.main.post { job.close() }
            one.release()
        }
    }

    private fun web(url: String): Boolean = Uri.parse(url).scheme?.lowercase().let { it == "http" || it == "https" }

    /** Once: a page's background script could otherwise ask for addresses unseen by the check above. */
    private fun prepare() {
        if (prepared) return
        prepared = true
        try { ServiceWorkerController.getInstance().serviceWorkerWebSettings.blockNetworkLoads = true } catch (e: Exception) { }
    }

    private inner class Job(private val asked: String, private val allow: (String) -> Boolean, private val until: Long) {
        val done = CountDownLatch(1)
        @Volatile var failure: String? = null
        @Volatile var result: Rendered? = null
        private val checked = ConcurrentHashMap<String, Boolean>()
        private var view: WebView? = null
        private var closed = false
        private var hops = 0
        private var finishedAt = 0L                 // when the page last said it had loaded
        private var length = -1
        private var stillSince = 0L

        init { site(asked)?.let { checked[it] = true } }

        private fun site(url: String): String? {
            val u = Uri.parse(url)
            val scheme = u.scheme?.lowercase() ?: return null
            if (scheme != "http" && scheme != "https") return null
            return scheme + "://" + (u.host ?: "").lowercase() + ":" + u.port
        }

        /** May this address be asked for? Looks the name up: not for the main thread. */
        private fun allowed(url: String): Boolean {
            val key = site(url) ?: return false
            checked[key]?.let { return it }
            val ok = try { allow(url) } catch (e: Exception) { false }
            checked[key] = ok
            return ok
        }

        /** The first reason wins; whoever is waiting is let go. */
        fun end(why: String) {
            if (failure == null && result == null) failure = why
            done.countDown()
        }

        @SuppressLint("SetJavaScriptEnabled")
        fun begin() {
            if (closed || done.count == 0L) return
            try {
                prepare()
                val w = WebView(app)
                view = w
                w.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    loadsImagesAutomatically = false
                    blockNetworkImage = true
                    mediaPlaybackRequiresUserGesture = true
                    allowFileAccess = false
                    allowContentAccess = false
                    setGeolocationEnabled(false)
                    setSupportMultipleWindows(false)
                    javaScriptCanOpenWindowsAutomatically = false
                    // The deck reads as the person would in their own browser, not as an app with a page inside it.
                    userAgentString = userAgentString.replace("; wv", "").replace(Regex(" Version/\\d+\\.\\d+"), "")
                }
                CookieManager.getInstance().setAcceptThirdPartyCookies(w, false)
                w.webViewClient = client
                w.webChromeClient = chrome
                w.setDownloadListener { _, _, _, _, _ -> end("that address is a file to download, not a page") }
                w.measure(View.MeasureSpec.makeMeasureSpec(WIDE, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(TALL, View.MeasureSpec.EXACTLY))
                w.layout(0, 0, WIDE, TALL)
                w.loadUrl(asked)
                Holon.main.postDelayed(look, 300)
            } catch (e: Exception) {
                end("this device's browser could not be started (${e.message ?: e.javaClass.simpleName})")
            }
        }

        fun close() {
            closed = true
            Holon.main.removeCallbacks(look)
            view?.let { try { it.stopLoading(); it.destroy() } catch (e: Exception) { } }
            view = null
        }

        private val client = object : WebViewClient() {
            /** Every request the page makes, on one of the browser's own threads. */
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (allowed(request.url.toString())) return null
                if (request.isForMainFrame) end("the page led to an address that is never read")
                return WebResourceResponse("text/plain", "utf-8", 403, "Refused", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }

            /** The page moving on: a redirect, or a script sending it elsewhere. */
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false               // a frame's own move: its requests are still checked one by one
                val to = request.url.toString()
                val key = site(to)
                if (key == null) return true                            // not a web address (an app link, a file): not followed
                checked[key]?.let { ok -> if (!ok) end("the page led to an address that is never read"); return !ok }
                if (++hops > 12) { end("the page kept sending the browser elsewhere"); return true }
                // Looking a name up is not for this thread: the move is held, checked elsewhere, and made if it may be.
                thread(name = "holon-page-check", isDaemon = true) {
                    val ok = allowed(to)
                    Holon.main.post {
                        if (closed || this@Job.view !== view) return@post
                        if (ok) view.loadUrl(to) else end("the page led to an address that is never read")
                    }
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) { finishedAt = 0 }
            override fun onPageFinished(view: WebView, url: String) { finishedAt = System.currentTimeMillis(); length = -1 }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame && response.statusCode >= 400) end("the page answered HTTP ${response.statusCode}")
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) end("the page could not be loaded (${error.description})")
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                if (site(error.url) == site(view.url ?: asked) || site(error.url) == site(asked)) end("the site's certificate was not accepted")
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                end("the page was more than this device's browser could hold")
                return true
            }
        }

        /** A view that is on no screen can show no dialog: a page that asks is answered no, at once. */
        private val chrome = object : WebChromeClient() {
            override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean { result.cancel(); return true }
            override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean { result.cancel(); return true }
            override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?, result: JsPromptResult): Boolean { result.cancel(); return true }
            override fun onJsBeforeUnload(view: WebView, url: String, message: String, result: JsResult): Boolean { result.confirm(); return true }
            override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
        }

        /** Has the page stopped changing? Asked a few times a second, once it says it has loaded. */
        private val look = object : Runnable {
            override fun run() {
                val w = view
                if (closed || w == null || done.count == 0L) return
                val now = System.currentTimeMillis()
                if (now > until) { take(w); return }               // out of time: what is there is what is read
                if (finishedAt == 0L) { Holon.main.postDelayed(this, 250); return }
                w.evaluateJavascript(MEASURE) { answer ->
                    if (closed || done.count == 0L) return@evaluateJavascript
                    val parts = answer.trim('"').split(':')
                    val complete = parts.getOrNull(0) == "1"
                    val n = parts.getOrNull(1)?.toIntOrNull() ?: 0
                    val t = System.currentTimeMillis()
                    if (n != length) { length = n; stillSince = t }
                    val since = t - finishedAt
                    val settled = complete && t - stillSince >= STILL && (n > 200 || since >= EMPTY)
                    if (finishedAt != 0L && (settled || since >= LONGEST)) take(w) else Holon.main.postDelayed(this, 250)
                }
            }
        }

        private fun take(w: WebView) {
            Holon.main.removeCallbacks(look)
            w.evaluateJavascript(READ) { answer ->
                try {
                    val page = parseJson(JSONTokener(answer).nextValue() as String).obj()!!
                    val at = page["url"].str()?.takeIf { web(it) } ?: asked
                    if (failure == null) result = Rendered(at, page["title"].str().orEmpty(), page["text"].str().orEmpty(), page["html"].str().orEmpty())
                } catch (e: Exception) {
                    if (failure == null) failure = "the page could not be read"
                }
                done.countDown()
            }
        }
    }

    private companion object {
        const val WIDE = 1080
        const val TALL = 2200
        const val STILL = 700L           // unchanged this long: it has settled
        const val EMPTY = 3500L          // a page with next to nothing on it is given this long to fill
        const val LONGEST = 9000L        // and no page is waited on longer than this after it loaded
        const val MEASURE = "(function(){var b=document.body;return (document.readyState==='complete'?1:0)+':'+(b?b.innerText.length:0)})()"
        const val READ = "(function(){var d=document,b=d.body,h=d.documentElement?d.documentElement.outerHTML:'';" +
            "return JSON.stringify({url:location.href,title:d.title||'',text:b?b.innerText:'',html:h.length>3000000?h.slice(0,3000000):h})})()"
    }
}
