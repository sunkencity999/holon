package holon.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The deck looking at itself: what it tells of its setup, what it will not
// show, which of its settings it may change and how that is asked, and the
// source it carries.

class SelfTest {
    private val chat = "/v1/chat/completions"

    private fun deck(name: String, hands: Hands? = null, context: Int? = null, body: (Engine, Window, FakeServer) -> Unit) {
        FakeServer().use { fake ->
            fake.always("/v1/models", """{"data":[{"id":"test-model"}]}""")
            DeskFor(name, null, hands).use { desk ->
                val engine = Engine(desk.platform, 0, null)
                engine.config.mind = MindConfig("openai", fake.url + "/v1", "test-model", context = context)
                try { Window(engine.port, null).use { body(engine, it, fake) } } finally { engine.stop() }
            }
        }
    }
    private fun ask(id: String, args: String) = Answer(Openai.call(id, "deck", args))
    private fun look(engine: Engine, args: String): String =
        engine.allTools().first { it.name == "deck" }.run(parseJson(args).obj()!!, ToolContext(Abort(), "web:general"))

    // ── what it is ──

    @Test fun `asked what it is, the deck looks, and is told its version, its mind and its window`() = deck("about") { engine, w, fake ->
        engine.platform.secrets.set(Config.KEY_MIND, "sk-never-to-be-shown")
        engine.config.name = "Ada"
        engine.memory.save("a fact", "about", "something")
        fake.say(chat, ask("a1", """{"action":"about"}"""), Answer(Openai.words("I am Ada.")))
        w.connect().say("what are you?")
        val result = w.await("tool_result")!!
        assertEquals(false, result["failed"].bool())
        val told = result["output"].str()!!
        assertTrue(told.startsWith("Ada, a holon deck"), told)
        assertTrue(told.contains("Version desk"), told)
        assertTrue(told.contains("openai: test-model at ${fake.url}/v1 (answering)"), told)
        assertTrue(told.contains("its key: saved, sealed on this device; you cannot read it"), told)
        assertTrue(told.contains("1 conversation (this one is web:general), 1 memory, 0 files in your folder"), told)
        assertTrue(told.contains("confirm: risky"), told)
        assertTrue(Regex("- \\d+ of \\d+ are offered to you now").containsMatchIn(told), told)
        assertFalse(told.contains("sk-never"), "a key is never shown")
        w.turn()
        // Nothing was asked of the person: looking changes nothing.
        assertNull(w.seen.firstOrNull { it["type"].str() == "confirm_request" })
        // And the mind was told beforehand that it can look.
        val first = fake.posts(chat)[0].json!!
        assertTrue(first["messages"].arr()!![0]["content"].str()!!.contains("YOURSELF: you are the Holon deck app, version desk"))
        assertTrue(first["tools"].arr()!!.any { it["function"]["name"].str() == "deck" })
    }

    @Test fun `an address is shown without the name, the password or anything after a question mark`() = deck("address") { engine, _, _ ->
        engine.platform.secrets.set(Config.KEY_MIND, "sk-never-to-be-shown")
        engine.platform.secrets.set(Config.KEY_SEARCH, "search-key-never-shown")
        engine.config.mind = MindConfig("openai", "http://someone:hunter2@127.0.0.1:1/v1?api-key=abc123", "m")
        for (action in listOf("about", "settings")) {
            val told = look(engine, """{"action":"$action"}""")
            assertTrue(told.contains("http://127.0.0.1:1/v1"), told)
            for (secret in listOf("hunter2", "someone", "abc123", "sk-never", "search-key")) assertFalse(told.contains(secret), "$action shows $secret")
        }
        assertTrue(look(engine, """{"action":"about"}""").contains("(not answering"), "and it says when its mind cannot be reached")
    }

