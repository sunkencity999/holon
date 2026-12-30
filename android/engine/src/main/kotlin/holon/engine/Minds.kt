package holon.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.net.URL

// The mind: whatever answers when the deck thinks. Four ways to reach one, the
// ones PRE knows —
//
//   openai     any server that speaks OpenAI's chat completions: LM Studio,
//              llama.cpp, vLLM, Ollama's /v1, OpenAI, Groq, OpenRouter …
//   azure      the same, at an Azure deployment (api-key header, api-version)
//   anthropic  Anthropic's Messages API
//   ollama     Ollama's own /api/chat, which is the one that lets the caller
//              set the context window
//
// — and a fifth that only a machine able to run a model has:
//
//   local      a model on this device (an OpenAI-style server on loopback)
//
// Each is spoken to directly over HTTP, as PRE's own client does, and each
// answer is streamed: words as they come, thinking apart from words, and the
// steps the mind wants taken.

class MindConfig(
    val type: String,
    val baseUrl: String,
    val model: String,
    val apiVersion: String = "",
    val context: Int? = null,          // the person's own figure for the window, when the server cannot say
    val maxTokens: Int? = null,
) {
    val configured: Boolean get() = type == "local" || (baseUrl.isNotBlank() && model.isNotBlank())

    /** Check syntax only. Private servers and temporarily offline VPNs are valid. */
    fun addressIssue(): String? {
        if (type == "local" || baseUrl.isEmpty()) return null
        if (baseUrl.any { it.isWhitespace() || it.isISOControl() })
            return "Remove spaces or extra text from the model address in Connections."
        val url = try { URL(baseUrl) } catch (_: java.net.MalformedURLException) { null }
        if (url == null || url.protocol !in listOf("http", "https") || url.host.isNullOrBlank() ||
            (url.port != -1 && url.port !in 1..65535))
            return "Check the model address in Connections. Use an HTTP or HTTPS host and a valid port."
        return null
    }

    fun toJson(): JsonObject = json("type" to type, "base_url" to baseUrl, "model" to model,
        "api_version" to (apiVersion.ifBlank { Skip }), "context" to (context ?: Skip), "max_tokens" to (maxTokens ?: Skip))

    companion object {
        val TYPES = listOf("openai", "azure", "anthropic", "ollama", "local")
        val NONE = MindConfig("openai", "", "")

        fun from(o: JsonObject?): MindConfig {
            if (o == null) return NONE
            val type = o["type"].str()?.takeIf { it in TYPES } ?: "openai"
            return MindConfig(type, clean(o["base_url"].str() ?: ""), (o["model"].str() ?: "").trim(), (o["api_version"].str() ?: "").trim(),
                o["context"].int()?.takeIf { it in 1024..4_000_000 }, o["max_tokens"].int()?.takeIf { it in 16..400_000 })
        }

        /** An address as typed, made usable: a scheme where there is none, no trailing slash. */
        fun clean(typed: String): String {
            val trimmed = typed.trim()
            // Preserve a bare scheme for validation instead of treating "https:" as a host.
            if (trimmed.endsWith("://")) return trimmed
            var url = trimmed.trimEnd('/')
            if (url.isEmpty()) return ""
            if (!url.contains("://")) url = (if (LOCALISH.containsMatchIn(url)) "http://" else "https://") + url
            return url
        }
        private val LOCALISH = Regex("^(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|\\[?::1|[^/.:]+(:\\d+)?(/|$)|[^/]+\\.(local|lan|internal|home\\.arpa)\\b)")
    }
}

interface Sink {
    fun text(piece: String)
    fun thinking(piece: String)
}

/** One answer from the mind. */
class Turn(
    val text: String,
    val calls: List<ToolCall>,
    val stop: String,                  // end · tools · length · refusal
    val inTokens: Int? = null,
    val outTokens: Int? = null,
    val tokS: Double? = null,
    val raw: JsonElement? = null,
    val rawOf: String? = null,
    val reasoningTokens: Int? = null,
)

/** The mind could not answer. [overflow]: because what was sent does not fit its window. */
class MindError(message: String, val overflow: Boolean = false) : Exception(message)

class ToolSpec(val name: String, val description: String, val parameters: JsonObject)

