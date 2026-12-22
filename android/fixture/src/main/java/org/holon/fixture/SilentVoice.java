package org.holon.fixture;

import android.media.AudioFormat;
import android.speech.tts.SynthesisCallback;
import android.speech.tts.SynthesisRequest;
import android.speech.tts.TextToSpeech;
import android.speech.tts.TextToSpeechService;

/** Emulator speech output. Produce a short silent utterance so the real
 * progress callbacks run. Only report whether an expected reply arrived. */
public final class SilentVoice extends TextToSpeechService {
    @Override protected int onIsLanguageAvailable(String l,String c,String v) { return TextToSpeech.LANG_AVAILABLE; }
    @Override protected String[] onGetLanguage() { return new String[]{"eng","USA",""}; }
    @Override protected int onLoadLanguage(String l,String c,String v) { return TextToSpeech.LANG_AVAILABLE; }
    @Override protected void onStop() {}
    @Override protected void onSynthesizeText(SynthesisRequest request,SynthesisCallback callback) {
        String text = request.getCharSequenceText().toString().trim();
        if (text.equals("echo: first question") || text.equals("echo: second question"))
            android.util.Log.i("HolonVoiceFixture", "expected reply");
        if (callback.start(16000, AudioFormat.ENCODING_PCM_16BIT,1) == TextToSpeech.SUCCESS) {
            byte[] silence = new byte[Math.min(callback.getMaxBufferSize(),3200)];
            callback.audioAvailable(silence,0,silence.length);
            callback.done();
        }
    }
}
