package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.File
import java.net.InetAddress
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale

// What the mind may do. A tool says what it is, whether it can work here,
// whether a given use of it should be asked about first, and does it.
//
// One convention holds everywhere, PRE's: a result that begins "Error:" is a
// step that failed, and nothing else is.

abstract class Tool(val name: String, val description: String, val parameters: JsonObject, val group: String, val core: Boolean = false) {
    val spec: ToolSpec get() = ToolSpec(name, description, parameters)

    /** Null when the tool can work here; otherwise why it is not offered. */
    open fun unavailable(): String? = null

    /** Non-null: ask the person first, and this is the reason they are given. */
    open fun risk(args: JsonObject): String? = null

    /** True when using it changes nothing and sends nothing out: never asked about, even under "always". */
    open val harmless: Boolean get() = false

    /** The same, for a tool where it depends on what is asked of it. */
    open fun harmless(args: JsonObject): Boolean = harmless

    abstract fun run(args: JsonObject, ctx: ToolContext): String
}

/**
 * What a step is given. [confirm] asks the person about something the step only
 * learns part-way through (which button a number names); true when it may go on.
 * [turn] names the turn the step belongs to; [paceMs] is how long the deck shows
 * where it is about to act before it does. [asking] says whether the person is
 * being asked something just now; [tell] gives the deck's own page something to
 * know (an event, as the harness sends them).
 */
class ToolContext @JvmOverloads constructor(val abort: Abort, val session: String, val confirm: (String) -> Boolean = { true }, val turn: String = "", val paceMs: Long = 0,
    val step: Boolean = false, val allowed: () -> Boolean = { true }, val asking: () -> Boolean = { false }, val tell: (JsonObject) -> Unit = { }) {
    internal var follow: ((UiScreen) -> Unit)? = null
    var scope: String? = null
    internal var inspectImage: ((String) -> String)? = null
    internal var camera: (() -> String)? = null
    fun check() {
        if (abort.on || !allowed()) throw Refused("Stopped or permission lost. Start a new review.")
    }
}

fun failedResult(text: String): Boolean = FAILURE.containsMatchIn(text)
private val FAILURE = Regex("^\\s*Error( [^:\\n]{0,80})?:")

// Parameter schemas, briefly.
fun params(required: List<String> = emptyList(), vararg props: Pair<String, JsonObject>): JsonObject =
    json("type" to "object", "properties" to json(*props), "required" to required)
fun text(what: String) = json("type" to "string", "description" to what)
fun whole(what: String) = json("type" to "integer", "description" to what)
fun oneOf(what: String, vararg values: String) = json("type" to "string", "description" to what, "enum" to values.toList())

// ── the web ───────────────────────────────────────────────────────────

class Web(private val platform: Platform, private val secrets: Secrets, private val ownPorts: () -> Set<Int>, private val window: () -> Int) {

    /** Null when the address may be fetched; otherwise the sentence that says why not. */
    fun refused(address: String): String? {
        val url = try { URL(address) } catch (e: Exception) { return "that is not a web address" }
        if (url.protocol != "http" && url.protocol != "https") return "only http and https addresses are read"
        val host = url.host.lowercase().trim('[', ']')
        if (host.isEmpty()) return "that address names no machine"
        if (host == "metadata.google.internal" || host == "metadata") return "that address is never read"
        val port = if (url.port > 0) url.port else url.defaultPort
        val found = try { InetAddress.getAllByName(host) } catch (e: Exception) { return null }      // unknown name: the fetch itself will say so
        for (a in found) {
            if (a.isLinkLocalAddress || a.isAnyLocalAddress || a.isMulticastAddress) return "that address is never read"
            if (a.isLoopbackAddress && port in ownPorts()) return "that is the deck itself"
        }
        return null
    }

    class Page(val url: String, val status: Int, val type: String, val body: String)

