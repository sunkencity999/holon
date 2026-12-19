package org.holon.deck

import android.Manifest
import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import holon.engine.Files
import holon.engine.Listener
import holon.engine.LocalMind
import holon.engine.Permission
import holon.engine.Platform
import holon.engine.Renderer
import holon.engine.Secrets
import holon.engine.Tool
import holon.engine.json
import holon.engine.obj
import holon.engine.parseJson
import holon.engine.pretty
import holon.engine.str
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.math.roundToInt

/** What the engine is given on Android: where things are kept, and what this device can do. */
class AndroidPlatform(private val app: Application) : Platform {
    override val dataDir: File = File(app.filesDir, "deck").apply { mkdirs() }

    override val version: String = try {
        app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: ""
    } catch (e: PackageManager.NameNotFoundException) { "" }

    override val secrets: Secrets = SealedKeys(app)

    private val device: List<Tool> by lazy { deviceTools(app, this) }
    override fun tools(): List<Tool> = device

    private val speech: Speech by lazy { Speech(app, this) }
    override fun listener(): Listener = speech

    private val pages: PageRenderer by lazy { PageRenderer(app) }
    override fun renderer(): Renderer = pages

    /** The model runner, where this build carries one for this device's processor. */
    val local: LlamaMind? by lazy { LlamaMind(app).takeIf { it.present } }
    override fun localMind(): LocalMind? = local

    override fun body(): JsonObject {
        val memory = ActivityManager.MemoryInfo().also { (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
        return json(
            "os" to "Android ${Build.VERSION.RELEASE}",
            "arch" to (Build.SUPPORTED_ABIS.firstOrNull() ?: ""),
            "ram_gb" to (memory.totalMem / 1_073_741_824.0).roundToInt(),
            "cores" to Runtime.getRuntime().availableProcessors(),
            "class" to listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).filter { it.isNotBlank() }.joinToString(" "),
            "net" to network(),
        )
    }

    /** How this device reaches the world just now, in a word. */
    fun network(): String {
        val cm = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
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

    private class Ask(val name: String, val label: String, val why: String, val android: List<String>, val since: Int = 1)

    private val asks = listOf(
        Ask("microphone", "Microphone", "to hear you while you hold the ring", listOf(Manifest.permission.RECORD_AUDIO)),
        Ask("notifications", "Notifications", "to tell you an answer is ready when the deck is not on screen",
            listOf("android.permission.POST_NOTIFICATIONS"), since = 33),
        Ask("calendar", "Calendar", "to read what is on your calendar when you ask", listOf(Manifest.permission.READ_CALENDAR)),
        Ask("contacts", "Contacts", "to look up a person's number or address when you ask", listOf(Manifest.permission.READ_CONTACTS)),
        Ask("location", "Location", "to know where you are when you ask",
            listOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)),
    )

    fun granted(name: String): Boolean {
        val ask = asks.firstOrNull { it.name == name } ?: return false
        if (Build.VERSION.SDK_INT < ask.since) return true          // an Android that never asks for this one
        return ask.android.any { app.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    }

    override fun permissions(): List<Permission> = asks.map { Permission(it.name, it.label, it.why, granted(it.name)) }

    /** Has Android ask. Does not wait: the page looks again. */
    override fun askPermission(name: String): Boolean {
        if (granted(name)) return true
        val ask = asks.firstOrNull { it.name == name } ?: return false
        val window = Holon.activity ?: return false
        Holon.main.post { window.ask(ask.name, ask.android) { } }
        return false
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
}

/**
 * Keys, sealed. Each is encrypted with a key that Android's keystore holds and
 * never gives out (AES-256-GCM); what is on disk is of no use off this device,
 * or to another app on it.
 */
class SealedKeys(context: Context) : Secrets {
    private val file = File(context.filesDir, "keys.json")

    private fun seal(): SecretKey {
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
            cipher.init(Cipher.ENCRYPT_MODE, seal())
            next[name] = Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        }
        Files.writeText(file, JsonObject(next.mapValues { JsonPrimitive(it.value) }).pretty())
    }

    private companion object {
        const val STORE = "AndroidKeyStore"
        const val ALIAS = "holon.deck.keys"
        const val FORM = "AES/GCM/NoPadding"
        const val IV = 12
    }
}