object Minds {
    /** Ask the mind for its next answer. Blocks until it is complete, stopped, or failed ([MindError]). */
    fun ask(cfg: MindConfig, key: String?, system: String, messages: List<Msg>, tools: List<ToolSpec>,
            sink: Sink, abort: Abort, baseOverride: String? = null, responseFormat: JsonObject? = null, inference: Inference = Inference()): Turn {
        if (!cfg.configured && baseOverride == null) throw MindError("no mind is wired — choose one on the connections page")
        if (baseOverride == null) cfg.addressIssue()?.let { throw MindError(it) }
        val history = sound(messages)
        try {
            return when (cfg.type) {
                "anthropic" -> anthropic(cfg, key, system, history, tools, sink, abort)
                "ollama" -> ollama(cfg, key, system, history, tools, sink, abort, responseFormat != null, inference)
                else -> openai(cfg, key, system, history, tools, sink, abort, baseOverride,
                    inference = inference, responseFormat = responseFormat?.takeUnless { cfg.type == "azure" })
            }
        } catch (e: HttpError) {
            throw MindError(e.message ?: "the mind did not answer", overflow(e.message ?: ""))
        }
    }

    private fun overflow(said: String): Boolean {
        val s = said.lowercase()
        return (s.contains("context") && (s.contains("exceed") || s.contains("length") || s.contains("window") || s.contains("too long") || s.contains("maximum")))
            || s.contains("prompt is too long") || s.contains("too many tokens") || s.contains("maximum context")
    }

    /**
     * History a server will take: every step the mind asked for has an answer
     * right after it (a turn stopped half-way leaves steps without one), and no
     * answer stands without its step.
     */
    fun sound(messages: List<Msg>): List<Msg> {
        val out = ArrayList<Msg>()
        var i = 0
        while (i < messages.size) {
            val m = messages[i]
            if (m.role == "tool") { i++; continue }                    // an answer with no step before it
            out.add(m); i++
            if (m.role != "assistant" || m.calls.isEmpty()) continue
            val answers = HashMap<String, Msg>()
            while (i < messages.size && messages[i].role == "tool") { messages[i].callId?.let { id -> answers[id] = messages[i] }; i++ }
            for (call in m.calls) {
                out.add(answers[call.id] ?: Msg("tool", "Stopped before this step ran.", callId = call.id, name = call.name, ts = m.ts))
            }
        }
        return out
    }

    // ── OpenAI-style (and Azure, and the model on this device) ──────────

    private fun chatUrl(cfg: MindConfig, baseOverride: String?): String {
        val base = (baseOverride ?: cfg.baseUrl).trimEnd('/')
        if (cfg.type == "azure") {
            val path = if (base.substringBefore('?').endsWith("/chat/completions")) base else "$base/chat/completions"
            return path + (if (path.contains('?')) "&" else "?") + "api-version=" + cfg.apiVersion.ifBlank { "2024-10-21" }
        }
        return "$base/chat/completions"
    }

    fun authHeaders(cfg: MindConfig, key: String?): Map<String, String> = when {
        key.isNullOrBlank() -> emptyMap()
        cfg.type == "azure" -> mapOf("api-key" to key)
        cfg.type == "anthropic" -> mapOf("x-api-key" to key)
        else -> mapOf("Authorization" to "Bearer $key")
    }

    private fun openaiMessages(system: String, messages: List<Msg>): JsonArray {
        val out = ArrayList<JsonElement>()
        if (system.isNotBlank()) out.add(json("role" to "system", "content" to system))
        for (m in messages) out.add(when (m.role) {
            "assistant" -> json("role" to "assistant", "content" to m.content,
                "tool_calls" to (if (m.calls.isEmpty()) Skip else m.calls.map {
                    json("id" to it.id, "type" to "function", "function" to json("name" to it.name, "arguments" to it.args.compact()))
                }))
            "tool" -> json("role" to "tool", "tool_call_id" to (m.callId ?: ""), "content" to m.content)
            else -> json("role" to m.role, "content" to (m.photo?.let {
                listOf(json("type" to "text", "text" to m.content), json("type" to "image_url",
                    "image_url" to json("url" to "data:image/jpeg;base64,$it")))
            } ?: m.content))
        })
        return JsonArray(out)
    }

    private fun openaiTools(tools: List<ToolSpec>) = tools.map {
        json("type" to "function", "function" to json("name" to it.name, "description" to it.description, "parameters" to it.parameters))
    }

