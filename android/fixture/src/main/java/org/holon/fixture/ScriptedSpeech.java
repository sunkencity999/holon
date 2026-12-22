package org.holon.fixture;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.RemoteException;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;
import java.util.Collections;

/** Emulator input. No audio is read. Each fresh service binding continues
 * the sequence from the previous listening window. */
public final class ScriptedSpeech extends RecognitionService {
    private final Handler main = new Handler(Looper.getMainLooper());
    @Override protected void onStartListening(Intent intent, Callback callback) {
        try { callback.readyForSpeech(new Bundle()); } catch (RemoteException ignored) { return; }
        int i = getSharedPreferences("test",0).getInt("turn",0);
        getSharedPreferences("test",0).edit().putInt("turn",i+1).apply();
        String line = i == 0 ? "unrelated conversation" : i == 1 ? "Hey Holon, first question" :
                i == 2 || i == 5 ? "stop listening" : i == 4 ? "second question" : "first question";
        main.postDelayed(() -> {
            Bundle result = new Bundle();
            result.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION,new ArrayList<>(Collections.singletonList(line)));
            try { callback.results(result); } catch (RemoteException ignored) {}
        }, i > 6 ? 10000 : 1300);
    }
    @Override protected void onCancel(Callback callback) { main.removeCallbacksAndMessages(null); }
    @Override protected void onStopListening(Callback callback) {
        main.removeCallbacksAndMessages(null);
        try { callback.error(SpeechRecognizer.ERROR_NO_MATCH); } catch (RemoteException ignored) {}
    }
}
