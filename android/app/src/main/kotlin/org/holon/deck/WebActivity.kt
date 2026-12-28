package org.holon.deck

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.webkit.*
import android.widget.*
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.net.URI
import org.json.JSONArray

/** A web document never runs in MainActivity's privileged WebView. */
class WebActivity : Activity() {
    private var site: WebView? = null
    private lateinit var address: EditText
    private lateinit var status: TextView
    private var generation = 0
    private var loading = true
    private var failed = false
    private var pilot:WebPilot?=null
    private var saving:holon.engine.Abort?=null

    companion object {
        internal fun destination(raw: String?): String? {
            if (raw.isNullOrBlank() || raw.length > 4096 || raw.any { it.isWhitespace() || it.isISOControl() }) return null
            val u = runCatching { URI(raw) }.getOrNull() ?: return null
            val host = u.host?.lowercase() ?: return null
            if (u.scheme != "https" || u.userInfo != null || u.port !in listOf(-1,443) ||
                !host.matches(Regex("([a-z0-9-]+\\.)+[a-z]{2,63}")) ||
                host.substringAfterLast('.') in listOf("local","lan","internal","localhost","home","arpa")) return null
            return raw
        }

        fun supported() = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if(Build.VERSION.SDK_INT>=33)onBackInvokedDispatcher.registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT){pilot?.takeover();back()}
        val url = destination(intent.getStringExtra("url"))
        val space = intent.getStringExtra("space")
        if (url == null || space == null || !space.matches(Regex("[a-f0-9]{32}")) || !supported()) {
            finish()
            return
        }
        val web = WebView(this)
        try { WebViewCompat.setProfile(web, "holon_site_$space") }
        catch (_: RuntimeException) { web.destroy(); finish(); return }
        site = web
        val palette = intent.getStringArrayExtra("colors")?.map { Color.parseColor(it) }
        val ink = palette?.getOrNull(0) ?: Color.WHITE
        val accent = palette?.getOrNull(1) ?: Color.rgb(146,242,217)
        val background = palette?.getOrNull(2) ?: Color.rgb(8,25,32)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(background)
            if (Build.VERSION.SDK_INT >= 30) setOnApplyWindowInsetsListener { view, insets ->
                val p = insets.getInsets(android.view.WindowInsets.Type.systemBars() or
                    android.view.WindowInsets.Type.displayCutout() or android.view.WindowInsets.Type.ime())
                view.setPadding(p.left,p.top,p.right,p.bottom)
                insets
            }
        }
        fun button(title: String, action: () -> Unit) = Button(this).apply {
            text = title
            isAllCaps = false
            setTextColor(ink)
            backgroundTintList = android.content.res.ColorStateList.valueOf(background)
            textSize = 14f
            minWidth = 0
            minimumWidth = 0
            setOnClickListener { action() }
        }
        val top = LinearLayout(this)
        address = EditText(this).apply {
            setSingleLine(true)
            setTextColor(ink)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            contentDescription = "Website address"
            setOnEditorActionListener { _,action,_ ->
                if (action != EditorInfo.IME_ACTION_GO) false else {
                    val next = destination(text.toString().trim())
                    if (next == null) error = "Enter an HTTPS address" else {
                        web.requestFocus()
                        web.loadUrl(next)
                    }
                    true
                }
            }
        }
        top.addView(button("Deck") { finish() })
        top.addView(address,LinearLayout.LayoutParams(0,-2,1f))
        top.addView(button("Reload") { web.reload() })
        val controls = LinearLayout(this)
        listOf(button("Back") { back() }, button("Next") { if (web.canGoForward()) web.goForward() },
            button("Copy to deck") { capture(web) },button("Outside") { outside(web.url) }).forEach {
            controls.addView(it,LinearLayout.LayoutParams(0,-2,if(it.text=="Copy to deck")1.7f else 1f))
        }
        status = TextView(this).apply {
            textSize=13f
            setTextColor(accent)
            setSingleLine(true)
            setPadding(16,4,12,6)
        }
        root.addView(top)
        root.addView(status)
        root.addView(web,LinearLayout.LayoutParams(-1,0,1f))
        root.addView(controls)
        setContentView(root)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
            builtInZoomControls = true
            displayZoomControls = false
            if (Build.VERSION.SDK_INT >= 26) safeBrowsingEnabled = true
        }
        intent.getStringExtra("webId")?.let { id ->
            pilot=WebPilot(this,web,status,url,id,{generation},{!loading&&!failed})
            WebPilot.current=pilot
            web.setOnTouchListener { _,event->
                if(event.actionMasked==android.view.MotionEvent.ACTION_DOWN)pilot?.takeover()
                false
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) = request.deny()
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest):Boolean {
                val target=request.url.toString()
                if(request.isForMainFrame && pilot?.active()==true && pilot?.same(target)!=true){
                    pilot?.end("New site needs your review")
                    return true
                }
                return destination(target)==null
            }
            @Deprecated("Older WebView")
            override fun shouldOverrideUrlLoading(view: WebView, url: String) = destination(url) == null
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (destination(request.url.toString()) != null) return null
                if (!request.isForMainFrame && request.url.scheme in listOf("data","blob")) return null
                return WebResourceResponse("text/plain","UTF-8",null)
            }
            override fun onPageStarted(view: WebView,url: String,icon: android.graphics.Bitmap?) {
                if(pilot?.active()==true && pilot?.same(url)!=true)pilot?.end("Sign in or approve the new site yourself")
                generation++
                loading = true
                failed = false
                status.text = "Opening site…"
                address.setText(url)
            }
            override fun onReceivedError(view: WebView,request: WebResourceRequest,error: WebResourceError) {
                if (request.isForMainFrame) {
                    failed = true
                    status.text = "Page unavailable · try Outside"
                }
            }
            override fun onRenderProcessGone(view: WebView,detail: RenderProcessGoneDetail): Boolean {
                if (site === view) finish()
                return true
            }
            override fun onPageFinished(view: WebView,url: String) {
                if (failed || site !== view || view.url != url) return
                loading = false
                status.text = Uri.parse(url).host.orEmpty() + if(pilot?.active()==true)" · Pilot" else " · Solo"
                address.setText(url)
                address.setSelection(0)
            }
        }
        web.setDownloadListener { link,_,disposition,mime,_ ->
            val p=pilot
            if(destination(link)==null||saving!=null)return@setDownloadListener
            if(p==null||!p.same(link)||!p.same(web.url)){
                p?.end("Cross-site download needs browser review")
                AlertDialog.Builder(this).setMessage("Open the download from "+Uri.parse(link).host+" in your browser?")
                    .setNegativeButton("Cancel",null).setPositiveButton("Open") { _,_ -> outside(link) }.show()
                return@setDownloadListener
            }
            val name=URLUtil.guessFileName(link,disposition,mime).take(120)
            val host=URI(link).host.lowercase()
            val rev=generation
            p.event(org.json.JSONObject().put("saving",true))
            AlertDialog.Builder(this).setTitle("Save to Holon workspace?")
                .setMessage("$host · $name\nUse this site's session to fetch a copy. Up to 25 MiB. The agent can read workspace files.")
                .setOnCancelListener { p.takeover() }.setNegativeButton("Cancel"){_,_->p.takeover()}
                .setPositiveButton("Save"){_,_->
                    if(rev!=generation||saving!=null||!p.same(web.url)||!Holon.platform.unlocked())return@setPositiveButton
                    val cookies=WebViewCompat.getProfile(web).cookieManager.getCookie(link)
                    val stop=holon.engine.Abort()
                    saving=stop
                    kotlin.concurrent.thread {
                        val file=runCatching {
                            holon.engine.WebFile.fetch(Holon.engine.workspace,host,link,name,cookies,stop).toString()
                        }.getOrNull()
                        runOnUiThread {
                            saving=null
                            if(!isFinishing && !isDestroyed){
                                val result=org.json.JSONObject()
                                if(file!=null)result.put("file",org.json.JSONObject(file))
                                else result.put("stop","Download failed or requires the system browser")
                                p.event(result)
                                status.text=if(file!=null)"Verified · return to Deck" else "Could not verify the download"
                            }
                        }
                    }
                }.show()
        }
        if(intent.getBooleanExtra("pilot",false)){
            pilot?.command(org.json.JSONObject().put("action","begin").put("id",pilot?.id))
            pilot?.event(org.json.JSONObject().put("ready",true))
        }
        web.loadUrl(url)
    }

    private fun outside(raw: String?) {
        val url = destination(raw) ?: return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url))) }
            .onFailure { status.text = "No browser available" }
    }

    private fun capture(web: WebView) {
        val url = destination(web.url) ?: return
        if (loading) return
        val version = generation
        // A site can lie about its words. Return only bounded plain text. The
        // URL comes from the native view and the person reviews any model use.
        web.evaluateJavascript("document.activeElement.matches('input,textarea,select')?'':(window.getSelection().toString().trim()||document.body.innerText).slice(0,48000)") { result ->
            if (version != generation || site !== web || url != web.url || loading || isFinishing) return@evaluateJavascript
            val text = runCatching { JSONArray("[$result]").get(0) as? String }.getOrNull()
            if (text.isNullOrBlank() || text.length > 48000) {
                status.text = "No readable text"
                return@evaluateJavascript
            }
            setResult(RESULT_OK,Intent().putExtra("text", text).putExtra("url",url))
            finish()
        }
    }

    private fun back() {
        val web = site
        if (web != null && web.canGoBack()) web.goBack() else finish()
    }
    @Deprecated("Legacy system Back")
    @SuppressLint("GestureBackNavigation") // API 33+ registers the predictive-back callback in onCreate.
    override fun onBackPressed() {pilot?.takeover();back()}

    override fun onUserInteraction() {
        super.onUserInteraction()
        pilot?.takeover()
    }
    override fun onStop() {
        pilot?.takeover()
        super.onStop()
    }
    override fun onDestroy() {
        saving?.fire()
        pilot?.end("Live view closed")
        if(WebPilot.current===pilot)WebPilot.current=null
        val web = site
        site = null
        (web?.parent as? ViewGroup)?.removeView(web)
        web?.destroy()
        super.onDestroy()
    }
}

