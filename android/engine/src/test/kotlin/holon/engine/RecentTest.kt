package holon.engine

import java.io.File
import kotlin.test.*

class RecentTest {
    @Test fun displayTailKeepsUtf8AcrossBlocksAndSkipsNonDisplayRows() {
        DeskFor("recent").use { desk ->
            val sessions=Sessions(desk.platform.dataDir)
            val id=sessions.create()
            repeat(130) { n ->
                sessions.append(id,Msg("user","turn $n · "+"🌊波".repeat(if(n==122) 7200 else 35)))
                sessions.append(id,Msg("tool","private result"))
            }
            val file=File(desk.platform.dataDir,"sessions/web--general.jsonl")
            file.appendText("\nmalformed\n"+Msg("assistant","final 🎶").toJson().compact())
            val all=sessions.read(id)
            val visible=all.filter { it.role!="tool" }.map { it.content }
            var examined=0
            val tail=sessions.latest(id,40) { examined++; if(it.role!="tool")it.content else null }
            assertEquals(visible.takeLast(40),tail)
            assertTrue(examined<all.size)
            assertEquals(visible,sessions.latest(id,500) { if(it.role!="tool")it.content else null })
            assertEquals(131,sessions.list().single().messages)
            assertEquals(261,sessions.read(id).size)
            assertTrue(sessions.latest("invalid",40) { it }.isEmpty())
        }
    }

    @Test fun pickerReusesOnlyUnchangedSummaries() {
        DeskFor("index").use { desk ->
            val sessions = Sessions(desk.dir)
            val id = sessions.create()
            sessions.append(id, Msg("user","  the    journal "))
            val cached = sessions.list().single()
            assertEquals("the journal", cached.title)
            assertSame(cached, sessions.list().single())
            val other = sessions.create()
            sessions.append(other, Msg("assistant","elsewhere"))
            assertSame(cached, sessions.list().first { it.id == id })
            sessions.append(id, Msg("assistant","two"))
            assertEquals(2, sessions.list().single { it.id == id }.messages)
            val file = File(desk.dir, "sessions/web--general.jsonl")
            val stamp = file.lastModified()
            file.appendText(Msg("user","third").toJson().compact() + "\n")
            file.setLastModified(stamp)
            assertEquals(3, sessions.list().single { it.id == id }.messages)
            file.writeText(Msg("user","replacement").toJson().compact() + "\n")
            assertEquals("replacement", sessions.list().single { it.id == id }.title)
            assertTrue(sessions.delete(id))
            assertEquals(id, sessions.create())
            assertEquals(0, sessions.list().single { it.id == id }.messages)
            assertEquals(2, Sessions(desk.dir).list().size)
            assertEquals(2, File(desk.dir,"sessions").listFiles()!!.size)
        }
    }

    @Test fun aNewConversationDoesNotFlushTheRestOfThePicker() {
        DeskFor("rolling").use { desk ->
            val sessions = Sessions(desk.dir)
            repeat(60) { sessions.create(channel="topic-"+it) }
            val first = sessions.list(60).associateBy { it.id }
            val fresh = sessions.create(channel="zzz")
            val second = sessions.list(60)
            assertTrue(second.any { it.id == fresh })
            assertEquals(59,second.count { first[it.id] === it })
        }
    }

    @Test fun contextReadsOnlyAsFarAsTheFirstExchangeThatDoesNotFit() {
        DeskFor("window").use { desk ->
            val sessions = Sessions(desk.dir)
            val id = sessions.create()
            repeat(500) { sessions.append(id, Msg("user", "old ".repeat(300))) }
            sessions.append(id, Msg("assistant", "older result"))
            sessions.append(id, Msg("user", "latest"))
            sessions.append(id, Msg("assistant", "", listOf(ToolCall("x","test",json()))))
            sessions.append(id, Msg("tool", "detail", callId="x"))
            sessions.append(id, Msg("tool", "skip this private result", callId="private"))
            var visited = 0
            val (rows, trimmed) = fitHistory(sessions,id,emptyList(),1600) {
                visited++
                it.takeUnless { it.callId == "private" }
            }
            assertTrue(trimmed)
            assertEquals(7,visited)
            assertEquals(listOf("user","assistant","user","assistant","tool"),rows.map { it.role })
            assertEquals("latest", rows.takeLast(3).first().content)
            assertTrue(rows.none { it.callId == "private" })
        }
    }

