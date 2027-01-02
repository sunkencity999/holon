package holon.engine

import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest

/** Per-turn evidence only. Identifiers never go to the model or disk. */
class Progress(text:String="",val phase:(String)->Unit={}) {
    val skill:Boolean
    val greeting:Boolean
    val multi:Boolean
    init {
        val initial=text.trim().take(4000)
        skill=initial.startsWith("Use learned skill · ",true)
        greeting=Regex("""(?i)(hi|hey|hello|thanks|thank you|ok|okay|got it|good (morning|evening))[.! ]*""").matches(initial)
        multi=Regex("""(?i)\b(then|after that|multi-step|step by step|plan and)\b""").containsMatchIn(initial)
    }
    var calls=0
    var failed=false
    var repeated=false
    var stalled=false
    var blocks=0
    val finishOnly get()=blocks>=2
    private val clockRequests=mutableSetOf<String>()
    private fun clockKey(call:ToolCall):String?=when(call.name){
        "set_timer" -> call.args["seconds"].int()?.let{"timer-$it"}
        "set_alarm" -> call.args["time"].str()?.trim()?.replace(Regex("[h.]"),":")?.padStart(5,'0')?.let{"alarm-$it"}
        else -> null
    }
    fun handedOff(call:ToolCall)=clockKey(call)?.let { it in clockRequests }==true
    private val failures=mutableMapOf<String,Int>()
    private val observations=mutableMapOf<String,Pair<String,Int>>()
    private fun digest(value:String)=MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString(""){"%02x".format(it)}
    private fun key(call:ToolCall)=digest(call.name+call.args.compact())
    private fun observation(call:ToolCall)=call.name=="screen" && call.args["action"].str() in listOf("see","read")
    fun blocked(call:ToolCall):Boolean {
        val id=key(call)
        if(finishOnly || (failures[id]?:0)>=2 || (observation(call)&&(observations[id]?.second?:0)>=3)){
            blocks++
            return true
        }
        return false
    }
    fun result(call:ToolCall,text:String,bad:Boolean) {
        val id=key(call)
        calls++
        failed=bad
        if(bad) { failures[id]=(failures[id]?:0)+1;return }
        clockKey(call)?.let { clockRequests.add(it) }
        failures.clear();blocks=0
        if(observation(call)){
            val value=digest(text)
            val count=(observations[id]?.takeIf{it.first==value}?.second?:0)+1
            observations[id]=value to count
            stalled=count>=2
        }else { observations.clear();stalled=false }
    }
}

/** Bounded transient comparison, no stored reasoning or transcripts. */
internal class Repetition {
    private var tail=""
    private var next=192
    fun accept(piece:String):Boolean {
        if(piece.isEmpty())return false
        tail=(tail+piece.takeLast(1536)).takeLast(1536)
        next-=piece.length
        if(next>0)return false
        next=128
        val end=tail.takeLast(64)
        val middle=tail.lastIndexOf(end,tail.length-128)
        return middle>=64&&tail.lastIndexOf(end,middle-64)>=0
    }
}

object Cognition {
    val targets=linkedMapOf("greeting" to 32,"chat" to 96,"control" to 128,"tools" to 128,"multi" to 512,
        "code" to 2048,"research" to -1,"reflection" to -1,"creative" to 512)
    val adapters=setOf("auto","guide","effort","budget","template")
    fun budgets(s:JsonObject)=targets.mapValues { (k,v)->
        val raw=s["budgets"][k] ?: return@mapValues v
        requireNotNull(raw.int()).also { require(it in -1..65536 && it.toDouble()==raw.num()) }
    }

    fun adapter(cfg:MindConfig,s:JsonObject):String? {
        val manual=s["policy"]["adapter"].str()?:"auto"
        if(s["rejectedReason"].bool()==true || s["ignored"].bool()==true || manual=="guide")return null
        val caps=s["caps"]
        if(cfg.type=="ollama")return "think".takeIf{caps["thinking"].bool()==true&&!cfg.model.contains("gpt-oss",true)}
        if(cfg.type !in listOf("local","openai","azure"))return null
        if(manual!="auto")return manual.takeIf { Adaptive.local(cfg)||it=="effort" }
        if(cfg.type=="local" || (Adaptive.local(cfg)&&caps["budget"].bool()==true))return "budget"
        if(caps["effort"].bool()==true || (Adaptive.host(cfg)=="api.openai.com"&&
            Regex("""(?i)^(o3|o4-mini|gpt-5)(-|$)""").containsMatchIn(cfg.model)))return "effort"
        return "template".takeIf{Adaptive.local(cfg)&&caps["template"].bool()==true}
    }

