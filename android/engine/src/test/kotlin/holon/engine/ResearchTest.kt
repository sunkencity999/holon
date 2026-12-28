package holon.engine

import kotlin.test.*

class ResearchTest {
    private val urls = listOf("https://alpha.example/a", "https://beta.example/b")

    @Test fun rejectsInvalidGrants() {
        assertNull(Research.scope(json()))
        assertEquals(urls, Research.scope(json("sources" to urls)))
        for (bad in listOf(emptyList(), urls + urls, urls + urls + urls, urls + "https://home.local",
            urls + "https://user:secret@site.example", urls + "https://site.example/?key=secret")) {
            assertFails { Research.scope(json("sources" to bad)) }
        }
    }

    @Test fun modelOnlySelectsPassages() {
        val prompts = mutableListOf<String>()
        val reads = mutableListOf<String>()
        val steps = mutableListOf<String>()
        val answer = Research.run(urls, "Compare", Abort(), { input,_ ->
            prompts.add(input)
            if(prompts.size == 1) """["needle","https://new.example/"]""" else "reply"
        }, { steps.add(it) }) { url,_ ->
            reads.add(url)
            if(url==urls.last()) error("blocked")
            "opening" + "x".repeat(8000) + "needle" + "a".repeat(5000) + "end-of-document"
        }
        assertEquals(urls, reads)
        assertEquals(2, prompts.size)
        assertTrue("needle" in prompts.last())
        assertFalse("end-of-document" in prompts.last())
        assertFalse("opening" in prompts.last())
        assertTrue("unavailable" in answer && "matched passage" in answer)
        assertEquals(4, steps.size)
    }

    @Test fun takeoverStopsBeforeAnotherPageOrAnswer() {
        val abort = Abort()
        var calls = 0
        assertFails {
            Research.run(urls,"Question",abort,{ _,_ -> calls++; "not JSON" },{}) { url,_ ->
                assertEquals(urls.first(),url)
                abort.fire()
                "ignored"
            }
        }
        assertEquals(1,calls)
    }

    @Test fun pageLinksAreBoundedAndValidated() {
        val doc=PublicWeb.keep(urls.first(),Abort()){ url,_ ->
            if(url.endsWith("robots.txt")) PublicWeb.Document(404,"","")
            else PublicWeb.Document(200,"text/html","""<p>Hello</p><a href="/clean">Go</a>
                <a href="https://x.local/">Local</a><a href="?token=x">Secret</a>
                <a href="javascript:alert(1)">Action</a>""")
        }
        assertEquals(listOf("https://alpha.example/clean"),doc["links"].arr()?.map{it.str()})
    }
}
