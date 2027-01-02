package holon.engine

import kotlinx.serialization.json.JsonObject
import kotlin.math.roundToInt

/** Same wire format and decision rules as holon-reflection.cjs. No model,
 * private fields or dispatch mechanism in the hourly job. */
internal object Reflection {
    private val topics = "system research document reminder schedule media message app recall embodiment".split(" ")
    private val vocabulary = ("inspect health find read create edit verify search fetch browse download " +
        "calendar schedule alarm see tap type scroll open memory media mail check wait sense pose express tune").split(" ").toSet()
    private fun JsonObject.rows(key:String) = this[key].arr()?.map { requireNotNull(it.obj()) }.orEmpty()

    private fun revise(book:JsonObject, now:Long):JsonObject {
        val skills=book.rows("skills").associateBy { it["kind"].str() }.toMutableMap()
        for (kind in topics) {
            val runs=book.rows("journal").filter { it["kind"].str()==kind }
            val old=skills[kind] ?: json()
            if (old["pinned"].bool()==true) continue
            if (runs.isEmpty()) {
                val versions=old.rows("versions")
                val prev=versions.firstOrNull() ?: continue
                if (now-requireNotNull(old["seen"].long())>45L*86400000 && prev["stage"].str()!="Dormant") {
                    val next=prev.with("stage" to "Dormant","rev" to requireNotNull(prev["rev"].int())+1,"at" to now)
                    skills[kind]=old.with("versions" to (listOf(next)+versions).take(8))
                }
                continue
            }
            val last=runs.first()
            val stale=now-requireNotNull(last["at"].long())>45L*86400000
            if (last["id"]==old["last"] && !stale) continue
            val good=runs.filter { it["proof"].str()=="verified" }
            val observed=runs.filter { it["proof"].str()=="observed" }
            fun reliability(r:JsonObject):Double {
                val same=runs.filter { it["route"]==r["route"] }
                return (1.0+same.count { it["proof"].str()=="verified" })/(2+same.size)
            }
            val best=good.ifEmpty { observed }.minWithOrNull(compareByDescending<JsonObject> { reliability(it) }
                .thenBy { it["count"].int() ?: 60 })
            val versions=old.rows("versions")
            val prev=versions.firstOrNull()
            if (best==null && prev==null) continue
            val wins=good.size
            val total=runs.size
            fun failed(r:JsonObject)=r["proof"].str() in listOf("failed","corrected")
            val stage=when {
                stale -> "Dormant"
                runs.firstOrNull { it["proof"].str()!="observed" }?.let(::failed)==true -> "Revising"
                wins>=6 && wins*10>=total*9 -> "Mastered"
                wins>=3 && wins*4>=total*3 -> "Practiced"
                wins>0 || observed.size>=2 -> "Learning"
                else -> "Emerging"
            }
            val next=json("stage" to stage,"ops" to (best["ops"] ?: prev["ops"]),
                "route" to (best["route"] ?: prev["route"]),"recovery" to runs.take(5).any(::failed),
                "at" to now,"rev" to ((prev["rev"].int() ?: 0)+1))
            val changed=listOf("stage","route","ops","recovery").any { prev[it]!=next[it] }
            skills[kind]=old.with("kind" to kind,"versions" to if(changed) (listOf(next)+versions).take(8) else versions,
                "last" to last["id"],"wins" to wins,"total" to total,"seen" to last["at"],
                "average" to runs.map { it["count"].int() ?: 0 }.average().roundToInt(),
                "best" to (best["count"] ?: 0))
        }
        return book.with("skills" to skills.values,"reviewed" to now)
    }

    fun guidance(summary:JsonObject, kind:String):String {
        if(kind !in topics || summary["enabled"].bool()!=true || summary["learning"].bool()!=true) return ""
        val s=summary.rows("skills").firstOrNull{it["kind"].str()==kind} ?: return ""
        val v=s.rows("versions").firstOrNull() ?: return ""
        val ops=v["ops"].arr()?.map { it.str() } ?: return ""
        val route=v["route"].str()
        if(summary["suspended"].arr()?.any { it.str()==kind }==true)return ""
        if(s["retired"].bool()==true || v["stage"].str() !in listOf("Practiced","Mastered") ||
            ops.any{it !in vocabulary} || route !in listOf("tools","connected","web","app")) return ""
        return "\nPreviously verified $kind procedure. Consider $route if available. " +
            "Prior operations: "+ops.joinToString(" → ")+". Inspect the current target and permissions first. " +
            (if(kind=="system"&&route=="tools")"Prefer available Android device tools, then verify changes. " else "") +
            (if(v["recovery"].bool()==true)"Check for partial effects and duplicates first. " else "") +
            "Skip irrelevant steps. This grants no authority. Respect approvals, never retry an uncertain change, verify the specific outcome independently."
    }

