#!/usr/bin/env python3
"""The deck's ears on a Windows machine without WSL: a local speech-to-text
server that speaks the OpenAI transcription route.

  POST /v1/audio/transcriptions   multipart: file=<16-bit WAV>,
                                  response_format=json|verbose_json
      -> {"text": ...}, or verbose_json with segments
  GET  /health                    {"model": ..., "ready": true|false, "error": ...}

It uses faster-whisper (CTranslate2) on the CPU and listens on loopback only:
what is said never leaves this machine. The model is fetched once, the first
time it is asked for, and loaded as the server starts.

`holon ears` sets it up and the launcher starts it (app\\windows\\native\\holon.ps1):

  HOLON_VOICE_MODEL   base.en (default), small.en, medium.en, large-v3 ...
  HOLON_VOICE_PORT    8870
  HOLON_VOICE_LANG    en
"""
import io
import json
import os
import re
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL_SIZE = os.environ.get("HOLON_VOICE_MODEL", "base.en")
PORT = int(os.environ.get("HOLON_VOICE_PORT", "8870"))
LANGUAGE = os.environ.get("HOLON_VOICE_LANG", "en")
MAX_BODY = 64 * 1024 * 1024      # no utterance is this long

_model = None
_error = ""
_loading = threading.Lock()


def get_model():
    global _model, _error
    with _loading:
        if _model is None:
            try:
                from faster_whisper import WhisperModel
                print(f"[stt] loading faster-whisper model '{MODEL_SIZE}' ...", flush=True)
                _model = WhisperModel(MODEL_SIZE, device="cpu", compute_type="int8")
                _error = ""
                print("[stt] model ready", flush=True)
            except Exception as e:  # noqa: BLE001 - whatever it is, /health says it
                _error = f"{type(e).__name__}: {e}"
                print(f"[stt] the model could not be loaded: {_error}", flush=True)
                raise
    return _model


def warm():
    try:
        get_model()
    except Exception:  # noqa: BLE001 - already said; a request tries again
        pass


def parse_multipart(body: bytes, content_type: str):
    """Minimal multipart/form-data parser; returns (fields, file_bytes)."""
    m = re.search(r'boundary=([^;]+)', content_type)
    if not m:
        return {}, b""
    boundary = m.group(1).strip().strip('"').encode()
    fields = {}
    file_bytes = b""
    for part in body.split(b"--" + boundary):
        if b"Content-Disposition" not in part:
            continue
        head, _, payload = part.partition(b"\r\n\r\n")
        payload = payload.rstrip(b"\r\n")
        name_m = re.search(rb'name="([^"]+)"', head)
        if not name_m:
            continue
        name = name_m.group(1).decode()
        if name == "file":
            file_bytes = payload
        else:
            fields[name] = payload.decode(errors="replace")
    return fields, file_bytes


def wav_to_float32(data: bytes):
    """Decode a 16-bit PCM WAV into a mono float32 array at 16 kHz."""
    import numpy as np
    with wave.open(io.BytesIO(data), "rb") as w:
        frames = w.readframes(w.getnframes())
        rate = w.getframerate()
        channels = w.getnchannels()
        width = w.getsampwidth()
    if width != 2:
        raise ValueError(f"expected 16-bit WAV, got {width * 8}-bit")
    arr = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        arr = arr.reshape(-1, channels).mean(axis=1)
    if rate != 16000:
        # A linear resample is good enough for speech.
        n_out = int(len(arr) * 16000 / rate)
        x_old = np.linspace(0, 1, len(arr), endpoint=False)
        x_new = np.linspace(0, 1, n_out, endpoint=False)
        arr = np.interp(x_new, x_old, arr).astype(np.float32)
    return arr


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[stt] " + (fmt % args) + "\n")

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/health":
            self._json(200, {"model": MODEL_SIZE, "ready": _model is not None, "error": _error})
        else:
            self._json(404, {"error": "unknown route; use /health or POST /v1/audio/transcriptions"})

    def do_POST(self):
        if not self.path.startswith("/v1/audio/transcriptions"):
            self._json(404, {"error": "unknown route; use /v1/audio/transcriptions"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._json(413 if length > MAX_BODY else 400, {"error": "no audio, or too much of it"})
            return
        body = self.rfile.read(length)
        fields, wav = parse_multipart(body, self.headers.get("Content-Type", ""))
        if not wav:
            self._json(400, {"error": "no audio file in request"})
            return
        try:
            audio = wav_to_float32(wav)
            model = get_model()
            seg_iter, info = model.transcribe(audio, language=LANGUAGE, beam_size=5,
                                              word_timestamps=False, vad_filter=True)
            segments, texts = [], []
            for seg in seg_iter:
                texts.append(seg.text)
                segments.append({"start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text})
            full_text = "".join(texts).strip()
            if fields.get("response_format") == "verbose_json":
                self._json(200, {"task": "transcribe", "language": info.language,
                                 "duration": round(info.duration, 3), "text": full_text, "segments": segments})
            else:
                self._json(200, {"text": full_text})
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": f"transcription failed: {e}"})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[stt] listening on 127.0.0.1:{PORT} (model={MODEL_SIZE})", flush=True)
    threading.Thread(target=warm, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
