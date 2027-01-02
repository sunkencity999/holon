package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CopyOnWriteArrayList

// What the engine needs from the machine it runs on. On Android the app gives
// it all of this; on a desk (the tests, the engine run by itself) a plain
// stand-in does, and most of it is simply absent.

interface Platform {
    fun robot():BodyLink?=null
    /** Where conversations, memory and settings are kept. */
    val dataDir: File

    /** The machine, for the page's readouts: os, arch, ram_gb, cores, class, net, accel. */
    fun body(): JsonObject

    /** A name for this build, shown on the page. */
    val version: String

    /** Keys and other secrets: kept sealed, never sent to the page. */
    val secrets: Secrets

    /** What the deck may do on this machine beyond the engine's own tools. */
    fun tools(): List<Tool> = emptyList()

    /** The machine's own speech recognition, if it has one. */
    fun listener(): Listener? = null

    /** A real browser to load a page in, for pages that are built by script. */
    fun renderer(): Renderer? = null

    /** Bound, orient and flatten a public raster into a JPEG, in memory only. */
    fun webImageDecoder(): ((ByteArray) -> ByteArray?)? = null

    /** A model that runs on this machine, if this machine can run one. */
    fun localMind(): LocalMind? = null

    /** The deck's hands on this machine's screen, where it can be given them. */
    fun hands(): Hands? = null

    /** The machine's notifications, where the deck can be let read them. */
    fun notices(): Notices? = null

    /** A turn began ([on]) or ended in a conversation: for what the machine shows while the deck works. */
    fun turn(session: String, on: Boolean, cancelled: Boolean = false) {}

    /** Can the person see what the deck is about to do, just now? A step is only ever let go ahead unanswered where they can. */
    fun watched(): Boolean = true
    fun supervised(): Boolean = true
    fun nativeControl(): Boolean = false
    /** A normal browser has no privileged JavaScript interface. Native hosts must opt in. */
    fun isolatedPlayerFrames(): Boolean = false
    fun liveBrowser(): Boolean = false
    fun unlocked(): Boolean = true
    fun scheduleHeartbeat(enabled: Boolean) {}
    fun heartbeatReady() {}
    fun lifeReady() {}
    fun pdfTextAvailable():Boolean = false
    fun pdfExcerpt(file:File):String = throw Refused("PDF text unavailable")
    fun roomVisible():Boolean = false
    fun roomSensors():List<String> = emptyList()
    fun readRoom():JsonObject = json()
    fun researchReady() {}
    fun systemHealth(): JsonObject = json()
    fun mailAvailable(): Boolean = false
    fun openMail(draft:JsonObject):Boolean = false
    fun openAccounts():Boolean = false
    fun openStorage():Boolean = false
    fun memoryPressure(): Boolean = false
    fun batteryPercent(): Int? = null
    fun overheating(): Boolean = false

    /** What the person has allowed, and what they could. Empty where nothing is asked. */
    fun permissions(): List<Permission> = emptyList()

    /** Ask for one of [permissions] by name. True when it is granted afterwards. */
    fun askPermission(name: String): Boolean = false
}

interface Secrets {
    fun get(name: String): String?
    fun set(name: String, value: String?)      // null or empty: forget it
    fun has(name: String): Boolean = !get(name).isNullOrEmpty()
}

/**
 * Something the person can let the deck do. [how] is "asked" where the machine asks in a dialog of its own, or
 * "settings" where it is switched on in the machine's settings, with [steps] saying where.
 */
class Permission(val name: String, val label: String, val why: String, val granted: Boolean, val how: String = "asked", val steps: String = "")

/** The device hears; the page only says when to start and stop. */
interface Listener {
    /** Null when it can hear; otherwise the reason it cannot, as a sentence. */
    fun unavailable(): String?
    val name: String

    /** Open the microphone. Throws [Refused] with a sentence when it cannot. */
    fun start()
    fun start(utterance: String) = start()
    val strictOffline: Boolean get() = false
    val hasOnDevice: Boolean get() = false
    fun offline(enabled: Boolean) { throw Refused("On-device recognition unavailable.") }