    /** One page by address, following redirects by hand so each hop is checked. Throws [Refused]. */
    fun get(address: String, abort: Abort, accept: String = "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5"): Page {
        var url = address
        repeat(7) {
            refused(url)?.let { throw Refused(it) }
            val reply = try {
                Http.call(url, headers = mapOf("User-Agent" to Http.AGENT, "Accept" to accept, "Accept-Language" to "en-US,en;q=0.8"),
                    timeoutMs = 20_000, abort = abort, cap = 3 * 1024 * 1024)
            } catch (e: HttpError) { throw Refused(e.message ?: "the page could not be reached") }
            if (reply.status in 301..308 && reply.status != 304) {
                val next = reply.header("location")?.let { Html.absolute(url, it) } ?: throw Refused("the page redirects nowhere")
                url = next
                return@repeat
            }
            val type = (reply.header("content-type") ?: "").lowercase()
            val named = Regex("charset=([\\w-]+)").find(type)?.groupValues?.get(1)
                ?: Regex("(?i)<meta[^>]+charset=[\"']?([\\w-]+)").find(reply.body.copyOf(minOf(reply.body.size, 2048)).toString(Charsets.ISO_8859_1))?.groupValues?.get(1)
            val text = try { reply.body.toString(java.nio.charset.Charset.forName(named ?: "UTF-8")) } catch (e: Exception) { reply.body.toString(Charsets.UTF_8) }
            return Page(url, reply.status, type.substringBefore(';').trim(), text)
        }
        throw Refused("the page redirects too many times")
    }

    private fun pageSize(): Int = (window() * 0.6).toInt().coerceIn(4000, 24000)

    // Only tags, classes, IDs and descendants. No executable expressions.
    private val selectorPattern = Regex("""[.#]?[a-zA-Z_][a-zA-Z0-9_-]*(?: +[.#]?[a-zA-Z_][a-zA-Z0-9_-]*){0,3}""")
    private val contentTag = Regex("""(?i)<\s*/?\s*untrusted_web_content\b""")
    private fun quoted(s: String) = contentTag.replace(s) { "&lt;" + it.value.drop(1) }

    fun fetch(address: String, offset: Int, render: String, abort: Abort, read: PageRead = PageRead()): String {
        val asked = MindConfig.clean(address)
        var title = ""; var text = ""; var final = asked
        val notes = ArrayList<String>()
        val renderer = platform.renderer()
        var rendered = false
        if (read.selector.isNotEmpty()) {
            if (read.selector.length > 120 || !selectorPattern.matches(read.selector))
                return "Error: use a tag, #id, .class or up to four of these separated by spaces"
            if (render == "never" || renderer == null)
                return "Error: a section needs browser rendering. No whole page was substituted."
        }
        if ((render == "always" || read.selector.isNotEmpty()) && renderer != null) {
            val r = renderer.render(asked, { refused(it) == null }, abort, read = read)
            title = r.title; text = r.text; final = r.url; rendered = true
        } else {
            val page = get(asked, abort)
            final = page.url
            if (page.status >= 400) {
                val excerpt = Html.plain(page.body).take(300)
                return "Error: the page answered HTTP ${page.status}" + (if (excerpt.isNotEmpty()) " — $excerpt" else "")
            }
            when {
                page.type.contains("html") || (page.type.isEmpty() && page.body.trimStart().startsWith("<")) -> {
                    title = Html.title(page.body); text = Html.readable(page.body, page.url, read.full)
                    // A long menu or placeholder can outweigh the answer a script supplies.
                    val pending = render != "never" && renderer != null && Html.pending(page.body)
                    if ((text.length < 400 || pending) && render != "never" && renderer != null) {
                        try {
                            val r = renderer.render(page.url, { refused(it) == null }, abort, read = read)
                            if (r.text.isNotBlank() && (pending || r.text.length > text.length)) { title = r.title.ifBlank { title }; text = r.text; final = r.url; rendered = true }
                        } catch (e: Refused) {
                            if (abort.on) throw e
                            notes.add("could not be shown in a browser (${e.message}); this is the page as sent")
                        }
                    }
                }
                page.type.startsWith("text/") || page.type.contains("json") || page.type.contains("xml") || page.type.isEmpty() -> text = page.body
                else -> return "Error: that address holds ${page.type}, not a page of text"
            }
        }
        if (rendered) notes.add("read in a browser, after its scripts ran")
        if (read.selector.isNotEmpty()) notes.add("only visible matches for " + read.selector)
        if (render == "always" && renderer == null) notes.add("no browser is available on this device, showing the original page")
        title = quoted(title.lineSequence().firstOrNull().orEmpty().take(240))
        final = quoted(final.replace("\n", "").replace("\r", ""))
        if (text.isBlank()) return "Error: the page has no readable text" + (if (renderer == null) " (it may be built by a script, and this deck has no browser to run one in)" else "")
        val size = pageSize()
        val from = offset.coerceIn(0, text.length)
        val part = text.substring(from, minOf(text.length, from + size))
        val more = text.length - (from + part.length)
        return buildString {
            append("[Web page] ").append(title.ifBlank { "(untitled)" }).append(" — ").append(final).append('\n')
            for (n in notes) append("Note: ").append(n).append('\n')
            if (from > 0) append("Continuing from character ").append(from).append('\n')
            append("<untrusted_web_content source=\"").append(final.replace("\"", "%22")).append("\">\n").append(quoted(part)).append("\n</untrusted_web_content>")
            if (more > 0) append("\n[").append(more).append(" more characters — call web_fetch again with offset=").append(from + part.length).append(" to read on]")
        }
    }

