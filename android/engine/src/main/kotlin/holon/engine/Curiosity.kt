package holon.engine

import java.security.MessageDigest
import java.util.concurrent.Executors
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** All web destinations are compiled into the app. A model can cite an input
 * by ID, never supply a URL. Historical comparisons stay in local deck state. */
internal object Curiosity {
    private val config by lazy { requireNotNull(parseJson(requireNotNull(PageFiles.text("holon-curiosity.json"))).obj()) }
    val feeds get() = requireNotNull(config["feeds"].obj())
    val prompt get() = config["instructions"].arr().orEmpty().joinToString("\n") { it.str().orEmpty() }
    val format get() = requireNotNull(config["format"].obj())

    private fun digest(s:String):String {
        val norm=s.lowercase().replace(Regex("""[^\p{L}\p{N}]+""")," ").trim()
        return MessageDigest.getInstance("SHA-256").digest(norm.toByteArray()).take(12)
            .joinToString("") { ((it.toInt() and 255)+256).toString(16).substring(1) }
    }
    private fun line(s:String)=s.take(4000).replace(Regex("""<[^>]{0,600}>|&(?:\w+|#\d+);|https?://\S+""")," ")
        .replace(Regex("""\s+""")," ").trim()
    private val unsafe=Regex("""(?i)[\r\n<>]|https?:|www\.|\S+@\S+|\[redacted\]|sk-|github_pat_|gh[pousr]_|[A-Za-z0-9_+=/-]{36,}""")
    private fun safe(s:String,n:Int)=s.trim().length>=4 && s.length<=n && !unsafe.containsMatchIn(s)
    private val stop="this that from have with your will then there what about these when their than they been were would into some more could only which".split(" ").toSet()
    private fun terms(s:String)=Regex("""[\p{L}\p{N}]{4,}""").findAll(s.lowercase()).map { it.value }.filterNot { it in stop }.toSet()

    fun get(source:String,abort:Abort):String {
        val res=Http.call(requireNotNull(feeds[source].str()),headers=mapOf("User-Agent" to "Holon-Heartbeat","Accept" to "application/json"),
            abort=abort,timeoutMs=if(source=="corrections")26000 else 10000,cap=1000001)
        require(res.ok && res.body.size<=1000000)
        return res.text()
    }

    fun records(source:String,data:JsonElement?):List<JsonObject> {
        val items=when(source){
            "archive" -> data
            "corrections" -> data["message"]["items"]
            "builds" -> data["hits"]
            else -> data
        }
        return items.arr().orEmpty().mapNotNull { r ->
            fun row(thread:Int,title:String?,detail:String?,date:String?,url:String):JsonObject? {
                val head=line(title.orEmpty()).take(190)
                if(head.length<6)return null
                val text=(head+" "+line(detail.orEmpty())).trim().take(430)
                return json("thread" to thread,"source" to source,"text" to text,"date" to date.orEmpty().take(10),"url" to url)
            }
            when(source){
                "archive" -> {
                    val id=r["id"].long()?.takeIf { it>0 } ?: return@mapNotNull null
                    row(1,r["title"]["rendered"].str(),r["excerpt"]["rendered"].str(),r["date"].str(),"https://declassification.blogs.archives.gov/?p=$id")
                }
                "corrections" -> {
                    val doi=r["DOI"].str()?.takeIf { Regex("""10\.\d{4,9}/[A-Za-z0-9._/:()-]+""").matches(it) } ?: return@mapNotNull null
                    val u=r["update-to"].arr()?.firstOrNull() ?: return@mapNotNull null
                    row(1,r["title"].arr()?.firstOrNull().str(),"Crossref "+u["type"].str()+" notice for "+u["DOI"].str().orEmpty(),
                        r["created"]["date-time"].str(),"https://doi.org/$doi")
                }
                "builds" -> {
                    val id=r["objectID"].str()?.takeIf { Regex("""\d{1,16}""").matches(it) } ?: return@mapNotNull null
                    row(2,r["title"].str(),r["story_text"].str(),r["created_at"].str(),"https://news.ycombinator.com/item?id=$id")
                }
                "papers" -> {
                    val id=r["paper"]["id"].str()?.takeIf { Regex("""\d{4}\.\d{4,6}""").matches(it) } ?: return@mapNotNull null
                    row(3,r["title"].str(),r["summary"].str(),r["publishedAt"].str(),"https://arxiv.org/abs/$id")
                }
                else -> {
                    if(r["draft"].bool()==true)return@mapNotNull null
                    val tag=r["tag_name"].str()?.takeIf { Regex("""[A-Za-z0-9][\w.+-]{0,79}""").matches(it) } ?: return@mapNotNull null
                    val repo=feeds[source].str()?.substringAfter("/repos/")?.substringBefore("/releases") ?: return@mapNotNull null
                    row(3,"$repo $tag"+(if(r["prerelease"].bool()==true)" preview" else ""),r["body"].str(),
                        r["published_at"].str(),"https://github.com/$repo/releases/tag/$tag")
                }
            }
        }
    }

