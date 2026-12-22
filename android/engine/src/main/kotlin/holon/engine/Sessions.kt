package holon.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File

// Conversations, one file each, a line per message — the form PRE keeps its
// own in. A conversation is named "project:channel"; the deck's first is
// "web:general", and one started later is "web:general-<when>".

class ToolCall(val id: String, val name: String, val args: JsonObject)

/**
 * One message. [raw] is what the model's server sent, kept for the servers
 * that want their own words back unchanged (Anthropic's thinking and tool
 * blocks); [rawOf] names who it came from, because nobody else can read it.
 */
class Msg(
    val role: String,                  // user · assistant · tool · system
    val content: String,
    val calls: List<ToolCall> = emptyList(),
    val callId: String? = null,        // on a tool message: the call it answers
    val name: String? = null,          // on a tool message: the tool
    val failed: Boolean = false,
    val raw: JsonElement? = null,
    val rawOf: String? = null,
    val ts: Long = System.currentTimeMillis(),
    internal val photo: String? = null, // ephemeral, deliberately omitted by toJson
) {
    fun toJson(): JsonObject = json(
        "role" to role, "content" to content, "ts" to ts,
        "tool_calls" to (if (calls.isEmpty()) Skip else calls.map { json("id" to it.id, "name" to it.name, "arguments" to it.args) }),
        "tool_call_id" to (callId ?: Skip), "name" to (name ?: Skip),
        "failed" to (if (failed) true else Skip),
        "raw" to (raw ?: Skip), "raw_of" to (rawOf ?: Skip),
    )

    companion object {
        fun from(o: JsonObject): Msg? {
            val role = o["role"].str() ?: return null
            if (role !in ROLES) return null
            val calls = (o["tool_calls"].arr() ?: JsonArray(emptyList())).mapNotNull { c ->
                val name = c["name"].str() ?: return@mapNotNull null
                ToolCall(c["id"].str() ?: "", name, c["arguments"].obj() ?: JsonObject(emptyMap()))
            }
            return Msg(role, o["content"].str() ?: "", calls, o["tool_call_id"].str(), o["name"].str(),
                o["failed"].bool() == true, o["raw"], o["raw_of"].str(), o["ts"].long() ?: 0)
        }
        private val ROLES = setOf("user", "assistant", "tool", "system")
    }
}

class SessionInfo(val id: String, val title: String, val updated: Long, val messages: Int)

class Sessions(dir: File) {
    private val dir = File(dir, "sessions")

    init { this.dir.mkdirs() }

    private fun file(id: String) = File(dir, id.replace(":", "--") + ".jsonl")

    fun exists(id: String) = valid(id) && file(id).isFile

    @Synchronized
    fun read(id: String): List<Msg> {
        if (!valid(id)) return emptyList()
        val text = Files.readText(file(id)) ?: return emptyList()
        return text.lineSequence().filter { it.isNotBlank() }.mapNotNull { parseJson(it).obj()?.let(Msg::from) }.toList()
    }

    @Synchronized
    fun append(id: String, msg: Msg) {
        if (!valid(id)) return
        dir.mkdirs()
        file(id).appendText(msg.toJson().compact() + "\n", Charsets.UTF_8)
    }

    /** A conversation of its own: the base name while it is free, else one with the time added. */
    @Synchronized
    fun create(project: String = "web", channel: String = "general"): String {
        var id = "$project:$channel"
        if (file(id).exists()) {
            var stamp = System.currentTimeMillis()
            do { id = "$project:$channel-" + stamp.toString(36); stamp++ } while (file(id).exists())
        }
        dir.mkdirs()
        file(id).writeText("")
        return id
    }

    @Synchronized
    fun delete(id: String): Boolean = valid(id) && file(id).delete()

    @Synchronized
    fun list(): List<SessionInfo> = (dir.listFiles() ?: emptyArray())
        .filter { it.isFile && it.name.endsWith(".jsonl") }
        .mapNotNull { f ->
            val id = f.name.removeSuffix(".jsonl").replaceFirst("--", ":")
            if (!valid(id)) return@mapNotNull null
            val messages = read(id)
            val first = messages.firstOrNull { it.role == "user" && it.content.isNotBlank() }?.content ?: ""
            SessionInfo(id, first.replace(Regex("\\s+"), " ").trim().take(80), f.lastModified(),
                messages.count { it.role == "user" || (it.role == "assistant" && it.content.isNotBlank()) })
        }
        // Two written in the same instant: the one named later (its name carries the time) is the newer.
        .sortedWith(compareByDescending<SessionInfo> { it.updated }.thenByDescending { it.id })

    companion object {
        /** A conversation is the harness's to name: "project:channel", as PRE's own page makes them. */
        val ID = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,31}:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
        const val FIRST = "web:general"
        fun valid(id: String?) = id != null && ID.matches(id)
    }
}
