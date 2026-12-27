package holon.engine

import java.util.Calendar
import kotlinx.serialization.json.JsonObject
import kotlin.test.*

class CuriosityTest {
    @Test fun structuredReadingKeepsCapsAndLeavesOtherRequestsAlone() {
        DeskFor("reading").use { desk ->
            FakeServer().use { fake ->
                val engine=Engine(desk.platform)
                try {
                    val path="/v1/chat/completions"
                    val answer="""{"items":[],"watch":[]}"""
                    fake.say(path,Answer(Openai.words(answer)))
                    for(model in listOf("acme/Qwen3.8","other")){
                        engine.config.mind=MindConfig("openai",fake.url+"/v1",model,maxTokens=512)
                        assertEquals(answer,engine.draft(Curiosity.prompt,"{}",Abort(),4096,Curiosity.format))
                        val request=fake.posts(path).last().json!!
                        assertEquals(512,request["max_tokens"].int())
                        assertNull(request["tools"])
                        assertEquals(if(model=="other")null else Curiosity.format,request["response_format"])
                        engine.draft("Short draft","Example",Abort())
                        assertNull(fake.posts(path).last().json!!["response_format"])
                    }
                    assertEquals(4,fake.posts(path).size)
                } finally { engine.stop() }
            }
        }
    }

    @Test fun theReadingAnswersAsLongAsThePersonSetOrAShareOfTheWindow() {
        DeskFor("budget").use { desk ->
            FakeServer().use { fake ->
                val engine=Engine(desk.platform)
                try {
                    val path="/v1/chat/completions"
                    val answer="""{"items":[],"watch":[]}"""
                    fun wired(context:Int?,most:Int?) { engine.config.mind=MindConfig("openai",fake.url+"/v1","other",context=context,maxTokens=most); engine.forgetMind() }
                    fun read():String = engine.draft(Curiosity.prompt,"{}",Abort(),engine.readingBudget(),Curiosity.format,whole=true)
                    // Nothing set: an eighth of the window, within its two bounds. A model that thinks first is left room to answer.
                    wired(262144,null); assertEquals(Engine.READING_MOST,engine.readingBudget())
                    wired(65536,null); assertEquals(8192,engine.readingBudget())
                    wired(8192,null); assertEquals(Engine.READING_LEAST,engine.readingBudget())
                    wired(null,null); assertEquals(Engine.READING_LEAST,engine.readingBudget())
                    // The person's own limit governs, above what a reading asks for unbidden and below it, and is what the mind is sent.
                    for(set in listOf(48000,512)){
                        wired(262144,set)
                        assertEquals(set,engine.readingBudget())
                        fake.say(path,Answer(Openai.words(answer)))
                        assertEquals(answer,read())
                        assertEquals(set,fake.posts(path).last().json!!["max_tokens"].int())
                    }
                    wired(262144,null)
                    fake.say(path,Answer(Openai.words(answer)))
                    assertEquals(answer,read())
                    assertEquals(Engine.READING_MOST,fake.posts(path).last().json!!["max_tokens"].int())
                    // An answer cut off at the limit is no reading, however small the limit: it is told as the limit, not as a bad answer.
                    val cut=listOf("data: "+json("choices" to listOf(json("delta" to json("content" to "{\"items\":[")))).compact(),
                        "data: "+json("choices" to listOf(json("delta" to json(),"finish_reason" to "length"))).compact(),"data: [DONE]")
                    for(set in listOf<Int?>(512,null)){
                        wired(262144,set)
                        fake.say(path,Answer(cut))
                        assertEquals("limit",assertFailsWith<Refused> { read() }.message)
                    }
                    // A short draft is still short, and is given back as far as it got.
                    fake.say(path,Answer(cut))
                    assertEquals("{\"items\":[",engine.draft("Short draft","Example",Abort()))
                    assertEquals(1536,fake.posts(path).last().json!!["max_tokens"].int())
                } finally { engine.stop() }
            }
        }
    }