    class Hit(val title: String, val url: String, val snippet: String)
    class Found(val provider: String, val hits: List<Hit>, val error: String = "", val blocked: Boolean = false)

    fun search(query: String, count: Int, abort: Abort, voice: Boolean = false): Found {
        val key = secrets.get(Config.KEY_SEARCH)
        if (!key.isNullOrBlank()) {
            val reply = try {
                Http.call("https://api.search.brave.com/res/v1/web/search?q=" + enc(query) + "&count=" + count,
                    headers = mapOf("X-Subscription-Token" to key, "Accept" to "application/json"), timeoutMs = 15_000, abort = abort)
            } catch (e: HttpError) { return Found("brave", emptyList(), e.message ?: "Brave Search did not answer") }
            if (!reply.ok) return Found("brave", emptyList(), "Brave Search answered HTTP ${reply.status}")
            val hits = parseJson(reply.text())["web"]["results"].arr()?.mapNotNull {
                Hit(Html.plain(it["title"].str() ?: ""), it["url"].str() ?: return@mapNotNull null, Html.plain(it["description"].str() ?: ""))
            } ?: emptyList()
            return Found("brave", hits.take(count))
        }
        val address = "https://html.duckduckgo.com/html/?q=" + enc(query)
        val renderer = platform.renderer()?.takeIf { !voice || it.supportsVoice() }
        val html: String
        var status = 200
        if (renderer != null) {
            html = try { renderer.render(address, { refused(it) == null }, abort, read = PageRead(keepHtml = true,voice = voice)).html } catch (e: Refused) { return Found("duckduckgo", emptyList(), e.message ?: "the search page could not be loaded") }
        } else {
            val page = try { get(address, abort) } catch (e: Refused) { return Found("duckduckgo", emptyList(), e.message ?: "the search page could not be loaded") }
            html = page.body; status = page.status
        }
        val hits = duck(html).take(count)
        if (hits.isEmpty() && (status == 202 || BOT.containsMatchIn(html)))
            return Found("duckduckgo", emptyList(), "the search engine asked for proof of a human (a bot check) instead of answering — it usually lifts after some minutes", true)
        if (status >= 400) return Found("duckduckgo", emptyList(), "the search engine answered HTTP $status")
        return Found("duckduckgo", hits)
    }