    @Test fun oversizedActiveTaskRetainsGoalAndNewestCompletePairs() {
        DeskFor("recent-batches").use { desk ->
            val sessions=Sessions(desk.dir)
            val id=sessions.create()
            sessions.append(id,Msg("user","Find the correct file."))
            repeat(60) { i ->
                val calls=listOf("a$i","b$i").map { ToolCall(it,"read",json()) }
                sessions.append(id,Msg("assistant","",calls))
                for(call in calls) sessions.append(id,Msg("tool","value-$i"+".".repeat(4500)+"end-$i",callId=call.id))
            }
            val (kept,trimmed)=fitHistory(sessions,id,emptyList(),3000){it}
            assertTrue(trimmed)
            assertEquals("Find the correct file.",kept.first().content)
            assertEquals(listOf("a59","b59"),kept.takeLast(2).map{ it.callId })
            assertTrue(kept.any { it.callId=="a58" })
            assertTrue(kept.last().content.startsWith("value-59") && kept.last().content.endsWith("end-59"))
            assertTrue(kept.sumOf { it.content.length }<4800)
            assertEquals(kept,Minds.sound(kept))
            assertEquals(181,sessions.read(id).size)
            assertFalse(sessions.read(id).last().content.contains("shortened"))
        }
    }

    @Test fun oversizedArgumentsDoNotOrphanResultsOrChangeHistory() {
        DeskFor("huge-arguments").use { desk ->
            val sessions=Sessions(desk.dir)
            val id=sessions.create()
            sessions.append(id,Msg("user","Check the file."))
            sessions.append(id,Msg("assistant","",listOf(ToolCall("a","read",json("text" to "a".repeat(30000))))))
            sessions.append(id,Msg("tool","result",callId="a"))
            val (kept,trimmed)=fitHistory(sessions,id,emptyList(),4000){it}
            assertTrue(trimmed)
            assertEquals("Check the file.",kept.first().content)
            assertTrue(kept.last().content.contains("uncertain"))
            assertEquals(kept,Minds.sound(kept))
            assertEquals("result",sessions.read(id).last().content)
        }
    }

    @Test fun contextMatchesWholeExchangeTrimmingWithPrivateRowsAndLargeToolResults() {
        DeskFor("fit").use { desk ->
            val sessions = Sessions(desk.dir)
            val id = sessions.create()
            // Run the previous full-replay policy independently on the same records.
            fun units(text: String) = kotlin.math.ceil(text.length / 3.5).toInt()
            fun cost(m: Msg) = 6 + units(m.content) + m.calls.sumOf { 8 + units(it.name) + units(it.args.compact()) }
            val tools = listOf(ToolSpec("echo","repeat",json()))
            fun compare() {
                val history = sessions.read(id).filterNot { it.name == "private" }
                for (window in listOf(600,2200,4096,8200,32000,250000)) {
                    val room = maxOf(600, window - minOf(4096,window/4) - 920 - units("repeat") - units("{}"))
                    var expected = history
                    while (expected.sumOf(::cost) > room) {
                        val next = (1 until expected.size).firstOrNull { expected[it].role=="user" } ?: break
                        expected = expected.drop(next)
                    }
                    val (kept, trimmed) = fitHistory(sessions,id,tools,window) { it.takeUnless { it.name=="private" } }
                    assertEquals(expected.size < history.size,trimmed)
                    assertEquals(expected.map { it.ts },kept.map { it.ts })
                    val clip = expected.sumOf(::cost) > room
                    val each = maxOf(400,(room*3.5/maxOf(1,expected.count { it.role=="tool" })*0.6).toInt())
                    expected.zip(kept).forEach { (before, after) ->
                        if (clip && before.role == "tool" && before.content.length > each) {
                            assertEquals(before.callId,after.callId)
                            assertEquals(before.content.take(each), after.content.substringBefore("\n[shortened"))
                        } else assertEquals(before.toJson(),after.toJson())
                    }
                }
            }
            compare()
            sessions.append(id, Msg("system","intro",ts=1))
            repeat(35) { n ->
                val t = n*10L+10
                sessions.append(id,Msg("user","🌊".repeat(5+n),ts=t))
                sessions.append(id,Msg("assistant","",listOf(ToolCall("id$n","echo",json("n" to n))),ts=t+1))
                sessions.append(id,Msg("tool","answer".repeat(n*3),callId="id$n",ts=t+2))
                sessions.append(id,Msg("tool","omitted",name="private",ts=t+3))
                sessions.append(id,Msg("assistant","response",ts=t+4))
            }
            compare()
            sessions.append(id, Msg("user","large exchange",ts=401))
            sessions.append(id, Msg("tool","a".repeat(42000),callId="large",ts=402))
            compare()
        }
    }
}
