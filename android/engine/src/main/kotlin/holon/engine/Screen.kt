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
//   The deck does not operate itself: its own window, and the card that asks
//   for approval, are never pressed by its hands.

class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val x: Int get() = (left + right) / 2
    val y: Int get() = (top + bottom) / 2
    val area: Long get() = maxOf(0, right - left).toLong() * maxOf(0, bottom - top)
    fun holds(px: Int, py: Int): Boolean = px in left until right && py in top until bottom
    override fun toString() = "$left,$top–$right,$bottom"
    companion object { val NONE = Box(0, 0, 0, 0) }
}

/** One thing on the screen, as the device describes it. */
class UiNode(
    val role: String,                   // button, field, text, image, switch, checkbox, radio, slider, list, tab, link, web, group
    val label: String = "",             // what it says, or is described as
    val value: String = "",             // what a field holds; where a slider stands
    val hint: String = "",
    val flags: Int = 0,
    val box: Box = Box.NONE,
    val children: List<UiNode> = emptyList(),
    val handle: Any? = null,            // the device's own reference to it, for acting on it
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
            if (best.size > 1) throw Refused("Several targets match. Inspect again and choose a unique number.")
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
    class Eyes { val refs = Refs(); var last: Outline? = null; var shown = ""; var letInto = "" }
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
        "After a step the answer says what changed. Look (see) before the first step; numbers come from the last look.",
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
            while (true) {
                try { return Outline.of(hands.look(), mine.refs).also { mine.last = it } }
                catch (e: Refused) { if (++tries >= UNREADABLE_TRIES || abort.on || !abort.sleep(SETTLE_EACH)) throw e }
            }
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
                return outline.byNumber(m.groupValues[1].toInt())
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
            ctx.abort.sleep(ctx.paceMs)
            hold("dispatch",ctx)
        }

        private fun matches(old: Outline, fresh: Outline): Boolean =
            old.place == fresh.place && old.screen.keyboard == fresh.screen.keyboard && old.screen.width == fresh.screen.width && old.screen.height == fresh.screen.height &&
                old.items.size == fresh.items.size && old.items.indices.all { i ->
                    val a = old.items[i]; val b = fresh.items[i]
                    a.key == b.key && a.depth == b.depth && a.node.value == b.node.value &&
                        a.node.flags == b.node.flags && a.node.box.toString() == b.node.box.toString()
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
            if (action != "open" && action != "wait") {
                before = look(mine, ctx.abort)
                val screen = before.screen
                if (ctx.step) {
                    if (screen.own || Care.guarded(screen)) throw Refused("Choose an ordinary app for Step.")
                    if (ctx.scope == null) {
                        if (!ctx.confirm("Inspect only ${screen.app} · ${screen.title.take(80)} in this job?")) throw Refused("Window not selected.")
                        ctx.scope = before.place
                    }
                    if (ctx.scope != before.place) throw Refused("The selected window has changed. Start a new job.")
                    if (does && (previous == null || !matches(previous,before))) throw Refused("The target changed. Inspect again.")
                }
                if (does && action != "press" && screen.own)
                    throw Refused("the deck's own window is in front, and the deck does not operate itself. Open the app you mean first (action open)")
                // An app that guards something is asked about once a turn, looking included.
                if (Care.guarded(screen) && mine.letInto != ctx.turn + "|" + screen.pkg) {
                    if (!ctx.confirm("this lets the deck read and operate ${screen.app}, an app that guards something")) throw Refused("the person did not let the deck into ${screen.app}. Do not try another way in")
                    mine.letInto = ctx.turn + "|" + screen.pkg
                }
                // A thing is named by what the mind was last shown. Where the screen has moved on since
                // (the person went elsewhere, a dialog came up), nothing is pressed: it is shown again instead.
                if (action != "see" && action != "read" && !chained && !args["on"].text().isNullOrBlank() && mine.shown != before.place)
                    throw Refused("the screen is not where it was when you last looked, so nothing was done. This is what it shows now:\n" + told(before, mine))
            }

            fun recheck() {
                hold(action,ctx)
                if (before != null && !matches(before, Outline.of(hands.look(), Refs())))
                    throw Refused("Target changed before dispatch. Review again.")
                hold(action,ctx)
            }
            when (action) {
                "see" -> return told(before!!, mine) + (if (before.screen.own) "\n(This is the deck's own window. Open an app to operate it.)" else "")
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
                        (Care.pressing(item, before!!) ?: if (ctx.step) "Press ${item.label.take(100)} in ${before.screen.app} once?" else null)?.let { why -> if (!ctx.confirm(why)) throw Refused("the person did not approve pressing \"${item.label}\", so it was not pressed. Do not try it another way") }
                        hold(action, ctx)
                        show(item.node.box, ctx)
                    }
                    val name = item?.let { (if (it.n > 0) "[${it.n}] " else "") + it.role + " \"" + it.label + "\"" } ?: "the point $x, $y"
                    // A named thing by its own action where it has one; otherwise a finger where it is.
                    val ms = if (long) 650L else 60L
                    recheck()
                    val done = if (named != null) (named.n > 0 && hands.act(named.node, if (long) "long_click" else "click"))
                        else hands.touch(listOf(x!! to y!!), ms)
                    if (!done) throw Refused("the device would not press $name")
                    return after((if (long) "Pressed and held " else "Tapped ") + name + ".", before, mine, ctx, full)
                }
                "type" -> {
                    val words = args["text"].str() ?: throw Refused("type needs the text to type (text)")
                    val enter = args["enter"].bool() == true
                    val item = find(args, mine)
                        ?: before!!.items.firstOrNull { it.node.editable && it.node.has(UiNode.FOCUSED) }
                        ?: before!!.items.singleOrNull { it.node.editable }
                        ?: throw Refused("nothing has the keyboard. Name the field to type into (on), or tap it first")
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
                    val named = find(args, mine)
                    val lists = before!!.items.filter { it.node.has(UiNode.SCROLL) }
                    val target = named?.takeIf { it.node.has(UiNode.SCROLL) }
                        ?: named?.let { n -> lists.filter { it.node.box.holds(n.node.box.x, n.node.box.y) }.minByOrNull { it.node.box.area } }
                        ?: lists.maxByOrNull { it.node.box.area }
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
