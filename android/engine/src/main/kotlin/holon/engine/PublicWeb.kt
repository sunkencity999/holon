package holon.engine

import java.net.InetAddress
import java.net.Proxy
import java.net.URI
import java.net.UnknownHostException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.JsonObject
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request

/** Anonymous GETs for fixed feed endpoints and explicitly subscribed pages.
 * No WebView, cookies, proxy, redirect, script execution or ambient LAN access. */
internal object PublicWeb {
    private val domain=Regex("""(?i)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}""")
    private val watchURL=Regex("""(?i)https://[a-z0-9.-]+(?:/[^?#\s\\]*)?""")
    private const val LIMIT=750000L

    internal fun publicAddress(ip: InetAddress): Boolean {
        if (ip.isAnyLocalAddress || ip.isLoopbackAddress || ip.isLinkLocalAddress ||
            ip.isSiteLocalAddress || ip.isMulticastAddress) return false
        val b=ip.address.map { it.toInt() and 255 }
        if(b.size==16) return b[0] in 32..47 && !(b[0]==32 && (b[1]==2 ||
            (b[1]==1 && (b[2]==0 || (b[2]==13 && b[3]==184)))))
        return b.size==4 && b[0] in 1..223 && !(b[0]==100 && b[1] in 64..127) &&
            !(b[0]==192 && b[1]==0) && !(b[0]==198 && (b[1] in 18..19 || (b[1]==51 && b[2]==100))) &&
            !(b[0]==203 && b[1]==0 && b[2]==113)
    }

    internal val client by lazy {
        OkHttpClient.Builder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .retryOnConnectionFailure(false).callTimeout(6500,TimeUnit.MILLISECONDS)
            .dns(object: Dns {
                override fun lookup(hostname:String):List<InetAddress> {
                    val ips=Dns.SYSTEM.lookup(hostname)
                    if(ips.isEmpty() || !ips.all(::publicAddress))throw UnknownHostException()
                    return ips
                }
            }).build()
    }

    internal data class Document(val code:Int,val mime:String,val body:String)
    private fun get(url:String,abort:Abort):Document {
        require(!abort.on)
        val request=Request.Builder().url(url).header("User-Agent","Holon/1.0").build()
        val call=client.newCall(request)
        val detach=abort.hook { call.cancel() }
        try {
            call.execute().use { r ->
                val source=requireNotNull(r.body).source()
                require(!source.request(LIMIT+1))
                return Document(r.code,r.header("Content-Type").orEmpty().substringBefore(';').trim().lowercase(),source.readUtf8())
            }
        } finally { detach() }
    }

    fun pageURL(url:String):String {
        require(url.length<=512 && watchURL.matches(url))
        val u=URI(url).normalize()
        val host=requireNotNull(u.host).lowercase()
        require(domain.matches(host) && host.substringAfterLast('.') !in listOf("lan","home","internal","local","localhost","arpa"))
        return ("https://"+host+u.rawPath.ifEmpty { "/" }).toHttpUrl().toString()
    }

    internal fun allowed(text:String,url:String):Boolean {
        val path=URI(url).path
        var applies=false
        var rules=false
        for(line in text.lineSequence()){
            val field=line.substringBefore(':').trim().lowercase()
            val value=line.substringAfter(':',"").substringBefore('#').trim()
            when(field){
                "user-agent" -> {
                    if(rules)applies=false
                    applies=applies || value=="*" || value.equals("holon",true)
                    rules=false
                }
                "allow","disallow" -> {
                    rules=true
                    if(applies && field=="disallow" && value.isNotEmpty()){
                        val prefix=value.substringBefore('*').removeSuffix("$").replace("+","%2B")
                        if(path.startsWith(java.net.URLDecoder.decode(prefix,"UTF-8")))return false
                    }
                }
            }
        }
        return true
    }

    fun page(url:String,abort:Abort,readable:Boolean=false,read:(String,Abort)->Document=::get):String {
        val target=pageURL(url)
        val rules=read(URI(target).resolve("/robots.txt").toString(),abort)
        require(rules.code in listOf(404,410) || (rules.code==200 && allowed(rules.body,target)))
        val r=read(target,abort)
        require(r.code==200)
        if(r.mime=="text/plain")return r.body
        require(r.mime=="text/html" && !Html.pending(r.body))
        return if(readable)Html.readable(r.body,target) else Html.watchText(r.body)
    }

