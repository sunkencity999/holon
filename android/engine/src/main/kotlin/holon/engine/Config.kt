package holon.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.net.URL

// What the person has set up: which mind, which ears, how careful to be, and
// which tools are switched off. Keys are not here — they are in the
// platform's sealed store, under the names below.

class Config(dir: File) {
    private val file = File(dir, "connections.json")

    @Synchronized fun raw(): JsonObject = Files.readJson(file)

    @Synchronized
    private fun put(name: String, value: Any?) = Files.writeText(file, raw().with(name to value).pretty() + "\n")

    var mind: MindConfig
        get() = MindConfig.from(raw()["mind"].obj())
        @Synchronized set(value) {
            Files.writeText(file, raw().with("mind" to value.toJson(), "smartPull" to Skip).pretty() + "\n")
        }

    @Synchronized fun clearSmartPull() {
        if ("smartPull" in raw()) put("smartPull", Skip)
    }

    @Synchronized fun useTested(value: MindConfig, id: String, previousFile: String) {
        val saved = raw()
        val prior = saved["smartPull"].obj() ?: json("prior" to mind.toJson(), "file" to previousFile)
        Files.writeText(file, saved.with("mind" to value.toJson(), "smartPull" to prior.with("id" to id)).pretty() + "\n")
    }

    /** Speech to text by address: {url, model, name}. Empty url: the device's own ears, if it has them. */
    var ears: JsonObject
        get() = raw()["ears"].obj() ?: JsonObject(emptyMap())
        set(value) = put("ears", value)

    /**
     * risky: ask before a step that reaches outside the deck · always · never ·
     * pause: show such a step for a few seconds and go ahead unless it is stopped
     */
    var confirm: String
        get() = raw()["confirm"].str()?.takeIf { it in CONFIRM } ?: "risky"
        set(value) = put("confirm", value.takeIf { it in CONFIRM } ?: "risky")

    /** How long the deck shows where it is about to press before it does: slow, normal or fast. */
    var pace: String
        get() = raw()["pace"].str()?.takeIf { it in PACE } ?: "normal"
        set(value) = put("pace", value.takeIf { it in PACE } ?: "normal")
    val paceMs: Long get() = PACE[pace] ?: 450L

    var toolsOff: Set<String>
        get() = (raw()["tools_off"].arr() ?: JsonArray(emptyList())).mapNotNull { it.str() }.toSet()
        set(value) = put("tools_off", value.sorted())

    /** What the deck is called when it speaks of itself. */
    var name: String
        get() = raw()["name"].str()?.trim()?.take(40)?.ifBlank { null } ?: "Holon"
        set(value) = put("name", value.trim().take(40))

    companion object {
        val CONFIRM = listOf("risky", "always", "never", "pause")
        val PACE = linkedMapOf("slow" to 1200L, "normal" to 450L, "fast" to 0L)
        const val KEY_MIND = "mind.key"
        const val KEY_EARS = "ears.key"
        const val KEY_SEARCH = "search.brave.key"
    }
}

/** What was found when the mind was last looked for. */
data class MindStatus(
    val reachable: Boolean,
    val served: Boolean,
    val models: List<String>,
    val context: Int,
    val contextFrom: String,        // server · settings · known-model · default
    val error: String = "",
    val at: Long = System.currentTimeMillis(),
    val capabilities: JsonObject? = null,
)

object Probe {
    const val DEFAULT_WINDOW = 32_768

    /** Is the mind there, does it serve the model, and how much can it hold at once? Never throws. */
    fun look(cfg: MindConfig, key: String?, localBase: String? = null): MindStatus {
        if (cfg.type == "local") {
            if (localBase == null) return MindStatus(false, false, emptyList(), cfg.context ?: 4096, if (cfg.context != null) "settings" else "default", "the model on this device is not running")
            val props = Http.getJson("$localBase/props", if (key.isNullOrEmpty()) emptyMap() else mapOf("Authorization" to "Bearer $key"), timeoutMs = 3000)
            val n = props["default_generation_settings"]["n_ctx"].int() ?: props["n_ctx"].int()
            val name = props["model_alias"].str() ?: props["model_path"].str()?.substringAfterLast('/') ?: cfg.model
            return MindStatus(props != null, props != null, listOf(name).filter { it.isNotBlank() }, n ?: cfg.context ?: 4096, if (n != null) "server" else "default",
                if (props == null) "the model on this device did not answer" else "")
        }
        if (!cfg.configured) return MindStatus(false, false, emptyList(), cfg.context ?: DEFAULT_WINDOW, "default", "no mind is wired")
        cfg.addressIssue()?.let {
            return MindStatus(false, false, emptyList(), cfg.context ?: DEFAULT_WINDOW, if (cfg.context != null) "settings" else "default", it)
        }
        return try {
            when (cfg.type) {
                "anthropic" -> anthropic(cfg, key)
                "ollama" -> ollama(cfg, key)
                else -> openai(cfg, key)
            }
        } catch (e: Exception) {
            MindStatus(false, false, emptyList(), cfg.context ?: DEFAULT_WINDOW, if (cfg.context != null) "settings" else "default", e.message ?: "the mind could not be reached")
        }
    }

