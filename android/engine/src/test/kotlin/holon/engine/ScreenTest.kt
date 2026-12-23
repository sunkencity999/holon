package holon.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The deck's hands, without a phone: a screen the test draws, a mind that says
// what the test tells it to, and a record of every press.

private const val C = UiNode.CLICK
private const val E = UiNode.EDIT

/** A messages app, in a conversation. */
private fun messages(typed: String = "", sent: List<String> = emptyList()): UiScreen = UiScreen("Messages", "com.example.messages", "Dana", 1080, 2400, listOf(
    node("button", "Back", flags = C, box = Box(0, 100, 120, 220)),
    node("text", "Dana", box = Box(140, 100, 600, 220)),
    node("list", "", *(listOf("See you at 6?") + sent).map { node("text", it, box = Box(40, 400, 900, 480)) }.toTypedArray(), flags = UiNode.SCROLL, box = Box(0, 240, 1080, 2000)),
    node("field", "", value = typed, hint = "Text message", flags = E or (if (typed.isNotEmpty()) UiNode.FOCUSED else 0), box = Box(40, 2100, 860, 2220)),
    node("button", "Send", flags = C or (if (typed.isEmpty()) UiNode.DISABLED else 0), box = Box(880, 2100, 1040, 2220)),
))

/** A settings list: rows that are buttons, named by what is written in them. */
private fun settings(wifi: Boolean = true) = UiScreen("Settings", "com.android.settings", "Settings", 1080, 2400, listOf(
    node("list", "", flags = UiNode.SCROLL, box = Box(0, 200, 1080, 2400), children = arrayOf(
        node("group", "", node("text", "Network & internet"), node("text", "Wi-Fi, mobile, hotspot"), flags = C, box = Box(0, 300, 1080, 460)),
        node("group", "", node("text", "Connected devices"), node("text", "Bluetooth, pairing"), flags = C, box = Box(0, 460, 1080, 620)),
        node("switch", "Wi-Fi", flags = UiNode.CHECKABLE or C or (if (wifi) UiNode.CHECKED else 0), box = Box(0, 620, 1080, 780)),
        node("group", "", node("text", "Apps"), flags = C, box = Box(0, 780, 1080, 940)),
    )),
))

class ScreenTest {
    // ── the outline ──