    @Test fun evidenceAndContinuity() {
        var time=1L
        var response=""
        var calls=0
        var saved=json()
        fun scan(notes:String) : JsonObject {
            saved=Curiosity.scan(saved,time,notes,emptyList(),Abort(),{ source,_ ->
                when(source) {
                    "builds" -> if(time==1L) """{"hits":[{"objectID":"21","title":"Previous build"}]}""" else
                        """{"hits":[{"objectID":"22","title":"A compiler in a notebook","url":"https://bad.invalid"}]}"""
                    "archive" -> if(time==1L) """[{"id":12,"title":{"rendered":"Original finding"}}]""" else
                        """[{"id":13,"title":{"rendered":"New hearing records"}}]"""
                    "mlx" -> if(time==1L) """[{"tag_name":"1.0","body":"Earlier release"}]""" else
                        """[{"tag_name":"2.0","body":"Tests now fit in 8 GB"}]"""
                    else -> error("offline")
                }
            },{ request,_ ->
                assertFalse(request.contains("bad.invalid"))
                assertFalse(request.contains("https://"))
                calls++
                response
            })
            return Curiosity.summary(saved) as JsonObject
        }
        response="""{"items":[],"watch":["notebook compiler","imaginary"]}"""
        val initial=scan("Memory: notebook compiler only used paper")
        assertEquals(1,initial["watch"].int())
        assertEquals(0,initial["count"].int())
        assertEquals(3,initial["available"].int())
        time++
        response="""{"items":[
            {"thread":1,"id":"P1","quote":"New hearing records","change":"New records","why":"Check attribution"},
            {"thread":2,"id":"P2","quote":"A compiler in a notebook","change":"New machine","why":"Check the build"},
            {"thread":3,"id":"P3","quote":"Tests now fit in 8 GB","change":"Lower memory","why":"Repeat the test"}]}"""
        val evidence=scan("")
        assertEquals(3,evidence["count"].int())
        assertEquals("https://news.ycombinator.com/item?id=22",evidence["items"].arr()!![1]["url"].str())
        time++
        response="""{"items":[
            {"thread":5,"id":"D1","quote":"notebook compiler now prints","change":"Incorrect role","why":"Check this"},
            {"thread":5,"id":"A2","quote":"This was never said","change":"False quote","why":"Check this"},
            {"thread":4,"id":"D1","prior":"K99","quote":"notebook compiler now prints","change":"No history","why":"Verify this"},
            {"thread":4,"id":"D1","prior":"K1","quote":"notebook compiler now prints","change":"New feature","why":"Verify the change"},
            {"thread":5,"id":"A2","quote":"It has to be true","change":"Too confident","why":"Check actual evidence"}]}"""
        val notes="user: notebook compiler now prints images\nassistant: It has to be true"
        val latest=scan(notes)
        assertEquals(5,latest["count"].int())
        assertEquals("assistant",latest["items"].arr()!!.first()["source"].str())
        assertTrue(latest["items"].arr()!![1]["before"]["text"].str()!!.contains("notebook"))
        time++
        assertEquals("quiet",scan(notes)["status"].str())
        assertEquals(3,calls)
        response="unexpected"
        assertEquals("unavailable",scan("assistant: Another point to consider")["status"].str())
        assertEquals(5,saved["journal"].arr()!!.size)
    }

    @Test fun quietReviewAndDeviceHealth(){
        DeskFor("curious").use { desk ->
            var alerts=0
            var low=false
            val phone=object:Platform by desk.platform {
                override fun systemHealth()=json("os" to "Android 12","arch" to "arm64","total" to 8589934592L,
                    "available" to 2147483648L,"uptime" to 10,"thermal" to 0,"battery" to "good","plugged" to 0,
                    "network" to "wi-fi","patch" to "2026-06-01")
                override fun batteryPercent()=if(low)10 else 50
                override fun heartbeatReady(){alerts++}
            }
            val engine=Engine(phone)
            val morning=Calendar.getInstance().apply {set(Calendar.HOUR_OF_DAY,8);set(Calendar.MINUTE,1)}
            var day=morning.timeInMillis
            val calls=java.util.concurrent.atomic.AtomicInteger()
            fun create()=Heartbeat(engine,{day},{_,_->"No tasks."},{_,_->"[]"},
                { _,_->calls.incrementAndGet();"[]" },{_,_->"""{"items":[]}"""})
            var h=create()
            try{
                h.handle("enable")
                h.due()
                val before=h.handle("read")
                assertTrue(before["report"]["checks"]!!.compact().contains("2048 of 8192"))
                assertTrue(before["report"]["checks"]!!.compact().contains("Android 12"))
                assertEquals(0,calls.get())
                val initial=alerts
                h.handle("curious")
                day+=Heartbeat.DAY;h.due()
                assertEquals(Curiosity.feeds.size,calls.get())
                assertEquals(initial,alerts)
                assertFalse(h.handle("status")["unread"].bool()!!)
                h.close();h=create();h.due()
                assertEquals(Curiosity.feeds.size,calls.get())
                assertTrue(h.handle("status")["retryAllowed"].bool()!!)
                h.handle("retryReading");h.due()
                assertFalse(h.handle("status")["retryAllowed"].bool()!!)
                h.close();h=create();h.handle("retryReading");h.due()
                assertEquals(2*Curiosity.feeds.size,calls.get())
                low=true
                day+=Heartbeat.HOUR;h.due()
                assertTrue(h.handle("status")["report"]["issues"]!!.compact().contains("Connect the phone"))
                assertEquals(initial+1,alerts)
                assertNull(h.handle("forgetThreads")["curiosity"])
                assertTrue(h.handle("status")["enabled"].bool()!!)
            }finally{h.close();engine.stop()}
        }
    }
}