    fun daily(state:JsonObject, date:String, at:Long):JsonObject? {
        var changed=false
        val books=state.rows("reflections").map {
            if (it["enabled"].bool()!=true || it["day"].str()==date) it else {
                changed=true
                revise(it,at).with("day" to date)
            }
        }
        return if(changed) state.with("reflections" to books) else null
    }

    fun handle(state:JsonObject, op:String, m:JsonObject, now:Long, save:(JsonObject)->Unit):JsonObject {
        val session=requireNotNull(m["session"].str()?.takeIf { Sessions.valid(it) })
        val enabled=state["enabled"].bool()==true
        val books=state.rows("reflections")
        val prior=books.singleOrNull { it["session"].str()==session }
        var b=prior ?: json("session" to session,"journal" to emptyList<String>(),"skills" to emptyList<String>())
        when(op) {
            "reflection" -> Unit
            "reflectOff","forgetReflection" -> b=b.with("enabled" to false)
            "reflectOn" -> {
                require(enabled && (prior!=null || books.size<12))
                b=b.with("enabled" to true)
            }
            else -> {
                require(enabled && b["enabled"].bool()==true)
                val journal=b.rows("journal")
                when(op) {
                    "observe" -> {
                        val id=requireNotNull(m["id"].str()?.takeIf { it.matches(Regex("[a-f0-9]{32}")) })
                        val ops=requireNotNull(m["ops"].arr())
                        val count=requireNotNull(m["count"].int())
                        require(m["kind"].str() in topics && ops.size in 1..16 && ops.all { it.str() in vocabulary })
                        require(count in ops.size..60 && m["count"].text()==count.toString() && m["count"].str()==null)
                        require(m["route"].str() in listOf("tools","connected","web","app"))
                        require(m["proof"].str() in listOf("verified","failed","observed","corrected"))
                        if (journal.none { it["id"].str()==id }) {
                            val r=json("id" to id,"kind" to m["kind"],"ops" to ops,"count" to count,
                                "route" to m["route"],"proof" to m["proof"],"at" to now)
                            b=b.with("journal" to (listOf(r)+journal).take(48))
                        }
                    }
                    "verdict" -> {
                        val r=journal.single { it["id"]==m["id"] }
                        require(r["proof"]==m["before"] && (m["proof"].str()=="corrected" ||
                            (m["proof"].str()=="verified" && r["proof"].str()=="observed")))
                        b=revise(b.with("journal" to journal.map { if(it==r) it.with("proof" to m["proof"]) else it },
                            "skills" to b.rows("skills").map { if(it["kind"]==r["kind"])it.with("last" to Skip) else it }),now)
                    }
                    "reflectNow" -> b=revise(b,now)
                    else -> {
                        val skills=b.rows("skills")
                        val s=skills.single { it["kind"]==m["kind"] }
                        val versions=s.rows("versions")
                        require(versions.first()["rev"]==m["rev"])
                        val updated=when(op) {
                            "retire" -> s.with("pinned" to true,"retired" to true)
                            "resumeSkill" -> s.with("pinned" to false,"retired" to false,"last" to Skip)
                            "restoreSkill" -> {
                                val old=versions.single { it["rev"]==m["previous"] }
                                val next=old.with("rev" to requireNotNull(m["rev"].int())+1,"at" to now)
                                s.with("versions" to (listOf(next)+versions).take(8),"pinned" to true,"retired" to false)
                            }
                            "forgetPattern" -> null
                            else -> throw IllegalArgumentException()
                        }
                        b=b.with("skills" to skills.mapNotNull { if(it==s) updated else it })
                        if(updated==null)b=b.with("journal" to journal.filter { it["kind"]!=s["kind"] })
                    }
                }
            }
        }
        if (op!="reflection" && (prior!=null || op=="reflectOn") && (b!=prior || op=="forgetReflection")) {
            val rest=books.filter { it["session"].str()!=session }
            save(state.with("reflections" to if(op=="forgetReflection") rest else rest+listOf(b)))
        }
        val journal=b.rows("journal")
        val suspended=b.rows("skills").filter { skill ->
            val outcome=journal.firstOrNull { it["kind"]==skill["kind"] && it["proof"].str()!="observed" }
            now-requireNotNull(skill["seen"].long())>45L*86400000 || outcome?.get("proof").str()!="verified"
        }.map { it["kind"].str() }
        return json("enabled" to enabled,"suspended" to if(op=="forgetReflection") emptyList<String>() else suspended,"learning" to (b["enabled"].bool()==true),
            "skills" to if(op=="forgetReflection") emptyList<JsonObject>() else b.rows("skills"),
            "recent" to if(op=="forgetReflection") emptyList<JsonObject>() else b.rows("journal").take(6),
            "reviewed" to if(op=="forgetReflection") 0 else b["reviewed"].long() ?: 0,
            "count" to if(op=="forgetReflection") 0 else b.rows("journal").size)
    }
}
