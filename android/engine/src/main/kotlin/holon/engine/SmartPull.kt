package holon.engine

import kotlinx.serialization.json.JsonObject
import java.util.concurrent.atomic.AtomicBoolean

/** The whole quantized file must fit, even when only a few experts run. */
class SmartModel(private val row: JsonObject) {
    val id = row["id"].str()!!
    val file = row["file"].str()!!
    val url = "https://huggingface.co/" + row["repo"].str()!! + "/resolve/" + row["revision"].str()!! + "/" + file
    val bytes = row["bytes"].long()!!
    val digest = row["sha256"].str()!!
    val context = row["context"].int()!!
    val need = bytes + row["overheadMiB"].long()!! * 1048576

    fun fits(host: JsonObject, installed: Boolean): Boolean {
        val ram = host["ram"].long() ?: return false
        val available = host["available"].long() ?: return false
        val disk = host["disk"].long() ?: return false
        return bytes <= ram * 0.6 && ram >= need + maxOf(1536L * 1048576, ram / 4) &&
            available >= need + 384L * 1048576 && disk >= (if (installed) 0 else bytes) + 512L * 1048576
    }

    fun option(installed: Boolean) = row.with("need" to need, "installed" to installed)

    companion object {
        val catalog by lazy {
            parseJson(PageFiles.text("holon-models.json").orEmpty()).arr().orEmpty().map { SmartModel(it.obj()!!) }
        }
    }
}

/** No provider test on an actual chat. Only the local key goes to loopback. */
class SmartPull(private val engine: Engine) {
    private val checking = AtomicBoolean()
    fun request(o: JsonObject): JsonObject {
        if (!engine.platform.unlocked()) throw Refused("Unlock to manage models.")
        val op = o["op"].str()
        val local = engine.platform.localMind() ?: throw Refused("On-device models require the full ARM64 app and Android 9 or newer.")
        val state = local.status()
        val d = state["download"].obj()
        if (op == "cancel") {
            local.cancelDownload()
            return json("message" to "Download stopped.")
        }
        if (d != null && d["active"].bool() == true) {
            if (op != "scan") throw Refused("Finish the current download first.")
            return d.with("runtime" to "This device")
        }
        val host = state["capacity"].obj() ?: throw Refused("Cannot check available memory and storage.")
        val installed = state["models"].arr().orEmpty().associate { it["name"].str() to it["size"].long() }
        val choices = SmartModel.catalog.asReversed().filter { m ->
            (m.file !in installed || installed[m.file] == m.bytes) && m.fits(host, m.file in installed)
        }
        val cfg = engine.config
        val saved = cfg.raw()["smartPull"].obj()
        if (op == "scan") return json("host" to host, "runtime" to "This device", "metered" to state["metered"],
            "choices" to choices.map { it.option(it.file in installed) }, "selected" to saved?.get("id"),
            "error" to (d?.get("error") ?: Skip))
        if (!checking.compareAndSet(false, true)) throw Refused("A model check is in progress.")
        try {
            if (engine.harness.busy()) throw Refused("Finish the active task first.")
            val previous = state["model"].str().orEmpty()
            if (op == "restore" && saved != null) {
                val prior = MindConfig.from(saved["prior"].obj())
                val priorFile = saved["file"].str().orEmpty()
                synchronized(cfg) {
                    if (cfg.raw()["smartPull"].obj() != saved) throw Refused("The deck changed. Check again.")
                    if (!local.restoreChoice(priorFile) && prior.type == "local")
                        throw Refused("The previous on-device model is missing.")
                    try { cfg.mind = prior }
                    catch (e: Exception) { local.restoreChoice(previous); throw e }
                }
                engine.forgetMind()
                if (prior.type != "local") local.stop()
                return json("message" to "Previous connection restored.")
            }
            val m = choices.find { it.id == o["id"].str() } ?: throw Refused("Capacity changed. Check this device again.")
            if (op == "pull" && m.file !in installed) {
                if (state["metered"].bool() == true && o["metered"].bool() != true)
                    throw Refused("Check your metered connection and confirm the download.")
                local.download(m.url)
                return json("active" to true, "name" to m.file, "total" to m.bytes, "done" to 0)
            }
            if (op != "switch" || m.file !in installed) throw Refused("Check the downloaded model first.")
            val before = cfg.mind.toJson()
            val trial = MindConfig("local", "", "local", context = m.context)
            local.testCandidate(m) { base ->
                val reply = Minds.ask(trial, local.key(), "", listOf(Msg("user", "Reply with only the word READY.")),
                    emptyList(), object : Sink {
                        override fun text(piece: String) {}
                        override fun thinking(piece: String) {}
                    }, Abort(), "$base/v1")
                if (!Regex("ready[.!]?", RegexOption.IGNORE_CASE).matches(reply.text.trim()) || reply.calls.isNotEmpty())
                    throw Refused("The model did not pass the reply test.")
                synchronized(cfg) {
                    if (!engine.platform.unlocked() || engine.harness.busy() || cfg.mind.toJson() != before ||
                        local.status()["model"].str().orEmpty() != previous) throw Refused("The deck changed. Test again when idle.")
                    if (!local.choose(m.file)) throw Refused("The model is missing.")
                    try { cfg.useTested(trial, m.id, previous) }
                    catch (e: Exception) { local.restoreChoice(previous); throw e }
                    engine.forgetMind()
                }
            }
            return json("message" to "Test passed. New turns will use the on-device model.")
        } catch (e: Refused) { throw e }
        catch (_: Exception) { throw Refused("Test failed. Your connection is unchanged.") }
        finally { checking.set(false) }
    }
}