    /**
     * An OpenAI-style address typed without a path (http://192.168.1.20:1234): that API is nearly always under /v1.
     * The server is asked where it answers; where it does not answer at all, /v1 it is.
     */
    fun settle(cfg: MindConfig, key: String?): MindConfig {
        if (cfg.type != "openai" || cfg.baseUrl.isEmpty()) return cfg
        val path = try { URL(cfg.baseUrl).path } catch (e: Exception) { return cfg }
        if (path.isNotEmpty() && path != "/") return cfg
        val base = cfg.baseUrl.trimEnd('/')
        val auth = Minds.authHeaders(cfg, key)
        fun lists(url: String): Boolean {
            val r = Http.call(url, headers = auth, timeoutMs = 2500)
            val tree = parseJson(r.text())
            return r.ok && (tree["data"].arr() ?: tree.arr()) != null
        }
        val bare = try { !lists("$base/v1/models") && lists("$base/models") } catch (e: Exception) { false }
        return if (bare) cfg else MindConfig(cfg.type, "$base/v1", cfg.model, cfg.apiVersion, cfg.context, cfg.maxTokens)
    }

    private fun origin(base: String): String = try { URL(base).let { it.protocol + "://" + it.authority } } catch (e: Exception) { base }

    private fun window(cfg: MindConfig, fromServer: Int?, known: Int? = null): Pair<Int, String> = when {
        fromServer != null && fromServer >= 512 -> fromServer to "server"
        cfg.context != null -> cfg.context to "settings"
        known != null -> known to "known-model"
        else -> DEFAULT_WINDOW to "default"
    }

    private fun openai(cfg: MindConfig, key: String?): MindStatus {
        val auth = Minds.authHeaders(cfg, key)
        if (cfg.type == "azure") {
            // A deployment has one model and no list to read: it is there if the address answers at all.
            val probe = Http.call(cfg.baseUrl, headers = auth, timeoutMs = 5000)
            val (ctx, from) = window(cfg, null, known(cfg.model))
            return MindStatus(probe.status < 500, probe.status < 500, listOf(cfg.model), ctx, from)
        }
        val list = Http.call(cfg.baseUrl.trimEnd('/') + "/models", headers = auth, timeoutMs = 5000)
        if (list.status == 401 || list.status == 403) return MindStatus(true, false, emptyList(), cfg.context ?: DEFAULT_WINDOW, "default", "the server refused the key (HTTP ${list.status})")
        val data = parseJson(list.text())["data"].arr() ?: parseJson(list.text()).arr()
        val models = data?.mapNotNull { it["id"].str() } ?: emptyList()
        val entry = data?.firstOrNull { it["id"].str() == cfg.model }
        var served: Int? = null
        val base = origin(cfg.baseUrl)
        // Only a loaded instance describes the live window. A training
        // maximum is not a suitable substitute when a server is offline.
        val supported=entry["supported_parameters"].arr()?.mapNotNull { it.str() }
        var caps=json("vision" to (entry["capabilities"]["vision"].bool() ?: Skip),
            "tools" to (entry["capabilities"]["tools"].bool() ?: Skip),
            "sampling" to (supported?.contains("temperature") ?: Skip),
            "effort" to (supported?.contains("reasoning_effort") ?: Skip),
            "budget" to (supported?.contains("reasoning_budget_tokens") ?: Skip),
            "template" to (supported?.let{"chat_template_kwargs" in it && "enable_thinking" in it} ?: Skip))
        if (list.ok && Adaptive.local(cfg)) {
            val rows=Http.getJson("$base/api/v1/models", timeoutMs=1800)["models"].arr()
            val lm=rows?.firstOrNull { m->m["key"].str()==cfg.model ||
                m["loaded_instances"].arr()?.any { it["id"].str()==cfg.model }==true }
            if(lm!=null) {
                val loaded=lm["loaded_instances"].arr().orEmpty()
                val instance=loaded.firstOrNull { it["id"].str()==cfg.model } ?: loaded.singleOrNull()
                served=instance["config"]["context_length"].int()
                val levels=lm["capabilities"]["reasoning"]["allowed_options"].arr().orEmpty()
                    .mapNotNull{it.str()}.filter{it in listOf("low","medium","high","on","off")}.distinct()
                caps=caps.with("vision" to (lm["capabilities"]["vision"].bool() ?: caps["vision"] ?: Skip),
                    "tools" to (lm["capabilities"]["trained_for_tool_use"].bool() ?: caps["tools"] ?: Skip),
                    "sampling" to (caps["sampling"].bool()?:true),"levels" to levels,
                    "effort" to (levels.isNotEmpty()||caps["effort"].bool()==true))
            }
            if(served==null)served=Http.getJson("$base/api/v0/models", auth, 2500)["data"].arr()
                ?.firstOrNull { it["id"].str()==cfg.model }?.get("loaded_context_length").int()
            if(served==null)served=Http.getJson("$base/props", auth, 2500)["default_generation_settings"]["n_ctx"].int()
        }
        if (served == null && entry != null) {
            served = entry["loaded_context_length"].int() ?: entry["context_length"].int() ?: entry["context_window"].int() ?: entry["max_model_len"].int()
            if(!Adaptive.local(cfg) && served==null)served=entry["max_context_length"].int()
        }
        served=served?.takeIf { it in 512..16_777_216 }
        val (ctx, from) = window(cfg, served, known(cfg.model))
        val ok = list.ok
        return MindStatus(ok, ok && (models.isEmpty() || cfg.model in models), models, ctx, from,
            if (!ok) "the server answered HTTP ${list.status}" else if (models.isNotEmpty() && cfg.model !in models) "the server does not serve ${cfg.model}" else "",
            capabilities=caps.takeIf { it.isNotEmpty() })
    }

