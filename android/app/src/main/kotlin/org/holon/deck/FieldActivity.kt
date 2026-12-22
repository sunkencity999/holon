package org.holon.deck

import android.app.*
import android.content.*
import android.content.pm.ShortcutInfo
import android.graphics.*
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.*
import android.provider.MediaStore
import android.view.*
import android.widget.*
import holon.engine.FieldLog
import holon.engine.Recovery
import java.io.File
import java.time.Instant
import kotlin.concurrent.thread

/** Private, local-only sheet. A picker result is a destination, never an approval. */
class FieldActivity : Activity() {
    private lateinit var page: LinearLayout
    private lateinit var scroll: ScrollView
    @Volatile private var generation = 0
    private var source: Uri? = null
    private var bytes = (FieldLog.header+"\n").toByteArray()
    private var plan: FieldLog.Preview? = null
    private var archive: Map<String,ByteArray>? = null
    private var photo: Bitmap? = null
    private var pack = "07"
    private var percent = ""
    private var timestamp = ""
    private val prefs by lazy { getSharedPreferences("routines",0) }
    private var projection: Presentation? = null
    private var waitingFor = 0
    private var verified = ""
    private val dp get() = resources.displayMetrics.density
    private val staged get() = File(noBackupFilesDir,"field-preview.csv")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        scroll = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(6,13,25))
            setOnApplyWindowInsetsListener { view, i ->
                @Suppress("DEPRECATION") view.setPadding(i.systemWindowInsetLeft,i.systemWindowInsetTop,i.systemWindowInsetRight,i.systemWindowInsetBottom)
                i
            }
        }
        page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val p = (20*dp).toInt()
            setPadding(p,p,p,p)
        }
        val width = if (resources.configuration.screenWidthDp >= 720) (620*dp).toInt() else ViewGroup.LayoutParams.MATCH_PARENT
        scroll.addView(page,FrameLayout.LayoutParams(width,ViewGroup.LayoutParams.WRAP_CONTENT,Gravity.CENTER_HORIZONTAL))
        setContentView(scroll)
        val shared = intent.data
        val kind = intent.getStringExtra("sheet")
        when {
            state != null -> home("Review reset. Select your inputs again.")
            shared != null -> {
                clear("Shared item")
                val image = intent.type?.startsWith("image/") == true
                note(if (image) "Open a local image for a reading?" else "Inspect this CSV as the source for a copy?")
                action("Open once") { load(shared,image) }
            }
            kind == "field" -> field()
            kind == "restore" -> recovery()
            kind == "reply" -> notice()
            else -> home()
        }
    }
    private fun clear(title: String) {
        page.removeAllViews()
        scroll.scrollTo(0,0)
        note(title,24)
        if (projection?.isShowing==true) {
            val state = when(title) {
                "Verified copy","Export verified." -> "VERIFIED"
                "Apply once","Review one copy","Restore missing files" -> "REVIEW"
                "Verifying source and copy","Restoring" -> "WORKING"
                else -> "LOCAL WORK"
            }
            projection?.setContentView(TextView(this).apply { text = "HOLON  ·  "+state; textSize = 28f; gravity=Gravity.CENTER })
        }
        action("Stop and return to Holon") { stop() }
    }
    private fun stop() {
        generation++
        waitingFor = 0
        plan = null
        Holon.stopTurns()
        finish()
    }
    override fun onDestroy() {
        generation++
        projection?.dismiss()
        super.onDestroy()
    }
    override fun onStop() { projection?.dismiss(); projection=null; super.onStop() }
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_ESCAPE || keyCode == KeyEvent.KEYCODE_BUTTON_B) { stop(); return true }
        return super.onKeyDown(keyCode,event)
    }
    private fun note(s: String, size: Int = 16) = TextView(this).also {
        it.text = s
        it.setTextColor(if(size>16) Color.rgb(87,233,220) else Color.rgb(216,229,245))
        it.textSize = size.toFloat()
        it.setPadding(0,(10*dp).toInt(),0,(10*dp).toInt())
        page.addView(it)
    }
    private fun action(s: String, run: () -> Unit) {
        page.addView(Button(this).apply {
            text = s
            isAllCaps = false
            minHeight = (50*dp).toInt()
            filterTouchesWhenObscured = true
            setOnClickListener {
                if (!Holon.platform.unlocked()) return@setOnClickListener
                try { run() } catch (_: Exception) { note("Unavailable. Check your selection and try again.") }
            }
        })
    }
    private fun input(title: String, value: String): EditText {
        note(title)
        return EditText(this).also {
            it.setText(value)
            it.setTextColor(Color.WHITE)
            it.setSingleLine()
            page.addView(it)
        }
    }
    private fun <T> task(label: String, work: () -> T, success: (T) -> Unit) {
        val id = ++generation
        clear(label)
        thread(name="holon-field") {
            val result = runCatching(work)
            runOnUiThread {
                if (!isFinishing && !isDestroyed && generation == id)
                    result.fold(success) { home("Unverified. Re-select the source and check the destination before retrying.") }
            }
        }
    }
    private fun home(message: String = "") {
        clear("Local work")
        if (message.isNotBlank()) note(message)
        action("Log a reading") { field() }
        action("Draft a reply") { notice() }
        page.addView(CheckBox(this).apply {
            text = "Return to Holon after phone actions"
            setTextColor(Color.rgb(216,229,245))
            textSize = 16f
            minHeight = (50*dp).toInt()
            filterTouchesWhenObscured = true
            isChecked = DeckHands.returnEnabled(context)
            setOnCheckedChangeListener { _, enabled ->
                context.getSharedPreferences("control", MODE_PRIVATE).edit()
                    .putBoolean(DeckHands.RETURN_AFTER_ACTIONS, enabled).apply()
            }
        })
        action("Notification privacy") { privacy() }
        action("Recovery files") { recovery() }
        action("Show redacted status on another display") {
            val d = (getSystemService(DISPLAY_SERVICE) as DisplayManager).getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION).firstOrNull()
            if (d == null) note("No presentation display connected.")
            else {
                projection?.dismiss()
                projection = Presentation(this,d).apply {
                    setContentView(TextView(context).apply { text = "HOLON  ·  LOCAL WORK"; textSize = 28f; gravity = Gravity.CENTER })
                    show()
                }
            }
        }
        if (staged.exists()) {
            action("Inspect retained copy") {
                note(staged.readText().takeLast(1600))
                action("Discard retained copy") { staged.delete(); home() }
            }
        }
        for (type in listOf("field","reply","summary")) {
            val title = prefs.getString(type,null) ?: continue
            val spec = when(type) {
                "field" -> "One CSV · pack and percent · verify source and output"
                "reply" -> "One current notification · draft only · no send"
                else -> "Selected text · paired deck · one receipt"
            }
            note("$title · v1\n$spec\nOn failure stop for a new preview.",18)
            val name = input("Routine name",title)
            action("Rename") { prefs.edit().putString(type,name.text.toString().trim().take(40).ifBlank { title }).apply(); home() }
            action("Rehearse with fresh inputs") {
                when(type) {
                    "field" -> { bytes=(FieldLog.header+"\n").toByteArray(); source=null; percent=""; photo=null; field() }
                    "reply" -> notice()
                    else -> { Holon.activity?.openPair(); finish() }
                }
            }
            if (Build.VERSION.SDK_INT >= 26) action("Pin preview to Home") {
                val manager = getSystemService(android.content.pm.ShortcutManager::class.java)
                val launch = Intent(this,MainActivity::class.java).setAction("org.holon.deck.ROUTINE").putExtra("routine",type)
                val shortcut = ShortcutInfo.Builder(this,"routine-$type").setShortLabel(title).setIntent(launch).build()
                thread(name="holon-pin") {
                    if (!manager.isRequestPinShortcutSupported || !manager.requestPinShortcut(shortcut,null))
                        runOnUiThread { if (!isDestroyed) note("Launcher cannot pin this shortcut.") }
                }
            }
            action("Forget $title") {
                prefs.edit().remove(type).apply()
                if (Build.VERSION.SDK_INT >= 26) getSystemService(android.content.pm.ShortcutManager::class.java).disableShortcuts(listOf("routine-$type"))
                home()
            }
        }
    }
    private fun save(type: String, name: String) {
        action("Save routine · $name") {
            prefs.edit().putString(type,name).apply()
            if (Build.VERSION.SDK_INT >= 26) getSystemService(android.content.pm.ShortcutManager::class.java).enableShortcuts(listOf("routine-$type"))
            home("Saved the steps only. Each run needs fresh inputs.")
        }
    }
    private fun privacy() {
        clear("Notification privacy")
        note("Select an app and current conversation for the assistant. The title must match. Codes and secret notifications are filtered.")
        val policy=getSharedPreferences("notice-scope",0)
        val current=policy.getString("scope",null)
        note(if (current==null) "Current scope · eligible notifications" else "Current scope · "+current.replace("\n"," · "))
        val live=DeckNotices.live
        val items=live?.now()?.filter { DeckNotices.worth(it,this) }.orEmpty()
        for (item in items.take(30)) {
            val n=DeckNotices.notice(item,this)
            if (n.title.isBlank()) continue
            action(n.app+" · "+n.title.take(80)) {
                policy.edit().putString("scope",item.packageName+"\n"+n.title).apply()
                DeckNotices.clearRecent()
                home("Scope saved.")
            }
        }
        action("Block notification content") {
            policy.edit().putString("scope","Blocked").apply()
            DeckNotices.clearRecent()
            home("Content blocked.")
        }
        action("Allow all eligible notifications") {
            policy.edit().remove("scope").apply()
            DeckNotices.clearRecent()
            home("Showing eligible notifications.")
        }
    }
    private fun notice() {
        clear("Draft a reply")
        val list = runCatching { Holon.platform.notices().showing().filter { it.answerable }.take(12) }.getOrDefault(emptyList())
        if (list.isEmpty()) note("No eligible reply. Check notification access in Work.")
        for (n in list) action(n.app+" · "+n.title.take(70)) {
            clear("Reply draft · "+n.app)
            note(n.title+"\n"+n.text.take(500))
            val draft = input("Your reply","")
            action("Check and insert draft into Holon") {
                val now = Holon.platform.notices().showing().firstOrNull { it.key == n.key }
                val answer = draft.text.toString().trim().take(2000)
                if (now == null || now.at != n.at || now.title != n.title || now.text != n.text || !now.answerable || answer.isBlank()) {
                    home("The notice changed or the draft was empty. Select it again.")
                } else {
                    val destination = Holon.activity
                    if (destination == null) note("Return to the deck first.")
                    else destination.insertDraft(answer) { ok ->
                        if (ok && !isDestroyed) {
                            clear("Draft verified · nothing sent")
                            note("Return to Holon to review.")
                            save("reply","Draft a reply")
                        } else note("Save the current composer draft first.")
                    }
                }
            }
        }
    }
    private fun pick(code: Int, type: String, title: String? = null) {
        val ask = Intent(if(title == null) Intent.ACTION_OPEN_DOCUMENT else Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType(type)
        if (title != null) ask.putExtra(Intent.EXTRA_TITLE,title)
        waitingFor = code
        startActivityForResult(ask,code)
    }
    private fun read(uri: Uri) = requireNotNull(contentResolver.openInputStream(uri)).use { Recovery.read(it,FieldLog.limit) }
    private fun load(uri: Uri, image: Boolean) {
        require(uri.scheme == "content")
        if (image) task("Reading image",{
            val raw = requireNotNull(contentResolver.openInputStream(uri)).use { Recovery.read(it,12*1024*1024) }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(raw,0,raw.size,bounds)
            require(bounds.outWidth in 1..20000 && bounds.outHeight in 1..20000)
            bounds.inJustDecodeBounds = false
            while (maxOf(bounds.outWidth,bounds.outHeight)/bounds.inSampleSize.coerceAtLeast(1) > 1600) bounds.inSampleSize = bounds.inSampleSize.coerceAtLeast(1)*2
            requireNotNull(BitmapFactory.decodeByteArray(raw,0,raw.size,bounds))
        }) { photo=it; field() }
        else task("Reading source",{ read(uri) }) { source=uri; bytes=it; field() }
    }
    private fun field() {
        clear("Log a reading")
        note("Local only · UTF-8 CSV\n"+FieldLog.header)
        note(if (source==null) "New log" else "Selected source · "+bytes.size+" bytes")
        if (timestamp.isEmpty()) timestamp = Instant.now().toString().substringBefore('.').removeSuffix("Z")+"Z"
        val time = input("Time with zone",timestamp)
        val id = input("Pack · two digits",pack)
        val level = input("Charge · whole percent",percent)
        fun remember() { timestamp=time.text.toString(); pack=id.text.toString(); percent=level.text.toString() }
        action("Select CSV to copy") { remember(); pick(1,"*/*") }
        action("Choose photo") {
            remember()
            if (Build.VERSION.SDK_INT >= 33) { waitingFor=2; startActivityForResult(Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"),2) }
            else pick(2,"image/*")
        }
        action("Camera preview") {
            remember()
            if (Build.VERSION.SDK_INT >= 23 && !Holon.platform.granted("camera"))
                requestPermissions(arrayOf(android.Manifest.permission.CAMERA), 11)
            else cameraPreview()
        }
        photo?.let { bitmap ->
            note("Drag a tight box around one seven-segment digit at a time. Check each suggested digit.")
            val hint = note("Or type the reading above.")
            page.addView(DigitCrop(this,bitmap) { digit ->
                hint.text = if (digit == null) "Uncertain. Type the reading or crop again." else "Possible digit $digit · verify visually"
                if (digit != null) { level.append(digit.toString()); level.requestFocus() }
            },LinearLayout.LayoutParams(-1,(260*dp).toInt()))
        }
        val feedback = note("")
        action("Preview change") {
            remember()
            try {
                val preview = FieldLog.preview(bytes,timestamp,pack,percent)
                clear("Review one copy")
                note(preview.row+"\n"+preview.prior+" rows kept · 1 added\nSource stays unchanged. Choose a new, empty destination.")
                action("Edit") { field() }
                action("Choose destination") {
                    plan = preview
                    pick(4,"text/csv","pack-readings.csv")
                }
            } catch (e: IllegalArgumentException) { feedback.text=e.message }
        }
    }
    private fun writeCopy(uri: Uri, preview: FieldLog.Preview) {
        val original = source
        val id = generation+1
        task("Verifying source and copy",{
            fun unchanged() = original == null || read(original).contentEquals(preview.source)
            require(uri != original && unchanged())
            require(requireNotNull(contentResolver.openInputStream(uri)).use { it.read() == -1 })
            staged.writeBytes(preview.output)
            require(staged.readBytes().contentEquals(preview.output) && unchanged())
            check(generation == id && Holon.platform.unlocked())
            requireNotNull(contentResolver.openOutputStream(uri,"wt")).use { it.write(preview.output) }
            check(preview.verify(if(original==null) bytes else read(original), read(uri)))
            staged.delete()
            preview.prior
        }) {
            verified = "Pack $pack · $percent% · "+(it+1)+" rows · $it unchanged"
            clear("Verified copy")
            note(verified)
            save("field","Log a reading")
            action("Review this summary for paired PRE") { Holon.activity?.openPair(verified); finish() }
        }
    }
    private fun recovery() {
        clear("Recovery")
        note("Private data in a plain ZIP. Use a trusted, encrypted location. Includes conversations, notes, workspace files and interface settings. Re-enter connections, keys and pairings separately. Models and approvals stay here.")
        action("Preview export") {
            task("Preparing preview",{ Recovery.collect(Holon.platform.dataDir) }) { data ->
                clear("Export preview")
                note(summary(data))
                action("Choose a new private ZIP") { archive=data; pick(5,"application/zip","holon-data.zip") }
            }
        }
        action("Inspect a trusted export") { pick(6,"*/*") }
    }
    private fun summary(data: Map<String,ByteArray>) = data.size.toString()+" files · "+data.values.sumOf { it.size }+" bytes\n"+
        data.keys.take(40).joinToString("\n") + if(data.size>40) "\n…" else ""
    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code,permissions,results)
        if (code == 11 && Holon.platform.granted("camera")) cameraPreview()
    }
    private fun cameraPreview() {
        waitingFor = 3
        try { startActivityForResult(Intent(MediaStore.ACTION_IMAGE_CAPTURE),3) }
        catch (_: RuntimeException) { waitingFor = 0; note("Camera unavailable. Choose a photo instead.") }
    }

    @Deprecated("Platform activity results for Android 5+")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        super.onActivityResult(code,result,data)
        if (code != waitingFor) return
        waitingFor = 0
        if (result != RESULT_OK || data == null) { if(code==4) { plan=null; field() }; return }
        if (code==3) {
            @Suppress("DEPRECATION") val thumbnail = data.extras?.get("data") as? Bitmap
            photo=thumbnail
            field()
            return
        }
        val uri=data.data?.takeIf { it.scheme == "content" } ?: return
        when (code) {
            1,2 -> load(uri,code==2)
            4 -> {
                val current=plan ?: return
                plan=null
                clear("Apply once")
                note(current.row+"\nDestination · "+uri.authority+"\nIf the provider fails, keep one private staged copy for inspection in Local work.")
                action("Write and verify") { writeCopy(uri,current) }
                action("Cancel") { field() }
            }
            5 -> archive?.let { original ->
                archive=null
                task("Checking archive",{
                    require(requireNotNull(contentResolver.openInputStream(uri)).use { it.read()==-1 })
                    check(Holon.platform.unlocked())
                    check(!isFinishing && !isDestroyed)
                    Recovery.write(original,requireNotNull(contentResolver.openOutputStream(uri,"wt")))
                    val resultData=Recovery.unpack(requireNotNull(contentResolver.openInputStream(uri)))
                    check(resultData.keys == original.keys && original.all { (k,v) -> v.contentEquals(resultData[k]) })
                }) { home("Export verified.") }
            }
            6 -> task("Checking archive",{ Recovery.unpack(requireNotNull(contentResolver.openInputStream(uri))) }) { restored ->
                clear("Restore missing files")
                note("Use only your own trusted backup. Existing files are skipped. Restart Holon to refresh settings.\n"+summary(restored))
                action("Restore once") {
                    task("Restoring",{ check(!Holon.busy()); Recovery.restore(Holon.platform.dataDir,restored) }) { home("$it files restored and verified. Existing files kept.") }
                }
            }
        }
    }
}
