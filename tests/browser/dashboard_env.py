"""A fake harness, fake ears and the real dashboard server, for dashboard.js
to drive a browser against. Prints the two ports as one JSON line, then waits.

The second port is a spy: what the harness was sent, what the ears were
sent, and a few switches the driver flips between checks."""
import io, json, os, struct, sys, tempfile, threading, time, urllib.parse, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.dont_write_bytecode = True
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tests"))
sys.path.insert(0, os.path.join(ROOT, "image", "classes", "deck-container", "ambient"))
from fakes import FakeEars, FakeMouth, FakePRE
pre = FakePRE(model="fake-mind", confirm_wait=20)
ears = FakeEars(text=" list the files here\n")
state = tempfile.mkdtemp(prefix="holon-dash-")
os.environ.update(AMBIENT_PRE_PORT=str(pre.port), AMBIENT_HARNESS=f"http://127.0.0.1:{pre.port}",
                  HOLON_TOKEN_FILE="/nonexistent", HOLON_IDENTITY_FILE="/nonexistent",
                  HOLON_STT_URL=ears.url, HOLON_STT_NAME="whisper.cpp · fake",
                  HOLON_SETTINGS_FILE=os.path.join(state, "settings.json"))
# The first-run guide opens by itself on a deck nobody has set up. The checks that are not about it
# run on a deck that was told not to; HOLON_DASH_WELCOME=1 gives the one that is.
os.environ["HOLON_WELCOME"] = "1" if os.environ.get("HOLON_DASH_WELCOME") == "1" else "0"
os.environ.pop("HOLON_TTS_URL", None)           # no voice, unless the check is about one
mouth = FakeMouth() if os.environ.get("HOLON_DASH_MOUTH") == "1" else None
if mouth:
    os.environ["HOLON_TTS_URL"] = mouth.url
os.environ.pop("HOLON_THEME", None)             # a deck nobody dressed: it starts in the look it ships
if os.environ.get("HOLON_DASH_THEME"):          # or the whole run in the look that was asked for
    os.environ["HOLON_THEME"] = os.environ["HOLON_DASH_THEME"]
if os.getenv("HOLON_TEST_STT_URL"):
    url = urllib.parse.urlsplit(os.environ["HOLON_TEST_STT_URL"])
    if url.hostname != "127.0.0.1" or url.path != "/inference":
        raise ValueError("Use the local whisper.cpp server")
    os.environ.update(HOLON_STT_URL=url.geturl(), HOLON_STT_NAME="whisper.cpp · test")
import server
httpd = server.serve(0, "127.0.0.1")
threading.Thread(target=httpd.serve_forever, daemon=True).start()


def heard():
    """What the ears were sent, described: each recording's format, length
    and loudest sample."""
    out = []
    for r in ears.requests:
        try:
            with wave.open(io.BytesIO(r["fields"].get("file", b""))) as w:
                frames = w.readframes(w.getnframes())
                loudest = max(struct.unpack(f"<{len(frames) // 2}h", frames[:len(frames) // 2 * 2]), key=abs, default=0)
                out.append({"rate": w.getframerate(), "channels": w.getnchannels(), "bits": w.getsampwidth() * 8,
                            "seconds": round(w.getnframes() / w.getframerate(), 2),
                            "peak": round(abs(loudest) / 32768, 3)})
        except (wave.Error, EOFError):
            out.append({"error": "not a WAV"})
    return out


class Spy(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/ears":
            data = heard()
        elif url.path == "/ears/text":
            ears.text = urllib.parse.parse_qs(url.query).get("t", [""])[0]
            data = True
        elif url.path == "/ears/off":
            server.STT_URL = ""
            data = True
        elif url.path == "/ears/on":
            server.STT_URL = ears.url
            data = True
        elif url.path == "/mouth":
            data = mouth.said if mouth else None
        elif url.path == "/settings-file":
            try:
                with open(server.SETTINGS_PATH) as f:
                    data = json.load(f)
            except OSError:
                data = None
        else:
            data = pre.received
        body = json.dumps(data).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
spy = ThreadingHTTPServer(("127.0.0.1", 0), Spy)
threading.Thread(target=spy.serve_forever, daemon=True).start()
print(json.dumps({"ambient": httpd.server_address[1], "spy": spy.server_address[1]}), flush=True)
while True: time.sleep(60)
