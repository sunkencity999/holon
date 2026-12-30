package org.holon.deck

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.LinearLayout
import android.widget.TextView
import holon.engine.Box
import holon.engine.Hands
import holon.engine.Refused
import holon.engine.UiNode
import holon.engine.UiScreen
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * The deck's hands: Android's accessibility service, which is how one app is
 * let see and operate the others. It is off until the person switches it on in
 * Android's own settings, and Android shows there, in the deck's own words,
 * what switching it on allows.
 *
 * It reads the screen only when a step asks to. (Android tells it when the
 * screen changes, which is what keeps a reading current; none of that is
 * looked at or kept.) Whatever it does it shows: a ring where it is about to
 * press, a strip at the top of the screen for as long as a turn has its hands
 * on the device, and — when a step needs a yes and the deck is not in front —
 * the question itself, over whatever is.
 *
 * The person's own touch wins. Once they touch the screen, the hands are off
 * it until they speak again.
 */
class DeckHands : AccessibilityService() {
    private var wm: WindowManager? = null
    private var glass: Glass? = null
    private var strip: View? = null
    private var card: View? = null
    private var cardFor: String? = null
    private var cardWhy = ""
    private var cardUntil = 0L          // a question that goes ahead by itself: when
    private var cardTick: Runnable? = null

    // Android notifies outside-touch watchers even for ACTION_CLICK and ACTION_LONG_CLICK.
    // AccessibilityInteractionController creates a touchscreen event with no physical device
    // or tool. MotionEventInjector uses the virtual keyboard ID for a gesture instead.
    private class OutsideEcho(val started: Long, val gesture: Boolean)
    private val expectedOutside = AtomicReference<OutsideEcho?>()

    private inline fun dispatchTouch(gesture: Boolean, send: () -> Boolean): Boolean {
        // Android can deliver the notification before performAction returns.
        val echo = OutsideEcho(SystemClock.uptimeMillis(), gesture)
        expectedOutside.set(echo)
        var sent = false
        try {
            if (taken() || !Holon.controlling()) return false
            sent = send()
            return sent
        } finally {
            if (!sent) expectedOutside.compareAndSet(echo, null)
        }
    }

