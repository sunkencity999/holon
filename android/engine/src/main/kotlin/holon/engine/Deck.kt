package holon.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import java.net.Socket
import java.net.InetSocketAddress
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom

// The deck's routes: the dashboard's (ambient/server.py — the page, what the
// deck is, its settings, its ears), the harness's socket, and the pages and
// calls that take the place of PRE's own settings page on a machine where
// there is no PRE.
//
//   GET  /                the deck's page (the small one, for a web view too old for it)
//   GET  /basic           the small page, whatever asks
//   GET  /identity        what the deck is, and what mind it carries
//   GET  /voice           whether the deck can hear, and how
//   GET  /settings        the page's settings      PUT /settings  change them
//   POST /transcribe      a WAV recording in, {"text": …} out (ears by address)
//   POST /hear            {"do": "start" | "stop" | "cancel"}   (the device's ears)
//   GET  /ws              the harness (WebSocket)
//   GET  /connections     the mind, the ears, what the deck may do, conversations
//   GET  /api/state       everything that page shows
//   PUT  /api/mind …      and its changes (see answerApi)
//
// It answers only to its own window: the Host must be a loopback name, a
// request that changes something must come from this page, and — because on
// a phone every app can reach every loopback port — each request must carry
// the key the app made for this launch and gave to its own window alone.

class Deck(private val engine: Engine) : Site {
    private val smartPull = SmartPull(engine)
    private val platform get() = engine.platform
    private val studio = Studio(platform.dataDir)
    private val peer by lazy { PairedDeck(platform) }
    private val random = SecureRandom()

    // ── who is asking ──
    private fun hostName(header: String?): String {
        val host = (header ?: "").trim().lowercase()
        if (host.startsWith("[")) return host.substringBefore("]") + "]"
        return if (host.contains(':')) host.substringBeforeLast(':') else host
    }

    private fun keyed(req: Request): Boolean {
        val want = engine.gate ?: return true
        val got = req.cookie(COOKIE) ?: return false
        return MessageDigest.isEqual(want.toByteArray(), got.toByteArray())
    }

    /** True unless a browser says the request came from another site. */
    private fun fromThisPage(req: Request): Boolean {
        val origin = req.header("origin")
        if (origin != null && origin.lowercase() != "http://" + (req.header("host") ?: "").lowercase()) return false
        return req.header("sec-fetch-site") in listOf(null, "same-origin", "none")
    }

    private fun send(status: Int, type: String, body: ByteArray, csp: String = "default-src 'none'; frame-ancestors 'none'", cache: String = "no-store") =
        Response(status, type, body, mapOf(
            "Content-Security-Policy" to csp,
            "Permissions-Policy" to "microphone=(self), camera=(self), geolocation=()",
            "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer", "Cache-Control" to cache))

    private fun plain(status: Int, words: String) = send(status, "text/plain; charset=utf-8", (words + "\n").toByteArray())
    private fun reply(status: Int, obj: JsonObject) = send(status, "application/json", obj.compact().toByteArray())
    private fun error(status: Int, words: String) = reply(status, json("error" to words))

    private fun refusal(req: Request): Response? {
        if (hostName(req.header("host")) !in HOSTS) return plain(403, "holon: this deck answers only to its own machine.")
        if (!keyed(req)) return plain(403, "holon: this deck answers only to its own window.")
        return null
    }

    override fun accept(req: Request, socket: WebSocket): Boolean {
        if (refusal(req) != null || req.path != "/ws") return false
        val origin = req.header("origin")
        if (origin != null && origin.lowercase() != "http://" + (req.header("host") ?: "").lowercase()) return false
        engine.harness.attach(socket)
        return true
    }

