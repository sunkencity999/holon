package holon.engine

import kotlinx.serialization.json.JsonObject
import java.net.URL
import java.util.Locale

// The deck looking at itself: what it is, how it is set up on this machine,
// what its settings are, which tools it has and why one is missing, and the
// source it was built from, which every build carries along (resources under
// holon/source; engine/build.gradle.kts puts them there).
//
// All of it is read. One thing can be changed from here: a setting, and only
// one that leaves the deck no less careful than the person made it. Who may
// think for it, which keys it holds, which tools are switched off and what the
// machine allows stay the person's, on the connections page. A key is never
// shown: not its value, only whether there is one.

/** The source this build was made from. Read only: the deck is what it was built as. */
object OwnSource {
    const val REPO = "https://github.com/sunkencity999/holon"

    class Entry(val path: String, val bytes: Int, private val resource: String) {
        fun text(): String? = read(resource)
    }

    private fun read(resource: String): String? =
        try { OwnSource::class.java.classLoader?.getResourceAsStream(resource)?.use { it.readBytes().toString(Charsets.UTF_8) } } catch (e: Exception) { null }

    /** What the build wrote down about itself: commit, changed, built. */
    val build: Map<String, String> by lazy {
        (read("holon/source/build.txt") ?: "").lines().mapNotNull { line ->
            val at = line.indexOf(':')
            if (at <= 0) null else line.substring(0, at).trim() to line.substring(at + 1).trim()
        }.toMap()
    }

    /** Every file carried, by the name it has in the project (engine/, app/, page/, docs/, build/). */
    val files: List<Entry> by lazy {
        (read("holon/source/files.list") ?: "").lines().mapNotNull { line ->
            val part = line.split('\t')
            if (part.size < 3 || part[0].isBlank()) null else Entry(part[0], part[1].toIntOrNull() ?: 0, part[2])
        }.sortedBy { it.path }
    }

    /**
     * The files a name may mean: the one called exactly that; else those whose name ends with it ("Engine.kt");
     * else those with the same last part, for a name given as it is in the project ("android/engine/src/.../Engine.kt").
     */
    fun named(asked: String): List<Entry> {
        val path = asked.trim().replace('\\', '/').trimStart('/')
        if (path.isEmpty()) return emptyList()
        files.firstOrNull { it.path == path }?.let { return listOf(it) }
        val ending = files.filter { it.path.endsWith("/$path") }
        if (ending.isNotEmpty()) return ending
        val last = path.substringAfterLast('/')
        return files.filter { it.path.substringAfterLast('/') == last }
    }

    fun find(asked: String): Entry? = named(asked).singleOrNull()

    /** "version 0.3.0, built 2026-12-21 from commit abc1234". */
    fun built(): String {
        val commit = build["commit"].orEmpty()
        val parts = ArrayList<String>()
        build["built"]?.takeIf { it.isNotBlank() }?.let { parts.add("built $it") }
        if (commit.isNotBlank() && commit != "unknown")
            parts.add("from commit $commit" + (if (build["changed"] == "yes") " and changes that were not yet committed" else ""))
        return parts.joinToString(" ")
    }
}

class Self(private val engine: Engine) {
    private val platform get() = engine.platform
    private val config get() = engine.config

    /** An address as it may be shown: no name and password in it, nothing after a question mark. */
    private fun shown(address: String): String = try {
        val u = URL(address)
        u.protocol + "://" + u.host + (if (u.port > 0) ":" + u.port else "") + u.path
    } catch (e: Exception) { address.substringBefore('?').substringAfter('@') }

    private fun count(n: Int, one: String, many: String) = "$n " + (if (n == 1) one else many)

    private fun since(ms: Long): String {
        val minutes = ms / 60_000
        return when {
            minutes < 1 -> "under a minute"
            minutes < 120 -> "$minutes minutes"
            minutes < 72 * 60 -> "${minutes / 60} hours"
            else -> "${minutes / (24 * 60)} days"
        }
    }

