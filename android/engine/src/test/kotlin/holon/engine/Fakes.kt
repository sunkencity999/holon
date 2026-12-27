package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.WebSocket
import java.nio.file.Files as NioFiles
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

// Stand-ins for the tests: a model server that says what it is told to say and
// keeps what it was sent, a window on the deck's socket, and a device.

/** What the stand-in server gives for one request: a status, and the lines of the answer, each after a pause. */
class Answer(val lines: List<String>, val status: Int = 200, val pauseMs: Long = 0, val type: String = "text/event-stream",
             val beforeSend: () -> Unit = {})

class FakeServer : AutoCloseable {
    private val listener = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val port: Int get() = listener.localPort
    val url: String get() = "http://127.0.0.1:$port"

    /** Every request received: "METHOD /path" and the body. */
    class Got(val method: String, val path: String, val body: String, val headers: Map<String, String>) { val json: JsonObject? get() = parseJson(body).obj() }
    val got = CopyOnWriteArrayList<Got>()

    /** Answers by path, given in order; the last is repeated. Saying more after all were given starts over with those. */
    private class Lines(val answers: MutableList<Answer> = ArrayList(), var next: Int = 0)
    private val script = HashMap<String, Lines>()
    val fixed = HashMap<String, Answer>()

    @Synchronized fun say(path: String, vararg answers: Answer) {
        val lines = script.getOrPut(path) { Lines() }
        if (lines.next >= lines.answers.size) { lines.answers.clear(); lines.next = 0 }
        lines.answers.addAll(answers)
    }
    @Synchronized private fun next(path: String): Answer? {
        val lines = script[path] ?: return null
        if (lines.answers.isEmpty()) return null
        return lines.answers[minOf(lines.next++, lines.answers.size - 1)]
    }
    fun always(path: String, body: String, status: Int = 200, type: String = "application/json") { fixed[path] = Answer(listOf(body), status, 0, type) }
    fun posts(path: String) = got.filter { it.method == "POST" && it.path.substringBefore('?') == path }

    init {
        thread(isDaemon = true) {
            while (!listener.isClosed) {
                val s = try { listener.accept() } catch (e: Exception) { break }
                thread(isDaemon = true) { try { serve(s) } catch (e: Exception) { } finally { try { s.close() } catch (e: Exception) { } } }
            }
        }
    }

    private fun serve(s: Socket) {
        val input = s.getInputStream().buffered()
        val head = ByteArrayOutputStream()
        while (!head.toString("ISO-8859-1").endsWith("\r\n\r\n")) { val b = input.read(); if (b < 0) return; head.write(b) }
        val lines = head.toString("ISO-8859-1").split("\r\n")
        val (method, target) = lines[0].split(' ')
        val headers = lines.drop(1).filter { it.contains(':') }.associate { it.substringBefore(':').trim().lowercase() to it.substringAfter(':').trim() }
        val body = ByteArray(headers["content-length"]?.toIntOrNull() ?: 0)
        var n = 0
        while (n < body.size) { val r = input.read(body, n, body.size - n); if (r < 0) break; n += r }
        got.add(Got(method, target, body.toString(Charsets.UTF_8), headers))
        val path = target.substringBefore('?')
        val answer = next(path) ?: fixed[path] ?: Answer(listOf("not found"), 404, 0, "text/plain")
        answer.beforeSend()
        val out = s.getOutputStream()
        out.write("HTTP/1.1 ${answer.status} X\r\nContent-Type: ${answer.type}\r\nConnection: close\r\n\r\n".toByteArray())
        out.flush()
        for (line in answer.lines) {
            if (answer.pauseMs > 0) Thread.sleep(answer.pauseMs)
            out.write((line + "\n").toByteArray()); out.flush()
        }
    }

    override fun close() { listener.close() }
}

/** The lines of an OpenAI-style streamed answer. */
object Openai {
    fun words(vararg pieces: String, usage: Pair<Int, Int>? = 12 to pieces.size): List<String> =
        pieces.map { "data: " + json("choices" to listOf(json("delta" to json("content" to it)))).compact() } +
            listOf("data: " + json("choices" to listOf(json("delta" to json(), "finish_reason" to "stop"))).compact()) +
            (if (usage != null) listOf("data: " + json("choices" to emptyList<Any>(), "usage" to json("prompt_tokens" to usage.first, "completion_tokens" to usage.second)).compact()) else emptyList()) +
            listOf("data: [DONE]")

