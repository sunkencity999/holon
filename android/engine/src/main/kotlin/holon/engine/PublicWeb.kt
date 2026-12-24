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

    private val client by lazy {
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

    fun page(url:String,abort:Abort,read:(String,Abort)->Document=::get):String {
        val target=pageURL(url)
        val rules=read(URI(target).resolve("/robots.txt").toString(),abort)
        require(rules.code in listOf(404,410) || (rules.code==200 && allowed(rules.body,target)))
        val r=read(target,abort)
        require(r.code==200)
        if(r.mime=="text/plain")return r.body
        require(r.mime=="text/html" && !Html.pending(r.body))
        return Html.watchText(r.body)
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
        require(key.length<=128)
        if(key.matches(Regex("#[a-zA-Z0-9_]{1,50}")))return "https://mastodon.social/api/v1/timelines/tag/"+key.drop(1)+"?limit=10"
        require(key.startsWith("@") && domain.matches(key.drop(1)))
        return "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=10&actor="+key.drop(1)
    }

    fun feed(key:String,read:(String,Abort)->Document=::get):List<JsonObject> {
        val r=read(source(key),Abort())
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
