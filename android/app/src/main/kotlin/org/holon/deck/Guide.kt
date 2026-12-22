package org.holon.deck

import android.os.SystemClock
import holon.engine.UiNode
import kotlin.concurrent.thread

/** Explicit, short-lived, read-only local guide. Never ask a model to guess where to tap. */
object Guide {
    @Volatile private var generation=0
    fun cancel() {
        generation++
        DeckHands.live?.mark(null,"",0)
    }
    fun point(pkg: String, label: String, report: (String) -> Unit) {
        cancel()
        val key=generation
        val h=DeckHands.live
        if (h==null || !DeckHands.canShow || pkg.isBlank() || label.isBlank()) {
            report("Select a package and label. Screen guidance requires Accessibility.")
            return
        }
        thread(name="holon-guide") {
            var message="No unique visible target. Use manual instructions."
            try {
                val start=SystemClock.elapsedRealtime()
                var target: String?=null
                while (generation==key && SystemClock.elapsedRealtime()-start<15000 && Holon.platform.unlocked() && h===DeckHands.live) {
                    val s=h.look()
                    if (s.own && target==null) { Thread.sleep(200); continue }
                    if (s.pkg!=pkg || s.own || s.keyboard) break
                    fun flatten(n: UiNode): List<UiNode> = listOf(n)+n.children.flatMap(::flatten)
                    val node=s.nodes.flatMap(::flatten).singleOrNull { it.label.equals(label,true) } ?: break
                    val signature=listOf(s.window,s.title,s.width,s.height,node.role,node.value,node.box,node.flags).joinToString()
                    if (target!=null && target!=signature) break
                    if (generation!=key) return@thread
                    target=signature
                    h.mark(node.box,label.take(60),450)
                    message="Guide ended. No control pressed."
                    Thread.sleep(200)
                }
            } catch (_: Exception) { /* protected or gone */ }
            finally {
                Holon.main.post { if (generation==key) { cancel(); report(message) } }
            }
        }
    }
}
