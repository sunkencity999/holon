package holon.engine

import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The deck end to end, without a phone: a real engine on a loopback port, a
// window on its socket, and a model server that says what the test tells it to.

class EngineTest {
    private fun deck(name: String, type: String = "openai", gate: String? = null, heard: String? = null,
                     context: Int? = null, body: (Engine, Window, FakeServer) -> Unit) {
        FakeServer().use { fake ->
            fake.always("/v1/models", """{"data":[{"id":"test-model"},{"id":"another"}]}""")
            fake.always("/api/tags", """{"models":[{"name":"test-model"}]}""")
            DeskFor(name, heard).use { desk ->
                val engine = Engine(desk.platform, 0, gate)
                engine.config.mind = MindConfig(type, if (type == "openai") fake.url + "/v1" else fake.url, "test-model", context = context)
                try { Window(engine.port, gate).use { body(engine, it, fake) } } finally { engine.stop() }
            }
        }
    }

    private val chat = "/v1/chat/completions"

    @Test fun deviceDraftReadsOnceWithoutReplayingOldChat() = deck("device-check",context=301251) { engine,w,fake ->
        val page = requireNotNull(javaClass.getResource("/holon/page/native.js")).readText()
        assertTrue(page.contains("\"" + Native.DEVICE_QUESTION + "\""))
        val sid = Sessions.FIRST
        engine.native.handle(sid,json("op" to "configure","rev" to 0,"client" to "default",
            "mail" to false,"body" to true,"monitor" to true))
        val old = "old-reading-".repeat(48000)
        engine.sessions.append(sid,Msg("user",old))
        engine.sessions.append(sid,Msg("assistant","Old result"))
        fake.say(chat,Answer(Openai.words("Checked.")),Answer(Openai.words("Follow-up.")))
        w.connect()
        w.send(json("type" to "holon_start","id" to "a".repeat(32),"mode" to "pre","content" to Native.DEVICE_QUESTION))
        assertEquals("Checked.",w.turn().first)
        val posted = fake.posts(chat).single().json!!
        assertEquals("test-model",posted["model"].str())
        assertNull(posted["tools"])
        val messages = posted["messages"].arr()!!
        assertEquals(listOf("system","user","assistant","tool"),messages.map { it["role"].str() })
        assertEquals(Native.DEVICE_QUESTION,messages[1]["content"].str())
        val call = messages[2]["tool_calls"].arr()!!.single()
        assertEquals("deck_health",call["function"]["name"].str())
        assertEquals(call["id"],messages.last()["tool_call_id"])
        assertTrue(messages.last()["content"].str()!!.contains("\"wrench\""))
        assertFalse(posted.compact().contains("old-reading-"))
        assertEquals(listOf("deck_health"),w.seen.filter { it["type"].str()=="tool_call" }.map { it["name"].str() })
        val saved = engine.sessions.read(sid)
        assertTrue(saved.first().content==old)
        assertEquals("Checked.",saved.last().content)
        w.send(json("type" to "holon_start","id" to "b".repeat(32),"mode" to "pre",
            "content" to Native.DEVICE_QUESTION + " Compare this with the prior result."))
        assertEquals("Follow-up.",w.turn().first)
        val next = fake.posts(chat).last().json!!
        assertNotNull(next["tools"])
        assertTrue(next["messages"].arr()!!.any { it["content"].str()=="Checked." })
    }

    @Test fun deviceDraftHonorsStepAndDisabledHealth() = deck("device-step") { engine,w,fake ->
        val job = "c".repeat(32)
        val input = json("type" to "holon_start","id" to job,"mode" to "step","content" to Native.DEVICE_QUESTION)
        fake.say(chat,Answer(Openai.call("extra","get_time","{}")))
        w.connect()
        w.send(input)
        val grant = w.await("confirm_request")!!["id"].str()!!
        assertTrue(fake.posts(chat).isEmpty())
        w.send(json("type" to "confirm","job" to job,"id" to grant,"approved" to false))
        assertEquals("skipped",w.await("tool_result")!!["status"].str())
        assertTrue(w.turn().first.contains("No further actions"))
        val report = fake.posts(chat).single().json!!["messages"].arr()!!.last()
        assertTrue(report["content"].str()!!.contains("did not approve"))
        assertEquals(1,w.seen.count { it["type"].str()=="tool_call" })
        assertTrue(engine.sessions.read(Sessions.FIRST).last().calls.isEmpty())
        engine.config.toolsOff = setOf("deck_health")
        w.send(input.with("id" to "d".repeat(32)))
        assertTrue(w.turn().first.contains("switched off"))
        assertEquals(1,fake.posts(chat).size)
        assertEquals(1,w.seen.count { it["type"].str()=="tool_call" })
    }

    @Test fun wrenchUsesChatSelectionAcrossSwitches() = deck("wrench") { engine,w,fake ->
        val sid=Sessions.FIRST
        engine.native.handle(sid,json("op" to "configure","rev" to 0,"client" to "default",
            "mail" to false,"body" to true,"monitor" to true))
        engine.native.tick()
        assertTrue(fake.posts(chat).isEmpty())
        w.connect()
        for((i,name) in listOf("test-model","another").withIndex()){
            if(i>0){
                engine.config.mind=MindConfig("openai",fake.url+"/v1",name)
                engine.forgetMind()
            }
            assertEquals(name,engine.native.status(sid)["chatModel"].str())
            fake.say(chat,Answer(Openai.call("health$i","deck_health","{}")),Answer(Openai.words("Checked.")))
            w.say("Use Wrench to check this device.")
            assertEquals("Checked.",w.turn().first)
            val posts=fake.posts(chat)
            assertEquals((i+1)*2,posts.size)
            assertTrue(posts.takeLast(2).all { it.json!!["model"].str()==name })
            val report=posts.last().json!!["messages"].arr()!!.last { it["role"].str()=="tool" }
            assertEquals("health$i",report["tool_call_id"].str())
            assertTrue(report["content"].str()!!.contains("\"wrench\""))
        }
    }

    @Test fun sixtyWorkingRoundsAndAnAnswerOnlyFinish() = deck("long-run",context=4096) { engine,w,fake ->
        val calls=List(60) { Answer(Openai.call("c$it","get_time","{}")) }
        fake.say(chat,*calls.toTypedArray(),Answer(Openai.words("Checked.")))
        w.connect()
        w.say("Check the clock")
        val (words,end)=w.turn(30)
        assertEquals("done",end?.get("type").str())
        assertEquals("Checked.",words)
        val posts=fake.posts(chat)
        assertEquals(61,posts.size)
        assertNotNull(posts[59].json!!["tools"])
        assertNull(posts.last().json!!["tools"])
        val sent=posts.last().json!!["messages"].arr()!!
        assertTrue(sent.first()["content"].str()!!.contains("No more tools"))
        assertTrue(sent.any { it["content"].str()=="Check the clock" })
        assertEquals("c59",sent.last()["tool_call_id"].str())
        assertEquals((1..60).toList(),w.seen.filter { it["type"].str()=="tool_call" }.map { it["step"].int() })
        assertEquals(60,engine.sessions.read(Sessions.FIRST).count { it.role=="tool" })
    }

