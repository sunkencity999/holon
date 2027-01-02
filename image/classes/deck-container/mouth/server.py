#!/usr/bin/env python3
"""
The deck's mouth: text in, speech out, on this machine.

A small server around Piper (https://github.com/OHF-Voice/piper1-gpl), which
runs a voice model on the processor. Only the dashboard talks to it, and only
with the words of a reply the person asked to hear. Nothing is sent anywhere:
the one time this reaches the network is to fetch a voice that is not on disk
yet, from Piper's own collection, when it starts.

  GET  /health   {"ready": bool, "voice": name, "error": str}
  POST /speak    {"text": "..."} in, a WAV recording out

  python3 server.py --voice en_US-lessac-medium --dir <where voices are kept>
                    [--host 127.0.0.1] [--port 8871] [--no-download]
"""
import argparse
import io
import json
import os
import re
import sys
import threading
import wave
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VOICE_NAME = re.compile(r"[a-z]{2,3}_[A-Z]{2}-[A-Za-z0-9_]{1,40}-(?:x_low|low|medium|high)")
MAX_TEXT = 2000          # a few sentences at a time; the dashboard sends a reply in pieces
STATE = {"ready": False, "voice": "", "error": ""}
VOICE = None
LOCK = threading.Lock()  # one utterance at a time: the model is not shared between threads


def piper():
    """Piper's module, by its name of today or of yesterday."""
    warnings.simplefilter("ignore")
    try:
        import piper_tts as module
    except ImportError:
        import piper as module
    return module


def fetch(name, folder):
    """Fetch a voice from Piper's collection into folder. Raises on failure."""
    try:
        from piper_tts.download_voices import download_voice
    except ImportError:
        from piper.download_voices import download_voice
    from pathlib import Path
    download_voice(name, Path(folder))


def load(name, folder, download=True):
    global VOICE
    STATE["voice"] = name
    try:
        if not VOICE_NAME.fullmatch(name):
            raise ValueError("that is not the name of a Piper voice (like en_US-lessac-medium)")
        model = os.path.join(folder, name + ".onnx")
        if not (os.path.isfile(model) and os.path.isfile(model + ".json")):
            if not download:
                raise FileNotFoundError(f"the voice {name} is not in {folder}")
            os.makedirs(folder, exist_ok=True)
            fetch(name, folder)
        voice = piper().PiperVoice.load(model)
        speak(voice, "Ready.")          # the first sentence is the slow one; say it to nobody
        VOICE = voice
        STATE.update(ready=True, error="")
    except Exception as e:              # the deck says why it cannot speak; it does not fall over
        STATE.update(ready=False, error=f"{type(e).__name__}: {e}"[:300])
        print(f"[holon] mouth: {STATE['error']}", file=sys.stderr, flush=True)


def speak(voice, text, options=None):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        if hasattr(voice, "synthesize_wav"):
            if options and ("rate" in options or "pause" in options):
                rate = options.get("rate", 100)
                pause = options.get("pause", 120)
                if type(rate) is not int or type(pause) is not int or not (65 <= rate <= 130 and 0 <= pause <= 500):
                    raise ValueError("Invalid speech pacing")
                cfg = piper().SynthesisConfig(length_scale=100 / rate, sentence_silence=pause / 1000, volume=.86)
                voice.synthesize_wav(text, out, syn_config=cfg)
            else:
                voice.synthesize_wav(text, out)
        else:                           # Piper before 1.3
            voice.synthesize(text, out)
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    server_version = "holon-mouth"

    def _send(self, status, ctype, body):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, "application/json", json.dumps(obj).encode())

    def do_GET(self):
        if self.path == "/health":
            self._json(200, STATE)
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/speak":
            return self._json(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self._json(411, {"error": "a Content-Length is required"})
        if not 0 < length <= 4 * MAX_TEXT + 64:
            self.close_connection = True
            return self._json(413, {"error": "that is more than the mouth says at once"})
        try:
            options = json.loads(self.rfile.read(length).decode("utf-8"))
            text = options["text"]
        except (ValueError, KeyError, TypeError):
            return self._json(400, {"error": 'send {"text": "..."}'})
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            return self._json(400, {"error": f"text is 1 to {MAX_TEXT} characters"})
        if VOICE is None:
            return self._json(503, {"error": STATE["error"] or "the voice is still loading"})
        try:
            with LOCK:
                if options.get("quality") == "high" and not STATE["voice"].endswith("-high"):
                    return self._json(409, {"error": "Install a high quality voice first"})
                audio = speak(VOICE, text, options)
        except Exception as e:
            return self._json(500, {"error": f"{type(e).__name__}: {e}"[:300]})
        self._send(200, "audio/wav", audio)

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description="holon's mouth: a local text-to-speech server")
    ap.add_argument("--voice", default=os.environ.get("HOLON_MOUTH_VOICE", "en_US-lessac-medium"))
    ap.add_argument("--dir", default=os.environ.get("HOLON_MOUTH_DIR", "voices"))
    ap.add_argument("--host", default=os.environ.get("HOLON_MOUTH_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("HOLON_MOUTH_PORT", "8871")))
    ap.add_argument("--no-download", action="store_true", help="never fetch a voice: use what is on disk")
    ap.add_argument("--fetch-only", action="store_true", help="fetch the voice, load it once, and exit")
    args = ap.parse_args()
    if args.fetch_only:
        load(args.voice, args.dir, True)
        print(json.dumps(STATE))
        return 0 if STATE["ready"] else 1
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    # Answer /health at once and load beside it: a voice takes a moment, and a first start may fetch one.
    threading.Thread(target=load, args=(args.voice, args.dir, not args.no_download), daemon=True).start()
    print(f"[holon] mouth on http://{args.host}:{args.port} ({args.voice})", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