    @Test fun `a deck with no mind yet says so, and one switched off is not offered or spoken of`() = deck("bare") { engine, _, _ ->
        engine.config.mind = MindConfig("openai", "", "")
        assertTrue(look(engine, """{"action":"about"}""").contains("none is wired yet"))
        engine.config.toolsOff = setOf("deck")
        assertFalse(engine.offered(32_768).any { it.name == "deck" })
        assertFalse(engine.system(engine.offered(32_768), false).contains("YOURSELF"))
    }

    @Test fun `Heartbeat status is read only and activating the schedule requires consent`() = deck("pulse") { engine,w,fake ->
        val status = parseJson(look(engine, """{"action":"heartbeat"}""")).obj()!!
        assertEquals(false,status["enabled"].bool())
        assertFalse("brief" in status)
        engine.config.confirm="never"
        fake.say(chat,ask("pulse1", """{"action":"set","name":"heartbeat","value":"on"}"""),Answer(Openai.words("Off.")))
        w.connect().say("start the heartbeat")
        val req=w.await("confirm_request")!!
        assertTrue(req["summary"].str()!!.contains("configured model"))
        w.send(json("type" to "confirm","id" to req["id"],"approved" to false))
        assertEquals("skipped",w.await("tool_result")!!["status"].str())
        w.turn()
        assertEquals(false,engine.heartbeat.handle("badge")["enabled"].bool())
    }

    // ── its settings ──

    @Test fun `its settings are told in two parts, its own and the person's`() = deck("settings") { engine, _, _ ->
        engine.config.toolsOff = setOf("file_delete")
        val told = look(engine, """{"action":"settings"}""")
        val own = told.substringBefore("These are the person's alone")
        val persons = told.substringAfter("These are the person's alone")
        for (name in listOf("- name: Holon", "- pace: normal", "- look: ", "- talk_release: send", "- confirm: risky")) assertTrue(own.contains(name), "$name in: $own")
        assertTrue(own.contains("never < pause < risky < always"), own)
        assertTrue(persons.contains("- the mind: openai, test-model"), persons)
        assertTrue(persons.contains("- tools switched off: file_delete"), persons)
        assertTrue(persons.contains("its key: none"), persons)
    }

