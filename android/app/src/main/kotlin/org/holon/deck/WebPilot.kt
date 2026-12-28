package org.holon.deck

import android.app.AlertDialog
import android.webkit.WebView
import android.widget.TextView
import holon.engine.PageFiles
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/** Only MainActivity's trusted deck can request a step. The live WebView has no
 * JavascriptInterface. Keep observations transient and distrust every value. */
internal class WebPilot(val owner: WebActivity, private val web: WebView,
                        private val status: TextView, url:String, val id:String,
                        private val version:()->Int, private val ready:()->Boolean) {
    private val origin="https://"+URI(url).host.lowercase()
    private val program=PageFiles.text("pilot-dom.js")
    private var controls:JSONArray?=null
    private var observing=false
    private val follow=owner.intent.getBooleanExtra("pilotFollow",false)
    private var epoch=0
    private var busy=false
    private var dialog:AlertDialog?=null
    private var snapshotVersion=-1
    companion object { var current:WebPilot?=null }

    fun same(url:String?)=WebActivity.destination(url)?.let { "https://"+URI(it).host.lowercase()==origin }==true
    fun active()=observing
    fun event(data:JSONObject) { Holon.activity?.pilotEvent(id,data) }
    fun end(reason:String?=null) {
        epoch++
        controls=null
        busy=false
        dialog?.dismiss()
        dialog=null
        if(observing&&reason!=null)event(JSONObject().put("stop",reason))
        observing=false
        status.text="$origin · Solo"
    }
    fun takeover(){ if(observing)end("You took over the site") }
    private fun valid()=current===this && !owner.isFinishing && !owner.isDestroyed &&
        Holon.platform.unlocked() && Holon.platform.scopedWindow
    fun command(cmd:JSONObject){
        if(cmd.optString("id")!=id || !valid())return
        val action=cmd.optString("action")
        if(action=="stop"){
            end()
            status.text="Pilot ended · tap Deck for the result"
            return
        }
        if(action=="begin" && program!=null && !observing){
            observing=true
            status.text="Pilot · touch the page to take over"
            return
        }
        if(!observing || busy)return
        val seq=epoch
        val serial=cmd.optString("serial")
        fun reply(value:JSONObject) {
            if(seq!=epoch||!valid())return
            busy=false
            event(JSONObject().put("serial",serial).put("result",value))
        }
        if(!ready()){reply(JSONObject().put("loading",true));return}
        if(!same(web.url)){end("Review the new site yourself");return}
        val before=version()
        val input=JSONObject().put("origin",origin).put("action",action)
        val items=controls
        controls=null
        busy=true
        fun stale()=reply(JSONObject().put("stale",true))
        fun runStep(){
            if(seq!=epoch||!valid())return
            if(!observing||!same(web.url)||before!=version()||!ready()){stale();return}
            // JSON is data, never a script supplied by a page or model.
            val safe=JSONObject.quote(input.toString()).replace("\u2028","\\u2028").replace("\u2029","\\u2029")
            web.evaluateJavascript("$program(JSON.parse($safe))"){raw->
                if(seq!=epoch||!valid())return@evaluateJavascript
                if(before!=version()||!same(web.url)){stale();return@evaluateJavascript}
                val r=runCatching { JSONObject(raw.take(48000)) }.getOrNull()
                if(r==null||r.has("stop")){end("Page unavailable or requires manual review");return@evaluateJavascript}
                if(action=="see"){
                    val shown=r.optJSONArray("controls")
                    if(shown==null||shown.length()>36){end("Invalid page controls");return@evaluateJavascript}
                    controls=shown
                    snapshotVersion=before
                    reply(JSONObject().put("text",r.optString("text").take(2600)).put("controls",shown).put("version",before))
                }else reply(JSONObject().put("ok",r.optBoolean("ok")).put("stale",r.optBoolean("stale")))
            }
        }
        if(action=="see"){
            status.text="Pilot · step "+cmd.optInt("step")+" · touch to take over"
            runStep()
            return
        }
        if(cmd.optInt("version",-2)!=before||snapshotVersion!=before||items==null){stale();return}
        if(action in listOf("up","down")){runStep();return}
        val n=cmd.optInt("n")
        val c=items.optJSONObject(n-1)
        if(c==null||c.optInt("n")!=n){stale();return}
        val label=c.optString("label")
        val kind=c.optString("type")
        val text=cmd.optString("text")
        if(label.isBlank()||label.length>96||text.length>400||(label+text).any{it.isISOControl()||it in '\u202a'..'\u202e'||it in '\u2066'..'\u2069'} ||
           !(action=="click"&&kind in listOf("link","button") || action=="type"&&kind=="field"&&text.isNotBlank() ||
             action=="select"&&kind=="select"&&text.isNotBlank())){stale();return}
        input.put("n",n).put("key",c.optString("key").take(12)).put("label",label).put("text",text)
        if(follow && action=="click" && kind=="link" && c.optBoolean("direct")){
            input.put("action","follow")
            runStep()
            return
        }
        dialog=AlertDialog.Builder(owner).setTitle("Pilot · $origin")
            .setMessage("Allow one $action on “$label”"+(if(text.isBlank())"" else " with “$text”")+"?\nThis may submit data to the site.")
            .setNegativeButton("Take over"){_,_->takeover()}
            .setOnCancelListener { takeover() }
            .setPositiveButton("Allow once"){_,_->runStep()}.show()
    }
}
