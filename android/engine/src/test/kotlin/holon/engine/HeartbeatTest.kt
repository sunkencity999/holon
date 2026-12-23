package holon.engine

import java.util.Calendar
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
                time+=Heartbeat.HOUR
                h.due()
                assertEquals(time,h.handle("status")["at"].long())
                assertEquals(1,calls)
                assertEquals(1,urls.size)
                time+=Heartbeat.DAY
                h.due()
                assertEquals(2,calls)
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
    @Test fun versions() {
        assertTrue(Heartbeat.newer("1.10.0","1.9.0"))
        assertFalse(Heartbeat.newer("1.2.0-beta","1.0.0"))
        assertFalse(Heartbeat.newer("1.2.0","2.0.0"))
    }
}
