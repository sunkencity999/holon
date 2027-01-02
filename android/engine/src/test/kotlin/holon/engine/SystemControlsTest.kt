package holon.engine

import holon.engine.DeviceSetting.*
import kotlinx.serialization.json.JsonObject
import kotlin.test.*

class SystemControlsTest {
    private class Phone : SystemSettings {
        val current = mutableMapOf(BRIGHTNESS to 125, ADAPTIVE to 0, TIMEOUT to 600000,
            ROTATE to 1, HAPTICS to 1, SOUNDS to 0, DIAL to 1)
        var grant = true
        var clamp = false
        val writes = mutableListOf<Pair<DeviceSetting,Int>>()
        var accept: (DeviceSetting, Int) -> Boolean = { _, _ -> true }
        override fun interactive() = true
        override fun canWrite() = grant
        override fun read(setting: DeviceSetting) = current[setting]
        override fun write(setting: DeviceSetting, value: Int): Boolean {
            check(grant)
            writes.add(setting to value)
            if (!accept(setting, value)) return false
            current[setting] = if (clamp) value - 1 else value
            return true
        }
        fun call(name: String, args: JsonObject, confirm: (String) -> Boolean = { error("Unexpected review: $it") }) =
            systemControls(this).single { it.name == name }.run(args, ToolContext(Abort(), "test", confirm))
    }
    private val half = json("percent" to 50)
    private val fixed = "set_brightness"
    private fun held(text: String) = assertTrue(NativeIntelligence.hold(text, false), text)

    @Test fun readsAreIndependentOfSpecialAccessAndOffIsDistinctFromAbsent() {
        val p = Phone()
        p.grant = false
        p.current.remove(HAPTICS)
        val r = parseJson(p.call("display_status", json()))
        assertEquals(false, r["canWriteSettings"].bool())
        assertEquals(false, r["toggles"]["touch_sounds"].bool())
        assertNull(r["toggles"]["touch_haptics"].bool())
        assertEquals(125, r["brightnessSetting"].int())
        assertEquals(49, r["brightnessPercentOf255"].int())
        assertEquals(600000, r["timeoutMs"].int())
        val blocked = p.call(fixed, half)
        assertContains(blocked, "Connections")
        held(blocked)
        p.grant = true
        held(p.call("set_system_toggle",json("setting" to "touch_haptics", "enabled" to true)))
        assertTrue(p.writes.isEmpty())
    }

    @Test fun rejectsAmbiguousMalformedAndOutOfScopeRequestsBeforeApproval() {
        val p = Phone()
        for (value in listOf(0, -1, 101, 47.1, "48", true, null)) assertTrue(failedResult(p.call(fixed, json("percent" to value))))
        for (value in listOf(0, 14, 1801, 30000, 22.5)) assertTrue(failedResult(p.call("set_screen_timeout", json("seconds" to value))))
        for (args in listOf(json("setting" to "adb_enabled","enabled" to true), json("setting" to "auto_rotate","enabled" to 1),
            json("setting" to "brightness","enabled" to true), json("setting" to "touch_sounds","enabled" to true, "key" to "x")))
            assertTrue(failedResult(p.call("set_system_toggle",args)))
        assertTrue(failedResult(p.call(fixed, half.with("mode" to "auto"))))
        assertTrue(p.writes.isEmpty())
    }

    @Test fun verifiesEverySettingAndSkipsRedundantWrites() {
        val p = Phone()
        p.current[ADAPTIVE] = 1
        val r = parseJson(p.call(fixed, half) { assertContains(it, "adaptive brightness off"); assertContains(it, "50%"); true })
        assertEquals("verified", r["state"].str())
        assertEquals(listOf(ADAPTIVE to 0, BRIGHTNESS to 128), p.writes)
        assertEquals(false,parseJson(p.call(fixed,half))["changed"].bool())
        assertEquals(2, p.writes.size)
        for (seconds in listOf(15, 1800)) {
            val out = p.call("set_screen_timeout", json("seconds" to seconds)) { true }
            assertEquals(seconds * 1000, parseJson(out)["value"].int())
            assertEquals(TIMEOUT to seconds * 1000, p.writes.last())
        }
        for (setting in listOf(ADAPTIVE, ROTATE, DIAL, SOUNDS, HAPTICS)) {
            val on = p.current[setting] == 0
            val out = p.call("set_system_toggle", json("setting" to setting.id, "enabled" to on)) { true }
            assertEquals("verified", parseJson(out)["state"].str())
            assertEquals(setting to if (on) 1 else 0, p.writes.last())
        }
    }