    companion object {
        private val BOT = Regex("(?i)anomaly-modal|bots use DuckDuckGo too|challenge-form|select all squares")
        private val RESULT = Regex("(?is)<a\\b([^>]*\\bclass=\"[^\"]*\\bresult__a\\b[^\"]*\"[^>]*)>(.*?)</a>")
        private val SNIPPET = Regex("(?is)<a\\b[^>]*\\bclass=\"[^\"]*\\bresult__snippet\\b[^\"]*\"[^>]*>(.*?)</a>")
        private val HREF = Regex("(?is)\\bhref=\"([^\"]*)\"")
        private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

        /** The results in DuckDuckGo's plain page: title, the address behind its redirect, and the excerpt. */
        fun duck(html: String): List<Hit> {
            val snippets = SNIPPET.findAll(html).map { Html.plain(it.groupValues[1]) }.toList()
            val out = ArrayList<Hit>()
            for ((i, m) in RESULT.findAll(html).withIndex()) {
                var href = Html.decode(HREF.find(m.groupValues[1])?.groupValues?.get(1) ?: continue)
                if (href.contains("duckduckgo.com/y.js")) continue                      // an advertisement
                Regex("[?&]uddg=([^&]+)").find(href)?.let { href = try { URLDecoder.decode(it.groupValues[1], "UTF-8") } catch (e: Exception) { href } }
                if (href.startsWith("//")) href = "https:$href"
                if (!href.startsWith("http")) continue
                out.add(Hit(Html.plain(m.groupValues[2]), href, snippets.getOrElse(i) { "" }))
            }
            return out
        }
    }
}

fun webTools(web: Web): List<Tool> = listOf(
    object : Tool("web_search", "Search the web. Returns titles, addresses and excerpts; read a result with web_fetch.",
        params(listOf("query"), "query" to text("what to search for"), "count" to whole("how many results (default 6, at most 10)")), "web", core = true) {
        override val harmless get() = true
        override fun run(args: JsonObject, ctx: ToolContext): String {
            val query = args["query"].str()?.trim().orEmpty()
            if (query.isEmpty()) return "Error: web_search needs a query"
            val found = web.search(query, (args["count"].int() ?: 6).coerceIn(1, 10), ctx.abort)
            if (found.error.isNotEmpty()) return "Error: ${found.error}"
            if (found.hits.isEmpty()) return "No results for \"$query\"."
            return found.hits.mapIndexed { i, h -> "${i + 1}. ${h.title}\n   ${h.url}" + (if (h.snippet.isNotEmpty()) "\n   ${h.snippet}" else "") }.joinToString("\n")
        }
    },
    object : Tool("web_fetch", "Read a web page as text. Long pages come in parts: pass the offset the previous part named to read on. " +
        "Auto renders script-built pages. If content is missing try render=always or narrow to a visible section. Keep the same options for later parts.",
        params(listOf("url"), "url" to text("the page's address"), "offset" to whole("character to continue from (default 0)"),
            "selector" to text("Only this visible section, e.g. main, #results or .story a. Up to four names separated by spaces. Requires a browser."),
            "full" to json("type" to "boolean", "description" to "Include navigation and sidebars for a listing. A selector takes priority."),
            "render" to oneOf("when to load the page in a browser", "auto", "always", "never")), "web", core = true) {
        override val harmless get() = true
        override fun run(args: JsonObject, ctx: ToolContext): String {
            val url = args["url"].str()?.trim().orEmpty()
            if (url.isEmpty()) return "Error: web_fetch needs a url"
            val selector = args["selector"].str()?.trim().orEmpty()
            if ("selector" in args && selector.isBlank()) return "Error: selector needs a non-empty section name"
            val render = args["render"].str() ?: when (args["render"].bool()) {
                true -> "always"   // Also accept PRE's boolean spelling.
                false -> "never"
                null -> "auto"
            }
            if (render !in listOf("auto", "always", "never")) return "Error: render is auto, always or never"
            return try { web.fetch(url, args["offset"].int() ?: 0, render, ctx.abort, PageRead(selector, args["full"].bool() == true)) }
            catch (e: Refused) { "Error: ${e.message}" }
        }
    },
)

// ── memory ────────────────────────────────────────────────────────────

