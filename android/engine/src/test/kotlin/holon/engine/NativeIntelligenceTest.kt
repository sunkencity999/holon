package holon.engine

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.test.*
import kotlinx.serialization.json.JsonObject

class NativeIntelligenceTest {
    private fun stub(name:String)=object:Tool(name,"",params(),"device"){
        override fun run(args:JsonObject,ctx:ToolContext)=error("Ranking must never dispatch")
    }

    @Test fun screenTargetsAndTypedWordsAreNotDeviceRequests(){
        val tools=listOf(stub("device_status"),stub("set_volume"),stub("screen"),stub("torch"))
        for(request in listOf(
            "Type battery into the focused search field",
            "Tap Battery in Settings",
            "Search Settings for volume",
            "Enter 'set volume to 40' into the note",
            "Click the flashlight icon",
            """!tool screen {"action":"type","text":"battery"}"""
        )){
            assertNull(NativeIntelligence.prefer(request),request)
            assertEquals(tools,NativeIntelligence.order(tools,request,true),request)
        }
        assertEquals("device_status",NativeIntelligence.prefer("How much battery is left?"))
        assertEquals("set_volume",NativeIntelligence.prefer("Set media volume to 40%"))
        assertEquals("torch",NativeIntelligence.prefer("Turn the flashlight on"))
    }

    @Test fun respectsAvailableCapabilitiesAndExplicitControl(){
        val tools=listOf(stub("screen"),stub("set_timer"),stub("set_volume"))
        val request="Start a 30 minute timer"
        assertEquals(listOf("set_timer","set_volume"),NativeIntelligence.order(tools,request,true).map{it.name})
        assertEquals("screen",NativeIntelligence.order(tools,request,false)[1].name)
        assertEquals(tools,NativeIntelligence.order(tools,"Set an alarm",true))
        assertEquals(tools,NativeIntelligence.order(tools,"Use the screen to set the volume",true))
        assertEquals(tools,NativeIntelligence.order(tools,"Set the robot volume to 50",true))
        assertEquals("display_status",NativeIntelligence.prefer("check my screen timeout"))
        assertEquals("device_status",NativeIntelligence.prefer("what is my volume?"))
        assertEquals("set_volume",NativeIntelligence.prefer("Lower media volume"))
        assertTrue(NativeIntelligence.hold("Error: uncertain volume change.",false))
        assertTrue(NativeIntelligence.hold("The person did not approve this step",true))
        assertFalse(NativeIntelligence.hold("Error: unavailable",true))
    }

    @Test fun clockHandoffsDoNotRepeat(){
        val p=Progress()
        val timer=ToolCall("id","set_timer",json("seconds" to 60))
        p.result(timer,"failed",true)
        assertFalse(p.handedOff(timer))
        p.result(timer,"handed off",false)
        assertTrue(p.handedOff(ToolCall("new","set_timer",json("seconds" to 60,"label" to "retry"))))
        assertFalse(p.handedOff(ToolCall("new","set_timer",json("seconds" to 90))))
        p.result(ToolCall("1","set_alarm",json("time" to "7:15")),"handed off",false)
        assertTrue(p.handedOff(ToolCall("2","set_alarm",json("time" to "07.15"))))
    }

    @Test fun usbSpeechWaitsForEveryBatchIncludingTheLast(){
        val tx=UsbSpeechUpload(ByteArray(9346))
        val frames=mutableListOf<Pair<Int,Int>>()
        var seq=60
        fun send()=tx.advance(100,{i,n->frames.add(i to n)},{++seq})
        assertFalse(send());assertEquals(4,frames.size)
        tx.receipt(60);assertFalse(send());assertEquals(4,frames.size)
        assertFalse(tx.expired(2099));assertTrue(tx.expired(2100))
        tx.receipt(61);assertFalse(send());assertEquals(8,frames.size)
        tx.receipt(61);assertFalse(send());assertEquals(8,frames.size)
        tx.receipt(62);assertFalse(send());assertEquals(10,frames.size)
        assertEquals(9216 to 130,frames.last())
        assertFalse(send())
        tx.receipt(63);assertTrue(send())
        assertEquals(tx.pcm.size,frames.sumOf{it.second})
        assertEquals(63,seq)
    }

    @Test fun pronunciationAndCadence(){
        val p=BodySpeech.checked(BodySpeech.defaults.with("profile" to "character","words" to "PRE=prey\nOS=oh ess"))
        val said=BodySpeech.prepare("PRE, OS, OSL. https://example.org",p,"sage")
        assertEquals("prey, oh ess, OSL. a link",said.text)
        assertEquals(93,said.rate)
        assertEquals(98,said.pitch)
        for(invalid in listOf(p.with("rate" to 150),p.with("pitch" to 95.8),p.with("url" to "file:"),p.with("clear" to "no")))
            assertFails {BodySpeech.checked(invalid)}
    }

    @Test fun stereoConversionAndMalformedResponses(){
        val wav=ByteBuffer.allocate(44+4800*4).order(ByteOrder.LITTLE_ENDIAN)
        wav.putInt(0x46464952).putInt(wav.capacity()-8).putInt(0x45564157)
        wav.putInt(0x20746d66).putInt(16).putShort(1).putShort(2).putInt(48000)
        wav.putInt(192000).putShort(4).putShort(16).putInt(0x61746164).putInt(4800*4)
        repeat(4800){wav.putShort(0).putShort(if(it%100>50)24000 else -24000)}
        val pcm=BodySpeech.convert(wav.array(),true)
        assertEquals(3200,pcm.size)
        assertEquals(0,pcm.first().toInt())
        assertEquals(0,pcm.last().toInt())
        assertTrue(pcm.any{it.toInt()!=0})
        wav.putInt(40,Int.MAX_VALUE)
        assertFails {BodySpeech.convert(wav.array(),true)}
    }
}