    /** One page, kept to read without the network. The same reader as a page
     * watch: public, static, no sign-in, nothing run. */
    fun keep(url:String,abort:Abort,read:(String,Abort)->Document=::get):JsonObject {
        val address=pageURL(url)
        val links=linkedSetOf<String>()
        val text=page(address,abort,true) { target,stop ->
            val doc=read(target,stop)
            if(target==address && doc.mime=="text/html"){
                val href=Regex("""(?i)<a\s[^>]{0,512}?\bhref\s*=\s*["']([^"'<>\s]{1,512})["']""")
                for (match in href.findAll(doc.body)) {
                    if(links.size>=24)break
                    val link=runCatching { pageURL(URI(address).resolve(match.groupValues[1]).toString()) }.getOrNull()
                    if(link!=null && link!=address)links.add(link)
                }
            }
            doc
        }.replace(Regex("[ \\t\\r\\u000b\\u000c\\u00a0]+")," ")
            .replace(Regex(" ?\\n ?"),"\n").replace(Regex("\\n{3,}"),"\n\n").trim().take(48000)
        require(text.isNotEmpty() && !text.contains('\uFFFD'))
        val result=json("url" to address,"text" to text)
        return if(links.isEmpty())result else result.with("links" to links)
    }

    // A feed is read as text. Tags are dropped and entities are read, twice
    // over: a description is usually HTML written inside XML.
    internal fun plain(raw:String):String {
        var s=Regex("(?s)<!\\[CDATA\\[(.*?)]]>").replace(raw) { it.groupValues[1] }
        repeat(2) { s=Html.plain(s) }
        return s
    }
    private fun tag(block:String,vararg names:String):String {
        for(name in names){
            val q=Regex.escape(name)
            val m=Regex("(?is)<$q\\b[^>]*>(.*?)</$q\\s*>").find(block) ?: continue
            val text=plain(m.groupValues[1])
            if(text.isNotEmpty())return text
        }
        return ""
    }
    private fun blocks(xml:String):List<String> =
        Regex("(?is)<(item|entry)\\b[^>]*>(.*?)</\\1\\s*>").findAll(xml).take(10).map { it.groupValues[2] }.toList()

    /** An address a feed names, shown as a link a person may open: HTTPS and a public name. */
    internal fun linked(raw:String?):String {
        val value=plain(raw.orEmpty())
        if(value.length>512 || !Regex("(?i)https://[^\\s<>\"'`\\\\]+").matches(value))return ""
        try {
            val u=URI(value)
            val host=(u.host ?: return "").lowercase()
            if(u.userInfo!=null || u.port!=-1 || !domain.matches(host) ||
                host.substringAfterLast('.') in listOf("lan","home","internal","local","localhost","arpa"))return ""
            return value
        } catch(_:Exception) { return "" }
    }

    fun watch(input:JsonObject,list:List<JsonObject>):JsonObject {
        val url=pageURL(input["url"].str().orEmpty())
        val topic=input["topic"].str().orEmpty().trim()
        require(topic.length<=64 && list.size<6 && list.none { it["url"].str()==url && it["topic"].str()==topic })
        return json("id" to UUID.randomUUID().toString().replace("-",""),"url" to url,"topic" to topic)
    }

    fun compare(w:JsonObject,body:String,at:Long):JsonObject {
        val clean=body.replace(Regex("[\\s\\u00a0]+")," ").trim().take(32000)
        require(clean.isNotEmpty() && !clean.contains('\uFFFD'))
        val topic=w["topic"].str().orEmpty()
        val text=if(topic.isEmpty())clean else clean.split(Regex("(?<=[.!?]) ")).filter { it.contains(topic,true) }.joinToString(" ")
        val next=w.with("text" to text,"at" to at,"ok" to true)
        val old=w["text"].str() ?: return next
        if(old==text)return next
        val start=maxOf(0,old.commonPrefixWith(text).length-64)
        fun clip(s:String)=(if(start>0)"…" else "")+s.drop(start).take(220)+(if(s.length>start+220)"…" else "")
        return next.with("change" to json("at" to at,"before" to clip(old),"after" to clip(text)))
    }

