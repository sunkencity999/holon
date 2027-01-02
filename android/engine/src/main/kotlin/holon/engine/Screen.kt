package holon.engine

import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap

// The deck's hands: what is on the device's screen, in any app, and how the
// deck acts on it. The device gives a tree of what is there (its accessibility
// layer's); everything a mind sees and says about it is worked out here, where
// it can be tested without a phone.
//
// Four rules run through it.
//
//   The mind is shown names, not pixels: an outline of what can be read and
//   pressed, each pressable thing with a number that stays its number from one
//   look to the next.
//
//   A step that sends, pays, deletes or lets something in is shown to the
//   person first, and so is any step in an app that guards something (a bank,
//   a password manager).
//
//   The person's own touch wins: once they touch the screen, the deck's hands
//   are off it until they speak again.
//
//   The deck works on itself only by the person's leave, and never answers
//   for them: with a yes for the turn its hands may work its own settings and
//   its Home panels. The conversation, the box the person speaks in, the card
//   that asks for approval and the way to the connections are never pressed.

class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val x: Int get() = (left + right) / 2
    val y: Int get() = (top + bottom) / 2
    val area: Long get() = maxOf(0, right - left).toLong() * maxOf(0, bottom - top)
    fun holds(px: Int, py: Int): Boolean = px in left until right && py in top until bottom
    override fun toString() = "$left,$top–$right,$bottom"
    companion object { val NONE = Box(0, 0, 0, 0) }
}

/** One thing on the screen, as the device describes it. (Java callers may leave out the later fields, as Kotlin ones do.) */
class UiNode @JvmOverloads constructor(
    val role: String,                   // button, field, text, image, switch, checkbox, radio, slider, list, tab, link, web, group
    val label: String = "",             // what it says, or is described as
    val value: String = "",             // what a field holds; where a slider stands
    val hint: String = "",
    val flags: Int = 0,
    val box: Box = Box.NONE,
    val children: List<UiNode> = emptyList(),
    val handle: Any? = null,            // the device's own reference to it, for acting on it
    val id: String = "",                // the name the app's own code gave it, where the device tells it (a page's element id)
) {
    fun has(flag: Int): Boolean = flags and flag != 0
    val pressable: Boolean get() = has(CLICK) || has(CHECKABLE)
    val editable: Boolean get() = has(EDIT)
    val active: Boolean get() = pressable || editable || has(LONG)

    companion object {
        const val CLICK = 1; const val LONG = 2; const val EDIT = 4; const val SCROLL = 8; const val CHECKABLE = 16
        const val CHECKED = 32; const val FOCUSED = 64; const val SELECTED = 128; const val DISABLED = 256; const val PASSWORD = 512
    }
}

/** The screen at one moment: which app is in front, and what it shows. */
class UiScreen @JvmOverloads constructor(
    val app: String, val pkg: String, val title: String, val width: Int, val height: Int, val nodes: List<UiNode>,
    val own: Boolean = false,           // the deck's own window is what is in front
    val keyboard: Boolean = false,
    val window: String = "",
)

/** The deck's hands, as a device gives them. */
interface Hands {
    /** Null when the deck can see and operate the screen; otherwise why not, with the way to allow it. */
    fun unavailable(): String?

    /** What is on screen now. Throws [Refused] when the screen cannot be read just now (and for no other reason). */
    fun look(): UiScreen

    /** Do one thing to one thing: click, long_click, focus, scroll_forward, scroll_backward, set_text, enter. False when the device would not. */
    fun act(node: UiNode, what: String, text: String? = null): Boolean

    /** A finger on the glass: one point is a press held for [ms]; more is a stroke through them taking [ms]. */
    fun touch(points: List<Pair<Int, Int>>, ms: Long): Boolean

    /** The device's own buttons this device has, by name: back, home, recents, notifications, quick_settings, lock, power. */
    val keys: List<String>
    fun press(key: String): Boolean

    /** Open an app by the name a person would say. Returns the name of what was opened. Throws [Refused]. */
    fun open(name: String): String

    /** Show the person where the deck is acting or pointing: a ring there, and words beside it, for [ms]. */
    fun mark(box: Box?, words: String = "", ms: Long = 0) {}

    /** True once the person has touched the screen themselves since the turn began. */
    fun taken(): Boolean = false
}

// ── the outline ───────────────────────────────────────────────────────

/**
 * Numbers that stay with what they name, from one look to the next: while the
 * same place is in front, and again when the mind comes back to a place it was
 * in a moment ago (into a screen and back out is the commonest thing it does).
 */
class Refs {
    private class Place { val numbers = HashMap<String, Int>(); var next = 1 }

    /** The last few places looked at, the most lately seen kept longest. */
    private val places = object : LinkedHashMap<String, Place>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Place>?): Boolean = size > KEPT
    }

    @Synchronized fun number(place: String, key: String): Int {
        val here = places[place] ?: Place().also { places[place] = it }
        return here.numbers.getOrPut(key) { here.next++ }
    }

    private companion object { const val KEPT = 8 }
}

class Outline(val screen: UiScreen, val items: List<Item>, val more: Int) {
    class Item(val n: Int, val node: UiNode, val depth: Int, val role: String, val label: String, val state: String, val key: String) {
        val line: String get() = buildString {
            repeat(depth) { append("  ") }
            if (n > 0) append('[').append(n).append("] ")
            if (n > 0 || role != "text") append(role).append(' ')
            append('"').append(label).append('"')
            if (state.isNotEmpty()) append(' ').append(state)
        }
    }

    val place: String get() = screen.pkg + "|" + screen.title + "|" + screen.window
    val head: String get() = "Screen: " + screen.app + (if (screen.title.isNotBlank() && screen.title != screen.app) " — " + screen.title else "") +
        (if (screen.keyboard) "  (the keyboard is up)" else "")

    fun text(): String = buildString {
        append(head).append('\n')
        if (items.isEmpty()) append("(nothing here can be read: a picture, a video or a game draws this screen, and the deck cannot operate it by sight)")
        else append(items.joinToString("\n") { it.line })
        if (more > 0) append("\n… and ").append(more).append(" more; scroll to bring them up.")
    }

    fun byNumber(n: Int): Item? = items.firstOrNull { it.n == n }

