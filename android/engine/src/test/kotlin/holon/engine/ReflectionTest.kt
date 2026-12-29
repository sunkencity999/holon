package holon.engine

import kotlin.test.*
import kotlinx.serialization.json.JsonObject

class ReflectionTest {
    @Test fun learningIsScopedEvidenceDrivenAndReversible() {
        var state=json("version" to 1,"enabled" to true,"untouched" to "present")
        var time=100000L
        fun act(op:String,m:JsonObject=json())=Reflection.handle(state,op,m.with("session" to "web:a"),time++) { state=it }
        fun record(id:Int,proof:String,ops:List<String> = listOf("find","download"))=
            act("observe",json("id" to id.toString().padStart(32,'0'),"kind" to "document","route" to "web","proof" to proof,
                "count" to ops.size,"ops" to ops,"secret" to "PRIVATE"))
        assertFails { record(1,"verified") }
        act("reflectOn")
        assertFails { record(2,"verified",listOf("PRIVATE")) }
        repeat(3) { record(it+1,"verified") }
        record(3,"observed")
        assertEquals(3,act("reflection")["count"].int())
        assertFalse(state.compact().contains("PRIVATE"))
        assertEquals(0,Reflection.handle(state,"reflection",json("session" to "web:b"),time){}["count"].int())
        state=assertNotNull(Reflection.daily(state,"2026-12-31",time++))
        assertNull(Reflection.daily(state,"2026-12-31",time++))
        val summary=act("reflection")
        assertTrue(Reflection.guidance(summary,"document").contains("find → download"))
        assertEquals("",Reflection.guidance(summary,"message"))
        record(4,"failed")
        assertEquals("",Reflection.guidance(act("reflection"),"document"))
        assertTrue(act("reflectNow").compact().contains("Revising"))
        assertFails { act("restoreSkill",json("kind" to "document","rev" to 1,"previous" to 1)) }
        val updated=act("restoreSkill",json("kind" to "document","rev" to 2,"previous" to 1))
        assertEquals(3,updated["skills"].arr()!!.first()["versions"].arr()!!.first()["rev"].int())
        act("retire",json("kind" to "document","rev" to 3))
        assertEquals("",Reflection.guidance(act("reflection"),"document"))
        repeat(52){record(it+5,"observed")}
        assertEquals(48,act("reflection")["count"].int())
        act("reflectOff")
        assertFails { record(66,"observed") }
        act("forgetReflection")
        assertEquals(0,act("reflection")["count"].int())
        assertEquals("present",state["untouched"].str())
    }

    @Test fun realTurnsOnlyGetAdviceWhenScopedAndEligible() {
        DeskFor("reflection-chat").use { desk ->
            // The test starts already opted in. Never trigger a real health
            // check, feed lookup or provider from an integration test.
            val data=desk.platform.dataDir
            Files.writeText(java.io.File(data,"holon-heartbeat-v1.json"),
                json("version" to 1,"enabled" to true,"at" to System.currentTimeMillis()).compact())
            FakeServer().use { fake ->
                val endpoint="/v1/chat/completions"
                fake.say(endpoint,Answer(Openai.words("Checked.")),Answer(Openai.words("Text.")))
                fake.always("/v1/models","""{"data":[{"id":"test-model"}]}""")
                val engine=Engine(desk.platform,0)
                engine.config.mind=MindConfig("openai",fake.url+"/v1","test-model")
                try {
                    Window(engine.port).use { w ->
                        w.connect()
                        assertNotNull(w.await("session_history"))
                        fun send(op:String,args:JsonObject=json()):JsonObject {
                            w.send(args.with("request" to "b".repeat(32),"type" to "holon_studio",
                                "session" to Sessions.FIRST,"action" to "heartbeat","op" to op))
                            return assertNotNull(w.await("studio_result")!!["heartbeat"].obj())
                        }
                        send("reflectOn")
                        repeat(3) { i ->
                            send("observe",json("id" to i.toString().padStart(32,'0'),"kind" to "system",
                                "proof" to "verified","ops" to listOf("health"),"count" to 1,"route" to "tools"))
                        }
                        assertTrue(send("reflectNow").compact().contains("Practiced"))
                        fun ask(mode:String,id:String):String {
                            w.send(json("type" to "holon_start","id" to id.repeat(32),"mode" to mode,
                                "content" to "check system health","strategy" to "system"))
                            assertEquals("done",w.turn().second!!["type"].str())
                            return fake.posts(endpoint).last().json!!["messages"].arr()!!.first()["content"].str()!!
                        }
                        assertTrue(ask("pre","c").contains("Previously verified system procedure"))
                        assertFalse(ask("guide","d").contains("Previously verified system procedure"))
                    }
                } finally { engine.stop() }
            }
        }
    }

    @Test fun branchesAndUndoDoNotRewriteHistory() {
        DeskFor("fork").use { desk ->
            val sessions=Sessions(desk.platform.dataDir)
            val origin="web:general"
            sessions.append(origin,Msg("user","ask"))
            sessions.append(origin,Msg("assistant","tool",listOf(ToolCall("id","file_read",json()))))
            sessions.append(origin,Msg("tool","PRIVATE"))
            sessions.append(origin,Msg("assistant","reply",raw=json("hidden" to "PRIVATE")))
            val id=sessions.fork(origin)["branch"].str()!!
            assertTrue(Sessions.valid(id))
            assertEquals(listOf("ask","reply"),sessions.read(id).map { it.content })
            assertNull(sessions.read(id).last().raw)
            assertEquals(4,sessions.read(origin).size)
            val ws=Workspace(desk.platform.dataDir)
            val f=ws.resolve("test.md")
            f.writeText("before")
            ws.checkpoints.write(origin,f,"after")
            fun recent()=ws.checkpoints.review(origin,json("action" to "changes"))["changes"].arr()!!.first()["id"]
            val undo=json("action" to "undo","id" to recent())
            assertFails { ws.checkpoints.review(id,undo) }
            assertEquals(true,ws.checkpoints.review(origin,undo)["restored"].bool())
            assertEquals("before",f.readText())
            f.writeText("manual edit")
            assertFails { ws.checkpoints.review(origin,undo.with("id" to recent())) }
            assertEquals("manual edit",f.readText())
        }
    }
}