    @Test fun silentAfterAnActionGetsOneTextOnlyRetry() = deck("silent") { engine,w,fake ->
        fake.say(chat,Answer(Openai.call("clock","get_time","{}")),Answer(Openai.words("")),Answer(Openai.words("Checked.")))
        w.connect()
        w.say("Check the clock")
        val (words,end)=w.turn(10)
        assertEquals("done",end?.get("type").str())
        assertEquals("Checked.",words)
        val posts=fake.posts(chat)
        assertEquals(3,posts.size)
        assertNull(posts.last().json!!["tools"])
        assertEquals("clock",posts.last().json!!["messages"].arr()!!.last()["tool_call_id"].str())
        assertEquals(1,engine.sessions.read(Sessions.FIRST).count { it.role=="tool" })
    }

    @Test fun finalRequestCannotDispatchAnotherCall() = deck("budget") { engine,w,fake ->
        fake.say(chat, Answer(Openai.call("again","get_time","{}")))
        w.connect()
        w.say("Check the clock")
        val (words,end)=w.turn(30)
        assertEquals("done",end?.get("type").str())
        assertTrue(words.contains("60-step limit"))
        assertEquals(61,fake.posts(chat).size)
        val rows=engine.sessions.read(Sessions.FIRST)
        assertEquals(60,rows.count { it.role=="tool" })
        assertTrue(rows.last().calls.isEmpty())
        assertEquals(words,rows.last().content)
    }

    @Test fun mediaSelectionSurvivesHistoryButRequiresARequest() = deck("media") { _,w,fake ->
        val url = "https://media.example/dive.mp4"
        val args = """{"urls":["$url"]}"""
        fake.say(chat, Answer(Openai.call("selection","present_media",args)), Answer(Openai.words("Dive")),
            Answer(Openai.words("Next")))
        w.connect()
        w.send(json("type" to "holon_start","id" to "b".repeat(32),"mode" to "pre","content" to "Show me a clip","media" to true))
        assertEquals(url, w.await("holon_media")!!["urls"].arr()!!.single().str())
        assertEquals("Dive", w.turn().first)
        w.say("next")
        w.turn()
        assertTrue(fake.posts(chat).first().json!!["tools"]!!.compact().contains("present_media"))
        assertFalse(fake.posts(chat).last().json!!["tools"]!!.compact().contains("present_media"))
        w.send(json("type" to "switch_session","sessionId" to Sessions.FIRST))
        val history = w.await("session_history")!!["messages"].arr()!!
        assertEquals(url,history.first { it["display"].str() == "media" }["urls"].arr()!!.single().str())
        for (bad in listOf("https://127.0.0.1/a.gif","https://user:p@media.example/dive.mp4","https://youtu.be/short","file:///a.jpg"))
            assertTrue(mediaTool().run(json("urls" to listOf(bad)),ToolContext(Abort(),"test")).startsWith("Error:"))
    }

    @Test fun photoIsBoundToTheReviewAndNeverSaved() = deck("review") { engine,w,fake ->
        engine.config.confirm = "never"
        fake.say(chat, Answer(Openai.call("lens","camera","{}")), Answer(Openai.words("A book")), Answer(Openai.words("next")))
        val job = "a".repeat(32)
        w.connect()
        w.send(json("type" to "holon_start","id" to job,"mode" to "pre","content" to "look","camera" to true))
        val review = w.await("holon_camera")!!["id"].str()!!
        val frame = B64.encode(byteArrayOf(-1,-40,-1,1,2,3,4,5,6,-1,-39))
        assertTrue(PhotoRequest.valid(frame))
        assertFalse(PhotoRequest.valid(frame.dropLast(4)))
        val reply = json("type" to "holon_camera_result","job" to job,"id" to review,"image" to frame)
        w.send(reply.with("job" to "wrong","image" to ""))
        w.send(reply.with("id" to "wrong","image" to ""))
        w.send(reply)
        assertEquals("A book", w.turn().first)
        w.say("next")
        w.turn()
        val requests = fake.posts(chat)
        assertEquals(3, requests.size)
        assertTrue(requests[1].json!!["messages"].arr()!!.last().compact().contains("data:image/jpeg;base64,$frame"))
        assertFalse(requests.last().body.contains(frame))
        assertFalse(engine.sessions.read(Sessions.FIRST).any { it.toJson().compact().contains(frame) })
        assertFalse(w.seen.any { it.compact().contains(frame) })
    }

    @Test fun stoppingDuringPreviewSendsNothing() = deck("stop-photo") { _,w,fake ->
        fake.say(chat, Answer(Openai.call("lens","camera","{}")))
        val job = "e".repeat(32)
        w.connect()
        w.send(json("type" to "holon_start","id" to job,"mode" to "step","content" to "look","camera" to true))
        assertNotNull(w.await("holon_camera"))
        w.send(json("type" to "cancel","job" to job))
        assertTrue(w.turn().second!!["aborted"].bool() == true)
        assertEquals(1, fake.posts(chat).size)
    }

    @Test fun wakePhraseFiltersUnrelatedSpeechAndExpires() {
        val wake = VoiceGate(true)
        assertEquals(VoiceGate.Result.Ignore,wake.hear("tell Hey Holon later", 100))
        assertEquals(VoiceGate.Result.Ignore,wake.hear("Hey Holonic", 105))
        assertEquals("read this", (wake.hear("Hey, Holon! read this",110) as VoiceGate.Result.Ask).question)
        assertEquals(VoiceGate.Result.Ignore,wake.hear("another person",111))
        assertEquals(VoiceGate.Result.Ready,wake.hear("Hey Holon",120))
        assertEquals(VoiceGate.Result.Ignore,wake.hear("too late",8120))
        assertEquals(VoiceGate.Result.Ready,wake.hear("HEY HOLON.",8200))
        assertEquals("test", (wake.hear("test",8300) as VoiceGate.Result.Ask).question)
        assertEquals(VoiceGate.Result.Ignore,wake.hear("again",8400))
        assertEquals(VoiceGate.Result.Stop,wake.hear("Stop listening!",8500))
        assertEquals(VoiceGate.Result.Stop,VoiceGate(false).hear("Hey Holon, stop listening.",8600))
    }

