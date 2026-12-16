#!/usr/bin/env python3
"""
holon_deck.py — v0 deck client for the holon cyberdeck (repurpose track).

A single-file, ZERO-DEPENDENCY bridge between a deck's comms hardware and a
PRE Secure harness. Talks the PRE WebSocket protocol directly over a minimal
stdlib RFC6455 implementation, because a deck should run on bare metal with
nothing but Python.

The physical buttons are not required for v0: this REPL is the software shadow
of the hardware grammar. A USB HID button (see docs/V0-REPURPOSE.md) later
becomes a keystroke into this same prompt — press-to-talk maps to typing,
the approval key maps to the y/N confirm prompt, and the tier knob maps to
/tier. The wire protocol does not change; only the input device does.

Protocol (PRE Secure server.js):
  client -> {type:'message', content}            talk to the agent
  client -> {type:'confirm', id, approved}       answer a confirm_request
  client -> {type:'tier', tier}                  fast|standard|frontier|auto
  client -> {type:'cancel'}                      abort the running turn
  server -> {type:'hello'|'session_history'|...} events
  server -> {type:'confirm_request', id, tool, args, summary}

Usage:
  python3 holon_deck.py --url https://hub.example:7750 \
      --user christopher --password-env PRE_PASSWORD
  # or paste a session cookie directly:
  python3 holon_deck.py --url http://127.0.0.1:7750 --cookie 'pre_session=...'

Env:
  PRE_PASSWORD   password for --user (unless --cookie is given)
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
import urllib.request
from http.cookiejar import CookieJar
from urllib.parse import urlparse


# ── Minimal RFC6455 WebSocket client (stdlib only) ─────────────────────

class MiniWS:
    """Just enough WebSocket to speak PRE's JSON protocol. Text frames,
    masked client->server, unmasked server->client, ping/pong handled."""

    def __init__(self, url: str, cookie: str = "", timeout: float = 300.0):
        p = urlparse(url)
        if p.scheme not in ("ws", "wss"):
            raise ValueError("url must be ws:// or wss://")
        self.host = p.hostname
        self.port = p.port or (443 if p.scheme == "wss" else 80)
        self.tls = p.scheme == "wss"
        self.path = p.path or "/"
        self.cookie = cookie
        self.timeout = timeout
        self._sock = None

    def connect(self):
        raw = socket.create_connection((self.host, self.port), timeout=15)
        if self.tls:
            ctx = ssl.create_default_context()
            # A deck on a private wire to a mind you own may use a self-signed cert.
            # Set HOLON_INSECURE=1 to accept it — sovereignty includes your CA file,
            # but v0 should not punish a LAN cable with certificate ceremony.
            if os.environ.get("HOLON_INSECURE") == "1":
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
            raw = ctx.wrap_socket(raw, server_hostname=self.host)
        self._sock = raw

        key = base64.b64encode(os.urandom(16)).decode()
        headers = [
            f"GET {self.path} HTTP/1.1",
            f"Host: {self.host}:{self.port}",
            "Upgrade: websocket",
            "Connection: Upgrade",
            f"Sec-WebSocket-Key: {key}",
            "Sec-WebSocket-Version: 13",
        ]
        if self.cookie:
            headers.append(f"Cookie: {self.cookie}")
        self._sock.sendall(("\r\n".join(headers) + "\r\n\r\n").encode())
        # Read handshake response (headers end at \r\n\r\n).
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ConnectionError("connection closed during handshake")
            buf += chunk
        status = buf.split(b"\r\n", 1)[0].decode(errors="replace")
        if " 101" not in status:
            raise ConnectionError(f"upgrade failed: {status}")

    def send(self, obj):
        payload = json.dumps(obj).encode()
        header = bytearray([0x81])  # FIN + text frame
        n = len(payload)
        mask = os.urandom(4)
        if n < 126:
            header.append(0x80 | n)
        elif n < (1 << 16):
            header.append(0x80 | 126)
            header += struct.pack(">H", n)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", n)
        header += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def recv(self):
        """Return the next text-frame payload as a dict. Handles ping/pong/close."""
        while True:
            b1, b2 = self._read_exact(2)
            opcode = b1 & 0x0F
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._read_exact(8))[0]
            payload = self._read_exact(length) if length else b""
            if opcode == 0x8:  # close
                raise ConnectionError("server closed the connection")
            if opcode == 0x9:  # ping -> pong
                self._sock.sendall(bytes([0x8A, 0x80 | len(payload)]) + os.urandom(4))
                continue
            if opcode in (0x1, 0x0):  # text / continuation — v0 ignores fragmentation
                try:
                    return json.loads(payload.decode())
                except json.JSONDecodeError:
                    continue

    def _read_exact(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self._sock.recv(n - len(buf))
            if not chunk:
                raise ConnectionError("connection closed")
            buf += chunk
        return buf


# ── PRE Secure login (cookie auth) ─────────────────────────────────────

def pre_login(base_url: str, user: str, password: str) -> str:
    """POST /api/auth/login and return the session cookie header value."""
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/auth/login",
        data=json.dumps({"username": user, "password": password}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    try:
        resp = opener.open(req, timeout=15)
        body = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raise SystemExit(f"login failed: HTTP {e.code}: {e.read().decode()[:200]}")
    # The session cookie lives in the jar; pull it back out for the WS upgrade.
    for c in jar:
        return f"{c.name}={c.value}"
    raise SystemExit(f"login succeeded but no cookie found (response keys: {list(body)})")


# ── The deck REPL — software shadow of the hardware grammar ────────────

def main():
    ap = argparse.ArgumentParser(description="holon v0 deck client")
    ap.add_argument("--url", required=True, help="PRE Secure base URL (http/https)")
    ap.add_argument("--user", help="PRE username (with --password-env or prompt)")
    ap.add_argument("--password-env", default="PRE_PASSWORD",
                    help="env var holding the password (default PRE_PASSWORD)")
    ap.add_argument("--cookie", help="session cookie, skipping login entirely")
    args = ap.parse_args()

    p = urlparse(args.url)
    _tls = p.scheme == "https"
    ws_url = ("wss://" if _tls else "ws://") + f"{p.netloc}/"

    cookie = args.cookie
    if not cookie:
        if not args.user:
            ap.error("either --cookie or --user is required")
        password = os.environ.get(args.password_env)
        if not password:
            import getpass
            password = getpass.getpass(f"PRE password for {args.user}: ")
        cookie = pre_login(args.url, args.user, password)
        print("[deck] authenticated ✓")

    ws = MiniWS(ws_url, cookie=cookie)
    ws.connect()
    print(f"[deck] connected to {p.netloc} — the mind answers ✓")

    import threading
    pending_confirm = {}  # id -> True if awaiting y/N on the main thread

    def reader():
        while True:
            try:
                msg = ws.recv()
            except (ConnectionError, OSError) as e:
                print(f"\n[deck] link down: {e}")
                os._exit(1)
            t = msg.get("type")
            if t == "hello":
                print(f"[deck] hello — user={msg.get('user', {}).get('username', '?')} "
                      f"team={msg.get('team', {}).get('name', '?') if isinstance(msg.get('team'), dict) else msg.get('team')}")
            elif t == "confirm_request":
                pending_confirm[msg["id"]] = True
                print(f"\n┌─ APPROVAL REQUESTED ─────────────────────")
                print(f"│ tool:    {msg.get('tool')}")
                if msg.get("summary"):
                    print(f"│ summary: {msg['summary']}")
                if msg.get("args"):
                    print(f"│ args:    {json.dumps(msg['args'])[:400]}")
                print(f"└─ [y/N] (this prompt is the approval key's software shadow)")
            elif t == "tier_result":
                print(f"[deck] tier: {msg.get('message', msg)}")
            elif t in ("error",):
                print(f"[deck] error: {msg.get('message')}")
            # Streaming agent events (tokens, tool activity) render as they come;
            # v0 prints anything unrecognized compactly so nothing is lost.
            elif t not in ("session_history", "presence"):
                print(json.dumps(msg)[:300])

    threading.Thread(target=reader, daemon=True).start()

    print("[deck] talk to your agent. /tier <fast|standard|frontier|auto>, /cancel, /quit\n")
    while True:
        try:
            line = input("you ▸ ")
        except (EOFError, KeyboardInterrupt):
            ws.send({"type": "cancel"})
            break
        line = line.strip()
        if not line:
            continue
        if line == "/quit":
            break
        if line.startswith("/tier"):
            parts = line.split(maxsplit=1)
            ws.send({"type": "tier", "tier": parts[1] if len(parts) > 1 else "auto"})
            continue
        if line == "/cancel":
            ws.send({"type": "cancel"})
            continue
        # Approval-key shadow: if a confirm is pending, the next plain input
        # answers it — exactly like pressing (or not pressing) the physical key.
        if pending_confirm:
            cid = next(iter(pending_confirm))
            del pending_confirm[cid]
            ws.send({"type": "confirm", "id": cid, "approved": line.lower() in ("y", "yes")})
            print(f"[deck] approval {'granted' if line.lower() in ('y','yes') else 'DENIED'} — "
                  f"the machine's reach into the world is {'open' if line.lower() in ('y','yes') else 'closed'}")
            continue
        ws.send({"type": "message", "content": line})


if __name__ == "__main__":
    main()