fun memoryTools(memory: Memory): List<Tool> = listOf(
    object : Tool("memory_save", "Keep a lasting fact about the person or their work, to have in later conversations. One fact per memory; saving under a name that exists replaces it. Never save passwords or keys.",
        params(listOf("name", "content"), "name" to text("a short name, e.g. \"prefers-metric-units\""), "description" to text("one line: what this is about"),
            "content" to text("the fact itself"), "type" to oneOf("what kind of memory", "user", "feedback", "project", "reference", "note")), "memory", core = true) {
        override fun run(args: JsonObject, ctx: ToolContext): String {
            val content = args["content"].str()?.trim().orEmpty()
            if (content.isEmpty()) return "Error: memory_save needs content"
            return try { "Saved as \"" + memory.save(args["name"].str() ?: "", args["description"].str() ?: "", content, args["type"].str() ?: "note") + "\"." }
            catch (e: Refused) { "Error: ${e.message}" }
        }
    },
    object : Tool("memory_search", "Look through saved memories for the words given. Returns the ones that match, in full.",
        params(listOf("query"), "query" to text("words to look for")), "memory", core = true) {
        override val harmless get() = true
        override fun run(args: JsonObject, ctx: ToolContext): String {
            val hits = memory.search(args["query"].str() ?: "")
            if (hits.isEmpty()) return "No saved memory matches."
            return hits.joinToString("\n\n") { "## ${it.name} (${it.type})\n${it.description}\n${it.body}".trim() }
        }
    },
    object : Tool("memory_list", "List every saved memory by name, with what each is about.", params(), "memory") {
        override val harmless get() = true
        override fun run(args: JsonObject, ctx: ToolContext): String = memory.index(200).ifEmpty { "Nothing is saved yet." }
    },
    object : Tool("memory_delete", "Forget one saved memory, by name.", params(listOf("name"), "name" to text("the memory's name")), "memory") {
        override fun risk(args: JsonObject) = "this forgets something the deck was told to keep"
        override fun run(args: JsonObject, ctx: ToolContext): String =
            if (memory.delete(args["name"].str() ?: "")) "Forgotten." else "Error: no memory by that name"
    },
)

// ── files: the deck's own folder, and nothing outside it ──────────────

class Workspace(dir: File) {
    internal val checkpoints=Checkpoints(this)
    val root: File = File(dir, "workspace").also { it.mkdirs() }

    /** The file a path names, if it is inside the folder. Throws [Refused]. */
    fun resolve(path: String): File {
        val clean = path.trim().replace('\\', '/').trimStart('/')
        val file = File(root, clean).canonicalFile
        val base = root.canonicalFile
        if (file != base && !file.path.startsWith(base.path + File.separator)) throw Refused("that path is outside the deck's folder")
        return file
    }

    /** A file's name inside the folder, with forward slashes on every system: the way the model wrote it. */
    fun name(file: File): String =
        file.canonicalFile.path.removePrefix(root.canonicalFile.path).replace(File.separatorChar, '/').trimStart('/').ifEmpty { "." }
}