    fun about(session: String): String = buildString {
        val body = platform.body()
        val cfg = config.mind
        val seen = engine.mind(false)
        append(config.name).append(", a holon deck: a personal assistant that runs as an app on this device. Version ").append(platform.version)
        OwnSource.built().takeIf { it.isNotEmpty() }?.let { append(" (").append(it).append(")") }
        append(".\n")
        if (OwnSource.files.isNotEmpty())
            append("Your source code is carried inside the app: ").append(OwnSource.files.size).append(" files (deck source_list). The whole project: ").append(OwnSource.REPO).append('\n')

        append("Living Deck · ").append(engine.life.inspect(session)).append('\n')
        append("Mail & Body capabilities · ").append(engine.native.inspect(session).compact()).append('\n')
        append("\nTHIS DEVICE\n- ")
        append(listOfNotNull(body["class"].str(), body["os"].str(), body["arch"].str(), body["cores"].int()?.let { "$it cores" },
            body["ram_gb"].text()?.let { "$it GB memory" }, body["webview"].int()?.takeIf { it > 0 }?.let { "web view $it" },
            body["net"].str()?.let { "network: $it" }).joinToString(" · ")).append('\n')

        append("\nYOUR MIND (the model that thinks for you)\n")
        if (!cfg.configured) append("- none is wired yet: the person does that on the connections page\n")
        else {
            append("- ").append(if (cfg.type == "local") "a model on this device itself" else cfg.type + ": " + cfg.model + " at " + shown(cfg.baseUrl))
            append(if (seen.reachable) (if (seen.served) " (answering)" else " (the server answers, but: " + seen.error.ifBlank { "it does not serve this model" } + ")")
                   else " (not answering: " + seen.error.ifBlank { "it could not be reached" } + ")").append('\n')
            append("- window: ").append(seen.context).append(" tokens (").append(when (seen.contextFrom) {
                "server" -> "as the server says"; "remembered" -> "last reported for this model and server"; "settings" -> "as the person set it"; "known-model" -> "as is known of this model"; else -> "a default, nothing said otherwise"
            }).append(")")
            cfg.maxTokens?.let { append("; an answer up to ").append(it).append(" tokens") }
            append("\n- ").append(engine.adaptive.summary(engine.wired()))
            append('\n')
            if (cfg.type != "local") append("- its key: ").append(if (platform.secrets.has(Config.KEY_MIND)) "saved, sealed on this device; you cannot read it" else "none saved").append('\n')
        }
        val local = platform.localMind()
        if (local == null) append("- a model on this device itself: not possible with this build or this system\n")
        else {
            val s = local.status()
            if (s["available"].bool() == false) append("- a model on this device itself: not possible here (").append(s["reason"].str() ?: "it cannot run one").append(")\n")
            else {
                val names = s["models"].arr()?.mapNotNull { it["name"].str() } ?: emptyList()
                append("- a model on this device itself: possible; ").append(if (names.isEmpty()) "none has been fetched" else "fetched: " + names.joinToString(", "))
                if (s["running"].bool() == true) append("; running now: ").append(s["model"].str() ?: "one")
                append('\n')
            }
        }

        append("\nYOUR EARS\n- ")
        val ears = config.ears
        val listener = platform.listener()
        append(when {
            !ears["url"].str().isNullOrBlank() -> "a speech server at " + shown(ears["url"].str()!!) + (ears["model"].str()?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: "")
            listener == null -> "none: this machine has no speech recognition of its own, and no speech server is named"
            listener.unavailable() != null -> "this device's own speech recognition (" + listener.name + "), which cannot hear just now: " + listener.unavailable()
            else -> "this device's own speech recognition (" + listener.name + ")"
        }).append('\n')

        append("\nTHE WEB\n- search: ").append(if (platform.secrets.has(Config.KEY_SEARCH)) "the Brave Search API (a key is saved)" else "DuckDuckGo's page (no search key is saved)")
        append("\n- a page built by script: ").append(if (platform.renderer() != null) "loaded in this device's own browser engine. web_fetch supports render=always, full=true for listings and selector for a visible section" else "read as it is sent, without a browser").append('\n')

        append("\nWHAT THE PERSON HAS SWITCHED ON\n")
        platform.hands()?.let { append("- your hands (seeing and operating the other apps): ").append(it.unavailable()?.let { why -> "off: $why" } ?: "on").append('\n') }
        platform.notices()?.let { append("- other apps' notifications: ").append(it.unavailable()?.let { why -> "off: $why" } ?: "on").append('\n') }
        val asked = platform.permissions().filter { it.name !in setOf("hands", "notification_access") }
        if (asked.isNotEmpty()) append("- allowed: ").append(asked.filter { it.granted }.joinToString(", ") { it.label }.ifEmpty { "nothing yet" })
            .append("\n- not allowed: ").append(asked.filter { !it.granted }.joinToString(", ") { it.label }.ifEmpty { "nothing" }).append('\n')
        if (platform.hands() == null && platform.notices() == null && asked.isEmpty()) append("- nothing on this machine is switched on or off for you\n")

        append("\nHOW CAREFUL YOU ARE\n- ").append(CARE[config.confirm] ?: config.confirm).append(" (confirm: ").append(config.confirm).append(")\n")
        append("- pace: ").append(config.pace).append(" (how long you show where you are about to press)\n")

        val all = engine.allTools()
        val off = config.toolsOff
        val offered = engine.offered(seen.context).map { it.name }.toSet()
        val missing = all.filter { it.name !in off }.mapNotNull { t -> t.unavailable()?.let { t.name + " (" + it + ")" } }
        val small = all.filter { it.name !in off && it.unavailable() == null && it.name !in offered }.map { it.name }
        append("\nYOUR TOOLS\n- ").append(offered.size).append(" of ").append(all.size).append(" are offered to you now (deck tools lists each)\n")
        if (off.isNotEmpty()) append("- switched off by the person: ").append(off.sorted().joinToString(", ")).append('\n')
        if (missing.isNotEmpty()) append("- not possible here: ").append(missing.joinToString("; ")).append('\n')
        if (small.isNotEmpty()) append("- left out because your window is small: ").append(small.joinToString(", ")).append('\n')

        append("\nWHAT YOU KEEP\n- ").append(count(engine.sessions.recent().size, "conversation", "conversations")).append(" (this one is ").append(session).append("), ")
        append(count(engine.memory.all().size, "memory", "memories")).append(", ")
        append(count(engine.workspace.root.walkTopDown().count { it.isFile }, "file", "files")).append(" in your folder\n")
        append("- on this device only, in the app's own storage: connections.json (your settings), deck-settings.json (the page's), sessions/, memory/, workspace/. ")
        append("Keys are sealed apart from these.\n")
        append("\nRUNNING\n- for ").append(since(System.currentTimeMillis() - engine.startedAt)).append("; your page is served to this device alone (127.0.0.1:").append(engine.port).append(")\n")
    }