    /** A step asked for, its arguments arriving in two pieces as real servers send them. */
    fun call(id: String, name: String, args: String): List<String> {
        val cut = args.length / 2
        return listOf(
            "data: " + json("choices" to listOf(json("delta" to json("tool_calls" to listOf(json("index" to 0, "id" to id, "type" to "function", "function" to json("name" to name, "arguments" to args.substring(0, cut)))))))).compact(),
            "data: " + json("choices" to listOf(json("delta" to json("tool_calls" to listOf(json("index" to 0, "function" to json("arguments" to args.substring(cut)))))))).compact(),
            "data: " + json("choices" to listOf(json("delta" to json(), "finish_reason" to "tool_calls"))).compact(),
            "data: [DONE]")
    }
}

class DeskFor(test: String, heard: String? = null, hands: Hands? = null, notices: Notices? = null, watching: () -> Boolean = { true }) : AutoCloseable {
    val dir: File = NioFiles.createTempDirectory("holon-$test").toFile()
    val platform = DeskPlatform(dir, heard, hands, notices, watching)
    override fun close() { dir.deleteRecursively() }
}

/** A window on the deck: HTTP as the page does it, and its socket. */
class Window(val port: Int, private val key: String? = null) : AutoCloseable {
    private val http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
    val events = LinkedBlockingQueue<JsonObject>()
    val seen = CopyOnWriteArrayList<JsonObject>()
    private var ws: WebSocket? = null
    val base = "http://127.0.0.1:$port"

    class Got(val status: Int, val body: String, val headers: Map<String, List<String>>) { val json: JsonObject? get() = parseJson(body).obj() }

    fun request(method: String, path: String, body: String? = null, headers: Map<String, String> = emptyMap(), cookie: Boolean = true): Got {
        val b = HttpRequest.newBuilder(URI.create(base + path)).method(method, if (body == null) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofString(body))
        if (body != null && "Content-Type" !in headers) b.header("Content-Type", "application/json")
        for ((k, v) in headers) b.header(k, v)
        if (cookie && key != null) b.header("Cookie", "${Deck.COOKIE}=$key")
        val r = http.send(b.build(), HttpResponse.BodyHandlers.ofString())
        return Got(r.statusCode(), r.body(), r.headers().map())
    }
    fun get(path: String) = request("GET", path)
    fun put(path: String, body: JsonObject) = request("PUT", path, body.compact())
    fun post(path: String, body: JsonObject) = request("POST", path, body.compact())