    /** The thing a mind means by a name: said exactly, else beginning so, else containing it; a thing that can be pressed before one that cannot. */
    fun byName(said: String): Item? {
        var want = said.trim().trim('"', '“', '”', '\'')
        var role: String? = null
        Regex("^([a-z]+):\\s*(.+)$").matchEntire(want)?.let { m -> if (m.groupValues[1] in ROLES) { role = m.groupValues[1]; want = m.groupValues[2] } }
        val w = want.lowercase()
        if (w.isEmpty()) return null
        val pool = items.filter { role == null || it.role == role }.sortedBy { if (it.n > 0) 0 else 1 }
        fun unique(test: (Item) -> Boolean): Item? {
            val candidates = pool.filter(test)
            val best = candidates.filter { it.n > 0 }.ifEmpty { candidates }
            if (best.size > 1) throw Refused("Several targets match. Inspect again and choose a unique number. No action ran. Candidates in the last view: ${best.filter { it.n>0 }.take(6).joinToString { "#${it.n} ${it.role}" }}")
            return best.singleOrNull()
        }
        return unique { it.label.lowercase() == w }
            ?: unique { it.label.lowercase().startsWith(w) }
            ?: unique { it.label.lowercase().contains(w) }
            ?: unique { it.node.hint.lowercase().contains(w) }
    }

    /** What is under a point: the smallest thing there that can be pressed, else the smallest thing there at all. */
    fun at(x: Int, y: Int): Item? {
        val there = items.filter { it.node.box.holds(x, y) }
        return there.filter { it.n > 0 }.minByOrNull { it.node.box.area } ?: there.minByOrNull { it.node.box.area }
    }

    /** Every word on the screen, top to bottom, for reading rather than pressing. */
    fun words(): String = items.map { (it.label + (if (it.node.value.isNotBlank() && it.node.value != it.label) ": " + it.node.value else "")).trim() }
        .filter { it.isNotEmpty() && it != UNNAMED }.joinToString("\n")

    companion object {
        const val UNNAMED = "(unnamed)"
        const val MOST = 140
        val ROLES = setOf("button", "field", "text", "image", "switch", "checkbox", "radio", "slider", "list", "tab", "link", "web", "group", "dropdown")

        private fun clip(s: String, n: Int = 160) = s.replace(Regex("\\s+"), " ").trim().let { if (it.length > n) it.take(n - 1) + "…" else it }

        /** The words of everything inside that cannot itself be pressed: what a row says, when the row is the button. */
        private fun inside(node: UiNode, out: ArrayList<String>, used: MutableSet<UiNode>) {
            for (c in node.children) {
                if (c.active) continue
                if (c.label.isNotBlank()) { out.add(clip(c.label, 80)); used.add(c) }
                inside(c, out, used)
            }
        }

        private fun state(node: UiNode): String {
            val bits = ArrayList<String>()
            if (node.editable) {
                if (node.has(UiNode.PASSWORD)) bits.add("a password")
                else if (node.value.isNotBlank()) bits.add("holds \"" + clip(node.value, 120) + "\"")
                else bits.add("empty")
            } else if (node.value.isNotBlank() && node.value != node.label) bits.add(clip(node.value, 60))
            if (node.has(UiNode.CHECKABLE)) bits.add(if (node.has(UiNode.CHECKED)) "on" else "off")
            if (node.has(UiNode.SELECTED)) bits.add("selected")
            if (node.has(UiNode.FOCUSED) && node.editable) bits.add("has the keyboard")
            if (node.has(UiNode.DISABLED)) bits.add("disabled")
            if (node.has(UiNode.SCROLL)) bits.add("scrolls")
            return if (bits.isEmpty()) "" else "(" + bits.joinToString(", ") + ")"
        }

        fun of(screen: UiScreen, refs: Refs): Outline {
            val items = ArrayList<Item>()
            val seen = HashMap<String, Int>()
            val used = HashSet<UiNode>()
            var dropped = 0
            val place = screen.pkg + "|" + screen.title

            fun add(node: UiNode, depth: Int, role: String, label: String, numbered: Boolean) {
                if (items.size >= MOST) { dropped++; return }
                val name = label.ifBlank { UNNAMED }
                val base = "$role|$name"
                val nth = seen.getOrElse(base) { 0 }
                seen[base] = nth + 1
                val key = "$base|$nth"
                items.add(Item(if (numbered) refs.number(place, key) else 0, node, depth, role, name, state(node), key))
            }

            fun walk(node: UiNode, depth: Int) {
                if (node in used) { for (c in node.children) walk(c, depth); return }
                when {
                    node.active -> {
                        val said = ArrayList<String>()
                        inside(node, said, used)
                        val own = clip(node.label)
                        val rest = said.filter { it.isNotBlank() && !own.contains(it, ignoreCase = true) }.distinct()
                        val label = when {
                            own.isNotBlank() && rest.isEmpty() -> own
                            own.isNotBlank() -> clip(own + " — " + rest.joinToString(" — "))
                            rest.isNotEmpty() -> clip(rest.joinToString(" — "))
                            else -> clip(node.hint)
                        }
                        add(node, depth, if (node.pressable && node.role in setOf("group", "text", "image")) "button" else node.role, label, true)
                        for (c in node.children) walk(c, depth + 1)
                    }
                    node.has(UiNode.SCROLL) -> {
                        add(node, depth, if (node.role in setOf("list", "web")) node.role else "list", clip(node.label), true)
                        for (c in node.children) walk(c, depth + 1)
                    }
                    node.label.isNotBlank() || node.value.isNotBlank() -> {
                        add(node, depth, if (node.role == "image") "image" else "text", clip(node.label.ifBlank { node.value }), false)
                        for (c in node.children) walk(c, depth)
                    }
                    else -> for (c in node.children) walk(c, depth)
                }
            }
            for (n in screen.nodes) walk(n, 0)
            return Outline(screen, items, dropped)
        }

        /**
         * What changed between two looks at the same place, in a few lines. Null when
         * the place itself changed, or so much did that the whole outline says it better.
         */
        fun changes(before: Outline, after: Outline): String? {
            if (before.place != after.place) return null
            val was = before.items.associateBy { it.key }
            val now = after.items.associateBy { it.key }
            val lines = ArrayList<String>()
            for (i in after.items) {
                val old = was[i.key]
                if (old == null) lines.add("+ " + i.line.trim())
                else if (old.state != i.state) lines.add("~ " + i.line.trim())
            }
            for (i in before.items) if (i.key !in now) lines.add("- " + i.line.trim())
            if (lines.isEmpty()) return "Nothing on the screen changed."
            if (lines.size > 24 || lines.size > maxOf(6, after.items.size * 6 / 10)) return null
            return "What changed (+ new, - gone, ~ different):\n" + lines.joinToString("\n")
        }
    }
}

// ── what is asked about first ─────────────────────────────────────────

object Care {
    /** Words on a button that send, spend, remove or let something in. */
    private val RISKY = Regex("(?i)\\b(send|sent|reply|post|publish|tweet|share|submit|delete|remove|erase|wipe|reset|format|uninstall|install|" +
        "pay|buy|purchase|order|checkout|check out|donate|transfer|withdraw|book|reserve|subscribe|unsubscribe|call|dial|" +
        "sign out|log out|logout|allow|grant|accept|agree|permit|turn off|disable|block|clear all|factory|empty trash|discard)\\b")
    private val YES = Regex("(?i)^(ok|okay|yes|confirm|continue|proceed|done|got it)$")

