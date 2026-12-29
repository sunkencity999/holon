package holon.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SmartPullTest {
    private val big = 12L shl 30
    @Test fun catalogFitsMemoryAndStorage() {
        assertEquals(7, SmartModel.catalog.distinctBy { it.file }.size)
        for (m in SmartModel.catalog) {
            assertTrue(m.url.matches(Regex("https://huggingface.co/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/resolve/[a-f0-9]{40}/[a-zA-Z0-9_.-]+.gguf")))
            assertTrue(m.digest.matches(Regex("[a-f0-9]{64}")))
            assertTrue(m.bytes < m.need)
        }
        fun capacity(available: Long, free: Long) = json("ram" to big,"available" to available,"disk" to free)
        val small = SmartModel.catalog.first()
        assertFalse(small.fits(capacity(small.bytes, big), false))
        assertFalse(small.fits(capacity(big, small.bytes), false))
        assertTrue(small.fits(capacity(big, small.bytes), true))
        assertFalse(SmartModel.catalog.last().fits(capacity(big, big), false))
    }

    @Test fun requiresExplicitPullThenPassingLocalReplyAndPreservesProvider() {
        FakeServer().use { fake ->
            DeskFor("smart").use { desk ->
                val m = SmartModel.catalog.first()
                var pulled = ""
                var chosen = "original.gguf"
                var loaded = false
                val runner = object : LocalMind {
                    override fun status() = json("available" to true, "model" to chosen, "metered" to true,
                        "capacity" to json("ram" to big, "available" to big, "disk" to big),
                        "models" to if (loaded) listOf(json("name" to m.file, "size" to m.bytes)) else emptyList())
                    override fun testCandidate(model: SmartModel, verify: (String) -> Unit) = verify(fake.url)
                    override fun download(url: String) { pulled = url }
                    override fun ensure(window: Int?) = fake.url
                    override fun choose(name: String): Boolean { chosen = name; return true }
                    override fun stop() {}
                    override fun cancelDownload() {}
                    override fun remove(name: String) = false
                    override fun key() = "runner-key"
                }
                val platform = object : Platform by desk.platform { override fun localMind() = runner }
                val engine = Engine(platform, 0, null)
                try {
                    val prior = MindConfig("openai", fake.url + "/v1", "remote")
                    engine.config.mind = prior
                    platform.secrets.set(Config.KEY_MIND, "original-key")
                    Window(engine.port).use { w ->
                        val path = "/api/smart-pull"
                        fun ask(op: String, id: String=m.id, confirm: Boolean=false) =
                            w.post(path,json("op" to op, "id" to id, "metered" to confirm))
                        assertTrue(ask("scan").json!!["choices"].arr()!!.isNotEmpty())
                        assertEquals(400,ask("pull","not-known",true).status)
                        assertEquals(400,ask("pull").status)
                        assertTrue(pulled.isEmpty())
                        assertEquals(200,ask("pull",confirm=true).status)
                        assertEquals(m.url,pulled)
                        assertEquals(400,ask("switch").status)
                        loaded=true
                        fake.say("/v1/chat/completions",Answer(Openai.words("wrong answer")),Answer(Openai.words("READY")))
                        assertEquals(400,ask("switch").status)
                        assertEquals("original.gguf",chosen)
                        assertEquals(prior.toJson(),engine.config.mind.toJson())
                        assertEquals(200,ask("switch").status)
                        assertEquals(m.file,chosen)
                        assertEquals("local",engine.config.mind.type)
                        assertEquals(m.id,ask("scan").json!!["selected"].str())
                        for (req in fake.posts("/v1/chat/completions")) {
                            assertEquals("Bearer runner-key",req.headers["authorization"])
                            assertEquals(null,req.json!!["tools"])
                            assertEquals("Reply with only the word READY.",req.json!!["messages"].arr()!!.last()["content"].str())
                        }
                        assertEquals(200,ask("restore").status)
                        assertEquals("original.gguf",chosen)
                        assertEquals(null,engine.config.raw()["smartPull"])
                        assertEquals(prior.toJson(),engine.config.mind.toJson())
                        assertEquals("original-key",platform.secrets.get(Config.KEY_MIND))
                    }
                } finally { engine.stop() }
            }
        }
    }
}
