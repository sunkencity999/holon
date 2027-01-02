package org.holon.deck

import android.Manifest
import android.annotation.TargetApi
import android.app.ActivityManager
import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.BatteryManager
import android.os.Bundle
import android.os.Process
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.WebSettings
import holon.engine.Deck
import holon.engine.Files
import holon.engine.Hands
import holon.engine.Listener
import holon.engine.LocalMind
import holon.engine.Notices
import holon.engine.Permission
import holon.engine.Platform
import holon.engine.Renderer
import holon.engine.Secrets
import holon.engine.Tool
import holon.engine.json
import holon.engine.arr
import holon.engine.obj
import holon.engine.parseJson
import holon.engine.pretty
import holon.engine.str
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Calendar
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.security.auth.x500.X500Principal
import kotlin.math.roundToInt

/** What the engine is given on Android: where things are kept, and what this device can do. */
class AndroidPlatform(private val app: Application) : Platform {
    override val dataDir: File = File(app.filesDir, "deck").apply { mkdirs() }

    override val version: String = try {
        app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: ""
    } catch (e: PackageManager.NameNotFoundException) { "" }

    override val secrets: Secrets = SealedKeys(app)

    val stack by lazy { StackChan(app,this) }
    override fun robot() = stack
    private val apps = Apps(app)
    private val device: List<Tool> by lazy { deviceTools(app, this, apps) }
    override fun tools(): List<Tool> = device
    override fun webImageDecoder() = WebImageDecoder::decode

    // The deck's hands and its ear for notifications are always offered to the engine: each says for
    // itself, every time it is asked, whether the person has switched it on.
    private val reach = AndroidHands(app, apps)
    override fun hands(): Hands = reach
    private val ear = AndroidNotices(app)
    override fun notices(): Notices = ear

    private val turns = AtomicInteger()
    override fun turn(session: String, on: Boolean, cancelled: Boolean) {
        stack.cue(if(on)"thinking" else if(cancelled)"revoked" else "done")
        if (on) { if (turns.incrementAndGet() == 1) { DeckHands.turnBegan(); DeckService.heard(app) } }
        else if (turns.decrementAndGet() <= 0) { turns.set(0); DeckHands.turnEnded(cancelled) }
    }

    /** Can the person see what the deck is about to do: is its page in front, or is the screen on and unlocked with the deck able to draw on it? */
    override fun unlocked(): Boolean =
        (app.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isInteractive &&
        !(app.getSystemService(Context.KEYGUARD_SERVICE) as android.app.KeyguardManager).isKeyguardLocked
    override fun watched(): Boolean = unlocked() && (Holon.visible || (DeckHands.canShow && DeckHands.live?.seen() == true))

    override fun supervised() = watched() || DeckService.reviewAvailable(app)
    override fun nativeControl() = !Holon.visible && watched()
    @Volatile var scopedWindow = false
    override fun isolatedPlayerFrames() = scopedWindow
    override fun liveBrowser() = scopedWindow && runCatching { WebActivity.supported() }.getOrDefault(false)
    private val speech: Speech by lazy { Speech(app, this) }
    override fun listener(): Listener = speech

    /**
     * The version of the browser engine this device shows pages with (its "web view"), or 0 when it will not say.
     * On Android 5 and later it is an app of its own, kept up to date apart from the system — where the device still can be.
     */
    val webView: Int by lazy {
        try {
            val says = if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) WebSettings.getDefaultUserAgent(app) else {
                val got = CountDownLatch(1)
                var agent = ""
                Holon.main.post { agent = try { WebSettings.getDefaultUserAgent(app) } catch (e: Exception) { "" }; got.countDown() }
                got.await(8, TimeUnit.SECONDS)
                agent
            }
            Regex("\\bChrome/(\\d+)\\.").find(says)?.groupValues?.get(1)?.toInt() ?: 0
        } catch (e: Exception) { 0 }
    }

