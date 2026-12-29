package org.holon.deck

import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.util.Base64
import holon.engine.Files
import holon.engine.Http
import holon.engine.HttpError
import holon.engine.LocalMind
import holon.engine.Refused
import holon.engine.Skip
import holon.engine.SmartModel
import holon.engine.json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.InetAddress
import java.net.URL
import java.net.URLDecoder
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * A mind that runs on this device: llama.cpp's own server, carried inside the
 * app as a program for this processor, speaking the OpenAI-style protocol on
 * 127.0.0.1 to the engine and to nothing else.
 *
 * Models are GGUF files the person fetches (or removes) from the connections
 * page; they live in the app's own storage. The server is started when the
 * mind is first spoken to, and stopped again when it has not been used for a
 * while: a model held in memory is memory the rest of the phone does not have.
 *
 * It answers only requests that carry a key made anew each time the app
 * starts, so another app on the device cannot use the model through it.
 *
 * It runs on the processor alone. That is slow next to a model server on a
 * computer; small models (1 to 4 billion parameters) are what a phone can
 * hold a conversation with.
 */
@android.annotation.TargetApi(28)          // the runner is built for Android 9 and later; the platform makes this only there
class LlamaMind(private val app: Application) : LocalMind {
    private val runner = File(app.applicationInfo.nativeLibraryDir, "libllama-server.so")
    private val dir = File(app.filesDir, "models").apply { mkdirs() }
    private val note = File(dir, "chosen")
    private val key: String = ByteArray(24).also { SecureRandom().nextBytes(it) }
        .let { Base64.encodeToString(it, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING) }

    /** Does this build carry the model runner for this device's processor (and is this an Android it was built for)? */
    val present: Boolean get() = runner.isFile && android.os.Build.VERSION.SDK_INT >= 28

    @Volatile private var process: Process? = null
    @Volatile private var port = 0
    @Volatile private var running = ""
    @Volatile private var window = 0
    @Volatile private var lastUsed = 0L
    @Volatile private var fetch: Fetch? = null
    private val tail = ArrayDeque<String>()            // the runner's last words, for when it will not start
    private val starting = Any()

    override fun key(): String = key

    fun alive(): Boolean = process?.isAlive == true
    fun fetching(): Boolean = fetch?.active == true

    private fun models(): List<File> = (dir.listFiles { f -> f.isFile && f.name.endsWith(".gguf") } ?: emptyArray()).sortedBy { it.name.lowercase() }

    /** Never make a newly downloaded Smart Pull candidate the implicit choice. */
    private fun chosen(): String {
        val all = models()
        val said = Files.readText(note)?.trim().orEmpty()
        return all.firstOrNull { it.name == said }?.name
            ?: all.firstOrNull { f -> SmartModel.catalog.none { it.file == f.name } }?.name.orEmpty()
    }