    private fun ownOutside(event: MotionEvent): Boolean {
        val echo = expectedOutside.get() ?: return false
        if (!event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN) || event.pointerCount != 1 ||
            event.getToolType(0) != MotionEvent.TOOL_TYPE_UNKNOWN) return false
        if (event.deviceId != 0 && !(echo.gesture && event.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD)) return false
        // Use the time the event was made, even if the UI thread delivered it late.
        // Match at most one synthetic notification. A finger, stylus or mouse always wins.
        if (event.eventTime - echo.started !in 0L..1000L) return false
        return expectedOutside.compareAndSet(echo, null)
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        live = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) { }     // nothing is looked at here: the screen is read when a step asks
    override fun onInterrupt() { takenAt = SystemClock.uptimeMillis(); Holon.stopTurns() }

    override fun onUnbind(intent: Intent?): Boolean {
        if (live === this) live = null
        Holon.main.post { clear() }
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (live === this) live = null
        clear()
        super.onDestroy()
    }

    // ── what is on screen ──

    fun look(): UiScreen {
        // What Android remembers of the screen is dropped first, where it lets a service say so: a look is of the screen as it is.
        if (Build.VERSION.SDK_INT >= 33) try { clearCache() } catch (e: Exception) { }
        val windows = try { windows } catch (e: Exception) { emptyList<AccessibilityWindowInfo>() }
        val root = try { rootInActiveWindow } catch (e: Exception) { null }
            ?: windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isActive }?.root
            ?: windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }?.root
            ?: throw Refused("the screen could not be read just now (it may be off, or locked)")
        val pkg = root.packageName?.toString() ?: ""
        val window = try { root.window } catch (e: Exception) { null }
        val title = if (Build.VERSION.SDK_INT >= 24) window?.title?.toString().orEmpty() else ""
        val size = android.graphics.Point().also { @Suppress("DEPRECATION") wm?.defaultDisplay?.getRealSize(it) }
        val left = intArrayOf(MOST_NODES)
        val top = convert(root, 0, left)
        return UiScreen(appName(pkg), pkg, title, size.x, size.y, listOfNotNull(top), own = pkg == packageName,
            keyboard = windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD },
            window = "${if (Build.VERSION.SDK_INT >= 30) window?.displayId else 0}/${root.windowId}")
    }

    private fun appName(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
        // An app Android does not let this one look up by name: its own name for itself will do.
        when (pkg) {
            "com.android.systemui" -> "the system's own screen"
            "" -> "an app"
            else -> pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() }
        }
    }

    private fun role(n: AccessibilityNodeInfo): String {
        val c = (n.className?.toString() ?: "").substringAfterLast('.')
        return when {
            n.isEditable || c.contains("EditText") -> "field"
            c.contains("RadioButton") -> "radio"
            c.contains("Switch") || c.contains("Toggle") -> "switch"
            c.contains("CheckBox") || c.contains("CheckedTextView") -> "checkbox"
            c.contains("Button") -> "button"
            c.contains("SeekBar") || c.contains("Slider") -> "slider"
            c.contains("Spinner") -> "dropdown"
            c.contains("WebView") -> "web"
            c.contains("RecyclerView") || c.contains("ListView") || c.contains("ScrollView") || c.contains("GridView") || c.contains("ViewPager") -> "list"
            c.contains("Tab") -> "tab"
            c.contains("Image") -> "image"
            c.contains("Text") -> "text"
            n.isCheckable -> "checkbox"
            else -> "group"
        }
    }

    private fun convert(n: AccessibilityNodeInfo, depth: Int, left: IntArray): UiNode? {
        if (!n.isVisibleToUser) return null
        val kids = ArrayList<UiNode>()
        if (depth < 60) for (i in 0 until n.childCount) {
            if (left[0]-- <= 0) break
            val c = try { n.getChild(i) } catch (e: Exception) { null } ?: continue
            convert(c, depth + 1, left)?.let { kids.add(it) }
        }
        val r = Rect().also { n.getBoundsInScreen(it) }
        val text = n.text?.toString().orEmpty()
        val said = n.contentDescription?.toString().orEmpty()
        val editable = n.isEditable
        val hintShown = Build.VERSION.SDK_INT >= 26 && n.isShowingHintText
        val hint = (if (Build.VERSION.SDK_INT >= 26) n.hintText?.toString() else null) ?: (if (hintShown) text else "")
        var value = ""
        var label = text.ifBlank { said }
        if (editable) {
            // What a field holds is its value; a password's is never read.
            value = if (n.isPassword || hintShown) "" else text
            label = said.ifBlank { hint }
        } else if (Build.VERSION.SDK_INT >= 30 && !n.stateDescription.isNullOrBlank()) {
            value = n.stateDescription.toString()
        } else n.rangeInfo?.let { range ->
            if (range.max > range.min) value = "${Math.round((range.current - range.min) * 100 / (range.max - range.min))}%"
        }
        var flags = 0
        if (n.isClickable) flags = flags or UiNode.CLICK
        if (n.isLongClickable) flags = flags or UiNode.LONG
        if (editable) flags = flags or UiNode.EDIT
        if (n.isScrollable) flags = flags or UiNode.SCROLL
        if (n.isCheckable) flags = flags or UiNode.CHECKABLE
        if (n.isChecked) flags = flags or UiNode.CHECKED
        if (n.isFocused) flags = flags or UiNode.FOCUSED
        if (n.isSelected) flags = flags or UiNode.SELECTED
        if (!n.isEnabled) flags = flags or UiNode.DISABLED
        if (n.isPassword) flags = flags or UiNode.PASSWORD
        val id = try { n.viewIdResourceName.orEmpty() } catch (e: Exception) { "" }
        return UiNode(role(n), label, value, hint, flags, Box(r.left, r.top, r.right, r.bottom), kids, n, id)
    }

    // ── acting ──

    fun act(node: UiNode, what: String, text: String?): Boolean {
        if (!seen() || taken() || !Holon.controlling()) return false
        val n = node.handle as? AccessibilityNodeInfo ?: return false
        val oldText=n.text?.toString()
        val oldLabel=n.contentDescription?.toString()
        val oldBox=Rect().also(n::getBoundsInScreen)
        if (!try { n.refresh() } catch (e: Exception) { false }) return false
        if (!Holon.controlling() || taken() || oldText!=n.text?.toString() || oldLabel!=n.contentDescription?.toString() ||
            oldBox!=Rect().also(n::getBoundsInScreen) || !n.isEnabled || !n.isVisibleToUser) return false
        return try {
            when (what) {
                "click" -> dispatchTouch(gesture = false) { n.performAction(AccessibilityNodeInfo.ACTION_CLICK) }
                "long_click" -> dispatchTouch(gesture = false) { n.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK) }
                "focus" -> n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                "scroll_forward" -> n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                "scroll_backward" -> n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
                "set_text" -> {
                    n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                    if (taken() || !Holon.controlling()) return false
                    n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
                        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text ?: "")
                    })
                }
                "enter" -> Build.VERSION.SDK_INT >= 30 && n.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
                else -> false
            }
        } catch (e: Exception) { false }
    }

    /** A finger on the glass. Android gives an app this from 7.0. */
    fun touch(points: List<Pair<Int, Int>>, ms: Long): Boolean {
        if (Build.VERSION.SDK_INT < 24 || points.isEmpty()) return false
        val path = Path()
        path.moveTo(points[0].first.toFloat(), points[0].second.toFloat())
        if (points.size == 1) path.lineTo(points[0].first + 1f, points[0].second.toFloat())
        else for (p in points.drop(1)) path.lineTo(p.first.toFloat(), p.second.toFloat())
        val took = maxOf(1L, ms)
        val gesture = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, took)).build()
        val done = CountDownLatch(1)
        var ok = false
        // A coordinate gesture must not press the stop strip itself.
        Holon.main.post { letThrough(true) }
        return try {
            val sent = try {
                dispatchTouch(gesture = true) {
                    dispatchGesture(gesture, object : GestureResultCallback() {
                        override fun onCompleted(g: GestureDescription?) { ok = true; done.countDown() }
                        override fun onCancelled(g: GestureDescription?) { done.countDown() }
                    }, null)
                }
            } catch (e: Exception) { false }
            sent && done.await(took + 4000, TimeUnit.MILLISECONDS) && ok
        } finally {
            Holon.main.post { letThrough(false) }
        }
    }

    fun press(key: String): Boolean {
        val action = when (key) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
            "quick_settings" -> GLOBAL_ACTION_QUICK_SETTINGS
            "power" -> GLOBAL_ACTION_POWER_DIALOG
            "lock" -> if (Build.VERSION.SDK_INT >= 28) GLOBAL_ACTION_LOCK_SCREEN else return false
            else -> return false
        }
        if (taken() || !Holon.controlling()) return false
        return try { performGlobalAction(action) } catch (e: Exception) { false }
    }

    // ── what the person is shown ──

    private fun px(dp: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, dp, resources.displayMetrics).toInt()

    @Suppress("DEPRECATION")
    private fun over(name: String, width: Int, height: Int, gravity: Int, touchable: Boolean): WindowManager.LayoutParams {
        var flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
        flags = flags or (if (touchable) WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
        return WindowManager.LayoutParams(width, height, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, flags, PixelFormat.TRANSLUCENT).apply {
            this.gravity = gravity
            title = name             // what Android's own list of windows calls it
            if (Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
    }

    private fun put(view: View, params: WindowManager.LayoutParams): Boolean =
        try { wm?.addView(view, params); wm != null } catch (e: Exception) { false }

    private fun take(view: View?) { if (view != null) try { wm?.removeView(view) } catch (e: Exception) { } }

    /** The hands are being taken away: nothing of the deck's stays over the other apps. */
    private fun clear() {
        Holon.main.removeCallbacks(unglass)
        take(glass); glass = null
        take(strip); strip = null
        // A question that was up is still a question: it goes on as a notification, where it can be answered.
        val id = cardFor
        val why = cardWhy
        val left = if (cardUntil > 0) maxOf(1000, cardUntil - SystemClock.uptimeMillis()) else 0
        closeCard(null)
        if (id != null && !Holon.visible) try { DeckService.ask(applicationContext, id, why, left) } catch (e: Exception) { }
    }

    /** The glass is on the screen only while there is a ring on it: nothing of the deck's lies over the other apps when it is not showing something. */
    private val unglass = Runnable { take(glass); glass = null }

    /** A ring where the deck is acting or pointing, and words beside it. */
    fun mark(box: Box?, words: String, ms: Long) {
        if (Build.VERSION.SDK_INT < OVERLAY_FROM) return
        Holon.main.post {
            Holon.main.removeCallbacks(unglass)
            if (box == null || ms <= 0) { unglass.run(); return@post }
            val g = glass ?: Glass(this).also {
                if (!put(it, over("holon-glass", WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, Gravity.TOP or Gravity.START, false))) return@post
                glass = it
            }
            g.show(box, words, ms)
            Holon.main.postDelayed(unglass, ms + 60)
        }
    }

    /** The strip that says the deck has its hands on the device, with the way to stop it. It is also how a touch of the person's is noticed. */
    @SuppressLint("ClickableViewAccessibility")
    private fun showStrip() {
        if (Build.VERSION.SDK_INT < OVERLAY_FROM || strip != null) return
        val view = TextView(this).apply {
            text = "HOLON  \u00b7  WORKING  \u00b7  TAP TO STOP"
            setTextColor(CYAN)
            textSize = 11f
            typeface = Typeface.MONOSPACE
            letterSpacing = 0.12f
            setPadding(px(14f), px(7f), px(14f), px(7f))
            background = Plate(CYAN, 0xFF05060C.toInt(), px(1f).toFloat())
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            setOnTouchListener { source, e ->
                if (source !== strip || !working) return@setOnTouchListener true
                when (e.actionMasked) {
                    MotionEvent.ACTION_OUTSIDE -> if (!ownOutside(e) && !Holon.visible && card == null) {
                        takenAt = SystemClock.uptimeMillis()
                    }
                    MotionEvent.ACTION_UP -> Holon.stopTurns()
                }
                true
            }
        }
        val params = over("holon-strip", WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL, true)
        params.y = px(34f)
        if (put(view, params)) strip = view
    }

    /** While the deck's own finger is down, its strip takes no touch: a press under it goes to what is under it. */
    private fun letThrough(on: Boolean) {
        val view = strip ?: return
        val params = view.layoutParams as? WindowManager.LayoutParams ?: return
        val flag = WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        params.flags = if (on) params.flags or flag else params.flags and flag.inv()
        try { wm?.updateViewLayout(view, params) } catch (e: Exception) { }
    }

    /** The hands are in use this turn: say so on the screen, from before the first press. */
    fun inUse() {
        val turn = control ?: return
        Holon.main.post { if (control === turn && working && live === this) showStrip() }
    }

    /** The turn is over: the strip goes. A ring stays for its own time (the mark of a press a moment, something pointed out long enough to read). */
    private fun rest() { take(strip); strip = null }

    /** Bring back the existing conversation. Never recreate a dismissed task or close an
     * activity sitting above it, such as a file picker or a draft awaiting the person. */
    private fun returnToDeck(turn: ControlTurn) {
        val home = Holon.activity ?: return
        if (turn.taskId != home.taskId || home.isFinishing || home.isDestroyed || Holon.visible ||
            !turn.returnAfterAction || taken() || !seen() || card != null || live !== this) return
        if (!returnEnabled(this)) return
        try {
            val manager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            @Suppress("DEPRECATION")
            val task = manager.appTasks.firstOrNull {
                val info = it.taskInfo
                val id = if (Build.VERSION.SDK_INT >= 29) info.taskId else info.id
                id == turn.taskId && (Build.VERSION.SDK_INT < 23 || info.topActivity == home.componentName)
            }
            if (task != null && control === turn && !taken() && seen() && !Holon.visible) {
                unglass.run()
                task.moveToFront()
            }
        } catch (_: RuntimeException) {
            // Some phones restrict task switches. Offer one tap back without retrying.
        }
        Holon.main.postDelayed({
            if (control === turn && !Holon.visible && !taken() && seen()) {
                try { DeckService.answered(this) } catch (_: RuntimeException) { }
            }
        }, 1200)
    }

    /** A step that needs a yes, asked over whatever is in front. [pauseMs] > 0: it goes ahead by itself after that long unless it is stopped. */
    fun ask(id: String, tool: String, why: String, pauseMs: Long): Boolean {
        if (Build.VERSION.SDK_INT < OVERLAY_FROM) return false
        closeCard(null)
        val pad = px(14f)
        val head = TextView(this).apply {
            text = if (pauseMs > 0) "GOING AHEAD IN ${pauseMs / 1000}" else "HOLON ASKS FIRST"
            setTextColor(if (pauseMs > 0) AMBER else RED); textSize = 11f; typeface = Typeface.MONOSPACE; letterSpacing = 0.18f
        }
        val body = TextView(this).apply {
            text = why.replaceFirstChar { it.uppercase() } + "."
            setTextColor(INK); textSize = 15f; maxLines = 6; ellipsize = TextUtils.TruncateAt.END
            setPadding(0, px(6f), 0, px(12f))
        }
        fun button(label: String, colour: Int, yes: Boolean) = TextView(this).apply {
            text = label
            setTextColor(colour); textSize = 13f; typeface = Typeface.MONOSPACE; letterSpacing = 0.14f; gravity = Gravity.CENTER
            setPadding(px(18f), px(12f), px(18f), px(12f))
            background = Plate(colour, 0x00000000, px(1f).toFloat())
            contentDescription = "holon-answer-" + (if (yes) "yes" else "no")
            setOnClickListener { Holon.answer(id, yes) }
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            val gap = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            addView(button(if (pauseMs > 0) "STOP IT" else "DON'T", RED, false), LinearLayout.LayoutParams(gap).apply { rightMargin = px(10f) })
            addView(button(if (pauseMs > 0) "GO NOW" else "ALLOW", GREEN, true), LinearLayout.LayoutParams(gap))
        }
        val view = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
            background = Plate(if (pauseMs > 0) AMBER else RED, 0xFF05060C.toInt(), px(1f).toFloat())
            addView(head); addView(body); addView(row)
        }
        val params = over("holon-ask", (resources.displayMetrics.widthPixels * 0.92f).toInt(), WindowManager.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL, true)
        params.y = px(56f)
        if (!put(view, params)) return false
        card = view; cardFor = id; cardWhy = why
        cardUntil = if (pauseMs > 0) SystemClock.uptimeMillis() + pauseMs else 0
        if (pauseMs > 0) {
            var left = pauseMs / 1000
            val tick = object : Runnable {
                override fun run() {
                    left--
                    if (left <= 0 || cardFor != id) return
                    head.text = "GOING AHEAD IN $left"
                    Holon.main.postDelayed(this, 1000)
                }
            }
            cardTick = tick
            Holon.main.postDelayed(tick, 1000)
        }
        return true
    }

    /** Take the question away: the one by this name, or whichever is up. */
    fun closeCard(id: String?) {
        if (id != null && id != cardFor) return
        cardTick?.let { Holon.main.removeCallbacks(it) }
        cardTick = null
        take(card); card = null; cardFor = null; cardWhy = ""; cardUntil = 0
    }

    /** Can the person see the screen just now: is it on, and not locked? */
    fun seen(): Boolean {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val guard = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        return power.isInteractive && !guard.isKeyguardLocked
    }

    companion object {
        @Volatile var live: DeckHands? = null
        private const val MOST_NODES = 1800
        private const val OVERLAY_FROM = 22          // Android 5.1: the first with a window an accessibility service may draw
        const val CYAN = 0xFF36E6FF.toInt(); const val RED = 0xFFFF4438.toInt(); const val GREEN = 0xFF5DFF9E.toInt()
        const val AMBER = 0xFFFFB02E.toInt(); const val INK = 0xFFD9E4FF.toInt()

        /** Whether a turn has the hands, and when the person last touched the screen themselves during it. */
        private class ControlTurn(val taskId: Int?) {
            @Volatile var returnAfterAction = false
            @Volatile var finished = false
        }
        @Volatile private var control: ControlTurn? = null
        private val working get() = control?.finished == false
        @Volatile private var takenAt = 0L
        const val RETURN_AFTER_ACTIONS = "return-after-actions"
        fun returnEnabled(context: Context) =
            context.getSharedPreferences("control", Context.MODE_PRIVATE).getBoolean(RETURN_AFTER_ACTIONS, true)

        /** Can this Android draw the deck's ring, strip and questions over other apps? */
        val canShow: Boolean get() = Build.VERSION.SDK_INT >= OVERLAY_FROM

        /** A turn began: the hands are the deck's again. */
        fun turnBegan() {
            live?.expectedOutside?.set(null)
            takenAt = 0
            control = ControlTurn(if (Holon.visible) Holon.activity?.taskId else null)
        }

        // A launch, a pointer or a draft may be the intended destination. Only an actual
        // operation arms the return. Intermediate reads and waits leave that decision alone.
        fun actionFinished(returnToConversation: Boolean) {
            control?.takeUnless { it.finished }?.returnAfterAction = returnToConversation
        }

        /** The turn is over: nothing of the deck's stays on the screen. */
        fun turnEnded(cancelled: Boolean) {
            val turn = control ?: return
            turn.finished = true
            val hands = live ?: return
            hands.expectedOutside.set(null)
            Holon.main.post {
                if (control !== turn) return@post
                hands.rest()
                if (!cancelled && turn.taskId != null) hands.returnToDeck(turn)
            }
        }

        /** The person touched the screen during this turn: the hands are off it until they speak again. */
        fun taken(): Boolean = takenAt != 0L

        /** Is the service switched on in Android's settings (whether or not Android has started it yet)? */
        fun allowed(context: Context): Boolean {
            val on = android.provider.Settings.Secure.getString(context.contentResolver, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
            val mine = android.content.ComponentName(context, DeckHands::class.java)
            return on.split(':').any { android.content.ComponentName.unflattenFromString(it) == mine }
        }
    }
}

/** A flat plate with a thin bright edge: the deck's panels, as a drawable. */
private class Plate(private val edge: Int, private val fill: Int, private val width: Float) : android.graphics.drawable.Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    override fun draw(canvas: Canvas) {
        val b = RectF(bounds).apply { inset(width / 2, width / 2) }
        paint.style = Paint.Style.FILL; paint.color = fill
        canvas.drawRect(b, paint)
        paint.style = Paint.Style.STROKE; paint.strokeWidth = width; paint.color = edge
        canvas.drawRect(b, paint)
    }
    override fun setAlpha(alpha: Int) { }
    override fun setColorFilter(filter: android.graphics.ColorFilter?) { }
    @Deprecated("Android's older way of asking.")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

/** The whole screen, as glass: a ring drawn on it where the deck is acting or pointing, and words beside the ring. Takes no touch. */
@SuppressLint("ViewConstructor")
private class Glass(context: Context) : View(context) {
    private var box: Box? = null
    private var words = ""
    private var until = 0L
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = DeckHands.CYAN }
    private val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0x5536E6FF }
    private val plate = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFF05060C.toInt() }     // solid: the app's own words do not show through the deck's
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = DeckHands.INK }
    private val d = resources.displayMetrics.density
    private val hide = Runnable { box = null; invalidate() }
    private val at = IntArray(2)
    private val r = RectF()
    private val p = RectF()

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    fun show(box: Box?, words: String, ms: Long) {
        removeCallbacks(hide)
        this.box = box; this.words = words
        until = SystemClock.uptimeMillis() + ms
        if (box != null && ms > 0) postDelayed(hide, ms)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val b = box ?: return
        // The box is given in the screen's own coordinates; this view may begin below the top of it.
        getLocationOnScreen(at)
        val pad = 6 * d
        r.set(b.left - at[0] - pad, b.top - at[1] - pad, b.right - at[0] + pad, b.bottom - at[1] + pad)
        // A thing as wide as the screen: the ring is drawn just inside the glass, not half off it.
        val edge = 5 * d
        r.set(maxOf(r.left, edge), maxOf(r.top, edge), minOf(r.right, width - edge), minOf(r.bottom, height - edge))
        if (r.width() <= 0 || r.height() <= 0) return
        val corner = minOf(18 * d, r.height() / 2)
        val remaining = until - SystemClock.uptimeMillis()
        val moving = remaining > 0 && android.os.Build.VERSION.SDK_INT >= 26 &&
            android.animation.ValueAnimator.areAnimatorsEnabled()
        val pulse = if (moving) kotlin.math.sin(remaining / 150.0).toFloat() else 0f
        glow.strokeWidth = (7 + 3*pulse) * d; ring.strokeWidth = (2 + .35f*pulse) * d
        if (moving) postInvalidateDelayed(33)
        canvas.drawRoundRect(r, corner, corner, glow)
        canvas.drawRoundRect(r, corner, corner, ring)
        if (words.isEmpty()) return
        ink.textSize = 15 * d
        val room = width - 32 * d
        val lines = wrap(words, room - 24 * d)
        val high = lines.size * ink.textSize * 1.3f + 16 * d
        val wide = (lines.maxOfOrNull { ink.measureText(it) } ?: 0f) + 24 * d
        // Under the ring where there is room, else over it.
        val top = if (r.bottom + 10 * d + high < height - 24 * d) r.bottom + 10 * d else maxOf(24 * d, r.top - 10 * d - high)
        val left = (r.centerX() - wide / 2).coerceIn(16 * d, maxOf(16 * d, width - 16 * d - wide))
        p.set(left, top, left + wide, top + high)
        canvas.drawRect(p, plate)
        canvas.drawRect(p, ring)
        var y = top + 8 * d + ink.textSize
        for (line in lines) { canvas.drawText(line, left + 12 * d, y, ink); y += ink.textSize * 1.3f }
    }

    private fun wrap(text: String, room: Float): List<String> {
        val out = ArrayList<String>()
        var line = ""
        for (word in text.split(Regex("\\s+"))) {
            val next = if (line.isEmpty()) word else "$line $word"
            if (ink.measureText(next) <= room || line.isEmpty()) line = next else { out.add(line); line = word }
            if (out.size >= 5) break
        }
        if (line.isNotEmpty() && out.size < 6) out.add(line)
        return out
    }
}

