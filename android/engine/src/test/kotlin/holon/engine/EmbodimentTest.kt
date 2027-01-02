package holon.engine

import kotlin.test.*
import kotlinx.serialization.json.JsonObject

class EmbodimentTest {
    private class Robot : BodyLink {
        val calls=mutableListOf<String>()
        var available=true
        override fun status()=json("connected" to available,"battery" to 58,"ip" to "192.168.1.5",
            "inventory" to json("selected" to "personal"),"idString" to "hardware")
        override fun request(op:String,args:JsonObject):JsonObject{
            calls.add(op)
            return status()
        }
        override fun cue(state:String){calls.add(state)}
    }
    @Test fun cameraAndProvisioningStayHumanControlled(){
        val robot=Robot()
        val tools=bodyTools(robot).associateBy{it.name}
        val ctx=ToolContext(Abort(),"test")
        val see=tools.getValue("body_see")
        assertTrue(see.run(json(),ctx).startsWith("Error:"))
        ctx.camera={"reviewed"}
        assertEquals("reviewed",see.run(json(),ctx))
        val settings=tools.getValue("body_settings")
        for(key in listOf("voice","remote","peer","sensors","night","announce","key","wifi","ota","inverted")){
            assertFailsWith<Refused>{settings.run(json(key to true),ctx)}
        }
        assertFails{settings.run(json("volume" to 101),ctx)}
        assertFails{tools.getValue("body_look").run(json("yaw" to -180,"pitch" to 70),ctx)}
        assertTrue(robot.calls.isEmpty())
        settings.run(json("character" to "sage"),ctx)
        tools.getValue("body_look").run(json("yaw" to 0,"pitch" to 35),ctx)
        assertEquals(listOf("save","motion"),robot.calls)
        robot.available=false
        assertTrue(tools.values.all{it.unavailable()!=null})
    }
    @Test fun privateIdentifiersStayOffTheModelPath(){
        val robot=Robot()
        val ctx=ToolContext(Abort(),"test")
        for(tool in bodyTools(robot).filter{it.name in listOf("body_status","body_sense","buddy_control")}){
            val answer=tool.run(json(),ctx)
            assertTrue("58" in answer)
            assertFalse(listOf("personal","192.168","hardware").any{it in answer})
        }
    }
}
