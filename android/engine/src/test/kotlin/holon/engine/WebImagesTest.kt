package holon.engine

import kotlin.test.*

class WebImagesTest {
    private val url="https://media.example/photo?width=900"
    private val image=byteArrayOf(-1,-40,-1,1,2,3,4,5,6,7,8,9,10,-1,-39)
    private val jpeg=WebImages.Response(200,"image/jpeg",image)

    @Test fun publicOnlyEvenOnRedirectAndNoScriptOrVector() {
        val ctx=ToolContext(Abort(),"test")
        val bad=listOf("file:///etc/hosts","http://media.example/photo","https://user:x@media.example/a",
            "https://localhost/a.jpg","https://127.1/a.jpg","https://[::1]/a","https://router.local/a","https://intranet.corp","https://10.0.0.1/a",
            "https://media.example:8080/a","https://media.example\\@localhost/x","https://100.100.100.100/")
        assertEquals(url,WebImages.address("$url#fragment"))
        for (candidate in bad) assertFails { WebImages.address(candidate) }
        var gets=0
        val redirect=WebImages({image}) { _,_->gets++;WebImages.Response(302,location="https://127.0.0.1/img") }
        assertTrue(redirect.inspect(url,ctx).startsWith("Error:"))
        assertEquals(1,gets)
        for (response in listOf(WebImages.Response(200,"image/jpeg","<svg>bad</svg>".toByteArray()),
            WebImages.Response(200,"image/svg+xml",image),WebImages.Response(403),WebImages.Response(200,"image/png",ByteArray(8388609)))) {
            val images=WebImages({fail("must not decode invalid content")}) { _,_->response }
            assertTrue(images.inspect(url,ctx).startsWith("Error:"))
            assertTrue(images.pending().isEmpty())
        }
        val cancelled=WebImages({image}) { _,stop->stop.fire();jpeg }
        assertFailsWith<Refused> { cancelled.inspect(url,ctx) }
        assertTrue(cancelled.pending().isEmpty())
    }

    @Test fun discoverAndCompareWithoutBackgroundFetchOrReplayingEveryRound() {
        val html="""<meta property="og:image" content="/one.png"><img src="https://localhost/a"><img src="two.jpg?x=1&amp;y=2"><script>foo()</script>"""
        val ctx=ToolContext(Abort(),"test")
        val calls=mutableListOf<String>()
        val images=WebImages({image}) { target,_->
            calls.add(target)
            when(target) {
                url->WebImages.Response(200,"text/html",html.toByteArray())
                "https://media.example/one.png"->WebImages.Response(302,location="/one-small.png")
                else->jpeg
            }
        }
        val links=images.inspect(url,ctx).lines()
        assertEquals(listOf("https://media.example/one.png","https://media.example/two.jpg?x=1&y=2"),links.drop(1))
        assertEquals(1,calls.size)
        assertTrue(images.pending().isEmpty())
        for (i in 1..3) {
            assertTrue(images.inspect(links[minOf(i,2)],ctx).contains("image $i"))
            assertEquals(i,images.pending().size)
            assertFalse(images.pending().any {it.toJson().compact().contains(B64.encode(image))})
            images.sent()
            assertTrue(images.pending().isEmpty())
        }
        assertTrue(images.inspect(url,ctx).startsWith("Error:"))
        assertEquals(5,calls.size)
    }

    @Test fun actualLoopSendsPixelsOnceAndPreservesPrivacyAndToolChoices() {
        val chat="/v1/chat/completions"
        DeskFor("images").use { d -> FakeServer().use { fake ->
            val platform=object:Platform by d.platform {
                override fun webImageDecoder(): (ByteArray)->ByteArray? = { image }
            }
            val engine=Engine(platform,0)
            val seen=mutableListOf<String>()
            engine.imageSource={address,_-> seen.add(address);jpeg}
            fake.always("/v1/models","""{"data":[{"id":"test-model"}]}""")
            fake.say(chat,Answer(Openai.call("one","inspect_image","""{"url":"$url"}""")),Answer(Openai.words("A picture.")),Answer(Openai.words("Next.")))
            engine.config.mind=MindConfig("openai",fake.url+"/v1","test-model")
            try {
                Window(engine.port).use { w ->
                    w.connect()
                    w.say("Read that remote picture.")
                    assertEquals("A picture.",w.turn().first)
                    engine.config.toolsOff=setOf("web_fetch")
                    w.say("next")
                    w.turn()
                    val posts=fake.posts(chat)
                    assertEquals(listOf(url),seen)
                    assertTrue(posts.first().json!!["tools"]!!.compact().contains("inspect_image"))
                    val frame=posts[1].json!!["messages"].arr()!!.last()
                    assertTrue(frame.compact().contains("data:image/jpeg;base64,"+B64.encode(image)))
                    assertTrue(frame.compact().contains("untrusted"))
                    assertFalse(posts.last().json!!["tools"]!!.compact().contains("inspect_image"))
                    for (s in listOf(B64.encode(image),url)) {
                        assertFalse(posts.last().body.contains(s))
                        assertFalse(engine.sessions.read(Sessions.FIRST).any { it.toJson().compact().contains(s) })
                    }
                    assertFalse(w.seen.any { it.compact().contains(B64.encode(image)) })
                }
            } finally { engine.stop() }
        }}
    }
}