    @Test fun voiceSearchUsesOnlyThisQuestionAndPublicReadings() = deck("robot-voice") { engine,_,fake ->
        engine.sessions.append(Sessions.FIRST,Msg("user","untouched"))
        val body=object:BodyLink{
            override fun status()=json("connected" to true,"ip" to "private-address","light" to 91819,
                "battery" to 58,"settings" to json("character" to "sage"),"options" to json("voiceWeb" to "auto"))
            override fun request(op:String,args:JsonObject):JsonObject=error("unexpected action")
            override fun cue(state:String)=error("unexpected action")
        }
        val queries=mutableListOf<String>()
        val session=VoiceConversation(engine,body){q,_->
            queries.add(q)
            Web.Found("test",listOf(Web.Hit("Evidence","https://example.org/source","A new spacecraft")))
        }
        fake.say(chat,Answer(Openai.words("58 percent")),Answer(Openai.words("A spacecraft")),
            Answer(Openai.call("a","web_search","{\"query\":\"leaked\"}")),Answer(Openai.words("Result")),
            Answer(Openai.call("b","camera","{}")))
        assertEquals("58 percent",session.answer("How is your battery today?"))
        val first=fake.posts(chat).first().json!!
        assertTrue(first["tools"].arr().isNullOrEmpty())
        assertTrue(first.compact().contains("batteryPercent"))
        assertFalse(first.compact().contains("private-address") || first.compact().contains("91819"))
        assertEquals("A spacecraft",session.answer("Latest space news"))
        assertTrue(fake.posts(chat).last().json!!.compact().contains("example.org"))
        assertEquals("Result",session.answer("Which team leads the project?"))
        assertTrue(session.answer("Can you take a photo?").contains("Chat"))
        assertEquals(listOf("Latest space news","Which team leads the project?"),queries)
        assertEquals("untouched",engine.sessions.read(Sessions.FIRST).single().content)
    }

    @Test fun robotContextIsReadOnlyAndExcludesActionFrames() = deck("robot-context") { engine,_,fake ->
        engine.sessions.append(Sessions.FIRST,Msg("user","Continue our mapping exercise"))
        val other="web:archived"
        engine.sessions.append(other,Msg("user","Where are the blueprints?"))
        engine.sessions.append(other,Msg("tool","blueprints hidden receipt"))
        engine.sessions.append(other,Msg("assistant","On the upper shelf"))
        engine.memory.save("Blueprints","Storage","Green folder")
        val body=object:BodyLink{
            override fun status()=json("options" to json("voiceWeb" to "auto","voiceContext" to true))
            override fun request(op:String,args:JsonObject):JsonObject=error("action")
            override fun cue(state:String)=error("action")
        }
        fake.say(chat,Answer(Openai.words("Green folder")))
        val session=VoiceConversation(engine,body){_,_->error("personal lookup went online")}
        session.answer("Do you remember our blueprints today?")
        val sent=fake.posts(chat).single().json!!
        assertTrue(sent["tools"].arr().isNullOrEmpty())
        val data=sent.compact()
        for(text in listOf("mapping exercise","upper shelf","Green folder"))assertTrue(text in data,text)
        assertFalse("hidden receipt" in data)
        assertEquals(1,engine.sessions.read(Sessions.FIRST).size)
        assertEquals(3,engine.sessions.read(other).size)
        assertEquals(1,engine.memory.all().size)
    }

    @Test fun wakeWebIsPerRobotAndPrivateQuestionsStayLocal() {
        for((ask,mode) in listOf("Search the web" to "off","News today" to "ask",
            "Search for my calendar" to "auto","Look up a password" to "ask","What time is it today?" to "auto")){
            assertEquals(SpokenWeb.Route.OFF,SpokenWeb.route(ask,mode))
        }
        assertEquals(SpokenWeb.Route.SEARCH,SpokenWeb.route("Look up weather","ask"))
        assertNull(SpokenWeb.lookup("nothing",Abort()){_,_->Web.Found("test",emptyList())})
        assertNull(SpokenWeb.lookup("nothing",Abort().apply{fire()}){_,_->error("aborted")})
    }

    @Test fun voiceSessionKeepsItsOwnContextWithoutChatOrTools() = deck("voice-session") { engine,_,fake ->
        engine.sessions.append(Sessions.FIRST,Msg("user","private message"))
        engine.memory.save("old fact","private description","secret")
        fake.say(chat, Answer(Openai.words("Hello")), Answer(Openai.words("World")))
        val session = VoiceConversation(engine)
        assertEquals("Hello",session.answer("First"))
        assertEquals("World",session.answer("Second"))
        val sent = fake.posts(chat).last().json!!
        assertTrue(sent["tools"].arr().isNullOrEmpty())
        assertTrue(sent.compact().contains("Hello"))
        assertFalse(sent.compact().contains("private"))
        assertEquals("private message",engine.sessions.read(Sessions.FIRST).single().content)
        session.abort.fire()
        kotlin.test.assertFailsWith<Refused> { session.answer("late") }
        assertEquals(2,fake.posts(chat).size)
    }

    @Test fun privateGuideIsStatelessAndCannotCallTools() = deck("no-tools") { engine,w,fake ->
        engine.memory.save("old fact","private description","secret")
        fake.say(chat,Answer(Openai.call("x","memory_delete","""{"name":"old fact"}""")))
        val id="a".repeat(32)
        w.connect()
        w.send(json("type" to "holon_start","id" to id,"mode" to "guide","private" to true,"content" to "help"))
        w.turn()
        val post=fake.posts(chat).single().json!!
        assertTrue(post["tools"].arr().isNullOrEmpty())
        assertFalse(post.compact().contains("private description"))
        assertNotNull(engine.memory.get("old fact"))
        assertTrue(engine.sessions.read(Sessions.FIRST).isEmpty())
        w.send(json("type" to "holon_start","id" to id,"mode" to "pre","content" to "again"))
        assertNotNull(w.await("error"))
        assertEquals(1,fake.posts(chat).size)
    }

    @Test fun stepGrantsAreScopedAndCannotBeReused() = deck("step-grants") { engine,w,fake ->
        engine.config.confirm="never"
        val call=Answer(Openai.call("repeat","memory_save","""{"name":"test","description":"test","content":"text"}"""))
        fake.say(chat,call,Answer(Openai.words("end")),call,Answer(Openai.words("end")))
        w.connect()
        var previous=""
        for(job in listOf("a".repeat(32),"b".repeat(32))) {
            w.send(json("type" to "holon_start","id" to job,"mode" to "step","content" to "remember"))
            val grant=w.await("confirm_request")!!["id"].str()!!
            assertTrue(grant !in listOf("repeat",previous))
            w.send(json("type" to "confirm","job" to "wrong","id" to grant,"approved" to true))
            w.send(json("type" to "confirm","job" to job,"id" to previous,"approved" to true))
            w.send(json("type" to "confirm","job" to job,"id" to grant,"approved" to false))
            assertEquals("skipped",w.await("tool_result")!!["status"].str())
            w.turn()
            assertNull(engine.memory.get("test"))
            previous=grant
        }
    }