    @Test fun refusesStaleReviewRevokedPermissionOrDecline() {
        val p = Phone()
        held(p.call(fixed,half) { false })
        held(p.call(fixed,half) { p.current[BRIGHTNESS] = 90; true })
        held(p.call(fixed,half) { p.current[ADAPTIVE] = 1; true })
        held(p.call(fixed,half) { p.grant = false; true })
        assertTrue(p.writes.isEmpty())
    }

    @Test fun partialFailuresRestoreOnlyOurModeChange() {
        for (other in listOf(false,true)) {
            val p = Phone()
            p.current[ADAPTIVE] = 1
            p.accept = { key, _ ->
                if (key == BRIGHTNESS && other) p.current[BRIGHTNESS] = 55
                key != BRIGHTNESS
            }
            held(p.call(fixed, half) { true })
            assertEquals(if (other) 0 else 1, p.current[ADAPTIVE])
            assertEquals(if (other) 55 else 125, p.current[BRIGHTNESS])
        }
        val p = Phone()
        p.accept = { _, _ -> false }
        held(p.call("set_screen_timeout", json("seconds" to 60)) { true })
        val clamped = Phone()
        clamped.clamp = true
        held(clamped.call(fixed, half) { true })
        assertEquals(127, clamped.current[BRIGHTNESS])
    }

    @Test fun directRequestsPreferTheRightToolButExplicitTapsStayAvailable() {
        for ((ask, tool) in listOf("Adjust the brightness to 45%" to fixed, "Dim my screen" to fixed,
            "Set screen timeout to 5 minutes" to "set_screen_timeout", "Enable auto-rotate" to "set_system_toggle",
            "Turn off adaptive brightness" to "set_system_toggle", "Switch off touch sounds" to "set_system_toggle",
            "What is my brightness?" to "display_status", "Check screen timeout" to "display_status",
            "Tap Brightness" to null, "Type set brightness to 50" to null, "Dim the robot display" to null))
            assertEquals(tool, NativeIntelligence.prefer(ask), ask)
    }

    @Test fun engineAlwaysRequiresOneLiveApprovalEvenInNeverMode() {
        val p = Phone()
        DeskFor("device-settings").use { desk ->
            val platform = object : Platform by desk.platform {
                override fun tools() = systemControls(p)
                override fun permissions() = listOf(Permission("write_settings","Modify system settings","",p.grant,"settings"))
            }
            FakeServer().use { fake ->
                fake.always("/v1/models", """{"data":[{"id":"test-model"}]}""")
                val engine = Engine(platform, 0, null)
                try {
                    engine.config.mind = MindConfig("openai", fake.url + "/v1", "test-model")
                    engine.config.confirm = "never"
                    p.grant = false
                    val self = Self(engine)
                    assertContains(self.about(Sessions.FIRST), "not allowed: Modify system settings")
                    assertContains(self.tools(), "NEEDS ACCESS: Connections")
                    p.grant = true
                    assertContains(self.about(Sessions.FIRST), "- allowed: Modify system settings")
                    val request = "Set brightness to 50%"
                    assertTrue(engine.offered(8192,request).map { it.name }.containsAll(listOf(fixed,"display_status")))
                    val change = Answer(Openai.call("change",fixed,half.compact()))
                    val end = Answer(Openai.words("Finished."))
                    fake.say("/v1/chat/completions", change, end, change, end)
                    Window(engine.port,null).use { w ->
                        w.connect()
                        for ((letter, approved) in listOf("a" to false, "b" to true)) {
                            val job = letter.repeat(32)
                            w.send(json("type" to "holon_start", "id" to job, "mode" to "pre", "content" to request))
                            val ask = w.await("confirm_request")!!
                            assertNull(ask["pause"])
                            assertContains(ask["summary"].str()!!, "50%")
                            w.send(json("type" to "confirm", "job" to job, "id" to ask["id"], "approved" to approved))
                            assertEquals("Finished.", w.turn().first)
                            if (!approved) assertNull(fake.posts("/v1/chat/completions").last().json!!["tools"])
                            assertEquals(if (approved) 1 else 0, p.writes.size)
                        }
                    }
                } finally { engine.stop() }
            }
        }
    }
}
