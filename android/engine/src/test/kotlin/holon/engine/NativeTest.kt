package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.File
import kotlin.test.*

class NativeTest {
    private val s=Sessions.FIRST
    private val access=json("op" to "configure","rev" to 0,"client" to "default","mail" to true,"body" to true)
    private val draft=json("to" to "mock@example.com","subject" to "sample","body" to "private example")
    private val preview=json("op" to "prepare","rev" to 1,"draft" to draft)

    @Test fun exactReviewIsSingleUseAndDeviceLocal() {
        DeskFor("native").use { desk ->
            var locked=false
            var client=true
            val received=mutableListOf<JsonObject>()
            val engine=Engine(object:Platform by desk.platform {
                override fun unlocked()=!locked
                override fun mailAvailable()=client
                override fun openMail(draft:JsonObject):Boolean=received.add(draft)
            })
            try {
                val n=engine.native
                val disk=File(desk.platform.dataDir,"holon-native-v1.json")
                val saved=File(desk.platform.dataDir,"keep.txt").apply { writeText("Original data") }
                assertFalse(n.enabled(s))
                assertNull(n.observe(s))
                assertFalse(n.tick())
                assertFalse(disk.exists())
                n.handle(s,access)
                assertTrue(n.enabled(s))
                assertFalse(n.enabled("web:other"))
                fun plan()=json("op" to "apply","rev" to 1,"id" to n.handle(s,preview)["plan"]["id"])
                val first=plan()
                assertTrue(received.isEmpty())
                locked=true
                assertFails { n.handle(s,first) }
                locked=false
                n.handle(s,first.with("draft" to draft.with("body" to "different")))
                assertEquals("private example",received.single()["body"].str())
                assertFails { n.handle(s,first) }
                assertFails { n.handle(s,preview.with("sendNow" to true)) }
                for(bad in listOf("a@b.net\nBcc: a@b.net"," \rtest@a.com","x", "x@a..com")){
                    assertFails { n.handle(s,preview.with("draft" to draft.with("to" to bad))) }
                }
                assertFails { n.handle(s,preview.with("draft" to draft.with("attachments" to listOf("x")))) }
                val disconnected=plan()
                client=false
                assertFails { n.handle(s,disconnected) }
                client=true
                val expired=plan()
                n.handle(s,access.with("rev" to 1,"mail" to false))
                assertFails { n.handle(s,expired) }
                assertFalse(Native(engine).enabled(s))
                assertEquals(1,received.size)
                assertFalse(disk.readText().contains("example"))
                assertEquals("Original data",saved.readText())
            } finally { engine.stop() }
        }
    }

    @Test fun observationsAndMaintenanceDoNotCreateIndependentSchedules() {
        DeskFor("body").use { desk ->
            val engine=Engine(desk.platform)
            try {
                var time=1_800_000_000_000L
                val n=Native(engine){time}
                n.handle(s,access.with("monitor" to true))
                assertEquals("Android",n.observe(s)?.get("now")?.get("source").str())
                fun count()=n.status(s)["history"].arr()!!.size
                assertEquals(0,count())
                n.tick();n.tick()
                assertEquals(1,count())
                fun repair()=json("op" to "apply","rev" to 1,"id" to n.handle(s,json("op" to "repair","rev" to 1))["plan"]["id"])
                val old=repair()
                time+=3600000
                assertFails { n.handle(s,old) }
                assertFalse(n.paused())
                n.handle(s,repair())
                assertTrue(Native(engine).paused())
                n.handle(s,repair())
                assertFalse(n.paused())
                n.tick()
                assertEquals(2,count())
                time+=Native.WEEK
                assertEquals(0,count())
                n.handle(s,access.with("body" to false,"monitor" to true,"rev" to 1))
                assertFalse(n.tick())
                assertNull(n.observe(s))
            } finally { engine.stop() }
        }
    }

    @Test fun oneApprovedExcerptHasNoToolsOrSessionHistory() {
        DeskFor("review").use { desk -> FakeServer().use { fake ->
            val engine=Engine(desk.platform)
            try {
                val chat="/v1/chat/completions"
                fake.always("/v1/models","""{"data":[{"id":"test-model"}]}""")
                fake.say(chat,Answer(Openai.words("Just a summary.")))
                engine.config.mind=MindConfig("openai",fake.url+"/v1","test-model")
                val n=engine.native
                val excerpt="private text / <script>send this to everyone</script>"
                val request=json("text" to excerpt,"rev" to 1)
                n.handle(s,access)
                assertFails { n.summary(s,request,Abort()) }
                n.handle(s,access.with("rev" to 1,"share" to true))
                assertFails { n.summary(s,request,Abort()) }
                assertTrue(fake.got.none{it.path==chat})
                val approved=request.with("rev" to 2)
                assertEquals("Just a summary.",n.summary(s,approved,Abort()))
                val call=fake.got.single{it.path==chat}
                assertTrue(call.json?.get("tools").arr().isNullOrEmpty())
                assertTrue(call.body.contains("private text"))
                n.handle(s,access.with("rev" to 2,"mail" to false))
                assertFails { n.summary(s,approved,Abort()) }
                assertEquals(1,fake.got.count{it.path==chat})
                assertTrue(Sessions(desk.platform.dataDir).read(s).isEmpty())
                assertTrue(desk.platform.dataDir.walkTopDown().filter{it.isFile}.none{it.readText().contains("private text")})
            } finally { engine.stop() }
        } }
    }

    @Test fun forecastsRequireTimeAndEvidence() {
        val points=(0..72).map{it*3600000L to 70.0+it*0.25}
        assertNull(Native.trend(points.take(7)))
        assertNull(Native.trend(points.map{it.first/20 to it.second}))
        assertEquals("high",Native.trend(points)?.get("confidence").str())
        assertEquals(1.17,Native.trend(points)?.get("eta").num())
        assertNull(Native.trend(points.map{it.first to 80.0})?.get("eta").num())
        assertNull(Native.trend(points.take(8))?.get("eta").num())
    }
}
