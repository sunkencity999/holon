package holon.engine

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import java.io.File

// The deck's few interface settings and its looks — the same rules as the
// dashboard that serves this page on a desk (ambient/server.py), kept in step
// with it by hand: what one accepts, the other accepts.

/** The page and its looks, as carried in the build (resources under holon/page). */
object PageFiles {
    private fun stream(path: String) = PageFiles::class.java.classLoader?.getResourceAsStream("holon/page/$path")
    fun text(path: String): String? = try { stream(path)?.use { it.readBytes().toString(Charsets.UTF_8) } } catch (e: Exception) { null }
    fun bytes(path: String): ByteArray? = try { stream(path)?.use { it.readBytes() } } catch (e: Exception) { null }

    const val PLAIN = "plain"
    const val STARTS_IN = "yako"
    private val THEME_NAME = Regex("[a-z][a-z0-9-]{0,31}")
    private val LABEL = Regex("\\s*/\\*\\s*label:\\s*(.{1,40}?)\\s*\\*/.*")

    /** name → label for every look this deck can wear, plain first. */
    val themes: Map<String, String> by lazy {
        val found = LinkedHashMap<String, String>()
        found[PLAIN] = PLAIN
        val names = (text("themes.list") ?: "").lines().map { it.trim() }.filter { THEME_NAME.matches(it) && it != PLAIN }
        for (name in names.sortedWith(compareBy({ it != STARTS_IN }, { it }))) {
            val css = text("themes/$name.css") ?: continue
            found[name] = LABEL.matchEntire(css.lineSequence().firstOrNull() ?: "")?.groupValues?.get(1) ?: name
        }
        found
    }

    val defaultTheme: String get() = if (STARTS_IN in themes) STARTS_IN else PLAIN

    /** (css, js) of a look; two empty strings for plain and for a look that could close the tag it is written into. */
    fun themeParts(name: String): Pair<String, String> {
        if (name == PLAIN || name !in themes) return "" to ""
        val parts = ArrayList<String>()
        for ((ext, closer) in listOf(".css" to "</style", ".js" to "</script")) {
            val text = text("themes/$name$ext") ?: ""
            if (text.lowercase().contains(closer) || text.contains("<!--")) return "" to ""
            parts.add(text)
        }
        if (name != STARTS_IN && "/* base: yako */" in parts[0].lineSequence().take(2)) {
            val (base, cockpit) = themeParts("yako")
            return if (base.isEmpty() || cockpit.isEmpty()) "" to "" else (base + "\n" + parts[0]) to cockpit
        }
        return parts[0] to parts[1]
    }
}

class BadSetting(message: String) : Exception(message)

class DeckSettings(dir: File, private val sessions: Sessions) {
    private val file = File(dir, "deck-settings.json")

    private fun clean(raw: JsonObject): JsonObject {
        var theme = PageFiles.defaultTheme
        if ("theme" in raw) {
            theme = raw["theme"].str()?.takeIf { it in PageFiles.themes }
                ?: throw BadSetting("this deck has no look by that name (it has: " + PageFiles.themes.keys.joinToString(", ") + ")")
        }
        var ptt = DEFAULT_PTT
        var chosen = false
        val given = raw["ptt"]
        if (given != null && given !is JsonNull) {              // null: nobody's choice, the deck's default
            val code = given["code"].str() ?: throw BadSetting("the talk key needs a key code")
            if (!KEY_CODE.matches(code)) throw BadSetting("that is not a key this deck recognises")
            val mods = MODIFIERS.associateWith { m ->
                val v = given[m]
                if (v == null) false else v.bool() ?: throw BadSetting("modifiers are true or false")
            }
            if (code in RESERVED_BARE && mods.values.none { it })
                throw BadSetting("$code on its own is needed for typing — add a modifier, or pick another key")
            ptt = json("code" to code, "ctrl" to mods["ctrl"], "alt" to mods["alt"], "shift" to mods["shift"], "meta" to mods["meta"])
            chosen = raw["ptt_chosen"].bool() ?: (ptt != DEFAULT_PTT)
        }
        var release = "send"
        if ("ptt_release" in raw) {
            release = raw["ptt_release"].str()?.takeIf { it == "send" || it == "fill" } ?: throw BadSetting("ptt_release is \"send\" or \"fill\"")
        }
        var session = Sessions.FIRST
        val named = raw["session"]
        if (named != null && named !is JsonNull) {              // null: the deck's first conversation
            session = named.str()?.takeIf { Sessions.valid(it) } ?: throw BadSetting("that is not the name of a conversation")
        }
        return json("ptt" to ptt, "ptt_release" to release, "theme" to theme, "ptt_chosen" to chosen, "session" to session)
    }

    @Synchronized
    fun load(): JsonObject {
        var stored = Files.readJson(file)
        if (stored["theme"].str() !in PageFiles.themes) stored = stored.with("theme" to Skip)   // a look that was removed
        return try { clean(stored) } catch (e: BadSetting) { clean(JsonObject(emptyMap())) }   // a damaged file is not a broken deck
    }

    /** Apply a change that names one setting or several. Returns the settings as stored. Throws [BadSetting]. */
    @Synchronized
    fun change(asked: JsonObject): JsonObject {
        var change = asked.with("ptt_chosen" to Skip)
        if ("ptt" in change) change = change.with("ptt_chosen" to (change["ptt"] !is JsonNull))
        if (change["session"].str() == "new") change = change.with("session" to sessions.create())
        val lookChosen = "theme" in change || Files.readJson(file)["theme"].str() in PageFiles.themes
        val settings = clean(JsonObject(load() + change))
        // What nobody has chosen is not written down, so the deck's defaults keep deciding it.
        val unchosen = HashSet<String>()
        if (!lookChosen) unchosen.add("theme")
        if (settings["ptt_chosen"].bool() != true) { unchosen.add("ptt"); unchosen.add("ptt_chosen") }
        if (settings["session"].str() == Sessions.FIRST) unchosen.add("session")
        Files.writeText(file, JsonObject(settings.filterKeys { it !in unchosen }).pretty() + "\n")
        return settings
    }

    companion object {
        private val DEFAULT_PTT = json("code" to "Space", "ctrl" to true, "alt" to false, "shift" to false, "meta" to false)
        private val MODIFIERS = listOf("ctrl", "alt", "shift", "meta")
        private val KEY_CODE = Regex("[A-Za-z][A-Za-z0-9]{0,31}")
        private val RESERVED_BARE = setOf("Enter", "NumpadEnter", "Escape", "Tab", "Backspace", "Delete")
        const val MAX_SETTINGS = 4096
    }
}
