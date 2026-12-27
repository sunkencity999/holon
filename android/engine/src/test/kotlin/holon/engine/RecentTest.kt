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
}