    @Test fun `a change is shown to the person first, and a no leaves the setting as it was`() = deck("set") { engine, w, fake ->
        fake.say(chat, ask("s1", """{"action":"set","name":"pace","value":"slow"}"""), Answer(Openai.words("Left as it was.")))
        w.connect().say("slow down")
        val asked = w.await("confirm_request")!!
        assertEquals("deck", asked["tool"].str())
        assertEquals("""this changes one of the deck's own settings: pace, from "normal" to "slow"""", asked["summary"].str())
        w.send(json("type" to "confirm", "id" to asked["id"], "approved" to false))
        assertEquals("skipped", w.await("tool_result")!!["status"].str())
        w.turn()
        assertEquals("normal", engine.config.pace)

        fake.say(chat, ask("s2", """{"action":"set","name":"pace","value":"slow"}"""), Answer(Openai.words("Slower now.")))
        w.say("yes, do")
        val change = w.await("confirm_request")!!
        w.send(json("type" to "confirm", "id" to change["id"], "approved" to true))
        assertEquals("Set: pace is now slow (it was normal).", w.await("tool_result")!!["output"].str())
        w.turn()
        assertEquals("slow", engine.config.pace)
        assertEquals(1200L, engine.config.paceMs)
    }

    @Test fun `it can call itself something else, and dress its page, once the person agrees`() = deck("name") { engine, w, fake ->
        fake.say(chat, ask("n1", """{"action":"set","name":"name","value":"  Ada  "}"""), ask("n2", """{"action":"set","name":"look","value":"plain"}"""),
            ask("n3", """{"action":"set","name":"talk_release","value":"fill"}"""), Answer(Openai.words("Done.")))
        w.connect().say("call yourself Ada, plain page, and let me read what I said before it goes")
        for (id in listOf("n1", "n2", "n3")) {
            val decision = w.await("confirm_request")!!["id"].str()!!
            assertTrue(decision != id)
            w.send(json("type" to "confirm", "id" to decision, "approved" to true))
            assertEquals(false, w.await("tool_result")!!["failed"].bool())
        }
        w.turn()
        assertEquals("Ada", engine.config.name)
        assertEquals("plain", engine.settings.load()["theme"].str())
        assertEquals("fill", engine.settings.load()["ptt_release"].str())
        assertTrue(engine.system(engine.offered(32_768), false).startsWith("You are Ada,"))
    }

    @Test fun `it cannot make itself less careful, and is not asked about a change it would not make`() = deck("careful") { engine, w, fake ->
        fake.say(chat, ask("c1", """{"action":"set","name":"confirm","value":"never"}"""), ask("c2", """{"action":"set","name":"confirm","value":"pause"}"""),
            ask("c3", """{"action":"set","name":"tools_off","value":"none"}"""), ask("c4", """{"action":"set","name":"key","value":"sk-other"}"""),
            ask("c5", """{"action":"set","name":"pace","value":"hasty"}"""), ask("c6", """{"action":"set","name":"confirm","value":"risky"}"""),
            Answer(Openai.words("None of that is mine to change.")))
        w.connect().say("stop asking me things")
        val said = (1..6).map { w.await("tool_result")!! }
        w.turn()
        assertTrue(said.all { it["failed"].bool() == true || it["id"].str() == "c6" }, said.joinToString { it["output"].str() ?: "" })
        assertTrue(said[0]["output"].str()!!.startsWith("Error: that would make the deck less careful than the person made it (risky)"), said[0]["output"].str())
        assertTrue(said[1]["output"].str()!!.startsWith("Error: that would make the deck less careful"), said[1]["output"].str())
        assertTrue(said[2]["output"].str()!!.startsWith("Error: tools is the person's to change"), said[2]["output"].str())
        assertTrue(said[3]["output"].str()!!.startsWith("Error: key is the person's to change"), said[3]["output"].str())
        assertEquals("Error: pace is one of slow, normal, fast", said[4]["output"].str())
        assertEquals("confirm was already risky.", said[5]["output"].str())
        assertNull(w.seen.firstOrNull { it["type"].str() == "confirm_request" }, "nothing was asked: nothing would have been changed")
        assertEquals("risky", engine.config.confirm)
        assertNull(engine.platform.secrets.get(Config.KEY_MIND))
        assertTrue(engine.config.toolsOff.isEmpty())
    }

    @Test fun `it can make itself more careful, and then asks about every change but not about looking`() = deck("more") { engine, w, fake ->
        fake.say(chat, ask("m1", """{"action":"set","name":"confirm","value":"always"}"""), ask("m2", """{"action":"tools"}"""),
            ask("m3", """{"action":"set","name":"confirm","value":"risky"}"""), Answer(Openai.words("I ask about everything now.")))
        w.connect().say("ask me about everything")
        val expected = w.await("confirm_request")!!["id"].str()!!
        w.send(json("type" to "confirm", "id" to expected, "approved" to true))
        assertEquals("Set: confirm is now always (it was risky).", w.await("tool_result")!!["output"].str())
        assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("YOUR TOOLS"), "looking is not asked about, even by a deck that asks about every step")
        assertTrue(w.await("tool_result")!!["output"].str()!!.startsWith("Error: that would make the deck less careful than the person made it (always)"))
        w.turn()
        assertEquals(listOf(expected), w.seen.filter { it["type"].str() == "confirm_request" }.map { it["id"].str() })
        assertEquals("always", engine.config.confirm)
    }

    // ── its tools ──

