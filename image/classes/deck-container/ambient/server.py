#!/usr/bin/env python3
"""
holon ambient dashboard — the deck's screen, when it has one.

A stdlib-only server for one page (index.html, beside this file): presence,
conversation, and approval requests shown with their arguments. The browser
talks to the harness directly over WebSocket; this server hands the page its
connection details and the deck's identity, and nothing else.

It answers only to its own machine. Requests whose Host header is not a
loopback name are refused — that is what stops a page elsewhere on the web
from reaching it by pointing a DNS name at 127.0.0.1 — and the page may not
be framed, so an approve button cannot be dressed up as something else.

Env:
  AMBIENT_PORT         port to serve on (default 7750)
  AMBIENT_PRE_PORT     harness port as the *browser* reaches it (default 7749)
  AMBIENT_HARNESS      harness base URL as *this server* reaches it
                       (default http://127.0.0.1:<AMBIENT_PRE_PORT>)
  AMBIENT_HOSTS        extra Host names to answer to, comma-separated
  HOLON_TOKEN_FILE     bearer token file; only matters if the harness enforces one
  HOLON_IDENTITY_FILE  the deck's self-description (default ~/.pre/holon-deck.json)
"""

import json
import os
import secrets
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PRE_PORT = os.environ.get("AMBIENT_PRE_PORT", "7749")
HARNESS = os.environ.get("AMBIENT_HARNESS", f"http://127.0.0.1:{PRE_PORT}").rstrip("/")
TOKEN_PATH = os.environ.get("HOLON_TOKEN_FILE", os.path.expanduser("~/.pre/auth-token"))
IDENTITY_PATH = os.environ.get("HOLON_IDENTITY_FILE", os.path.expanduser("~/.pre/holon-deck.json"))
ALLOWED_HOSTS = {"localhost", "127.0.0.1"} | {
    h.strip().lower() for h in os.environ.get("AMBIENT_HOSTS", "").split(",") if h.strip()}
SESSION = "web:general"  # the harness's default conversation — shared with its own GUI


def host_name(header):
    """The name part of a Host header: 'localhost:7750' -> 'localhost'."""
    host = (header or "").strip().lower()
    if host.startswith("["):
        return host.split("]", 1)[0] + "]"
    return host.rsplit(":", 1)[0] if ":" in host else host


def read_token():
    try:
        with open(TOKEN_PATH) as f:
            return f.read().strip()
    except OSError:
        return ""


def read_identity():
    try:
        with open(IDENTITY_PATH) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def live_provider():
    """What the harness is wired to right now — it may have been changed in
    its GUI since the deck booted."""
    headers = {}
    token = read_token()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        req = urllib.request.Request(HARNESS + "/api/provider", headers=headers)
        with urllib.request.urlopen(req, timeout=2) as resp:
            prov = json.loads(resp.read().decode("utf-8", "replace"))
        active = prov.get("active") or prov.get("type") or ""
        cfg = prov.get(active) if isinstance(prov.get(active), dict) else {}
        return {"provider": active, "model": cfg.get("model") or "", "url": cfg.get("base_url") or ""}
    except (OSError, ValueError, AttributeError):
        return None


class Handler(BaseHTTPRequestHandler):
    server_version = "holon-ambient"

    def do_GET(self):
        host = host_name(self.headers.get("Host"))
        if host not in ALLOWED_HOSTS:
            self._send(403, "text/plain; charset=utf-8",
                       b"holon: this dashboard answers only to its own machine.\n")
            return
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            self._page(host)
        elif path == "/identity":
            identity = read_identity()
            body = {"deck": identity.get("deck"), "mind": identity.get("mind"), "live": live_provider()}
            self._send(200, "application/json", json.dumps(body).encode())
        else:
            self._send(404, "text/plain; charset=utf-8", b"not found\n")

    def _page(self, host):
        try:
            with open(os.path.join(HERE, "index.html"), encoding="utf-8") as f:
                page = f.read()
        except OSError:
            self._send(500, "text/plain; charset=utf-8", b"holon: index.html is missing\n")
            return
        token = read_token()
        config = {"ws": f"ws://{host}:{PRE_PORT}/" + (f"?token={token}" if token else ""),
                  "session": SESSION}
        nonce = secrets.token_urlsafe(16)
        # "</" cannot appear inside a <script>; nothing else in JSON can end one.
        page = page.replace("/*HOLON_CONFIG*/null", json.dumps(config).replace("</", "<\\/"))
        page = page.replace("__NONCE__", nonce)
        csp = ("default-src 'none'; "
               f"script-src 'nonce-{nonce}'; style-src 'unsafe-inline'; "
               f"connect-src 'self' ws://{host}:{PRE_PORT}; "
               "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self._send(200, "text/html; charset=utf-8", page.encode("utf-8"), csp)

    def _send(self, status, ctype, body, csp="default-src 'none'; frame-ancestors 'none'"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", csp)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass  # the deck does not narrate its own plumbing


def serve(port, bind="0.0.0.0"):
    return ThreadingHTTPServer((bind, port), Handler)


if __name__ == "__main__":
    port = int(os.environ.get("AMBIENT_PORT", "7750"))
    # Binds every interface *inside the container*; compose publishes it on
    # the host's loopback only.
    print(f"[holon] ambient dashboard on http://127.0.0.1:{port}", flush=True)
    serve(port).serve_forever()
