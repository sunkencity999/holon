#!/usr/bin/env python3
"""
holon_deck.py — the deck client: the body's side of the conversation.

One file, stdlib only — a deck should run on bare metal with nothing but
Python. It speaks a PRE harness's WebSocket protocol over a small RFC 6455
client, renders the agent's stream as conversation, turns approval requests
into a y/n prompt (the approval key's software shadow), and when the harness
is unreachable it goes shallow instead of dumb: a reflex model answers, real
requests queue, and the full mind is caught up when the link returns.

Usage
  holon_deck.py                          the harness on this machine (default)
  holon_deck.py --url http://deck:7749   a harness elsewhere on your network
  holon_deck.py --url https://hub --user you      PRE Secure (cookie login)
  holon_deck.py --reflex-url http://127.0.0.1:8080    reflex layer only
  holon_deck.py --say "status?"          one utterance, reply on stdout, exit
  holon_deck.py --doctor                 what mind does this deck really carry?

In the conversation
  plain text       talk to the agent (while it is working: steer it)
  y / n            answer a pending approval request
  /tier <fast|standard|frontier|auto>   /cancel   /status   /help   /quit
  /defer <text>    queue a request for the full mind      /flush   /drop

Wire protocol (PRE web server)
  client -> {type:'message', content}    {type:'confirm', id, approved}
            {type:'tier', tier}  {type:'cancel'}  {type:'steer', content}
  server -> route, thinking, token, tool_call, tool_result, confirm_request,
            done, error, tier_result   (anything else is ignored unless --raw)

Presence — one vocabulary for every surface (prompt, LED, dashboard):
  offline · shallow · listening · thinking · speaking · acting · asking
  --state-file PATH keeps a small JSON file current with it, for an LED
  bridge or a status bar to read.

Layered cognition, concretely
  The deck, not any model, owns continuity. While the link is down the reflex
  layer answers from a digest of the recent conversation; anything it cannot
  do is deferred. When the link returns, the next thing you say carries a
  note of what the full mind missed, and /flush hands it the deferred queue.

Env
  PRE_WEB_PORT, HOLON_PRE_HOST    where the local harness lives (7749, 127.0.0.1)
  HOLON_AUTH_TOKEN                bearer token, only if the harness enforces one
  HOLON_REFLEX_URL, HOLON_REFLEX_MODEL
  HOLON_HOME                      deck state directory (default ~/.holon)
  HOLON_INSECURE=1                accept a self-signed cert on a wire you own
  PRE_PASSWORD                    password for --user
"""

import argparse
import base64
import hashlib
import json
import os
import socket
import ssl
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from urllib.parse import quote, urlparse

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 64 * 1024 * 1024
CONFIRM_TTL = 60.0  # the harness auto-denies an unanswered request after 60s

# Exit codes for --say, so automation can tell how deep the answer was.
EXIT_FULL, EXIT_ERROR, EXIT_NO_MIND, EXIT_SHALLOW = 0, 1, 2, 3


def _clip(text, limit):
    text = str(text)
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _tls_context():
    ctx = ssl.create_default_context()
    # A deck on a private wire to a mind you own may use a self-signed cert.
    # HOLON_INSECURE=1 accepts it: v0 should not punish a LAN cable with
    # certificate ceremony.
    if os.environ.get("HOLON_INSECURE") == "1":
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _urlopen(req, timeout):
    url = req.full_url if isinstance(req, urllib.request.Request) else req
    ctx = _tls_context() if url.startswith("https") else None
    return urllib.request.urlopen(req, timeout=timeout, context=ctx)


def _drain(err):
    """Read an HTTPError's body once and release its socket."""
    if not hasattr(err, "body_text"):
        try:
            err.body_text = err.read().decode("utf-8", "replace")
        except (OSError, ValueError):
            err.body_text = ""
        err.close()
    return err.body_text