    private fun openai(cfg: MindConfig, key: String?, system: String, messages: List<Msg>, tools: List<ToolSpec>,
                       sink: Sink, abort: Abort, baseOverride: String?, usage: Boolean = true,
                       responseFormat: JsonObject? = null, inference: Inference): Turn {
        val body = json(
            "model" to cfg.model, "messages" to openaiMessages(system, messages), "stream" to true,
            "stream_options" to (if (usage) json("include_usage" to true) else Skip),
            "response_format" to (responseFormat ?: Skip),
            "tools" to (if (tools.isEmpty()) Skip else openaiTools(tools)),
            (if (cfg.type=="azure" || Adaptive.restricted(cfg)) "max_completion_tokens" else "max_tokens") to (cfg.maxTokens ?: Skip),
            "temperature" to (inference.temperature?.takeUnless { inference.rejected=="sampling" } ?: Skip),
            "reasoning_effort" to (inference.effort?.takeIf { inference.control=="effort" } ?: Skip),
            "reasoning_budget_tokens" to (inference.budget?.takeIf { inference.control=="budget" && it in 0..65536 && Adaptive.local(cfg) } ?: Skip),
            "chat_template_kwargs" to (inference.template?.takeIf {inference.control!=null&&Adaptive.local(cfg)}?.let{json("enable_thinking" to it)} ?: Skip),
        )
        val text = StringBuilder()
        val split = ThinkSplit(sink, text)
        class Building(var id: String = "", var name: String = "", val args: StringBuilder = StringBuilder())
        val building = sortedMapOf<Int, Building>()
        var stop = "end"; var inTok: Int? = null; var outTok: Int? = null; var rate: Double? = null
        var error: String? = null
        val other = StringBuilder()
        var reasoningTokens: Int? = null
        var first = 0L
        try {
            Http.lines(chatUrl(cfg, baseOverride), authHeaders(cfg, key), body, abort) { line ->
                if (!line.startsWith("data:")) { if (line.isNotBlank() && !line.startsWith("event:") && !line.startsWith(":")) other.append(line); return@lines true }
                val data = line.substring(5).trim()
                if (data == "[DONE]") return@lines false
                val chunk = parseJson(data).obj() ?: return@lines true
                chunk["error"]?.let { error = Http.errorText(chunk.compact()) }
                val choice = chunk["choices"].arr()?.firstOrNull()
                val delta = choice["delta"]
                (delta["reasoning_content"].str() ?: delta["reasoning"].str())?.takeIf { it.isNotEmpty() }?.let { if (first == 0L) first = System.nanoTime(); sink.thinking(it) }
                delta["content"].str()?.takeIf { it.isNotEmpty() }?.let { if (first == 0L) first = System.nanoTime(); split.feed(it) }
                delta["tool_calls"].arr()?.forEach { part ->
                    val b = building.getOrPut(part["index"].int() ?: 0) { Building() }
                    part["id"].str()?.takeIf { it.isNotEmpty() }?.let { b.id = it }
                    part["function"]["name"].str()?.takeIf { it.isNotEmpty() }?.let { b.name = it }
                    (part["function"]["arguments"].str() ?: part["function"]["arguments"].obj()?.compact())?.let { b.args.append(it) }
                }
                when (choice["finish_reason"].str()) { "length" -> stop = "length"; "content_filter" -> stop = "refusal" }
                chunk["usage"].obj()?.let { u -> inTok = u["prompt_tokens"].int() ?: inTok; outTok = u["completion_tokens"].int() ?: outTok
                    reasoningTokens = u["completion_tokens_details"]["reasoning_tokens"].int()?.takeIf { it>=0 } ?: reasoningTokens }
                chunk["timings"]["predicted_per_second"].num()?.let { rate = it }
                true
            }
        } catch (e: HttpError) {
            // A server that does not know "stream_options" says so; everything else it is asked the same way.
            if (!abort.on && first==0L && building.isEmpty() && e.status in listOf(400,422)) {
                val detail=e.message.orEmpty()
                if (usage && "stream_options" in detail) return openai(cfg,key,system,messages,tools,sink,abort,baseOverride,false,responseFormat,inference)
                if (inference.reject(detail)) {
                    return openai(cfg,key,system,messages,tools,sink,abort,baseOverride,usage,responseFormat,inference)
                }
            }
            throw e
        }
        split.end()
        val calls = building.values.filter { it.name.isNotEmpty() }.mapIndexed { i, b -> ToolCall(b.id.ifEmpty { "call_${System.nanoTime().toString(36)}_$i" }, b.name, argsOf(b.args.toString())) }
        if (error == null && text.isEmpty() && calls.isEmpty() && other.isNotEmpty()) error = Http.errorText(other.toString())
        // An error inside a stream that began well: with nothing produced it is the answer; otherwise it is a note under what was.
        if (error != null) {
            if (text.isEmpty() && calls.isEmpty()) throw HttpError(error!!)
            text.append("\n\n*The mind stopped early: ${error}*")
        }
        if (rate == null && outTok != null && first != 0L) {
            val secs = (System.nanoTime() - first) / 1e9
            if (secs > 0.05) rate = outTok!! / secs
        }
        return Turn(text.toString().trim(), calls, if (calls.isNotEmpty()) "tools" else stop, inTok, outTok, rate, reasoningTokens=reasoningTokens)
    }