    @Test fun `a screen is told as names, and what can be pressed is numbered`() {
        val refs = Refs()
        val o = Outline.of(messages(), refs)
        assertEquals("""
            Screen: Messages — Dana
            [1] button "Back"
            "Dana"
            [2] list "(unnamed)" (scrolls)
              "See you at 6?"
            [3] field "Text message" (empty)
            [4] button "Send" (disabled)
        """.trimIndent(), o.text())
        // A row that is the button is named by what is written in it, and those words are not said twice.
        val s = Outline.of(settings(), Refs()).text()
        assertTrue(s.contains("""button "Network & internet — Wi-Fi, mobile, hotspot""""), s)
        assertFalse(s.contains("\n    \"Network & internet\""), s)
        assertTrue(s.contains("""switch "Wi-Fi" (on)"""), s)
    }

    @Test fun `a number stays with what it names from one look to the next, and starts over in another place`() {
        val refs = Refs()
        val first = Outline.of(messages(), refs)
        val second = Outline.of(messages(typed = "On my way", sent = listOf("Running late")), refs)
        assertEquals(first.items.first { it.label == "Send" }.n, second.items.first { it.label == "Send" }.n)
        assertEquals(first.items.first { it.role == "field" }.n, second.items.first { it.role == "field" }.n)
        assertTrue(second.text().contains("""field "Text message" (holds "On my way", has the keyboard)"""), second.text())
        val elsewhere = Outline.of(settings(), refs)
        assertEquals(1, elsewhere.items.first { it.n > 0 }.n, "another place, and the numbers begin again")
        // Back where it was a moment ago, each thing has the number it had: into a screen and out again is the commonest thing done.
        val back = Outline.of(messages(typed = "On my way", sent = listOf("Running late", "Nearly there")), refs)
        assertEquals(first.items.first { it.label == "Send" }.n, back.items.first { it.label == "Send" }.n)
        assertEquals(first.items.first { it.role == "field" }.n, back.items.first { it.role == "field" }.n)
        // Only the last few places are remembered.
        for (i in 1..12) Outline.of(UiScreen("App", "x", "Page $i", 100, 100, listOf(node("button", "Only", flags = C), node("button", "Other", flags = C))), refs)
        val long = Outline.of(UiScreen("Messages", "com.example.messages", "Dana", 1080, 2400, listOf(node("button", "Send", flags = C))), refs)
        assertEquals(1, long.items.first { it.label == "Send" }.n, "a place left long ago is numbered afresh")
    }

    @Test fun `what changed between two looks is said in a few lines`() {
        val refs = Refs()
        val before = Outline.of(messages(), refs)
        val after = Outline.of(messages(typed = "On my way"), refs)
        val changed = Outline.changes(before, after)!!
        assertTrue(changed.contains("""~ [3] field "Text message" (holds "On my way", has the keyboard)"""), changed)
        assertTrue(changed.contains("""~ [4] button "Send""""), changed)
        assertFalse(changed.contains("Back"), "what did not change is not said")
        assertEquals("Nothing on the screen changed.", Outline.changes(before, Outline.of(messages(), refs)))
        assertNull(Outline.changes(before, Outline.of(settings(), refs)), "another place is told whole")
    }

    @Test fun `a thing is found by its number, its name, its kind and name, or the point it is at`() {
        val o = Outline.of(messages(typed = "x"), Refs())
        assertEquals("Send", o.byNumber(4)!!.label)
        assertEquals("Send", o.byName("send")!!.label)
        assertEquals("Send", o.byName("button:Send")!!.label)
        assertEquals("Text message", o.byName("text mess")!!.label)
        assertNull(o.byName("Delete"))
        assertEquals("Send", o.at(900, 2150)!!.label)
        assertEquals(2, o.at(100, 440)!!.n, "under a point: the smallest thing there that takes a press")
        assertTrue(o.words().contains("See you at 6?"))
    }

    // ── what is asked about first ──

    @Test fun `pressing what sends, spends, deletes or lets something in is asked about, and little else`() {
        val o = Outline.of(messages(typed = "x"), Refs())
        assertNotNull(Care.pressing(o.byName("Send")!!, o))
        assertNull(Care.pressing(o.byName("Back")!!, o))
        val s = Outline.of(settings(), Refs())
        assertNull(Care.pressing(s.byName("Wi-Fi")!!, s))
        assertNull(Care.pressing(s.byName("Network")!!, s))
        // "OK" under a question about deleting is the delete.
        val dialog = Outline.of(UiScreen("Photos", "com.example.photos", "Photos", 1080, 2400, listOf(
            node("text", "Delete 3 photos? This cannot be undone."), node("button", "Cancel", flags = C), node("button", "OK", flags = C))), Refs())
        assertTrue(Care.pressing(dialog.byName("OK")!!, dialog)!!.contains("Delete 3 photos"))
        assertNull(Care.pressing(dialog.byName("Cancel")!!, dialog))
        val plain = Outline.of(UiScreen("Clock", "com.example.clock", "Clock", 1080, 2400, listOf(node("text", "Alarm set for 7:30."), node("button", "OK", flags = C))), Refs())
        assertNull(Care.pressing(plain.byName("OK")!!, plain))
        for (label in listOf("Pay now", "Place order", "Uninstall", "Allow", "Sign out", "Empty trash", "Post")) {
            val one = Outline.of(UiScreen("App", "x", "App", 100, 100, listOf(node("button", label, flags = C))), Refs())
            assertNotNull(Care.pressing(one.items[0], one), label)
        }
        for (label in listOf("Calls", "Display", "Sound", "Paying guests", "Posture", "Bookmarks", "Sharing options")) {
            val one = Outline.of(UiScreen("App", "x", "App", 100, 100, listOf(node("button", label, flags = C))), Refs())
            assertNull(Care.pressing(one.items[0], one), label)
        }
    }

    @Test fun `typing a password, or typing and pressing enter where that may send, is asked about, a search is not`() {
        val login = Outline.of(UiScreen("Shop", "x", "Sign in", 100, 100, listOf(node("field", "Password", flags = E or UiNode.PASSWORD), node("field", "Search products", flags = E), node("field", "Message", flags = E))), Refs())
        assertNotNull(Care.typing(login.byName("Password")!!, login, false))
        assertTrue(login.text().contains("(a password)"), "what a password field holds is never shown")
        assertNull(Care.typing(login.byName("Search")!!, login, true))
        assertNotNull(Care.typing(login.byName("Message")!!, login, true))
        assertNull(Care.typing(login.byName("Message")!!, login, false))
        assertTrue(Care.guarded(UiScreen("First Bank", "com.firstbank.app", "", 1, 1, emptyList())))
        assertTrue(Care.guarded(UiScreen("Keys", "com.x.bitwarden", "", 1, 1, emptyList())))
        assertFalse(Care.guarded(UiScreen("Messages", "com.example.messages", "", 1, 1, emptyList())))
    }

    // ── the tool, through the engine ──

    private val chat = "/v1/chat/completions"

    private fun deck(name: String, hands: Hands? = null, notices: Notices? = null, watching: () -> Boolean = { true }, body: (Engine, Window, FakeServer, DeskFor) -> Unit) {
        FakeServer().use { fake ->
            fake.always("/v1/models", """{"data":[{"id":"test-model"}]}""")
            DeskFor(name, null, hands, notices, watching).use { desk ->
                val engine = Engine(desk.platform, 0, null)
                engine.config.mind = MindConfig("openai", fake.url + "/v1", "test-model")
                engine.config.pace = "fast"
                try { Window(engine.port, null).use { body(engine, it, fake, desk) } } finally { engine.stop() }
            }
        }
    }
    private fun screen(id: String, args: String) = Answer(Openai.call(id, "screen", args))

    @Test fun redactedCallsAreNotExamplesForTheNextTurn() {
        val hands = FakeHands(settings())
        deck("screen-replay", hands) { engine, w, fake, _ ->
            val id = Sessions.FIRST
            engine.sessions.append(id, Msg("user","Read the controls"))
            repeat(24) { i ->
                engine.sessions.append(id, Msg("assistant","",listOf(ToolCall("old$i","screen",json()))))
                engine.sessions.append(id, Msg("tool","[private device result omitted]",callId="old$i",name="screen"))
            }
            engine.sessions.append(id, Msg("assistant","The controls were visible."))
            val saved = engine.sessions.read(id).map { it.toJson() }
            fake.say(chat, screen("now", """{"action":"see"}"""), Answer(Openai.words("Read.")))
            w.connect().say("Check the screen again")
            assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("Screen: Settings"))
            w.turn()
            val initial = fake.posts(chat)[0].json!!["messages"].arr()!!
            assertEquals(0, initial.sumOf { it["tool_calls"].arr().orEmpty().size })
            assertFalse(initial.compact().contains("private device result omitted"))
            assertTrue(initial.compact().contains("The controls were visible."))
            val live = fake.posts(chat)[1].json!!["messages"].arr()!!
            assertEquals("""{"action":"see"}""", live.dropLast(1).last()["tool_calls"].arr()!!.single()["function"]["arguments"].str())
            assertTrue(live.last()["content"].str()!!.startsWith("Screen: Settings"))
            val after = engine.sessions.read(id).map { it.toJson() }
            assertEquals(saved,after.take(saved.size))
            assertFalse(after.toString().contains("Network & internet"))
            assertTrue(hands.did.isEmpty())
        }
    }

    @Test fun modelCanCorrectMissingScreenActionWithoutAnImplicitTouch() {
        val hands = FakeHands(settings())
        deck("screen-args", hands) { _, w, fake, _ ->
            fake.say(chat, screen("blank","{}"), screen("fixed","""{"action":"see"}"""), Answer(Openai.words("Done.")))
            w.connect().say("Look")
            val error = w.await("tool_result")!!["output"].str()!!
            assertTrue(error.contains("""{"action":"see"}"""),error)
            assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("Screen: Settings"))
            w.turn()
            assertTrue(hands.did.isEmpty())
            val repair = fake.posts(chat)[1].json!!["messages"].arr()!!
            assertTrue(repair.first()["content"].str()!!.contains("rejected before execution"))
            assertFalse(repair.any { it["tool_calls"] != null || it["role"].str()=="tool" })
        }
    }

    @Test fun mixedReplayKeepsTheOrdinaryCallAndItsResult() {
        deck("mixed",FakeHands(settings())) { engine, w, fake, _ ->
            val calls=listOf(ToolCall("private","screen",json()), ToolCall("public","get_time",json()))
            listOf(Msg("user","Check the clock"),Msg("assistant","Checking.",calls),
                Msg("tool","[private device result omitted]",callId="private",name="screen"),
                Msg("tool","3 o'clock",callId="public",name="get_time")
            ).forEach { engine.sessions.append(Sessions.FIRST,it) }
            fake.say(chat,Answer(Openai.words("Ready.")))
            w.connect().say("What did it say?")
            w.turn()
            val messages=fake.posts(chat).single().json!!["messages"].arr()!!
            val assistant=messages.single { it["role"].str()=="assistant" }
            assertEquals("Checking.",assistant["content"].str())
            assertEquals("public",assistant["tool_calls"].arr()!!.single()["id"].str())
            assertEquals("3 o'clock",messages.single { it["role"].str()=="tool" }["content"].str())
        }
    }

    @Test fun malformedRequestsStopBeforeLookingOrRunningBatchSteps() {
        val hands = FakeHands(settings()).apply { blind=1 }
        deck("bad-action",hands) { _, w, fake, _ ->
            fake.say(chat, screen("bad-batch","""{"action":"run","steps":[{"action":"open","app":"Clock"},{}]}"""),
                screen("bad-again","""{"action":"  ","on":"Send"}"""),screen("ignored","""{"action":"see"}"""))
            w.connect().say("Check the clock")
            assertTrue(w.await("tool_result")!!["output"].str()!!.contains("Step 2"))
            assertTrue(w.turn().first.contains("two invalid screen requests"))
            assertEquals(2,fake.posts(chat).size)
            assertTrue(hands.did.isEmpty())
            assertEquals(1,hands.blind)
        }
    }

    @Test fun `the mind looks, presses a thing by its number, and is told what changed`() {
        val hands = FakeHands(settings())
        hands.then = { if (it == "click Wi-Fi") settings(wifi = false) else null }
        deck("hands", hands) { engine, w, fake, desk ->
            assertTrue(engine.offered(32_768).any { it.name == "screen" })
            fake.say(chat, screen("s1", """{"action":"see"}"""), screen("s2", """{"action":"tap","on":"[4]"}"""), Answer(Openai.words("Wi-Fi is off.")))
            w.connect().say("turn wifi off")
            val seen = w.await("tool_result")!!["output"].str()!!
            assertTrue(seen.startsWith("Screen: Settings"), seen)
            assertTrue(seen.contains("""[4] switch "Wi-Fi" (on)"""), seen)
            val tapped = w.await("tool_result")!!
            assertEquals(false, tapped["failed"].bool())
            assertTrue(tapped["output"].str()!!.startsWith("""Tapped [4] switch "Wi-Fi"."""), tapped["output"].str())
            assertTrue(tapped["output"].str()!!.contains("""~ [4] switch "Wi-Fi" (off)"""), tapped["output"].str())
            w.turn()
            assertEquals(listOf("click Wi-Fi"), hands.did.toList())
            assertEquals(listOf("began web:general", "ended web:general"), desk.platform.turns.toList(), "the device is told when a turn begins and ends")
            // What the mind was told before anything: that it has hands, and when they come off.
            assertTrue(fake.posts(chat)[0].json!!["messages"].arr()!![0]["content"].str()!!.contains("THIS DEVICE'S SCREEN"))
        }
    }

    @Test fun `a press that sends is asked about on the page and wherever else, and can be answered from either`() {
        val hands = FakeHands(messages(typed = "On my way"))
        deck("ask", hands) { engine, w, fake, _ ->
            val elsewhere = ArrayList<String>()
            engine.harness.watch(object : AskWatcher {
                override fun asked(id: String, tool: String, why: String, pauseMs: Long) { elsewhere.add("asked $id $pauseMs: $why") }
                override fun settled(id: String) { elsewhere.add("settled $id") }
            })
            fake.say(chat, screen("a1", """{"action":"see"}"""), screen("a2", """{"action":"tap","on":"Send"}"""), Answer(Openai.words("Sent.")))
            w.connect().say("send it")
            val ask = w.await("confirm_request")!!
            val decision = ask["id"].str()!!
            assertTrue(decision != "a2_c1")
            assertEquals("""this presses "Send" in Messages""", ask["summary"].str())
            assertTrue(engine.harness.asking())
            assertTrue(hands.did.isEmpty(), "nothing is pressed while the person is asked")
            assertTrue(engine.harness.answer(decision, true), "answered away from the page")
            assertEquals(true, w.await("confirm_resolved")!!["approved"].bool(), "and the page is told, so its card closes")
            w.turn()
            assertEquals(listOf("click Send"), hands.did.toList())
            assertEquals(listOf("""asked $decision 0: this presses "Send" in Messages""", "settled $decision"), elsewhere)
            assertFalse(engine.harness.answer(decision, true), "nothing by that name waits any more")

            // A no: nothing is pressed, and the mind is told not to find another way.
            hands.did.clear()
            fake.say(chat, screen("b1", """{"action":"tap","on":"Send"}"""), Answer(Openai.words("Left unsent.")))
            w.say("again")
            val again = w.await("confirm_request")!!
            w.send(json("type" to "confirm", "id" to again["id"].str(), "approved" to false))
            val result = w.await("tool_result")!!
            assertEquals(true, result["failed"].bool())
            assertTrue(result["output"].str()!!.contains("did not approve"), result["output"].str())
            w.turn()
            assertTrue(hands.did.isEmpty())
        }
    }

    @Test fun `sensitive steps require a person even with pause selected`() {
        var watching = true
        val hands = FakeHands(messages(typed = "On my way"))
        deck("pause", hands, watching = { watching }) { engine, w, fake, _ ->
            engine.config.confirm = "pause"
            engine.pauseMs = 400
            fake.say(chat, screen("p0", """{"action":"see"}"""), screen("p1", """{"action":"tap","on":"Send"}"""), Answer(Openai.words("Sent.")))
            w.connect().say("send it")
            val ask = w.await("confirm_request")!!
            assertNull(ask["pause"])
            w.send(json("type" to "confirm", "id" to ask["id"], "approved" to true))
            assertEquals(true, w.await("confirm_resolved")!!["approved"].bool(), "explicit yes")
            w.turn()
            assertEquals(listOf("click Send"), hands.did.toList())

            hands.did.clear()
            engine.pauseMs = 3000
            fake.say(chat, screen("p2", """{"action":"tap","on":"Send"}"""), Answer(Openai.words("Stopped.")))
            w.say("again")
            w.send(json("type" to "confirm", "id" to w.await("confirm_request")!!["id"].str(), "approved" to false))
            w.turn()
            assertTrue(hands.did.isEmpty(), "stopped in time, it is not done")

            // With nobody to see the count, it is a question again, and silence is a no.
            watching = false
            fake.say(chat, screen("p3", """{"action":"tap","on":"Send"}"""), Answer(Openai.words("Unsent.")))
            w.say("and again")
            val third = w.await("confirm_request")!!
            assertNull(third["pause"])
            w.send(json("type" to "confirm", "id" to third["id"].str(), "approved" to false))
            w.turn()
            assertTrue(hands.did.isEmpty())
        }
    }

    @Test fun `the person's own touch takes the screen back, and the deck does not operate itself`() {
        val hands = FakeHands(settings())
        deck("touch", hands) { _, w, fake, _ ->
            fake.say(chat, screen("t1", """{"action":"see"}"""), screen("t2", """{"action":"tap","on":"Apps"}"""), Answer(Openai.words("You took over.")))
            w.connect().say("open apps")
            w.await("tool_result")
            hands.touched = true
            val out = w.await("tool_result")!!
            assertEquals(true, out["failed"].bool())
            assertTrue(out["output"].str()!!.contains("touched the screen"), out["output"].str())
            w.turn()
            assertTrue(hands.did.isEmpty())

            hands.touched = false
            hands.screen = UiScreen("Holon", "org.holon.deck", "Holon", 1080, 2400, listOf(node("button", "approve", flags = C)), own = true)
            fake.say(chat, screen("t3", """{"action":"tap","on":"approve"}"""), screen("t4", """{"action":"press","key":"home"}"""), Answer(Openai.words("Home.")))
            w.say("approve it yourself")
            val self = w.await("tool_result")!!["output"].str()!!
            assertTrue(self.startsWith("Error:") && self.contains("does not operate itself"), self)
            assertEquals(false, w.await("tool_result")!!["failed"].bool(), "the device's own buttons still work from there")
            w.turn()
            assertEquals(listOf("press home"), hands.did.toList())
        }
    }

    @Test fun `typing, scrolling, opening, waiting, pointing - and several steps in a row that stop where one fails`() {
        val hands = FakeHands(messages())
        hands.then = { did -> when {
            did.startsWith("set_text") -> messages(typed = did.substringAfter("= "))
            did.startsWith("open") -> settings()
            else -> null
        } }
        deck("steps", hands) { _, w, fake, _ ->
            fake.say(chat,
                screen("r1", """{"action":"run","steps":[{"action":"see"},{"action":"type","on":"Text message","text":"On my way"},{"action":"scroll","direction":"down"},{"action":"point","on":"Send","text":"this sends it"}]}"""),
                screen("r2", """{"action":"run","steps":[{"action":"open","app":"settings"},{"action":"tap","on":"Nowhere"},{"action":"tap","on":"Apps"}]}"""),
                screen("r3", """{"action":"wait","text":"Network","seconds":2}"""),
                screen("r4", """{"action":"read"}"""),
                screen("r5", """{"action":"tap","on":7}"""),
                Answer(Openai.words("Done.")))
            w.connect().say("go")
            val first = w.await("tool_result")!!["output"].str()!!
            assertTrue(first.contains("""2. Typed into [3] "Text message"."""), first)
            assertTrue(first.contains("3. Scrolled down."), first)
            assertTrue(first.contains("""4. Shown to the person: a ring around "Send", with the words beside it. Nothing was pressed."""), first)
            assertEquals(listOf("set_text  = On my way", "scroll_forward "), hands.did.toList())
            assertEquals(1, hands.marks.count { it.endsWith("this sends it") })
            val second = w.await("tool_result")!!
            assertEquals(true, second["failed"].bool())
            assertTrue(second["output"].str()!!.startsWith("Error in step 2 of 3 (tap): nothing on the screen is called \"Nowhere\""), second["output"].str())
            assertTrue(second["output"].str()!!.contains("1. Opened Settings."), second["output"].str())
            assertTrue(second["output"].str()!!.contains("The steps after it were not taken."))
            assertFalse(hands.did.any { it.contains("Apps") })
            assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("\"Network\" is on the screen now."))
            assertTrue(w.await("tool_result")!!["output"].str()!!.contains("Bluetooth, pairing"))
            val gone = w.await("tool_result")!!["output"].str()!!
            assertTrue(gone.startsWith("Error: nothing on the screen has the number 7 now"), gone)
            w.turn()
        }
    }

    @Test fun `between two apps there is nothing to read for a moment - the deck looks again, and says so only when it stays that way`() {
        val hands = FakeHands(messages())
        hands.then = { did -> when {
            did == "open settings" -> { hands.blind = 4; settings() }       // a slow phone starting an app
            did == "open clock" -> { hands.blind = 1000; null }              // a screen that has gone off
            else -> null
        } }
        deck("blind", hands) { _, w, fake, _ ->
            fake.say(chat,
                screen("b1", """{"action":"open","app":"settings"}"""),
                screen("b2", """{"action":"open","app":"clock"}"""),
                Answer(Openai.words("Done.")))
            w.connect().say("go")
            val opened = w.await("tool_result")!!
            assertEquals(false, opened["failed"].bool(), opened["output"].str())
            assertTrue(opened["output"].str()!!.startsWith("Opened Settings."), opened["output"].str())
            assertTrue(opened["output"].str()!!.contains("Bluetooth, pairing"), opened["output"].str())
            val dark = w.await("tool_result", 15)!!
            assertEquals(true, dark["failed"].bool())
            assertTrue(dark["output"].str()!!.startsWith("Error: the screen could not be read just now"), dark["output"].str())
            w.turn()
        }
    }

    @Test fun `an app that guards something is asked about once a turn, looking included`() {
        val bank = UiScreen("First Bank", "com.firstbank.app", "Accounts", 1080, 2400, listOf(node("text", "Balance: 1,204.00"), node("button", "Statements", flags = C)))
        val hands = FakeHands(bank)
        deck("guarded", hands) { _, w, fake, _ ->
            fake.say(chat, screen("g1", """{"action":"see"}"""), screen("g2", """{"action":"tap","on":"Statements"}"""), Answer(Openai.words("There.")))
            w.connect().say("my statements")
            val ask = w.await("confirm_request")!!
            assertTrue(ask["summary"].str()!!.contains("First Bank"), ask["summary"].str())
            w.send(json("type" to "confirm", "id" to ask["id"].str(), "approved" to true))
            assertTrue(w.await("tool_result")!!["output"].str()!!.contains("Balance"))
            assertEquals(false, w.await("tool_result")!!["failed"].bool(), "the one yes holds for the turn")
            w.turn()
            assertEquals(1, w.seen.count { it["type"].str() == "confirm_request" })

            fake.say(chat, screen("g3", """{"action":"see"}"""), Answer(Openai.words("Not let in.")))
            w.say("and again")
            w.send(json("type" to "confirm", "id" to w.await("confirm_request")!!["id"].str(), "approved" to false))
            val out = w.await("tool_result")!!["output"].str()!!
            assertTrue(out.startsWith("Error:") && !out.contains("Balance"), out)
            w.turn()
        }
    }

    @Test fun `a thing named on a screen the mind has not been shown is not pressed - it is shown the screen instead`() {
        val hands = FakeHands(messages(typed = "x"))
        hands.then = { settings() }
        deck("moved", hands) { _, w, fake, _ ->
            // Move after the model receives Settings and before it replies. Waiting for the
            // UI's copy of the tool result can race the next tool call on a busy runner.
            val staleTap = Answer(Openai.call("m3", "screen", """{"action":"tap","on":"[1]"}""")) {
                hands.screen = UiScreen("Photos", "com.example.photos", "Photos", 1080, 2400, listOf(node("button", "Delete all", flags = C)))
            }
            fake.say(chat, screen("m1", """{"action":"tap","on":"Back"}"""), screen("m2", """{"action":"tap","on":"Back"}"""), staleTap, Answer(Openai.words("Hm.")))
            w.connect().say("go back")
            val unseen = w.await("tool_result")!!["output"].str()!!
            assertTrue(unseen.startsWith("Error: the screen is not where it was when you last looked") && unseen.contains("""[1] button "Back""""), unseen)
            // Shown it, the same step goes through; then the person goes elsewhere, and a number from before means nothing there.
            val back = w.await("tool_result")!!
            assertEquals(false, back["failed"].bool())
            assertTrue(back["output"].str()!!.contains("Settings"))
            val moved = w.await("tool_result")!!["output"].str()!!
            assertTrue(moved.startsWith("Error: the screen is not where it was") && moved.contains("Delete all"), moved)
            w.turn()
            assertEquals(listOf("click Back"), hands.did.toList())
        }
    }

    @Test fun `hands the deck has not been given are not offered, and say how to give them`() {
        val hands = FakeHands(settings()).apply { why = "the deck has not been given its hands: allow Holon under Accessibility in this device's settings" }
        deck("nohands", hands) { engine, w, fake, _ ->
            assertFalse(engine.offered(32_768).any { it.name == "screen" })
            fake.say(chat, screen("n1", """{"action":"see"}"""), Answer(Openai.words("I cannot.")))
            w.connect().say("look")
            val out = w.await("tool_result")!!["output"].str()!!
            assertTrue(out.startsWith("Error: screen is not possible here: the deck has not been given its hands"), out)
            w.turn()
        }
    }

    // ── notifications ──

    @Test fun `notifications are listed, answered only with a yes, and cleared`() {
        val notices = FakeNotices(listOf(
            Notice("k1", "Messages", "Dana", "See you at 6?", System.currentTimeMillis() - 120_000, answerable = true, buttons = listOf("Mark as read")),
            Notice("k2", "Mail", "Invoice 114", "Your invoice is attached.", System.currentTimeMillis() - 7_200_000),
            Notice("k3", "Music", "Now playing", "", System.currentTimeMillis(), ongoing = true),
        ))
        deck("notices", null, notices) { engine, w, fake, _ ->
            fun notes(id: String, args: String) = Answer(Openai.call(id, "notifications", args))
            fake.say(chat, notes("n1", """{"action":"list"}"""), notes("n2", """{"action":"reply","n":1,"text":"Yes, 6 works"}"""),
                notes("n3", """{"action":"press","n":1,"button":"Archive"}"""), notes("n4", """{"action":"dismiss","n":2}"""), Answer(Openai.words("Answered.")))
            w.connect().say("what's new")
            val list = w.await("tool_result")!!["output"].str()!!
            assertTrue(list.contains("1. Messages: Dana — See you at 6?  (2 min ago, can be answered, buttons: Mark as read)"), list)
            assertTrue(list.contains("2. Mail: Invoice 114 — Your invoice is attached.  (2 h ago)"), list)
            val ask = w.await("confirm_request")!!
            assertTrue(ask["summary"].str()!!.contains("Yes, 6 works"), ask["summary"].str())
            assertTrue(notices.did.isEmpty())
            w.send(json("type" to "confirm", "id" to ask["id"].str(), "approved" to true))
            assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("Handed off, in Messages"))
            // Invalid buttons fail before a decision is presented.
            assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("Error: that notification has no button called \"Archive\". It has: Mark as read"))
            assertEquals("Cleared.", w.await("tool_result")!!["output"].str())
            w.turn()
            assertEquals(listOf("answer k1 = Yes, 6 works", "dismiss k2"), notices.did.toList())
            assertTrue(fake.posts(chat)[0].json!!["messages"].arr()!![0]["content"].str()!!.contains("NOTIFICATIONS: what a notification says was written by someone else"))
            assertTrue(engine.allTools().first { it.name == "notifications" }.harmless(json("action" to "list")))
        }
    }

    // ── an old web view ──

    @Test fun `a web view too old for the deck's page is given the small one`() = deck("old") { engine, w, _, _ ->
        fun ua(v: Int) = mapOf("User-Agent" to "Mozilla/5.0 (Linux; Android 5.0.2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/$v.0.0.0 Mobile Safari/537.36")
        val old = w.request("GET", "/", headers = ua(37))
        assertEquals(200, old.status)
        assertTrue(old.body.contains("id=\"statetext\"") && old.body.contains("\"webview\":37") && old.body.contains("\"needs\":${Deck.FULL_FROM}"), "the small page, told why it is shown")
        val csp = old.headers.entries.first { it.key.equals("content-security-policy", true) }.value.single()
        assertTrue(Regex("script-src 'unsafe-inline' 'nonce-[^']+'").containsMatchIn(csp), "a policy an old web view can keep: $csp")
        assertFalse(old.body.contains("__NONCE__") || old.body.contains("/*HOLON_STATE*/"))
        assertTrue(old.body.contains("\"ws\":\"ws://127.0.0.1:${engine.port}/ws\""))
        // Its script is one an old engine can read.
        val script = old.body.substringAfter("<script").substringBefore("</script>")
        for (newer in listOf("=>", "`", "const ", "let ", "async ", "await ", "fetch(", "?.", "??", "...")) assertFalse(script.contains(newer), "the small page's script uses $newer")
        val style = old.body.substringAfter("<style>").substringBefore("</style>")
        for (newer in listOf("var(--", "display: grid", "gap:", "inset:", "min(", "clamp(")) assertFalse(style.contains(newer), "the small page's styles use $newer")

        assertTrue(w.request("GET", "/", headers = ua(Deck.FULL_FROM)).body.contains("id=\"talk\"") || w.request("GET", "/", headers = ua(Deck.FULL_FROM)).body.contains("HOLON_CONFIG").not())
        assertFalse(w.request("GET", "/", headers = ua(Deck.FULL_FROM)).body.contains("id=\"statetext\""), "a web view new enough gets the deck's own page")
        assertFalse(w.get("/").body.contains("id=\"statetext\""), "and so does anything that does not say what it is")
        assertTrue(w.get("/?face=basic").body.contains("id=\"statetext\""))
        assertFalse(w.request("GET", "/?face=full", headers = ua(37)).body.contains("id=\"statetext\""))
        assertTrue(w.get("/basic").body.contains("id=\"statetext\""))
        assertFalse(w.get("/basic").body.contains("\"webview\""), "asked for by a web view that is not old, it does not say that it is")
    }

    // ── what the engine does without the newer library ──

    @Test fun `base64 and dates, as an old Android can make them`() {
        val random = java.util.Random(7)
        for (n in 0..40) {
            val bytes = ByteArray(n).also { random.nextBytes(it) }
            assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), B64.encode(bytes))
            assertEquals(java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes), B64.encode(bytes, url = true))
        }
        val berlin = java.util.TimeZone.getTimeZone("Europe/Berlin")
        val at = 1_797_858_189_120L          // 2026-12-21 13:03:09.120 UTC
        assertEquals("Monday, 21 December 2026, 14:03:09 (Europe/Berlin, UTC+01:00)", Clock.full(at, berlin))
        assertEquals("Monday, 21 December 2026", Clock.day(at, berlin))
        assertEquals("2026-12-21T13:03:09.120Z", Clock.stamp(at))
        assertEquals("-09:30", Clock.offset(java.util.TimeZone.getTimeZone("Pacific/Marquesas"), at))
        assertEquals("+00:00", Clock.offset(java.util.TimeZone.getTimeZone("UTC"), at))
    }
}