    fun category(task:String,job:Progress)=when {
            job.skill->"tools"
            job.greeting->"greeting"
            (job.multi||job.calls>=2)&&task in listOf("tools","control","chat")->"multi"
            else->task
        }

    class Plan(val category:String,val stage:String,val budget:Int,val guide:String,val reasoning:String,val options:Inference)
    fun plan(cfg:MindConfig,s:JsonObject,cap:JsonObject,task:String,job:Progress):Plan {
        val policy=s["policy"]
        val mode=policy["mode"].str()
        val retry=job.failed||job.stalled||job.repeated
        val category=category(task,job)
        val base=policy["budgets"][category].int()?:targets.getValue(category)
        val budget=when{
            mode=="default"||mode=="deep"||(base<0&&mode!="fast")-> -1
            retry->maxOf(base,1024)
            mode=="fast"->if(base<0)128 else minOf(base,128)
            mode=="deliberate"&&base>=0->maxOf(base,1024)
            else->base
        }
        val fast=budget in 0..256
        val stage=when {
            retry->"reconsider"
            job.calls>0->"verify"
            task=="reflection"->"reflect"
            mode=="deep" || (budget<0&&mode!="default")->"deep"
            category=="greeting"||mode=="fast"->"reflex"
            fast||mode=="default"->"focus"
            else->"plan"
        }
        val kind=cap["reasoning"].str()?.takeUnless {mode=="default"}
        val levels=s["caps"]["levels"].arr()?.mapNotNull{it.str()}?.takeIf{it.isNotEmpty()}?:listOf("low","medium","high")
        val order=when{
            fast&& (budget==0||mode=="fast")->listOf("off","low","medium")
            fast->listOf("low","off","medium")
            budget in 1..1023->listOf("medium","high","on")
            else->listOf("high","on","medium")
        }
        val effort=when(val l=order.firstOrNull{it in levels}){"off"->"none";"on"->"high";else->l}
        val options=Inference(
            temperature=policy["temperatures"][task].num()?.takeIf{policy["adaptive"].bool()==true&&cap["sampling"].bool()==true},
            effort=effort?.takeIf{kind=="effort"}, think=(!fast).takeIf{kind=="think"},
            budget=budget.takeIf{kind=="budget"&&it>=0},
            // The bundled llama.cpp starts with reasoning off for phone CPUs.
            template=(!fast).takeIf{kind=="template" || (cfg.type=="local"&&kind=="budget")})
        val guide=if(mode=="default")"" else buildString {
            when {
                job.finishOnly->append("Stop acting. Summarize the verified results and the remaining blocker.")
                job.repeated->append("Planning repeated. Use only verified results to choose one new concrete step or finish. Do not repeat a change.")
                retry->append("The last approach stalled or failed. Recheck current evidence, try a different safe approach or report the blocker. Never repeat an uncertain change.")
                job.calls>0->append("Verify the result against the goal. Finish if complete. Never repeat an uncertain action.")
                job.skill->append("Use the reviewed procedure directly. Verify preconditions, approvals and the outcome. Stop on uncertainty.")
                fast->append("For this routine request go directly to the answer or the next necessary action. Keep internal deliberation brief. Preserve all safety checks.")
                mode=="deep"||mode=="deliberate"->append("Check assumptions, alternatives and evidence before answering. Verify important conclusions.")
                category=="multi"->append("Plan the necessary steps briefly. Check the result of each before continuing.")
            }
            if(budget>=0 && options.control!="budget")append(" Aim for at most $budget internal reasoning tokens when feasible. This does not limit the final answer.")
        }
        val reasoning=when{mode=="default"->"default";fast->"fast";mode=="deep"->"deep";else->"deliberate"}
        return Plan(category,stage,budget,guide,reasoning,options)
    }
}
