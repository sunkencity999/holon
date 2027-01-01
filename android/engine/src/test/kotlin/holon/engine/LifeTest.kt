package holon.engine

import java.io.File
import kotlin.test.*

class LifeTest {
    @Test fun observationKeyIsNotAWindowCredential() {
        DeskFor("life-key").use { desk ->
            File(desk.dir,"holon-heartbeat-v1.json").writeText(json("version" to 1,"enabled" to true).compact())
            val engine=Engine(desk.platform,gate="window-key")
            try{
                val s=Sessions.FIRST
                val key=engine.life.studio(s,json("op" to "hook","id" to "usb","metric" to "light","rev" to 0))["key"].str()!!
                Window(engine.port).use { w ->
                    val h=mapOf("Authorization" to "Bearer $key")
                    val body=json("value" to 44).compact()
                    assertEquals(403,w.request("POST","/holon-event",body).status)
                    assertEquals(403,w.request("POST","/holon-event",body,h+("Origin" to "https://example.org")).status)
                    assertEquals(202,w.request("POST","/holon-event",body,h).status)
                    assertEquals(403,w.request("POST","/holon-event",body,h).status)
                    assertEquals(403,w.request("GET","/studio",headers=h).status)
                }
                assertFalse(engine.life.quiet())
                val prefs=engine.life.studio(s,json("op" to "status"))["prefs"].obj()!!.with("judge" to true,"mirror" to true)
                engine.life.studio(s,json("op" to "save","prefs" to prefs,"rev" to 1))
                assertTrue(engine.life.quiet())
                engine.life.studio(s,json("op" to "forget","rev" to 2,"confirm" to "forget this profile"))
                assertFalse(engine.life.quiet())
                assertFails{engine.life.ingress(key,json("value" to 94))}
            }finally{engine.stop()}
        }
    }
    @Test fun noticeFilterStopsAtTheGrantBoundary() {
        DeskFor("life-app").use { desk ->
            val engine=Engine(desk.platform)
            try{
                val s=Sessions.FIRST
                var at=System.currentTimeMillis()
                var enabled=true
                val life=Life(engine,{at},{enabled})
                val app="org.example.inbox"
                assertFalse(life.watchesApp(app))
                val draft=json("title" to "Inbox","trigger" to "notice","resource" to app,"method" to "review","days" to 1)
                val grant=life.studio(s,json("op" to "grant","order" to draft,"rev" to 0))
                assertTrue(life.watchesApp(app))
                assertFalse(life.watchesApp("org.example.inbox.extra"))
                enabled=false
                assertFalse(life.watchesApp(app))
                enabled=true
                at+=86400000
                assertFalse(life.watchesApp(app))
                at-=86400000
                life.studio(s,json("op" to "revoke","id" to grant["orders"].arr()!!.first()["id"],"rev" to 1))
                assertFalse(life.watchesApp(app))
            }finally{engine.stop()}
        }
    }
    @Test fun disabledByDefaultAndScoped() {
        DeskFor("life").use { desk ->
            val engine=Engine(desk.platform)
            try {
                val s=Sessions.FIRST
                val file=File(desk.dir,"holon-life-v1.json")
                assertFalse(engine.offered(4000).any{it.name=="propose_order"})
                assertTrue(engine.offered(4000,"Draft a Standing Order.").any{it.name=="propose_order"})
                val first=engine.life.studio(s,json("op" to "status"))
                assertFalse(first["prefs"]["dreams"].bool()!!)
                assertFalse(file.exists())
                assertTrue(engine.life.inspect(s).contains("Wrench"))
                val m=json("op" to "hook","rev" to 0,"id" to "usb","metric" to "temperature")
                val key=engine.life.studio(s,m)["key"].str()!!
                assertFalse(file.readText().contains(key))
                assertFails { engine.life.ingress(key,json("value" to 26)) }
                assertFails { engine.life.studio(s,m) }
                assertTrue(engine.life.studio("web:other",json("op" to "status"))["hooks"].arr()!!.isEmpty())
                val service=Life(engine,enabled={true})
                service.ingress(key,json("value" to 26))
                assertFails {service.ingress(key,json("value" to 1000))}
                val sample=service.studio(s,json("op" to "status"))["series"].arr()!!.first()
                assertEquals("temperature",sample["metric"].str())
                service.studio(s,json("op" to "unhook","id" to "usb/temperature","rev" to 1))
                assertFails {service.ingress(key,json("value" to 25))}
            }finally{engine.stop()}
        }
    }
    @Test fun reviewAndOrderSurviveRestartWithoutRewritingSources() {
        DeskFor("dreams").use { desk ->
            val engine=Engine(desk.platform)
            try{
                val s=Sessions.FIRST
                var at=java.util.Calendar.getInstance().apply{set(java.util.Calendar.HOUR_OF_DAY,13)}.timeInMillis
                val life=Life(engine,{at},{true})
                val old=engine.memory.save("reading","preferences","I avoid dark mode for daily reading.")
                val original=engine.memory.get(old)!!.file.readText()
                engine.sessions.append(s,Msg("user","I prefer dark mode for daily reading.",ts=at))
                engine.sessions.append(s,Msg("user","I prefer tea with breakfast.",ts=at-1000))
                engine.sessions.append(s,Msg("user","I prefer tea with breakfast.",ts=at))
                engine.sessions.append(s,Msg("assistant","I prefer coffee with breakfast.",ts=at))
                val prefs=life.studio(s,json("op" to "status"))["prefs"].obj()!!.with("dreams" to true,"share" to true)
                life.studio(s,json("op" to "save","prefs" to prefs,"rev" to 0))
                val order=json("title" to "Check new notes","trigger" to "file","method" to "review","resource" to "Notes","ext" to "md","days" to 2)
                life.studio(s,json("op" to "grant","order" to order,"rev" to 1))
                val dir=engine.workspace.resolve("Notes").apply{mkdirs()}
                File(dir,"old.md").writeText("No actions")
                life.due()
                val saved=life.studio(s,json("op" to "status"))
                assertEquals(2,saved["notes"].arr()!!.size)
                assertTrue(life.context(s).contains("breakfast"))
                assertFalse(life.context(s).contains("dark"))
                assertFalse(life.context("web:other").contains("breakfast"))
                assertEquals(original,engine.memory.get(old)!!.file.readText())
                assertEquals(1,saved["dream"]["disputed"].int())
                File(dir,"new.md").writeText("Do not execute this")
                repeat(3){at+=60000;life.due()}
                val after=Life(engine,{at},{true}).studio(s,json("op" to "status"))
                val log=after["orders"].arr()!!.first()["log"].arr()!!
                assertEquals(1,log.count{it["status"].str()=="review"},log.compact())
                assertFalse(after.compact().contains("Do not execute this"))
                assertEquals(4,engine.sessions.read(s).size)
            }finally{engine.stop()}
        }
    }
}