def _get_json(url, timeout=3.0, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with _urlopen(req, timeout) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        _drain(e)
        raise


def _post_json(url, obj, headers=None, timeout=5.0):
    send = dict(headers or {})
    send["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=json.dumps(obj).encode(), headers=send, method="POST")
    try:
        with _urlopen(req, timeout) as resp:
            return json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        _drain(e)
        raise


def _http_error_text(err):
    """The server's own explanation of an HTTP error, if it gave one."""
    body = _drain(err)
    try:
        detail = json.loads(body).get("error")
        if isinstance(detail, dict):
            detail = detail.get("message")
        if detail:
            return f"HTTP {err.code}: {detail}"
    except (ValueError, AttributeError):
        pass
    return f"HTTP {err.code}: {_clip(body.strip(), 200)}" if body.strip() else f"HTTP {err.code}"


# ── A small RFC 6455 WebSocket client ──────────────────────────────────

def _xor(data, key):
    n = len(data)
    if not n:
        return b""
    pad = (key * (n // 4 + 1))[:n]
    return (int.from_bytes(data, "big") ^ int.from_bytes(pad, "big")).to_bytes(n, "big")


class UpgradeRefused(ConnectionError):
    """The server answered the handshake with something other than 101."""

    def __init__(self, status, line):
        super().__init__(f"upgrade refused: {line}")
        self.status = status


class MiniWS:
    """Just enough WebSocket to speak PRE's JSON protocol, done correctly:
    fragmented messages are reassembled, pings are answered with their
    payload, and a link that has gone silent is noticed instead of trusted."""

    def __init__(self, url, cookie="", token="", ping_every=10.0, dead_after=30.0,
                 connect_timeout=15.0):
        p = urlparse(url)
        if p.scheme not in ("ws", "wss") or not p.hostname:
            raise ValueError("url must be ws:// or wss://")
        self.host = p.hostname
        self.port = p.port or (443 if p.scheme == "wss" else 80)
        self.tls = p.scheme == "wss"
        self.path = (p.path or "/") + (("?" + p.query) if p.query else "")
        self.cookie = cookie
        self.token = token
        self.ping_every = ping_every
        self.dead_after = dead_after
        self.connect_timeout = connect_timeout
        self._sock = None
        self._buf = bytearray()
        self._parts = None
        self._part_op = 0
        self._last_rx = 0.0
        self._deadline = None
        self._send_lock = threading.Lock()

    def connect(self):
        raw = socket.create_connection((self.host, self.port), timeout=self.connect_timeout)
        try:
            raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            if self.tls:
                raw = _tls_context().wrap_socket(raw, server_hostname=self.host)
            key = base64.b64encode(os.urandom(16)).decode()
            host = f"[{self.host}]" if ":" in self.host else self.host
            lines = [
                f"GET {self.path} HTTP/1.1",
                f"Host: {host}:{self.port}",
                "Upgrade: websocket",
                "Connection: Upgrade",
                f"Sec-WebSocket-Key: {key}",
                "Sec-WebSocket-Version: 13",
            ]
            if self.cookie:
                lines.append(f"Cookie: {self.cookie}")
            if self.token:
                lines.append(f"Authorization: Bearer {self.token}")
            raw.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())

            buf = b""
            while b"\r\n\r\n" not in buf:
                chunk = raw.recv(4096)
                if not chunk:
                    raise ConnectionError("connection closed during handshake")
                buf += chunk
                if len(buf) > 65536:
                    raise ConnectionError("handshake response too large")
            head, _, rest = buf.partition(b"\r\n\r\n")
            head_lines = head.decode("latin-1").split("\r\n")
            status = head_lines[0].split(" ", 2)
            if len(status) < 2 or status[1] != "101":
                code = int(status[1]) if len(status) > 1 and status[1].isdigit() else 0
                raise UpgradeRefused(code, head_lines[0])
            headers = {}
            for line in head_lines[1:]:
                name, sep, value = line.partition(":")
                if sep:
                    headers[name.strip().lower()] = value.strip()
            expect = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
            if headers.get("sec-websocket-accept") != expect:
                raise ConnectionError("handshake answered, but not by a WebSocket server")
        except BaseException:
            raw.close()
            raise
        # The connect timeout must not outlive the handshake: from here the
        # socket wakes every ping_every seconds only to check the link is alive.
        raw.settimeout(self.ping_every)
        self._sock = raw
        # The server may speak first, in the same packet as its 101 — keep it.
        self._buf = bytearray(rest)
        self._last_rx = time.monotonic()

    def send(self, obj):
        self._send_frame(0x1, json.dumps(obj).encode())

    def recv(self, deadline=None):
        """The next JSON message, as a dict. Raises ConnectionError when the
        link closes or falls silent past dead_after — and TimeoutError once
        `deadline` (a time.monotonic() value) passes, if one is given."""
        self._deadline = deadline
        while True:
            fin, opcode, payload = self._read_frame()
            if opcode == 0x8:
                try:
                    self._send_frame(0x8, payload[:2])
                except OSError:
                    pass
                reason = payload[2:].decode("utf-8", "replace")
                raise ConnectionError("server closed the connection" + (f": {reason}" if reason else ""))
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode == 0xA:
                continue
            if opcode in (0x1, 0x2):
                self._parts, self._part_op = [payload], opcode
            elif opcode == 0x0 and self._parts is not None:
                self._parts.append(payload)
                if sum(len(part) for part in self._parts) > MAX_MESSAGE:
                    raise ConnectionError("message too large")
            else:
                continue
            if not fin:
                continue
            data, kind = b"".join(self._parts), self._part_op
            self._parts = None
            if kind != 0x1:
                continue
            try:
                obj = json.loads(data.decode("utf-8"))
            except ValueError:
                continue
            if isinstance(obj, dict):
                return obj

    def close(self):
        sock, self._sock = self._sock, None
        if sock is not None:
            try:
                # Usually wakes a reader blocked in another thread at once;
                # close() alone leaves it asleep until its next timeout.
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass

    def _send_frame(self, opcode, payload=b""):
        n = len(payload)
        head = bytearray([0x80 | opcode])
        if n < 126:
            head.append(0x80 | n)
        elif n < (1 << 16):
            head.append(0x80 | 126)
            head += struct.pack(">H", n)
        else:
            head.append(0x80 | 127)
            head += struct.pack(">Q", n)
        key = os.urandom(4)
        with self._send_lock:
            sock = self._sock
            if sock is None:
                raise ConnectionError("not connected")
            sock.sendall(bytes(head) + key + _xor(payload, key))

    def _read_frame(self):
        b1, b2 = self._take(2)
        n = b2 & 0x7F
        if n == 126:
            n = struct.unpack(">H", self._take(2))[0]
        elif n == 127:
            n = struct.unpack(">Q", self._take(8))[0]
        if n > MAX_MESSAGE:
            raise ConnectionError("frame too large")
        key = self._take(4) if b2 & 0x80 else b""
        payload = self._take(n) if n else b""
        return bool(b1 & 0x80), b1 & 0x0F, (_xor(payload, key) if key else payload)

    def _take(self, n):
        # Bytes stay in _buf across a timeout, so waking to ping mid-frame
        # never loses our place in the stream.
        while len(self._buf) < n:
            sock = self._sock
            if sock is None:
                raise ConnectionError("not connected")
            if self._deadline is not None:
                left = self._deadline - time.monotonic()
                if left <= 0:
                    raise TimeoutError("nothing arrived before the deadline")
                sock.settimeout(min(self.ping_every, left))
            try:
                chunk = sock.recv(65536)
            except socket.timeout:
                if self._deadline is not None and time.monotonic() >= self._deadline:
                    continue
                silent = time.monotonic() - self._last_rx
                if silent >= self.dead_after:
                    raise ConnectionError(f"link silent for {silent:.0f}s")
                self._send_frame(0x9)
                continue
            if not chunk:
                raise ConnectionError("connection closed")
            self._last_rx = time.monotonic()
            self._buf += chunk
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out


# ── PRE Secure login (cookie auth) ─────────────────────────────────────

def pre_login(base_url, user, password):
    """POST /api/auth/login and return the session cookie header value."""
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/auth/login",
        data=json.dumps({"username": user, "password": password}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    jar = CookieJar()
    handlers = [urllib.request.HTTPCookieProcessor(jar)]
    if base_url.startswith("https"):
        handlers.append(urllib.request.HTTPSHandler(context=_tls_context()))
    opener = urllib.request.build_opener(*handlers)
    try:
        resp = opener.open(req, timeout=15)
        body = json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"[deck] login failed: {_http_error_text(e)}")
    except (OSError, ValueError) as e:
        raise SystemExit(f"[deck] login failed: {e}")
    for c in jar:
        return f"{c.name}={c.value}"
    raise SystemExit(f"[deck] login succeeded but no cookie came back (response keys: {list(body)})")


# ── Engines: anything that speaks OpenAI-compatible /v1 ────────────────

def base_v1(url):
    """Accept host:port or a full base URL; return it ending in /v<n>."""
    u = url.strip().rstrip("/")
    if "://" not in u:
        u = "http://" + u
    tail = u.rsplit("/", 1)[-1]
    if not (tail.startswith("v") and tail[1:].isdigit()):
        u += "/v1"
    return u


def engine_models(base):
    """Model ids served at an OpenAI-compatible base URL, or None when it is
    unreachable or is not an engine. The shape is checked on purpose: LM
    Studio answers 200 to any path, so a status code proves nothing."""
    try:
        d = _get_json(base + "/models")
    except (OSError, ValueError):
        return None
    items = d.get("data") if isinstance(d, dict) else None
    if not isinstance(items, list):
        return None
    return [m["id"] for m in items if isinstance(m, dict) and m.get("id")]


def engine_loaded(base):
    """[(id, context_length)] for models actually in memory, where the engine
    can say (LM Studio's native API). Preferring a loaded model means talking
    to the engine never triggers loading a different one."""
    root = base.rsplit("/", 1)[0]
    try:
        d = _get_json(root + "/api/v0/models", timeout=2.0)
    except (OSError, ValueError):
        return []
    items = d.get("data") if isinstance(d, dict) else None
    out = []
    for m in items if isinstance(items, list) else []:
        if (isinstance(m, dict) and m.get("state") == "loaded"
                and m.get("type") in ("llm", "vlm") and m.get("id")):
            out.append((m["id"], m.get("loaded_context_length")))
    return out


class ReflexError(OSError):
    pass


class Reflex:
    """The spinal cord: an OpenAI-compatible endpoint reached directly, with
    no harness in between — no tools, no memory, just a model."""

    LOOPBACK = ("http://127.0.0.1:1234", "http://127.0.0.1:11434", "http://127.0.0.1:8080")

    def __init__(self, url="", model=""):
        self.candidates = [base_v1(url)] if url else [base_v1(u) for u in self.LOOPBACK]
        self.want_model = model
        self.base = ""
        self.model = ""
        self._next_probe = 0.0

    def discover(self, force=False):
        if self.base:
            return True
        now = time.monotonic()
        if not force and now < self._next_probe:
            return False
        self._next_probe = now + 10.0
        for base in self.candidates:
            ids = engine_models(base)
            if ids is None:
                continue
            loaded = [i for i, _ in engine_loaded(base)]
            model = self.want_model or (loaded[0] if loaded else "") or (ids[0] if ids else "")
            if model:
                self.base, self.model = base, model
                return True
        return False

    def forget(self):
        self.base = self.model = ""

    def chat(self, messages, on_piece, max_tokens=512):
        """One streamed turn. Returns the full reply; raises ReflexError."""
        req = urllib.request.Request(
            self.base + "/chat/completions",
            data=json.dumps({"model": self.model, "messages": messages,
                             "stream": True, "max_tokens": max_tokens}).encode(),
            headers={"Content-Type": "application/json"},
        )
        said = []
        try:
            with _urlopen(req, 120) as resp:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        delta = json.loads(payload)["choices"][0].get("delta") or {}
                    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
                        continue
                    piece = delta.get("content")
                    if piece:
                        said.append(piece)
                        on_piece(piece)
        except urllib.error.HTTPError as e:
            raise ReflexError(_http_error_text(e))
        except (OSError, ValueError) as e:
            raise ReflexError(str(e))
        return "".join(said)


REFLEX_SYSTEM = (
    "You are the reflex layer of a holon deck: a model running on the user's "
    "own hardware, reached directly. The link to the deck's full mind is down, "
    "so you are answering in its place for now. You have no tools, no network "
    "and no memory beyond this conversation. Answer briefly and directly from "
    "what you know. If a request needs tools, live data, or more depth than "
    "you can honestly give, reply with the single word DEFER on the first "
    "line, then one sentence on what the full mind should do — the deck will "
    "queue the request for it. Never pretend to have run a command or looked "
    "something up."
)


# ── Terminal output ────────────────────────────────────────────────────

class Out:
    """Serialized output that knows whether the cursor is mid-line, so the
    agent's stream and the deck's own notices never run into each other.
    Reply text goes to `text`; everything else goes to `meta` (the same
    stream in conversation, stderr under --say so stdout is just the reply)."""

    def __init__(self, text=None, meta=None, color=None):
        self.text = text or sys.stdout
        self.meta = meta or self.text
        self.lock = threading.RLock()
        self.midline = False
        if color is None:
            color = bool(getattr(self.meta, "isatty", lambda: False)()) and not os.environ.get("NO_COLOR")
        self.color = color

    def stream(self, s):
        if not s:
            return
        with self.lock:
            self.text.write(s)
            self.text.flush()
            self.midline = not s.endswith("\n")

    def fresh(self):
        with self.lock:
            if self.midline:
                self.text.write("\n")
                self.text.flush()
                self.midline = False

    def line(self, s=""):
        with self.lock:
            self.fresh()
            self.meta.write(s + "\n")
            self.meta.flush()

    def prompt(self, s):
        with self.lock:
            self.fresh()
            self.text.write(s)
            self.text.flush()
            self.midline = True

    def dim(self, s):
        return f"\x1b[2m{s}\x1b[0m" if self.color else s


def _brief_args(args, limit=160):
    if isinstance(args, dict) and isinstance(args.get("command"), str):
        return _clip(args["command"].replace("\n", " ⏎ "), limit)
    if args in (None, "", {}, []):
        return ""
    return _clip(json.dumps(args, ensure_ascii=False), limit)


def _first_line(text, limit=160):
    for line in str(text or "").splitlines():
        if line.strip():
            return _clip(line.strip(), limit)
    return ""


def _span(seconds):
    seconds = int(seconds)
    if seconds < 60:
        return f"{seconds}s"
    if seconds < 3600:
        return f"{seconds // 60}m{seconds % 60:02d}s"
    return f"{seconds // 3600}h{(seconds % 3600) // 60:02d}m"


# ── The deck ───────────────────────────────────────────────────────────

class Deck:
    """One conversation, held by the body. Minds come and go underneath it:
    `depth` is "full" while a harness is linked, "reflex" while only a bare
    model is reachable, "none" when nothing is. The deck — not any model —
    carries the continuity between them."""

    HELP = (
        "  plain text    talk to the agent (while it works: steer it)\n"
        "  y / n         answer a pending approval request\n"
        "  /tier <fast|standard|frontier|auto>    model tier for this session\n"
        "  /cancel       abort the running turn (Ctrl-C does the same)\n"
        "  /defer <text> queue a request for the full mind\n"
        "  /deferred     show the queue      /flush  send it      /drop  discard it\n"
        "  /status       link, depth, mind, queue\n"
        "  /thinking     show or hide the mind's reasoning stream\n"
        "  /raw          show or hide raw protocol events\n"
        "  /quit         leave (Ctrl-D does the same)"
    )

    def __init__(self, connect=None, reflex=None, out=None, target="", http_base="",
                 http_headers=None, home="", state_file="", interactive=True,
                 oneshot=False, show_thinking=False, raw=False):
        self.connect = connect            # () -> an unconnected MiniWS; None = no harness
        self.reflex = reflex
        self.out = out or Out()
        self.target = target
        self.http_base = http_base
        self.http_headers = http_headers or {}
        self.home = home or os.environ.get("HOLON_HOME") or os.path.expanduser("~/.holon")
        self.state_file = state_file
        self.interactive = interactive
        self.oneshot = oneshot
        self.show_thinking = show_thinking
        self.raw = raw
        self.queues = connect is not None and not oneshot  # is there a full mind to defer to?

        self.lock = threading.RLock()
        self.reflex_lock = threading.Lock()
        self.ws = None
        self.depth = "none"               # full | reflex | none
        self.activity = "idle"            # idle | thinking | speaking | acting
        self.turn = None                  # the utterance in flight with the full mind
        self.pending = {}                 # approval id -> {"tool", "args"}
        self.tier = ""
        self.mind = ""                    # the model the harness is wired to, if it says
        self.journal = []                 # recent (speaker, text) with the full mind
        self.missed = []                  # (you, reflex) exchanges the full mind has not seen
        self.reflex_history = []
        self.deferred = self._load_deferred()
        self.down_since = None
        self.away = 0.0                   # how long the last outage lasted
        self.result = ""                  # how the last utterance ended: full|reflex|error|queued
        self.fatal = ""
        self.at_prompt = False
        self.quitting = False
        self.ready = threading.Event()    # the first link attempt has resolved
        self.settled = threading.Event()  # the utterance in flight has ended
        self._wake = threading.Event()
        self._last_presence = None
        self._thread = None

    # ── lifecycle ──

    def start(self):
        if self.connect is None:
            ok = self._reflex_ready(force=True)
            with self.lock:
                self.depth = "reflex" if ok else "none"
            if ok:
                self.out.line(f"[deck] reflex layer online — {self.reflex.model} at {self.reflex.base}")
            else:
                self.out.line("[deck] no reflex engine answering — start one, or pass --reflex-url")
            self.ready.set()
            self._publish()
            return
        self._thread = threading.Thread(target=self._link_loop, daemon=True)
        self._thread.start()

    def stop(self):
        self.quitting = True
        self._wake.set()
        with self.lock:
            ws, self.ws = self.ws, None
        if ws is not None:
            ws.close()
        if self.deferred and self.queues:
            self.out.line(f"[deck] {len(self.deferred)} deferred request(s) kept in "
                          f"{self._deferred_path()} — offered again next time")
        with self.lock:
            self.depth, self.activity = "none", "idle"
            self.pending.clear()
        self._publish()

    def run(self):
        """The conversation loop. Returns when the human leaves."""
        self.start()
        self.ready.wait(20)
        if self.interactive:
            self.out.line(self.out.dim("[deck] /help for commands · Ctrl-D to leave"))
        self._prompt()
        while not self.quitting:
            try:
                line = sys.stdin.readline()
                if line == "":
                    break
                with self.out.lock:
                    if self.at_prompt:
                        self.at_prompt = False
                        self.out.midline = False
                self.handle_line(line)
                if not self.interactive:
                    self._wait_turn()
            except KeyboardInterrupt:
                if not self._interrupt():
                    break
        self.out.fresh()
        self.stop()

    def _wait_turn(self):
        """Piped input has nobody to read a prompt: take one line at a time,
        and block until the mind has answered it or needs a y/n."""
        while not self.quitting:
            with self.lock:
                if self.turn is None or self.pending:
                    return
            time.sleep(0.05)

    # ── the link to the full mind ──

    def _link_loop(self):
        backoff, first = 1.0, True
        while not self.quitting:
            ws = self.connect()
            try:
                ws.connect()
            except (OSError, ValueError) as e:
                if isinstance(e, UpgradeRefused) and e.status in (401, 403):
                    self.fatal = ("the harness refused this deck (HTTP %d) — it enforces a token: "
                                  "set HOLON_AUTH_TOKEN, or log in with --user / --cookie" % e.status)
                    self._link_lost(e, first, final=True)
                    self.ready.set()
                    return
                if first:
                    self._link_lost(e, first=True)
                    self.ready.set()
                first = False
                self._wake.wait(backoff)
                backoff = min(backoff * 2, 30.0)
                continue
            self._link_up(ws, first)
            first = False
            self.ready.set()
            since = time.monotonic()
            try:
                while True:
                    msg = ws.recv()
                    try:
                        self._on_event(msg)
                    except Exception as e:  # one odd event must not end the conversation
                        self._line(self.out.dim(f"  · ignored an event the deck could not read ({e})"))
            except (OSError, ValueError) as e:
                ws.close()
                if self.quitting:
                    return
                self._link_lost(e, first=False)
            if time.monotonic() - since >= 5.0:
                backoff = 1.0
            else:  # a link that drops as soon as it forms: do not hammer it
                self._wake.wait(backoff)
                backoff = min(backoff * 2, 30.0)

    def _link_up(self, ws, first):
        mind = self._learn_mind()
        with self.lock:
            self.ws = ws
            self.depth = "full"
            self.mind = mind
            self.away = time.monotonic() - self.down_since if self.down_since else 0.0
            self.down_since = None
            queued = len(self.deferred)
        named = f" ({mind})" if mind else ""
        if first or not self.away:
            self.note(f"[deck] connected — the mind answers ✓{named}")
        else:
            self.note(f"[deck] link restored after {_span(self.away)} — the full mind is back{named}")
        if queued and not self.oneshot:
            self.note(f"[deck] {queued} deferred request(s) waiting — /flush sends them to the "
                      "full mind, /drop discards them")
        self._publish()

    def _link_lost(self, err, first, final=False):
        with self.lock:
            self.ws = None
            turn = self._take_turn()
            self.pending.clear()
            if self.down_since is None:
                self.down_since = time.monotonic()
        shallow = self._reflex_ready(force=True)
        with self.lock:
            self.depth = "reflex" if shallow else "none"
            self.activity = "idle"
        where = f" at {self.target}" if self.target else ""
        why = self.fatal if final else str(err)
        if first:
            lead = f"[deck] no harness{where} ({why})"
        else:
            lead = f"[deck] link down ({why})"
        if shallow:
            tail = (f" — going shallow: the reflex layer ({self.reflex.model}) answers"
                    + ("" if final else " until the full mind is back"))
        elif final:
            tail = " — and no reflex engine is answering"
        else:
            tail = (" — and no reflex engine is answering. Nothing to think with yet; "
                    "what you type will queue. Retrying quietly.")
        self.note(lead + tail)
        self._publish()
        if turn is not None:
            self._orphaned(turn)

    def _orphaned(self, turn):
        """The link died with an utterance in flight. It is not lost: queue it
        for the full mind, and let the reflex layer take a first pass now."""
        text = turn["text"]
        if self.oneshot:
            if self.depth == "reflex":
                threading.Thread(target=self._reflex_turn, args=(text,), daemon=True).start()
            else:
                self._finish("queued")
            return
        self._defer(text)
        self.note("[deck] your request was in flight — queued for the full mind")
        if self.depth == "reflex":
            threading.Thread(target=self._orphan_reflex, args=(text,), daemon=True).start()
        else:
            self._finish("queued")
            self._prompt()

    def _orphan_reflex(self, text):
        self._reflex_turn(text)
        self._prompt()

    def _learn_mind(self):
        """Ask the harness which model it is wired to. Best effort."""
        if not self.http_base:
            return ""
        try:
            prov = _get_json(self.http_base + "/api/provider", timeout=2.0, headers=self.http_headers)
            active = prov.get("active") or prov.get("type") or ""
            cfg = prov.get(active)
            return str(cfg.get("model") or "") if isinstance(cfg, dict) else ""
        except (OSError, ValueError, AttributeError):
            return ""

    def _reflex_ready(self, force=False):
        return self.reflex is not None and self.reflex.discover(force=force)

    # ── events from the full mind ──

    def _on_event(self, msg):
        kind = msg.get("type")
        if self.raw:
            self._line(self.out.dim(_clip(json.dumps(msg, ensure_ascii=False), 400)))
        with self.lock:
            turn = self.turn

        if kind == "token":
            text = msg.get("content") or ""
            if turn is not None and text:
                turn["reply"].append(text)
                self._act("speaking")
                self._stream(text)
        elif kind == "thinking":
            if turn is not None:
                self._act("thinking")
                if self.show_thinking:
                    self._stream(self.out.dim(msg.get("content") or ""))
                elif not turn.get("thought"):
                    turn["thought"] = True
                    self._line(self.out.dim("  … thinking"))
        elif kind == "route":
            # Routes are broadcast to every client; only ours is worth a line.
            if turn is not None and not turn.get("routed"):
                turn["routed"] = True
                with self.lock:
                    self.tier = msg.get("tier") or ""
                reason = msg.get("reason")
                self._line(self.out.dim(f"  · {self.tier}" + (f" — {reason}" if reason else "")))
        elif kind == "tool_call":
            if turn is not None:
                turn["acted"] = True
            self._act("acting")
            self._line(self.out.dim(f"  ⚙ {msg.get('name')}  {_brief_args(msg.get('args'))}".rstrip()))
        elif kind == "tool_result":
            with self.lock:
                self.pending.pop(msg.get("id"), None)
            # "done" only says the step finished. A harness that also says how
            # it went (failed: true) is believed: a failed step is not "done".
            status = "failed" if msg.get("failed") is True else (msg.get("status") or "done")
            first = _first_line(msg.get("output"))
            self._line(self.out.dim(f"    ↳ {status}" + (f": {first}" if first else "")))
        elif kind == "confirm_request":
            self._ask(msg)
        elif kind == "done":
            self._turn_done(msg)
        elif kind == "error":
            self._line(f"[deck] the harness reported an error: {msg.get('message')}")
            self._turn_done(None)
        elif kind == "tier_result":
            self.note(f"[deck] tier: {msg.get('message', msg)}")
        elif kind == "steer_applied":
            self._line(self.out.dim("  · steer applied"))
        elif kind == "hello":
            user = (msg.get("user") or {}).get("username", "?") if isinstance(msg.get("user"), dict) else "?"
            team = msg.get("team")
            team = team.get("name", "?") if isinstance(team, dict) else team
            self.note(f"[deck] hello — user={user}" + (f" team={team}" if team else ""))
        self._publish()

    def _line(self, text):
        """A line from the event stream. Any prompt that was up is displaced."""
        with self.out.lock:
            self.at_prompt = False
            self.out.line(text)

    def _stream(self, text):
        with self.out.lock:
            self.at_prompt = False
            self.out.stream(text)

    def _act(self, activity):
        with self.lock:
            self.activity = activity

    def _take_turn(self):
        """Claim the in-flight utterance. Exactly one caller gets it."""
        with self.lock:
            turn, self.turn = self.turn, None
            return turn

    def _turn_done(self, msg):
        turn = self._take_turn()
        with self.lock:
            self.pending.clear()
            self.activity = "idle"
        if turn is None:
            return
        reply = "".join(turn["reply"])
        self._remember("you", turn["text"])
        if reply:
            self._remember("mind", reply)
        if msg is not None:
            stats = msg.get("stats") if isinstance(msg.get("stats"), dict) else {}
            context = msg.get("context") if isinstance(msg.get("context"), dict) else {}
            bits = []
            if stats.get("eval_count") is not None:
                bits.append(f"{stats['eval_count']} tokens")
            if stats.get("tok_s"):
                bits.append(f"{stats['tok_s']} tok/s")
            if context.get("pct") is not None:
                bits.append(f"ctx {context['pct']}%")
            if msg.get("aborted"):
                bits.append("cancelled")
            bits.append(f"{time.monotonic() - turn['t0']:.1f}s")
            self._line(self.out.dim("  · " + " · ".join(bits)))
        silent = msg is not None and not reply.strip() and not turn.get("acted") and not msg.get("aborted")
        if silent:
            # The harness closed the turn without a word or a tool call. That
            # is a failure somewhere behind it, and must not pass for an answer.
            self._line("[deck] the harness finished the turn without saying anything — "
                       "`--doctor` will say where it went")
        self._finish("full" if msg is not None and not silent else "error")
        self._publish()
        self._prompt()

    def _finish(self, result):
        self.result = result
        self.settled.set()

    def _remember(self, who, text):
        with self.lock:
            self.journal.append((who, text))
            del self.journal[:-12]

    # ── approvals: the key's software shadow ──

    def _ask(self, msg):
        cid = msg.get("id")
        tool = msg.get("tool") or "?"
        args = msg.get("args")
        with self.lock:
            ws = self.ws
            if not self.oneshot:
                self.pending[cid] = {"tool": tool, "args": args}
        self._line("┌─ APPROVAL REQUESTED ─────────────────────")
        self._line(f"│ tool:   {tool}")
        if msg.get("summary"):
            self._line(f"│ why:    {_clip(msg['summary'], 300)}")
        if isinstance(args, dict):
            for name, value in args.items():
                shown = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
                self._line(f"│ {_clip(name, 12) + ':':<8}{_clip(shown.replace(chr(10), ' ⏎ '), 300)}")
        elif args not in (None, ""):
            self._line(f"│ args:   {_clip(json.dumps(args, ensure_ascii=False), 300)}")
        if self.oneshot:
            # An agent must never approve its own actions, and --say has no
            # human at the key.
            self._send(ws, {"type": "confirm", "id": cid, "approved": False})
            self._line("└─ denied: nobody is at the key in --say mode")
            return
        self._line(f"└─ y to approve, n to deny — the harness denies it by itself in {int(CONFIRM_TTL)}s")
        timer = threading.Timer(CONFIRM_TTL, self._expire, args=(cid,))
        timer.daemon = True
        timer.start()
        self._prompt()

    def _expire(self, cid):
        with self.lock:
            req = self.pending.pop(cid, None)
        if req is not None:
            self.note(f"[deck] approval window closed — {req['tool']} was denied by the harness")
            self._publish()

    def _answer(self, text):
        low = text.lower()
        if low in ("y", "yes"):
            approved = True
        elif low in ("n", "no", ""):
            approved = False
        else:
            self.out.line("[deck] an approval is waiting — answer y or n (what you typed was not sent)")
            self._settle()
            return
        with self.lock:
            if not self.pending:
                return
            cid = next(iter(self.pending))
            req = self.pending.pop(cid)
            ws = self.ws
        self._send(ws, {"type": "confirm", "id": cid, "approved": approved})
        self.out.line(f"[deck] {'approved' if approved else 'denied'} — {req['tool']}")
        self._publish()
        self._settle()

    # ── what the human says ──

    def handle_line(self, line):
        text = line.strip()
        with self.lock:
            asking = bool(self.pending)
        if asking and not text.startswith("/"):
            self._answer(text)
        elif not text:
            self._settle()
        elif text.startswith("/"):
            self._command(text)
        else:
            self.say(text)

    def say(self, text):
        with self.lock:
            ws, busy = self.ws, self.turn is not None
        if ws is not None and busy:
            # The mind is mid-turn; a second message would start a competing
            # turn on the same session. Steering is the harness's verb for this.
            if self._send(ws, {"type": "steer", "content": text}):
                self.out.line(self.out.dim("  · steering the running turn"))
            return
        if ws is not None:
            digest, seen = self._digest()
            with self.lock:
                self.turn = {"text": text, "reply": [], "t0": time.monotonic()}
                self.activity = "thinking"
                self.settled.clear()
            self._publish()
            if self._send(ws, {"type": "message", "content": digest + text}):
                with self.lock:
                    del self.missed[:seen]
                return
            # The link died under us. Whoever claims the turn handles it.
            if self._take_turn() is None:
                return
            with self.lock:
                self.activity = "idle"
        self.settled.clear()
        if self._reflex_ready():
            with self.lock:
                self.depth = "reflex" if self.ws is None else self.depth
            self._reflex_turn(text)
        elif not self.queues:
            if self.connect is None:
                self.out.line("[deck] the reflex engine is not answering — is it running?")
            self._finish("queued")
        else:
            self._defer(text)
            self.out.line(f"[deck] no mind reachable — queued for the full mind ({len(self.deferred)} waiting)")
            self._finish("queued")
        self._settle()

    def _reflex_turn(self, text):
        """One exchange with the reflex layer. Returns True if it answered."""
        with self.reflex_lock:
            with self.lock:
                history = list(self.reflex_history[-20:])
                recent = list(self.journal[-6:])
                self.activity = "speaking"
            self._publish()
            system = REFLEX_SYSTEM
            if recent:
                system += ("\n\nFor context, the last exchanges with the full mind before the "
                           "link dropped:\n" + "\n".join(f"{who}: {_clip(t, 500)}" for who, t in recent))
            messages = [{"role": "system", "content": system}] + history + [{"role": "user", "content": text}]
            try:
                reply = self.reflex.chat(messages, self.out.stream)
            except ReflexError as e:
                self.reflex.forget()
                with self.lock:
                    self.activity = "idle"
                    if self.ws is None:
                        self.depth = "none"
                if self.queues:
                    self._defer(text)
                self.out.line(f"[deck] the reflex layer failed ({e})"
                              + (" — queued for the full mind" if self.queues else ""))
                self._finish("queued")
                self._publish()
                return False
            finally:
                self.out.fresh()
            with self.lock:
                self.reflex_history += [{"role": "user", "content": text},
                                        {"role": "assistant", "content": reply}]
                del self.reflex_history[:-20]
                self.missed.append((text, reply))
                del self.missed[:-20]
                self.activity = "idle"
            self.out.line(self.out.dim(f"  · reflex layer · {self.reflex.model}"))
            if reply.lstrip().upper().startswith("DEFER") and self.queues:
                if self._defer(text):
                    self.out.line(f"[deck] queued for the full mind ({len(self.deferred)} waiting)")
            self._finish("reflex")
            self._publish()
            return True

    def _digest(self):
        """What the full mind missed while the reflex layer covered for it —
        carried on the next utterance, never sent on its own."""
        with self.lock:
            missed = list(self.missed)
            away = self.away
        if not missed:
            return "", 0
        model = self.reflex.model if self.reflex and self.reflex.model else "a small local model"
        span = f" for {_span(away)}" if away else ""
        lines = [f"[deck note — the link to you was down{span}. The deck's reflex layer ({model}) "
                 "answered in your place; you have not seen this exchange:"]
        for you, reflex in missed[-12:]:
            lines.append(f"  me: {_clip(you, 600)}")
            lines.append(f"  reflex: {_clip(reflex, 600)}")
        lines.append("Correct anything the reflex layer got wrong, if it matters. End of note.]")
        return "\n".join(lines) + "\n\n", len(missed)

    # ── the deferred queue ──

    def _deferred_path(self):
        return os.path.join(self.home, "deferred.json")

    def _load_deferred(self):
        try:
            with open(self._deferred_path()) as f:
                data = json.load(f)
            return [str(x) for x in data if isinstance(x, str) and x.strip()] if isinstance(data, list) else []
        except (OSError, ValueError):
            return []

    def _save_deferred(self):
        path = self._deferred_path()
        try:
            os.makedirs(self.home, mode=0o700, exist_ok=True)
            tmp = path + ".tmp"
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump(self.deferred, f)
            os.replace(tmp, path)
        except OSError:
            pass

    def _defer(self, text):
        with self.lock:
            if text in self.deferred:
                return False
            self.deferred.append(text)
            self._save_deferred()
        self._publish()
        return True

    def _flush(self):
        with self.lock:
            queue, ws, busy = list(self.deferred), self.ws, self.turn is not None
        if not queue:
            self.out.line("[deck] nothing is deferred")
        elif ws is None:
            self.out.line("[deck] the link is still down — they stay queued")
        elif busy:
            self.out.line("[deck] the mind is mid-turn — flush when it finishes")
        else:
            body = ("While the link to you was down I asked for the following. Please handle "
                    "them now; if you already finished any of them before the link dropped, "
                    "just give me the result.\n"
                    + "\n".join(f"{i}. {item}" for i, item in enumerate(queue, 1)))
            with self.lock:
                self.deferred = []
                self._save_deferred()
            self.out.line(self.out.dim(f"  · sending {len(queue)} deferred request(s)"))
            self.say(body)
            return
        self._settle()

    # ── commands ──

    def _command(self, text):
        name, _, arg = text.partition(" ")
        arg = arg.strip()
        with self.lock:
            ws = self.ws
        if name in ("/quit", "/q", "/exit"):
            self.quitting = True
            return
        if name == "/help":
            self.out.line(self.HELP)
        elif name == "/cancel":
            if ws is None or not self._send(ws, {"type": "cancel"}):
                self.out.line("[deck] nothing to cancel — no link to the full mind")
        elif name == "/tier":
            if ws is None or not self._send(ws, {"type": "tier", "tier": arg or "auto"}):
                self.out.line("[deck] tiers belong to the full mind — the link is down")
        elif name == "/defer":
            if not arg:
                self.out.line("[deck] usage: /defer <what the full mind should do>")
            elif self._defer(arg):
                self.out.line(f"[deck] queued for the full mind ({len(self.deferred)} waiting)")
            else:
                self.out.line("[deck] already queued")
        elif name == "/deferred":
            if not self.deferred:
                self.out.line("[deck] nothing is deferred")
            for i, item in enumerate(self.deferred, 1):
                self.out.line(f"  {i}. {_clip(item, 200)}")
        elif name == "/flush":
            self._flush()
            return
        elif name == "/drop":
            with self.lock:
                n = len(self.deferred)
                self.deferred = []
                self._save_deferred()
            self.out.line(f"[deck] dropped {n} deferred request(s)")
            self._publish()
        elif name == "/status":
            self._status()
        elif name == "/thinking":
            self.show_thinking = not self.show_thinking
            self.out.line(f"[deck] reasoning stream {'shown' if self.show_thinking else 'hidden'}")
        elif name == "/raw":
            self.raw = not self.raw
            self.out.line(f"[deck] raw events {'on' if self.raw else 'off'}")
        else:
            self.out.line(f"[deck] unknown command {name} — /help lists them")
        self._settle()

    def _status(self):
        p = self.presence()
        if self.depth == "full":
            self.out.line(f"[deck] depth: full — harness {self.target}"
                          + (f" · mind: {self.mind}" if self.mind else "")
                          + (f" · tier: {self.tier}" if self.tier else ""))
        elif self.depth == "reflex":
            self.out.line("[deck] depth: shallow — the reflex layer is answering"
                          + (f"; still trying {self.target}" if self.connect and not self.fatal else ""))
        else:
            self.out.line("[deck] depth: none — no mind reachable"
                          + (f"; still trying {self.target}" if self.connect and not self.fatal else ""))
        if self.fatal:
            self.out.line(f"       {self.fatal}")
        if self.reflex is None:
            self.out.line("       reflex: disabled")
        elif self.reflex.base:
            self.out.line(f"       reflex: {self.reflex.model} at {self.reflex.base}")
        else:
            self.out.line("       reflex: no engine found yet")
        self.out.line(f"       deferred: {p['deferred']} · presence: {p['state']}")

    # ── plumbing ──

    def _send(self, ws, obj):
        if ws is None:
            return False
        try:
            ws.send(obj)
            return True
        except (OSError, ValueError):
            return False

    def _interrupt(self):
        """Ctrl-C: stop what is happening; when nothing is, leave."""
        with self.lock:
            ws, busy = self.ws, self.turn is not None
            speaking = self.activity != "idle"
        if busy and ws is not None:
            self._send(ws, {"type": "cancel"})
            self.out.line("[deck] cancelling the turn …")
            return True
        if speaking:
            with self.lock:
                self.activity = "idle"
            self.out.line("[deck] interrupted")
            self._publish()
            self._prompt()
            return True
        return False

    def presence(self):
        with self.lock:
            if self.pending:
                state = "asking"
            elif self.activity != "idle":
                state = self.activity
            elif self.depth == "full":
                state = "listening"
            elif self.depth == "reflex":
                state = "shallow"
            else:
                state = "offline"
            if self.depth == "full":
                mind = self.mind
            elif self.depth == "reflex" and self.reflex:
                mind = self.reflex.model
            else:
                mind = ""
            return {"state": state, "depth": self.depth, "tier": self.tier, "mind": mind,
                    "pending_approvals": len(self.pending), "deferred": len(self.deferred)}

    def _publish(self):
        if not self.state_file:
            return
        p = self.presence()
        with self.lock:
            if p == self._last_presence:
                return
            self._last_presence = dict(p)
            p["ts"] = int(time.time())
            tmp = self.state_file + ".tmp"
            try:
                with open(tmp, "w") as f:
                    json.dump(p, f)
                os.replace(tmp, self.state_file)
            except OSError:
                pass

    def note(self, text):
        """A line from the deck itself; puts the prompt back if it was up."""
        with self.out.lock:
            was = self.at_prompt
            self.at_prompt = False
            self.out.line(text)
            if was:
                self._prompt()

    def _prompt(self):
        if not self.interactive or self.quitting:
            return
        with self.lock:
            if self.pending:
                text = "approve? [y/N] ▸ "
            elif self.depth == "full":
                text = "you ▸ "
            elif self.depth == "reflex":
                text = "you (shallow) ▸ "
            else:
                text = "you (offline) ▸ "
        with self.out.lock:
            self.out.prompt(text)
            self.at_prompt = True

    def _settle(self):
        """Put the prompt back, unless the full mind is mid-turn — then its
        `done` will, or a pending approval needs it now."""
        with self.lock:
            waiting = self.turn is not None and not self.pending
        if not waiting:
            self._prompt()


# ── --say: one utterance, for scripts ──────────────────────────────────

def one_shot(deck, text, timeout):
    deck.start()
    deck.ready.wait(20)
    deck.settled.clear()
    deck.say(text)
    if not deck.settled.wait(timeout):
        with deck.lock:
            ws = deck.ws
        deck._send(ws, {"type": "cancel"})
        deck.out.line(f"[deck] no answer within {int(timeout)}s — cancelled")
        deck.stop()
        return EXIT_ERROR
    deck.out.fresh()
    result = deck.result
    deck.stop()
    if result == "full":
        return EXIT_FULL
    if result == "reflex":
        deck.out.line("[deck] answered by the reflex layer — the full mind was unreachable")
        return EXIT_SHALLOW
    if result == "queued":
        deck.out.line("[deck] no mind reachable")
        return EXIT_NO_MIND
    return EXIT_ERROR


# ── --doctor: what does this deck actually carry? ──────────────────────

def measure(base, model, max_tokens=48):
    """(seconds to first token, tokens per second) for a short completion.
    Stream chunks stand in for tokens — close enough to tell 4 tok/s from 40."""
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps({"model": model, "stream": True, "max_tokens": max_tokens,
                         "messages": [{"role": "user", "content": "Count from one to twenty in words."}]}).encode(),
        headers={"Content-Type": "application/json"},
    )
    t0 = time.monotonic()
    first, last, n = None, None, 0
    with _urlopen(req, 120) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:") or line[5:].strip() == "[DONE]":
                continue
            try:
                delta = json.loads(line[5:])["choices"][0].get("delta") or {}
            except (ValueError, KeyError, IndexError, TypeError, AttributeError):
                continue
            # Thinking counts too. Engines name it differently: llama.cpp and
            # DeepSeek say reasoning_content, vLLM and OpenRouter say reasoning.
            if delta.get("content") or delta.get("reasoning_content") or delta.get("reasoning"):
                last = time.monotonic()
                first = first or last
                n += 1
    if not n:
        raise ReflexError("the engine returned no tokens")
    rate = (n - 1) / (last - first) if n > 1 and last > first else 0.0
    return first - t0, rate


TURN_PROBE = "Reply with the single word: ready"


def harness_turn(connect, http_base="", headers=None, text=TURN_PROBE, timeout=180.0):
    """One real turn through the harness, start to finish: the same path a
    typed message takes, in a session of its own so it neither reads nor
    leaves anything in the person's conversation. A new session and a short
    message is also exactly what a new deck's first "hello" looks like.

    Returns {"reply", "tier", "seconds", "error", "context"}; error is ""
    when the harness closed the turn itself, whatever it said, and context
    is the harness's own account of how full the mind's context then was."""
    session = f"holon:doctor-{int(time.time()):x}"
    if http_base:
        # A session the harness already knows by name: it then skips the
        # model calls it would otherwise spend inventing a title for it.
        try:
            made = _post_json(http_base + "/api/sessions/new", {"project": "holon", "channel": "doctor"},
                              headers).get("id")
            if isinstance(made, str) and made:
                session = made
                _post_json(http_base + "/api/sessions/" + quote(session, safe="") + "/rename",
                           {"name": "holon doctor"}, headers)
        except (OSError, ValueError, AttributeError):
            pass
    out = {"reply": "", "tier": "", "seconds": 0.0, "error": "", "context": {}}
    ws = connect()
    t0 = time.monotonic()
    deadline = t0 + timeout
    try:
        ws.connect()
        ws.send({"type": "switch_session", "sessionId": session})
        ws.send({"type": "message", "content": text})
        parts = []
        while True:
            msg = ws.recv(deadline)
            kind = msg.get("type")
            if kind == "token":
                parts.append(msg.get("content") or "")
            elif kind == "route" and not out["tier"]:
                out["tier"] = str(msg.get("tier") or "")
            elif kind == "confirm_request":
                # Nothing the doctor asks needs a tool; whatever this is, no.
                ws.send({"type": "confirm", "id": msg.get("id"), "approved": False})
            elif kind == "error":
                out["error"] = str(msg.get("message") or "the harness reported an error")
                break
            elif kind == "done":
                if isinstance(msg.get("context"), dict):
                    out["context"] = msg["context"]
                break
        out["reply"] = "".join(parts).strip()
    except (OSError, ValueError, AttributeError) as e:
        if time.monotonic() >= deadline:
            out["error"] = f"no reply within {timeout:g}s"
            try:
                ws.send({"type": "cancel"})     # do not leave the mind working on it
            except (OSError, ValueError):
                pass
        else:
            out["error"] = str(e) or type(e).__name__
    finally:
        ws.close()
    out["seconds"] = time.monotonic() - t0
    if http_base:
        req = urllib.request.Request(http_base + "/api/sessions/" + quote(session, safe=""),
                                     headers=headers or {}, method="DELETE")
        try:
            _urlopen(req, 5).close()
        except urllib.error.HTTPError as e:
            _drain(e)
        except (OSError, ValueError):
            pass
    return out


def doctor(http_base, headers=None, say=print, speed=True, connect=None, turn_timeout=180.0):
    """Check the claim "this deck carries a mind" against what is measurably
    true: is the harness up, what is it wired to, does that engine serve that
    model, how fast — and, given a way to connect, does a message sent
    through the harness come back. Returns 0 when the deck can think."""
    def row(label, text):
        say(f"  {label:<9} {text}")

    def turn_fails(so_far="the engine answers"):
        """Send one real message through the harness. Rows are printed either
        way; returns True when it did not come back."""
        try:
            router = _get_json(http_base + "/api/router", headers=headers)
        except (OSError, ValueError):
            router = {}
        routed = isinstance(router, dict) and router.get("enabled")
        fast = str(router.get("fast_model") or "") if routed else ""
        turn = harness_turn(connect, http_base, headers, timeout=turn_timeout)
        tier = f" ({turn['tier']} tier)" if turn["tier"] else ""
        if turn["reply"] and not turn["error"]:
            row("turn", f"✓ a message through the harness came back in {turn['seconds']:.1f}s{tier}: "
                        f"\"{_clip(_first_line(turn['reply']), 60)}\"")
            used, most = turn["context"].get("used"), turn["context"].get("max")
            if isinstance(used, int) and isinstance(most, int) and most > 0 and used * 2 > most:
                # The harness's own prompt is most of what this mind can hold.
                row("", f"that one short turn filled {used} of the mind's {most} tokens — "
                        "little room is left for a conversation; give the mind more context")
        else:
            row("turn", f"✗ a message through the harness "
                        + (f"failed{tier}: {turn['error']}" if turn["error"] else f"came back empty{tier}"))
            if turn["tier"] == "fast" and fast:
                row("", f"PRE's router sent it to its fast tier, which always calls \"{fast}\" on a local "
                        "Ollama — not the mind wired above")
                row("verdict", f"{so_far}, but short messages never reach the mind. Switch the router "
                               "off (PRE settings, or delete router.json in the deck's data and restart)")
            elif "context" in turn["error"].lower() and any(w in turn["error"].lower()
                                                               for w in ("exceed", "too long", "maximum")):
                row("verdict", "the mind's context is smaller than the harness's own prompt, so no turn "
                               "can fit — load the model with more context (holon's own mind tier: "
                               "MIND_CTX=32768 ./install.sh --mind)")
            elif turn["error"].startswith("no reply within"):
                row("verdict", f"{so_far}, but a full turn did not finish in time — "
                               "a first turn carries the harness's whole prompt; give it longer with --timeout")
            else:
                row("verdict", f"{so_far}, but a message sent through the harness does not come "
                               "back — `docker compose logs harness` has the reason")
            return True
        return False

    say("holon doctor — what this deck actually carries")
    try:
        _get_json(http_base + "/api/health", headers=headers)
    except (OSError, ValueError) as e:
        row("harness", f"✗ nothing answering at {http_base} ({e})")
        row("verdict", "no harness — start it with image/classes/deck-container/install.sh")
        return 1
    row("harness", f"✓ {http_base}")

    try:
        prov = _get_json(http_base + "/api/provider", headers=headers)
    except urllib.error.HTTPError as e:
        row("provider", f"✗ {_http_error_text(e)}"
            + (" — the harness enforces a token; set HOLON_AUTH_TOKEN" if e.code == 401 else ""))
        return 1
    except (OSError, ValueError) as e:
        row("provider", f"✗ {e}")
        return 1
    active = prov.get("active") or prov.get("type") or "ollama"
    cfg = prov.get(active) if isinstance(prov.get(active), dict) else {}
    base, model = str(cfg.get("base_url") or ""), str(cfg.get("model") or "")
    if not base:
        row("provider", f"✗ {active} — no mind has been wired (the harness is on its built-in default)")
        row("verdict", "the harness is up but carries no mind — re-run install.sh to wire one")
        return 1
    row("provider", f"{active} → {base}   model: {model or '(none)'}")

    # The harness names its engine from where *it* stands. Translate that to
    # where *we* stand before probing.
    here = urlparse(http_base).hostname or "127.0.0.1"
    host = urlparse(base).hostname or ""
    probe = base.replace("host.docker.internal", here, 1) if host == "host.docker.internal" else base
    ids = engine_models(probe)
    if ids is None and probe != base:
        # Run inside the container, the harness's own name for it is the right one.
        ids = engine_models(base)
        probe = base if ids is not None else probe
    if ids is None and host != "localhost" and "." not in host and ":" not in host:
        # A compose service name: the engine lives beside the harness, out of
        # reach from here. The harness can still be asked to use it.
        row("engine", f"? {host} is a name only the deck's own network resolves — not checked from here")
        if connect is None:
            row("verdict", "harness and wiring look right; the engine could not be verified from outside")
            return 0
        if turn_fails("the wiring looks right"):
            return 1
        row("verdict", f"this deck carries {model} — and it answers")
        return 0
    if ids is None:
        row("engine", f"✗ {probe} is not answering as an OpenAI-compatible engine")
        row("verdict", "the deck cannot think: its engine is down or unreachable")
        return 1
    row("engine", f"✓ {probe}   serves {len(ids)} model(s)")

    if model not in ids:
        row("mind", f"✗ the wired model \"{model}\" is not served by this engine")
        if ids:
            row("", "it serves: " + ", ".join(ids[:6]) + (" …" if len(ids) > 6 else ""))
        row("verdict", "the deck cannot think: every request will be refused. "
                       "Re-run install.sh (or pass --model) to wire a real model id")
        return 1
    loaded = dict(engine_loaded(probe))
    ctx = loaded.get(model)
    row("mind", f"✓ {model}" + (f"   context {ctx}" if ctx else "")
        + ("" if not loaded or model in loaded else "   (not loaded yet — first request will load it)"))
    try:
        budget = _get_json(http_base + "/api/status", headers=headers).get("model_ctx")
    except (OSError, ValueError, AttributeError):
        budget = None
    if ctx and budget and budget > ctx:
        row("context", f"✗ the harness budgets {budget} tokens but the engine loaded {ctx} — "
                       "long conversations will be cut off; reload the model with more context "
                       "or lower the budget")
    elif budget:
        row("context", f"✓ harness budget {budget}" + (f" within the engine's {ctx}" if ctx else ""))

    # "Within budget" is not "enough": a deck built as a bigger body but
    # carrying a lean-loaded model meets the ceiling in a working session.
    cls = deck_class()
    floor = {"full": 32768, "mid": 32768, "thin": 16384}.get(cls)
    if floor and ctx and ctx < floor:
        row("context", f"⚠ the engine holds only {ctx} tokens — a {cls}-class deck deserves "
                       f"at least {floor}; multi-turn tool work will hit the ceiling. "
                       "Reload the model with more context unless this is deliberate")

    if speed:
        try:
            ttft, rate = measure(probe, model)
            row("speed", f"first token {ttft:.2f}s" + (f" · ≈{rate:.0f} tok/s" if rate else ""))
        except (OSError, ValueError) as e:
            row("speed", f"✗ a test completion failed: {e}")
            row("verdict", "the deck is wired correctly but the engine would not complete a request")
            return 1

    if connect is not None and turn_fails():
        return 1
    row("verdict", f"this deck carries {model} — and it answers")
    return 0


# ── Entry point ────────────────────────────────────────────────────────

def _deck_data_paths(name):
    """Where a local install keeps a file in the deck's PRE data dir."""
    here = os.path.dirname(os.path.abspath(__file__))
    for path in (os.path.join("~/.pre", name),
                 os.path.join("~/.holon", name),
                 os.path.join("data", "pre", name),
                 os.path.join(here, "..", "image", "classes", "deck-container", "data", "pre", name)):
        yield os.path.expanduser(path)


def deck_class():
    """What body this deck was built for ('full'/'mid'/'thin'), per the
    identity file mind_probe.py writes — or None when we can't tell."""
    for path in _deck_data_paths("holon-deck.json"):
        try:
            with open(path) as f:
                ident = json.load(f)
            cls = (ident.get("body") or {}).get("class")
            if cls:
                return cls
        except (OSError, ValueError):
            continue
    return None


def find_token():
    """A bearer token for the local harness, if one is lying where a local
    install would have put it. PRE only enforces it under PRE_REQUIRE_AUTH=1;
    by default, being on this machine is the whole credential."""
    for path in _deck_data_paths("auth-token"):
        try:
            with open(os.path.expanduser(path)) as f:
                token = f.read().strip()
            if token:
                return token
        except OSError:
            continue
    return ""


def build_parser():
    ap = argparse.ArgumentParser(
        description="holon deck client — talk to the mind your deck carries",
        epilog="With no arguments it talks to the harness on this machine (port 7749).")
    where = ap.add_argument_group("where the mind is")
    where.add_argument("--local-pre", action="store_true",
                       help="the harness on this machine (the default)")
    where.add_argument("--url", help="base URL of a harness elsewhere (http/https)")
    where.add_argument("--user", help="PRE Secure username (password from --password-env or a prompt)")
    where.add_argument("--password-env", default="PRE_PASSWORD",
                       help="env var holding the password (default PRE_PASSWORD)")
    where.add_argument("--cookie", help="PRE Secure session cookie, skipping login")
    where.add_argument("--token", help="bearer token, if the harness enforces one")
    shallow = ap.add_argument_group("the reflex layer")
    shallow.add_argument("--reflex-url", metavar="URL",
                         help="OpenAI-compatible endpoint for the reflex layer (default: look on "
                              "loopback). Given alone, the deck runs reflex-only.")
    shallow.add_argument("--reflex-model", metavar="ID", help="model id to ask the reflex engine for")
    shallow.add_argument("--no-reflex", action="store_true", help="never fall back to a reflex layer")
    mode = ap.add_argument_group("modes")
    mode.add_argument("--say", metavar="TEXT",
                      help="send one utterance, print the reply, exit "
                           "(0 full mind, 3 reflex layer, 2 no mind, 1 error)")
    mode.add_argument("--timeout", type=float, default=None,
                      help="seconds --say waits for an answer (default 600), "
                           "or --doctor for its test turn (default 180)")
    mode.add_argument("--doctor", action="store_true",
                      help="check what mind this deck actually carries, and that it answers")
    mode.add_argument("--state-file", metavar="PATH",
                      help="keep a JSON presence file current (for an LED bridge or status bar)")
    mode.add_argument("--thinking", action="store_true", help="show the mind's reasoning stream")
    mode.add_argument("--raw", action="store_true", help="also print raw protocol events")
    return ap


def main(argv=None):
    ap = build_parser()
    args = ap.parse_args(argv)

    reflex = None
    if not args.no_reflex:
        reflex = Reflex(args.reflex_url or os.environ.get("HOLON_REFLEX_URL", ""),
                        args.reflex_model or os.environ.get("HOLON_REFLEX_MODEL", ""))

    token = (args.token or os.environ.get("HOLON_AUTH_TOKEN", "")).strip()
    cookie = ""
    reflex_only = bool(args.reflex_url) and not args.local_pre and not args.url
    if reflex_only:
        http_base = ws_url = ""
    elif args.url:
        p = urlparse(args.url if "://" in args.url else "http://" + args.url)
        if p.scheme not in ("http", "https") or not p.netloc:
            ap.error("--url must be an http:// or https:// base URL")
        http_base = f"{p.scheme}://{p.netloc}"
        ws_url = ("wss://" if p.scheme == "https" else "ws://") + p.netloc + "/"
        cookie = args.cookie or ""
        if not cookie and args.user:
            password = os.environ.get(args.password_env)
            if not password:
                import getpass
                password = getpass.getpass(f"PRE password for {args.user}: ")
            cookie = pre_login(http_base, args.user, password)
            print("[deck] authenticated ✓")
    else:
        host = os.environ.get("HOLON_PRE_HOST", "127.0.0.1")
        port = os.environ.get("PRE_WEB_PORT", "7749")
        http_base = f"http://{host}:{port}"
        ws_url = f"ws://{host}:{port}/"
        # A token found on this machine is only ever offered to this machine.
        token = token or find_token()

    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if cookie:
        headers["Cookie"] = cookie

    if args.doctor:
        if not http_base:
            ap.error("--doctor needs a harness: use it with --local-pre or --url")
        return doctor(http_base, headers, turn_timeout=args.timeout or 180.0,
                      connect=lambda: MiniWS(ws_url, cookie=cookie, token=token))

    connect = (lambda: MiniWS(ws_url, cookie=cookie, token=token)) if ws_url else None
    oneshot = args.say is not None
    out = Out(sys.stdout, sys.stderr) if oneshot else Out()
    deck = Deck(connect=connect, reflex=reflex, out=out, target=ws_url, http_base=http_base,
                http_headers=headers, state_file=args.state_file or "",
                interactive=not oneshot and sys.stdin.isatty(), oneshot=oneshot,
                show_thinking=args.thinking, raw=args.raw)
    if oneshot:
        return one_shot(deck, args.say, args.timeout or 600.0)
    deck.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
