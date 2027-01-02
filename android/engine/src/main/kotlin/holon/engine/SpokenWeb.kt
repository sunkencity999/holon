package holon.engine

import kotlinx.serialization.json.JsonObject
import java.net.URI
import java.net.URLEncoder

/** Wake voice is unauthenticated. Search terms come from this utterance alone,
 * never from tool arguments, private chats or retrieved pages. */
internal object SpokenWeb {
    enum class Route { OFF, SEARCH, OPTIONAL }
    private val explicit=Regex("""(?i)\b(search (?:for |(?:the )?(?:web|internet|news)\b)|look (?:up\b|.{1,80} up\b)|check (?:online|the web)|google\b|find online)""")
    private val changing=Regex("""(?i)\b(latest|current(?:ly)?|news|headlines?|today|yesterday|tonight|tomorrow|weather|forecast|scores?|standings|prices?|trending|right now|this (?:week|month|year)|recent(?:ly)?|who (?:won|leads))\b""")
    private val local=Regex("""(?i)\b(?:your (?:battery|lights?|settings|sensors?|volume|status|name)|stack[ -]?chan|this robot|what (?:time|day|date) is it|time is it here|local time)\b""")
    private val sensitive=Regex("""(?i)@|://|\b(?:my|our|we|remember|discussed|memory|conversation|chat|earlier|pass(?:word|code)|secret|api key|access token|pin code|private|my (?:home|address|email|account|calendar|password|messages?|contacts?|phone|location)|\d{7,})\b""")
    private val prefix=Regex("""(?i)^(?:please )?(?:search (?:(?:the )?(?:internet|web) )?(?:for )?|look up |google |check online (?:for )?)""")
    val spec=ToolSpec("web_search","Look up this question once if it needs current public facts. No arguments.",params())
    const val unavailable="I couldn’t verify that online. Please try again in a moment."

    fun route(text:String, mode:String?):Route = when {
        mode !in listOf("ask","auto") || text.length>280 || sensitive.containsMatchIn(text) || local.containsMatchIn(text) -> Route.OFF
        explicit.containsMatchIn(text) -> Route.SEARCH
        mode!="auto" -> Route.OFF
        changing.containsMatchIn(text) -> Route.SEARCH
        else -> Route.OPTIONAL
    }

    fun readings(body:JsonObject):String {
        val s=body["settings"]
        val light=body["options"]["sensors"].bool()==true && body["quiet"].bool()!=true
        return json("time" to Clock.full(System.currentTimeMillis()),"character" to s["character"],
            "batteryPercent" to body["battery"],"controllerReady" to body["radio"],"volume" to s["volume"],
            "ring" to s["led_color"],"version" to body["firmware"],"rawLight" to if(light)body["light"] else Skip,
            "rawProximity" to if(light)body["proximity"] else Skip,"movement" to if(light)body["moved"] else Skip).compact()
    }

    fun lookup(text:String,abort:Abort,search:(String,Abort)->Web.Found):String? {
        if(abort.on)return null
        val q=text.replaceFirst(prefix,"").trim().ifEmpty{text}
        return try {
            val found=search(q,abort)
            if(abort.on)return null
            val hits=if(found.provider=="duckduckgo" && found.blocked)publicIndex(q,abort) else found.hits
            val items=hits.take(5).mapNotNull { h ->
                val url=runCatching{URI(h.url)}.getOrNull()?:return@mapNotNull null
                if(url.scheme !in listOf("http","https")||url.host==null||(h.title+h.snippet).isBlank())return@mapNotNull null
                json("source" to url.host,"title" to h.title.take(140),"snippet" to h.snippet.take(400))
            }
            if(items.isEmpty()||abort.on)null else json("results" to items).compact()
        } catch(_:Exception){null}
    }

    private fun publicIndex(query:String,abort:Abort):List<Web.Hit>{
        val q=URLEncoder.encode(query,"UTF-8")
        val news=changing.containsMatchIn(query)
        val url=if(news)"https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q="+q
            else "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch="+q
        val r=Http.call(url,headers=mapOf("User-Agent" to "Holon/1.20 (https://github.com/sunkencity999/holon)"),
            timeoutMs=6000,abort=abort,cap=524288)
        if(!r.ok)return emptyList()
        if(!news)return parseJson(r.text())["query"]["search"].arr().orEmpty().map{
            Web.Hit(it["title"].str().orEmpty(),"https://en.wikipedia.org/",Html.plain(it["snippet"].str().orEmpty()))
        }
        return r.text().split("<item>",limit=7).drop(1).take(5).mapNotNull { row ->
            val title=Regex("<title>([^<]+)").find(row)?.groupValues?.get(1)?:return@mapNotNull null
            val source=Regex("""<source url="(https?://[^"]+)"""").find(row)?.groupValues?.get(1)?:"https://news.google.com/"
            val date=Regex("<pubDate>([^<]+)").find(row)?.groupValues?.get(1)?:"unknown"
            Web.Hit(Html.decode(title),source,"Headline only. Published "+date)
        }
    }
}
