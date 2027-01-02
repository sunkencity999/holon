package org.holon.deck

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.PowerManager
import android.provider.Settings.System
import holon.engine.DeviceSetting
import holon.engine.SystemSettings

/** A closed mapping of typed controls to public System settings. Unsupported or policy-blocked
 * settings must be distinguishable from a stored zero. Never create an absent switch. */
class AndroidSettings(private val app: Application, private val platform: AndroidPlatform) : SystemSettings {
    override fun canWrite() = platform.granted(AndroidPlatform.WRITE_SETTINGS)
    override fun interactive() = (app.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive

    @Suppress("DEPRECATION")
    private fun key(setting: DeviceSetting): String? = when (setting) {
        DeviceSetting.BRIGHTNESS -> System.SCREEN_BRIGHTNESS
        DeviceSetting.ADAPTIVE -> System.SCREEN_BRIGHTNESS_MODE
        DeviceSetting.TIMEOUT -> System.SCREEN_OFF_TIMEOUT
        DeviceSetting.ROTATE -> System.ACCELEROMETER_ROTATION
        DeviceSetting.SOUNDS -> System.SOUND_EFFECTS_ENABLED
        DeviceSetting.HAPTICS -> if (Build.VERSION.SDK_INT < 33) System.HAPTIC_FEEDBACK_ENABLED else null
        DeviceSetting.DIAL -> System.DTMF_TONE_WHEN_DIALING
    }

    override fun read(setting: DeviceSetting): Int? {
        val key = key(setting) ?: return null
        return try { System.getInt(app.contentResolver, key, -1).takeIf { it >= 0 } }
        catch (_: RuntimeException) { null }
    }

    override fun write(setting: DeviceSetting, value: Int): Boolean {
        val key = key(setting) ?: return false
        return try { canWrite() && System.putInt(app.contentResolver, key, value) }
        catch (_: RuntimeException) { false }
    }
}
