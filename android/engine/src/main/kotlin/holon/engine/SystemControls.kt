package holon.engine

import kotlinx.serialization.json.JsonObject
import kotlin.math.roundToInt

/** Only the Android adapter knows the OS keys. A model cannot supply a raw key or a namespace. */
enum class DeviceSetting(val id: String, val label: String) {
    BRIGHTNESS("brightness", "brightness"),
    TIMEOUT("timeout", "screen timeout"),
    ADAPTIVE("adaptive_brightness", "adaptive brightness"),
    ROTATE("auto_rotate", "auto-rotate"),
    SOUNDS("touch_sounds", "touch sounds"),
    HAPTICS("touch_haptics", "vibrate on tap"),
    DIAL("dial_pad_tones", "dial-pad tones")
}

interface SystemSettings {
    fun canWrite(): Boolean
    fun read(setting: DeviceSetting): Int?
    fun write(setting: DeviceSetting, value: Int): Boolean
    fun interactive(): Boolean
}

private val toggles = DeviceSetting.values().filter { it != DeviceSetting.BRIGHTNESS && it != DeviceSetting.TIMEOUT }
private fun percent(raw: Int) = (raw * 100.0 / 255).roundToInt().coerceIn(1, 100)
private fun exact(args: JsonObject, key: String, range: IntRange) =
    args[key].int()?.takeIf { it in range && args[key].num() == it.toDouble() }

fun systemControls(settings: SystemSettings): List<Tool> = listOf(
    object : Tool("display_status", "Read brightness, adaptive mode, timeout, rotation, touch feedback, dial-pad tones and Modify system settings access. Null means unavailable.", params(), "device") {
        override val harmless get() = true
        override fun run(args: JsonObject, ctx: ToolContext): String {
            val raw = settings.read(DeviceSetting.BRIGHTNESS)
            val timeout = settings.read(DeviceSetting.TIMEOUT)
            return json("action" to name, "state" to if (raw != null && timeout != null) "verified" else "partial",
                "timeoutMs" to timeout, "brightnessSetting" to raw,
                "brightnessPercentOf255" to raw?.takeIf { it in 1..255 }?.let(::percent),
                "toggles" to toggles.associate { it.id to when (settings.read(it)) { 1 -> true; 0 -> false; else -> null } },
                "canWriteSettings" to settings.canWrite(), "interactive" to settings.interactive()).compact()
        }
    },
    SystemChange(settings, "set_brightness", "Set fixed device brightness (1–100% of Android's 255 scale). This turns off adaptive brightness. For relative changes read display_status first.",
        params(listOf("percent"), "percent" to whole("1 to 100, whole percent").with("minimum" to 1, "maximum" to 100))),
    SystemChange(settings, "set_screen_timeout", "Set the idle screen timeout. Device policy may limit actual sleep time.",
        params(listOf("seconds"), "seconds" to whole("15 to 1800 seconds").with("minimum" to 15, "maximum" to 1800))),
    SystemChange(settings, "set_system_toggle", "Switch one supported Android setting on or off. Use adaptive_brightness to resume automatic brightness.",
        params(listOf("setting", "enabled"), "setting" to oneOf("Control", *toggles.map { it.id }.toTypedArray()),
            "enabled" to json("type" to "boolean")))
)

/** Inspect before asking. Engine routes ctx.confirm to a one-time review even in pause/never mode.
 * No pending write survives a trip to Settings. */
