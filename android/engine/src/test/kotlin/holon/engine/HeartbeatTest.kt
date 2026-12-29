package holon.engine

import java.util.Calendar
import kotlinx.serialization.json.JsonObject
import kotlin.test.*

class HeartbeatTest {
    @Test fun consentClocksAndPrivacy() {
        DeskFor("heartbeat").use { desk ->
            val engine=Engine(desk.platform)
            var time=Calendar.getInstance().apply {set(Calendar.HOUR_OF_DAY,7);set(Calendar.MINUTE,59)}.timeInMillis
            var calls=0
            val urls=mutableListOf<String>()
            fun create()=Heartbeat(engine,{ time },{ text,_ ->
                calls++
                assertTrue(text.contains("finish the blue notebook"))
                assertTrue(text.contains("workshop"))
                assertFalse(text.contains("secret") || text.contains("private result"))
                error("offline")
            },{ path,_ ->
                urls.add(path)
                """[{"tag_name":"android-v2.0.0","draft":false}]"""
            })
            var h=create()
            try {
                engine.config.mind=MindConfig("local","","test")
                engine.memory.save("memo","test","finish the blue notebook sk-testsecret")
                val session=engine.sessions.create()
                engine.sessions.append(session,Msg("user","prepare workshop"))
                engine.sessions.append(session,Msg("tool","private result"))
                assertTrue(engine.offered(4000).any { it.name=="deck_health" && it.harmless })
                h.due()
                assertTrue(urls.isEmpty())
                h.handle("enable")
                h.due()
                assertEquals(0,calls)
                assertEquals(listOf("releases?per_page=30"),urls)
                time+=60000
                h.due()
                assertTrue(h.handle("badge")["unread"].bool()==true)
                assertTrue(h.handle("read")["brief"]["body"].str()!!.contains("blue notebook"))
                assertEquals(1,calls)
                h.close()
                h=create()
                val previous=h.handle("status")["at"].long()
                h.due()
                assertEquals(previous,h.handle("status")["at"].long())
                h.handle("skillCounts",json("attention" to 2,"rev" to 7))
                h.handle("skillCounts",json("attention" to 0,"rev" to 6))
                time+=Heartbeat.HOUR
                h.due()
                assertEquals(2,h.handle("status")["skillReview"].int())
                assertTrue(h.handle("badge")["unread"].bool()==true)
                assertEquals(time,h.handle("status")["at"].long())
                assertEquals(1,calls)
                assertEquals(1,urls.size)
                time+=Heartbeat.DAY
                h.due()
                assertEquals(2,calls)
                h.handle("pause")
                assertTrue(h.handle("status")["paused"].bool()==true)
                assertFalse(h.handle("badge")["enabled"].bool()==true)
                assertNotNull(create().handle("status")["brief"])
                h.handle("enable")
                assertNull(h.handle("status")["paused"])
                assertNotNull(h.handle("status")["brief"])
                h.handle("disable")
                assertNull(h.handle("status")["brief"])
                assertEquals(false,create().handle("status")["enabled"].bool())
                assertEquals(2,engine.sessions.read(session).size)
            } finally { h.close();engine.stop() }
        }
    }
    @Test fun configuredModelReceivesOnlyExcerptsAndCannotAct() {
        FakeServer().use { fake ->
            val url="/v1/chat/completions"
            fake.always("/v1/models", """{"data":[{"id":"test-model"}]}""")
            fake.say(url,Answer(Openai.words("Would you like to finish the map?")))
            DeskFor("heartbeat-model").use { desk ->
                val engine=Engine(desk.platform)
                engine.config.mind=MindConfig("openai",fake.url+"/v1","test-model")
                engine.memory.save("map","test","finish the city map")
                val h=Heartbeat(engine,fetch={ _,_-> "[]" })
                try {
                    h.handle("enable")
                    h.due()
                    h.handle("review")
                    h.due()
                    val sent=fake.posts(url).single().json!!
                    assertTrue(sent["tools"].arr().isNullOrEmpty())
                    assertTrue(sent["messages"]!!.compact().contains("city map"))
                    val brief=h.handle("status")["brief"]
                    assertTrue(brief["model"].bool()==true)
                    assertTrue(brief["body"].str()!!.contains("finish the map"))
                    assertTrue(engine.sessions.list().all { it.messages==0 })
                } finally { h.close();engine.stop() }
            }
        }
    }
    @Test fun surroundingsAreOptInAndKeepNoNames() {
        DeskFor("heartbeat-around").use { desk ->
            var link="wi-fi"
            var plugged=1
            var level=80
            val phone=object:Platform by desk.platform {
                override fun systemHealth()=json("os" to "Android 14","arch" to "arm64","total" to 8589934592L,
                    "available" to 2147483648L,"uptime" to 3,"thermal" to 0,"battery" to "good","plugged" to plugged,"network" to link)
                override fun batteryPercent()=level
            }
            val engine=Engine(phone)
            var time=Calendar.getInstance().apply {set(Calendar.HOUR_OF_DAY,13);set(Calendar.MINUTE,0)}.timeInMillis
            val h=Heartbeat(engine,{ time },{ _,_ -> "" },{ _,_ -> "[]" })
            val file=java.io.File(desk.platform.dataDir,"holon-heartbeat-v1.json")
            fun step():JsonObject { time+=Heartbeat.HOUR;h.due();return h.handle("status")["around"].obj()!! }
            try {
                assertNull(h.handle("sense")["around"])                   // not without the heartbeat
                h.handle("enable");h.due()
                assertNull(h.handle("status")["around"])
                assertFalse(file.readText().contains("around"))            // nothing is kept before it is asked for
                h.handle("sense");h.due()
                var a=step()
                assertEquals(listOf("wi-fi",true,80),listOf(a["link"].str(),a["plugged"].bool(),a["level"].int()))
                assertTrue(a["events"].arr()!!.isEmpty())                  // the first look is a baseline
                assertNull(a["known"].bool())                              // a phone is not asked which network it is on
                link="offline";plugged=0;level=18
                a=step()
                assertEquals(listOf("Went offline.","Running on battery.","Battery at 18%."),a["events"].arr()!!.map { it["text"].str() })
                level=12
                assertEquals(3,step()["events"].arr()!!.size)              // a low battery is said once
                link="mobile data";plugged=2
                a=step()
                assertEquals(listOf("Back online.","Connected to power."),a["events"].arr()!!.drop(3).map { it["text"].str() })
                assertNull(a["salt"]);assertNull(a["places"]);assertNull(a["place"])
                assertFalse(h.tool.run(json(),ToolContext(Abort(),"test")).contains("around"))
                h.handle("unsense")
                assertNull(h.handle("status")["around"])
                assertFalse(file.readText().contains("around"))
            } finally { h.close();engine.stop() }
        }
        // A computer's network is told apart by a hash that another deck would not share.
        val home="a".repeat(32)
        var a=Heartbeat.sense(json(),json("link" to "wi-fi","place" to home,"level" to 80,"plugged" to true),1L) { "c".repeat(32) }
        assertEquals(true,a["known"].bool())
        assertFalse(a.compact().contains(home))
        a=Heartbeat.sense(a,json("link" to "wi-fi","place" to "b".repeat(32),"level" to 70,"plugged" to false),2L)
        assertEquals(listOf("On a network this deck has not seen before.","Running on battery."),a["events"].arr()!!.map { it["text"].str() })
        assertEquals(false,a["known"].bool())
        a=Heartbeat.sense(a,json("link" to "ethernet","place" to home,"level" to 70,"plugged" to true),3L)
        assertEquals("Back on a network this deck knows.",a["events"].arr()!![2]["text"].str())
        assertEquals(2,a["places"].arr()!!.size)
        val other=Heartbeat.sense(json(),json("link" to "wi-fi","place" to home),1L) { "d".repeat(32) }
        assertNotEquals(other["places"].arr()!![0].str(),a["places"].arr()!![0].str())
        assertTrue(Heartbeat.sense(a,null,3L+8*Heartbeat.DAY)["events"].arr()!!.isEmpty())   // a week of notes, no more
        assertNull(Heartbeat.sense(json(),json("link" to "<b>","level" to 900,"plugged" to "yes"),5L)["link"].str())
    }
    @Test fun publicWorkflowsAreClaimedOnceAndPrivateTasksWaitForReview() {
        DeskFor("web-clock").use { desk ->
            val engine=Engine(desk.platform)
            var time=Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY,14) }.timeInMillis
            val urls=mutableListOf<String>()
            val prompts=mutableListOf<String>()
            val file=java.io.File(desk.platform.dataDir,"holon-heartbeat-v1.json")
            Files.writeText(file,json("version" to 1,"at" to time,"enabled" to true,"other" to "preserved").compact())
            fun clock()=Heartbeat(engine,now={time},fetch={_,_->"[]"},
                readPage={url,_->urls.add(url);"content "+urls.size},
                workflowAnswer={s,_->prompts.add(s);"report"})
            val job=json("url" to "https://example.org/a","goal" to "Compare","day" to -1,
                "hour" to 9,"automatic" to true,"download" to false,"id" to "a".repeat(32),
                "profile" to "b".repeat(32),"session" to Sessions.FIRST)
            try{
                val h=clock()
                assertFails { h.handle("schedule",job.with("download" to true)) }
                h.handle("schedule",job)
                h.handle("schedule",job.with("id" to "c".repeat(32),"automatic" to false,"download" to true))
                h.due()
                h.close()
                val again=clock()
                again.due()
                assertEquals(1,urls.size)
                assertEquals("preserved",again.handle("status")["other"].str())
                assertFalse(again.handle("status").compact().contains("example.org/a"))
                assertFalse(again.handle("workflows",job).compact().contains("content 1"))
                assertTrue(again.handle("workflows",job).compact().contains("Ready for approval"))
                assertEquals(0,again.handle("workflows",job.with("session" to "other"))["workflows"].arr()!!.size)
                time+=Heartbeat.DAY
                again.due()
                assertEquals(2,prompts.size)
                assertTrue(prompts[1].contains("content 1"))
                again.handle("unschedule",job)
                assertEquals(1,again.handle("workflows",job)["workflows"].arr()!!.size)
                again.close()
            } finally {engine.stop()}
        }
    }
    @Test fun versions() {
        assertTrue(Heartbeat.newer("1.10.0","1.9.0"))
        assertFalse(Heartbeat.newer("1.2.0-beta","1.0.0"))
        assertFalse(Heartbeat.newer("1.2.0","2.0.0"))
    }
}
