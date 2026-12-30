package holon.engine

import kotlinx.serialization.json.JsonObject
import java.io.File
import java.net.URL
import java.security.MessageDigest
import kotlin.math.roundToInt

/** A request's policy, independent of the saved connection and its secrets. */
class Inference(val temperature:Double?=null, val effort:String?=null, val think:Boolean?=null,
                val budget:Int?=null,val template:Boolean?=null) {
    var rejected:String?=null
    val control get()=when {
        rejected=="reasoning"->null
        budget!=null->"budget"
        template!=null->"template"
        effort!=null->"effort"
        think!=null->"think"
        else->null
    }
    fun reject(detail:String):Boolean {
        if(rejected!=null)return false
        fun mentions(name:String)=Regex("""(?i)\b($name)\b""").containsMatchIn(detail)
        rejected=when {
            (budget!=null&&mentions("reasoning_budget_tokens")) ||
            (template!=null&&mentions("chat_template_kwargs|enable_thinking")) ||
            (effort!=null&&mentions("reasoning_effort")) || (think!=null&&mentions("think"))->"reasoning"
            temperature!=null&&mentions("temperature")->"sampling"
            else->return false
        }
        return true
    }
}

// Same policy and private, bounded statistics as holon-mind.cjs.
class Adaptive(private val dir:File) {
    companion object {
        val temperatures=linkedMapOf("control" to .15,"tools" to .30,"code" to .35,"research" to .45,
            "reflection" to .50,"chat" to .65,"creative" to .80)
        val defaults=json("mode" to "auto","adaptive" to true,"tracking" to true,"metered" to false,"temperatures" to temperatures,
            "budgets" to Cognition.targets,"adapter" to "auto")
        fun classify(text:String,mode:String):String {
            val t=text.take(4000)
            fun has(words:String)=Regex("""(?i)\b($words)\b""").containsMatchIn(t)
            return when {
                mode=="step" || has("click|tap|swipe|scroll|computer use|control|press|screen|navigate|open (?:the |my )?(?:app|browser)") -> "control"
                has("debug|code|refactor|implement|bug|repair|fix|compile|unit test|patch") -> "code"
                has("research|compare|investigate|evidence|sources?|analyze|analyse|look up|verify") -> "research"
                has("reflect|reflection|retrospective|review your|follow up") -> "reflection"
                has("poem|creative|story|brainstorm|fiction|lyrics|imagine") -> "creative"
                has("search|find|check|send|save|run|download|schedule|set|remind|open|list|use|read|tool") -> "tools"
                else -> "chat"
            }
        }
        fun host(cfg:MindConfig)=runCatching { URL(cfg.baseUrl).host.lowercase().trim('[',']').trimEnd('.') }.getOrDefault("")
        fun local(cfg:MindConfig):Boolean {
            if(cfg.type=="local")return true
            if(cfg.type !in listOf("openai","ollama"))return false
            val h=host(cfg)
            return h.isNotEmpty() && (h=="::1" || ('.' !in h && ':' !in h) ||
                listOf(".lan",".local",".internal",".localhost",".home.arpa",".ts.net").any { h.endsWith(it) } ||
                Regex("""^f[cd][a-f0-9]{2}:""").containsMatchIn(h) ||
                (Regex("""\d{1,3}(\.\d{1,3}){3}""").matches(h) &&
                 Regex("""^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.""").containsMatchIn(h)))
        }
        fun restricted(cfg:MindConfig)=Regex("""(?i)^(o[134]|gpt-5)(?:[.\-]|$)""").containsMatchIn(cfg.model)
        fun id(cfg:MindConfig):String = MessageDigest.getInstance("SHA-256")
            .digest(listOf(cfg.type,cfg.baseUrl,cfg.model,cfg.apiVersion).joinToString("\u0000").toByteArray())
            .joinToString("") { "%02x".format(it) }
    }
    private fun policy(s:JsonObject):JsonObject {
        require(s["mode"].str() in listOf("auto","fast","deliberate","deep","default"))
        val adapter=s["adapter"].str()?:"auto"
        require(adapter in Cognition.adapters)
        val values=temperatures.keys.associateWith {
            val n=requireNotNull(s["temperatures"][it].num())
            require(n in 0.0..2.0)
            (n*100).roundToInt()/100.0
        }
        return json("mode" to s["mode"],"adaptive" to requireNotNull(s["adaptive"].bool()),
            "tracking" to requireNotNull(s["tracking"].bool()),"metered" to (s["metered"].bool()==true),"temperatures" to values,
            "budgets" to Cognition.budgets(s),"adapter" to adapter)
    }
    private fun file(cfg:MindConfig)=File(dir,"holon-mind-"+id(cfg)+".json")
    private val initial=json("version" to 1,"rev" to 0,"policy" to defaults,"rows" to emptyList<Int>(),"caps" to json())
    private fun read(cfg:MindConfig):JsonObject {
        val f=file(cfg)
        if(!f.exists())return initial
        val s=Files.readJson(f)
        require(s["version"].int()==1 && s["rev"].int()!=null && s["rows"].arr()!=null)
        return s.with("policy" to policy(requireNotNull(s["policy"].obj())))
    }
    private fun save(cfg:MindConfig,s:JsonObject)=Files.writeText(file(cfg),s.compact())
    @Synchronized fun remember(cfg:MindConfig,found:MindStatus):MindStatus {
        val s=runCatching { read(cfg) }.getOrElse { return found }
        val live=found.context.takeIf { found.contextFrom=="server" && it in 512..16_777_216 }
        val seen=live ?: s["seen"].int()
        var next=s
        if(live!=null)next=next.with("seen" to live)
        if(found.capabilities!=null && found.capabilities!=s["caps"])
            next=next.with("caps" to found.capabilities,"checked" to found.at)
        if(next!=s)runCatching { save(cfg,next) }
        if(seen==null)return found
        // Android's on-device loader rounds its requested size to a supported
        // window. Its live reading is authoritative even when rounded up.
        val max=if(cfg.type=="local" && live!=null)live else cfg.context?.let { minOf(it,seen) } ?: seen
        return found.copy(context=max,contextFrom=when { max<seen -> "settings";live!=null -> "server";else -> "remembered" })
    }
    private fun support(cfg:MindConfig,s:JsonObject):JsonObject {
        val ok=s["rejected"].bool()!=true
        val caps=s["caps"]
        val reasoning=Cognition.adapter(cfg,s)
        return json("local" to local(cfg),"metered" to (!local(cfg) || s["policy"]["metered"].bool()==true),
            "sampling" to (ok && cfg.type!="anthropic" && !restricted(cfg) && caps["sampling"].bool()!=false),
            "reasoning" to reasoning)
    }
    @Synchronized private fun record(cfg:MindConfig,rev:Int,row:JsonObject,rejected:String?=null) {
        runCatching {
            var s=read(cfg)
            if(s["rev"].int()!=rev)return
            if(rejected=="sampling")s=s.with("rejected" to true)
            if(rejected=="reasoning")s=s.with("rejectedReason" to true)
            if(s["policy"]["tracking"].bool()==true && row["missed"].bool()==true &&
                s["rows"].arr().orEmpty().filter{it["tested"].bool()==true && it["control"]==row["control"] && it["rev"].int()==rev}
                    .takeLast(2).count{it["missed"].bool()==true}==2)s=s.with("ignored" to true)
            if(s["policy"]["tracking"].bool()==true)s=s.with("rows" to (s["rows"].arr().orEmpty()+row).takeLast(80))
            if(rejected!=null || s["policy"]["tracking"].bool()==true)save(cfg,s)
        }
    }
    fun tool(cfg:MindConfig,name:String,ok:Boolean,rev:Int,category:String?=null) {
        val family=when {
            Regex("^(screen|computer|web_pilot|browser)").containsMatchIn(name)->"control"
            Regex("^(web_|search|gdrive|inspect_image$)").containsMatchIn(name)->"web"
            Regex("^(file_|read_file|write_file|shell)").containsMatchIn(name)->"files"
            else->"other"
        }
        record(cfg,rev,json("family" to family,"category" to category,"ok" to ok))
    }
    @Synchronized fun snapshot(cfg:MindConfig)=runCatching { read(cfg) }.getOrDefault(initial)