internal class SystemChange(
    private val settings: SystemSettings, name: String, description: String, schema: JsonObject
) : Tool(name, description, schema, "device") {
    override fun risk(args: JsonObject) = "Review this device setting before changing it."
    fun permitted() = settings.canWrite()

    private val denied = "Error: Android did not allow this change. The person can open Connections → This device → Modify system settings, allow Holon, then ask again. Do not grant access yourself or retry via screen."
    private fun uncertain(problem: String) = "Error: uncertain system setting. $problem Check display_status on a new request. Do not retry."

    override fun run(args: JsonObject, ctx: ToolContext): String {
        val target: DeviceSetting
        val value: Int
        val invalid = "Error: invalid arguments for $name. Check the tool schema."
        if (args.keys != parameters["properties"].obj()?.keys) return invalid
        when (name) {
            "set_brightness" -> {
                target = DeviceSetting.BRIGHTNESS
                val level = exact(args, "percent", 1..100) ?: return invalid
                value = (level * 255.0 / 100).roundToInt()
            }
            "set_screen_timeout" -> {
                target = DeviceSetting.TIMEOUT
                value = (exact(args, "seconds", 15..1800) ?: return invalid) * 1000
            }
            "set_system_toggle" -> {
                target = toggles.find { it.id == args["setting"].str() } ?: return invalid
                value = if (args["enabled"].bool() ?: return invalid) 1 else 0
            }
            else -> return invalid
        }
        ctx.check()
        if (!permitted()) return denied
        val brightness = target == DeviceSetting.BRIGHTNESS
        val adaptive = DeviceSetting.ADAPTIVE
        val previous = settings.read(target)
        val mode = if (brightness) settings.read(adaptive) else null
        if (previous == null || (brightness && (mode !in 0..1 || previous !in 0..255)) ||
            (target in toggles && previous !in 0..1))
            return "Error: Android did not allow a reliable reading of ${target.label}. Nothing changed. Do not retry."
        fun describe(v: Int) = when (target) {
            DeviceSetting.BRIGHTNESS -> "${percent(v)}% ($v/255)"
            DeviceSetting.TIMEOUT -> "${v / 1000} seconds"
            else -> if (v == 1) "on" else "off"
        }
        val disableAuto = mode == 1
        fun result(changed: Boolean) = json("action" to name, "state" to "verified", "setting" to target.id,
            "changed" to changed, "previous" to previous, "value" to value,
            "units" to if (brightness) "of 255" else if (target == DeviceSetting.TIMEOUT) "ms" else "0=off,1=on",
            "percent" to if (brightness) percent(value) else Skip,
            "adaptiveWasOn" to if (brightness) disableAuto else Skip,
            "adaptiveNowOn" to if (brightness) false else Skip).compact()
        if (previous == value && !disableAuto) return result(false)
        val question = if (disableAuto) "Turn adaptive brightness off and set fixed brightness to ${describe(value)}?"
            else "Change ${target.label} from ${describe(previous)} to ${describe(value)}?"
        if (!ctx.confirm(question)) return "Error: declined change to ${target.label}. Do not try another way."
        ctx.check()
        if (!permitted()) return denied
        if (settings.read(target) != previous || (brightness && settings.read(adaptive) != mode))
            return "Error: declined stale review. The setting changed during approval. Nothing was written. Wait for a new request."

        // Android has no atomic two-key write. Undo our mode switch only if the level is still
        // untouched and we still have authority. Never overwrite a new value or report partial success.
        var switched = false
        fun failed(): String {
            if (switched && !ctx.abort.on && ctx.allowed() && permitted() &&
                settings.read(adaptive) == 0 && settings.read(target) == previous) {
                settings.write(adaptive, 1)
            }
            val level = settings.read(target)
            val detail = if (brightness) " Brightness now ${level?.let { "$it/255" } ?: "unknown"}, adaptive mode ${settings.read(adaptive) ?: "unknown"} (1=on, 0=off)."
                else " Current setting: ${level?.let(::describe) ?: "unknown"}."
            return uncertain("Android did not confirm ${target.label}.$detail")
        }
        if (disableAuto) {
            ctx.check()
            switched = settings.write(adaptive, 0)
            if (!switched || settings.read(adaptive) != 0 || settings.read(target) != previous) return failed()
        }
        if (previous != value) {
            if (ctx.abort.on || !ctx.allowed() || !permitted() || !settings.write(target, value)) return failed()
        }
        if (settings.read(target) != value || (brightness && settings.read(adaptive) != 0)) return failed()
        return result(true)
    }
}