    fun source(key:String):String {
        require(key.length<=600)
        if(key=="hn")return "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=10"
        if(key.matches(Regex("yt:UC[A-Za-z0-9_-]{22}")))return "https://www.youtube.com/feeds/videos.xml?channel_id="+key.drop(3)
        if(key.startsWith("rss:")){
            val url=key.drop(4)
            require(url.length<=512)
            val base=url.substringBefore('?')
            val suffix=url.removePrefix(base)
            require(suffix.isEmpty() || Regex("""(?i)\?(?:format=(?:rss|atom|xml)|feed=(?:rss2?|atom))""").matches(suffix))
            return pageURL(base)+suffix
        }
        require(key.length<=128)
        if(key.matches(Regex("#[a-zA-Z0-9_]{1,50}")))return "https://mastodon.social/api/v1/timelines/tag/"+key.drop(1)+"?limit=10"
        require(key.startsWith("@") && domain.matches(key.drop(1)))
        return "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=10&actor="+key.drop(1)
    }

    fun feed(key:String,read:(String,Abort)->Document=::get):List<JsonObject> {
        val address=source(key)
        val abort=Abort()
        if(key=="hn"){
            val r=read(address,abort)
            require(r.code==200 && r.mime=="application/json")
            val stories=mutableListOf<JsonObject>()
            for(h in requireNotNull(parseJson(r.body)["hits"].arr()).take(10)){
                val id=h["objectID"].text() ?: continue
                val title=plain(h["title"].str().orEmpty())
                if(!id.matches(Regex("[0-9]{1,12}")) || title.isEmpty())continue
                val site=linked(h["url"].str())
                stories+=json("by" to "Hacker News","url" to "https://news.ycombinator.com/item?id=$id",
                    "text" to (title+(if(site.isEmpty())"" else " · "+URI(site).host)).take(900),
                    "date" to h["created_at"].str().orEmpty().take(40))
            }
            return stories
        }
        if(key.startsWith("yt:") || key.startsWith("rss:")){
            val video=key.startsWith("yt:")
            if(!video){
                val rules=read(URI(address).resolve("/robots.txt").toString(),abort)
                require(rules.code in listOf(404,410) || (rules.code==200 && allowed(rules.body,address)))
            }
            val r=read(address,abort)
            require(r.code==200 && Regex("xml|rss|atom").containsMatchIn(r.mime))
            val host=URI(address).host.orEmpty()
            val found=mutableListOf<JsonObject>()
            for(block in blocks(r.body)){
                val title=tag(block,"title")
                val date=tag(block,"pubDate","published","updated","dc:date").take(40)
                if(video){
                    val id=tag(block,"yt:videoId")
                    if(id.matches(Regex("[A-Za-z0-9_-]{11}")) && title.isNotEmpty())
                        found+=json("by" to tag(block,"name").ifEmpty { "YouTube" }.take(128),
                            "url" to "https://www.youtube.com/watch?v=$id","text" to title.take(900),"date" to date)
                    continue
                }
                val links=Regex("(?i)<link\\b([^>]*)>").findAll(block).map { it.groupValues[1] }.toList()
                val atom=links.firstOrNull { Regex("\\bhref\\s*=").containsMatchIn(it) &&
                    (!Regex("\\brel\\s*=").containsMatchIn(it) || Regex("\\brel\\s*=\\s*[\"']alternate[\"']").containsMatchIn(it)) }
                val url=linked(if(atom!=null)Regex("\\bhref\\s*=\\s*[\"']([^\"']+)[\"']").find(atom)?.groupValues?.get(1) else tag(block,"link"))
                val body=tag(block,"description","summary","content","content:encoded")
                if(url.isNotEmpty() && title.isNotEmpty())
                    found+=json("by" to host,"url" to url,
                        "text" to (title+(if(body.isNotEmpty() && body!=title)"\n"+body else "")).take(900),"date" to date)
            }
            return found
        }
        val r=read(address,abort)
        require(r.code==200 && r.mime=="application/json")
        val data=parseJson(r.body)
        val blue=key.startsWith("@")
        val entries=requireNotNull((if(blue)data["feed"] else data).arr())
        val posts=mutableListOf<JsonObject>()
        for(row in entries.take(10)){
            if(blue){
                val p=row["post"]
                val handle=p["author"]["handle"].str() ?: continue
                val id=p["uri"].str()?.substringAfterLast('/') ?: continue
                val text=p["record"]["text"].str()?.takeIf { it.isNotBlank() } ?: continue
                if(!domain.matches(handle)||!id.matches(Regex("[a-zA-Z0-9_-]{1,64}"))||
                    !p["labels"].arr().isNullOrEmpty()||!p["author"]["labels"].arr().isNullOrEmpty())continue
                posts+=json("by" to "@$handle","url" to "https://bsky.app/profile/$handle/post/$id","text" to text.take(900),
                    "date" to p["record"]["createdAt"].str().orEmpty().take(40))
            }else{
                val id=row["id"].str()?.takeIf { it.matches(Regex("[0-9]{1,30}")) } ?: continue
                if(row["visibility"].str()!="public"||row["sensitive"].bool()==true||
                    !row["spoiler_text"].str().isNullOrEmpty()||row["reblog"].obj()!=null)continue
                val text=Html.plain(row["content"].str().orEmpty().take(12000)).take(900)
                if(text.isNotBlank())posts+=json("by" to "@"+row["account"]["acct"].str().orEmpty().take(128),
                    "url" to "https://mastodon.social/web/statuses/$id","text" to text,
                    "date" to row["created_at"].str().orEmpty().take(40))
            }
        }
        return posts
    }
}