    fun settings(): String = buildString {
        val page = engine.settings.load()
        append("YOUR SETTINGS\nThese you may change with action set (the person is asked first):\n")
        append("- name: ").append(config.name).append('\n')
        append("- pace: ").append(config.pace).append("   (").append(Config.PACE.keys.joinToString(" | ")).append(": how long you show where you are about to press)\n")
        append("- look: ").append(page["theme"].str() ?: PageFiles.defaultTheme).append("   (").append(PageFiles.themes.keys.joinToString(" | ")).append(": how your page is dressed; seen when the page is next opened)\n")
        append("- talk_release: ").append(page["ptt_release"].str() ?: "send").append("   (send | fill: what becomes of spoken words when the talk key is let go)\n")
        append("- heartbeat: ").append(now("heartbeat")).append("   (on | off, pauses without clearing history)\n")
        append("- confirm: ").append(config.confirm).append("   (").append(ORDER.joinToString(" < ")).append(": what you ask the person first. You may only move it to the right, to more careful)\n")
        append("\nThese are the person's alone, on the connections page:\n")
        val cfg = config.mind
        append("- the mind: ").append(if (!cfg.configured) "none wired" else if (cfg.type == "local") "a model on this device" else cfg.type + ", " + cfg.model + ", " + shown(cfg.baseUrl))
        cfg.context?.let { append(", window set to ").append(it) }
        cfg.maxTokens?.let { append(", answers up to ").append(it) }
        append("; its key: ").append(if (platform.secrets.has(Config.KEY_MIND)) "saved" else "none").append('\n')
        val ears = config.ears
        append("- the ears: ").append(ears["url"].str()?.takeIf { it.isNotBlank() }?.let { "a server at " + shown(it) } ?: "the device's own")
            .append("; its key: ").append(if (platform.secrets.has(Config.KEY_EARS)) "saved" else "none").append('\n')
        append("- the search key: ").append(if (platform.secrets.has(Config.KEY_SEARCH)) "saved" else "none").append('\n')
        append("- tools switched off: ").append(config.toolsOff.sorted().joinToString(", ").ifEmpty { "none" }).append('\n')
        append("- making you less careful (confirm to the left), and what this machine allows you\n")
        append("- the conversation the page opens on: ").append(page["session"].str() ?: Sessions.FIRST).append('\n')
    }

