#!/usr/bin/env python3
"""
holon ambient dashboard — the deck's screen, when it has one.

A single stdlib-only server that serves one page: conversation with your
agent, beautiful typography, and an inline approval prompt. No frameworks,
no build step, no telemetry — the same discipline as the deck client.

The browser talks to the PRE harness directly over WebSocket; this server
only injects the connection config (host + token) into the page. The token
comes from the mounted auth-token file: the filesystem permission is the
auth, here too.

Env:
  AMBIENT_PORT       port to serve on (default 7750)
  AMBIENT_PRE_PORT   harness WS port on the host (default 7749)
"""
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

TOKEN_PATH = os.environ.get("HOLON_TOKEN_FILE", "/root/.pre/auth-token")
PRE_PORT = os.environ.get("AMBIENT_PRE_PORT", "7749")

PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>holon — the deck is listening</title>
<style>
  :root {
    --bg: #0e0f12; --panel: #16181d; --ink: #e8e6e1; --dim: #8a8f98;
    --accent: #d4a373; --line: #23262c;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    background: var(--bg); color: var(--ink);
    font-family: ui-serif, Georgia, "Times New Roman", serif;
    display: flex; flex-direction: column; align-items: center;
  }
  header {
    width: 100%; max-width: 46rem; padding: 1.4rem 1.5rem .8rem;
    display: flex; justify-content: space-between; align-items: baseline;
    border-bottom: 1px solid var(--line);
  }
  header h1 { font-size: 1.05rem; font-weight: 600; letter-spacing: .04em; }
  #state { font-family: ui-monospace, monospace; font-size: .72rem; color: var(--dim); }
  #state.on { color: var(--accent); }
  main {
    width: 100%; max-width: 46rem; flex: 1; overflow-y: auto;
    padding: 1.6rem 1.5rem 1rem; display: flex; flex-direction: column; gap: 1.1rem;
  }
  .turn { line-height: 1.65; font-size: 1.02rem; white-space: pre-wrap; }
  .turn.mind { color: var(--ink); }
  .turn.you { color: var(--dim); font-family: ui-sans-serif, system-ui, sans-serif;
             font-size: .92rem; align-self: flex-end; text-align: right; max-width: 85%; }
  .turn .caret { display: inline-block; width: .5ch; background: var(--accent);
                 animation: blink 1s steps(1) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  .ask {
    border: 1px solid var(--line); border-radius: .6rem; padding: .9rem 1rem;
    background: var(--panel); font-family: ui-sans-serif, system-ui, sans-serif;
  }
  .ask h2 { font-size: .78rem; text-transform: uppercase; letter-spacing: .08em;
            color: var(--accent); margin-bottom: .5rem; }
  .ask pre { font-size: .8rem; color: var(--dim); white-space: pre-wrap; margin-bottom: .7rem; }
  .ask button {
    font: inherit; border: 1px solid var(--line); background: none; color: var(--ink);
    padding: .35rem 1.1rem; border-radius: .45rem; cursor: pointer; margin-right: .6rem;
  }
  .ask button.yes:hover { border-color: var(--accent); color: var(--accent); }
  .ask button.no:hover { border-color: #c0564f; color: #c0564f; }
  form {
    width: 100%; max-width: 46rem; padding: .9rem 1.5rem 1.3rem;
    border-top: 1px solid var(--line); display: flex; gap: .7rem;
  }
  input {
    flex: 1; background: var(--panel); color: var(--ink); border: 1px solid var(--line);
    border-radius: .55rem; padding: .75rem .95rem; font: inherit; font-size: 1rem;
    outline: none;
  }
  input:focus { border-color: var(--accent); }
  form button {
    background: none; border: 1px solid var(--line); color: var(--dim);
    border-radius: .55rem; padding: 0 1.2rem; cursor: pointer; font: inherit;
  }
  form button:hover { color: var(--accent); border-color: var(--accent); }
</style>
</head>
<body>
<header>
  <h1>holon</h1>
  <span id="state">connecting…</span>
</header>
<main id="log"></main>
<form id="f"><input id="box" autocomplete="off" placeholder="Speak to your partner…" autofocus><button>send</button></form>
<script>
const log = document.getElementById('log'), stateEl = document.getElementById('state');
let ws, currentMind = null;

function addTurn(cls) {
  const d = document.createElement('div');
  d.className = 'turn ' + cls; log.appendChild(d);
  log.scrollTop = log.scrollHeight; return d;
}
function setState(t, on) { stateEl.textContent = t; stateEl.className = on ? 'on' : ''; }

let saidFromHash = false;
function connect() {
  ws = new WebSocket(HOLON_WS);
  ws.onopen = () => {
    setState('the deck is listening', true);
    // Deep-linkable prompts: open /#say=hello and the deck greets you back.
    const m = decodeURIComponent(location.hash.replace(/^#say=/, ''));
    if (m && !saidFromHash) { saidFromHash = true; document.getElementById('box').value = m;
      document.getElementById('f').onsubmit(new Event('submit')); }
  };
  ws.onclose = () => { setState('reconnecting…'); setTimeout(connect, 2500); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'token') {
      if (!currentMind) currentMind = addTurn('mind');
      currentMind.textContent += m.content;
      log.scrollTop = log.scrollHeight;
    } else if (m.type === 'done') {
      currentMind = null;
      const s = document.createElement('div');
      s.className = 'turn'; s.style.cssText = 'font-size:.7rem;color:var(--dim);font-family:ui-monospace,monospace';
      const st = m.stats || {};
      s.textContent = `· ${st.eval_count ?? '?'} tokens · ctx ${m.context?.pct ?? '?'}%`;
      log.appendChild(s);
    } else if (m.type === 'route') {
      setState(`listening — tier: ${m.tier} (${m.model})`, true);
    } else if (m.type === 'confirm_request') {
      askApproval(m);
    } else if (m.type === 'error') {
      const d = addTurn('mind'); d.textContent = '⚠ ' + m.message; currentMind = null;
    }
  };
}

function askApproval(m) {
  currentMind = null;
  const box = document.createElement('div'); box.className = 'ask';
  box.innerHTML = `<h2>approval requested</h2><pre></pre>`;
  box.querySelector('pre').textContent = `${m.tool}\\n${m.summary || ''}`.trim();
  const yes = document.createElement('button'); yes.textContent = 'approve'; yes.className = 'yes';
  const no = document.createElement('button'); no.textContent = 'deny'; no.className = 'no';
  yes.onclick = () => { ws.send(JSON.stringify({type:'confirm', id:m.id, approved:true})); box.remove(); };
  no.onclick  = () => { ws.send(JSON.stringify({type:'confirm', id:m.id, approved:false})); box.remove(); };
  box.append(yes, no); log.appendChild(box); log.scrollTop = log.scrollHeight;
}

document.getElementById('f').onsubmit = (e) => {
  e.preventDefault();
  const box = document.getElementById('box'), v = box.value.trim();
  if (!v || ws?.readyState !== 1) return;
  addTurn('you').textContent = v;
  ws.send(JSON.stringify({type:'message', content:v}));
  box.value = '';
};
connect();
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        token = ""
        try:
            with open(TOKEN_PATH) as f:
                token = f.read().strip()
        except OSError:
            pass
        host = self.headers.get("Host", "localhost").split(":")[0]
        page = PAGE.replace("HOLON_WS", json.dumps(f"ws://{host}:{PRE_PORT}/?token={token}"))
        body = page.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass  # the deck does not narrate its own plumbing


if __name__ == "__main__":
    port = int(os.environ.get("AMBIENT_PORT", "7750"))
    print(f"[holon] ambient dashboard on http://127.0.0.1:{port} — conversation, beautifully typeset")
    HTTPServer(("0.0.0.0", port), Handler).serve_forever()