    /**
     * Pages built by script are loaded in the device's own browser engine — where that can be done safely.
     * Before Android 7 there is no way to keep a page's background script to the addresses the deck allows, and
     * a web view older than the one the deck's own page needs is too old to be shown the open web: there, pages
     * are read without a browser.
     */
    private val pages: PageRenderer? by lazy {
        if (Build.VERSION.SDK_INT >= 24 && webView >= Deck.FULL_FROM) PageRenderer(app) else null
    }
    override fun renderer(): Renderer? = pages

    /** The model runner, where this build carries one for this device's processor and this Android can run it (9 and later). */
    val local: LlamaMind? by lazy { if (Build.VERSION.SDK_INT >= 28) LlamaMind(app).takeIf { it.present } else null }
    override fun localMind(): LocalMind? = local

    override fun scheduleHeartbeat(enabled: Boolean) = HeartbeatJob.schedule(app,enabled)
    override fun researchReady() {
        DeckService.tell(app, 7722, "Holon Web", "Research complete. Open Tasks to review the result.")
    }
    override fun lifeReady() {
        DeckService.tell(app,7723,"Holon · Living Deck","A sustained change needs your attention. Open Home → Living Deck.")
    }
    private val sensors get() = app.getSystemService(Context.SENSOR_SERVICE) as android.hardware.SensorManager
    private val roomTypes=mapOf(android.hardware.Sensor.TYPE_AMBIENT_TEMPERATURE to "temperature",
        android.hardware.Sensor.TYPE_RELATIVE_HUMIDITY to "humidity",android.hardware.Sensor.TYPE_LIGHT to "light",
        android.hardware.Sensor.TYPE_PRESSURE to "pressure")
    override fun pdfTextAvailable()=Build.VERSION.SDK_INT>=35
    override fun pdfExcerpt(file:java.io.File):String {
        if(Build.VERSION.SDK_INT<35)throw holon.engine.Refused("PDF text unavailable")
        require(file.length() in 1..1048576L)
        return pdfText(file)
    }
    @android.annotation.TargetApi(35)
    private fun pdfText(file:java.io.File):String {
        val descriptor=android.os.ParcelFileDescriptor.open(file,android.os.ParcelFileDescriptor.MODE_READ_ONLY)
        val pdf=try{android.graphics.pdf.PdfRenderer(descriptor)}catch(e:Exception){descriptor.close();throw e}
        return pdf.use {
            val text=StringBuilder()
            for(i in 0 until minOf(pdf.pageCount,5)){
                pdf.openPage(i).use { page ->
                    for(part in page.textContents){
                        text.append(part.text.take(6000-text.length))
                        if(text.length>=6000)break
                        text.append(' ')
                    }
                }
                if(text.length>=6000)break
            }
            text.toString()
        }
    }
    override fun roomVisible()=Holon.visible&&unlocked()
    override fun roomSensors()=roomTypes.filterKeys{sensors.getDefaultSensor(it)!=null}.values.toList()
    override fun readRoom():kotlinx.serialization.json.JsonObject {
        if(!roomVisible())return json()
        val values=java.util.concurrent.ConcurrentHashMap<String,Double>()
        val available=roomTypes.keys.mapNotNull{sensors.getDefaultSensor(it)}
        val ready=java.util.concurrent.CountDownLatch(available.size)
        val listener=object:android.hardware.SensorEventListener{
            override fun onAccuracyChanged(sensor:android.hardware.Sensor?,accuracy:Int){}
            override fun onSensorChanged(event:android.hardware.SensorEvent){
                val key=roomTypes[event.sensor.type]?:return
                val v=event.values.firstOrNull()?.toDouble()?.takeIf{it.isFinite()}?:return
                if(roomVisible()&&values.putIfAbsent(key,v)==null)ready.countDown()
            }
        }
        try{
            for(sensor in available)if(!sensors.registerListener(listener,sensor,android.hardware.SensorManager.SENSOR_DELAY_NORMAL))ready.countDown()
            ready.await(1400,java.util.concurrent.TimeUnit.MILLISECONDS)
        }finally{sensors.unregisterListener(listener)}
        return if(roomVisible())json(*values.map{it.key to it.value}.toTypedArray())else json()
    }
    override fun heartbeatReady() {
        DeckService.tell(app, 7721, "Holon · Heartbeat", "Open Home → Heartbeat to review your deck.")
    }
    override fun batteryPercent(): Int? = (app.getSystemService(Context.BATTERY_SERVICE) as android.os.BatteryManager)
        .getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY).takeIf { it in 0..100 }
    override fun overheating(): Boolean = Build.VERSION.SDK_INT>=29 &&
        (app.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).currentThermalStatus>=android.os.PowerManager.THERMAL_STATUS_SEVERE
    override fun memoryPressure(): Boolean = ActivityManager.MemoryInfo().also {
        (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it)
    }.lowMemory

    private fun composeIntent()=Intent(Intent.ACTION_SENDTO,android.net.Uri.parse("mailto:"))
    override fun mailAvailable():Boolean=composeIntent().resolveActivity(app.packageManager)!=null
    private fun openFromDeck(intent:Intent):Boolean{
        if(!Holon.visible||!unlocked())return false
        return runCatching{app.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));true}.getOrDefault(false)
    }
    override fun openAccounts()=openFromDeck(Intent(Settings.ACTION_SYNC_SETTINGS))
    override fun openStorage()=openFromDeck(Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS))
    override fun openMail(draft:JsonObject):Boolean{
        fun addresses(key:String)=draft[key].arr().orEmpty().mapNotNull{it.str()}.toTypedArray()
        return openFromDeck(composeIntent()
            .putExtra(Intent.EXTRA_EMAIL,addresses("to"))
            .putExtra(Intent.EXTRA_CC,addresses("cc"))
            .putExtra(Intent.EXTRA_BCC,addresses("bcc"))
            .putExtra(Intent.EXTRA_SUBJECT,draft["subject"].str().orEmpty())
            .putExtra(Intent.EXTRA_TEXT,draft["body"].str().orEmpty()))
    }

    override fun systemHealth(): JsonObject {
        val memory = ActivityManager.MemoryInfo().also {
            (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it)
        }
        val battery = app.registerReceiver(null, android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val health = when (battery?.getIntExtra(BatteryManager.EXTRA_HEALTH, 0)) {
            BatteryManager.BATTERY_HEALTH_GOOD -> "good"
            BatteryManager.BATTERY_HEALTH_COLD -> "cold"
            BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheating"
            BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "overvoltage"
            BatteryManager.BATTERY_HEALTH_DEAD, BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "fault"
            else -> "unknown"
        }
        return json("os" to "Android ${Build.VERSION.RELEASE}", "arch" to Build.SUPPORTED_ABIS.firstOrNull(),
            "patch" to (if (Build.VERSION.SDK_INT >= 23) Build.VERSION.SECURITY_PATCH else null),
            "uptime" to android.os.SystemClock.elapsedRealtime()/3600000L,
            "available" to memory.availMem, "total" to memory.totalMem, "network" to network(),
            "battery" to health, "plugged" to battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1),
            "thermal" to if (Build.VERSION.SDK_INT >= 29)
                (app.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).currentThermalStatus else null)
    }

    override fun body(): JsonObject {
        val memory = ActivityManager.MemoryInfo().also { (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
        return json(
            "os" to "Android ${Build.VERSION.RELEASE}",
            "arch" to (Build.SUPPORTED_ABIS.firstOrNull() ?: ""),
            "ram_gb" to (memory.totalMem / 1_073_741_824.0).roundToInt(),
            "cores" to Runtime.getRuntime().availableProcessors(),
            "class" to listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).filter { it.isNotBlank() }.joinToString(" "),
            "net" to network(),
            "webview" to webView,
        )
    }

    /** How this device reaches the world just now, in a word. */
    fun network(): String {
        val cm = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        if (Build.VERSION.SDK_INT < 23) {
            @Suppress("DEPRECATION")
            val now = cm.activeNetworkInfo?.takeIf { it.isConnected } ?: return "offline"
            @Suppress("DEPRECATION")
            return when (now.type) {
                ConnectivityManager.TYPE_VPN -> "vpn"
                ConnectivityManager.TYPE_WIFI -> "wi-fi"
                ConnectivityManager.TYPE_ETHERNET -> "ethernet"
                ConnectivityManager.TYPE_MOBILE -> "mobile data"
                else -> "connected"
            }
        }
        val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) } ?: return "offline"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wi-fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile data"
            else -> "connected"
        }
    }

    // ── what Android lets the deck reach ──

    /** Something Android asks the person about in a dialog of its own. [all]: every one of [android] is needed, not any one. */
    private class Ask(val name: String, val label: String, val why: String, val android: List<String>, val since: Int = 1, val all: Boolean = false)

    private val phone = app.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)

    private val asks = listOf(
        Ask("microphone", "Microphone", "to hear you while you hold the ring or run a voice session", listOf(Manifest.permission.RECORD_AUDIO)),
        Ask("notifications", "Its own notifications", "to tell you an answer is ready, or ask you about a step, when the deck is not on screen",
            listOf("android.permission.POST_NOTIFICATIONS"), since = 33),
        Ask("camera", "Camera", "to preview a photo and let you decide whether to share it with the model", listOf(Manifest.permission.CAMERA)),
        Ask("calendar", "Calendar", "to read what is on your calendar when you ask", listOf(Manifest.permission.READ_CALENDAR)),
        Ask("contacts", "Contacts", "to look up a person's number or address when you ask", listOf(Manifest.permission.READ_CONTACTS)),
        Ask("location", "Location", "to know where you are when you ask",
            listOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)),
    ) + (if (!phone) emptyList() else listOf(
        Ask("texts", "Text messages", "to read your texts, and to send one after showing it to you, when you ask",
            // Android 8.0, and only it, will not send a text for an app that may not also read the phone's state.
            listOf(Manifest.permission.SEND_SMS, Manifest.permission.READ_SMS) + (if (Build.VERSION.SDK_INT == 26) listOf(Manifest.permission.READ_PHONE_STATE) else emptyList()), all = true),
        Ask("calls", "Phone calls", "to place a call after showing you the number, when you ask", listOf(Manifest.permission.CALL_PHONE)),
        Ask("call_history", "Call history", "to tell you who called, and when", listOf(Manifest.permission.READ_CALL_LOG)),
    ))

    /** Does this app hold an Android permission? Before Android 6 everything it names was given when it was installed. */
    private fun holds(permission: String): Boolean = app.checkPermission(permission, Process.myPid(), Process.myUid()) == PackageManager.PERMISSION_GRANTED

    fun granted(name: String): Boolean {
        when (name) {
            WRITE_SETTINGS -> return if (Build.VERSION.SDK_INT >= 23) {
                try { Settings.System.canWrite(app) } catch (_: RuntimeException) { false }
            } else holds(Manifest.permission.WRITE_SETTINGS)
            HANDS -> return DeckHands.live != null && DeckHands.allowed(app)
            NOTICES -> return DeckNotices.allowed(app)
        }
        val ask = asks.firstOrNull { it.name == name } ?: return false
        if (Build.VERSION.SDK_INT < ask.since) return true          // an Android that never asks for this one
        return if (ask.all) ask.android.all { holds(it) } else ask.android.any { holds(it) }
    }

    /** Where Android keeps a switch that an app installed from a file (not a store) is not at first let near. */
    private val restricted = if (Build.VERSION.SDK_INT >= 33)
        " If Android says the setting is restricted: open Apps, then Holon, press the three dots at the top right, choose \"Allow restricted settings\", and come back."
        else ""

    override fun permissions(): List<Permission> {
        val first = asks.take(2).map { Permission(it.name, it.label, it.why, granted(it.name)) }
        val switched = listOf(
            Permission(HANDS, "The deck's hands", "to see what is on the screen and press, type and scroll in your other apps, when you ask it to do something on this device",
                granted(HANDS), how = "settings",
                steps = "Android opens its Accessibility settings. Find Holon there (it may be under \"Installed apps\" or \"Downloaded apps\") and switch it on. If it is already on but disconnected, switch Holon off and back on." + restricted),
            Permission(WRITE_SETTINGS, "Modify system settings",
                "to adjust brightness, screen timeout, auto-rotate, touch feedback and dial-pad tones. You review each change.",
                granted(WRITE_SETTINGS), how = "settings",
                steps = "Allow Holon in Android's Modify system settings, then return and ask again. You can turn access off there at any time."),
            Permission(NOTICES, "Other apps' notifications", "to read what your apps tell you, and to answer or clear it, when you ask",
                granted(NOTICES), how = "settings",
                steps = "Android opens its notification access settings. Switch Holon on there." + restricted),
        )
        return first + switched + asks.drop(2).map { Permission(it.name, it.label, it.why, granted(it.name)) }
    }

    /** Has Android ask, or opens the page of Android's settings where it is switched on. Does not wait: the page looks again. */
    override fun askPermission(name: String): Boolean {
        if (granted(name)) return true
        val window = Holon.activity ?: return false
        when (name) {
            HANDS -> {
                val mine = ComponentName(app, DeckHands::class.java).flattenToString()
                // The two extras are how Android's own settings are told which line to show lit; a settings app that does not know them ignores them.
                val go = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).putExtra(":settings:fragment_args_key", mine)
                    .putExtra(":settings:show_fragment_args", Bundle().apply { putString(":settings:fragment_args_key", mine) })
                Holon.main.post { open(window, go, Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                return false
            }
            WRITE_SETTINGS -> {
                if (Build.VERSION.SDK_INT >= 23) {
                    val all = Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS)
                    val mine = Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.fromParts("package", app.packageName, null))
                    Holon.main.post { open(window, mine, all) }
                }
                return false
            }
            NOTICES -> {
                val all = Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
                val go = if (Build.VERSION.SDK_INT >= 30) Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(app, DeckNotices::class.java).flattenToString()) else all
                Holon.main.post { open(window, go, all) }
                return false
            }
        }
        val ask = asks.firstOrNull { it.name == name } ?: return false
        Holon.main.post { window.ask(ask.name, ask.android) { } }
        return false
    }

    private fun open(window: MainActivity, first: Intent, otherwise: Intent) {
        if (!Holon.visible || !unlocked()) return
        // An OEM can expose only the generic panel or deny launching its app-specific activity.
        fun launch(intent: Intent) = try {
            window.startActivity(intent)
            true
        } catch (_: android.content.ActivityNotFoundException) { false }
          catch (_: SecurityException) { false }
        if (!launch(first) && !launch(otherwise)) {
            android.widget.Toast.makeText(window, "Open special app access in Android Settings.", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    /** Has Android ask, and waits for the answer: for a step that needs it now. */
    fun allow(name: String, waitMs: Long = 45_000): Boolean {
        if (granted(name)) return true
        val ask = asks.firstOrNull { it.name == name } ?: return false
        val window = Holon.activity?.takeIf { Holon.visible } ?: return false
        val answered = CountDownLatch(1)
        Holon.main.post { window.ask(ask.name, ask.android) { answered.countDown() } }
        answered.await(waitMs, TimeUnit.MILLISECONDS)
        return granted(name)
    }

    /** The sentence a step gives when it was not allowed something. */
    fun notAllowed(name: String): String {
        val label = asks.firstOrNull { it.name == name }?.label?.lowercase() ?: name
        return "Error: Android has not let the deck use the $label. The person can allow it under connections, in \"this device\"."
    }

    companion object {
        const val WRITE_SETTINGS = "write_settings"
        const val HANDS = "hands"
        const val NOTICES = "notification_access"
    }
}

/**
 * Keys, sealed. Each is encrypted with a key that Android's keystore holds and
 * never gives out (AES-256-GCM); what is on disk is of no use off this device,
 * or to another app on it.
 *
 * Android 5 has a keystore that holds no such key. There the keystore holds an
 * RSA pair instead, and what is encrypted with it is the AES key the secrets
 * are sealed with: the same promise, by one more step.
 */
class SealedKeys(private val context: Context) : Secrets {
    private val file = File(context.filesDir, "keys.json")
    private val wrapped = File(context.filesDir, "keys.seal")
    /** A device that began on Android 5 keeps its way of sealing if it is later given a newer Android. */
    private val older: Boolean get() = Build.VERSION.SDK_INT < 23 || wrapped.isFile

    private fun seal(): SecretKey = if (older) olderSeal() else newerSeal()

    @Suppress("DEPRECATION")            // the only way Android 5 has of making a pair in its keystore
    private fun olderSeal(): SecretKey {
        val store = KeyStore.getInstance(STORE).apply { load(null) }
        if (!store.containsAlias(OLDER_ALIAS)) {
            val until = Calendar.getInstance().apply { add(Calendar.YEAR, 60) }
            val pair = KeyPairGenerator.getInstance("RSA", STORE)
            pair.initialize(android.security.KeyPairGeneratorSpec.Builder(context).setAlias(OLDER_ALIAS)
                .setSubject(X500Principal("CN=holon deck")).setSerialNumber(BigInteger.ONE)
                .setStartDate(Calendar.getInstance().time).setEndDate(until.time).build())
            pair.generateKeyPair()
            wrapped.delete()            // whatever was wrapped by a pair that is gone is of no use now
        }
        val entry = store.getEntry(OLDER_ALIAS, null) as KeyStore.PrivateKeyEntry
        val rsa = Cipher.getInstance("RSA/ECB/PKCS1Padding")
        if (wrapped.isFile) {
            rsa.init(Cipher.DECRYPT_MODE, entry.privateKey)
            return SecretKeySpec(rsa.doFinal(wrapped.readBytes()), "AES")
        }
        val raw = ByteArray(32).also { SecureRandom().nextBytes(it) }
        rsa.init(Cipher.ENCRYPT_MODE, entry.certificate.publicKey)
        wrapped.writeBytes(rsa.doFinal(raw))
        return SecretKeySpec(raw, "AES")
    }

    @TargetApi(23)
    private fun newerSeal(): SecretKey {
        val store = KeyStore.getInstance(STORE).apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE)
        maker.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build())
        return maker.generateKey()
    }

    private fun all(): Map<String, String> =
        (Files.readJson(file).obj() ?: JsonObject(emptyMap())).mapNotNull { (k, v) -> v.str()?.let { k to it } }.toMap()

    @Synchronized override fun get(name: String): String? {
        val sealed = all()[name] ?: return null
        return try {
            val raw = Base64.decode(sealed, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(FORM)
            cipher.init(Cipher.DECRYPT_MODE, seal(), GCMParameterSpec(128, raw, 0, IV))
            String(cipher.doFinal(raw, IV, raw.size - IV), Charsets.UTF_8)
        } catch (e: Exception) {
            null            // sealed with a key this device no longer has: as good as forgotten
        }
    }

    @Synchronized override fun set(name: String, value: String?) {
        val next = HashMap(all())
        if (value.isNullOrEmpty()) next.remove(name)
        else {
            val cipher = Cipher.getInstance(FORM)
            // A key the keystore holds makes its own starting value; one held here is given a fresh one.
            if (older) cipher.init(Cipher.ENCRYPT_MODE, seal(), GCMParameterSpec(128, ByteArray(IV).also { SecureRandom().nextBytes(it) }))
            else cipher.init(Cipher.ENCRYPT_MODE, seal())
            next[name] = Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        }
        Files.writeText(file, JsonObject(next.mapValues { JsonPrimitive(it.value) }).pretty())
    }

    private companion object {
        const val STORE = "AndroidKeyStore"
        const val ALIAS = "holon.deck.keys"
        const val OLDER_ALIAS = "holon.deck.keys.pair"
        const val FORM = "AES/GCM/NoPadding"
        const val IV = 12
    }
}