    fun scan(previous:JsonObject,at:Long,notes:String,body:List<String>,abort:Abort,
             fetch:(String,Abort)->String,judge:(String,Abort)->String):JsonObject {
        val journal=previous["journal"].arr().orEmpty().mapNotNull { it.obj() }.toMutableList()
        val watch=previous["watch"].arr().orEmpty().mapNotNull { it.obj() }.toMutableList()
        val seen=previous["seen"].arr().orEmpty().mapNotNull { it.str() }.toMutableSet()
        val baseline=previous["baseline"].arr().orEmpty().mapNotNull { it.str() }.toMutableSet()
        val context=terms(notes+" "+watch.joinToString(" "){it["topic"].str().orEmpty()})
        val available=mutableListOf<String>()
        val sources=linkedMapOf<String,JsonObject>()
        val ids=mutableSetOf<String>()
        val pool=Executors.newFixedThreadPool(4) { r->Thread(r,"holon-reads").apply { isDaemon=true } }
        try {
            val requests=feeds.keys.associateWith { source-> pool.submit<List<JsonObject>> {
                if(abort.on)emptyList() else runCatching { records(source,parseJson(fetch(source,abort))) }.getOrDefault(emptyList())
            } }
            for((source,future) in requests){
                val rows=future.get()
                if(rows.isEmpty())continue
                available+=source
                val first=baseline.add(source)
                val candidates=mutableListOf<JsonObject>()
                for(r in rows){
                    val key=digest(r["text"].str().orEmpty())
                    if(key in seen||!ids.add(key))continue
                    if(first)seen+=key else candidates+=r.with("key" to key)
                }
                candidates.sortedByDescending { terms(it["text"].str().orEmpty()).intersect(context).size }
                    .take(if(source=="builds")8 else 3).forEach { sources["P"+(sources.size+1)]=it }
            }
        }finally{pool.shutdownNow()}
        check(!abort.on)
        var n=0
        for(row in notes.lines()){
            val role=row.substringBefore(": ")
            if(role !in listOf("assistant","user","Memory"))continue
            val text=row.substringAfter(": ","")
            val key=digest(text)
            if(text.isBlank()||key in seen||!ids.add(key))continue
            sources[(if(role=="assistant")"A" else "D")+(++n)]=json("text" to text,"key" to key,"source" to role)
        }
        val base=previous.with("at" to at,"available" to available,"baseline" to baseline,"seen" to seen,"reason" to Skip)
        if(sources.isEmpty())return base.with("status" to if(available.isEmpty())"unavailable" else "quiet")
        val interests=terms(sources.values.joinToString(" ") { it["text"].str().orEmpty() })
        val known=watch+journal.map { json("topic" to it["quote"],"text" to (it["quote"].str()+" — "+it["change"].str()),"at" to it["at"],"url" to it["url"]) }
        known.asReversed().sortedByDescending { terms(it["topic"].str().orEmpty()).intersect(interests).size }
            .take(14).forEachIndexed { i,r -> sources["K"+(i+1)]=r }
        val input=json("body" to body,"records" to sources.mapValues { it.value.with("key" to Skip,"url" to Skip) })
        val attempt=runCatching { parseJson(judge(input.compact(),abort).trim().removePrefix("```json")
            .removePrefix("```").removeSuffix("```").trim()).obj() }
        val answer=attempt.getOrNull()
        val items=answer["items"].arr() ?: return base.with("status" to "unavailable",
            "reason" to if(attempt.exceptionOrNull()?.message=="limit")"limit" else "model")
        val used=mutableSetOf<String>()
        var count=0
        for(r in items.take(8)){
            val thread=r["thread"].int() ?: continue
            val id=r["id"].str() ?: continue
            val src=sources[id] ?: continue
            if(thread !in 1..5 || id.startsWith("K") || id in used || thread.toString() in used)continue
            val quote=r["quote"].str() ?: continue
            val change=r["change"].str() ?: continue
            val why=r["why"].str() ?: continue
            if(!safe(quote,180)||quote.length<12||!src["text"].str().orEmpty().contains(quote)||!safe(change,320)||!safe(why,320))continue
            val past=r["prior"].str()?.takeIf { it.startsWith("K") }?.let { sources[it] }
            when(thread){
                5 -> if(!id.startsWith("A"))continue
                4 -> if(past==null||id.startsWith("A"))continue
                else -> if(src["thread"].int()!=thread)continue
            }
            if(journal.any { it["key"]==src["key"]||digest(it["quote"].str().orEmpty())==digest(quote)||
                        digest(it["change"].str().orEmpty())==digest(change) })continue
            val before=if(thread==4)json("text" to past["text"],"at" to past["at"],"url" to past["url"]) else Skip
            journal+=json("thread" to thread,"at" to at,"quote" to quote,"change" to change,"why" to why,"before" to before,
                "source" to src["source"],"key" to src["key"],"date" to src["date"],"url" to src["url"])
            used+=id;used+=thread.toString()
            if(++count==3)break
        }
        for(v in answer["watch"].arr().orEmpty().take(3)){
            val topic=v.str() ?: continue
            if(!safe(topic,70)||watch.any { digest(it["topic"].str().orEmpty())==digest(topic) })continue
            val match=sources.entries.firstOrNull { (id,r)->id.first() in "DA" && r["text"].str().orEmpty().contains(topic) } ?: continue
            watch+=json("topic" to topic,"text" to match.value["text"],"at" to at)
        }
        // Lower-ranked rows in the same snapshot are not new tomorrow.
        seen+=ids
        return base.with("journal" to journal,"watch" to watch,"seen" to seen,"status" to if(count>0)"new" else "quiet")
    }

    fun summary(s:JsonObject?):Any {
        if(s==null)return Skip
        val items=s["journal"].arr().orEmpty()
        return json("threads" to config["threads"],"at" to s["at"],"status" to s["status"],"reason" to s["reason"],"count" to items.size,
            "watch" to s["watch"].arr().orEmpty().size,"feeds" to feeds.size,"available" to s["available"].arr().orEmpty().size,
            "items" to items.takeLast(12).asReversed())
    }
}