// A reviewed, same-origin attachment has a separate client call. A redirect
// never receives the credential. The anonymous reader remains cookie-free.
object WebFile {
    const val MAX=25*1024*1024
    fun digest(file:java.io.File): String {
        require(file.isFile && file.length() in 1L..MAX.toLong())
        val hash=java.security.MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer=ByteArray(32768)
            while(true){
                val n=input.read(buffer)
                if(n<0)break
                hash.update(buffer,0,n)
            }
        }
        return hash.digest().joinToString(""){"%02x".format(it)}
    }
    fun fetch(workspace:Workspace,origin:String,url:String,name:String,cookie:String?,stop:Abort):JsonObject {
        val dest=url.toHttpUrl()
        require(dest.isHttps && dest.port==443 && dest.host==origin && dest.username.isEmpty() && dest.password.isEmpty())
        val request=Request.Builder().url(dest)
        if(!cookie.isNullOrEmpty())request.header("Cookie",cookie)
        val call=PublicWeb.client.newCall(request.build())
        call.timeout().timeout(45,TimeUnit.SECONDS)
        val detach=stop.hook { call.cancel() }
        val folder=workspace.resolve("Downloads/"+UUID.randomUUID())
        require(folder.mkdirs())
        val filename=name.replace(Regex("""[^A-Za-z0-9._ -]"""),"_").trim(' ','.').take(120).ifBlank{"Document"}
        val file=java.io.File(folder,filename)
        try {
            call.execute().use { r->
                require(r.code==200 && r.header("Content-Type")?.substringBefore(';')?.lowercase()!="text/html")
                val body=requireNotNull(r.body)
                require(body.contentLength()<=MAX)
                val hash=java.security.MessageDigest.getInstance("SHA-256")
                file.outputStream().use { output->
                    val buffer=ByteArray(32768)
                    val input=body.byteStream()
                    var size=0
                    while(true){
                        val n=input.read(buffer)
                        if(n<0)break
                        size+=n
                        require(size<=MAX && !stop.on)
                        output.write(buffer,0,n)
                        hash.update(buffer,0,n)
                    }
                    require(size>0 && (body.contentLength()<0 || size.toLong()==body.contentLength()))
                    output.fd.sync()
                }
                val digest=hash.digest().joinToString(""){"%02x".format(it)}
                require(digest(file)==digest && !stop.on)
                return json("path" to workspace.name(file),"name" to filename,"size" to file.length(),"sha256" to digest)
            }
        }catch(e:Exception){file.delete();folder.delete();throw e}
        finally{detach()}
    }
}