    /** A step's arguments as the mind wrote them; not JSON → kept aside under "_invalid" for the loop to say so. */
    fun argsOf(written: String): JsonObject {
        if (written.isBlank()) return JsonObject(emptyMap())
        return parseJson(written).obj() ?: json("_invalid" to written.take(2000))
    }

    // ── Ollama's own ────────────────────────────────────────────────────

    private fun ollama(cfg: MindConfig, key: String?, system: String, messages: List<Msg>, tools: List<ToolSpec>, sink: Sink, abort: Abort, direct: Boolean, inference: Inference): Turn {
        val sent = ArrayList<JsonElement>()
        if (system.isNotBlank()) sent.add(json("role" to "system", "content" to system))
        for (m in messages) sent.add(when (m.role) {
            "assistant" -> json("role" to "assistant", "content" to m.content,
                "tool_calls" to (if (m.calls.isEmpty()) Skip else m.calls.map { json("function" to json("name" to it.name, "arguments" to it.args)) }))
            "tool" -> json("role" to "tool", "content" to m.content, "tool_name" to (m.name ?: Skip))
            else -> json("role" to m.role, "content" to m.content, "images" to (m.photo?.let { listOf(it) } ?: Skip))
        })
        val options = LinkedHashMap<String, Any?>()
        cfg.context?.let { options["num_ctx"] = it }
        cfg.maxTokens?.let { options["num_predict"] = it }
        if(inference.rejected!="sampling") inference.temperature?.let { options["temperature"]=it }
        val body = json("model" to cfg.model, "messages" to sent, "stream" to true,
            "think" to (if (direct&&inference.rejected!="reasoning") false else inference.think?.takeIf { inference.control=="think" } ?: Skip),
            "tools" to (if (tools.isEmpty()) Skip else openaiTools(tools)), "options" to (if (options.isEmpty()) Skip else options))
        val text = StringBuilder()
        val split = ThinkSplit(sink, text)
        val calls = ArrayList<ToolCall>()
        var inTok: Int? = null; var outTok: Int? = null; var rate: Double? = null; var stop = "end"
        try { Http.lines(cfg.baseUrl.trimEnd('/') + "/api/chat", authHeaders(cfg, key), body, abort) { line ->
            val chunk = parseJson(line).obj() ?: return@lines true
            chunk["error"].str()?.let { throw HttpError(it) }
            val msg = chunk["message"]
            msg["thinking"].str()?.takeIf { it.isNotEmpty() }?.let { sink.thinking(it) }
            msg["content"].str()?.takeIf { it.isNotEmpty() }?.let { split.feed(it) }
            msg["tool_calls"].arr()?.forEachIndexed { i, c ->
                val name = c["function"]["name"].str() ?: return@forEachIndexed
                val args = c["function"]["arguments"]
                calls.add(ToolCall("call_${System.nanoTime().toString(36)}_$i", name, args.obj() ?: argsOf(args.str() ?: "")))
            }
            if (chunk["done"].bool() == true) {
                inTok = chunk["prompt_eval_count"].int(); outTok = chunk["eval_count"].int()
                val nanos = chunk["eval_duration"].num()
                if (outTok != null && nanos != null && nanos > 0) rate = outTok!! / (nanos / 1e9)
                if (chunk["done_reason"].str() == "length") stop = "length"
                return@lines false
            }
            true
        } } catch (e:HttpError) {
            if(!abort.on && text.isEmpty()&&calls.isEmpty() && e.status in listOf(400,422) && inference.reject(e.message.orEmpty())){
                return ollama(cfg,key,system,messages,tools,sink,abort,false,inference)
            }
            throw e
        }
        split.end()
        return Turn(text.toString().trim(), calls, if (calls.isNotEmpty()) "tools" else stop, inTok, outTok, rate)
    }