// Enabling the launcher only offers it in Android's own Home picker. No
// activity becomes the default until the user selects it there.
internal object WebLauncher {
    fun apps(owner: Activity) {
        val pm=owner.packageManager
        val choices=pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)
            .filter { it.activityInfo.exported && it.activityInfo.packageName!=owner.packageName }
            .sortedBy { it.loadLabel(pm).toString().lowercase() }
        val titles=choices.map { it.loadLabel(pm).toString() }.toTypedArray()
        AlertDialog.Builder(owner).setTitle("Open an app").setItems(titles) { _,index ->
            val app=choices[index].activityInfo
            runCatching { owner.startActivity(Intent.makeMainActivity(ComponentName(app.packageName,app.name))) }
        }.setNegativeButton("Cancel",null).show()
    }
    fun home(owner: Activity) {
        val alias=ComponentName(owner.packageName,owner.packageName+".HomeLauncher")
        val pm=owner.packageManager
        val enabled=pm.getComponentEnabledSetting(alias)==PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        val builder=AlertDialog.Builder(owner).setTitle("Android Home")
            .setMessage("Choose your Home app in Android settings. You can switch back there at any time.")
            .setNegativeButton("Cancel",null)
            .setPositiveButton(if(enabled)"Choose Home app" else "Offer Holon") { _,_ ->
                pm.setComponentEnabledSetting(alias,PackageManager.COMPONENT_ENABLED_STATE_ENABLED,PackageManager.DONT_KILL_APP)
                runCatching { owner.startActivity(Intent(Settings.ACTION_HOME_SETTINGS)) }
            }
        if(enabled)builder.setNeutralButton("Remove option") { _,_ ->
            pm.setComponentEnabledSetting(alias,PackageManager.COMPONENT_ENABLED_STATE_DISABLED,PackageManager.DONT_KILL_APP)
        }
        builder.show()
    }
}