    override fun answer(req: Request): Response {
        // One write-only observation endpoint. A scoped single-purpose bearer
        // cannot authenticate any dashboard, model, settings or socket route.
        if(req.method=="POST"&&req.path=="/holon-event")return try{
            require(hostName(req.header("host")) in HOSTS && req.header("origin")==null && req.body.size<=1024)
            val auth=requireNotNull(req.header("authorization"))
            require(auth.startsWith("Bearer "))
            engine.life.ingress(auth.removePrefix("Bearer "),body(req,1024))
            plain(202,"accepted")
        }catch(_:Exception){plain(403,"refused")}
        refusal(req)?.let { return it }
        val host = req.header("host") ?: "127.0.0.1"
        return when (req.method) {
            "GET" -> when (req.path) {
                "/", "/index.html" -> if (small(req)) basic(host, req) else page(host, req.query["theme"] ?: "")
                "/basic" -> basic(host, req)
                "/identity" -> reply(200, identity())
                "/voice" -> reply(200, voice())
                "/studio" -> if (platform.unlocked() && fromThisPage(req)) studioRequest(null) else error(403,"Unlock first")
                "/settings" -> reply(200, engine.settings.load())
                "/icon-32.png", "/icon-256.png" -> PageFiles.bytes("icons/holon-" + req.path.substring(6))?.let { send(200, "image/png", it, cache = "max-age=86400") } ?: plain(404, "not found")
                "/connections" -> connections(req.query["theme"].orEmpty())
                "/api/state" -> reply(200, state(work = req.query["view"] == "work"))
                else -> plain(404, "not found")
            }
            "PUT", "POST", "DELETE" -> {
                if (!fromThisPage(req)) return error(403, "this is changed from the deck's own page")
                when {
                    req.method == "PUT" && req.path == "/studio" -> if (platform.unlocked()) studioRequest(req) else error(403,"Unlock first")
                    req.method == "PUT" && req.path == "/settings" -> putSettings(req)
                    req.method == "POST" && req.path == "/transcribe" -> transcribe(req)
                    req.method == "POST" && req.path == "/hear" -> hear(req)
                    req.path.startsWith("/api/") -> try { api(req) } catch (e: Refused) { error(400, e.message ?: "that could not be done") }
                    else -> plain(404, "not found")
                }
            }
            else -> plain(405, "not allowed")
        }
    }

    private fun body(req: Request, limit: Int = 64 * 1024): JsonObject {
        if ((req.header("content-type") ?: "").substringBefore(';').trim().lowercase() != "application/json") throw Refused("this is sent as application/json")
        if (req.body.size > limit) throw Refused("that is more than this deck will take in one request")
        return parseJson(req.body.toString(Charsets.UTF_8)).obj() ?: throw Refused("that is not a JSON object")
    }

    private fun studioRequest(req: Request?): Response = try {
        val (code, response) = studio.change(if (req == null) null else body(req, Studio.LIMIT))
        reply(code, response)
    } catch (_: Exception) { error(400, "Workspace unavailable. Original file kept.") }

    // ── the page ──
    private fun nonce(): String = ByteArray(16).also { random.nextBytes(it) }.let { B64.encode(it, url = true) }

    private fun fill(template: String, fill: Map<String, String>): String =
        Regex(fill.keys.joinToString("|") { Regex.escape(it) }).replace(template) { fill[it.value] ?: "" }

    // Hold only static APK resources. Each response gets a fresh nonce and
    // the current theme, workspace settings and socket address.
    private val dashboardTemplate by lazy { PageFiles.text("index.html") }
    private val dashboardAssets by lazy {
        fun mobile(name: String) = requireNotNull(Deck::class.java.classLoader?.getResourceAsStream("holon/mobile.$name")).bufferedReader().use { it.readText() }
        mapOf(
            "/*HOLON_STUDIO_JS*/" to listOf("instruments.js","life.js","native.js","social.js","front.js","pilot.js","web.js","evolution.js","skills.js","living.js","continuity.js","buddy.js","studio.js","media.js").joinToString("\n") { requireNotNull(PageFiles.text(it)) },
            "/*HOLON_STUDIO_CSS*/" to listOf("palettes.css","living.css","buddy.css","studio.css","media.css","web.css").joinToString("\n") { requireNotNull(PageFiles.text(it)) },
            "/*HOLON_DESKTOP_JS*/" to mobile("js"), "/*HOLON_DESKTOP_CSS*/" to mobile("css")
        )
    }

