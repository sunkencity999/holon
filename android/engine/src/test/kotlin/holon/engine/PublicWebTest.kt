package holon.engine

import java.net.InetAddress
import java.util.Calendar
import kotlin.test.*

class PublicWebTest {
    @Test fun publicOnly(){
        for (ip in listOf("127.0.0.1","10.0.1.2","100.64.1.1","169.254.169.254","192.168.0.2","::1","fd00::1","::ffff:127.0.0.1","fe80::1"))
            assertFalse(PublicWeb.publicAddress(InetAddress.getByName(ip)),ip)
        assertTrue(PublicWeb.publicAddress(InetAddress.getByName("8.8.8.8")))
        for (url in listOf("http://news.example","https://127.1","https://[::1]","https://router.local",
            "https://me:p@x.org","https://x.org/?token=a","https://x.org:1234"))
            assertFails { PublicWeb.pageURL(url) }
        for (key in listOf("@x.org?access_token=xyz","#foo/bar","https://test.example","@x.local/"))
            assertFails { PublicWeb.source(key) }
        val paths=mutableListOf<String>()
        val url="https://example.org/read"
        assertFails { PublicWeb.page(url,Abort()){ u,_ ->
            paths+=u
            PublicWeb.Document(200,"text/plain","User-agent: *\nDisallow: /re*")
        } }
        assertEquals(listOf("https://example.org/robots.txt"),paths)
        assertFails { PublicWeb.page(url,Abort()){ u,_ -> PublicWeb.Document(if(u==url)302 else 404,"","") } }
        val value=PublicWeb.page(url,Abort()){ u,_ -> PublicWeb.Document(if(u==url)200 else 404,"text/html",
            "<html><body><script>ignored()</script><p>First change.</p></body></html>") }
        assertEquals("First change.",value.trim())
    }

    @Test fun publicFeeds(){
        val posts=PublicWeb.feed("#rust"){ url,_ ->
            assertEquals("https://mastodon.social/api/v1/timelines/tag/rust?limit=10",url)
            PublicWeb.Document(200,"application/json","""[
                {"visibility":"public","content":"<p>News &amp; notes</p>","id":"8","account":{"acct":"me"}},
                {"visibility":"private","content":"Hidden","id":"9"},
                {"visibility":"public","sensitive":true,"content":"Hidden","id":"10"}
            ]""")
        }
        assertEquals("News & notes",posts.single()["text"].str())
        val author=PublicWeb.feed("@test.example"){ url,_ ->
            assertEquals("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=10&actor=test.example",url)
            PublicWeb.Document(200,"application/json","""{"feed":[{"post":{"author":{"handle":"test.example"},
                "uri":"at://did:plc:demo/post/123","record":{"text":"hello"}}}]}""")
        }
        assertEquals("https://bsky.app/profile/test.example/post/123",author.single()["url"].str())
    }

    @Test fun watchesSurviveRestartAndIgnoreFailures(){
        DeskFor("watches").use { desk ->
            val engine=Engine(desk.platform)
            var now=Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY,14) }.timeInMillis
            var calls=0
            var body="Phone launch Friday. Other text."
            fun service()=Heartbeat(engine,now={now},fetch={_,_->"[]"},readPage={url,_->
                assertEquals("https://example.org/news",url)
                calls++
                body
            })
            val watch=json("url" to "https://example.org/news","topic" to "phone")
            var h=service()
            try {
                assertFails { h.handle("watch",watch) }
                h.handle("enable");h.due();h.handle("read")
                h.handle("watch",watch);h.due()
                assertFails { h.handle("watch",watch) }
                assertEquals(1,calls)
                assertFalse(h.handle("status").compact().contains("Friday"))
                assertEquals(false,h.handle("status")["unread"].bool())
                h.close();h=service()
                h.handle("scan");h.due();assertEquals(1,calls)
                now+=Heartbeat.HOUR;body="Phone  launch Friday. Other text changed.";h.due()
                assertEquals(false,h.handle("status")["unread"].bool())
                now+=Heartbeat.HOUR;body="";h.due()
                assertEquals(false,h.handle("status")["watches"].arr()!!.single()["ok"].bool())
                now+=Heartbeat.HOUR;body="Phone launch Monday.";h.due()
                val result=h.handle("status")
                val w=result["watches"].arr()!!.single()
                assertEquals(true,result["unread"].bool())
                assertEquals("Phone launch Friday.",w["change"]["before"].str())
                assertEquals(body,w["change"]["after"].str())
                h.handle("read");now+=Heartbeat.HOUR;h.due()
                assertEquals(false,h.handle("status")["unread"].bool())
                h.handle("unwatch",w.obj()!!)
                assertTrue(h.handle("status")["watches"].arr()!!.isEmpty())
                h.handle("watch",watch);h.due();h.handle("disable")
                assertTrue(service().handle("status")["watches"].arr()!!.isEmpty())
            }finally{h.close();engine.stop()}
        }
    }
}