    fun ask(cfg:MindConfig,key:String?,system:String,messages:List<Msg>,tools:List<ToolSpec>,sink:Sink,
            abort:Abort,base:String?,task:String,format:JsonObject?=null,state:JsonObject=snapshot(cfg),room:Int?=null,progress:Progress=Progress()):Turn {
        val cap=support(cfg,state)
        val plan=Cognition.plan(cfg,state,cap,task,progress)
        progress.phase(plan.stage)
        val options=plan.options
        val instructions=if(plan.guide.isEmpty())system else system+"\nReasoning preference. "+plan.guide
        val limit=cfg.maxTokens ?: if(cap["metered"].bool()==true)4096 else 65536
        if(room!=null && room<1)throw MindError("No room for a reply. Shorten the input or start a new conversation.",true)
        val available=room?.let{ if(plan.guide.isEmpty() || it<256)it else it-estimate(plan.guide)-12 }
        val wire=MindConfig(cfg.type,cfg.baseUrl,cfg.model,cfg.apiVersion,cfg.context,minOf(limit,available ?: limit))
        val start=System.nanoTime()
        var first:Long?=null
        var hidden=0
        var prolonged=false
        var repeated=false
        val repetition=Repetition()
        val measured=object:Sink {
            override fun text(piece:String){if(first==null)first=(System.nanoTime()-start)/1_000_000;sink.text(piece)}
            override fun thinking(piece:String){
                hidden+=piece.length
                if(first==null&&!repeated&&repetition.accept(piece)){
                    repeated=true
                    progress.phase("reconsider")
                }
                if(first==null&&!prolonged&&!repeated && (hidden>maxOf(2048,plan.budget*8)||System.nanoTime()-start>8_000_000_000L)){
                    prolonged=true
                    progress.phase("deep")
                }
                sink.thinking(piece)
            }
        }
        val turn=Minds.ask(wire,key,if(room!=null&&room<256)system else instructions,messages,tools,measured,abort,base,format,options)
        if(!abort.on){
            if(first==null && turn.calls.isNotEmpty())first=(System.nanoTime()-start)/1_000_000
            val thought=turn.reasoningTokens ?: ((hidden+3)/4)
            val total=maxOf(thought,turn.outTokens ?: (thought+(turn.text.length+3)/4))
            val visible=if(turn.outTokens!=null)total-thought else
                (turn.text.length+turn.calls.sumOf{it.name.length+it.args.compact().length}+3)/4
            val missed=turn.reasoningTokens!=null && when(options.control){
                "budget"->thought>plan.budget+32
                "think"->options.think==false&&thought>32
                "template"->options.template==false&&thought>32
                "effort"->options.effort=="none"&&thought>32
                else->false
            }
            progress.repeated=repeated
            if(prolonged)progress.stalled=true
            record(cfg,state["rev"].int()!!,json("task" to task,"first" to first,"speed" to turn.tokS?.takeIf { it.isFinite() },
                "thought" to thought,"total" to (thought+visible),"visible" to visible,"estimated" to (turn.reasoningTokens==null||turn.outTokens==null),
                "stage" to plan.stage,"category" to plan.category,"budget" to plan.budget,"control" to (options.control?:"guide"),
                "repeated" to repeated,"rev" to state["rev"],"tested" to (turn.reasoningTokens!=null),"missed" to missed,"cut" to (turn.stop=="length"),
                "temperature" to options.temperature?.takeUnless{options.rejected=="sampling"},"reasoning" to plan.reasoning),options.rejected)
        }
        return turn
    }
    private fun summarize(rows:List<kotlinx.serialization.json.JsonElement>):JsonObject {
        val requests=rows.filter { it["task"]!=null }
        val tools=rows.filter { it["family"]!=null }
        fun avg(key:String)=requests.mapNotNull { it[key].num() }.takeIf { it.isNotEmpty() }?.average()?.roundToInt()
        val total=requests.sumOf { it["total"].long() ?: 0L }
        val thinking=if(total>0)(requests.sumOf { it["thought"].long() ?: 0L }*100.0/total).roundToInt() else null
        val cut=requests.count { it["cut"].bool()==true }
        val first=avg("first")
        return json("thought" to requests.sumOf{it["thought"].long()?:0L},"visible" to requests.sumOf{it["visible"].long()?:0L},
            "repeats" to requests.count{it["repeated"].bool()==true},"unknownVisible" to requests.any{it["visible"]==null},"corrections" to requests.count{it["stage"].str()=="reconsider"},
            "requests" to requests.size,"first" to first,"speed" to avg("speed"),"calls" to tools.size,
            "succeeded" to tools.count { it["ok"].bool()==true },"thinking" to thinking,
            "estimated" to requests.any { it["estimated"].bool()==true },"truncated" to cut,"last" to requests.lastOrNull())
    }
    private fun review(s:JsonObject,cap:JsonObject):JsonObject {
        val rows=s["rows"].arr().orEmpty()
        val tools=rows.filter{it["family"]!=null}
        val groups=Cognition.targets.keys.mapNotNull { category->
            val summary=summarize(rows.filter{(it["category"].str()?:it["task"].str())==category})
            if(summary["requests"].int()==0)null else summary.with("category" to category)
        }
        val stats=summarize(rows).with("groups" to groups)
        val issues=mutableListOf<String>()
        var proposal:JsonObject?=null
        val p=s["policy"]
        for(family in listOf("control","web","files","other")){
            val calls=tools.filter { it["family"].str()==family }
            val n=calls.count { it["ok"].bool()!=true }
            if(n<3 || n*3<calls.size)continue
            issues.add("Mind · $n of "+calls.size+" $family tool calls failed. Check access and arguments.")
            val task=if(family=="control")"control" else "tools"
            val v=p["temperatures"][task].num() ?: 0.0
            if(proposal==null && p["adaptive"].bool()==true && cap["sampling"].bool()==true && v>.05)
                proposal=json("task" to task,"value" to maxOf(.05,((v-.10)*100).roundToInt()/100.0))
        }
        for(g in groups){
            val k=g["category"].str()!!
            val target=p["budgets"][k].int()?:Cognition.targets.getValue(k)
            val n=g["requests"].int()!!
            if(n<5||target<=0||g["truncated"].int()!=0||g["repeats"].int()!=0||g["corrections"].int()!=0||g["calls"]!=g["succeeded"])continue
            val costly=rows.count{ r-> val thought=r["thought"].long()?:0L
                (r["category"].str()?:r["task"].str())==k && (r["first"].long()?:0L)>=1500 &&
                    thought>=maxOf(256,target)&&thought*2>=(r["total"].long()?:0L) }
            if(costly*5>=n*3){
                issues.add("Mind · Repeated slow responses with high reasoning use for $k. Review this task in Mind.")
                if(proposal==null&&p["mode"].str()=="auto")proposal=json("category" to k,"budget" to target/2)
                break
            }
        }
        if(stats["repeats"].int()!!>=2)issues.add("Mind · Repeated planning detected on multiple requests. Check the model and tool results.")
        if(stats["truncated"].int()!!>=2)issues.add("Mind · Multiple replies hit their output limit. Check context and answer limits.")
        if(stats["requests"].int()!!>=5 && (stats["first"].int()?:0)>=8000)issues.add("Mind · Slow first response. Check model load, context size and network.")
        return json("stats" to stats,"issues" to issues,"proposal" to proposal.takeIf { s["trial"]==null })
    }
    fun summary(cfg:MindConfig):String {
        val s=snapshot(cfg)
        val cap=support(cfg,s)
        val sampling=if(cap["sampling"].bool()==true && s["policy"]["adaptive"].bool()==true)"adaptive" else "model default"
        val mode=s["policy"]["mode"].str()+if(cap["reasoning"].str()==null)" (guidance only)" else ""
        return "Home > Mind · sampling $sampling · reasoning $mode. Heartbeat can suggest a reversible trial for the person to review."
    }
    @Synchronized fun issues(cfg:MindConfig):List<String> = runCatching {
        val s=read(cfg)
        review(s,support(cfg,s))["issues"].arr().orEmpty().mapNotNull { it.str() }
    }.getOrDefault(emptyList())
    @Synchronized fun handle(cfg:MindConfig,status:MindStatus,msg:JsonObject):JsonObject {
        var s=read(cfg)
        val op=msg["op"].str()
        if(op!="get" && op!="probe"){
            val rev=s["rev"].int()!!
            require(msg["id"].str()==id(cfg) && msg["rev"].int()==rev)
            val trial=s["trial"].obj()
            when(op){
                "save" -> {
                    require(trial==null)
                    val next=policy(msg["policy"].obj()!!)
                    if(next["adapter"]!=s["policy"]["adapter"])s=s.with("rejectedReason" to Skip,"ignored" to Skip)
                    s=s.with("policy" to next,"rows" to emptyList<Int>())
                }
                "clear" -> {
                    s=s.with("rows" to emptyList<Int>())
                    if(trial!=null)s=s.with("trial" to trial.with("baseline" to review(initial,support(cfg,initial))["stats"]))
                }
                "apply" -> {
                    val result=review(s,support(cfg,s))
                    val prop=requireNotNull(result["proposal"].obj())
                    require(prop==msg["proposal"])
                    val p=s["policy"].obj()!!
                    val next=if(prop["category"]!=null)p.with("budgets" to p["budgets"].obj()!!.with(prop["category"].str()!! to prop["budget"]))
                        else if(prop["mode"]!=null)p.with("mode" to prop["mode"]) else
                        p.with("temperatures" to p["temperatures"].obj()!!.with(prop["task"].str()!! to prop["value"]))
                    s=s.with("trial" to json("before" to p,"baseline" to result["stats"],"category" to (prop["category"]?:prop["task"])),"policy" to policy(next),"rows" to emptyList<Int>())
                }
                "keep","restore" -> {
                    require(trial!=null)
                    if(op=="restore")s=s.with("policy" to policy(trial["before"].obj()!!),"rows" to emptyList<Int>())
                    s=s.with("trial" to Skip)
                }
                "retry" -> s=s.with("rejected" to Skip,"rejectedReason" to Skip,"ignored" to Skip)
                else -> error("Unknown Mind operation")
            }
            s=s.with("rev" to rev+1)
            save(cfg,s)
        }
        val cap=support(cfg,s)
        return review(s,cap).with("id" to id(cfg),"rev" to s["rev"],"policy" to s["policy"],
            "model" to cfg.model,"type" to cfg.type,"trial" to s["trial"],"support" to cap,
            "context" to json("tokens" to status.context,"source" to status.contextFrom),"limit" to cfg.maxTokens,
            "caps" to s["caps"],"checked" to s["checked"],"rejected" to s["rejected"],
            "rejectedReason" to s["rejectedReason"],"ignored" to s["ignored"])
    }
}