    private fun setting(args: JsonObject): String = when (val name = args["name"].str()?.trim()?.lowercase(Locale.ENGLISH).orEmpty()) {
        "theme" -> "look"; "ptt_release" -> "talk_release"; "search_key" -> "search"; "tools_off" -> "tools"; else -> name
    }

    /** What a setting is now. Null: not one that is set from here. */
    private fun now(name: String): String? = when (name) {
        "name" -> config.name
        "pace" -> config.pace
        "heartbeat" -> if (engine.heartbeat.handle("badge")["enabled"].bool()==true) "on" else "off"
        "confirm" -> config.confirm
        "look" -> engine.settings.load()["theme"].str() ?: PageFiles.defaultTheme
        "talk_release" -> engine.settings.load()["ptt_release"].str() ?: "send"
        else -> null
    }

    /** Why a change will not be made. Null: it can be. */
    fun refused(args: JsonObject): String? {
        val name = setting(args)
        val value = args["value"].text()?.trim().orEmpty()
        if (name.isEmpty() || value.isEmpty()) return "Error: set needs a name and a value (deck settings shows what can be set)"
        fun oneOf(choices: Collection<String>) = if (value in choices) null else "Error: $name is one of " + choices.joinToString(", ")
        return when (name) {
            "name" -> if (value.length > 40) "Error: a name is 40 characters at most" else null
            "heartbeat" -> oneOf(listOf("on","off"))
            "pace" -> oneOf(Config.PACE.keys)
            "look" -> oneOf(PageFiles.themes.keys)
            "talk_release" -> oneOf(listOf("send", "fill"))
            "confirm" -> oneOf(ORDER) ?: if (ORDER.indexOf(value) < ORDER.indexOf(config.confirm))
                "Error: that would make the deck less careful than the person made it (${config.confirm}). Only they can do that, on the connections page; tell them so."
                else null
            in PERSONS -> "Error: $name is the person's to change, on the connections page (the links at the top of the page). Tell them so."
            else -> "Error: there is no setting called $name that can be set from here (deck settings shows them)"
        }
    }

    /** A change, in the words the person is shown before it is made. Null: nothing would be changed, so there is nothing to ask. */
    fun change(args: JsonObject): String? {
        if (refused(args) != null) return null
        val name = setting(args)
        val value = args["value"].text()?.trim().orEmpty()
        val was = now(name) ?: return null
        if (was == value) return null
        if (name == "heartbeat") return if (value=="on")
            "Start hourly device checks and morning reviews? Memory and chat excerpts go to your configured model. Saved curiosity, page watches and scheduled workflows resume."
            else "Pause Heartbeat and its scheduled work? Reports, watches and history stay saved."
        return "this changes one of the deck's own settings: $name, from \"$was\" to \"${value.take(60)}\""
    }

    fun set(args: JsonObject): String {
        refused(args)?.let { return it }
        val name = setting(args)
        val value = args["value"].text()?.trim().orEmpty()
        val was = now(name) ?: return "Error: there is no setting called $name that can be set from here"
        if (was == value) return "$name was already $value."
        try {
            when (name) {
                "heartbeat" -> engine.heartbeat.handle(if (value=="on") "enable" else "pause")
                "name" -> config.name = value
                "pace" -> config.pace = value
                "confirm" -> config.confirm = value
                "look" -> engine.settings.change(json("theme" to value))
                "talk_release" -> engine.settings.change(json("ptt_release" to value))
            }
        } catch (e: BadSetting) { return "Error: ${e.message}" }
        return "Set: $name is now ${now(name)} (it was $was)." + when (name) {
            "look" -> " The page shows it when it is next opened."
            "name" -> " You go by it from the next thing the person says."
            else -> ""
        }
    }

