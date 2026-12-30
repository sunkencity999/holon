package holon.engine

import kotlin.test.*
import kotlinx.serialization.json.JsonObject
import java.io.File

class AdaptiveTest {
    private val sink=object:Sink {
        override fun text(piece:String) {}
        override fun thinking(piece:String) {}
    }
    @Test fun profilesAndPrivateNetworks() {
        listOf("click this","find my files","debug","research","reflect","hello","brainstorm").forEachIndexed { i,t ->
            assertEquals(Adaptive.temperatures.keys.elementAt(i),Adaptive.classify(t,"pre"))
        }
        assertEquals("control",Adaptive.classify("hello","step"))
        for(h in listOf("100.64.0.1","100.127.0.1","test.ts.net","host.docker.internal","[fd7a:115c:a1e0::1]"))
            assertTrue(Adaptive.local(MindConfig("openai","http://$h/v1","model")))
        for(h in listOf("100.128.0.1","100.63.0.1","api.example.com","10.example.com","[2606:4700:4700::1111]"))
            assertFalse(Adaptive.local(MindConfig("openai","https://$h/v1","model")))
    }
    @Test fun remembersOnlyThisServersLoadedSizeAndNeverWritesExistingState() {
        DeskFor("adaptive-cache").use { d ->
            val dir=d.platform.dataDir
            val old=listOf("connections.json","holon-heartbeat-v1.json","settings.json","history.jsonl","memory/a.md","studio.json","learned.json")
                .map { File(dir,it).apply { Files.writeText(this,"existing-$it") } }.associateWith { it.readBytes() }
            val a=Adaptive(dir)
            FakeServer().use { fake ->
                val cfg=MindConfig("openai",fake.url+"/v1","sample")
                fake.always("/v1/models","""{"data":[{"id":"sample"}]}""")
                fake.always("/api/v1/models","""{"models":[{"key":"sample","max_context_length":1048576,"capabilities":{"vision":true,"trained_for_tool_use":false},"loaded_instances":[{"id":"sample","config":{"context_length":301251}}]}]}""")
                val status=a.remember(cfg,Probe.look(cfg,null))
                assertEquals(301251,status.context)
                val panel=a.handle(cfg,status,json("op" to "get"))
                assertEquals(true,panel["caps"]["vision"].bool())
                assertNull(panel["support"]["reasoning"].str())
                val fallback=MindStatus(false,false,emptyList(),32768,"default")
                val restart=Adaptive(dir)
                assertEquals("remembered",restart.remember(cfg,fallback).contextFrom)
                assertEquals(301251,restart.remember(cfg,fallback).context)
                assertEquals(32768,restart.remember(MindConfig("openai",fake.url+"/v1","other"),fallback).context)
                assertEquals(32768,restart.remember(MindConfig("openai",fake.url+"/other","sample"),fallback).context)
                val mutation=json("id" to panel["id"],"rev" to panel["rev"],"op" to "save",
                    "policy" to Adaptive.defaults.with("tracking" to false))
                restart.handle(cfg,status,mutation)
                assertFails { restart.handle(cfg,status,mutation) }
                restart.tool(cfg,"screen",false,1)
                assertTrue(restart.snapshot(cfg)["rows"].arr()!!.isEmpty())
            }
            old.forEach { (f,bytes)->assertContentEquals(bytes,f.readBytes()) }
        }
    }
    @Test fun requestOptionsAndReasoningUsageAreRealAndPrivate() {
        DeskFor("adaptive-wire").use { d ->
            val dir=d.platform.dataDir
            val a=Adaptive(dir)
            FakeServer().use { fake ->
                val cfg=MindConfig("openai",fake.url+"/v1","test-model",maxTokens=52000)
                val status=MindStatus(true,true,emptyList(),301251,"server",capabilities=json("effort" to true))
                a.remember(cfg,status)
                val endpoint="/v1/chat/completions"
                val lines=listOf("""data: {"choices":[{"delta":{"reasoning_content":"SECRET-THOUGHT"}}]}""",
                    """data: {"choices":[{"delta":{"content":"SECRET-REPLY"}}]}""",
                    """data: {"choices":[],"usage":{"completion_tokens":10,"completion_tokens_details":{"reasoning_tokens":6}}}""","data: [DONE]")
                fake.say(endpoint,Answer(lines))
                fun ask(task:String)=a.ask(cfg,"SECRET-KEY","system",listOf(Msg("user","SECRET-PROMPT")),emptyList(),sink,Abort(),null,task,room=65000)
                repeat(5){ask("research")}
                val request=fake.posts(endpoint).first().json!!
                assertEquals(.45,request["temperature"].num())
                assertEquals("high",request["reasoning_effort"].str())
                assertEquals(52000,request["max_tokens"].int())
                val review=a.handle(cfg,status,json("op" to "get"))
                assertEquals(60,review["stats"]["thinking"].int())
                assertEquals("fast",review["proposal"]["mode"].str())
                val applied=a.handle(cfg,status,review.with("op" to "apply"))
                ask("research")
                assertEquals("low",fake.posts(endpoint).last().json!!["reasoning_effort"].str())
                val restored=a.handle(cfg,status,applied.with("op" to "restore"))
                assertEquals("auto",restored["policy"]["mode"].str())
                repeat(3){a.tool(cfg,"screen",false,2)}
                val next=a.handle(cfg,status,json("op" to "get"))
                assertEquals(.05,next["proposal"]["value"].num())
                assertEquals(3,next["stats"]["calls"].int())
                assertFalse(dir.listFiles()!!.filter { it.name.startsWith("holon-mind-") }.any { "SECRET" in it.readText() || fake.url in it.readText() })
            }
        }
    }
    @Test fun rejectedSamplingRetriesOnlyBeforeAStreamAndKeepsFormat() {
        DeskFor("adaptive-fallback").use { d -> FakeServer().use { fake ->
            val a=Adaptive(d.platform.dataDir)
            val cfg=MindConfig("openai",fake.url+"/v1","test-model")
            val endpoint="/v1/chat/completions"
            fake.say(endpoint,Answer(listOf("""{"error":{"message":"Unsupported temperature"}}"""),400),Answer(Openai.words("OK")))
            val format=json("type" to "json_object")
            repeat(2){
                assertEquals("OK",a.ask(cfg,null,"system",listOf(Msg("user","hello")), emptyList(),sink,Abort(),null,"chat",format,room=87).text)
            }
            val posts=fake.posts(endpoint)
            assertEquals(3,posts.size)
            assertEquals(.65,posts.first().json!!["temperature"].num())
            posts.drop(1).forEach {
                assertNull(it.json!!["temperature"])
                assertEquals(87,it.json!!["max_tokens"].int())
                assertEquals(format,it.json!!["response_format"])
            }
            assertEquals(true,a.snapshot(cfg)["rejected"].bool())
        }}
    }
}
