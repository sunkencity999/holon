package org.holon.deck

import android.app.Application
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import holon.engine.Listener
import holon.engine.Refused
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The deck's ears on Android: the device's own speech recognition.
 *
 * The page says when the ring is held and when it is let go; the device
 * listens in between, and the words come back as text. Android's recogniser
 * stops by itself at a pause, so while the ring is held it is started again
 * and what it heard is kept, piece after piece.
 *
 * Everything here that touches the recogniser runs on the main thread, as
 * Android requires; the engine's own threads only wait.
 */
class Speech(private val app: Application, private val platform: AndroidPlatform) : Listener {
    private var recognizer: SpeechRecognizer? = null
    private val pieces = ArrayList<String>()
    private var partial = ""
    private var held = false
    private var restarts = 0
    private var offline = true                 // ask for the device's own recognition first; given up if it has none for this language
    private var failure: String? = null
    private var waiting: CountDownLatch? = null

    override val name: String by lazy {
        try {
            @Suppress("DEPRECATION")
            app.packageManager.queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
                .firstOrNull()?.loadLabel(app.packageManager)?.toString()?.takeIf { it.isNotBlank() }
        } catch (e: Exception) { null } ?: "Android speech recognition"
    }

    override fun unavailable(): String? =
        if (SpeechRecognizer.isRecognitionAvailable(app)) null
        else "this device has no speech recognition service (on most phones it comes with the Google app)"

    private fun <T> onMain(body: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return body()
        val done = CountDownLatch(1)
        var out: Result<T>? = null
        Holon.main.post { out = runCatching(body); done.countDown() }
        if (!done.await(5, TimeUnit.SECONDS)) throw Refused("the device's ears did not answer")
        return out!!.getOrThrow()
    }

    override fun start() {
        if (!platform.granted("microphone")) {
            // Android asks now. Its dialog takes the ring out from under the finger, so this
            // press ends here; the next one finds the microphone allowed (or not).
            platform.askPermission("microphone")
            throw Refused("the deck needs the microphone to hear you. Allow it, then hold the ring again")
        }
        onMain {
            drop()
            pieces.clear(); partial = ""; failure = null; restarts = 0
            held = true
            val made = SpeechRecognizer.createSpeechRecognizer(app)
            made.setRecognitionListener(heard)
            recognizer = made
            listen()
        }
    }

    private fun listen() {
        val ask = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, app.packageName)
        if (offline) ask.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        recognizer?.startListening(ask)
    }

    private fun again(afterMs: Long) {
        if (!held || ++restarts > 60) { waiting?.countDown(); return }
        val now = recognizer
        Holon.main.postDelayed({ if (held && recognizer === now) listen() }, afterMs)
    }

    private val heard = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        }

        override fun onResults(results: Bundle?) {
            val said = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
            if (said.isNotEmpty()) pieces.add(said) else if (partial.isNotBlank()) pieces.add(partial.trim())
            partial = ""
            if (held) again(60) else waiting?.countDown()
        }

        override fun onError(error: Int) {
            if (partial.isNotBlank()) { pieces.add(partial.trim()); partial = "" }
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> again(60)       // a silence: go on listening
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> again(250)
                SpeechRecognizer.ERROR_CLIENT -> if (held) again(250) else waiting?.countDown()
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> fail("Android has not let the deck use the microphone")
                SpeechRecognizer.ERROR_AUDIO -> fail("the microphone could not be opened (another app may be using it)")
                else -> {
                    // No recognition on the device itself for this language, or it failed: let the service decide how.
                    if (offline && error in OFFLINE_MISSING) { offline = false; again(60) }
                    else fail(if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT)
                        "this device's speech recognition needs the network, and did not reach it" else "this device's speech recognition failed (code $error)")
                }
            }
        }
    }

    private fun fail(why: String) {
        failure = why
        held = false
        waiting?.countDown()
    }

    /** Let go: the recogniser is told to finish, and is given a few seconds to say what it heard last. */
    override fun stop(): String {
        val wait = CountDownLatch(1)
        val listening = onMain {
            if (recognizer == null) return@onMain false
            waiting = wait
            val was = held
            held = false
            if (was) recognizer?.stopListening() else wait.countDown()
            true
        }
        if (listening) wait.await(4, TimeUnit.SECONDS)
        val (text, why) = onMain {
            if (partial.isNotBlank()) pieces.add(partial.trim())
            val all = pieces.joinToString(" ").trim()
            val why = failure
            drop()
            all to why
        }
        if (text.isEmpty() && why != null) throw Refused(why)
        return text
    }

    override fun cancel() {
        onMain { drop() }
    }

    private fun drop() {
        held = false
        waiting?.countDown()
        waiting = null
        recognizer?.let { try { it.cancel(); it.destroy() } catch (e: Exception) { } }
        recognizer = null
        pieces.clear(); partial = ""; failure = null
    }

    private companion object {
        /** No model for the language on the device, or the device's own recognition is not there. */
        val OFFLINE_MISSING = setOf(SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER, 12, 13)
    }
}