    @Test fun `it knows each of its tools, and why one is missing`() {
        val hands = FakeHands(UiScreen("Home", "com.example.home", "Home", 1080, 2400, emptyList()))
        hands.why = "it is switched off in this device's accessibility settings"
        deck("tools", hands, context = 8_000) { engine, _, _ ->
            engine.config.toolsOff = setOf("file_delete")
            val told = look(engine, """{"action":"tools"}""")
            assertTrue(told.contains("- screen: "), told)
            assertTrue(Regex("- screen: .*\\[NOT POSSIBLE HERE: it is switched off in this device's accessibility settings]").containsMatchIn(told), told)
            assertTrue(Regex("- file_delete: .*\\[SWITCHED OFF by the person]").containsMatchIn(told), told)
            assertTrue(Regex("- memory_list: .*\\[LEFT OUT: your window is too small to carry every tool]").containsMatchIn(told), told)
            assertTrue(Regex("- deck: [^\\[]*\n").containsMatchIn(told), "the deck tool itself is kept by a small window: $told")
            assertTrue(told.contains("\nDECK\n") && told.contains("\nWEB\n") && told.contains("\nFILES\n"), told)
            val about = look(engine, """{"action":"about"}""")
            assertTrue(about.contains("- your hands (seeing and operating the other apps): off: it is switched off"), about)
            assertTrue(about.contains("- switched off by the person: file_delete"), about)
            assertTrue(about.contains("- not possible here: screen ("), about)
            assertTrue(about.contains("- left out because your window is small: ") && about.contains("memory_list"), about)
        }
    }

    // ── its source ──

    @Test fun `the build carries its own source, and says what it was built from`() {
        val paths = OwnSource.files.map { it.path }
        for (carried in listOf("engine/Self.kt", "engine/Engine.kt", "engine/Screen.kt", "app/HolonApp.kt", "app/DeckHands.kt", "app/DeviceTools.kt", "app/AndroidManifest.xml",
            "page/index.html", "page/connections.html", "page/basic.html", "docs/README.md", "docs/ANDROID.md", "build/build-apk.sh", "build/engine/build.gradle.kts"))
            assertTrue(carried in paths, "$carried is not carried; there are: $paths")
        assertTrue(paths.none { it.endsWith(".txt") || it.contains('\\') }, "files are named as they are in the project, with forward slashes")
        for (f in OwnSource.files) assertEquals(f.bytes, f.text()!!.toByteArray().size, "${f.path} is whole")
        assertTrue(paths.none { it.contains("keystore") || it.contains("local.properties") }, "nothing that is the builder's own goes along")
        assertTrue(Regex("\\d{4}-\\d\\d-\\d\\d").matches(OwnSource.build["built"] ?: ""), OwnSource.build.toString())
        assertTrue(OwnSource.build["commit"].orEmpty().isNotBlank())
        assertTrue(OwnSource.build["changed"] in setOf("yes", "no"))
    }

    @Test fun `it lists its source, whole or one folder of it`() = deck("list") { engine, _, _ ->
        val all = look(engine, """{"action":"source_list"}""")
        assertTrue(all.startsWith("The source this app was built from"), all)
        assertTrue(all.contains("It is read only"), all)
        assertTrue(all.contains("\nengine/\n  engine/Abort.kt") || all.contains("\nengine/\n  engine/"), all)
        assertTrue(Regex("  engine/Self\\.kt  \\(\\d+ bytes\\)").containsMatchIn(all), all)
        val app = look(engine, """{"action":"source_list","path":"app/"}""")
        assertTrue(app.contains("  app/DeckHands.kt") && !app.contains("  engine/"), app)
        assertTrue(look(engine, """{"action":"source_list","path":"nowhere"}""").startsWith("Error: nothing is carried under \"nowhere\". The folders are: app, build, docs, engine, page"))
    }