    private fun memory() = ActivityManager.MemoryInfo().also { (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
    private fun ram(): Long = memory().totalMem

    override fun status(): JsonObject = json(
        "available" to true,
        "running" to alive(),
        "model" to chosen(),
        "models" to models().map { json("name" to it.name, "size" to it.length()) },
        "download" to (fetch?.state() ?: JsonNull),
        "port" to (if (alive()) port else Skip),
        "window" to (if (alive()) window else Skip),
        "metered" to (app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).isActiveNetworkMetered,
        "suggested" to suggested(),
        "memory" to gb(ram()),
        "capacity" to memory().let { json("ram" to it.totalMem, "available" to (if (it.lowMemory) 0L else it.availMem),
            "disk" to dir.usableSpace) },
    )

    // ── running it ──

    override fun ensure(window: Int?): String {
        synchronized(starting) {
            val name = chosen().ifEmpty { throw Refused("no model is on this device yet — fetch one on the connections page") }
            val model = File(dir, name)
            val want = (window ?: if (ram() >= 7_500_000_000L) 8192 else 4096).coerceIn(2048, 32_768)
            process?.let { if (it.isAlive && running == name && this.window == want) { lastUsed = System.currentTimeMillis(); return base() } }
            if (android.os.Build.VERSION.SDK_INT >= 29 &&
                (app.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).currentThermalStatus >= android.os.PowerManager.THERMAL_STATUS_SEVERE)
                throw Refused("Let the device cool down before starting a model.")
            val info = ActivityManager.MemoryInfo()
            (app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
            if (info.lowMemory) throw Refused("Memory is low. Use saved notes or a smaller model.")
            stop()
            val total = ram()
            if (model.length() > total * 0.6) throw Refused("${name} (${gb(model.length())}) is more than this device's memory (${gb(total)}) can hold alongside everything else. A smaller model will run")
            return start(model, want)
        }
    }

    private fun base() = "http://127.0.0.1:$port"

    private fun start(model: File, want: Int): String {
        val at = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val command = listOf(
            runner.path, "-m", model.path,
            "--host", "127.0.0.1", "--port", at.toString(),
            "-c", want.toString(), "-np", "1", "-t", threads().toString(),
            // No chat page of its own, no window onto what it is thinking for whoever asks,
            // and no store of earlier prompts held in memory a phone does not have to spare.
            "--no-ui", "--no-slots", "--cache-ram", "0", "--ctx-checkpoints", "4",
            // A model that can think before it answers is asked not to: on a phone's processor
            // that thinking is a minute of waiting before the first word.
            "--reasoning", "off",
        )
        val builder = ProcessBuilder(command).redirectErrorStream(true).directory(app.cacheDir)
        builder.environment().apply {
            put("LD_LIBRARY_PATH", app.applicationInfo.nativeLibraryDir)
            put("LLAMA_API_KEY", key)                   // by environment, so it is on no command line
            put("HOME", app.cacheDir.path)
            put("TMPDIR", app.cacheDir.path)
        }
        synchronized(tail) { tail.clear() }
        val p = try { builder.start() } catch (e: Exception) { throw Refused("the model runner could not be started (${e.message ?: e.javaClass.simpleName})") }
        process = p; port = at
        thread(name = "holon-llama-out", isDaemon = true) {
            try {
                p.inputStream.bufferedReader().forEachLine { line -> synchronized(tail) { tail.addLast(line.take(300)); while (tail.size > 60) tail.removeFirst() } }
            } catch (e: Exception) { }
        }
        // A model is read from storage before the server answers: seconds for a small one, a minute for a large one.
        val until = System.currentTimeMillis() + 240_000
        while (System.currentTimeMillis() < until) {
            if (process !== p) throw Refused("the model was stopped while it was starting")
            if (!p.isAlive) { process = null; throw Refused("the model could not be started: ${lastWords()}") }
            val up = try { Http.call("${base()}/health", timeoutMs = 2000).status == 200 } catch (e: HttpError) { false }
            if (up) {
                running = model.name; window = want; lastUsed = System.currentTimeMillis()
                return base()
            }
            try { Thread.sleep(300) } catch (e: InterruptedException) { break }
        }
        stop()
        throw Refused("the model took too long to start")
    }

    private fun lastWords(): String {
        val lines = synchronized(tail) { tail.toList() }
        val said = lines.lastOrNull { Regex("error|failed|unable|cannot|not enough", RegexOption.IGNORE_CASE).containsMatchIn(it) } ?: lines.lastOrNull { it.isNotBlank() }
        return said?.trim()?.take(200) ?: "it ended without saying why (this device may not have the memory for it)"
    }

    override fun stop() {
        val p = process ?: return
        process = null
        running = ""
        p.destroy()
        thread(name = "holon-llama-end", isDaemon = true) {
            try { if (!p.waitFor(3, TimeUnit.SECONDS)) p.destroyForcibly() } catch (e: Exception) { }
        }
    }

    /** Called every few seconds while the deck is kept going: a model nobody is using is put away. */
    fun rest(busy: Boolean, visible: Boolean) {
        val now = System.currentTimeMillis()
        if (busy) { lastUsed = now; return }
        if (alive() && now - lastUsed > (if (visible) 15 else 3) * 60_000L) stop()
    }

    /** As many threads as the device has fast cores: the slow ones only hold the fast ones back. */
    private fun threads(): Int {
        val cores = Runtime.getRuntime().availableProcessors()
        val speeds = (0 until cores).mapNotNull { Files.readText(File("/sys/devices/system/cpu/cpu$it/cpufreq/cpuinfo_max_freq"))?.trim()?.toLongOrNull() }
        val top = speeds.maxOrNull() ?: 0
        val fast = if (speeds.size == cores && top > 0) speeds.count { it >= top * 0.7 } else 0
        return (if (fast >= 2) fast else cores / 2).coerceIn(2, 6).coerceAtMost(maxOf(cores, 1))
    }

    // ── the models on this device ──

    override fun testCandidate(model: SmartModel, verify: (String) -> Unit) {
        synchronized(starting) {
            val candidate = File(dir, model.file)
            if (fetching() || !candidate.isFile || candidate.length() != model.bytes ||
                holon.engine.Recovery.digest(candidate.inputStream()) != model.digest)
                throw Refused("The downloaded model could not be verified.")
            if (memory().lowMemory) throw Refused("Memory is low. Close other apps first.")
            if (android.os.Build.VERSION.SDK_INT >= 29 &&
                (app.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).currentThermalStatus >= android.os.PowerManager.THERMAL_STATUS_SEVERE)
                throw Refused("Let the device cool before testing a model.")
            // Only one model fits in this runner. Leave the old choice on
            // disk until the candidate answers. On failure it can start again.
            stop()
            try { verify(start(candidate, model.context)) }
            catch (e: Exception) { stop(); throw e }
        }
    }

    override fun choose(name: String): Boolean {
        if (models().none { it.name == name }) return false
        Files.writeText(note, name)
        if (running.isNotEmpty() && running != name) stop()
        return true
    }

    override fun restoreChoice(name: String): Boolean {
        if (name.isNotEmpty()) return choose(name)
        Files.writeText(note, "")
        stop()
        return true
    }

    override fun remove(name: String): Boolean {
        val file = models().firstOrNull { it.name == name } ?: return false
        if (running == name) stop()
        return file.delete()
    }

    override fun download(url: String) {
        val name = nameIn(url) ?: throw Refused("a model file's address ends in .gguf")
        synchronized(this) {
            if (fetch?.active == true) throw Refused("a model is already being fetched")
            val smart = SmartModel.catalog.find { it.url == url }
            if (smart != null && File(dir, name).exists()) throw Refused("That model file already exists.")
            if (url !in DIGESTS && File(dir,name).exists())
                throw Refused("An unverified download cannot replace an installed model. Choose another filename.")
            val need=smart?.bytes ?: OFFERS.firstOrNull { it.url == url }?.bytes
            if (need!=null && need-File(dir,"$name.part").length()+300000000 > dir.usableSpace)
                throw Refused("Free more storage before downloading this model.")
            // What an earlier fetch of another file left unfinished is not kept for ever.
            if (smart == null) dir.listFiles { f -> f.name.endsWith(".part") && f.name != "$name.part" }?.forEach { it.delete() }
            fetch = Fetch(url, name).also { it.begin() }
        }
    }

    override fun cancelDownload() { fetch?.cancel() }

    private fun nameIn(url: String): String? {
        val last = try { URLDecoder.decode(URL(url).path.substringAfterLast('/'), "UTF-8") } catch (e: Exception) { return null }
        val clean = last.replace(Regex("[^A-Za-z0-9._-]"), "_").trimStart('.')
        return clean.takeIf { it.lowercase().endsWith(".gguf") && it.length in 6..160 }
    }

    /** One model file on its way down. It can be stopped, and taken up again from where it broke off. */
    private inner class Fetch(private val url: String, private val name: String) {
        @Volatile var active = true
        @Volatile private var done = 0L
        @Volatile private var total = 0L
        @Volatile private var error: String? = null
        @Volatile private var stopped = false
        @Volatile private var conn: HttpURLConnection? = null
        private val part = File(dir, "$name.part")

        fun state(): JsonObject = json("active" to active, "name" to name, "done" to done, "total" to total, "error" to (error ?: Skip))

        fun begin() {
            thread(name = "holon-model-fetch", isDaemon = true) {
                try {
                    run()
                } catch (e: Refused) {
                    error = e.message
                } catch (e: Exception) {
                    if (!stopped) error = "the connection broke (${e.message ?: e.javaClass.simpleName}). Fetch the same address again to go on from where it stopped"
                } finally {
                    conn?.disconnect()
                    if (stopped) part.delete()
                    active = false
                }
            }
        }

        fun cancel() {
            stopped = true
            try { conn?.disconnect() } catch (e: Exception) { }
        }

        private fun run() {
            var have = if (part.isFile) part.length() else 0L
            done = have
            var at = url
            var c: HttpURLConnection
            var hops = 0
            while (true) {
                if (!at.startsWith("https://")) throw Refused("the address led somewhere that is not https")
                c = URL(at).openConnection() as HttpURLConnection
                conn = c
                c.instanceFollowRedirects = false
                c.connectTimeout = 20_000
                c.readTimeout = 60_000
                c.setRequestProperty("User-Agent", "holon-deck")
                c.setRequestProperty("Accept-Encoding", "identity")
                if (have > 0) c.setRequestProperty("Range", "bytes=$have-")
                val status = c.responseCode
                if (status in 301..308 && status != 304) {
                    val to = c.getHeaderField("Location") ?: throw Refused("the site sent the deck nowhere")
                    c.disconnect()
                    if (++hops > 8) throw Refused("the address kept leading elsewhere")
                    at = URL(URL(at), to).toString()
                    continue
                }
                when (status) {
                    200 -> { have = 0 }                                  // the site sends the whole file, from its start
                    206 -> { }
                    416 -> { finish(); return }                          // nothing left to send: the file was whole already
                    401, 403 -> throw Refused("the site wants a sign-in or an agreement for this file (HTTP $status)")
                    404 -> throw Refused("no file is at that address (HTTP 404)")
                    else -> throw Refused("the site answered HTTP $status")
                }
                break
            }
            val coming = c.contentLengthLong
            total = if (coming > 0) have + coming else 0
            val free = dir.usableSpace
            if (coming > 0 && coming + 300_000_000L > free) throw Refused("this needs ${gb(coming)} of storage and ${gb(free)} is free")
            val expected = SmartModel.catalog.find { it.url == url }?.bytes
            if (expected != null && total > 0 && total != expected) {
                part.delete()
                throw Refused("The file size differs from the catalog. Check again.")
            }
            FileOutputStream(part, have > 0).use { out ->
                c.inputStream.use { input ->
                    val buf = ByteArray(1 shl 16)
                    var count = have
                    while (!stopped) {
                        val n = input.read(buf)
                        if (n < 0) break
                        if (expected != null && count + n > expected) {
                            part.delete()
                            throw Refused("The model exceeded its expected size.")
                        }
                        out.write(buf, 0, n)
                        count += n
                        done = count
                    }
                }
            }
            if (stopped) return
            if (total > 0 && part.length() < total) throw java.io.IOException("it ended early")
            finish()
        }

        /** What came is checked for being a model at all, and only then given its name. */
        private fun finish() {
            val magic = ByteArray(4)
            val read = RandomAccessFile(part, "r").use { it.read(magic) }
            if (read != 4 || String(magic, Charsets.US_ASCII) != "GGUF") {
                part.delete()
                throw Refused("what is at that address is not a GGUF model file")
            }
            val file = File(dir, name)
            val smart = SmartModel.catalog.find { it.url == url }
            val trusted = smart?.digest ?: DIGESTS[url]
            if (trusted != null && holon.engine.Recovery.digest(part.inputStream()) != trusted) {
                part.delete()
                throw Refused("Model checksum mismatch. The existing model is unchanged.")
            }
            if (stopped) return
            if (smart != null && file.exists()) throw Refused("The existing model was kept.")
            val prior = chosen()
            if (running == name) stop()
            if (!part.renameTo(file)) throw Refused("the model could not be put in place")
            done = file.length(); total = file.length()
            if (Files.readText(note).isNullOrBlank() && (smart == null || prior.isNotBlank()))
                Files.writeText(note, if (smart == null) name else prior)
        }
    }

    // ── models worth fetching ──

    private class Offer(val name: String, val url: String, val bytes: Long, val about: String)

    /** Open models that fit this device's memory, smallest first. Only named; nothing is fetched until the person asks. */
    private fun suggested(): List<JsonObject> {
        val total = ram()
        return OFFERS.filter { it.bytes * 1.5 + 1_500_000_000L < total }.map { json("name" to it.name, "url" to it.url, "size" to gb(it.bytes), "about" to it.about) }
    }

    private fun gb(bytes: Long): String = if (bytes >= 1_000_000_000L) "%.1f GB".format(Locale.ENGLISH, bytes / 1e9) else "%.0f MB".format(Locale.ENGLISH, bytes / 1e6)

    private companion object {
        // One open family (Apache 2.0), from its maker's own pages; each address was asked for and
        // answered when this was written. The smallest is for trying it out, not for relying on.
        private const val QWEN = "https://huggingface.co/Qwen"
        private val DIGESTS = mapOf(
            "$QWEN/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf" to "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031",
            "$QWEN/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf" to "061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a",
            "$QWEN/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf" to "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5",
            "$QWEN/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf" to "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785"
        )
        val OFFERS: List<Offer> = listOf(
            Offer("Qwen3 0.6B", "$QWEN/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf", 639_446_688L,
                "The smallest: quick on any phone, good for a short answer, easily confused by tools."),
            Offer("Qwen3 1.7B", "$QWEN/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf", 1_834_426_016L,
                "A small model that holds a conversation and can use a tool or two."),
            Offer("Qwen3 4B", "$QWEN/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf", 2_497_280_256L,
                "The most able of these that a phone runs at a bearable pace. Wants 8 GB of memory."),
            Offer("Qwen3 8B", "$QWEN/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf", 5_027_783_488L,
                "For a tablet or a phone with 12 GB of memory or more. Slow, and the best of these."),
        )
    }
}