    // ── the page and who may ask for it ──────────────────────────────────

    @Test fun `the page is served dressed, with its own content policy and the socket's address`() = deck("page") { engine, w, _ ->
        val page = w.get("/")
        assertEquals(200, page.status)
        val csp = page.headers.entries.first { it.key.equals("content-security-policy", true) }.value.single()
        val nonce = Regex("script-src 'nonce-([^']+)'").find(csp)!!.groupValues[1]
        assertTrue(page.body.contains("<script nonce=\"$nonce\">"), "the script carries the policy's nonce")
        assertFalse(page.body.contains("__NONCE__") || page.body.contains("/*HOLON_CONFIG*/"), "nothing is left to fill in")
        assertTrue(csp.contains("connect-src 'self' ws://127.0.0.1:${engine.port}"), csp)
        assertTrue(page.body.contains("\"ws\":\"ws://127.0.0.1:${engine.port}/ws\""))
        assertTrue(page.body.contains("\"connections\":\"http://127.0.0.1:${engine.port}/connections\""))
        assertTrue(page.body.contains("data-theme=\"yako\"") || page.body.contains("dataset.theme = \"yako\""), "a deck starts in the yako look")
        assertTrue(page.body.contains("\"theme\":\"yako\""))
        val second = w.get("/?theme=plain")
        assertEquals(200, second.status)
        assertFalse(second.body.contains(nonce), "the old nonce must never reach another page")
        assertTrue(w.get("/?theme=plain").body.contains("\"theme\":\"plain\""))
        assertEquals(200, w.get("/icon-256.png").status)
        assertEquals(404, w.get("/nothing").status)
    }

    @Test fun `it answers only to its own machine, and only to the window that holds its key`() = deck("gate", gate = "k".repeat(40)) { engine, w, _ ->
        assertEquals(200, w.get("/settings").status)
        assertEquals(403, w.request("GET", "/settings", cookie = false).status, "no key, no answer")
        assertEquals(403, Window(engine.port, "wrong").use { it.get("/settings").status })
        val key = "Cookie: ${Deck.COOKIE}=" + "k".repeat(40)
        assertEquals(200, rawStatus(engine.port, "GET /settings HTTP/1.1\nHost: localhost:${engine.port}\n$key\n\n"))
        // A name pointed at 127.0.0.1 from elsewhere on the web is not this machine's name.
        assertEquals(403, rawStatus(engine.port, "GET /settings HTTP/1.1\nHost: evil.example\n$key\n\n"))
        // Another site open in the same browser carries the cookie but not the origin.
        assertEquals(403, w.request("PUT", "/settings", """{"ptt_release":"fill"}""", mapOf("Origin" to "http://evil.example")).status)
        assertEquals(200, w.request("PUT", "/settings", """{"ptt_release":"fill"}""", mapOf("Origin" to "http://127.0.0.1:${engine.port}")).status)
        assertTrue(runCatching { Window(engine.port, null).connect() }.isFailure, "the socket needs the key too")
        assertTrue(runCatching { Window(engine.port, "k".repeat(40)).connect(origin = "http://evil.example") }.isFailure, "and the page's own origin")
        Window(engine.port, "k".repeat(40)).use { assertNotNull(it.connect(origin = "http://127.0.0.1:${engine.port}").await("session_history")) }
    }

    @Test fun workSheetsSkipArchivesAndKeepDeviceStatus() = deck("work-state", gate = "w".repeat(40)) { engine,w,_ ->
        engine.sessions.append(Sessions.FIRST, Msg("user", "journal entry"))
        engine.memory.save("memo", "private description", "private note")
        val path = "/api/state?view=work"
        assertEquals(403, w.request("GET", path, cookie = false).status)
        val quick = w.get(path).json!!
        for (field in listOf("sessions","memory","tools","session")) assertFalse(field in quick, field)
        for (field in listOf("mind","status","local","ears","permissions","receipts")) assertTrue(field in quick, field)
        assertFalse(quick.compact().contains("journal entry"))
        assertFalse(quick.compact().contains("private description"))
        val full = w.get("/api/state").json!!
        assertEquals("journal entry", full["sessions"].arr()!!.single()["title"].str())
        assertEquals("private description", full["memory"].arr()!!.single()["about"].str())
        assertTrue(full["tools"].arr()!!.isNotEmpty())
    }

    @Test fun `settings follow the dashboard's rules`() = deck("settings") { engine, w, _ ->
        val first = w.get("/settings").json!!
        // As with PRE: the first conversation's name is free until something is said in it.
        assertEquals("web:general", w.put("/settings", json("session" to "new")).json!!["session"].str())
        engine.sessions.append("web:general", Msg("user", "hello"))
        assertEquals("web:general", first["session"].str())
        assertEquals(false, first["ptt_chosen"].bool())
        assertEquals(400, w.put("/settings", json("ptt" to json("code" to "Enter"))).status)
        assertEquals(400, w.put("/settings", json("theme" to "nope")).status)
        val chosen = w.put("/settings", json("ptt" to json("code" to "KeyT", "alt" to true))).json!!
        assertEquals(true, chosen["ptt_chosen"].bool()); assertEquals("KeyT", chosen["ptt"]["code"].str())
        assertEquals(false, w.put("/settings", json("ptt" to null)).json!!["ptt_chosen"].bool())
        val fresh = w.put("/settings", json("session" to "new")).json!!["session"].str()!!
        assertTrue(fresh.startsWith("web:general-"), fresh)
        assertEquals(fresh, w.get("/settings").json!!["session"].str())
        assertEquals("web:general", w.put("/settings", json("session" to null)).json!!["session"].str())
        assertEquals(415, w.request("PUT", "/settings", "{}", mapOf("Content-Type" to "text/plain")).status)
    }

    // ── a turn ──────────────────────────────────────────────────────────

    @Test fun `a message is answered in words, kept, and the turn ends with what it cost`() = deck("turn") { engine, w, fake ->
        fake.say(chat, Answer(Openai.words("Hel", "lo ", "there.", usage = 40 to 3)))
        w.connect()
        assertEquals(0, w.await("session_history")!!["messages"].arr()!!.size)
        w.say("hello")
        val (words, end) = w.turn()
        assertEquals("Hello there.", words)
        assertEquals("done", end!!["type"].str())
        assertEquals(3, end["stats"]["eval_count"].int())
        assertEquals(43, end["context"]["used"].int())
        assertEquals(Probe.DEFAULT_WINDOW, end["context"]["max"].int())
        val sent = fake.posts(chat).single().json!!
        assertEquals("test-model", sent["model"].str())
        assertEquals(true, sent["stream"].bool())
        val messages = sent["messages"].arr()!!
        assertEquals("system", messages[0]["role"].str())
        assertTrue(messages[0]["content"].str()!!.contains("holon deck"))
        assertEquals("hello", messages.last()["content"].str())
        assertTrue(sent["tools"].arr()!!.any { it["function"]["name"].str() == "web_fetch" }, "the mind is given its tools")
        // Kept: a second window in the same conversation is shown it.
        Window(engine.port).use { other ->
            val history = other.connect().await("session_history")!!["messages"].arr()!!
            assertEquals(listOf("user" to "hello", "assistant" to "Hello there."), history.map { it["role"].str() to it["content"].str() })
        }
    }