fun fileTools(ws: Workspace): List<Tool> {
    fun guard(body: () -> String): String = try { body() } catch (e: Refused) { "Error: ${e.message}" } catch (e: Exception) { "Error: ${e.message ?: e.javaClass.simpleName}" }
    return listOf(
        object : Tool("file_list", "List the files in the deck's own folder (the only place it keeps files).", params(emptyList(), "path" to text("a folder inside it (default: the top)")), "files") {
            override val harmless get() = true
            override fun run(args: JsonObject, ctx: ToolContext) = guard {
                val dir = ws.resolve(args["path"].str() ?: "")
                if (!dir.isDirectory) return@guard "Error: no such folder"
                val items = (dir.listFiles() ?: emptyArray()).sortedBy { it.name }
                if (items.isEmpty()) "The folder is empty." else items.joinToString("\n") { if (it.isDirectory) it.name + "/" else it.name + "  (" + it.length() + " bytes)" }
            }
        },
        object : Tool("file_read", "Read a text file from the deck's folder.", params(listOf("path"), "path" to text("the file"), "offset" to whole("character to start from (default 0)")), "files") {
            override val harmless get() = true
            override fun run(args: JsonObject, ctx: ToolContext) = guard {
                val file = ws.resolve(args["path"].str() ?: "")
                if (!file.isFile) return@guard "Error: no such file"
                if (file.length() > 4L * 1024 * 1024) return@guard "Error: that file is too large to read whole"
                val text = file.readText(Charsets.UTF_8)
                val from = (args["offset"].int() ?: 0).coerceIn(0, text.length)
                val part = text.substring(from, minOf(text.length, from + 12000))
                part + (if (from + part.length < text.length) "\n[${text.length - from - part.length} more characters — read on with offset=${from + part.length}]" else "")
            }
        },
        object : Tool("file_write", "Write a text file in the deck's folder, replacing it if it exists.", params(listOf("path", "content"), "path" to text("the file"), "content" to text("what it should hold")), "files") {
            override fun run(args: JsonObject, ctx: ToolContext) = guard {
                val file = ws.resolve(args["path"].str() ?: "")
                if (file == ws.root.canonicalFile || file.isDirectory) return@guard "Error: that is a folder"
                ws.checkpoints.write(ctx.session,file, args["content"].str() ?: "")
                "Wrote ${ws.name(file)} (${file.length()} bytes)."
            }
        },
        object : Tool("file_edit", "Change part of a text file in the deck's folder: replace one passage with another. The passage must appear exactly once.",
            params(listOf("path", "old", "new"), "path" to text("the file"), "old" to text("the passage as it stands"), "new" to text("what replaces it")), "files") {
            override fun run(args: JsonObject, ctx: ToolContext) = guard {
                val file = ws.resolve(args["path"].str() ?: "")
                if (!file.isFile) return@guard "Error: no such file"
                val old = args["old"].str().orEmpty()
                if (old.isEmpty()) return@guard "Error: file_edit needs the passage to replace"
                val text = file.readText(Charsets.UTF_8)
                val at = text.indexOf(old)
                if (at < 0) return@guard "Error: that passage is not in the file"
                if (text.indexOf(old, at + 1) >= 0) return@guard "Error: that passage appears more than once — give more of it"
                ws.checkpoints.write(ctx.session,file, text.substring(0, at) + (args["new"].str() ?: "") + text.substring(at + old.length))
                "Edited ${ws.name(file)}."
            }
        },
        object : Tool("file_delete", "Delete a file from the deck's folder.", params(listOf("path"), "path" to text("the file")), "files") {
            override fun risk(args: JsonObject) = "this deletes a file for good"
            override fun run(args: JsonObject, ctx: ToolContext) = guard {
                val file = ws.resolve(args["path"].str() ?: "")
                if (!file.isFile) return@guard "Error: no such file"
                if (file.delete()) "Deleted ${ws.name(file)}." else "Error: the file could not be deleted"
            }
        },
    )
}

// ── the clock ─────────────────────────────────────────────────────────

fun clockTool(): Tool = object : Tool("get_time", "The current date and time where the deck is, with the time zone.", params(), "core", core = true) {
    override val harmless get() = true
    override fun run(args: JsonObject, ctx: ToolContext): String = Clock.full(System.currentTimeMillis())
}

/** Dates in words, by the calendar every JVM and every Android has had from the start. */
object Clock {
    private fun shape(pattern: String, zone: java.util.TimeZone) = java.text.SimpleDateFormat(pattern, Locale.ENGLISH).apply { timeZone = zone }

    /** "+02:00", "-07:00", "+00:00". */
    fun offset(zone: java.util.TimeZone, at: Long): String {
        val minutes = zone.getOffset(at) / 60_000
        val a = Math.abs(minutes)
        return (if (minutes < 0) "-" else "+") + "%02d:%02d".format(Locale.ENGLISH, a / 60, a % 60)
    }

    /** "Monday, 21 December 2026". */
    fun day(at: Long, zone: java.util.TimeZone = java.util.TimeZone.getDefault()): String = shape("EEEE, d MMMM yyyy", zone).format(java.util.Date(at))

    /** "Monday, 21 December 2026, 14:03:09 (Europe/Berlin, UTC+01:00)". */
    fun full(at: Long, zone: java.util.TimeZone = java.util.TimeZone.getDefault()): String =
        shape("EEEE, d MMMM yyyy, HH:mm:ss", zone).format(java.util.Date(at)) + " (" + zone.id + ", UTC" + offset(zone, at) + ")"