    @Test fun `it reads a file of its own, a page at a time, and the pages make the file`() = deck("read") { engine, w, fake ->
        fake.say(chat, ask("r1", """{"action":"source_read","path":"Self.kt"}"""), Answer(Openai.words("That is how I look at myself.")))
        w.connect().say("how do you look at yourself?")
        val first = w.await("tool_result")!!["output"].str()!!
        w.turn()
        assertTrue(first.startsWith("[Your own source] engine/Self.kt, lines 1 to "), first.take(120))
        assertTrue(first.contains("package holon.engine"), first.take(300))

        val whole = OwnSource.find("engine/Engine.kt")!!.text()!!
        val pieces = StringBuilder()
        var offset = 0
        var pages = 0
        var line = 1
        while (true) {
            val page = look(engine, """{"action":"source_read","path":"engine/Engine.kt","offset":$offset}""")
            val head = page.substringBefore("\n\n")
            assertTrue(head.startsWith("[Your own source] engine/Engine.kt, lines $line to "), head)
            val more = Regex("\n\\[there is more: read on with offset (\\d+)]$").find(page)
            val text = page.substringAfter("\n\n").let { if (more != null) it.removeSuffix(more.value) else it }
            assertTrue(page.length <= Engine.MAX_RESULT, "a page fits in what a step may give")
            pieces.append(text)
            line += text.count { it == '\n' }
            pages++
            if (more == null) break
            offset = more.groupValues[1].toInt()
        }
        assertEquals(whole, pieces.toString())
        assertTrue(pages > 2, "Engine.kt is longer than one page")
    }

    @Test fun `a file can be named as the project names it, and a name that fits several is said to`() = deck("names") { engine, _, _ ->
        assertTrue(look(engine, """{"action":"source_read","path":"android/engine/src/main/kotlin/holon/engine/Memory.kt"}""").startsWith("[Your own source] engine/Memory.kt"))
        assertTrue(look(engine, """{"action":"source_read","path":"AndroidManifest.xml"}""").startsWith("[Your own source] app/AndroidManifest.xml"))
        val several = look(engine, """{"action":"source_read","path":"build.gradle.kts"}""")
        assertTrue(several.startsWith("Error: more than one file is called \"build.gradle.kts\": "), several)
        assertTrue(several.contains("build/engine/build.gradle.kts") && several.contains("build/app/build.gradle.kts"), several)
        assertTrue(look(engine, """{"action":"source_read","path":"../keys.json"}""").startsWith("Error: no file called"))
        assertTrue(look(engine, """{"action":"source_read","path":"/etc/passwd"}""").startsWith("Error: no file called"))
        assertTrue(look(engine, """{"action":"source_read"}""").startsWith("Error: no file called"))
    }

    @Test fun `it finds a word in its source, and says so when there is none`() = deck("search") { engine, _, _ ->
        val found = look(engine, """{"action":"source_search","query":"selftool("}""")
        assertTrue(Regex("engine/Engine\\.kt:\\d+: .*selfTool\\(this\\)").containsMatchIn(found), found)
        assertTrue(Regex("engine/Self\\.kt:\\d+: fun selfTool\\(engine: Engine\\)").containsMatchIn(found), found)
        val inApp = look(engine, """{"action":"source_search","query":"AccessibilityService","path":"app"}""")
        assertTrue(inApp.lines().filter { it.contains(": ") && !it.startsWith("(") && !it.startsWith("Read ") }.all { it.startsWith("app/") }, inApp)
        assertTrue(inApp.contains("app/DeckHands.kt:"), inApp)
        val many = look(engine, """{"action":"source_search","query":"val "}""")
        assertTrue(Regex("\\(\\d+ more lines match: use more exact words, or name a folder in path\\)").containsMatchIn(many), many.takeLast(200))
        assertTrue(many.length <= Engine.MAX_RESULT)
        assertEquals("Nothing in your source says \"zzqqxx-nothing\".", look(engine, """{"action":"source_search","query":"zzqqxx-nothing"}"""))
        assertTrue(look(engine, """{"action":"source_search","query":"a"}""").startsWith("Error: source_search needs"))
    }

    @Test fun `the page that lists the tools names this one among them`() = deck("listed") { engine, w, _ ->
        val tools = w.get("/api/state").json!!["tools"].arr()!!
        val deck = tools.first { it["name"].str() == "deck" }
        assertEquals("deck", deck["group"].str())
        assertEquals(false, deck["asks"].bool(), "looking is what it mostly does, so it is not marked as one that asks")
        assertNotNull(deck["about"].str())
        assertTrue(w.get("/connections").body.contains("deck: \"the deck itself\""))
    }
}