    fun connect(session: String? = Sessions.FIRST, origin: String? = null, cookie: Boolean = true): Window {
        val text = StringBuilder()
        val b = http.newWebSocketBuilder()
        if (cookie && key != null) b.header("Cookie", "${Deck.COOKIE}=$key")
        if (origin != null) b.header("Origin", origin)
        ws = b.buildAsync(URI.create("ws://127.0.0.1:$port/ws"), object : WebSocket.Listener {
            override fun onText(webSocket: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*>? {
                text.append(data)
                if (last) { parseJson(text.toString()).obj()?.let { events.add(it); seen.add(it) }; text.setLength(0) }
                webSocket.request(1)
                return null
            }
        }).get(5, TimeUnit.SECONDS)
        if (session != null) send(json("type" to "switch_session", "sessionId" to session))
        return this
    }

    fun send(m: JsonObject) { ws!!.sendText(m.compact(), true).get(5, TimeUnit.SECONDS) }
    fun say(text: String) = send(json("type" to "message", "content" to text))

    /** The next event of this type, within the time given; null when none came. Events before it are dropped. */
    fun await(type: String, seconds: Long = 10): JsonObject? {
        val until = System.currentTimeMillis() + seconds * 1000
        while (true) {
            val left = until - System.currentTimeMillis()
            if (left <= 0) return null
            val e = events.poll(left, TimeUnit.MILLISECONDS) ?: return null
            if (e["type"].str() == type) return e
        }
    }

    /** Everything said (the token events) up to the turn's end, and the event that ended it. */
    fun turn(seconds: Long = 10): Pair<String, JsonObject?> {
        val words = StringBuilder()
        val until = System.currentTimeMillis() + seconds * 1000
        while (true) {
            val left = until - System.currentTimeMillis()
            if (left <= 0) return words.toString() to null
            val e = events.poll(left, TimeUnit.MILLISECONDS) ?: return words.toString() to null
            when (e["type"].str()) { "token" -> words.append(e["content"].str() ?: ""); "done", "error" -> return words.toString() to e }
        }
    }

    override fun close() { try { ws?.sendClose(WebSocket.NORMAL_CLOSURE, "")?.get(2, TimeUnit.SECONDS) } catch (e: Exception) { } }
}

fun <T> CompletableFuture<T>.soon(): T = get(5, TimeUnit.SECONDS)

/** One request written by hand, for what a well-behaved client will not send. Returns the status. */
fun rawStatus(port: Int, request: String): Int = Socket("127.0.0.1", port).use { s ->
    s.getOutputStream().write(request.replace("\n", "\r\n").toByteArray()); s.getOutputStream().flush()
    val line = s.getInputStream().bufferedReader().readLine() ?: ""
    line.split(' ').getOrNull(1)?.toIntOrNull() ?: 0
}

// ── a stand-in screen, and stand-in notifications ──

fun node(role: String, label: String = "", vararg children: UiNode, value: String = "", hint: String = "", flags: Int = 0, box: Box = Box.NONE, id: String = "") =
    UiNode(role, label, value, hint, flags, box, children.toList(), handle = label, id = id)

/** A screen the test draws, and a record of everything the deck's hands did to it. */
class FakeHands(@Volatile var screen: UiScreen) : Hands {
    val did = CopyOnWriteArrayList<String>()
    val marks = CopyOnWriteArrayList<String>()
    @Volatile var why: String? = null
    @Volatile var touched = false
    /** What a press does to the screen: given what was done, returns the screen that follows (or null: nothing changes). */
    @Volatile var then: (String) -> UiScreen? = { null }
    var refuse = setOf<String>()
    /** How many looks from now find nothing to read: the moment between two apps. */
    @Volatile var blind = 0

    override fun unavailable(): String? = why
    override fun look(): UiScreen {
        if (blind > 0) { blind--; throw Refused("the screen could not be read just now (it may be off, or locked)") }
        return screen
    }
    private fun done(what: String): Boolean {
        if (refuse.any { what.startsWith(it) }) return false
        did.add(what)
        then(what)?.let { screen = it }
        return true
    }
    override fun act(node: UiNode, what: String, text: String?): Boolean = done(what + " " + node.label + (if (text != null) " = $text" else ""))
    override fun touch(points: List<Pair<Int, Int>>, ms: Long): Boolean = done("touch " + points.joinToString(" > ") { "${it.first},${it.second}" })
    override val keys = listOf("back", "home", "recents", "notifications")
    override fun press(key: String): Boolean = done("press $key")
    override fun open(name: String): String {
        if (name.lowercase() == "nothing") throw Refused("no app on this device is called \"$name\"")
        done("open $name")
        return name.replaceFirstChar { it.uppercase() }
    }
    override fun mark(box: Box?, words: String, ms: Long) { marks.add((box?.toString() ?: "-") + " " + words) }
    override fun taken(): Boolean = touched
}

class FakeNotices(var now: List<Notice>) : Notices {
    val did = CopyOnWriteArrayList<String>()
    @Volatile var why: String? = null
    override fun unavailable(): String? = why
    override fun showing(): List<Notice> = now
    override fun gone(): List<Notice> = emptyList()
    override fun open(key: String): Boolean { did.add("open $key"); return true }
    override fun dismiss(key: String): Boolean { did.add("dismiss $key"); now = now.filter { it.key != key }; return true }
    override fun answer(key: String, text: String): Boolean { did.add("answer $key = $text"); return true }
    override fun press(key: String, button: String): Boolean { did.add("press $key $button"); return true }
}