    private fun page(host: String, tryTheme: String): Response {
        val template = dashboardTemplate ?: return plain(500, "holon: index.html is missing")
        val settings = engine.settings.load()
        var theme = if (tryTheme in PageFiles.themes) tryTheme else settings["theme"].str() ?: PageFiles.PLAIN
        val (css, script) = PageFiles.themeParts(theme)
        if (css.isEmpty()) theme = PageFiles.PLAIN
        val player = platform.isolatedPlayerFrames()
        val config = json(
            "ws" to "ws://$host/ws", "android" to true, "youtube" to player, "sharePost" to player, "webWindow" to player, "pilotWindow" to platform.liveBrowser(),
            // The harness is this app: its connections are a page of the deck's own.
            "pre" to json("connections" to "http://$host/connections" + preview(tryTheme), "here" to true),
            "session" to settings["session"], "settings" to settings, "theme" to theme,
            "themes" to PageFiles.themes.map { (name, label) -> json("name" to name, "label" to label) },
        )
        val nonce = nonce()
        val html = fill(template, dashboardAssets + mapOf(
            "/*HOLON_CONFIG*/null" to config.forScript(), "/*HOLON_THEME_CSS*/" to css,
            "/*HOLON_THEME_JS*/" to script, "__NONCE__" to nonce))
        val frames = if (player) "https://www.youtube-nocookie.com/embed/" else "'none'"
        val csp = "default-src 'none'; script-src 'nonce-$nonce'; style-src 'unsafe-inline'; img-src 'self' https:; " +
            "media-src https:; frame-src $frames; " +
            "connect-src 'self' ws://$host; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        return send(200, "text/html; charset=utf-8", html.toByteArray(), csp)
    }

    /** The web view's version, where the request says: "… Chrome/37.0.0.0 Mobile Safari/537.36" is 37. */
    private fun webView(req: Request): Int? = Regex("\\bChrome/(\\d+)\\.").find(req.header("user-agent") ?: "")?.groupValues?.get(1)?.toIntOrNull()

    /** Is the deck's own page more than what is asking can show? (?face=full or ?face=basic says so outright.) */
    private fun small(req: Request): Boolean = when (req.query["face"]) {
        "basic" -> true
        "full" -> false
        else -> (webView(req) ?: FULL_FROM) < FULL_FROM
    }

    /**
     * The small page. Its policy lets an inline script run both ways: by its nonce where the web view
     * knows nonces, and by 'unsafe-inline' where it does not (a web view that knows nonces ignores that word).
     */
    private fun basic(host: String, req: Request): Response {
        val template = Deck::class.java.classLoader?.getResourceAsStream("holon/basic.html")?.use { it.readBytes().toString(Charsets.UTF_8) }
            ?: return plain(500, "holon: basic.html is missing")
        val settings = engine.settings.load()
        val nonce = nonce()
        val seen = webView(req)
        val config = json("ws" to "ws://$host/ws", "session" to settings["session"], "state" to state(), "release" to settings["ptt_release"],
            "webview" to (seen?.takeIf { it < FULL_FROM } ?: Skip), "needs" to FULL_FROM)
        val html = fill(template, mapOf("/*HOLON_STATE*/null" to config.forScript(), "__NONCE__" to nonce))
        val csp = "default-src 'none'; script-src 'unsafe-inline' 'nonce-$nonce'; style-src 'unsafe-inline'; img-src 'self'; " +
            "connect-src 'self' ws://$host; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        return send(200, "text/html; charset=utf-8", html.toByteArray(), csp)
    }

    // Only bundled names can cross into a link or an HTML attribute.
    private fun preview(name: String) = if (name in PageFiles.themes) "?theme=$name" else ""

    private fun connections(tryTheme: String): Response {
        val theme = sequenceOf(tryTheme, engine.settings.load()["theme"].str())
            .firstOrNull { it != null && it in PageFiles.themes } ?: PageFiles.PLAIN
        val template = Deck::class.java.classLoader?.getResourceAsStream("holon/connections.html")?.use { it.readBytes().toString(Charsets.UTF_8) }
            ?: return plain(500, "holon: connections.html is missing")
        val nonce = nonce()
        val html = fill(template, mapOf(
            "/*HOLON_STATE*/null" to state().forScript(), "__NONCE__" to nonce,
            "__HOLON_LOOK__" to theme, "__BACK__" to "/" + preview(tryTheme),
            "/*HOLON_PALETTES*/" to PageFiles.text("palettes.css").orEmpty()))
        val csp = "default-src 'none'; script-src 'nonce-$nonce'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; " +
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        return send(200, "text/html; charset=utf-8", html.toByteArray(), csp)
    }