    /** Close it and give the words (blocking, a few seconds at most). */
    fun stop(): String

    /** Close it and drop what was heard. */
    fun cancel()
}

/** A page as a browser shows it, after its scripts have run. */
interface Renderer {
    /** Only a separate, unsigned browser profile can service a wake question. */
    fun supportsVoice(): Boolean = false
    /** Returns the final address, the title and the readable text. Throws [Refused]. */
    fun render(url: String, allow: (String) -> Boolean, abort: Abort, timeoutMs: Long = 25_000, read: PageRead = PageRead()): Rendered
}

/** A read-only view of a page. Only the search parser needs the raw document. */
data class PageRead(val selector: String = "", val full: Boolean = false, val keepHtml: Boolean = false, val voice: Boolean = false)

class Rendered(val url: String, val title: String, val text: String, val html: String = "")

/** A model on this machine. The engine speaks to it as to any OpenAI-style server. */
interface LocalMind {
    /** What is here: {available, reason, running, model, models:[{name,size}], download:{...}, port}. */
    fun status(): JsonObject

    /**
     * The address to send requests to, starting the model if need be. Throws [Refused].
     * [window]: how much it should hold at once, when the person has said; else what suits the machine.
     */
    fun ensure(window: Int? = null): String

    /** The key its server asks for, when it asks for one: made here, kept here, never shown. */
    fun key(): String? = null

    fun stop()

    /** Fetch a model file by address; progress shows in [status]. */
    fun download(url: String)
    fun cancelDownload()
    fun remove(name: String): Boolean
    fun choose(name: String): Boolean

    /** The prior local selection may have been empty. */
    fun restoreChoice(name: String): Boolean = choose(name)

    /** Check a catalog file without changing the saved selection. */
    fun testCandidate(model: SmartModel, verify: (String) -> Unit) {
        throw Refused("This build cannot test an on-device model.")
    }
}

/** Something was asked for that will not be done; the message is for the person. */
class Refused(message: String) : Exception(message)

/** One switch for everything a turn has in flight: the request to the model, a tool, a wait. */
class Abort {
    private val fired = AtomicBoolean(false)
    private val hooks = CopyOnWriteArrayList<() -> Unit>()
    val on: Boolean get() = fired.get()

    /** Run [hook] when the turn is stopped — at once, if it already was. Returns a way to take it back. */
    fun hook(hook: () -> Unit): () -> Unit {
        hooks.add(hook)
        if (fired.get()) try { hook() } catch (e: Exception) { }
        return { hooks.remove(hook) }
    }

    fun fire() {
        if (!fired.compareAndSet(false, true)) return
        for (hook in hooks) try { hook() } catch (e: Exception) { }
    }

    /** Wait, but not past a stop. True when the full time passed. */
    fun sleep(ms: Long): Boolean {
        val until = System.nanoTime() + ms * 1_000_000
        while (!on) {
            val left = (until - System.nanoTime()) / 1_000_000
            if (left <= 0) return true
            try { Thread.sleep(minOf(left, 50)) } catch (e: InterruptedException) { return false }
        }
        return false
    }
}

/** Files written whole or not at all. */
object Files {
    fun readText(file: File): String? = try { if (file.isFile) file.readText(Charsets.UTF_8) else null } catch (e: Exception) { null }

    fun readJson(file: File): JsonObject = readText(file)?.let { parseJson(it).obj() } ?: JsonObject(emptyMap())

    @Synchronized
    fun writeText(file: File, text: String) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + "." + System.nanoTime() + ".tmp")
        try {
            tmp.writeText(text, Charsets.UTF_8)
            if (!tmp.renameTo(file)) { file.delete(); if (!tmp.renameTo(file)) throw java.io.IOException("could not replace ${file.name}") }
        } finally {
            tmp.delete()
        }
    }
}
