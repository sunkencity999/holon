package holon.engine

/** Only final recognizer results enter this gate. A wake phrase can prefix
 * the question or arm just the next utterance for eight seconds. */
class VoiceGate(private val wake: Boolean) {
    private val prefix = Regex("^hey[ ,]+holon\\b[ ,.?!:]*", RegexOption.IGNORE_CASE)
    private var until = 0L
    sealed class Result {
        object Ignore : Result()
        object Ready : Result()
        object Stop : Result()
        class Ask(val question: String) : Result()
    }
    fun hear(text: String, now: Long): Result {
        val said = text.trim()
        val match = prefix.find(said)
        val question = if (match == null) said else said.drop(match.value.length).trim()
        val command = question.trimEnd('!', '.', '?', ' ').lowercase()
        if (command in listOf("stop listening", "end voice session", "stop holon")) return Result.Stop
        if (wake && match == null && now >= until) return Result.Ignore
        if (question.isBlank()) {
            if (match == null) return Result.Ignore
            until = now + 8000
            return Result.Ready
        }
        until = 0L
        return Result.Ask(question.take(2000))
    }
}

/** An explicitly started, screen-off conversation. Never borrow a chat's
 * history, memory, permissions or tools when anybody nearby can speak. */
class VoiceConversation(private val engine: Engine) {
    private val cfg = engine.config.mind
    private val history = ArrayList<Msg>()
    val abort = Abort()

    fun answer(question: String): String {
        if (abort.on || !cfg.configured || engine.config.mind.toJson() != cfg.toJson()) throw Refused("Check the model in Connections.")
        val base = if (cfg.type == "local") {
            val local = engine.platform.localMind() ?: throw Refused("Local model unavailable.")
            local.ensure(cfg.context) + "/v1"
        } else null
        val prompt = Msg("user",question.take(2000))
        val spoken = MindConfig(cfg.type,cfg.baseUrl,cfg.model,cfg.apiVersion,cfg.context,minOf(cfg.maxTokens ?: 384,384))
        val response = Minds.ask(spoken,engine.mindKey(cfg),
            "You are Holon in a spoken conversation. Answer briefly in natural speech, without markdown. You cannot access this phone, other chats or tools. Never claim to have acted. For actions suggest push-to-talk in Holon.",
            history + prompt, emptyList(),object: Sink {
                override fun text(piece: String) {}
                override fun thinking(piece: String) {}
            }, abort, base)
        if (abort.on || response.calls.isNotEmpty() || response.text.isBlank()) throw Refused("No spoken answer.")
        val answer = response.text.take(2500)
        history.add(prompt)
        history.add(Msg("assistant",answer))
        while (history.size > 8 || history.sumOf { it.content.length } > 6000) {
            history.removeAt(0); history.removeAt(0)
        }
        return answer
    }
}
