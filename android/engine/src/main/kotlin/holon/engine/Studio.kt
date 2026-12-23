package holon.engine

import java.io.File
import kotlinx.serialization.json.JsonObject

/** No migration, shared writes or defaults for damaged or unknown versions. */
class Studio(dir: File) {
    private val file = File(dir, "studio-v1.json")
    companion object { const val LIMIT = 2 * 1024 * 1024 }

    private fun validate(value: JsonObject): Long {
        require(value["version"].text() == "1" && value["version"].str() == null)
        require(requireNotNull(value["spaces"].obj()).all { Sessions.valid(it.key) && it.value.obj() != null })
        require(value["rev"].str() == null)
        return requireNotNull(value["rev"].text()?.toLongOrNull()).also { require(it in 0 until Long.MAX_VALUE) }
    }

    @Synchronized fun change(input: JsonObject?): Pair<Int, JsonObject> {
        val current = if (file.exists()) {
            require(file.length() <= LIMIT)
            requireNotNull(parseJson(file.readText()).obj())
        } else json("version" to 1, "rev" to 0, "spaces" to json())
        val rev = validate(current)
        if (input == null) return 200 to current
        if (validate(input) != rev) return 409 to json("error" to "Another window saved changes. Reopen Home before saving.")
        val bytes = input.with("rev" to rev + 1).compact().toByteArray()
        require(bytes.size <= LIMIT)
        val tmp = File.createTempFile("studio", ".tmp", file.parentFile)
        try {
            tmp.outputStream().use { it.write(bytes); it.fd.sync() }
            check(tmp.renameTo(file))
        } finally { tmp.delete() }
        return 200 to json("rev" to rev + 1)
    }
}

// Only an explicit text-only draft can outlive the dashboard. Never resume
// work after process death and never reuse the foreground tool loop.
class Briefs(private val platform: Platform, private val answer: (String, Abort) -> String) {
    private val directory = File(platform.dataDir, "holon-briefs")
    private val idPattern = Regex("[a-f0-9]{32}")
    private val timer = java.util.Timer("holon-briefs", true)
    private var running: String? = null
    private var cancel: (() -> Unit)? = null

    @Synchronized fun close() { cancel?.invoke(); timer.cancel() }

    @Synchronized fun handle(session: String, msg: JsonObject): JsonObject {
        val id = requireNotNull(msg["id"].str()?.takeIf { idPattern.matches(it) })
        val file = File(directory, "$id.json")
        val action = msg["action"].str()
        if (file.isFile) {
            val old = Files.readJson(file)
            require(old["session"].str() == session)
            if (running == id && action == "stop") cancel?.invoke()
            val now = Files.readJson(file)
            return if (now["state"].str() == "running" && running != id) now.with("state" to "interrupted") else now
        }
        require(action == "start")
        if (running != null) throw Refused("One background task is already running.")
        val text = requireNotNull(msg["text"].str()?.takeIf { it.isNotBlank() && it.length <= 8000 })
        val row = json("id" to id, "session" to session, "state" to "running", "at" to System.currentTimeMillis())
        Files.writeText(file, row.compact())
        val abort = Abort()
        fun finish(state: String, output: String = "") = synchronized(this) {
            if (running == id) {
                running = null
                cancel = null
                if (state != "done") abort.fire()
                try {
                    Files.writeText(file, row.with("state" to state, "text" to output.take(16000),
                        "finished" to System.currentTimeMillis()).compact())
                } catch (_: java.io.IOException) { /* interrupted on next read */ }
            }
        }
        running = id
        cancel = { finish("cancelled") }
        val timeout = object : java.util.TimerTask() { override fun run() = finish("timed out") }
        timer.schedule(timeout, 120000)
        kotlin.concurrent.thread(isDaemon = true, name = "holon-draft") {
            try {
                if (!abort.on) {
                    val result = answer(text, abort)
                    if (result.isBlank()) finish("failed") else finish("done", result)
                }
            } catch (_: Exception) { finish("failed") }
            finally { timeout.cancel() }
        }
        return row
    }
}