    // ── what the deck is ──
    private fun identity(): JsonObject {
        val cfg = engine.config.mind
        val seen = engine.mind(false)
        val local = if (cfg.type == "local") platform.localMind()?.status() else null
        val model = if (cfg.type == "local") (local?.get("model").str() ?: seen.models.firstOrNull() ?: "") else cfg.model
        val url = if (cfg.type == "local") "this device" else cfg.baseUrl
        val wired = cfg.configured && (cfg.type != "local" || model.isNotEmpty())
        return json(
            "deck" to json("class" to "deck-android", "holon_rev" to platform.version),
            "body" to platform.body(),
            "mind" to (if (!wired) JsonNull else json(
                "model" to model, "engine" to ENGINE_NAME[cfg.type], "url" to url,
                // A model on this device is started when it is first spoken to: asleep is not unreachable.
                "reachable" to (seen.reachable || cfg.type == "local"), "served" to (seen.served || cfg.type == "local"), "wired" to true,
                "context" to seen.context, "models" to seen.models.take(40), "note" to (seen.error.ifEmpty { Skip }))),
            "live" to json("provider" to cfg.type, "model" to model, "url" to url),
        )
    }

    // ── ears ──
    private fun voice(): JsonObject {
        val ears = engine.config.ears
        val url = ears["url"].str().orEmpty()
        if (url.isNotEmpty() && platform.listener()?.strictOffline != true) {
            val name = ears["name"].str() ?: ""
            return try {
                val u = URL(url)
                Socket().use { it.connect(InetSocketAddress(u.host, if (u.port > 0) u.port else u.defaultPort), 1500) }
                json("available" to true, "name" to name)
            } catch (e: Exception) {
                json("available" to false, "name" to name, "reason" to "the deck's ears are not answering")
            }
        }
        val listener = platform.listener() ?: return json("available" to false, "reason" to "this deck has no ears")
        val why = listener.unavailable()
        return if (why == null) json("available" to true, "name" to listener.name, "how" to "device") else json("available" to false, "reason" to why)
    }

    private fun transcribe(req: Request): Response {
        val ears = engine.config.ears
        val url = ears["url"].str().orEmpty()
        if (url.isEmpty()) return error(503, "this deck has no voice model by address")
        if (platform.listener()?.strictOffline == true) return error(403,"On-device speech only")
        val wav = req.body
        if (wav.size > MAX_AUDIO) return error(413, "that is more than this deck will take in one request")
        if (wav.size < 44 || String(wav, 0, 4, Charsets.ISO_8859_1) != "RIFF" || String(wav, 8, 4, Charsets.ISO_8859_1) != "WAVE")
            return error(400, "audio must be a WAV recording")
        return try {
            reply(200, json("text" to Ears.transcribe(url, ears["model"].str() ?: "whisper-1", platform.secrets.get(Config.KEY_EARS), wav)))
        } catch (e: Ears.Said) {
            error(502, "the deck's ears refused the recording (HTTP ${e.status})")
        } catch (e: Exception) {
            error(502, "the deck's ears are not answering")
        }
    }

    private var hearing: String? = null
    private val retired = LinkedHashSet<String>()
    @Synchronized private fun hear(req: Request): Response {
        val listener = platform.listener() ?: return error(503, "this deck has no ears")
        val request = try { body(req) } catch (e: Refused) { return error(400, e.message ?: "bad request") }
        return try {
            val id = request["id"].str()?.take(80) ?: "legacy"
            val what = request["do"].str()
            if (what == "cancel" && id != "legacy") {
                retired.add(id)
                if (retired.size > 128) retired.remove(retired.first())
            }
            when (what) {
                "start" -> {
                    if (id in retired) return error(409, "recording cancelled")
                    listener.unavailable()?.let { return error(503, it) }
                    listener.start(id)
                    hearing = id
                    reply(200, json("hearing" to true))
                }
                "stop" -> {
                    if (hearing != id) return reply(200, json("text" to ""))
                    hearing = null
                    reply(200, json("text" to Ears.clean(listener.stop())))
                }
                "cancel" -> {
                    if (hearing == id) { listener.cancel(); hearing = null }
                    reply(200, json("hearing" to false))
                }
                else -> error(400, "do is start, stop or cancel")
            }
        } catch (e: Refused) {
            error(503, e.message ?: "the deck's ears are not answering")
        }
    }