    /** Apps that guard something: every step in them is asked about, looking included. */
    private val GUARDED = Regex("(?i)bank|wallet|authenticator|authy|password|1password|bitwarden|keepass|lastpass|dashlane|paypal|venmo|cash ?app|coinbase|" +
        "binance|crypto|\\bpay\\b|keychain|\\botp\\b|\\b2fa\\b")

    fun guarded(screen: UiScreen): Boolean = GUARDED.containsMatchIn(screen.app) || GUARDED.containsMatchIn(screen.pkg)

    // Leave Android's special access switch to the person, including on a chained screen call.
    private val WRITE_ACCESS = Regex("(?i)(?:modify|change|write) system settings|manage_write_settings|writesettingsdetails")
    fun writeAccess(outline: Outline): Boolean {
        val screen = outline.screen
        return screen.pkg.contains("settings", ignoreCase = true) &&
            (WRITE_ACCESS.containsMatchIn(screen.title) || outline.items.any { WRITE_ACCESS.containsMatchIn(it.label) })
    }

    /** Why pressing this should be asked about first; null when it need not be. */
    fun pressing(item: Outline.Item, outline: Outline): String? {
        val app = outline.screen.app
        if (RISKY.containsMatchIn(item.label)) return "this presses \"${item.label.take(60)}\" in $app"
        // "OK" under a question about deleting is the delete.
        if (YES.matches(item.label.trim()) && outline.items.size <= 14) {
            val about = outline.items.firstOrNull { it.n == 0 && RISKY.containsMatchIn(it.label) }
            if (about != null) return "this presses \"${item.label}\" in $app, under: \"${about.label.take(100)}\""
        }
        return null
    }

    /** Why typing here should be asked about first. */
    fun typing(item: Outline.Item, outline: Outline, enter: Boolean): String? {
        if (item.node.has(UiNode.PASSWORD)) return "this types into a password field in ${outline.screen.app}"
        if (enter && !Regex("(?i)search|find|look up|address|url|web").containsMatchIn(item.label + " " + item.node.hint))
            return "this types into \"${item.label.take(40)}\" in ${outline.screen.app} and presses enter, which may send it"
        return null
    }
}

// ── the deck's own page ───────────────────────────────────────────────

/**
 * What of the deck's own page its hands may work: its settings and its Home
 * panels, and the named buttons that open them. A thing is placed by the names
 * the page's own code gave its parts (element ids), which the web view tells.
 * Where it tells none, nothing of the page is the hands' to press. What a
 * conversation holds cannot give itself such a name: a part is placed by what
 * it is inside, and everything a mind or a web page wrote is inside the log.
 */
object Own {
    private const val PANEL = "settings"
    private val SURFACES = setOf(PANEL, "studio")
    private val OPENERS = setOf("talkset", "studioToggle", "studioHeartbeat")
    fun opener(item: Outline.Item) = item.node.id in OPENERS && item.node.pressable
    /** The ways to the connections page: the mind, the keys, the tools, what the deck asks first. */
    private val DOORS = setOf("door", "doorconn", "doorpre", "doormem", "doorwrite")
    /** Where the person speaks to the deck. */
    private val SPEECH = setOf("f", "box", "go", "mic")
    /** What the conversation holds, the card that asks for approval among it. */
    private val TALK = setOf("log", "review", "camera-review", "stop")

    class Plan(val open: Set<UiNode>, val doors: Set<UiNode>, val speech: Set<UiNode>, val named: Boolean, val panel: Set<UiNode> = emptySet())

    fun plan(screen: UiScreen): Plan {
        val open = HashSet<UiNode>(); val doors = HashSet<UiNode>(); val speech = HashSet<UiNode>(); val panel = HashSet<UiNode>()
        var named = false
        fun walk(n: UiNode, state: Int, settings: Boolean = false) {
            if (n.id.isNotEmpty()) named = true
            // What is inside the conversation stays the conversation's, whatever it calls itself.
            val now = when {
                state == 3 || n.id in TALK -> 3
                state == 1 || n.id in DOORS -> 1
                state == 2 || n.id in SPEECH -> 2
                state == 4 || n.id in SURFACES || n.id in OPENERS -> 4
                else -> 0
            }
            val inPanel = now == 4 && (settings || n.id == PANEL)
            when (now) { 1 -> doors.add(n); 2 -> speech.add(n); 4 -> open.add(n) }
            if (inPanel) panel.add(n)
            for (c in n.children) walk(c, now, inPanel)
        }
        for (n in screen.nodes) walk(n, 0)
        return Plan(open, doors, speech, named, panel)
    }

    /** Why the deck's hands may not work this thing; null when they may. */
    fun closed(item: Outline.Item, plan: Plan): String? = when {
        item.node in plan.open -> null
        item.node in plan.doors -> "that leads to the connections: the mind, the keys, the tools and what the deck asks first, which are the person's own to change. " +
            "Show them where it is instead (action point), or say what to change there"
        item.node in plan.speech -> "that is where the person speaks to the deck, and the deck's hands do not use it"
        !plan.named -> "this device does not say which part of the deck's page a thing is in, so the deck's hands stay off its own page here. " +
            "Some settings can be changed with the deck tool instead (action set)"
        else -> "on its own page the deck's hands work only in its settings (the SETTINGS panel) and its Home panels. " +
            "The conversation, and any question in it, is the person's"
    }

    const val ASK = "this lets the deck work its own page with its hands for this turn: its settings and its Home panels"

    /** Home buttons that clear what is kept, hand something off this phone, or start what then runs on its own. */
    private val WEIGHTY = Regex("(?i)\\b(clear|removal|offer|hand off|restore default|start background|start watching|enable|disable|resume|pause|save skill|save revision|request a suggestion|i published)\\b")

    /**
     * A choice in the deck's own settings panel (a radio, a switch): the turn's yes was for exactly this, and a word in
     * its name ("send what I said") sends nothing. It is not asked about a second time.
     */
    fun choice(item: Outline.Item, plan: Plan): Boolean = item.node in plan.panel && item.node.has(UiNode.CHECKABLE)