    fun heartbeat(): String {
        val status = engine.heartbeat.handle("status")
        // Don't send the private brief, watched addresses or report text to the model.
        return json("enabled" to status["enabled"], "paused" to (status["paused"].bool()==true),
            "running" to status["running"], "zone" to status["zone"], "lastCheckMs" to status["at"],
            "reviewedToday" to status["reviewed"], "unread" to (status["unread"].bool()==true),
            "curiosity" to (status["curiosity"].obj()!=null), "watchCount" to status["watches"].arr().orEmpty().size,
            "pendingWorkflows" to status["pendingWorkflows"]).compact()
    }

    fun tools(): String = buildString {
        val off = config.toolsOff
        val offered = engine.offered(engine.mind(false).context).map { it.name }.toSet()
        val all = engine.allTools()
        append("YOUR TOOLS (").append(offered.size).append(" of ").append(all.size).append(" offered to you now)\n")
        for ((group, tools) in all.groupBy { it.group }) {
            append('\n').append(group.uppercase(Locale.ENGLISH)).append('\n')
            for (t in tools) {
                val state = when {
                    t.name in off -> "SWITCHED OFF by the person"
                    t.unavailable() != null -> "NOT POSSIBLE HERE: " + t.unavailable()
                    t is SystemChange && !t.permitted() -> "NEEDS ACCESS: Connections > This device > Modify system settings. Only the person may allow it."
                    t.name !in offered -> "LEFT OUT: your window is too small to carry every tool"
                    else -> null
                }
                append("- ").append(t.name).append(": ").append(t.description.substringBefore(". ").take(150).trimEnd('.'))
                if (state != null) append("  [").append(state).append("]")
                append('\n')
            }
        }
    }

    // ── the source ───────────────────────────────────────────────────────

    private val none = "Error: this build carries no source (it was made without it). The project is at " + OwnSource.REPO

    fun sourceList(folder: String): String {
        val files = OwnSource.files
        if (files.isEmpty()) return none
        val prefix = folder.trim().replace('\\', '/').trim('/')
        val shown = if (prefix.isEmpty()) files else files.filter { it.path == prefix || it.path.startsWith("$prefix/") }
        if (shown.isEmpty()) return "Error: nothing is carried under \"$prefix\". The folders are: " + files.map { it.path.substringBefore('/') }.distinct().joinToString(", ")
        return buildString {
            append("The source this app was built from")
            OwnSource.built().takeIf { it.isNotEmpty() }?.let { append(" (").append(it).append(")") }
            append(". It is read only: you are what you were built as, and a change is made in the project (").append(OwnSource.REPO).append(") and installed as a new build.\n")
            append("engine/ = the harness (turns, tools, minds, memory); app/ = the Android side (hands, notifications, device tools, the window); ")
            append("page/ = what the person sees; docs/ and build/ = how it is described and made.\n")
            for ((top, group) in shown.groupBy { it.path.substringBefore('/') }) {
                append('\n').append(top).append("/\n")
                for (f in group) append("  ").append(f.path).append("  (").append(f.bytes).append(" bytes)\n")
            }
            append("\nRead one with source_read (path), or look through all of them with source_search (query).")
        }
    }

    fun sourceSearch(query: String, folder: String): String {
        if (OwnSource.files.isEmpty()) return none
        val q = query.trim()
        if (q.length < 2) return "Error: source_search needs a query of two characters or more"
        val prefix = folder.trim().replace('\\', '/').trim('/')
        val low = q.lowercase(Locale.ENGLISH)
        val hits = ArrayList<String>()
        var more = 0
        for (f in OwnSource.files) {
            if (prefix.isNotEmpty() && f.path != prefix && !f.path.startsWith("$prefix/")) continue
            val text = f.text() ?: continue
            var n = 0
            for (line in text.lineSequence()) {
                n++
                if (!line.lowercase(Locale.ENGLISH).contains(low)) continue
                if (hits.size < MAX_HITS) hits.add(f.path + ":" + n + ": " + line.trim().take(180)) else more++
            }
        }
        if (hits.isEmpty()) return "Nothing in your source says \"$q\"" + (if (prefix.isNotEmpty()) " under $prefix" else "") + "."
        return hits.joinToString("\n") + (if (more > 0) "\n($more more lines match: use more exact words, or name a folder in path)" else "") +
            "\n\nRead around a line with source_read (path)."
    }