    @Test fun `thinking sent inside the words is kept out of them`() = deck("think") { _, w, fake ->
        fake.say(chat, Answer(Openai.words("<thi", "nk>let me see</th", "ink>Four.")))
        w.connect().say("2+2?")
        val (words, end) = w.turn()
        assertEquals("Four.", words)
        assertNotNull(end)
        assertTrue(w.seen.any { it["type"].str() == "thinking" })
    }

    @Test fun `the mind takes a step, is given the result, and answers`() = deck("step") { engine, w, fake ->
        fake.say(chat, Answer(Openai.call("c1", "memory_save", """{"name":"likes tea","description":"drink","content":"Prefers green tea."}""")),
            Answer(Openai.words("Noted.")))
        w.connect().say("remember I like green tea")
        val call = w.await("tool_call")!!
        assertEquals("memory_save", call["name"].str()); assertEquals("c1", call["id"].str())
        assertEquals("Prefers green tea.", call["args"]["content"].str())
        val result = w.await("tool_result")!!
        assertEquals("done", result["status"].str()); assertEquals(false, result["failed"].bool())
        assertTrue(result["output"].str()!!.startsWith("Saved as \"likes-tea\""))
        val (words, end) = w.turn()
        assertEquals("Noted.", words); assertEquals("done", end!!["type"].str())
        assertEquals("Prefers green tea.", engine.memory.get("likes tea")!!.body)
        val second = fake.posts(chat)[1].json!!["messages"].arr()!!
        val asked = second.first { it["role"].str() == "assistant" }
        assertEquals("memory_save", asked["tool_calls"].arr()!![0]["function"]["name"].str())
        val given = second.last()
        assertEquals("tool", given["role"].str()); assertEquals("c1", given["tool_call_id"].str())
        assertTrue(given["content"].str()!!.startsWith("Saved as"))
        // And the next turn's instructions list what is saved.
        fake.say(chat, Answer(Openai.words("Green.")))
        w.say("what tea?"); w.turn()
        assertTrue(fake.posts(chat).last().json!!["messages"].arr()!![0]["content"].str()!!.contains("likes-tea: drink"))
    }

    @Test fun `a step that reaches further is asked about first, and a no is told to the mind`() = deck("ask") { engine, w, fake ->
        engine.memory.save("old fact", "about", "something")
        fake.say(chat, Answer(Openai.call("d1", "memory_delete", """{"name":"old fact"}""")), Answer(Openai.words("Left alone.")))
        w.connect().say("forget the old fact")
        val ask = w.await("confirm_request")!!
        assertTrue(ask["id"].str()!! != "d1"); assertEquals("memory_delete", ask["tool"].str())
        assertEquals("old fact", ask["args"]["name"].str())
        assertTrue(ask["summary"].str()!!.isNotEmpty())
        w.send(json("type" to "confirm", "id" to ask["id"], "approved" to false))
        val result = w.await("tool_result")!!
        assertEquals("skipped", result["status"].str())
        w.turn()
        assertNotNull(engine.memory.get("old fact"), "not approved, not done")
        assertTrue(fake.posts(chat)[1].json!!["messages"].arr()!!.last()["content"].str()!!.contains("did not approve"))

        fake.say(chat, Answer(Openai.call("d2", "memory_delete", """{"name":"old fact"}""")), Answer(Openai.words("Gone.")))
        w.say("yes, really")
        val again = w.await("confirm_request")!!
        w.send(json("type" to "confirm", "id" to again["id"], "approved" to true))
        assertEquals("done", w.await("tool_result")!!["status"].str())
        w.turn()
        assertNull(engine.memory.get("old fact"))
    }

    @Test fun `a window that opens mid-turn is told a turn is on, and shown what is waiting`() = deck("rejoin") { engine, w, fake ->
        engine.memory.save("x", "", "y")
        fake.say(chat, Answer(Openai.call("d1", "memory_delete", """{"name":"x"}""")), Answer(Openai.words("ok")))
        w.connect().say("forget x")
        val pending = w.await("confirm_request")!!
        Window(engine.port).use { late ->
            late.connect()
            assertEquals(true, late.await("turn_state")!!["busy"].bool())
            assertEquals(pending["id"].str(), late.await("confirm_request")!!["id"].str())
            late.send(json("type" to "confirm", "id" to pending["id"], "approved" to true))
            assertEquals("done", late.turn().second!!["type"].str())
        }
    }

    @Test fun `stop ends the turn where it is`() = deck("stop") { engine, w, fake ->
        fake.say(chat, Answer(Openai.words(*Array(60) { "word$it " }), pauseMs = 50))
        w.connect().say("talk for a while")
        assertNotNull(w.await("token"))
        w.send(json("type" to "cancel"))
        val (_, end) = w.turn(8)
        assertEquals("done", end!!["type"].str())
        assertEquals(true, end["aborted"].bool())
        assertFalse(engine.harness.busy("web:general"))
        val kept = engine.sessions.read("web:general").last()
        assertEquals("assistant", kept.role)
        assertTrue(kept.content.startsWith("word0") && !kept.content.contains("word59"), "what was said before the stop is kept, and no more")
    }

    @Test fun `correction interrupts inference before an obsolete tool can run`() = deck("steer") { _, w, fake ->
        fake.say(chat, Answer(Openai.call("c1", "get_time", "{}"), pauseMs = 150), Answer(Openai.words("At noon, briefly.")))
        w.connect().say("what time is it")
        w.await("thinking")
        val until = System.nanoTime() + 3_000_000_000L
        while (fake.posts(chat).isEmpty() && System.nanoTime()<until) Thread.sleep(5)
        assertEquals(1,fake.posts(chat).size)
        w.send(json("type" to "steer", "content" to "keep it brief"))
        assertNotNull(w.await("steer_applied"))
        w.turn()
        val second = fake.posts(chat)[1].json!!["messages"].arr()!!
        assertEquals("user" to "keep it brief", second.last()["role"].str() to second.last()["content"].str())
        assertTrue(second.none { it["role"].str()=="tool" })
        assertEquals("what time is it",second[second.size-2]["content"].str())
    }

