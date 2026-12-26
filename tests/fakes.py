"""
Stand-ins for the two things a deck talks to, so its behavior can be checked
without a harness or a model.

FakePRE     speaks the PRE web server's WebSocket grammar (and the three REST
            endpoints the deck reads) on a loopback port.
FakeEngine  is an OpenAI-compatible endpoint: /v1/models and a streaming
            /v1/chat/completions, with LM Studio's habit of answering 200 to
            paths it does not know.

A message's text scripts the fake harness's reply through !words:
  !think    a reasoning event first         !tool     a bash tool call
  !confirm  an approval request             !slow     tokens arrive slowly
  !drop     the socket dies mid-reply       !freeze   the server goes silent
  !boom     an error event, no `done`
"""

import base64
import hashlib
import json
import socket
import struct
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def _xor(data, key):
    return bytes(b ^ key[i % 4] for i, b in enumerate(data))


class _Closed(Exception):
    pass


class Conn:
    """One accepted WebSocket connection, seen from the server."""

    def __init__(self, sock, leftover=b""):
        self.sock = sock
        self.buf = bytearray(leftover)
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.confirms = {}
        self.confirmed = threading.Event()
        self.session = "web:general"
        self.alive = True

    def _take(self, n):
        while len(self.buf) < n:
            try:
                chunk = self.sock.recv(65536)
            except OSError:
                raise _Closed()
            if not chunk:
                raise _Closed()
            self.buf += chunk
        out = bytes(self.buf[:n])
        del self.buf[:n]
        return out

    def read_frame(self):
        b1, b2 = self._take(2)
        n = b2 & 0x7F
        if n == 126:
            n = struct.unpack(">H", self._take(2))[0]
        elif n == 127:
            n = struct.unpack(">Q", self._take(8))[0]
        masked = bool(b2 & 0x80)
        key = self._take(4) if masked else b""
        payload = self._take(n) if n else b""
        return bool(b1 & 0x80), b1 & 0x0F, (_xor(payload, key) if masked else payload), masked

    def send_frame(self, opcode, payload=b"", fin=True):
        n = len(payload)
        head = bytearray([(0x80 if fin else 0) | opcode])
        if n < 126:
            head.append(n)
        elif n < (1 << 16):
            head.append(126)
            head += struct.pack(">H", n)
        else:
            head.append(127)
            head += struct.pack(">Q", n)
        with self.lock:
            try:
                self.sock.sendall(bytes(head) + payload)
            except OSError:
                self.alive = False

    def send(self, obj, fragment=False):
        data = json.dumps(obj).encode()
        if not fragment or len(data) < 3:
            self.send_frame(0x1, data)
            return
        third = len(data) // 3
        self.send_frame(0x1, data[:third], fin=False)
        self.send_frame(0x9, b"mid")  # control frames may interleave a fragmented message
        self.send_frame(0x0, data[third:2 * third], fin=False)
        self.send_frame(0x0, data[2 * third:], fin=True)

    def close(self):
        self.alive = False
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


PAGE = (b'<!doctype html><meta charset="utf-8"><title>PRE (stand-in)</title><p id="opened"></p>'
        b'<script>document.getElementById("opened").textContent = '
        b'new URLSearchParams(location.search).get("open") || "the page";</script>')