    // ── Anthropic ───────────────────────────────────────────────────────

    /** Models whose declined requests Anthropic can hand to another model within the same call. */
    private val WITH_FALLBACK = setOf("claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5")

    private fun anthropicBase(cfg: MindConfig): String = cfg.baseUrl.trimEnd('/').removeSuffix("/v1").ifBlank { "https://api.anthropic.com" }
    private fun firstParty(cfg: MindConfig): Boolean = try { URL(anthropicBase(cfg)).host.lowercase() == "api.anthropic.com" } catch (e: Exception) { false }

    fun anthropicHeaders(cfg: MindConfig, key: String?): Map<String, String> =
        authHeaders(cfg, key) + mapOf("anthropic-version" to cfg.apiVersion.ifBlank { "2023-06-01" })

    /** Blocks written by this same model are sent back as they came; anything else is restated. */
    private fun anthropicMessages(cfg: MindConfig, messages: List<Msg>): JsonArray {
        val mine = "anthropic:" + cfg.model
        val out = ArrayList<JsonObject>()
        fun add(role: String, blocks: List<JsonElement>) {
            if (blocks.isEmpty()) return
            val last = out.lastOrNull()
            if (last != null && last["role"].str() == role) out[out.size - 1] = json("role" to role, "content" to (last["content"].arr()!! + blocks))
            else out.add(json("role" to role, "content" to blocks))
        }
        for (m in messages) when (m.role) {
            "user" -> if (m.content.isNotBlank()) add("user", listOfNotNull(json("type" to "text", "text" to m.content),
                m.photo?.let { json("type" to "image", "source" to json("type" to "base64", "media_type" to "image/jpeg", "data" to it)) }))
            "tool" -> add("user", listOf(json("type" to "tool_result", "tool_use_id" to (m.callId ?: ""), "content" to m.content.ifEmpty { "(no output)" },
                "is_error" to (if (m.failed) true else Skip))))
            "assistant" -> {
                val kept = m.raw.arr()?.takeIf { m.rawOf == mine && it.isNotEmpty() }
                if (kept != null) add("assistant", kept)
                else {
                    val blocks = ArrayList<JsonElement>()
                    if (m.content.isNotBlank()) blocks.add(json("type" to "text", "text" to m.content))
                    for (c in m.calls) blocks.add(json("type" to "tool_use", "id" to c.id, "name" to c.name, "input" to c.args))
                    add("assistant", blocks)
                }
            }
        }
        while (out.isNotEmpty() && out[0]["role"].str() != "user") out.removeAt(0)     // a conversation opens with the person
        return JsonArray(out)
    }