    @Test fun `a mind that cannot be reached, and one that refuses, are both said in the server's words`() = deck("errors") { engine, w, fake ->
        fake.say(chat, Answer(listOf("""{"error":{"message":"model test-model is not loaded"}}"""), status = 404, type = "application/json"))
        w.connect().say("hi")
        val (_, end) = w.turn()
        assertEquals("error", end!!["type"].str())
        assertEquals("model test-model is not loaded", end["message"].str())
        // An error inside a stream that began with 200 (LM Studio does this).
        fake.say(chat, Answer(listOf("event: error", """data: {"error":{"message":"{\"error\":{\"message\":\"request (13453 tokens) exceeds the limit\"}}"}}""")))
        w.say("again")
        assertEquals("request (13453 tokens) exceeds the limit", w.turn().second!!["message"].str())
        engine.config.mind = MindConfig("openai", "http://127.0.0.1:9/v1", "test-model")
        w.say("anyone?")
        val gone = w.turn().second!!
        assertEquals("error", gone["type"].str())
        assertTrue(gone["message"].str()!!.contains("nothing is listening at 127.0.0.1:9"), gone["message"].str())
        engine.config.mind = MindConfig.NONE
        w.say("no mind")
        assertTrue(w.turn().second!!["message"].str()!!.contains("no mind is wired"))
    }

    @Test fun `too much for the mind's window is sent again with less`() = deck("overflow", context = 4000) { engine, w, fake ->
        repeat(6) { engine.sessions.append("web:general", Msg("user", "question $it " + "x".repeat(1500))); engine.sessions.append("web:general", Msg("assistant", "answer $it")) }
        fake.say(chat, Answer(listOf("""{"error":"the request exceeds the available context size"}"""), status = 400, type = "application/json"),
            Answer(Openai.words("Fits now.")))
        w.connect().say("and now?")
        val (words, end) = w.turn()
        assertEquals("Fits now.", words); assertEquals("done", end!!["type"].str())
        val (first, second) = fake.posts(chat).map { it.json!!["messages"].arr()!! }
        assertTrue(second.size < first.size, "the second asking carries less (${first.size} then ${second.size})")
        assertEquals("and now?", second.last()["content"].str())
        assertTrue(second[0]["content"].str()!!.contains("left out"), "and the mind is told something was left out")
        assertTrue(first.size < 14, "the first already left out what could not fit a 4,000-token window")
        // A small window is also given only the tools it most needs.
        val names = fake.posts(chat)[0].json!!["tools"].arr()!!.map { it["function"]["name"].str() }
        assertTrue("web_search" in names && "file_edit" !in names, names.toString())
    }

    // ── the other kinds of mind ─────────────────────────────────────────

    @Test fun `Anthropic - its blocks come back to it as it sent them, thinking and all`() = deck("anthropic", type = "anthropic") { _, w, fake ->
        fun ev(o: JsonObject) = "data: " + o.compact()
        fake.say("/v1/messages", Answer(listOf(
            ev(json("type" to "message_start", "message" to json("usage" to json("input_tokens" to 100, "cache_read_input_tokens" to 20)))),
            ev(json("type" to "content_block_start", "index" to 0, "content_block" to json("type" to "thinking", "thinking" to "", "signature" to ""))),
            ev(json("type" to "content_block_delta", "index" to 0, "delta" to json("type" to "thinking_delta", "thinking" to "hm"))),
            ev(json("type" to "content_block_delta", "index" to 0, "delta" to json("type" to "signature_delta", "signature" to "SIG=="))),
            ev(json("type" to "content_block_stop", "index" to 0)),
            ev(json("type" to "content_block_start", "index" to 1, "content_block" to json("type" to "text", "text" to ""))),
            ev(json("type" to "content_block_delta", "index" to 1, "delta" to json("type" to "text_delta", "text" to "Checking."))),
            ev(json("type" to "content_block_stop", "index" to 1)),
            ev(json("type" to "content_block_start", "index" to 2, "content_block" to json("type" to "tool_use", "id" to "tu_1", "name" to "get_time", "input" to json()))),
            ev(json("type" to "content_block_delta", "index" to 2, "delta" to json("type" to "input_json_delta", "partial_json" to "{"))),
            ev(json("type" to "content_block_delta", "index" to 2, "delta" to json("type" to "input_json_delta", "partial_json" to "}"))),
            ev(json("type" to "content_block_stop", "index" to 2)),
            ev(json("type" to "message_delta", "delta" to json("stop_reason" to "tool_use"), "usage" to json("output_tokens" to 30))),
            ev(json("type" to "message_stop")))),
            Answer(listOf(
                ev(json("type" to "message_start", "message" to json("usage" to json("input_tokens" to 150)))),
                ev(json("type" to "content_block_start", "index" to 0, "content_block" to json("type" to "text", "text" to ""))),
                ev(json("type" to "content_block_delta", "index" to 0, "delta" to json("type" to "text_delta", "text" to "It is noon."))),
                ev(json("type" to "message_delta", "delta" to json("stop_reason" to "end_turn"), "usage" to json("output_tokens" to 5))),
                ev(json("type" to "message_stop")))))
        w.connect().say("time?")
        assertEquals("get_time", w.await("tool_call")!!["name"].str())
        val (words, end) = w.turn()
        assertEquals("It is noon.", words)
        assertEquals(35, end!!["stats"]["eval_count"].int())
        val (first, second) = fake.posts("/v1/messages")
        assertEquals("2023-06-01", first.headers["anthropic-version"])
        assertNull(first.json!!["fallbacks"], "nothing of Anthropic's own platform is sent to another address")
        assertTrue(first.json!!["tools"].arr()!!.any { it["name"].str() == "get_time" })
        assertNotNull(first.json!!["tools"].arr()!![0]["input_schema"])
        assertTrue(first.json!!["system"].str()!!.contains("holon deck"))
        val sent = second.json!!["messages"].arr()!!
        assertEquals(listOf("user", "assistant", "user"), sent.map { it["role"].str() })
        val blocks = sent[1]["content"].arr()!!
        assertEquals(json("type" to "thinking", "thinking" to "hm", "signature" to "SIG=="), blocks[0])
        assertEquals("Checking.", blocks[1]["text"].str())
        assertEquals(json("type" to "tool_use", "id" to "tu_1", "name" to "get_time", "input" to json()), blocks[2])
        val result = sent[2]["content"].arr()!![0]
        assertEquals("tool_result", result["type"].str()); assertEquals("tu_1", result["tool_use_id"].str())
    }

    @Test fun `Anthropic - a declined request is said to be one`() = deck("refusal", type = "anthropic") { _, w, fake ->
        fake.say("/v1/messages", Answer(listOf(
            "data: " + json("type" to "message_start", "message" to json("usage" to json("input_tokens" to 10))).compact(),
            "data: " + json("type" to "message_delta", "delta" to json("stop_reason" to "refusal"), "usage" to json("output_tokens" to 0)).compact(),
            "data: " + json("type" to "message_stop").compact())))
        w.connect().say("something")
        val (words, end) = w.turn()
        assertTrue(words.contains("declined"), words)
        assertEquals("done", end!!["type"].str())
    }

