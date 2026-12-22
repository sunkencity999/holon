package holon.engine

import java.io.*
import kotlin.io.path.createTempDirectory
import kotlin.test.*
import java.util.zip.*

class FieldTest {
    @Test fun copiesAndVerifiesExactlyOneObservation() {
        val p=FieldLog.practice()
        assertEquals(18,p.prior)
        assertEquals(20,p.output.toString(Charsets.UTF_8).trimEnd().lines().size)
        assertTrue(p.verify(p.source.copyOf(),p.output.copyOf()))
        assertFalse(p.verify(p.output,p.output))
        assertFalse(p.verify(p.source,p.source))
        val src=(FieldLog.header+"\r\n2026-02-01T12:00:00Z,07,100").toByteArray()
        val ok=FieldLog.preview(src,"2026-02-01T13:00:01+01:00","07","78")
        assertContentEquals(src,ok.output.copyOf(src.size))
        for (values in listOf(
            listOf("2026-02-01T13:00:00+01:00","07","72"),
            listOf("2026-02-30T12:00:00Z","07","72"),
            listOf("2026-02-01T12:00:00","07","72"),
            listOf("2026-02-01T13:00:00Z","=7","72"),
            listOf("2026-02-01T13:00:00Z","07","101"),
            listOf("2026-02-01T13:00:00Z","07","=1+1")
        )) assertFails { FieldLog.preview(src,values[0],values[1],values[2]) }
        assertFails { FieldLog.preview("Bad heading".toByteArray(),"2026-01-01T12:00:00Z","01","1") }
        assertFails { FieldLog.preview(src+byteArrayOf(-1),"2026-01-01T12:00:00Z","01","1") }
    }
    @Test fun restoreIntoCleanAndExistingInstall() {
        val root=createTempDirectory().toFile()
        try {
            val src=File(root,"one")
            val dest=File(root,"two")
            val portable=listOf("memory/a.md","sessions/web--general.jsonl","deck-settings.json","workspace/a/b")
            for(name in portable+listOf("connections.json","keys.json","keys.seal","receipts.json","models/chosen")){
                File(src,name).apply { parentFile.mkdirs();writeText("fixture "+name) }
            }
            val data=Recovery.collect(src)
            assertEquals(portable.toSet(),data.keys)
            val stream=ByteArrayOutputStream()
            Recovery.write(data,stream)
            val unpacked=Recovery.unpack(stream.toByteArray().inputStream())
            assertEquals(4,Recovery.restore(dest,unpacked))
            for (name in portable) assertContentEquals(File(src,name).readBytes(),File(dest,name).readBytes())
            File(dest,portable.first()).writeText("keep this")
            assertEquals(0,Recovery.restore(dest,unpacked))
            assertEquals("keep this",File(dest,portable.first()).readText())
            for(name in listOf("workspace/../../keys.json","/memory/x.md","connections.json","workspace/../keys.json")) {
                assertFails { Recovery.restore(dest,mapOf(name to byteArrayOf())) }
            }
            val corrupt=ByteArrayOutputStream()
            ZipOutputStream(corrupt).use { it.putNextEntry(ZipEntry("workspace/test"));it.write(0) }
            assertFails { Recovery.unpack(corrupt.toByteArray().inputStream()) }
            assertFails { Recovery.read("too big".byteInputStream(),2) }
        } finally { root.deleteRecursively() }
    }
    @Test fun randomizedRevocationAtDispatchBoundaries() {
        val random=kotlin.random.Random(932)
        for (boundary in listOf("stop","touch","policy","value","label","window","size","keyboard","package","dialog","row")) repeat(100) {
            fun view(changed:Boolean):UiScreen {
                fun test(s:String) = changed && s==boundary
                val control=UiNode("button",if(test("label")) "Changed" else "Details",
                    if(test("value")) "new value" else "",flags=UiNode.CLICK,box=Box(4,5,100,40))
                val row=UiNode("text",if(test("row")) "different row" else "row",box=Box(2,75,90,125))
                return UiScreen("Test",if(test("package")) "another" else "fixture",if(test("dialog")) "popup" else "fixture",
                    if(test("size")) 750 else 360,750,listOf(control,row),keyboard=test("keyboard"),window=if(test("window")) "second" else "first")
            }
            val fake=FakeHands(view(false))
            val abort=Abort()
            var valid=true
            var hit=false
            val hands=object:Hands by fake {
                override fun mark(box: Box?,words:String,ms:Long){
                    hit=true
                    when(boundary) {
                        "stop" -> abort.fire()
                        "touch" -> fake.touched=true
                        "policy" -> valid=false
                        else -> fake.screen=view(true)
                    }
                }
            }
            val ctx=ToolContext(abort,"session",turn="test",paceMs=random.nextLong(1,4),allowed={valid})
            val tool=screenTool(hands)
            tool.run(json("action" to "see"),ctx)
            tool.run(json("action" to "tap","on" to "Details"),ctx)
            assertTrue(hit)
            assertTrue(fake.did.isEmpty(),boundary)
        }
    }
}
