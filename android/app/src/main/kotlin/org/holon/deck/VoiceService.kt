package org.holon.deck

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import holon.engine.VoiceConversation
import holon.engine.VoiceGate
import kotlin.concurrent.thread

/** A bounded, user-started conversation independent of the WebView. Only one
 * recognizer OR one model request OR one utterance is active at a time. */
class VoiceService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val voice by lazy { Voice(application) }
    private var recognizer: SpeechRecognizer? = null
    private var lock: PowerManager.WakeLock? = null
    private lateinit var conversation: VoiceConversation
    private lateinit var gate: VoiceGate
    private var wake = false
    private var local = false
    private var quiet = 0
    private var running = false
    private var phase = ""
    private var detail = ""
    private val manager get() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    override fun onBind(intent: Intent?): IBinder? = null

    private fun notification(label: String): Notification {
        val stop = PendingIntent.getService(this, 7, Intent(this,VoiceService::class.java).setAction(STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or DeckService.KEPT)
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        @Suppress("DEPRECATION")
        return builder.setSmallIcon(R.drawable.ic_stat).setColor(0xff45e9ec.toInt())
            .setContentTitle("Holon · Voice loop").setContentText(label).setContentIntent(DeckService.toDeck(this))
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(0,"Stop listening",stop).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { end(); return START_NOT_STICKY }
        if (running) return START_NOT_STICKY
        if (intent?.action != START || !Holon.visible || !Holon.platform.unlocked() || Holon.busy() ||
            !Holon.platform.granted("microphone") || !canNotify(this)) {
            end("Open Holon and allow the microphone and notifications first.")
            return START_NOT_STICKY
        }
        wake = intent.getBooleanExtra("wake",false)
        // No automatic fallback. Only the one-session native confirmation
        // may enable the system recognizer for a gated conversation.
        local = Holon.platform.listener().strictOffline || (wake && !intent.getBooleanExtra("systemWake",false))
        if (local && !Holon.platform.listener().hasOnDevice) {
            end("On-device recognition is unavailable. Install a language pack and try again.")
            return START_NOT_STICKY
        }
        try {
            val note = notification("Starting · microphone session")
            if (Build.VERSION.SDK_INT >= 30) startForeground(ID,note,ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(ID,note)
            lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"holon:voice").apply { acquire(LIMIT + 5000L) }
        } catch (_: RuntimeException) {
            end("Android could not start the microphone service. Check permissions.")
            return START_NOT_STICKY
        }
        running = true
        live = this
        gate = VoiceGate(wake)
        conversation = VoiceConversation(Holon.engine)
        handler.postDelayed({ end("Voice session ended after 10 minutes.") }, LIMIT)
        listen()
        return START_NOT_STICKY
    }

    private fun show(state: String, label: String) {
        phase = state
        detail = label
        Holon.activity?.loopState(state,label)
        manager.notify(ID,notification(label))
    }

    private fun listen() {
        if (!running) return
        if (!Holon.platform.granted("microphone") || !canNotify(this) ||
            (!local && Holon.platform.listener().strictOffline)) return end("Speech settings changed. Start a new session.")
        try {
            val source = if (local && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
                else SpeechRecognizer.createSpeechRecognizer(this)
            recognizer = source
            source.setRecognitionListener(Results(source))
            show("starting","Opening microphone…")
            val ask = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1)
            if (Build.VERSION.SDK_INT >= 23) ask.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,true)
            source.startListening(ask)
            handler.postDelayed({ if (recognizer === source) end("Speech service timed out.") },45000)
        } catch (_: RuntimeException) { end("Microphone unavailable. Check Android speech recognition.") }
    }

    private fun releaseMic() {
        val previous = recognizer
        recognizer = null
        try { previous?.cancel() } catch (_: RuntimeException) {}
        try { previous?.destroy() } catch (_: RuntimeException) {}
    }

    private fun retry() {
        if (++quiet >= (if (wake) 12 else 3)) return end("Voice loop stopped after silence.")
        show("starting","Waiting for speech · microphone off")
        handler.postDelayed(::listen,500)
    }

    private inner class Results(val source: SpeechRecognizer) : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            if (source === recognizer) show("hearing",if (wake) "Listening for Hey Holon" else "Listening · speak now")
        }
        override fun onResults(results: Bundle?) {
            if (source !== recognizer) return
            releaseMic()
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            when (val next = gate.hear(text,SystemClock.elapsedRealtime())) {
                VoiceGate.Result.Ignore -> retry()
                VoiceGate.Result.Stop -> end()
                VoiceGate.Result.Ready -> { quiet = 0; speak("Yes?") }
                is VoiceGate.Result.Ask -> {
                    quiet = 0
                    show("thinking","Thinking · microphone off")
                    thread(name="holon-voice-answer") {
                        val response = runCatching { conversation.answer(next.question) }.getOrNull()
                        handler.post {
                            if (running) {
                                if (response == null) end("No answer. Check the model in Connections.")
                                else speak(response)
                            }
                        }
                    }
                }
            }
        }
        override fun onError(error: Int) {
            if (source !== recognizer) return
            releaseMic()
            when (error) {
                SpeechRecognizer.ERROR_SPEECH_TIMEOUT, SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> retry()
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> end("Install the recognition language on this device.")
                else -> end("Recognition failed ($error). Check the microphone and Android speech service.")
            }
        }
        override fun onBeginningOfSpeech() {}
        override fun onEndOfSpeech() {}
        override fun onPartialResults(partialResults: Bundle?) {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    private fun speak(text: String) {
        show("speaking","Speaking · microphone off")
        thread(name="holon-voice-reply") {
            val ok = runCatching { voice.say(text,conversation.abort) }.isSuccess
            handler.post {
                if (running) {
                    if (ok) handler.postDelayed(::listen,450)
                    else end("Check Android text-to-speech and the installed voice.")
                }
            }
        }
    }

    private fun end(message: String = "Voice loop stopped · microphone off") {
        if (running) {
            running = false
            live = null
            handler.removeCallbacksAndMessages(null)
            releaseMic()
            conversation.abort.fire()
            thread(name="holon-voice-release") { voice.release() }
        }
        lock?.let { if (it.isHeld) it.release() }
        lock = null
        Holon.activity?.loopState("",message)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 33) stopForeground(STOP_FOREGROUND_REMOVE) else stopForeground(true)
        stopSelf()
    }

    override fun onDestroy() {
        if (running) end()
        super.onDestroy()
    }

    companion object {
        private const val ID = 8
        private const val CHANNEL = "voice-loop"
        private const val START = "org.holon.deck.VOICE_START"
        private const val STOP = "org.holon.deck.VOICE_STOP"
        private const val LIMIT = 600000L
        @Volatile private var live: VoiceService? = null
        fun active() = live != null
        fun stop() { live?.let { service -> Holon.main.post { if (service.running) service.end() } } }
        fun report(activity: MainActivity) { live?.let { activity.loopState(it.phase,it.detail) } }
        fun canNotify(context: Context): Boolean {
            if (!Holon.platform.granted("notifications")) return false
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return false
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(NotificationChannel(CHANNEL,"Voice loop",NotificationManager.IMPORTANCE_LOW))
                if (manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return false
            }
            return true
        }
        fun start(activity: MainActivity, wake: Boolean, systemWake: Boolean = false) {
            if (Holon.busy() || !Holon.visible || !Holon.platform.unlocked()) return
            val intent = Intent(activity,VoiceService::class.java).setAction(START).putExtra("wake",wake)
                .putExtra("systemWake",systemWake)
            try {
                if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(intent) else activity.startService(intent)
            } catch (_: RuntimeException) { activity.loopState("","Android declined the microphone service.") }
        }
    }
}