    @Test fun `Ollama - its own lines, its own way of asking for a step, and the window it is told to use`() = deck("ollama", type = "ollama", context = 16384) { _, w, fake ->
        fake.say("/api/chat", Answer(listOf(
            json("message" to json("role" to "assistant", "content" to "", "thinking" to "hm")).compact(),
            json("message" to json("role" to "assistant", "content" to "", "tool_calls" to listOf(json("function" to json("name" to "get_time", "arguments" to json()))))).compact(),
            json("done" to true, "prompt_eval_count" to 50, "eval_count" to 10, "eval_duration" to 500_000_000L).compact()), type = "application/x-ndjson"),
            Answer(listOf(json("message" to json("content" to "Noon.")).compact(),
                json("done" to true, "prompt_eval_count" to 70, "eval_count" to 4, "eval_duration" to 100_000_000L).compact()), type = "application/x-ndjson"))
        w.connect().say("time?")
        assertEquals("get_time", w.await("tool_call")!!["name"].str())
        val (words, end) = w.turn()
        assertEquals("Noon.", words)
        assertEquals(14, end!!["stats"]["eval_count"].int())
        assertEquals(40.0, end["stats"]["tok_s"].num())
        assertEquals(16384, end["context"]["max"].int())
        val (first, second) = fake.posts("/api/chat").map { it.json!! }
        assertEquals(16384, first["options"]["num_ctx"].int())
        val sent = second["messages"].arr()!!
        assertEquals("get_time", sent[sent.size - 2]["tool_calls"].arr()!![0]["function"]["name"].str())
        assertEquals("tool", sent.last()["role"].str())
    }

    // ── what the deck is, hears, and is set up with ─────────────────────

    @Test fun `identity says what the mind is and whether it answers`() = deck("identity") { engine, w, fake ->
        fake.always("/api/v0/models", """{"data":[{"id":"test-model","loaded_context_length":301251}]}""")
        engine.forgetMind()
        val id = w.get("/identity").json!!
        assertEquals("deck-android", id["deck"]["class"].str())
        assertEquals("test-model", id["mind"]["model"].str())
        assertEquals(true, id["mind"]["reachable"].bool()); assertEquals(true, id["mind"]["served"].bool())
        assertEquals(301251, id["mind"]["context"].int(), "the window is the one the server says the model was loaded with")
        assertEquals(listOf("test-model", "another"), id["mind"]["models"].arr()!!.map { it.str() })
        assertEquals("test-model", id["live"]["model"].str())
        engine.config.mind = MindConfig("openai", fake.url + "/v1", "missing")
        assertEquals(false, w.get("/identity").json!!["mind"]["served"].bool())
        engine.config.mind = MindConfig.NONE
        assertTrue(w.get("/identity").body.contains("\"mind\":null"))
    }

    @Test fun `the connections page saves a mind, never shows its key, and can try it`() = deck("connections") { engine, w, fake ->
        assertEquals(200, w.get("/connections").status)
        val saved = w.put("/api/mind", json("type" to "openai", "base_url" to "127.0.0.1:${fake.port}/v1/", "model" to "another", "key" to "sk-secret-123", "context" to 9000)).json!!
        assertEquals("http://127.0.0.1:${fake.port}/v1", saved["mind"]["base_url"].str(), "an address as typed is made whole")
        assertEquals(true, saved["mind"]["has_key"].bool())
        assertEquals(true, saved["status"]["served"].bool())
        assertEquals(9000, saved["status"]["context"].int()); assertEquals("settings", saved["status"]["context_from"].str())
        for (path in listOf("/api/state", "/connections", "/identity", "/")) assertFalse(w.get(path).body.contains("sk-secret-123"), "$path shows the key")
        assertFalse(engine.config.raw().compact().contains("sk-secret-123"), "the key is not in the settings file")
        fake.say(chat, Answer(Openai.words("ready")))
        val tried = w.post("/api/mind/test", json()).json!!
        assertEquals(true, tried["ok"].bool()); assertEquals("ready", tried["said"].str())
        assertEquals("Bearer sk-secret-123", fake.posts(chat).last().headers["authorization"])
        assertEquals("another", fake.posts(chat).last().json!!["model"].str())
        assertEquals(false, w.put("/api/mind", json("type" to "openai", "base_url" to fake.url + "/v1", "model" to "another", "key" to null)).json!!["mind"]["has_key"].bool())
        assertEquals(400, w.put("/api/mind", json("type" to "local")).status, "a desk cannot run a model itself")
        // Preferences: how careful, and which tools are off.
        val prefs = w.put("/api/prefs", json("confirm" to "always", "tools_off" to listOf("file_delete", "no_such_tool"), "name" to "Yako")).json!!
        assertEquals("always", prefs["confirm"].str()); assertEquals("Yako", prefs["name"].str())
        assertEquals(true, prefs["tools"].arr()!!.first { it["name"].str() == "file_delete" }["off"].bool())
        assertEquals(setOf("file_delete"), engine.config.toolsOff)
    }

    @Test fun `a malformed model address leaves the working connection and key intact`() = deck("bad-address") { engine, w, fake ->
        engine.platform.secrets.set(Config.KEY_MIND, "original-key")
        val before = engine.config.raw()
        for (address in listOf("https://model.stray words.example.invalid/v1", "host\u00a0name:1234/v1", "https://", "https:///v1", "localhost:99999/v1")) {
            val rejected = w.put("/api/mind", json("type" to "openai", "base_url" to address, "model" to "another", "key" to "replacement"))
            assertEquals(400, rejected.status, address)
            assertTrue(rejected.json!!["error"].str()!!.contains("address"))
            assertEquals(before, engine.config.raw())
        }
        fake.say(chat, Answer(Openai.words("ready")))
        assertEquals(true, w.post("/api/mind/test", json()).json!!["ok"].bool())
        assertEquals("Bearer original-key", fake.posts(chat).last().headers["authorization"])
    }

    @Test fun `an already saved address with spaces explains the repair without rewriting it`() = deck("legacy-address") { engine, w, _ ->
        val bad = "https://model.stray words.example.invalid/v1"
        engine.config.mind = MindConfig("openai", bad, "test-model")
        val status = w.get("/api/state").json!!["status"]
        assertEquals(false, status["reachable"].bool())
        val error = status["error"].str()!!
        assertTrue("spaces" in error && "Connections" in error)
        assertEquals(error, w.post("/api/mind/test", json()).json!!["error"].str())
        assertEquals(bad, engine.config.mind.baseUrl)
    }