    // ── settings ──
    private fun putSettings(req: Request): Response {
        if ((req.header("content-type") ?: "").substringBefore(';').trim().lowercase() != "application/json") return error(415, "settings are sent as application/json")
        if (req.body.size > DeckSettings.MAX_SETTINGS) return error(413, "that is more than this deck will take in one request")
        val change = parseJson(try { req.body.toString(Charsets.UTF_8) } catch (e: Exception) { "" }).obj() ?: return error(400, "that is not valid JSON")
        return try {
            reply(200, engine.settings.change(change))
        } catch (e: BadSetting) {
            error(400, e.message ?: "that setting is not valid")
        } catch (e: Exception) {
            error(500, "the deck could not save its settings (${e.message ?: e.javaClass.simpleName})")
        }
    }

    // ── the connections page ──

    /** Everything the connections page shows. No key is ever in it: only whether one is kept. */
    // The Work and Voice sheets need device status, never an archive scan.
    private fun state(work: Boolean = false): JsonObject {
        val cfg = engine.config.mind
        val seen = engine.mind(false)
        val off = if (work) emptySet() else engine.config.toolsOff
        return json(
            "version" to platform.version, "receipts" to engine.receipts.recent(),
            "name" to engine.config.name,
            "mind" to cfg.toJson().with("has_key" to platform.secrets.has(Config.KEY_MIND), "configured" to cfg.configured),
            "kinds" to MindConfig.TYPES.filter { it != "local" || platform.localMind() != null },
            "status" to json("reachable" to seen.reachable, "served" to seen.served, "models" to if (work) Skip else seen.models.take(200), "context" to seen.context,
                "context_from" to seen.contextFrom, "error" to seen.error, "at" to seen.at),
            "local" to (platform.localMind()?.status() ?: JsonNull),
            "ears" to engine.config.ears.with("has_key" to platform.secrets.has(Config.KEY_EARS), "now" to voice(),
                "offline" to (platform.listener()?.strictOffline == true), "onDevice" to (platform.listener()?.hasOnDevice == true),
                "device" to (platform.listener()?.let { json("name" to it.name, "unavailable" to (it.unavailable() ?: Skip)) } ?: JsonNull)),
            "search" to json("has_key" to platform.secrets.has(Config.KEY_SEARCH), "browser" to (platform.renderer() != null)),
            "confirm" to engine.config.confirm,
            "pace" to engine.config.pace,
            "tools" to if (work) Skip else engine.allTools().map { t ->
                json("name" to t.name, "group" to t.group, "about" to t.description.substringBefore(". ").take(160), "off" to (t.name in off),
                    "unavailable" to (t.unavailable() ?: Skip), "asks" to (t.risk(JsonObject(emptyMap())) != null))
            },
            "permissions" to platform.permissions().map {
                json("name" to it.name, "label" to it.label, "why" to it.why, "granted" to it.granted, "how" to it.how, "steps" to (it.steps.ifEmpty { Skip }))
            },
            "session" to if (work) Skip else engine.settings.load()["session"],
            "sessions" to if (work) Skip else engine.sessions.list(60).map {
                json("id" to it.id, "title" to it.title, "updated" to it.updated, "messages" to it.messages, "busy" to engine.harness.busy(it.id))
            },
            "memory" to if (work) Skip else engine.memory.all().map { json("name" to it.name, "about" to it.description, "type" to it.type) },
        )
    }