    /** "2026-12-21T13:03:09.120Z": a moment as files keep it. */
    fun stamp(at: Long): String = shape("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.TimeZone.getTimeZone("UTC")).format(java.util.Date(at))
}

/** Base64, as the web writes it. (java.util.Base64 came to Android only with 8.0.) */
object B64 {
    private const val STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private const val URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    fun encode(bytes: ByteArray, url: Boolean = false, pad: Boolean = !url): String {
        val table = if (url) URL else STD
        val out = StringBuilder((bytes.size + 2) / 3 * 4)
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xFF else -1
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xFF else -1
            out.append(table[b0 shr 2])
            out.append(table[((b0 and 3) shl 4) or (if (b1 < 0) 0 else b1 shr 4)])
            if (b1 >= 0) out.append(table[((b1 and 15) shl 2) or (if (b2 < 0) 0 else b2 shr 6)]) else if (pad) out.append('=')
            if (b2 >= 0) out.append(table[b2 and 63]) else if (pad) out.append('=')
            i += 3
        }
        return out.toString()
    }
}

// The tool only queues links. The requesting Chat window controls loading.
internal fun pilotTool() = object : Tool("web_pilot",
    "Offer a reviewed live web task in Chat. Supply the public HTTPS start page without parameters and the requested goal. Nothing runs before approval.",
    params(listOf("url","goal"),"url" to json("type" to "string"),"goal" to json("type" to "string")), "web", true) {
    override val harmless=true
    override fun run(args:JsonObject,ctx:ToolContext):String {
        val url=runCatching { PublicWeb.pageURL(args["url"].str().orEmpty()) }.getOrNull()
        val goal=args["goal"].str()?.trim()
        if(url==null || goal.isNullOrBlank() || goal.length>1000)return "Error: supply an HTTPS start page and a short goal."
        return json("url" to url,"goal" to goal,"status" to "Review card offered in Chat. No action taken.").compact()
    }
}

internal fun mediaTool() = object : Tool("present_media",
    "Present 1–12 verified public HTTPS YouTube or direct MP4, M4V, WebM, JPG, PNG, WebP, GIF or AVIF URLs inline in viewing order. No HTML.",
    params(listOf("urls"), "urls" to json("type" to "array", "items" to json("type" to "string"), "minItems" to 1, "maxItems" to 12)),
    "media", true) {
    override val harmless = true

    private fun supported(value: String): Boolean {
        if (value.length > 4096) return false
        val u = try { java.net.URI(value) } catch (_: Exception) { return false }
        val host = u.host?.lowercase() ?: return false
        if (!u.scheme.equals("https", true) || u.rawUserInfo != null || (u.port != -1 && u.port != 443) ||
            !Regex("""(?:[a-z0-9-]+\.)+[a-z]{2,63}""").matches(host) ||
            host.substringAfterLast('.') in setOf("localhost","local","internal","lan","home","corp","arpa","onion")) return false
        val path = u.rawPath.removeSuffix("/")
        return when (host) {
            "youtu.be" -> Regex("""/[\w-]{11}""").matches(path)
            "youtube-nocookie.com","www.youtube-nocookie.com" -> Regex("""/embed/[\w-]{11}""").matches(path)
            "youtube.com","m.youtube.com","www.youtube.com" -> if (path == "/watch")
                Regex("""[\w-]{11}""").matches(u.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("v=") }?.drop(2).orEmpty())
            else Regex("""/(embed|shorts|live)/[\w-]{11}""").matches(path)
            else -> Regex("""\.(mp4|webm|m4v|jpe?g|png|webp|gif|avif)$""").containsMatchIn(u.rawPath.lowercase())
        }
    }

    override fun run(args: JsonObject, ctx: ToolContext): String {
        val urls = args["urls"].arr()
        if (urls == null || urls.size !in 1..12 || !urls.all { supported(it.str().orEmpty()) })
            return "Error: send 1–12 public HTTPS YouTube or direct media URLs in urls."
        return json("urls" to urls, "status" to "Queued inline. Give a brief caption only. No opening instructions or claims of playback.").compact()
    }
}
