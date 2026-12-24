package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.File

// The engine by itself, on a desk: the same page and the same harness as in
// the Android app, with a plain stand-in for the device. It is how the engine
// is tested and driven from a browser without a phone.
//
//   holon-engine [--port N] [--data DIR] [--gate KEY] [--ears "words"]
//
//   --port   the port to serve on (default: any free one)
//   --data   where conversations, memory and settings are kept (default ./holon-data)
//   --gate   require this key as the holon_key cookie, as the app's window carries one
//   --ears   pretend the device can hear, and that it heard these words
//
// It prints one line of JSON, {"port": N}, when it is serving.

class DeskPlatform(
    override val dataDir: File, private val heard: String?,
    private val hands: Hands? = null, private val notices: Notices? = null, private val watching: () -> Boolean = { true },
) : Platform {
    override fun hands(): Hands? = hands
    override fun notices(): Notices? = notices
    override fun watched(): Boolean = watching()
    /** The turns that began and ended, for whoever wants to know. */
    val turns = java.util.concurrent.CopyOnWriteArrayList<String>()
    override fun turn(session: String, on: Boolean, cancelled: Boolean) { turns.add((if (on) "began " else "ended ") + session) }
    override val version = "desk"
    override fun isolatedPlayerFrames() = true // JVM browser harness, no native JS interface
    override fun body(): JsonObject {
        val rt = Runtime.getRuntime()
        return json("os" to System.getProperty("os.name"), "arch" to System.getProperty("os.arch"), "cores" to rt.availableProcessors(),
            "class" to "desk", "net" to "loopback")
    }

    /** Keys in a file of their own. On a desk that is all there is; the app seals them. */
    override val secrets = object : Secrets {
        private val file = File(dataDir, "keys.json")
        @Synchronized override fun get(name: String): String? = Files.readJson(file)[name].str()
        @Synchronized override fun set(name: String, value: String?) {
            Files.writeText(file, Files.readJson(file).with(name to (if (value.isNullOrEmpty()) Skip else value)).pretty() + "\n")
            try { file.setReadable(false, false); file.setReadable(true, true); file.setWritable(false, false); file.setWritable(true, true) } catch (e: Exception) { }
        }
    }

    private val ears: Listener? = heard?.let { words ->
        object : Listener {
            override val name = "stand-in"
            private var open = false
            override fun unavailable(): String? = null
            override fun start() { open = true }
            override fun stop(): String { val was = open; open = false; return if (was) words else "" }
            override fun cancel() { open = false }
        }
    }
    override fun listener(): Listener? = ears
}

fun main(args: Array<String>) {
    var port = 0
    var data = File("holon-data")
    // The key a page must carry. From the environment, so it is on no command line.
    var gate: String? = System.getenv("HOLON_ENGINE_GATE")?.takeIf { it.isNotEmpty() }
    var ears: String? = null
    var i = 0
    while (i < args.size) {
        val value = args.getOrNull(i + 1)
        when (args[i]) {
            "--port" -> port = value?.toIntOrNull() ?: 0
            "--data" -> data = File(value ?: "holon-data")
            "--gate" -> gate = value
            "--ears" -> ears = value
            else -> { System.err.println("holon-engine: unknown argument ${args[i]}"); kotlin.system.exitProcess(2) }
        }
        i += 2
    }
    data.mkdirs()
    val engine = Engine(DeskPlatform(data.absoluteFile, ears), port, gate)
    println(json("port" to engine.port).compact())
    System.out.flush()
    Runtime.getRuntime().addShutdownHook(Thread { engine.stop() })
    Thread.currentThread().join()
}