    private fun api(req: Request): Response {
        val secrets = platform.secrets
        /** A key as sent: absent → unchanged, null or "" → forgotten, text → kept. */
        fun key(o: JsonObject, field: String, name: String) {
            if (field !in o) return
            val v = o[field]
            secrets.set(name, if (v is JsonNull) null else v.str()?.trim())
        }
        when (req.method + " " + req.path) {
            "PUT /api/mind" -> {
                val o = body(req)
                val cfg = MindConfig.from(o)
                if (cfg.type == "local" && platform.localMind() == null) throw Refused("this machine cannot run a model itself")
                cfg.addressIssue()?.let { throw Refused(it) }
                key(o, "key", Config.KEY_MIND)
                engine.config.mind = Probe.settle(cfg, secrets.get(Config.KEY_MIND))
                engine.forgetMind()
                engine.mind(true)
            }
            "POST /api/mind/look" -> { engine.forgetMind(); engine.mind(true) }
            "POST /api/mind/test" -> return reply(200, test())
            "PUT /api/ears" -> {
                val o = body(req)
                val url = MindConfig.clean(o["url"].str() ?: "")
                engine.config.ears = json("url" to url, "model" to (o["model"].str()?.trim()?.take(80) ?: ""), "name" to (o["name"].str()?.trim()?.take(40) ?: ""))
                key(o, "key", Config.KEY_EARS)
            }
            "PUT /api/prefs" -> {
                val o = body(req)
                o["confirm"].str()?.let { engine.config.confirm = it }
                o["pace"].str()?.let { engine.config.pace = it }
                o["name"].str()?.let { engine.config.name = it }
                o["tools_off"].arr()?.let { list -> engine.config.toolsOff = list.mapNotNull { it.str() }.filter { n -> engine.allTools().any { it.name == n } }.toSet() }
                key(o, "search_key", Config.KEY_SEARCH)
            }
            "POST /api/peer" -> return reply(200,peer.request(body(req)))
            "POST /api/speech" -> {
                val listener = platform.listener() ?: throw Refused("No recognizer")
                listener.offline(body(req)["route"].str() == "local")
            }
            "POST /api/practice" -> {
                val sample = FieldLog.practice()
                val copy = sample.output.copyOf()
                val ok = sample.verify(sample.source,copy) && !sample.verify(copy,copy)
                return reply(200, json("verified" to ok, "row" to sample.row, "count" to sample.prior+1))
            }
            "POST /api/recall" -> {
                val term = body(req)["query"].str().orEmpty().trim().take(120)
                if (term.isEmpty()) throw Refused("Enter a search term.")
                val results = engine.memory.all().filter { (it.name+" "+it.body).contains(term,true) }
                return reply(200,json("notes" to results.take(10).map { it.name+" · "+it.body.take(500) }))
            }
            "POST /api/reflex" -> {
                if (engine.harness.busy()) throw Refused("Finish the active job first.")
                val q = body(req)["query"].str().orEmpty().trim().take(1600)
                if (q.isBlank()) throw Refused("Ask one short question.")
                val local = platform.localMind() ?: throw Refused("Local model unavailable.")
                val config = MindConfig("local","","local",maxTokens=192)
                val base = local.ensure(engine.config.mind.context) + "/v1"
                val start = System.nanoTime()
                var first = 0L
                val sink = object : Sink {
                    override fun text(piece: String) { if (first == 0L) first = System.nanoTime() }
                    override fun thinking(piece: String) {}
                }
                val answer = Minds.ask(config,local.key(),"Answer briefly. You have no tools.",listOf(Msg("user",q)),emptyList(),sink,Abort(),base)
                return reply(200,json("reply" to answer.text.take(3000),"ms" to ((maxOf(start,first)-start)/1000000)))
            }
            "POST /api/permission" -> platform.askPermission(body(req)["name"].str() ?: throw Refused("which permission?"))
            "POST /api/smart-pull" -> return reply(200, smartPull.request(body(req)))
            "POST /api/local" -> {
                val local = platform.localMind() ?: throw Refused("this machine cannot run a model itself")
                val o = body(req)
                when (o["do"].str()) {
                    "download" -> local.download(o["url"].str()?.trim()?.takeIf { it.startsWith("https://") } ?: throw Refused("a model is fetched from an https address"))
                    "cancel" -> local.cancelDownload()
                    "choose" -> {
                        if (!local.choose(o["name"].str() ?: "")) throw Refused("no such model on this device")
                        engine.config.clearSmartPull()
                    }
                    "remove" -> if (!local.remove(o["name"].str() ?: "")) throw Refused("no such model on this device")
                    "stop" -> local.stop()
                    "start" -> local.ensure(engine.config.mind.context)
                    else -> throw Refused("do is download, cancel, choose, remove, start or stop")
                }
                engine.forgetMind()
            }
            "POST /api/chats" -> {
                if(!platform.unlocked() || engine.harness.hasControl()) throw Refused("Return to an unlocked, idle deck.")
                val current=engine.settings.load()["session"].str()?:Sessions.FIRST
                return reply(200,engine.sessions.conversations(body(req),current,engine.harness::chatInUse))
            }
            "DELETE /api/session" -> {
                val id = req.query["id"] ?: throw Refused("which conversation?")
                if (engine.harness.busy(id)) throw Refused("that conversation is in the middle of a turn")
                if (!engine.sessions.delete(id)) throw Refused("no such conversation")
                if (engine.settings.load()["session"].str() == id) engine.settings.change(json("session" to null))
            }
            "DELETE /api/memory" -> if (!engine.memory.delete(req.query["name"] ?: "")) throw Refused("no such memory")
            else -> return plain(404, "not found")
        }
        return reply(200, state())
    }

