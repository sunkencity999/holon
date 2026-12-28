package holon.engine

import java.net.InetAddress
import java.util.Calendar
import kotlin.test.*

class PublicWebTest {
    @Test fun pilotAttachmentsStayOnSiteAndVerifyBytes(){
        DeskFor("pilot-files").use { desk ->
            val workspace=Workspace(desk.platform.dataDir)
            for(url in listOf("https://other.example/doc","http://site.example/doc",
                "https://me:pass@site.example/doc","https://site.example:8443/doc")){
                assertFailsWith<IllegalArgumentException> {
                    WebFile.fetch(workspace,"site.example",url,"doc.txt","session=fixture",Abort())
                }
            }
            assertFalse(PublicWeb.client.followRedirects)
            assertFalse(PublicWeb.client.followSslRedirects)
            val file=workspace.resolve("brief.txt")
            file.writeText("abc")
            assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",WebFile.digest(file))
            file.writeText("")
            assertFails { WebFile.digest(file) }
        }
    }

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

    @Test fun storiesChannelsAndFeeds(){
        assertEquals("https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv",PublicWeb.source("yt:UCabcdefghijklmnopqrstuv"))
        assertEquals("https://example.org/feed.xml",PublicWeb.source("rss:https://example.org/feed.xml"))
        for(suffix in listOf("?format=rss","?feed=rss2","?format=atom")){
            val url="https://example.org/news"+suffix
            assertEquals(url,PublicWeb.source("rss:"+url))
            assertFails { PublicWeb.pageURL(url) }
            assertFails { PublicWeb.source("rss:"+url+"&token=a") }
        }
        for (key in listOf("yt:UCshort","yt:XXabcdefghijklmnopqrstuv","rss:http://example.org/feed","rss:https://example.org/feed?key=1",
            "rss:https://router.local/feed","rss:https://127.0.0.1/feed","HN","rss:"))
            assertFails(key) { PublicWeb.source(key) }
        val stories=PublicWeb.feed("hn"){ url,_ ->
            assertEquals("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=10",url)
            PublicWeb.Document(200,"application/json","""{"hits":[
                {"objectID":"42","title":"Show HN: <b>A deck</b> &amp; a mind","url":"https://example.org/deck","created_at":"2026-12-25T10:00:00Z"},
                {"objectID":"43","title":"Ask HN: no link","url":null},{"objectID":"../x","title":"bad id"},{"objectID":"44","title":"  "},
                {"objectID":"45","title":"Local","url":"https://router.local/x"}]}""")
        }
        assertEquals(listOf("Show HN: A deck & a mind · example.org","Ask HN: no link","Local"),stories.map { it["text"].str() })
        assertEquals("https://news.ycombinator.com/item?id=42",stories.first()["url"].str())
        val videos=PublicWeb.feed("yt:UCabcdefghijklmnopqrstuv"){ _,_ -> PublicWeb.Document(200,"text/xml",
            "<feed><title>Channel</title><entry><yt:videoId>abcD123_4-z</yt:videoId><title>Deep &amp; dark</title>"+
            "<author><name>Diver</name></author><published>2026-12-24T08:00:00+00:00</published></entry>"+
            "<entry><yt:videoId>bad id</yt:videoId><title>No</title></entry></feed>") }
        assertEquals(json("by" to "Diver","url" to "https://www.youtube.com/watch?v=abcD123_4-z","text" to "Deep & dark",
            "date" to "2026-12-24T08:00:00+00:00"),videos.single())
        val asked=mutableListOf<String>()
        val posts=PublicWeb.feed("rss:https://example.org/feed.xml"){ url,_ ->
            asked+=url
            if(url.endsWith("/robots.txt"))PublicWeb.Document(404,"","") else PublicWeb.Document(200,"application/rss+xml",
                "<rss><channel><title>Site</title><link>https://example.org/</link>"+
                "<item><title><![CDATA[First <i>post</i>]]></title><link>https://example.org/a?b=1</link>"+
                "<description>&lt;p&gt;Body &amp;amp; <script>alert(1)</script>more&lt;/p&gt;</description></item>"+
                "<item><title>Script</title><link>javascript:alert(1)</link></item>"+
                "<item><title>Private</title><link>https://me:pw@example.org/x</link></item>"+
                "<entry><title>Atom</title><link rel=\"self\" href=\"https://example.org/self\"/><link rel=\"alternate\" href=\"https://example.org/atom\"/>"+
                "<summary>Short</summary></entry></channel></rss>")
        }
        assertEquals(listOf("https://example.org/robots.txt","https://example.org/feed.xml"),asked)
        assertEquals(listOf("https://example.org/a?b=1","https://example.org/atom"),posts.map { it["url"].str() })
        assertEquals(listOf("First post\nBody & alert(1) more","Atom\nShort"),posts.map { it["text"].str() })
        assertEquals("example.org",posts.first()["by"].str())
        assertFails { PublicWeb.feed("rss:https://example.org/feed.xml"){ _,_ -> PublicWeb.Document(200,"text/plain","User-agent: *\nDisallow: /") } }
        assertFails { PublicWeb.feed("rss:https://example.org/feed.xml"){ url,_ ->
            if(url.endsWith("/robots.txt"))PublicWeb.Document(404,"","") else PublicWeb.Document(200,"text/html","<html></html>") } }
    }

    @Test fun keepsOnePublicPageAsText(){
        val kept=PublicWeb.keep("https://example.org/read",Abort()){ url,_ ->
            if(url.endsWith("/robots.txt"))PublicWeb.Document(404,"","") else
                PublicWeb.Document(200,"text/plain","One   line\r\n\n\n\n  Two\u00a0lines  ") }
        assertEquals(json("url" to "https://example.org/read","text" to "One line\n\nTwo lines"),kept)
        val page=PublicWeb.keep("https://example.org/read",Abort()){ url,_ ->
            if(url.endsWith("/robots.txt"))PublicWeb.Document(404,"","") else
                PublicWeb.Document(200,"text/html","<html><body><script>ignored()</script><h1>Title</h1><p>One.</p><p>Two.</p></body></html>") }
        assertTrue(page["text"].str()!!.contains("One.\n\nTwo."),page["text"].str())
        assertFalse(page["text"].str()!!.contains("ignored"))
        assertFails { PublicWeb.keep("https://example.org/read?token=1",Abort()) }
        assertFails { PublicWeb.keep("https://example.org/read",Abort()){ url,_ ->
            PublicWeb.Document(if(url.endsWith("/robots.txt"))404 else 302,"","") } }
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