class FakePRE:
    def __init__(self, greet_with_handshake=True, fragment=False, ping=b"", refuse=0,
                 bad_accept=False, confirm_wait=5.0, model="fake-mind", engine_url=""):
        self.greet_with_handshake = greet_with_handshake
        self.fragment = fragment
        self.ping = ping
        self.refuse = refuse
        self.bad_accept = bad_accept
        self.confirm_wait = confirm_wait
        self.provider = {"active": "openai", "type": "openai",
                         "openai": {"base_url": engine_url or "http://127.0.0.1:9/v1", "model": model}}
        self.model_ctx = 131072
        # PRE's router as holon leaves it: off. Switch "enabled" on to get
        # PRE's own behaviour — a short message in a session with no history
        # goes to a fast tier that, on a deck with no such Ollama model,
        # closes the turn without a word.
        self.router = {"enabled": False, "fast_model": "pre-gemma4-fast"}
        self.sessions = {}      # session id → messages sent in it
        self.names = {}         # session id → display name
        self.titled = []        # sessions PRE would have spent model calls naming
        self.deleted = []       # session ids removed with DELETE /api/sessions/<id>
        self.received = []      # every JSON message any client sent
        self.posted = []        # provider configs POSTed to /api/provider
        self.history = [{"role": "user", "content": "an earlier question"},
                        {"role": "assistant", "content": "an **earlier** answer"}]
        self.pongs = []         # payloads of pong frames received
        self.pings = 0          # ping frames received
        self.unmasked = 0       # client frames that arrived unmasked (must stay 0)
        self.headers = {}       # headers of the most recent upgrade request
        self.frozen = False     # True: keep the socket open but answer nothing
        self.conns = []
        self.port = 0
        self._listener = None
        self._listen()

    # ── lifecycle ──

    def _listen(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", self.port))
        s.listen(16)
        self.port = s.getsockname()[1]
        self._listener = s
        threading.Thread(target=self._accept, args=(s,), daemon=True).start()

    def _accept(self, listener):
        while True:
            try:
                sock, _ = listener.accept()
            except OSError:
                return
            threading.Thread(target=self._serve, args=(sock,), daemon=True).start()

    def drop_all(self):
        """Kill every connection; keep listening (a harness that restarted)."""
        for c in list(self.conns):
            c.close()
        self.conns = []

    def pause(self):
        """Stop listening and kill every connection (the cable is out)."""
        listener, self._listener = self._listener, None
        if listener is not None:
            try:
                listener.close()
            except OSError:
                pass
        self.drop_all()

    def resume(self):
        self.frozen = False
        if self._listener is None:
            # The pause left the port free, and on a busy machine another
            # process may be borrowing it as an ephemeral port right now.
            # The client reconnects to this port and no other, so wait it out.
            for _ in range(40):
                try:
                    self._listen()
                    return
                except OSError:
                    time.sleep(0.25)
            self._listen()

    def stop(self):
        self.pause()

    def messages(self, kind):
        return [m for m in self.received if m.get("type") == kind]

    # ── one client ──

    def _serve(self, sock):
        try:
            buf = b""
            while b"\r\n\r\n" not in buf:
                chunk = sock.recv(4096)
                if not chunk:
                    sock.close()
                    return
                buf += chunk
            head, _, rest = buf.partition(b"\r\n\r\n")
            lines = head.decode("latin-1").split("\r\n")
            method, path = lines[0].split(" ")[:2]
            headers = {}
            for line in lines[1:]:
                k, sep, v = line.partition(":")
                if sep:
                    headers[k.strip().lower()] = v.strip()
            if headers.get("upgrade", "").lower() != "websocket":
                body = rest
                want = int(headers.get("content-length") or 0)
                while len(body) < want:
                    chunk = sock.recv(65536)
                    if not chunk:
                        break
                    body += chunk
                self._http(sock, method, path.split("?")[0], body)
                return
            self.headers = headers
            if self.refuse:
                sock.sendall(f"HTTP/1.1 {self.refuse} Refused\r\nContent-Length: 0\r\n\r\n".encode())
                sock.close()
                return
            key = headers.get("sec-websocket-key", "")
            accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
            if self.bad_accept:
                accept = "bm90IGEgd2Vic29ja2V0"
            hello = (b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
                     b"Connection: Upgrade\r\nSec-WebSocket-Accept: " + accept.encode() + b"\r\n\r\n")
            greeting = json.dumps({"type": "buddy_daemon_status", "running": False}).encode()
            frame = bytes([0x81, len(greeting)]) + greeting
            conn = Conn(sock, rest)
            # On the list before a word is sent: a client that has heard the
            # greeting may ask for drop_all() at once, and a connection that
            # was not on the list yet would be left open for good.
            self.conns.append(conn)
            if self.greet_with_handshake:
                sock.sendall(hello + frame)  # one packet: the server speaks first
            else:
                sock.sendall(hello)
                conn.send_frame(0x1, greeting)
            self._loop(conn)
        except (_Closed, OSError):
            pass

    def _http(self, sock, method, path, posted=b""):
        routes = {
            "/api/health": {"ok": True},
            "/api/provider": self.provider,
            "/api/status": {"backend": True, "model_ctx": self.model_ctx},
            "/api/router": self.router,
        }
        kind = "application/json"
        if method == "GET" and path in routes:
            body, status = json.dumps(routes[path]).encode(), "200 OK"
        elif method == "GET" and path == "/":
            # PRE's own page, as far as a link to it needs one: it says which of
            # its settings the address asked for (?open=connections).
            body, status, kind = PAGE, "200 OK", "text/html; charset=utf-8"
        elif method == "POST" and path == "/api/provider":
            cfg = json.loads(posted.decode() or "{}")
            kind = cfg.pop("type", "openai")
            self.provider = {"active": kind, "type": kind, kind: cfg}
            self.posted.append(cfg)
            body, status = b'{"success":true}', "200 OK"
        elif method == "POST" and path == "/api/sessions/new":
            want = json.loads(posted.decode() or "{}")
            sid = f"{want.get('project', 'web')}:{want.get('channel', 'general')}"
            # PRE makes "web:general" when it starts, so a new one never gets that name.
            if sid in self.sessions or sid == "web:general":
                sid += f"-{len(self.sessions) + 1}"
            self.sessions[sid] = []
            body, status = json.dumps({"id": sid}).encode(), "200 OK"
        elif method == "POST" and path.startswith("/api/sessions/") and path.endswith("/rename"):
            sid = urllib.parse.unquote(path[len("/api/sessions/"):-len("/rename")])
            self.names[sid] = json.loads(posted.decode() or "{}").get("name")
            body, status = json.dumps({"id": sid}).encode(), "200 OK"
        elif method == "DELETE" and path.startswith("/api/sessions/"):
            sid = urllib.parse.unquote(path[len("/api/sessions/"):])
            self.deleted.append(sid)
            self.sessions.pop(sid, None)
            self.names.pop(sid, None)
            body, status = json.dumps({"deleted": sid}).encode(), "200 OK"
        else:
            body, status = b'{"error":"not found"}', "404 Not Found"
        sock.sendall(f"HTTP/1.1 {status}\r\nContent-Type: {kind}\r\n"
                     f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode() + body)
        sock.close()

    def _loop(self, conn):
        parts = None
        while True:
            fin, opcode, payload, masked = conn.read_frame()
            if not masked:
                self.unmasked += 1
            if self.frozen:
                continue
            if opcode == 0x8:
                conn.close()
                return
            if opcode == 0x9:
                self.pings += 1
                conn.send_frame(0xA, payload)
                continue
            if opcode == 0xA:
                self.pongs.append(payload)
                continue
            if opcode == 0x1:
                parts = [payload]
            elif opcode == 0x0 and parts is not None:
                parts.append(payload)
            else:
                continue
            if not fin:
                continue
            data, parts = b"".join(parts), None
            try:
                msg = json.loads(data.decode())
            except ValueError:
                continue
            self.received.append(msg)
            kind = msg.get("type")
            if kind == "message":
                said = self.sessions.setdefault(conn.session, [])
                said.append(msg.get("content") or "")
                if conn.session not in self.names:
                    self.titled.append(conn.session)
                fast = bool(self.router.get("enabled")) and len(said) == 1 and len(said[0]) < 80
                threading.Thread(target=self._reply, args=(conn, said[-1], fast), daemon=True).start()
            elif kind == "confirm":
                conn.confirms[msg.get("id")] = bool(msg.get("approved"))
                conn.confirmed.set()
            elif kind == "cancel":
                conn.cancel.set()
            elif kind == "tier":
                conn.send({"type": "tier_result", "success": True, "tier": msg.get("tier"),
                           "message": f"pinned to {msg.get('tier')}"})
            elif kind == "steer":
                conn.send({"type": "steer_applied", "content": msg.get("content")})
            elif kind == "switch_session":
                conn.session = msg.get("sessionId") or "web:general"
                conn.send({"type": "session_history", "sessionId": msg.get("sessionId"),
                           "messages": self.history})

    def _reply(self, conn, content, fast=False):
        conn.cancel.clear()
        send = lambda obj: conn.send(obj, fragment=self.fragment)
        if self.ping:
            conn.send_frame(0x9, self.ping)
        if fast:
            send({"type": "route", "tier": "fast", "reason": "short message, no tool signals",
                  "model": self.router.get("fast_model")})
            send({"type": "done", "stats": {}, "context": {"used": 0, "max": 100, "pct": 0}})
            return
        # PRE reports the standard tier's model as a hard-coded "pre-gemma4".
        send({"type": "route", "tier": "standard", "reason": "fake", "model": "pre-gemma4"})
        if "!think" in content:
            send({"type": "thinking", "content": "let me think"})
        if "!tool" in content:
            send({"type": "tool_call", "name": "bash", "args": {"command": "ls -la"}, "id": "tc_1", "status": "running"})
            send({"type": "tool_result", "id": "tc_1", "name": "bash", "output": "total 0\nfile", "status": "done"})
        if "!fail" in content:
            # A step that finished and did not work: PRE says both.
            send({"type": "tool_call", "name": "screenshot", "args": {}, "id": "tc_f", "status": "running"})
            send({"type": "tool_result", "id": "tc_f", "name": "screenshot", "status": "done", "failed": True,
                  "output": "Error: screenshot is not possible here: PRE is running inside a container, which has no screen"})
        pieces = ["echo: "] + [w + " " for w in content.split(" ")]
        pieces[-1] = pieces[-1].rstrip(" ")
        if "!confirm" in content:
            cid = f"tc_confirm_{len(self.received)}"
            args = {"pid": 4242, "signal": "TERM"}
            send({"type": "tool_call", "name": "process_kill", "args": args, "id": cid, "status": "running"})
            conn.confirmed.clear()
            send({"type": "confirm_request", "id": cid, "tool": "process_kill", "args": args})
            deadline = time.monotonic() + self.confirm_wait
            while cid not in conn.confirms and time.monotonic() < deadline and conn.alive:
                conn.confirmed.wait(0.02)
            approved = conn.confirms.get(cid, False)
            send({"type": "tool_result", "id": cid, "name": "process_kill",
                  "output": "killed" if approved else "Skipped by user",
                  "status": "done" if approved else "skipped"})
            pieces = ["approved" if approved else "denied"]
        if "!drop" in content:
            send({"type": "token", "content": "partial "})
            time.sleep(0.05)
            conn.close()
            return
        if "!freeze" in content:
            self.frozen = True
            return
        if "!boom" in content:
            send({"type": "error", "message": "provider exploded"})
            return
        delay = 0.15 if "!slow" in content else 0.0
        for piece in pieces:
            if conn.cancel.is_set():
                send({"type": "done", "stats": {}, "context": {"used": 0, "max": 100, "pct": 0}, "aborted": True})
                return
            send({"type": "token", "content": piece})
            if delay:
                time.sleep(delay)
        send({"type": "done", "stats": {"eval_count": len(pieces), "tok_s": "42.0"},
              "context": {"used": 10, "max": 100, "pct": 10}})


class FakeEngine:
    """An OpenAI-compatible engine. `quirk_200` answers 200 with an error body
    to unknown paths, as LM Studio does. `loaded` maps model id -> context
    length to stand in for LM Studio's native /api/v0/models."""

    def __init__(self, models=("tiny-reflex",), quirk_200=False, loaded=None, reply=None):
        self.models = list(models)
        self.quirk_200 = quirk_200
        self.loaded = loaded
        self.reply = reply or self._default_reply
        self.requests = []
        self.paths = []
        engine = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _json(self, status, obj):
                body = json.dumps(obj).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _unknown(self):
                if engine.quirk_200:
                    self._json(200, {"error": f"Unexpected endpoint or method. ({self.command} {self.path})"})
                else:
                    self._json(404, {"error": "not found"})

            def do_GET(self):
                engine.paths.append(self.path)
                if self.path == "/v1/models":
                    self._json(200, {"object": "list",
                                     "data": [{"id": m, "object": "model"} for m in engine.models]})
                elif self.path == "/api/v0/models" and engine.loaded is not None:
                    self._json(200, {"data": [
                        {"id": m, "type": "llm",
                         "state": "loaded" if m in engine.loaded else "not-loaded",
                         "loaded_context_length": engine.loaded.get(m)} for m in engine.models]})
                else:
                    self._unknown()

            def do_POST(self):
                engine.paths.append(self.path)
                length = int(self.headers.get("Content-Length") or 0)
                try:
                    body = json.loads(self.rfile.read(length).decode() or "{}")
                except ValueError:
                    body = {}
                if self.path != "/v1/chat/completions":
                    self._unknown()
                    return
                engine.requests.append(body)
                if body.get("model") not in engine.models:
                    self._json(404, {"error": {"message": f"Invalid model identifier \"{body.get('model')}\".",
                                               "code": "model_not_found"}})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                for piece in engine.reply(body):
                    chunk = {"choices": [{"delta": {"content": piece}}]}
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                    self.wfile.flush()
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @staticmethod
    def _default_reply(body):
        last = [m for m in body.get("messages", []) if m.get("role") == "user"][-1]["content"]
        if "disk" in last:
            return ["DEFER\n", "Needs a real ", "disk check."]
        return ["reflex ", "says: ", last]

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


class FakeEars:
    """A speech-to-text service shaped like whisper.cpp's server: a multipart
    POST with a "file" comes in, {"text": ...} goes out. Records what it was
    sent, so a test can check the audio itself."""

    def __init__(self, text=" hello from the fake ears\n", status=200, path="/inference",
                 segments=None, plain_only=False):
        self.text, self.status, self.path = text, status, path
        self.segments = segments        # [(text, no_speech_prob), ...] for the full form
        self.plain_only = plain_only    # True: refuses response_format=verbose_json
        self.requests = []          # {"path", "fields": {name: bytes}, "content_type"}
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                self._send(200, b"ears")

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                ctype = self.headers.get("Content-Type", "")
                fields = {}
                if "boundary=" in ctype:
                    boundary = b"--" + ctype.split("boundary=", 1)[1].encode()
                    for part in body.split(boundary)[1:-1]:
                        head, _, data = part.partition(b"\r\n\r\n")
                        name = head.split(b'name="', 1)[1].split(b'"', 1)[0].decode()
                        fields[name] = data[:-2] if data.endswith(b"\r\n") else data
                fake.requests.append({"path": self.path, "fields": fields, "content_type": ctype})
                if self.path != fake.path:
                    self._send(404, b'{"error": "no such route"}')
                elif fake.status != 200:
                    self._send(fake.status, b'{"error": "ears are unwell"}')
                elif fields.get("response_format") == b"verbose_json" and fake.plain_only:
                    self._send(400, b'{"error": "unknown response_format"}')
                elif fields.get("response_format") == b"verbose_json" and fake.segments is not None:
                    self._send(200, json.dumps({
                        "text": "".join(t for t, _ in fake.segments),
                        "segments": [{"text": t, "no_speech_prob": p} for t, p in fake.segments]}).encode())
                else:
                    self._send(200, json.dumps({"text": fake.text}).encode())

            def _send(self, status, body):
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.httpd.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}{path}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def wait_for(cond, timeout=5.0, step=0.02):
    """Poll until cond() is truthy; return its value, or False on timeout."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = cond()
        if value:
            return value
        time.sleep(step)
    return cond()


class FakeMouth:
    """A text-to-speech service shaped like the deck's mouth (mouth/server.py):
    {"text": ...} comes in at /speak, a WAV goes out. Records what it was asked
    to say."""

    def __init__(self, ready=True, voice="fake-voice", status=200, body=None):
        import io
        import wave
        self.ready, self.voice, self.status = ready, voice, status
        self.said = []
        if body is None:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                w.setparams((1, 2, 22050, 0, "NONE", "PCM"))
                w.writeframes(bytes(2 * 22050 // 5))
            body = buf.getvalue()
        self.body = body
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                self._send(200, "application/json", json.dumps(
                    {"ready": fake.ready, "voice": fake.voice, "error": ""}).encode())

            def do_POST(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                if self.path != "/speak" or fake.status != 200:
                    return self._send(fake.status if self.path == "/speak" else 404, "application/json", b"{}")
                fake.said.append(json.loads(raw.decode("utf-8")).get("text"))
                self._send(200, "audio/wav", fake.body)

            def _send(self, status, kind, body):
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.httpd.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}/speak"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()