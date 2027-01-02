package org.holon.deck

import android.annotation.SuppressLint
import android.app.Activity
import android.view.KeyEvent
import android.hardware.input.InputManager
import android.widget.Button
import android.widget.LinearLayout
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
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import holon.engine.Deck
import holon.engine.arr
import holon.engine.Engine
import holon.engine.get
import holon.engine.obj
import holon.engine.parseJson
import holon.engine.str
import holon.engine.text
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
        Holon.whenReady { engine ->
            if (isDestroyed) return@whenReady
            if (intent.getBooleanExtra("offline_check",false)) {
                offlineCheck(engine)
            } else { open(engine); entry(intent) }
        }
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
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            textZoom = 100
            if (Build.VERSION.SDK_INT >= 26) safeBrowsingEnabled = true
        }
        // addJavascriptInterface is visible in every frame, even cross-origin.
        // Old WebViews retain their native controls with frames disabled by CSP.
        val bridge = Window()
        Holon.platform.scopedWindow = false
        if (Build.VERSION.SDK_INT >= 24 && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(w, "holonWindow", setOf(base)) { view, message, origin, main, _ ->
                if (web === view && main && mine(origin) && message.type == WebMessageCompat.TYPE_STRING)
                    message.data?.let(bridge::postMessage)
            }
            Holon.platform.scopedWindow = true
            // Without this, Android turns a player's _blank link into a
            // forbidden attempt to replace the dashboard.
            w.settings.setSupportMultipleWindows(true)
        } else {
            w.addJavascriptInterface(bridge, "holonWindow")
        }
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
            if (!request.isForMainFrame) {
                val u = request.url
                return !(Holon.platform.scopedWindow && u.scheme == "https" &&
                    u.encodedAuthority == "www.youtube-nocookie.com" &&
                    u.encodedPath?.matches(Regex("/embed/[A-Za-z0-9_-]{11}")) == true)
            }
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
            if (mine(Uri.parse(url))) pairText?.let { pairText=null; openPair(it) }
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

    private var fileChooser: android.webkit.ValueCallback<Array<Uri>>? = null
    private val textFile = 7314
    private var playerPopup: WebView? = null

    private fun discardPopup(popup: WebView) {
        if (playerPopup !== popup) return
        playerPopup = null
        popup.destroy()
    }

    private val chrome = object : WebChromeClient() {
        // A popup has no reliable source frame. Accept a tap only, take
        // its first YouTube URL and never load the page in this WebView.
        override fun onCreateWindow(view: WebView, dialog: Boolean, gesture: Boolean, result: android.os.Message): Boolean {
            if (!gesture || web !== view || !Holon.visible || !Holon.platform.scopedWindow ||
                view.url?.let(Uri::parse)?.let { mine(it) && it.path == "/" } != true || playerPopup != null) return false
            val transport = result.obj as? WebView.WebViewTransport ?: return false
            val popup = WebView(this@MainActivity)
            popup.settings.apply {
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
            }
            playerPopup = popup
            popup.webViewClient = object : WebViewClient() {
                private var handled = false
                override fun shouldOverrideUrlLoading(child: WebView, request: WebResourceRequest): Boolean {
                    if (!handled && request.isForMainFrame && playerPopup === child) {
                        handled = true
                        val to = request.url
                        if (Build.VERSION.SDK_INT >= 24 && web === view && Holon.visible && to.scheme == "https" &&
                            to.encodedAuthority in setOf("www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be") &&
                            request.method == "GET" && !request.isRedirect) outside(to)
                        root.post { discardPopup(child) }
                    }
                    return true
                }
            }
            transport.webView = popup
            result.sendToTarget()
            root.postDelayed({ discardPopup(popup) }, 3000)
            return true
        }

        override fun onShowFileChooser(view: WebView, callback: android.webkit.ValueCallback<Array<Uri>>,
                                       params: FileChooserParams): Boolean {
            if (fileChooser != null || !Holon.visible || !Holon.platform.scopedWindow ||
                view.url?.let(Uri::parse)?.let { mine(it) && it.path == "/" } != true ||
                params.mode != FileChooserParams.MODE_OPEN || !params.acceptTypes.contains("text/plain")) return false
            val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "text/*"
            }
            fileChooser = callback
            return try { startActivityForResult(pick, textFile); true }
            catch (_: ActivityNotFoundException) { fileChooser = null; false }
        }

        private var pending: PermissionRequest? = null
        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pending === request) pending = null
        }
        override fun onPermissionRequest(request: PermissionRequest) {
            val resource = request.resources.singleOrNull()
            val (name, permission) = when (resource) {
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> "camera" to android.Manifest.permission.CAMERA
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> "microphone" to android.Manifest.permission.RECORD_AUDIO
                else -> { request.deny(); return }
            }
            fun allowed() = Holon.visible && Holon.platform.unlocked() && mine(request.origin) &&
                web?.url?.let(Uri::parse)?.let { mine(it) && it.path in listOf("/", "/index.html") } == true
            if (pending != null || !allowed()) { request.deny(); return }
            if (Holon.platform.granted(name)) { request.grant(request.resources); return }
            pending = request
            ask(name, listOf(permission)) {
                if (pending === request) {
                    pending = null
                    if (allowed() && Holon.platform.granted(name)) request.grant(request.resources) else request.deny()
                }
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
                    said["do"].str() == "stop" -> { stopReadback(); Guide.cancel(); Holon.stopTurns() }
                    said["do"].str() == "loop" && Holon.visible -> startLoop(said["mode"].str())
                    said["do"].str() == "readback" && Holon.visible -> readback(said["text"].str().orEmpty())
                    said["do"].str() == "voiceState" -> VoiceService.report(this@MainActivity)
                    said["do"].str()=="webPilot" && webRequest!=null && said["id"].str()==webRequest ->
                        WebPilot.current?.command(JSONObject(text))
                    said["do"].str()=="webSave" && Holon.visible && Holon.platform.scopedWindow -> exportWebFile(JSONObject(text))
                    said["do"].str() == "web" && Holon.visible && Holon.platform.scopedWindow -> {
                        val url=WebActivity.destination(said["url"].str()) ?: return@runOnUiThread
                        val id=said["id"].str()?.takeIf { it.matches(webKey) } ?: return@runOnUiThread
                        val space=said["space"].str()?.takeIf { it.matches(webKey) } ?: return@runOnUiThread
                        if (webRequest != null) return@runOnUiThread
                        if (WebActivity.supported()) {
                            webRequest=id
                            try {
                                val colors=said["colors"].arr()?.mapNotNull { it.str()?.takeIf { color ->
                                    color.matches(Regex("#[0-9a-fA-F]{6}"))
                                } }?.takeIf { it.size==3 }
                                startActivityForResult(Intent(this@MainActivity,WebActivity::class.java)
                                    .putExtra("colors",colors?.toTypedArray())
                                    .putExtra("pilotFollow",said["follow"].text()=="true")
                                    .putExtra("webId",id).putExtra("pilot",said["pilot"].text()=="true")
                                    .putExtra("url",url).putExtra("space",space), webResult)
                            } catch (_:RuntimeException) { webRequest=null; outside(Uri.parse(url)) }
                        } else {
                            // A Custom Tab or the system browser owns all cookies.
                            val tab=Intent(Intent.ACTION_VIEW,Uri.parse(url))
                            tab.putExtras(android.os.Bundle().apply { putBinder("android.support.customtabs.extra.SESSION",null) })
                            try { startActivity(tab) } catch (_:ActivityNotFoundException) { outside(Uri.parse(url)) }
                        }
                    }
                    said["do"].str() == "webApps" && Holon.visible && Holon.platform.scopedWindow -> WebLauncher.apps(this@MainActivity)
                    said["do"].str() == "webHome" && Holon.visible && Holon.platform.scopedWindow -> WebLauncher.home(this@MainActivity)
                    said["do"].str() == "sharePost" && Holon.visible && Holon.platform.scopedWindow -> {
                        val caption=said["text"].str()?.takeIf { it.isNotBlank() && it.length<=5000 } ?: return@runOnUiThread
                        if(said["attach"].str()=="pick")pickMedia(caption) else sharePost(caption)
                    }
                    said["do"].str() == "work" && Holon.visible -> sheet(said["sheet"].str().orEmpty())
                    said["do"].str() == "summary" && Holon.visible -> {
                        val id=said["receipt"].str().orEmpty()
                        kotlin.concurrent.thread {
                            val verified=runCatching { holon.engine.PairedDeck(Holon.platform).request(
                                holon.engine.json("action" to "status","id" to id))["state"].str()=="done" }.getOrDefault(false)
                            if(verified) getSharedPreferences("routines",0).edit().putString("summary","Send a summary").apply()
                            runOnUiThread {
                                android.widget.Toast.makeText(this@MainActivity, if(verified) "Saved in Local work" else "Could not verify delivery",android.widget.Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                    said["do"].str() == "guide" && Holon.visible -> {
                        Guide.point(said["pkg"].str().orEmpty(),said["label"].str().orEmpty()) {
                            web?.evaluateJavascript("window.holonReport && holonReport("+JSONObject.quote(it)+")",null)
                        }
                    }
                    said["do"].str() == "fullscreen" -> fill(!full)
                }
            }
        }
    }

    // The dashboard can supply a caption, never a file name or URI. Only
    // the system picker can grant a temporary read of one chosen document.
    private var pendingCaption:String?=null
    internal fun pilotEvent(id:String,value:JSONObject){
        if(webRequest!=id || !mine(web?.url?.let(Uri::parse)))return
        val message=JSONObject.quote(value.put("id",id).toString())
        web?.evaluateJavascript("window.holonPilot && holonPilot($message)",null)
    }
    private val saveRequest=7314
    private var toSave:Pair<String,String>?=null
    private fun exportWebFile(msg:JSONObject){
        val path=msg.optString("path")
        val sha=msg.optString("sha256")
        if(toSave!=null || !Regex("""Downloads/[a-f0-9-]{36}/[a-zA-Z0-9_. -]{1,120}""").matches(path)||
            !Regex("[a-f0-9]{64}").matches(sha))return
        toSave=path to sha
        try {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,path.substringAfterLast('/')),saveRequest)
        } catch (_: ActivityNotFoundException){toSave=null}
    }

    private val webKey=Regex("[0-9a-f]{32}")
    private val webResult=7313
    private var webRequest:String?=null
    private val postMedia=7312
    private fun pickMedia(caption:String) {
        if(pendingCaption!=null)return
        pendingCaption=caption
        val pick=Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type="*/*"
            putExtra(Intent.EXTRA_MIME_TYPES,arrayOf("image/*","video/*"))
        }
        try { startActivityForResult(pick,postMedia) }
        catch (_:ActivityNotFoundException) { pendingCaption=null; shareUnavailable() }
    }

    @Deprecated("Activity result callback")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if (requestCode == textFile) {
            val cb = fileChooser ?: return
            fileChooser = null
            val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" &&
                !it.authority.isNullOrBlank() && web?.url?.let(Uri::parse)?.let { page -> mine(page) && page.path == "/" } == true }
            cb.onReceiveValue(uri?.let { arrayOf(it) })
            return
        }
        if(requestCode==saveRequest){
            val (path,sha)=toSave?:return
            toSave=null
            val uri=data?.data?.takeIf { resultCode==RESULT_OK && it.scheme=="content" && !it.authority.isNullOrEmpty() &&
                !it.authority!!.startsWith(packageName) }?:return
            kotlin.concurrent.thread {
                val status=runCatching {
                    val f=Holon.engine.workspace.resolve(path)
                    check(holon.engine.WebFile.digest(f)==sha)
                    contentResolver.openOutputStream(uri,"w")!!.use { out->f.inputStream().use{ it.copyTo(out) } }
                    "Copy sent to the selected folder"
                }.getOrDefault("Could not save a copy. Check the destination.")
                runOnUiThread { android.widget.Toast.makeText(this,status,android.widget.Toast.LENGTH_LONG).show() }
            }
            return
        }
        if (requestCode==webResult) {
            val id=webRequest ?: return
            pilotEvent(id,JSONObject().put("closed",true))
            webRequest=null
            if (resultCode!=RESULT_OK || !mine(web?.url?.let(Uri::parse))) return
            val url=WebActivity.destination(data?.getStringExtra("url")) ?: return
            val text=data?.getStringExtra("text")?.takeIf { it.length<=48000 } ?: return
            val clip=JSONObject().put("id",id).put("url",url).put("text",text)
            web?.evaluateJavascript("window.holonWebClip && holonWebClip("+JSONObject.quote(clip.toString())+")",null)
            return
        }
        if(requestCode!=postMedia)return
        val caption=pendingCaption ?: return
        pendingCaption=null
        if(resultCode!=RESULT_OK)return
        val uri=data?.data ?: return
        if(uri.scheme!="content" || uri.authority.isNullOrBlank() ||
            uri.authority!!.startsWith(packageName) || !mine(web?.url?.let(Uri::parse)))return
        sharePost(caption,uri)
    }

    private fun shareUnavailable(){
        android.widget.Toast.makeText(this,"Could not share. The post is still in Review.",android.widget.Toast.LENGTH_SHORT).show()
    }

    private fun sharePost(caption:String,media:Uri?=null) {
        try {
            val share=Intent(Intent.ACTION_SEND).apply {
                type="text/plain"
                putExtra(Intent.EXTRA_TEXT,caption)
                if(media!=null){
                    val mime=contentResolver.getType(media)
                    if(mime==null || !(mime.startsWith("image/") || mime.startsWith("video/"))){
                        shareUnavailable()
                        return
                    }
                    type=mime
                    clipData=android.content.ClipData.newUri(contentResolver,"Selected media",media)
                    putExtra(Intent.EXTRA_STREAM,media)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            startActivity(Intent.createChooser(share,"Share reviewed post"))
        } catch (_:RuntimeException){ shareUnavailable() }
    }

    fun loopState(state: String, message: String) {
        if (!mine(web?.url?.let(Uri::parse))) return
        val args = JSONObject.quote(state) + "," + JSONObject.quote(message)
        web?.evaluateJavascript("window.holonLoop && holonLoop($args)",null)
    }

    private fun startLoop(mode: String?) {
        if (mode !in listOf("open","wake","system-wake")) return
        if (web?.url?.let(Uri::parse)?.path !in listOf("/", "/index.html")) return
        if (!hasWindowFocus() || !Holon.platform.unlocked() || Holon.busy() || reading != null) return
        if (!Holon.engine.config.mind.configured) return loopState("","Choose a model in Connections first.")
        val listener = Holon.platform.listener()
        if (mode == "wake" && !listener.hasOnDevice) return loopState("","On-device speech is unavailable.")
        if (mode == "system-wake" && listener.strictOffline) return loopState("","On-device only is enabled.")
        for (permission in listOf("microphone","notifications")) {
            if (!Holon.platform.granted(permission)) {
                Holon.platform.askPermission(permission)
                return loopState("","Allow $permission and start the loop again.")
            }
        }
        if (!VoiceService.canNotify(this)) return loopState("","Enable Holon notifications so Stop is always available.")
        if (mode == "system-wake") {
            android.app.AlertDialog.Builder(this)
                .setTitle("Use Android speech for Hey Holon?")
                .setMessage("Android’s speech service may send audio online, including speech before “Hey Holon”. Holon filters the transcript on this phone and sends only accepted questions to your model. This choice lasts one session.")
                .setNegativeButton("Cancel",null)
                .setPositiveButton("Start once") { _,_ ->
                    if (Holon.activity === this && !listener.strictOffline && reading == null) {
                        listener.cancel()
                        VoiceService.start(this,wake=true,systemWake=true)
                    }
                }.show()
            return
        }
        listener.cancel()
        VoiceService.start(this,wake=mode=="wake")
    }

    private var reading: holon.engine.Abort? = null
    private fun stopReadback() { reading?.fire() }
    private fun readback(text: String) {
        if (reading != null || VoiceService.active() || text.isBlank() || !Holon.platform.unlocked()) return
        val abort = holon.engine.Abort()
        reading = abort
        loopState("speaking","Speaking · tap Stop to interrupt")
        val voice = Voice(application)
        kotlin.concurrent.thread(name="holon-readback") {
            val ok = runCatching { voice.say(text.take(3800),abort) }.isSuccess
            voice.release()
            runOnUiThread {
                if (reading === abort) {
                    reading = null
                    loopState("",if (ok) "Ready · microphone off" else "Check Android text-to-speech.")
                }
            }
        }
    }

    fun voice(id: String, kind: String, value: String) {
        if (!Holon.visible || !mine(web?.url?.let(Uri::parse))) return
        val args = listOf(id,kind,value).joinToString(",") { JSONObject.quote(it) }
        web?.evaluateJavascript("window.holonVoice && window.holonVoice($args)",null)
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

    private var pairText: String? = null
    fun openPair(value: String="") {
        if (web == null) return
        web?.evaluateJavascript("typeof window.holonPair === 'function'") { ready ->
            if (ready=="true") web?.evaluateJavascript("window.holonPair("+JSONObject.quote(value)+")",null)
            else pairText=value
        }
    }
    fun insertDraft(answer: String, then: (Boolean)->Unit) {
        val w=web ?: return then(false)
        w.evaluateJavascript("(function(t){var b=document.getElementById('box');if(!b||b.value)return false;b.value=t;b.dispatchEvent(new Event('input'));return b.value===t})("+JSONObject.quote(answer)+")") { then(it=="true") }
    }
    private fun sheet(kind: String="") {
        startActivity(Intent(this,FieldActivity::class.java).putExtra("sheet",kind))
    }
    private fun entry(request: Intent) {
        if (request.action == Intent.ACTION_SEND && (request.type=="text/csv" || request.type?.startsWith("image/")==true)) {
            @Suppress("DEPRECATION") val stream = request.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: return
            if (stream.scheme != "content" || request.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION==0 ||
                checkUriPermission(stream,android.os.Process.myPid(),android.os.Process.myUid(),Intent.FLAG_GRANT_READ_URI_PERMISSION)!=android.content.pm.PackageManager.PERMISSION_GRANTED) return
            startActivity(Intent(this,FieldActivity::class.java).setDataAndType(stream,request.type))
        }
        val id=when(request.action) {
            "org.holon.deck.ROUTINE" -> request.getStringExtra("routine")
            "android.nfc.action.NDEF_DISCOVERED" -> request.data?.takeIf { it.scheme=="holon" && it.host=="preview" }?.lastPathSegment
            else -> null
        }
        if (id!=null && id in listOf("field","summary","reply") && getSharedPreferences("routines",0).contains(id)) {
            if (id=="summary") openPair() else sheet(id)
        }
    }
    private fun offlineCheck(engine: Engine) {
        val layout=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setPadding(50,180,50,80) }
        root.addView(layout)
        val msg=TextView(this).apply { setTextColor(0xff72f0de.toInt()); textSize=19f; text="Checking local storage…" }
        layout.addView(msg)
        kotlin.concurrent.thread {
            val ok=runCatching {
                val p=holon.engine.FieldLog.practice()
                val copy=java.io.File.createTempFile("practice-",".csv",cacheDir)
                try {
                    copy.writeBytes(p.output)
                    check(p.prior==18 && p.verify(p.source,copy.readBytes()))
                    check(!p.verify(p.output,copy.readBytes()))
                    copy.writeBytes(p.source)
                    check(copy.readBytes().contentEquals(p.source))
                    engine.sessions.list()
                    engine.memory.all()
                    engine.settings.load()
                    engine.config.mind
                    val keys=java.io.File(filesDir,"keys.json")
                    if(keys.isFile) {
                        val fields=JSONObject(keys.readText()).keys()
                        while(fields.hasNext()) check(Holon.platform.secrets.get(fields.next())!=null)
                    }
                } finally { copy.delete() }
            }.isSuccess
            android.util.Log.i("HolonUpgrade","offline read, copy, stale rejection, undo, key access="+ok)
            runOnUiThread {
                if(isDestroyed) return@runOnUiThread
                msg.text=if(ok) "Offline check passed\n\nSaved data readable. Practice copy verified and undone." else "Local check incomplete. Keep existing app data."
                layout.addView(Button(this).apply { text="Open Holon"; setOnClickListener { root.removeView(layout); open(engine) } })
            }
        }
    }

    private var controller=-1
    private fun releaseController() {
        if(controller != -1) web?.evaluateJavascript("window.holonKey && holonKey('cancel')",null)
        controller=-1
    }
    private val inputListener=object: InputManager.InputDeviceListener {
        override fun onInputDeviceRemoved(id: Int) { if(id==controller) releaseController() }
        override fun onInputDeviceChanged(id: Int) = onInputDeviceRemoved(id)
        override fun onInputDeviceAdded(id: Int) {}
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if(!hasFocus) releaseController()
    }
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (hasWindowFocus() && event.deviceId>=0 && web!=null) {
            val command=when(event.keyCode) {
                KeyEvent.KEYCODE_F9, KeyEvent.KEYCODE_BUTTON_X -> "preview"
                KeyEvent.KEYCODE_F10, KeyEvent.KEYCODE_BUTTON_Y -> "stop"
                KeyEvent.KEYCODE_BUTTON_L1 -> "talk"
                else -> null
            }
            if (command!=null) {
                if(event.action==KeyEvent.ACTION_DOWN && event.repeatCount==0) when(command) {
                    "preview" -> if(!Holon.busy()) sheet("field")
                    "stop" -> { Guide.cancel(); Holon.stopTurns(); web?.evaluateJavascript("window.holonKey && holonKey('stop')",null) }
                    else -> if(controller<0) { controller=event.deviceId; web?.evaluateJavascript("window.holonKey && holonKey('talk')",null) }
                }
                if(command=="talk" && event.action==KeyEvent.ACTION_UP && controller==event.deviceId) {
                    if(event.isCanceled) releaseController()
                    else { controller=-1; web?.evaluateJavascript("window.holonKey && holonKey('finish')",null) }
                }
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    // ── words from another app ──

    private fun wordsIn(intent: Intent?): String? =
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") intent.getStringExtra(Intent.EXTRA_TEXT)?.take(8000)?.takeIf { it.isNotBlank() }
        else null

    /** Shared words fill the box and stop there: they are sent only by a hand, as the page's own rule has it. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if(intent.action==android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED)Holon.platform.stack.visible()
        setIntent(intent)
        entry(intent)
        val said = wordsIn(intent) ?: return
        val w = web
        if (w == null) { words = said; return }
        w.evaluateJavascript("(function(t){var b=document.getElementById('box');if(!b){location.href='/#say='+encodeURIComponent(t);return}" +
            "if(window.holonShare){window.holonShare(t);return}if(b.value){var n=document.createElement('button');n.className='key';n.textContent='Insert shared text';n.onclick=function(){b.value+=' '+t;b.dispatchEvent(new Event('input'));n.remove()};b.parentNode.parentNode.insertBefore(n,b.parentNode);return}b.value=t;b.dispatchEvent(new Event('input'))})(${JSONObject.quote(said)})", null)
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
        Holon.platform.stack.visible()
        Holon.activity = this
        (getSystemService(INPUT_SERVICE) as InputManager).registerInputDeviceListener(inputListener,Holon.main)
        Holon.shown(true)
        VoiceService.report(this)
        DeckService.keep(this)
    }

    override fun onStop() {
        stopReadback()
        releaseController()
        web?.evaluateJavascript("window.holonKey && holonKey('cancel')",null)
        Holon.platform.listener().cancel()
        (getSystemService(INPUT_SERVICE) as InputManager).unregisterInputDeviceListener(inputListener)
        Holon.shown(false)
        super.onStop()
    }

    override fun onDestroy() {
        if (Holon.activity === this) Holon.activity = null
        playerPopup?.let { discardPopup(it) }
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