    private fun anthropic(cfg: MindConfig, key: String?, system: String, messages: List<Msg>, tools: List<ToolSpec>, sink: Sink, abort: Abort): Turn {
        val own = firstParty(cfg)
        val fallback = own && cfg.model in WITH_FALLBACK
        val body = json(
            "model" to cfg.model, "max_tokens" to (cfg.maxTokens ?: 16000), "stream" to true,
            "system" to (system.ifBlank { Skip }),
            "messages" to anthropicMessages(cfg, messages),
            "tools" to (if (tools.isEmpty()) Skip else tools.map { json("name" to it.name, "description" to it.description, "input_schema" to it.parameters) }),
            // The same instructions and tools open every request of a conversation: let the server keep them.
            "cache_control" to (if (own) json("type" to "ephemeral") else Skip),
            // A request the model's safeguards decline is tried on another model in the same call.
            "fallbacks" to (if (fallback) "default" else Skip),
        )
        val headers = anthropicHeaders(cfg, key) + (if (fallback) mapOf("anthropic-beta" to "server-side-fallback-2026-07-01") else emptyMap())
        val blocks = sortedMapOf<Int, MutableMap<String, JsonElement>>()
        val partial = HashMap<Int, StringBuilder>()
        val text = StringBuilder()
        var stop = "end"; var inTok: Int? = null; var outTok: Int? = null
        var first = 0L
        Http.lines(anthropicBase(cfg) + "/v1/messages", headers, body, abort) { line ->
            if (!line.startsWith("data:")) return@lines true
            val ev = parseJson(line.substring(5).trim()).obj() ?: return@lines true
            when (ev["type"].str()) {
                "message_start" -> ev["message"]["usage"].obj()?.let { u ->
                    inTok = listOf("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens").sumOf { u[it].int() ?: 0 }
                }
                "content_block_start" -> {
                    val i = ev["index"].int() ?: 0
                    blocks[i] = (ev["content_block"].obj() ?: JsonObject(emptyMap())).toMutableMap()
                }
                "content_block_delta" -> {
                    val i = ev["index"].int() ?: 0
                    val block = blocks.getOrPut(i) { HashMap() }
                    val d = ev["delta"]
                    fun grow(field: String, piece: String) { block[field] = toJson((block[field].str() ?: "") + piece) }
                    when (d["type"].str()) {
                        "text_delta" -> d["text"].str()?.let { if (first == 0L) first = System.nanoTime(); grow("text", it); text.append(it); sink.text(it) }
                        "thinking_delta" -> d["thinking"].str()?.let { if (first == 0L) first = System.nanoTime(); grow("thinking", it); sink.thinking(it) }
                        "signature_delta" -> d["signature"].str()?.let { grow("signature", it) }
                        "input_json_delta" -> d["partial_json"].str()?.let { partial.getOrPut(i) { StringBuilder() }.append(it) }
                    }
                }
                "content_block_stop" -> {
                    val i = ev["index"].int() ?: 0
                    val block = blocks[i]
                    if (block != null && block["type"].str() == "tool_use") block["input"] = argsOf(partial[i]?.toString() ?: "")
                }
                "message_delta" -> {
                    when (ev["delta"]["stop_reason"].str()) {
                        "max_tokens", "model_context_window_exceeded" -> stop = "length"
                        "refusal" -> stop = "refusal"
                    }
                    ev["usage"]["output_tokens"].int()?.let { outTok = it }
                }
                "error" -> throw HttpError(Http.errorText(ev.compact()))
                "message_stop" -> return@lines false
            }
            true
        }
        val raw = JsonArray(blocks.values.map { JsonObject(it) })
        val calls = blocks.values.filter { it["type"].str() == "tool_use" }.map {
            ToolCall(it["id"].str() ?: "", it["name"].str() ?: "", it["input"].obj() ?: JsonObject(emptyMap()))
        }.filter { it.name.isNotEmpty() }
        var rate: Double? = null
        if (outTok != null && first != 0L) { val secs = (System.nanoTime() - first) / 1e9; if (secs > 0.05) rate = outTok!! / secs }
        return Turn(text.toString().trim(), calls, if (stop == "end" && calls.isNotEmpty()) "tools" else stop, inTok, outTok, rate, raw, "anthropic:" + cfg.model)
    }
}

/**
 * Some servers send a model's thinking inside its words, between <think> and
 * </think>. This takes the stream apart again: thinking to one side, words to
 * the other — also when a tag arrives cut in two.
 */
class ThinkSplit(private val sink: Sink, private val words: StringBuilder) {
    private var inside = false
    private var held = ""

    fun feed(piece: String) {
        var rest = held + piece
        held = ""
        while (rest.isNotEmpty()) {
            val tag = if (inside) CLOSE else OPEN
            val at = rest.indexOf(tag)
            if (at >= 0) {
                emit(rest.substring(0, at))
                rest = rest.substring(at + tag.length)
                inside = !inside
                continue
            }
            // The end of this piece may be the start of a tag: hold that much back.
            var keep = 0
            for (n in minOf(tag.length - 1, rest.length) downTo 1) if (tag.startsWith(rest.substring(rest.length - n))) { keep = n; break }
            emit(rest.substring(0, rest.length - keep))
            held = rest.substring(rest.length - keep)
            rest = ""
        }
    }

    fun end() { if (held.isNotEmpty()) { emit(held); held = "" } }

    private fun emit(s: String) {
        if (s.isEmpty()) return
        if (inside) sink.thinking(s) else { words.append(s); sink.text(s) }
    }

    companion object { private const val OPEN = "<think>"; private const val CLOSE = "</think>" }
}