    /** One small request to the mind as it is set up, to show that it answers. */
    private fun test(): JsonObject {
        val cfg = engine.config.mind
        val began = System.nanoTime()
        return try {
            var base: String? = null
            if (cfg.type == "local") base = (platform.localMind() ?: throw Refused("this machine cannot run a model itself")).ensure(cfg.context) + "/v1"
            val said = StringBuilder()
            val turn = Minds.ask(cfg, engine.mindKey(cfg), "", listOf(Msg("user", "Reply with one word: ready")), emptyList(),
                object : Sink { override fun text(piece: String) { said.append(piece) }; override fun thinking(piece: String) {} }, Abort(), base)
            engine.forgetMind()
            json("ok" to true, "said" to turn.text.take(200), "ms" to (System.nanoTime() - began) / 1_000_000, "tok_s" to (turn.tokS?.let { (it * 10).toInt() / 10.0 } ?: Skip))
        } catch (e: Exception) {
            json("ok" to false, "error" to (e.message ?: "the mind did not answer"), "ms" to (System.nanoTime() - began) / 1_000_000)
        }
    }

    companion object {
        const val COOKIE = "holon_key"
        private val HOSTS = setOf("localhost", "127.0.0.1")
        /**
         * The oldest web view the deck's own page is given to: version 84 (mid 2020), the first that lays the page out as
         * it is written (space between things in a row, sizes that are the smaller of two). An older one is given the small
         * page. A phone of any Android from 5 on that has taken a web view update since then has a newer one than this.
         */
        const val FULL_FROM = 84
        private const val MAX_AUDIO = 4 * 1024 * 1024
        private val ENGINE_NAME = mapOf("openai" to "openai-style", "azure" to "azure", "anthropic" to "anthropic", "ollama" to "ollama", "local" to "on this device")
    }
}

/** Speech to text by address: a whisper.cpp server's /inference, or any OpenAI-style transcription endpoint. */
object Ears {
    class Said(val status: Int) : Exception("HTTP $status")

    /** What was said, without what a speech model adds when nothing was: "[BLANK_AUDIO]", "(silence)". */
    fun clean(text: String): String = text.replace(Regex("\\[[^\\]]*\\]|\\([^)]*\\)"), " ").replace(Regex("\\s+"), " ").trim()

    private const val NO_SPEECH = 0.6

    /** The words in a transcription response, without any segment the model itself rates as probably not speech. */
    fun heard(data: JsonObject?): String {
        if (data == null) throw IllegalStateException("the voice service answered, but not with text")
        val segments = data["segments"].arr()
        if (segments != null && segments.isNotEmpty() && segments.all { it is JsonObject }) {
            return clean(segments.filter { (it["no_speech_prob"].num() ?: 0.0) < NO_SPEECH }.mapNotNull { it["text"].str() }.joinToString(""))
        }
        return clean(data["text"].str() ?: throw IllegalStateException("the voice service answered, but not with text"))
    }

    private fun ask(url: String, model: String, key: String?, wav: ByteArray, form: String): JsonObject? {
        val boundary = "holon" + java.util.UUID.randomUUID().toString().replace("-", "")
        val out = java.io.ByteArrayOutputStream()
        fun field(name: String, value: String) = out.write("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n".toByteArray())
        field("response_format", form); field("temperature", "0"); field("model", model)
        out.write("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n".toByteArray())
        out.write(wav); out.write("\r\n--$boundary--\r\n".toByteArray())
        val headers = mapOf("Content-Type" to "multipart/form-data; boundary=$boundary") + (if (key.isNullOrBlank()) emptyMap() else mapOf("Authorization" to "Bearer $key"))
        val reply = Http.call(url, "POST", headers, out.toByteArray(), timeoutMs = 60_000)
        if (!reply.ok) throw Said(reply.status)
        return parseJson(reply.text()).obj()
    }

    fun transcribe(url: String, model: String, key: String?, wav: ByteArray): String {
        try {
            return heard(ask(url, model, key, wav, "verbose_json"))      // asked for in full, so the model's own doubt comes with the words
        } catch (e: Said) {
            if (e.status !in listOf(400, 415, 422)) throw e
        }
        return heard(ask(url, model, key, wav, "json"))                  // a service that only speaks the plain form
    }
}