    @Test fun `a model on this machine - started with the window that was set, and asked with its own key`() {
        FakeServer().use { fake ->
            fake.always("/props", """{"default_generation_settings":{"n_ctx":6144},"model_alias":"small.gguf"}""")
            DeskFor("local").use { desk ->
                val started = ArrayList<Int?>()
                var running = false
                val here = object : LocalMind {
                    override fun status() = json("available" to true, "running" to running, "model" to "small.gguf")
                    override fun ensure(window: Int?): String { started.add(window); running = true; return fake.url }
                    override fun key() = "made-on-this-device"
                    override fun stop() { running = false }
                    override fun download(url: String) {}
                    override fun cancelDownload() {}
                    override fun remove(name: String) = false
                    override fun choose(name: String) = true
                }
                val platform = object : Platform by desk.platform { override fun localMind(): LocalMind = here }
                platform.secrets.set(Config.KEY_MIND, "sk-for-a-service")
                val engine = Engine(platform, 0, null)
                try {
                    Window(engine.port).use { w ->
                        assertTrue("local" in w.get("/api/state").json!!["kinds"].arr()!!.map { it.str() }, "offered where the machine can run one")
                        assertEquals(200, w.put("/api/mind", json("type" to "local", "context" to 6000)).status)
                        assertEquals(false, running, "saving the choice starts nothing")
                        fake.say(chat, Answer(Openai.words("Four.")))
                        w.connect(); w.say("two plus two?")
                        val (words, end) = w.turn()
                        assertEquals("Four.", words); assertEquals("done", end!!["type"].str())
                        assertEquals(6000, started.first(), "started with the window the person set")
                        val sent = fake.posts(chat).single()
                        assertEquals("Bearer made-on-this-device", sent.headers["authorization"], "its own key, not the one kept for a service")
                        assertEquals(6144, end["context"]["max"].int(), "the window is the one its server reports")
                        assertTrue(fake.got.filter { it.path == "/props" }.all { it.headers["authorization"] == "Bearer made-on-this-device" })
                        for (path in listOf("/api/state", "/identity", "/connections")) assertFalse(w.get(path).body.contains("made-on-this-device"), "$path shows the key")
                    }
                } finally { engine.stop() }
            }
        }
    }

    @Test fun historyProtectsRunningAndChangedTranscripts() = deck("read-history") { engine,_,_ ->
        val chats=engine.sessions
        val old="web:old"
        val current=Sessions.FIRST
        engine.memory.save("memory","test","unchanged")
        repeat(75){ chats.append(old,Msg("user","line "+it)) }
        chats.append(old,Msg("tool","not for display"))
        chats.append(current,Msg("user","open"))
        fun list()=chats.conversations(json("op" to "list"),current){false}["chats"].arr()!!
        fun revision()=list().first{it["id"].str()==old}["revision"].str()!!
        fun delete()=json("op" to "delete","target" to old,"revision" to revision(),"confirm" to old)
        val req=delete()
        val page=chats.conversations(req.with("op" to "read","offset" to 40),current){false}
        assertEquals(35,page["turns"].arr()!!.size)
        assertEquals("line 0",page["turns"].arr()!!.first()["text"].str())
        for(id in listOf(old,current)){
            kotlin.test.assertFailsWith<Refused>{chats.conversations(req,id){true}}
        }
        kotlin.test.assertFailsWith<Refused>{chats.conversations(req,old){false}}
        kotlin.test.assertFailsWith<Refused>{chats.conversations(req.with("confirm" to current),current){false}}
        chats.append(old,Msg("assistant","new message"))
        kotlin.test.assertFailsWith<Refused>{chats.conversations(req,current){false}}
        assertEquals(2,list().size)
        assertEquals(old,chats.conversations(delete(),current){false}["deleted"].str())
        assertEquals(1,list().size)
        assertEquals("open",chats.read(current).single().content)
        assertEquals("unchanged",engine.memory.all().single().body)
    }

    @Test fun `conversations are listed, returned to, and deleted`() = deck("sessions") { engine, w, fake ->
        fake.say(chat, Answer(Openai.words("One.")))
        w.connect().say("first conversation")
        w.turn()
        val fresh = w.put("/settings", json("session" to "new")).json!!["session"].str()!!
        w.send(json("type" to "switch_session", "sessionId" to fresh))
        assertEquals(0, w.await("session_history")!!["messages"].arr()!!.size)
        w.say("second conversation"); w.turn()
        val listed = w.get("/api/state").json!!["sessions"].arr()!!
        assertEquals(setOf("web:general", fresh), listed.map { it["id"].str() }.toSet())
        assertEquals("first conversation", listed.first { it["id"].str() == "web:general" }["title"].str())
        assertEquals(200, w.request("DELETE", "/api/session?id=" + fresh.replace(":", "%3A")).status)
        assertEquals("web:general", w.get("/settings").json!!["session"].str(), "the deck is back in its first conversation")
        assertFalse(engine.sessions.exists(fresh))
    }

    @Test fun `the device's own ears - start, stop, and what was heard`() = deck("hear", heard = "what is the weather (silence)") { _, w, _ ->
        val voice = w.get("/voice").json!!
        assertEquals(true, voice["available"].bool()); assertEquals("device", voice["how"].str())
        assertEquals(200, w.post("/hear", json("do" to "start")).status)
        assertEquals("what is the weather", w.post("/hear", json("do" to "stop")).json!!["text"].str())
        assertEquals(200, w.post("/hear", json("do" to "cancel")).status)
        assertEquals(400, w.post("/hear", json("do" to "sing")).status)
    }

    @Test fun `ears by address - the recording is passed on, and silence is not words`() = deck("ears") { engine, w, fake ->
        assertEquals(false, w.get("/voice").json!!["available"].bool())
        fake.always("/inference", """{"segments":[{"text":" hello deck","no_speech_prob":0.1},{"text":" Thank you.","no_speech_prob":0.9}]}""")
        w.put("/api/ears", json("url" to fake.url + "/inference", "name" to "base.en"))
        assertEquals(json("available" to true, "name" to "base.en"), w.get("/voice").json)
        val wav = "RIFF\u0000\u0000\u0000\u0000WAVEfmt " + "\u0000".repeat(40)
        val heard = w.request("POST", "/transcribe", wav, mapOf("Content-Type" to "audio/wav"))
        assertEquals(200, heard.status); assertEquals("hello deck", heard.json!!["text"].str())
        assertTrue(fake.posts("/inference").single().body.contains("name=\"file\"; filename=\"speech.wav\""))
        assertEquals(400, w.request("POST", "/transcribe", "not audio at all, not even a little", mapOf("Content-Type" to "audio/wav")).status)
        engine.config.ears = json("url" to "http://127.0.0.1:9/inference")
        assertEquals(false, w.get("/voice").json!!["available"].bool())
    }
}
