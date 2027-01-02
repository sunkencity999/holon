package holon.engine

/** Routing is a preference. Never resurrect a disabled or unavailable capability. */
object NativeIntelligence {
    private val explicit = Regex("""(?i)\b(robot|buddy|stack.?chan|show me how|screenshot|visually|use (?:the )?(?:screen|gui|mouse)|walk me through)\b""")
    // A setting mentioned as a label or text to enter is not a request to
    // read or change it. Keep screen control in the first tool list.
    private val interaction = Regex(
        """(?i)\b(?:tap|click|press|swipe|scroll|long[_ -]press|type(?! of\b)|typing|enter|paste|fill in|search (?:in |the )?(?:settings|field|box|bar|for)|screen tool|tool screen)\b"""
    )
    private val targets = listOf(
        "set_system_toggle" to """(?:enable|disable|toggle|switch|turn|set|resume|restore)\b.{0,30}\b(?:auto(?:matic)?[- ]?(?:rotate|rotation|brightness)|adaptive brightness|touch (?:sounds?|haptics|feedback)|haptic feedback|vibrate on tap|dial[- ]?pad (?:tones?|sounds?))|(?:auto[- ]?rotate|adaptive brightness|touch sounds|dial[- ]?pad tones) (?:on|off)""",
        "set_brightness" to """(?:set|change|adjust|increase|decrease|raise|lower|turn|reduce|boost|fix|dim)\b.{0,32}\bbrightness|brightness (?:up|down|(?:to |at )?\d+)|(?:dim|brighten) (?:my |the |this )?(?:screen|display|phone)|make (?:my |the |this )?(?:screen|display|phone) (?:dimmer|brighter)""",
        "set_screen_timeout" to """(?:set|change|adjust|increase|decrease|raise|lower|extend|shorten)\b.{0,30}\b(?:screen|display) (?:sleep|time[- ]?out)|(?:screen|display) (?:sleep|turn off|time[- ]?out) (?:to |after |of )?\d+""",
        "set_volume" to """(?:set|change|increase|decrease|raise|lower|turn|mute)\b.{0,35}\bvolume|volume (?:to |at )?\d+""",
        "device_status" to """battery|volume|free (?:space|storage)|device status|storage space""",
        "display_status" to """(?:screen|display) (?:sleep|time[- ]?out)|brightness|auto[- ]?(?:rotate|rotation)|touch (?:sounds?|haptics|feedback)|haptic feedback|vibrate on tap|dial[- ]?pad (?:tones?|sounds?)""",
        "set_alarm" to """(?:schedule|set|create|add)\b.{0,26}\balarm""",
        "set_timer" to """(?:start|set|create)\b.{0,38}\btimer""",
        "torch" to """flashlight|torch""",
        "media_key" to """(?:pause|resume|skip|stop) (?:the )?(?:music|track|playback)""",
        "contacts_find" to """look up (?:a |the )?contact|find (?:a |the )?contact""",
        "calendar_events" to """what.{0,20}on my calendar|(?:read|list|check) (?:my )?calendar""",
        "notify" to """(?:show|send|post) (?:me |a )?(?:a )?notification""",
        "open_map" to """(?:open|show|find) .{1,60} on (?:the )?map""",
        "list_apps" to """installed apps|list (?:my )?apps""",
        "open_app" to """(?:launch|open) (?:the )?app"""
    ).map { (tool, pattern) -> tool to Regex("""(?i)\b(?:$pattern)\b""") }
    fun prefer(request:String):String? {
        val text=request.take(1500)
        if(explicit.containsMatchIn(text)||interaction.containsMatchIn(text))return null
        return targets.firstOrNull { it.second.containsMatchIn(text) }?.first
    }
    fun order(available:List<Tool>,request:String,first:Boolean):List<Tool>{
        val preferred=prefer(request)?:return available
        val tool=available.find { it.name==preferred }?:return available
        return listOf(tool)+available.filter { it.name!=preferred && (!first || it.name!="screen") }
    }
    fun hold(text:String,skipped:Boolean)=
        (skipped && (text.startsWith("The person did not approve") || text.startsWith("Stopped by the person"))) ||
        text.startsWith("Error: uncertain",true) || text.startsWith("Error: Android did not allow") ||
        text.startsWith("Error: Android has not let the deck") ||
        text.startsWith("Error: declined",true)
}