    fun sourceRead(asked: String, offset: Int, window: Int): String {
        if (OwnSource.files.isEmpty()) return none
        val named = OwnSource.named(asked)
        if (named.size > 1) return "Error: more than one file is called \"${asked.trim()}\": " + named.joinToString(", ") { it.path } + ". Name one of them in full."
        val entry = named.firstOrNull()
            ?: return "Error: no file called \"${asked.trim()}\" is carried in this app (deck source_list shows them)"
        val text = entry.text() ?: return "Error: ${entry.path} could not be read"
        val from = offset.coerceIn(0, text.length)
        val size = (window * 0.5).toInt().coerceIn(3000, 12000)
        var to = minOf(text.length, from + size)
        if (to < text.length) text.lastIndexOf('\n', to).takeIf { it > from }?.let { to = it + 1 }      // stop at the end of a line
        val first = text.substring(0, from).count { it == '\n' } + 1
        val last = first + text.substring(from, to).count { it == '\n' } - (if (to > from && text[to - 1] == '\n') 1 else 0)
        return "[Your own source] " + entry.path + ", lines " + first + " to " + maxOf(first, last) + " (characters " + from + " to " + to + " of " + text.length + ")\n\n" +
            text.substring(from, to) + (if (to < text.length) "\n[there is more: read on with offset " + to + "]" else "")
    }

    companion object {
        /** What the deck asks first, least careful to most. */
        val ORDER = listOf("never", "pause", "risky", "always")
        private val CARE = mapOf(
            "never" to "you ask the person about nothing before you do it",
            "pause" to "a step that sends, removes or lets something in is shown for a few seconds and then goes ahead unless it is stopped",
            "risky" to "you ask the person before a step that sends, pays, removes or lets something in",
            "always" to "you ask the person before every step that changes or sends anything",
        )
        /** Settings that exist and are not changed from here. */
        private val PERSONS = setOf("mind", "model", "key", "ears", "search", "tools", "session", "context", "window", "permissions", "hands", "notifications")
        const val MAX_HITS = 60
    }
}

fun selfTool(engine: Engine): Tool = object : Tool("deck",
    "Look at yourself: what you are and how you are set up on this device (about), your settings (settings; set changes one, after the person agrees), " +
        "every tool you have and why one is missing (tools), and the source code you were built from, which the app carries " +
        "(source_list, source_search, source_read). Use it rather than guess when asked what you are, what you can do, or how you work.",
    params(listOf("action"),
        "action" to oneOf("what to look at", "about", "settings", "heartbeat", "set", "tools", "source_list", "source_search", "source_read"),
        "name" to text("set: which setting (name, pace, look, talk_release, confirm, heartbeat on/off)"),
        "value" to text("set: what it should be"),
        "path" to text("source_read: the file, as source_list names it. source_list and source_search: a folder to keep to (engine, app, page, docs, build)"),
        "query" to text("source_search: the words or the name to look for"),
        "offset" to whole("source_read: the character to start from (default 0)")),
    "deck", core = true) {
    private val self = Self(engine)

    // Looking is never asked about. A change is, and one that will be refused or changes nothing is not a change.
    override fun harmless(args: JsonObject): Boolean = args["action"].str() != "set" || self.change(args) == null
    override fun risk(args: JsonObject): String? = if (args["action"].str() == "set") self.change(args) else null

    override fun run(args: JsonObject, ctx: ToolContext): String = when (args["action"].str()) {
        "about" -> self.about(ctx.session)
        "settings" -> self.settings()
        "heartbeat" -> self.heartbeat()
        "set" -> self.set(args)
        "tools" -> self.tools()
        "source_list" -> self.sourceList(args["path"].str() ?: "")
        "source_search" -> self.sourceSearch(args["query"].str() ?: "", args["path"].str() ?: "")
        "source_read" -> self.sourceRead(args["path"].str() ?: "", args["offset"].int() ?: 0, engine.mind(false).context)
        else -> "Error: action is one of about, settings, heartbeat, set, tools, source_list, source_search, source_read"
    }
}