    /** Why pressing this on the deck's own page is asked about each time, the turn's yes notwithstanding; null when it need not be. */
    fun pressing(item: Outline.Item): String? =
        if (WEIGHTY.containsMatchIn(item.label)) "this presses \"${item.label.take(60)}\" on the deck's own page" else null
}

// ── the tool ──────────────────────────────────────────────────────────

private val screenActions = listOf("see", "open", "tap", "long_press", "type", "scroll", "swipe", "press", "wait", "read", "point", "run")

/** Check structure before reading the display or executing any part of a batch. */
internal fun screenInputIssue(args: JsonObject): String? {
    val action = args["action"].str()
    val example = """For a fresh look, call screen with {"action":"see"}."""
    if ("_invalid" in args) return "The screen arguments must be one valid JSON object. $example"
    if (action.isNullOrBlank()) return "Missing or invalid top-level screen action. $example"
    if (action !in screenActions) return "Unknown screen action. Choose one of ${screenActions.joinToString()}. $example"
    if (action != "run") return null
    val steps = args["steps"].arr() ?: return "run needs a list of steps, each with an action."
    if (steps.size !in 1..12) return "run takes 1 to 12 steps."
    for ((index, step) in steps.withIndex()) {
        val part = step["action"].str()
        if (part == "run") return "A step inside run cannot itself be run."
        if (part !in screenActions) return "Step ${index+1} needs a valid screen action. No steps ran. $example"
    }
    return null
}

fun screenTool(hands: Hands): Tool {
    /** One conversation's view of the screen: [last] is the newest look, [shown] the place the mind was last shown. */
    class Eyes { val refs = Refs(); var last: Outline? = null; var shown = ""; var letInto = ""; var letSelf = "" }
    val eyes = ConcurrentHashMap<String, Eyes>()
    val acting = setOf("open", "tap", "long_press", "type", "scroll", "swipe", "press", "run")

    return object : Tool("screen",
        "See and operate this device's screen, in any app, as the person's own hands would. " +
        "see: an outline of what is on screen; each thing that can be pressed has a number. " +
        "open: an app by name. tap, long_press: a thing by its number ([12]) or its name (\"Send\"), or a point (x, y). " +
        "type: text into a field (on), or into whatever has the keyboard; enter presses the keyboard's enter after. " +
        "scroll: bring up what is further down, up, left or right. swipe: a stroke from x,y to x2,y2. " +
        "press: one of the device's own buttons. wait: some seconds, or until text appears. read: all the words on screen. " +
        "point: show the person where something is (a ring on their screen, with text beside it) without pressing it. " +
        "run: several steps in a row (steps), stopping at the first that fails. " +
        "After a step the answer says what changed. Look (see) before the first step; numbers come from the last look. " +
        "The deck's own window can be worked too, in its settings and Home panels only, by name or number, once the person allows it for the turn.",
        json("type" to "object", "required" to listOf("action"), "properties" to json(
            "action" to oneOf("""Required. To inspect the screen send {"action":"see"}.""", *screenActions.toTypedArray()),
            "on" to text("the thing: its number from the last look, like [12], or its name, like \"Send\" or \"button:Send\""),
            "app" to text("open: the app's name, as the person would say it"),
            "text" to text("type: the text. wait: text to wait for. point: what to say beside the ring"),
            "enter" to json("type" to "boolean", "description" to "type: press the keyboard's enter afterwards"),
            "direction" to oneOf("scroll: where the things to bring up are", "down", "up", "left", "right"),
            "key" to json("type" to "string", "description" to "press: the button", "enum" to hands.keys),
            "x" to whole("a point on the screen, in pixels from the left"), "y" to whole("and from the top"),
            "x2" to whole("swipe: where the stroke ends"), "y2" to whole("swipe: where the stroke ends"),
            "seconds" to whole("wait: how long, at most 20"),
            "steps" to json("type" to "array", "description" to "run: the steps, each an object like this one (action, on, text …); at most 12", "items" to json("type" to "object")),
        )), "screen", core = true) {

        override fun unavailable(): String? = hands.unavailable()
        override fun harmless(args: JsonObject): Boolean = args["action"].str() !in acting

        override fun run(args: JsonObject, ctx: ToolContext): String = try {
            screenInputIssue(args)?.let { throw Refused(it) }
            val mine = eyes.getOrPut(ctx.session) { Eyes() }
            if (args["action"].str() == "run") batch(args, ctx, mine) else step(args, ctx, mine, true)
        } catch (e: Refused) { "Error: ${e.message}" }

        private fun batch(args: JsonObject, ctx: ToolContext, mine: Eyes): String {
            val steps = requireNotNull(args["steps"].arr()).map { requireNotNull(it.obj()) }
            val said = ArrayList<String>()
            for ((i, s) in steps.withIndex()) {
                if (ctx.abort.on) { said.add("${i + 1}. Stopped by the person."); break }
                val last = i == steps.size - 1
                val out = try { step(s, ctx, mine, last, chained = i > 0) } catch (e: Refused) { "Error: ${e.message}" }
                if (failedResult(out)) {
                    // What the mind is told begins with the failure, so the step as a whole reads as failed.
                    return "Error in step ${i + 1} of ${steps.size} (${s["action"].str() ?: "?"}): " + out.removePrefix("Error:").trim() +
                        (if (said.isEmpty()) "" else "\nBefore it:\n" + said.joinToString("\n")) + "\nThe steps after it were not taken.\n" + told(look(mine, ctx.abort), mine)
                }
                said.add("${i + 1}. $out")
            }
            return said.joinToString("\n")
        }

        /**
         * A look. Between two apps there is a moment with nothing to read, and a long moment on a slow phone that is
         * starting one: a look that cannot read the screen is tried again for a few seconds before it is given up.
         */
        private fun look(mine: Eyes, abort: Abort): Outline {
            var tries = 0
            var hollow = 0
            while (true) {
                try {
                    val screen = hands.look()
                    // A page tells its parts a moment after it is first asked for them: the deck's own, seen empty, is looked at again.
                    if (screen.own && screen.nodes.none { says(it) } && hollow++ < HOLLOW_TRIES && !abort.on && abort.sleep(SETTLE_EACH)) continue
                    return Outline.of(screen, mine.refs).also { mine.last = it }
                }
                catch (e: Refused) { if (++tries >= UNREADABLE_TRIES || abort.on || !abort.sleep(SETTLE_EACH)) throw e }
            }
        }

        private fun says(n: UiNode): Boolean = n.label.isNotBlank() || n.value.isNotBlank() || n.children.any { says(it) }

        /** The field a type step means: the one named, else the one with the keyboard, else the only one. */
        private fun fieldFor(args: JsonObject, mine: Eyes, outline: Outline): Outline.Item = find(args, mine)
            ?: outline.items.firstOrNull { it.node.editable && it.node.has(UiNode.FOCUSED) }
            ?: outline.items.singleOrNull { it.node.editable }
            ?: throw Refused("nothing has the keyboard. Name the field to type into (on), or tap it first")

        /** The list a scroll step means: the one named, else the one around what is named, else the largest. On the deck's own page, only among what its hands may work. */
        private fun listFor(named: Outline.Item?, outline: Outline, plan: Own.Plan?): Outline.Item? {
            val lists = outline.items.filter { it.node.has(UiNode.SCROLL) && (plan == null || it.node in plan.open) }
            return named?.takeIf { it.node.has(UiNode.SCROLL) && (plan == null || it.node in plan.open) }
                ?: named?.let { n -> lists.filter { it.node.box.holds(n.node.box.x, n.node.box.y) }.minByOrNull { it.node.box.area } }
                ?: lists.maxByOrNull { it.node.box.area }
        }

        /** On the deck's own page: is what this step names the hands' to work? Throws [Refused] with why not. */
        private fun ownTarget(action: String, args: JsonObject, eyes: Eyes, outline: Outline, plan: Own.Plan) {
            val item = when (action) {
                "tap", "long_press" -> find(args, eyes) ?: throw Refused("on its own page the deck presses a thing by its name or number (on), not by a point")
                "type" -> fieldFor(args, eyes, outline)
                "scroll" -> find(args, eyes)
                else -> throw Refused("on its own page the deck's hands press, type and scroll, by name; they make no strokes there")
            }
            item?.let { Own.closed(it, plan)?.let { why -> throw Refused(why) } }
            if (action == "scroll" && listFor(item, outline, plan) == null) throw Refused("nothing in the deck's settings or its Home panels scrolls just now")
        }

        /** An outline as the mind is given it: from here on, this is the place it has seen. */
        private fun told(o: Outline, mine: Eyes): String { mine.shown = o.place; return o.text() }

        /** Look until the screen stops changing, a few times at most: an app takes a moment to answer a press. */
        private fun settled(mine: Eyes, abort: Abort): Outline {
            abort.sleep(SETTLE_FIRST)
            var now = look(mine, abort)
            repeat(6) {
                if (abort.on || !abort.sleep(SETTLE_EACH)) return now
                val next = look(mine, abort)
                if (next.text() == now.text()) return next
                now = next
            }
            return now
        }

        private fun after(done: String, before: Outline?, mine: Eyes, ctx: ToolContext, full: Boolean): String {
            if (ctx.abort.on) return "Stopped. Check the last effect."
            val now = settled(mine, ctx.abort)
            if (ctx.step) {
                if (ctx.scope == null || ctx.scope != now.place) {
                    mine.last = null
                    return "Handed off. Select the new window with see before continuing."
                }
            }
            if (!full) return done
            val changed = before?.let { Outline.changes(it, now) }
            return done + "\n" + (changed?.also { mine.shown = now.place } ?: told(now, mine))
        }

        /** The thing a step names. Throws [Refused] with what the mind should do instead. */
        private fun find(args: JsonObject, mine: Eyes): Outline.Item? {
            val on = args["on"].text()?.trim().orEmpty()
            if (on.isEmpty()) return null
            val outline = mine.last ?: throw Refused("look first (action see): a thing is named by what the last look showed")
            Regex("^[\\[#(]?\\s*(\\d+)\\s*[\\])]?$").matchEntire(on)?.let { m ->
                return m.groupValues[1].toIntOrNull()?.let { outline.byNumber(it) }
                    ?: throw Refused("nothing on the screen has the number ${m.groupValues[1]} now. Look again (action see)")
            }
            return outline.byName(on) ?: throw Refused("nothing on the screen is called \"$on\". Look again (action see), or scroll to bring it up")
        }

        private fun hold(what: String, ctx: ToolContext) {
            if (hands.taken()) throw Refused("the person touched the screen, so the deck's hands are off it for the rest of this turn. " +
                "Do not try again: say what was done so far, and ask before going on")
            ctx.check()
        }

        private fun show(box: Box, ctx: ToolContext) {
            if (ctx.paceMs <= 0) return
            hands.mark(box, "", ctx.paceMs + 250)
            ctx.tell(json("type" to "holon_target","teaching" to false))
            ctx.abort.sleep(ctx.paceMs)
            hold("dispatch",ctx)
        }

        private fun matches(old: Outline, fresh: Outline, target: Outline.Item? = null): Boolean {
            if (old.place != fresh.place || old.screen.own != fresh.screen.own || old.screen.keyboard != fresh.screen.keyboard ||
                old.screen.width != fresh.screen.width || old.screen.height != fresh.screen.height) return false
            // A confirmation appends a receipt and Home may finish loading unrelated
            // cards. For a known navigation button require a unique, identical control
            // in both trusted trees. Dispatch still refreshes the original node handle.
            fun same(a: Outline.Item, b: Outline.Item) =
                a.key == b.key && a.depth == b.depth && a.node.id == b.node.id && a.node.value == b.node.value &&
                    a.node.flags == b.node.flags && a.node.box.toString() == b.node.box.toString()
            if (old.screen.own && target != null && Own.opener(target)) {
                fun button(o: Outline): Outline.Item? {
                    val found=o.items.singleOrNull { it.node.id==target.node.id } ?: return null
                    return found.takeIf { Own.opener(it) && it.node in Own.plan(o.screen).open }
                }
                val a=button(old) ?: return false
                val b=button(fresh) ?: return false
                return same(a,target) && same(a,b)
            }
            // For edits compare the whole operable panel. Other apps keep the full screen check.
            fun controls(o: Outline): List<Outline.Item> {
                if (!o.screen.own) return o.items
                val plan = Own.plan(o.screen)
                return o.items.filter { it.node in plan.open }
            }
            val left = controls(old)
            val right = controls(fresh)
            return left.size == right.size && left.indices.all { i -> same(left[i],right[i]) }
        }

        private fun step(args: JsonObject, ctx: ToolContext, mine: Eyes, full: Boolean, chained: Boolean = false): String {
            val action = requireNotNull(args["action"].str())
            val does = action in acting
            if (does) hold(action, ctx)
            val previous = mine.last
            if (ctx.step && action in setOf("press","swipe","long_press","wait"))
                throw Refused("Step is limited to one named window. Use a named control or act manually.")
            if (ctx.step && action == "open") {
                if (ctx.scope != null || !ctx.confirm("Open the named app and inspect its controls?"))
                    throw Refused("Start a fresh Step job to select a different app.")
            }

            // Where the deck is, before anything is done there: a fresh look, every time.
            var before: Outline? = null
            var plan: Own.Plan? = null           // set when it is the deck's own page that is worked
            if (action != "open" && action != "wait") {
                before = look(mine, ctx.abort)
                var screen = before.screen
                if (does && action != "press" && Care.writeAccess(before))
                    throw Refused("Android did not allow automatic access changes. Leave Modify system settings to the person.")
                if (ctx.step) {
                    if (Care.guarded(screen)) throw Refused("Choose an ordinary app for Step.")
                    if (ctx.scope == null) {
                        val why = if (screen.own) "Inspect Holon and work its settings and Home panels for this turn? Each change needs your approval."
                            else "Inspect only ${screen.app} · ${screen.title.take(80)} in this job?"
                        if (!ctx.confirm(why)) throw Refused("Window not selected.")
                        ctx.scope = before.place
                        if (screen.own) {
                            mine.letSelf = ctx.turn
                            ctx.tell(json("type" to "holon_self", "on" to true))
                            before = settled(mine, ctx.abort)
                            screen = before.screen
                            if (!screen.own) throw Refused("Holon is no longer in front. Inspect again.")
                        }
                    }
                    if (ctx.scope != before.place) throw Refused("The selected window has changed. Start a new job.")
                    if (does) {
                        val target = if (screen.own && action=="tap") find(args,mine) else null
                        if (previous == null || !matches(previous,before,target)) throw Refused("The target changed. Inspect again.")
                    }
                }
                // An app that guards something is asked about once a turn, looking included.
                if (Care.guarded(screen) && mine.letInto != ctx.turn + "|" + screen.pkg) {
                    if (!ctx.confirm("this lets the deck read and operate ${screen.app}, an app that guards something")) throw Refused("the person did not let the deck into ${screen.app}. Do not try another way in")
                    mine.letInto = ctx.turn + "|" + screen.pkg
                }
                if (action=="see" || action=="read") ctx.follow?.invoke(screen)
                // A thing is named by what the mind was last shown. Where the screen has moved on since
                // (the person went elsewhere, a dialog came up), nothing is pressed: it is shown again instead.
                if (action != "see" && action != "read" && !chained && !args["on"].text().isNullOrBlank() && mine.shown != before.place)
                    throw Refused("the screen is not where it was when you last looked, so nothing was done. This is what it shows now:\n" + told(before, mine))
                // Its own page: only what is the hands' to work there, only by the person's leave for this turn, and never while they are being asked something.
                if (does && action != "press" && screen.own) {
                    if (ctx.asking()) throw Refused("a question is waiting for the person's answer, and the deck's hands stay off its own page until they have given it")
                    plan = Own.plan(screen)
                    ownTarget(action, args, mine, before, plan)
                    if (mine.letSelf != ctx.turn) {
                        if (!ctx.confirm(Own.ASK)) throw Refused("the person did not let the deck work its own page, so nothing was pressed. " +
                            "Do not try another way: tell them where the setting is instead (action point shows it)")
                        mine.letSelf = ctx.turn
                        // The page is told, and opens what it keeps shut during a turn; then it is looked at afresh.
                        ctx.tell(json("type" to "holon_self", "on" to true))
                        val now = settled(mine, ctx.abort)
                        if (!now.screen.own || now.place != before.place)
                            throw Refused("the screen is not where it was when the person answered, so nothing was pressed. This is what it shows now:\n" + told(now, mine))
                        mine.shown = now.place
                        before = now
                        plan = Own.plan(now.screen)
                        ownTarget(action, args, mine, now, plan)
                    }
                }
            }

            fun recheck(target: Outline.Item? = null) {
                hold(action,ctx)
                if (before?.screen?.own == true && ctx.asking()) throw Refused("Answer the pending question first.")
                if (before != null && !matches(before, Outline.of(hands.look(), Refs()),target))
                    throw Refused("Target changed before dispatch. Review again.")
                hold(action,ctx)
            }
            when (action) {
                "see" -> return told(before!!, mine) + (if (before.screen.own) "\n(This is the deck's own window. With the person's yes its hands may work its settings and its Home panels here; " +
                    "the conversation and the connections are the person's. To work another app, open it.)" else "")
                "read" -> {
                    val words = before!!.words()
                    mine.shown = before.place
                    return before.head + "\n" + (if (words.isBlank()) "(no words on this screen can be read)" else words.take(12_000) +
                        (if (words.length > 12_000) "\n[cut: ${words.length - 12_000} more characters; scroll and read again]" else ""))
                }
                "wait" -> {
                    val seconds = (args["seconds"].int() ?: if (args["text"].str().isNullOrBlank()) 2 else 10).coerceIn(1, 20)
                    val want = args["text"].str()?.trim()?.lowercase().orEmpty()
                    if (want.isEmpty()) { ctx.abort.sleep(seconds * 1000L); return after("Waited $seconds seconds.", mine.last, mine, ctx, full) }
                    val until = System.currentTimeMillis() + seconds * 1000L
                    while (!ctx.abort.on) {
                        val now = look(mine, ctx.abort)
                        if (now.items.any { it.label.lowercase().contains(want) || it.node.value.lowercase().contains(want) })
                            return "\"${args["text"].str()}\" is on the screen now." + (if (full) "\n" + told(now, mine) else "")
                        if (System.currentTimeMillis() >= until) break
                        ctx.abort.sleep(500)
                    }
                    return "Error: \"${args["text"].str()}\" did not appear within $seconds seconds"
                }
                "point" -> {
                    val item = find(args, mine)
                    val box = item?.node?.box ?: run {
                        val x = args["x"].int(); val y = args["y"].int()
                        if (x == null || y == null) throw Refused("point needs the thing to point at (on), or a point (x, y)")
                        Box(x - 48, y - 48, x + 48, y + 48)
                    }
                    val words = args["text"].str()?.trim().orEmpty().take(160)
                    hands.mark(box, words, 7000)
                    ctx.tell(json("type" to "holon_target","teaching" to true))
                    return "Shown to the person: a ring around " + (item?.let { "\"${it.label}\"" } ?: "that point") +
                        (if (words.isEmpty()) "" else ", with the words beside it") + ". Nothing was pressed."
                }
                "open" -> {
                    val name = (args["app"].str() ?: args["on"].str() ?: args["text"].str())?.trim()?.takeIf { it.isNotEmpty() } ?: throw Refused("open needs the app's name (app)")
                    hold(action,ctx)
                    val opened = hands.open(name)
                    return after("Opened $opened.", null, mine, ctx, full)
                }
                "press" -> {
                    val key = args["key"].str()?.trim()?.lowercase() ?: throw Refused("press needs a button (key): " + hands.keys.joinToString(", "))
                    if (key !in hands.keys) throw Refused("this device has no button called $key. It has: " + hands.keys.joinToString(", "))
                    recheck()
                    if (!hands.press(key)) throw Refused("the device would not press $key")
                    return after("Pressed $key.", before, mine, ctx, full)
                }
                "tap", "long_press" -> {
                    val long = action == "long_press"
                    val x = args["x"].int(); val y = args["y"].int()
                    val named = find(args, mine)
                    if (named == null && (x == null || y == null)) throw Refused("$action needs the thing to press (on), or a point (x, y)")
                    if (ctx.step && named == null) throw Refused("Select a named control for Step.")
                    val item = named ?: before!!.at(x!!, y!!)
                    if (item != null) {
                        if (item.node.has(UiNode.DISABLED)) throw Refused("\"${item.label}\" is disabled just now and cannot be pressed")
                        val chosen = plan?.let { Own.choice(item, it) } == true
                        ((if (chosen) null else Care.pressing(item, before!!) ?: plan?.let { Own.pressing(item) }) ?: if (ctx.step) "Press ${item.label.take(100)} in ${before!!.screen.app} once?" else null)?.let { why -> if (!ctx.confirm(why)) throw Refused("the person did not approve pressing \"${item.label}\", so it was not pressed. Do not try it another way") }
                        hold(action, ctx)
                        show(item.node.box, ctx)
                    }
                    val name = item?.let { (if (it.n > 0) "[${it.n}] " else "") + it.role + " \"" + it.label + "\"" } ?: "the point $x, $y"
                    // A named thing by its own action where it has one; otherwise a finger where it is.
                    val ms = if (long) 650L else 60L
                    recheck(named)
                    val done = if (named != null) (named.n > 0 && hands.act(named.node, if (long) "long_click" else "click"))
                        else hands.touch(listOf(x!! to y!!), ms)
                    if (!done) throw Refused("the device would not press $name")
                    return after((if (long) "Pressed and held " else "Tapped ") + name + ".", before, mine, ctx, full)
                }
                "type" -> {
                    val words = args["text"].str() ?: throw Refused("type needs the text to type (text)")
                    val enter = args["enter"].bool() == true
                    val item = fieldFor(args, mine, before!!)
                    if (!item.node.editable) throw Refused("\"${item.label}\" is not something that can be typed into")
                    if (item.node.has(UiNode.PASSWORD)) throw Refused("Enter credentials yourself.")
                    if (ctx.step && enter) throw Refused("Use a separate reviewed action to submit.")
                    (Care.typing(item, before!!, enter) ?: if (ctx.step) "Replace ${item.label.take(60)} in ${before.screen.app} with ${words.take(160)}?" else null)?.let { why -> if (!ctx.confirm(why)) throw Refused("the person did not approve this, so nothing was typed. Do not try it another way") }
                    hold(action, ctx)
                    show(item.node.box, ctx)
                    recheck()
                    if (!hands.act(item.node, "set_text", words)) throw Refused("the device would not type into \"${item.label}\"")
                    var done = "Typed into [${item.n}] \"${item.label}\"."
                    if (enter) {
                        ctx.abort.sleep(150)
                        hold("Enter",ctx)
                        if (Outline.of(hands.look(),Refs()).place != before.place) throw Refused("Window changed before Enter.")
                        hold("Enter",ctx)
                        done += if (hands.act(item.node, "enter")) " Pressed enter." else " This device has no enter to press here: press the app's own send or search button."
                    }
                    return after(done, before, mine, ctx, full)
                }
                "scroll" -> {
                    val direction = args["direction"].str() ?: "down"
                    if (direction !in setOf("down", "up", "left", "right")) throw Refused("direction is down, up, left or right")
                    val target = listFor(find(args, mine), before!!, plan)
                    if (plan != null && target == null) throw Refused("nothing in the deck's settings or its Home panels scrolls just now")
                    val forward = direction == "down" || direction == "right"
                    if (ctx.step && !ctx.confirm("Scroll $direction in ${before.screen.app}?")) throw Refused("Scroll denied.")
                    recheck()
                    val done = target != null && (direction == "down" || direction == "up") && hands.act(target.node, if (forward) "scroll_forward" else "scroll_backward")
                    if (!done) {
                        if (ctx.step) throw Refused("The selected list cannot scroll.")
                        recheck()
                        val box = target?.node?.box ?: Box(0, 0, before.screen.width, before.screen.height)
                        val (from, to) = when (direction) {
                            "down" -> (box.x to box.top + (box.bottom - box.top) * 3 / 4) to (box.x to box.top + (box.bottom - box.top) / 4)
                            "up" -> (box.x to box.top + (box.bottom - box.top) / 4) to (box.x to box.top + (box.bottom - box.top) * 3 / 4)
                            "right" -> (box.left + (box.right - box.left) * 3 / 4 to box.y) to (box.left + (box.right - box.left) / 4 to box.y)
                            else -> (box.left + (box.right - box.left) / 4 to box.y) to (box.left + (box.right - box.left) * 3 / 4 to box.y)
                        }
                        if (!hands.touch(listOf(from, to), 320)) throw Refused("nothing here scrolls $direction")
                    }
                    return after("Scrolled $direction.", before, mine, ctx, full)
                }
                "swipe" -> {
                    val x = args["x"].int(); val y = args["y"].int(); val x2 = args["x2"].int(); val y2 = args["y2"].int()
                    if (x == null || y == null || x2 == null || y2 == null) throw Refused("swipe needs where the stroke begins (x, y) and ends (x2, y2)")
                    recheck()
                    if (!hands.touch(listOf(x to y, x2 to y2), 320)) throw Refused("the device would not make that stroke")
                    return after("Swiped from $x, $y to $x2, $y2.", before, mine, ctx, full)
                }
                else -> throw Refused("action is see, open, tap, long_press, type, scroll, swipe, press, wait, read, point or run")
            }
        }
    }
}

private const val SETTLE_FIRST = 350L
private const val SETTLE_EACH = 300L
private const val UNREADABLE_TRIES = 14          // about four seconds: an old phone starting an app
private const val HOLLOW_TRIES = 8               // about two and a half: a page telling its parts for the first time

// ── what has arrived: the device's notifications ──────────────────────

class Notice(
    val key: String, val app: String, val title: String, val text: String, val at: Long,
    val ongoing: Boolean = false, val buttons: List<String> = emptyList(), val answerable: Boolean = false,
)

interface Notices {
    /** Null when the deck can read the device's notifications; otherwise why not, with the way to allow it. */
    fun unavailable(): String?
    /** What is showing now, newest first. */
    fun showing(): List<Notice>
    /** What came and has gone since the deck began listening, newest first. Kept in memory only. */
    fun gone(): List<Notice>
    fun open(key: String): Boolean
    fun dismiss(key: String): Boolean
    fun answer(key: String, text: String): Boolean
    fun press(key: String, button: String): Boolean
}

fun noticesTool(notices: Notices): Tool {
    val lists = ConcurrentHashMap<String, List<Notice>>()

    fun ago(at: Long): String {
        val minutes = (System.currentTimeMillis() - at) / 60_000
        return when {
            minutes < 1 -> "just now"
            minutes < 60 -> "$minutes min ago"
            minutes < 48 * 60 -> "${minutes / 60} h ago"
            else -> "${minutes / (24 * 60)} days ago"
        }
    }
    fun lines(all: List<Notice>): String = all.mapIndexed { i, n ->
        "${i + 1}. ${n.app}: ${n.title.take(80)}" + (if (n.text.isNotBlank()) " — " + n.text.replace(Regex("\\s+"), " ").take(240) else "") + "  (" + ago(n.at) +
            (if (n.answerable) ", can be answered" else "") + (if (n.buttons.isNotEmpty()) ", buttons: " + n.buttons.joinToString(", ") else "") + ")"
    }.joinToString("\n")

    return object : Tool("notifications",
        "The notifications on this device, from every app: messages, mail, calls missed, reminders. " +
        "list: what is showing now. recent: what came and went while the deck was listening. " +
        "open: go to the app a notification came from. dismiss: clear one (n), or all of them (all). " +
        "reply: answer a message from its notification, without opening the app. press: one of a notification's own buttons.",
        json("type" to "object", "required" to listOf("action"), "properties" to json(
            "action" to oneOf("what to do", "list", "recent", "open", "dismiss", "reply", "press"),
            "n" to whole("which one: its number in the last list"),
            "all" to json("type" to "boolean", "description" to "dismiss: every notification that can be cleared"),
            "text" to text("reply: the answer to send"),
            "button" to text("press: the button's name, as the list gave it"),
            "app" to text("list, recent: only those from apps whose name contains this"),
        )), "screen", core = false) {

        override fun unavailable(): String? = notices.unavailable()
        override fun harmless(args: JsonObject): Boolean = args["action"].str() in setOf("list", "recent")

        private fun one(args: JsonObject, session: String): Notice {
            val n = args["n"].int() ?: throw Refused("n is which notification: its number in the last list")
            val list = lists[session] ?: throw Refused("list them first (action list): a notification is named by its number there")
            val previous = list.getOrNull(n - 1) ?: throw Refused("the last list has no number $n")
            return notices.showing().singleOrNull { it.key == previous.key && it.at == previous.at && it.app == previous.app &&
                it.title == previous.title && it.text == previous.text && it.buttons == previous.buttons && it.answerable == previous.answerable }
                ?: throw Refused("Notification changed. List it again before acting.")
        }

        override fun risk(args: JsonObject): String? = when (args["action"].str()) {
            "reply" -> "this sends an answer from a notification: \"" + (args["text"].str() ?: "").take(160) + "\""
            "press" -> "this presses \"" + (args["button"].str() ?: "a button").take(40) + "\" on a notification"
            "dismiss" -> if (args["all"].bool() == true) "this clears every notification on this device" else null
            else -> null
        }

        override fun run(args: JsonObject, ctx: ToolContext): String = try {
            when (val action = args["action"].str()) {
                "list", "recent" -> {
                    val q = args["app"].str()?.trim()?.lowercase().orEmpty()
                    val all = (if (action == "list") notices.showing() else notices.gone()).filter { q.isEmpty() || it.app.lowercase().contains(q) }.take(40)
                    if (action == "list") lists[ctx.session] = all
                    when {
                        all.isEmpty() && action == "list" -> "No notifications are showing" + (if (q.isEmpty()) "." else " from \"$q\".")
                        all.isEmpty() -> "Nothing has come and gone since the deck began listening."
                        action == "list" -> "Showing now:\n" + lines(all)
                        else -> "Came and went (these can only be read, not opened):\n" + lines(all)
                    }
                }
                "open" -> { val n = one(args, ctx.session); ctx.check(); if (notices.open(n.key)) "Opened ${n.app} from its notification." else "Error: that notification could not be opened (it may have gone, or Android did not let the deck open an app from behind)" }
                "dismiss" -> if (args["all"].bool() == true) {
                    if (ctx.step) throw Refused("In Step, dismiss one reviewed notification at a time.")
                    val cleared = notices.showing().filter { !it.ongoing }.count { ctx.check(); notices.dismiss(it.key) }
                    "Cleared $cleared notifications."
                } else { val n = one(args, ctx.session); ctx.check(); if (notices.dismiss(n.key)) "Cleared." else "Error: that notification cannot be cleared (it is one an app keeps up)" }
                "reply" -> {
                    val n = one(args, ctx.session)
                    val words = args["text"].str()?.takeIf { it.isNotBlank() } ?: throw Refused("text is the answer to send")
                    if (!n.answerable) throw Refused("that notification takes no answer. Open the app instead")
                    ctx.check()
                    if (!ctx.confirm("Reply once in "+n.app+" to "+n.title.take(100)+" with "+words.take(240)+"?"))
                        throw Refused("The person did not approve this reply.")
                    one(args,ctx.session)
                    ctx.check()
                    if (notices.answer(n.key, words)) "Handed off, in ${n.app}, to \"${n.title.take(60)}\"." else "Error: the answer could not be sent (the notification may have gone)"
                }
                "press" -> {
                    val n = one(args, ctx.session)
                    val button = args["button"].str()?.trim()?.takeIf { it.isNotEmpty() } ?: throw Refused("button is which of its buttons: " + n.buttons.joinToString(", "))
                    val real = n.buttons.firstOrNull { it.equals(button, ignoreCase = true) } ?: throw Refused("that notification has no button called \"$button\". It has: " + n.buttons.joinToString(", ").ifEmpty { "none" })
                    if (!ctx.confirm("Press "+real+" on "+n.app+" · "+n.title.take(100)+"?")) throw Refused("The person did not approve this action.")
                    one(args,ctx.session)
                    ctx.check()
                    if (notices.press(n.key, real)) "Pressed \"$real\"." else "Error: the button could not be pressed (the notification may have gone)"
                }
                else -> throw Refused("action is list, recent, open, dismiss, reply or press")
            }
        } catch (e: Refused) { "Error: ${e.message}" }
    }
}