    private fun ollama(cfg: MindConfig, key: String?): MindStatus {
        val auth = Minds.authHeaders(cfg, key)
        val tags = Http.call(cfg.baseUrl.trimEnd('/') + "/api/tags", headers = auth, timeoutMs = 5000)
        val models = parseJson(tags.text())["models"].arr()?.mapNotNull { it["name"].str() } ?: emptyList()
        val has = models.any { it == cfg.model || it == cfg.model + ":latest" }
        // Ollama runs a model with the window it is asked for; unasked, a small one.
        val (ctx, from) = if (cfg.context != null) cfg.context to "settings" else 4096 to "default"
        val caps=if(tags.ok && has)runCatching {
            val reply=Http.call(cfg.baseUrl.trimEnd('/')+"/api/show","POST",auth+("Content-Type" to "application/json"),
                json("model" to cfg.model).compact().toByteArray(),timeoutMs=2000)
            if(reply.ok)parseJson(reply.text())["capabilities"].arr()?.mapNotNull { it.str() }?.let {
                json("vision" to ("vision" in it),"thinking" to ("thinking" in it),"tools" to ("tools" in it))
            } else null
        }.getOrNull() else null
        return MindStatus(tags.ok, tags.ok && has, models, ctx, from,
            if (!tags.ok) "the server answered HTTP ${tags.status}" else if (!has) "Ollama has no model called ${cfg.model}" else "",capabilities=caps)
    }

    private fun anthropic(cfg: MindConfig, key: String?): MindStatus {
        val base = cfg.baseUrl.trimEnd('/').removeSuffix("/v1").ifBlank { "https://api.anthropic.com" }
        val headers = Minds.anthropicHeaders(cfg, key)
        val list = Http.call("$base/v1/models?limit=100", headers = headers, timeoutMs = 6000)
        if (list.status == 401 || list.status == 403) return MindStatus(true, false, emptyList(), cfg.context ?: 200_000, "default", "Anthropic refused the key (HTTP ${list.status})")
        val models = parseJson(list.text())["data"].arr()?.mapNotNull { it["id"].str() } ?: emptyList()
        val one = Http.getJson("$base/v1/models/${cfg.model}", headers, 4000)
        val served = one["max_input_tokens"].int() ?: one["context_window"].int()
        val (ctx, from) = window(cfg, served, known(cfg.model) ?: 200_000)
        val ok = list.ok
        return MindStatus(ok, ok && (models.isEmpty() || cfg.model in models || one != null), models, ctx, from,
            if (!ok) "the server answered HTTP ${list.status}" else "")
    }

    /** Windows that are public knowledge, for servers that do not state theirs. Unknown: null. */
    fun known(model: String): Int? {
        val m = model.lowercase()
        return when {
            m.startsWith("claude-haiku-4-5") -> 200_000
            m.startsWith("claude-fable-") || m.startsWith("claude-mythos-") || m.startsWith("claude-opus-5") || m.startsWith("claude-sonnet-5")
                || m.startsWith("claude-haiku-5") || m.startsWith("claude-opus-4-6") || m.startsWith("claude-opus-4-7") || m.startsWith("claude-opus-4-8")
                || m.startsWith("claude-sonnet-4-6") -> 1_000_000
            m.startsWith("claude-") -> 200_000
            m.startsWith("gpt-4o") || m.startsWith("gpt-4-turbo") -> 128_000
            m.startsWith("gpt-4.1") -> 1_000_000
            m.startsWith("gpt-5") -> 400_000
            m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4") -> 200_000
            else -> null
        }
    }
}