/** The deck's hands, as the engine is given them. */
class AndroidHands(private val app: android.app.Application, private val apps: Apps) : Hands {
    private fun hands(): DeckHands = DeckHands.live ?: throw Refused(unavailable() ?: "the deck's hands are not ready")

    override fun unavailable(): String? = when {
        DeckHands.live != null -> null
        DeckHands.allowed(app) -> "Holon Accessibility is enabled but disconnected. If it stays disconnected, switch Holon off and back on in Android Accessibility settings"
        else -> "the deck has not been given its hands on this device. The person can give them under connections, in \"this device\" (Android's settings: Accessibility, then Holon)"
    }

    override fun look(): UiScreen { val h = hands(); h.inUse(); return h.look() }
    override fun act(node: UiNode, what: String, text: String?): Boolean =
        hands().act(node, what, text).also { if (it) DeckHands.actionFinished(true) }
    override fun touch(points: List<Pair<Int, Int>>, ms: Long): Boolean =
        hands().touch(points, ms).also { if (it) DeckHands.actionFinished(true) }

    override val keys: List<String> get() = listOf("back", "home", "recents", "notifications", "quick_settings", "power") + (if (Build.VERSION.SDK_INT >= 28) listOf("lock") else emptyList())
    override fun press(key: String): Boolean = hands().press(key).also {
        if (it) DeckHands.actionFinished(key == "back")
    }

    override fun open(name: String): String {
        val h = hands()
        h.inUse()
        val hit = apps.find(name)
        val launch = app.packageManager.getLaunchIntentForPackage(hit.pkg) ?: throw Refused("${hit.name} cannot be opened")
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (taken() || !Holon.controlling()) throw Refused("Control ended.")
        try { h.startActivity(launch) } catch (e: Exception) { throw Refused("Android would not open ${hit.name}") }
        DeckHands.actionFinished(false)
        return hit.name
    }

    override fun mark(box: Box?, words: String, ms: Long) {
        DeckHands.actionFinished(false)
        DeckHands.live?.mark(box, words, ms)
    }
    override fun taken(): Boolean = DeckHands.taken()
}
