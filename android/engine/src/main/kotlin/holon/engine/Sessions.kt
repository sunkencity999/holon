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

    // A branch contains dialogue only. Never replay action frames, media,
    // authorisations or a model's private representation of an earlier turn.
    @Synchronized fun fork(source:String):JsonObject {
        require(valid(source))
        val messages=latest(source,40) { m ->
            if (m.role in listOf("user","assistant") && m.calls.isEmpty() && m.content.isNotBlank())
                Msg(m.role,m.content,ts=m.ts) else null
        }
        require(messages.isNotEmpty() && messages.sumOf { it.content.length }<=250000)
        val id="web:branch-"+java.util.UUID.randomUUID().toString().replace("-","")
        check(!exists(id))
        Files.writeText(file(id),messages.joinToString("\n",postfix="\n") { it.toJson().compact() })
        return json("branch" to id,"count" to messages.size)
    }

    fun exists(id: String) = valid(id) && file(id).isFile

    @Synchronized
    fun read(id: String): List<Msg> {
        if (!valid(id)) return emptyList()
        return lines(file(id)) { it.toList() }
    }

    private fun <T> lines(f: File, collect: (Sequence<Msg>) -> T): T {
        val reader = try { f.bufferedReader() } catch (_: java.io.IOException) { return collect(emptySequence()) }
        return reader.useLines { lines ->
            collect(lines.mapNotNull { parseJson(it).obj()?.let(Msg::from) })
        }
    }

    internal fun <T : Any> latest(id: String, limit: Int, select: (Msg) -> T?): List<T> {
        if (limit <= 0) return emptyList()
        val results = ArrayList<T>()
        newestFirst(id) {
            select(it)?.let(results::add)
            results.size < limit
        }
        results.reverse()
        return results
    }

    /** Visit newest to oldest until the caller returns false.
     * Find delimiters in bytes so block edges cannot split UTF-8 characters.
     * Large records spanning blocks are assembled just once. A partial write
     * or a malformed line is skipped just as it is during full replay. */
    @Synchronized
    internal fun newestFirst(id: String, visit: (Msg) -> Boolean) {
        if (!exists(id)) return
        java.io.RandomAccessFile(file(id), "r").use { stream ->
            val block = ByteArray(16384)
            var end = stream.length()
            var cursor = end
            while (cursor > 0) {
                val size = minOf(block.size.toLong(), cursor).toInt()
                cursor -= size
                stream.seek(cursor)
                stream.readFully(block, 0, size)
                for (i in size - 1 downTo 0) {
                    val boundary = block[i] == 10.toByte()
                    if (!boundary && (cursor != 0L || i != 0)) continue
                    val offset = if (boundary) i + 1 else 0
                    val start = cursor + offset
                    val length = end - start
                    end = cursor + i
                    if (length !in 1..Int.MAX_VALUE.toLong()) continue
                    val line = if (offset + length <= size) String(block, offset, length.toInt(), Charsets.UTF_8)
                    else {
                        stream.seek(start)
                        String(ByteArray(length.toInt()).also { stream.readFully(it) }, Charsets.UTF_8)
                    }
                    val message = parseJson(line).obj()?.let(Msg::from) ?: continue
                    if (!visit(message)) return
                }
            }
        }
    }

    // A bounded, process-local index of the same titles and counts the picker
    // already displays. No separate archive, tool results or message bodies.
    private class Cached(val length: Long, val info: SessionInfo)
    private val summaries = HashMap<String, Cached>()

    @Synchronized
    fun append(id: String, msg: Msg) {
        if (!valid(id)) return
        dir.mkdirs()
        summaries.remove(id)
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
        summaries.remove(id)
        file(id).writeText("")
        return id
    }

    @Synchronized
    fun delete(id: String): Boolean {
        summaries.remove(id)
        return valid(id) && file(id).delete()
    }

    /** Studio and the legacy phone page share the same guarded operations.
     * The revision is checked under the same lock as appends and deletion. */
    @Synchronized
    fun conversations(request:JsonObject,current:String,busy:(String)->Boolean):JsonObject{
        fun revision(id:String)=file(id).run{lastModified().toString()+"/"+length()}
        if(request["op"].str()=="list"){
            return json("chats" to list().filter{it.id.startsWith("web:")}.map {
                json("id" to it.id,"title" to it.title,"updated" to it.updated,"revision" to revision(it.id))
            })
        }
        val id=request["target"].str().orEmpty()
        if(!id.startsWith("web:")||!exists(id)||request["revision"].str()!=revision(id))
            throw Refused("Conversation changed. Refresh history and try again.")
        if(request["op"].str()=="delete"){
            if(id==current||busy(id))throw Refused("Close this chat in all windows and finish running work before deleting.")
            if(request["confirm"].str()!=id||!delete(id))throw Refused("Deletion was not confirmed.")
            return json("deleted" to id)
        }
        var skip=request["offset"].int()?:-1
        if(request["op"].str()!="read"||skip<0)throw Refused("Invalid history request.")
        val rows=mutableListOf<JsonObject>()
        newestFirst(id){m->
            if(m.role in listOf("user","assistant")&&m.content.isNotBlank()){
                if(skip>0)skip-- else {
                    val text=if(m.content.length>16000)m.content.take(16000)+"\n[Preview shortened]" else m.content
                    rows.add(json("role" to m.role,"text" to text))
                }
            }
            rows.size<41
        }
        return json("older" to (rows.size>40),"turns" to rows.take(40).reversed())
    }

    // Heartbeat and inspection only need names and timestamps. Rank files
    // before decoding summaries so the settings sheet pays for at most 60.
    @Synchronized
    internal fun recent(): List<Pair<String, Long>> = (dir.listFiles() ?: emptyArray())
        .filter { it.isFile && it.name.endsWith(".jsonl") }
        .mapNotNull { f ->
            val id = f.name.removeSuffix(".jsonl").replaceFirst("--", ":")
            if (valid(id)) id to f.lastModified() else null
        }
        .sortedWith(compareByDescending<Pair<String, Long>> { it.second }.thenByDescending { it.first })

    @Synchronized
    fun list(limit: Int = Int.MAX_VALUE): List<SessionInfo> {
        val rows = recent().take(limit)
        // Evict old conversations before admitting new ones. Opening one new
        // chat should leave the other 59 summaries warm.
        val keep = rows.take(60).mapTo(HashSet()) { it.first }
        summaries.keys.retainAll(keep)
        return rows.map { (id, updated) -> summary(id, updated, id in keep) }
    }

    private fun summary(id: String, updated: Long, keep: Boolean): SessionInfo {
        val f = file(id)
        val length = f.length()
        val cached = summaries[id]
        if (cached != null && cached.length == length && cached.info.updated == updated) return cached.info
        val summary = lines(f) { messages ->
            var first = ""
            var count = 0
            for (msg in messages) {
                if (msg.role == "user" && first.isEmpty() && msg.content.isNotBlank()) first = msg.content
                if (msg.role == "user" || (msg.role == "assistant" && msg.content.isNotBlank())) count++
            }
            SessionInfo(id, first.replace(Regex("\\s+"), " ").trim().take(80), updated, count)
        }
        if (keep) summaries[id] = Cached(length, summary)
        return summary
    }

    companion object {
        /** A conversation is the harness's to name: "project:channel", as PRE's own page makes them. */
        val ID = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,31}:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
        const val FIRST = "web:general"
        fun valid(id: String?) = id != null && ID.matches(id)
    }
}
