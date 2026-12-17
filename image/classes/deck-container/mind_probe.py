#!/usr/bin/env python3
"""
mind_probe.py — a deck that knows its mind by measurement, not declaration.

Run inside the harness container by entrypoint.sh, stdlib only.

  probe   Before the harness starts: ask the engine at MIND_URL, from where
          the harness stands, whether it is reachable, which models it
          serves, whether the wired one is among them, and how much context
          it really has. Write the answer to ~/.pre/holon-deck.json, and the
          measured context length to ~/.pre/context (PRE reads it once, at
          startup, and otherwise assumes 131072 whatever the engine loaded).

  wire    Once the harness answers: point its provider at the mind, and
          record whether that took.

The identity file is the deck's self-description. The installer reads it to
report the truth instead of assuming it; the dashboard shows it; and it is
where a flashed image's first-boot ritual would start.

Env: MIND_URL  MODEL_NAME ("" or "auto" = whatever the engine has loaded)
     ENGINE_NAME  MIND_WAIT (seconds to wait for the engine, default 20)
     PRE_WEB_PORT
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

PRE_DIR = os.path.expanduser("~/.pre")
IDENTITY = os.path.join(PRE_DIR, "holon-deck.json")
CONTEXT_FILE = os.path.join(PRE_DIR, "context")
BUILD_STAMP = "/etc/holon/build.json"
# PRE accepts a context file only within these bounds (web/src/constants.js).
CTX_MIN, CTX_MAX = 2048, 262144


def get_json(url, timeout=3.0):
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def served_models(base):
    """Model ids at an OpenAI-compatible base URL, or None if it is not one.
    The shape is checked because some engines answer 200 to any path."""
    try:
        d = get_json(base + "/models")
    except (OSError, ValueError):
        return None
    items = d.get("data") if isinstance(d, dict) else None
    if not isinstance(items, list):
        return None
    return [m["id"] for m in items if isinstance(m, dict) and m.get("id")]


def loaded_models(base):
    """{id: context length} for models in memory — LM Studio's native API."""
    root = base.rsplit("/", 1)[0]
    try:
        d = get_json(root + "/api/v0/models", timeout=2.0)
    except (OSError, ValueError):
        return {}
    items = d.get("data") if isinstance(d, dict) else None
    out = {}
    for m in items if isinstance(items, list) else []:
        if (isinstance(m, dict) and m.get("state") == "loaded"
                and m.get("type") in ("llm", "vlm") and m.get("id")):
            out[m["id"]] = m.get("loaded_context_length")
    return out


def llama_ctx(base):
    """llama-server reports the context it was started with at /props."""
    root = base.rsplit("/", 1)[0]
    try:
        d = get_json(root + "/props", timeout=2.0)
        return int(d["default_generation_settings"]["n_ctx"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def read_json(path):
    try:
        with open(path) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_identity(identity):
    os.makedirs(PRE_DIR, exist_ok=True)
    tmp = IDENTITY + ".tmp"
    with open(tmp, "w") as f:
        json.dump(identity, f, indent=1)
        f.write("\n")
    os.replace(tmp, IDENTITY)


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def measure(url, wanted, wait):
    """What is true about the mind right now."""
    mind = {"engine": os.environ.get("ENGINE_NAME", ""), "url": url, "model": wanted,
            "reachable": False, "served": False, "context": None}
    deadline = time.monotonic() + wait
    ids = served_models(url)
    while ids is None and time.monotonic() < deadline:
        time.sleep(2)
        ids = served_models(url)
    if ids is None:
        return mind
    mind["reachable"] = True
    mind["models"] = ids[:24]
    loaded = loaded_models(url)
    if wanted in ("", "auto"):
        # Float with the engine: whatever it has in memory, else its first.
        mind["model"] = next(iter(loaded), "") or (ids[0] if ids else "")
        mind["floating"] = True
    mind["served"] = bool(mind["model"]) and mind["model"] in ids
    ctx = loaded.get(mind["model"]) or llama_ctx(url)
    if isinstance(ctx, int) and ctx > 0:
        mind["context"] = ctx
    return mind


def probe():
    url = os.environ.get("MIND_URL", "").strip().rstrip("/")
    identity = {"deck": read_json(BUILD_STAMP) or {"class": "deck-container"}, "checked_at": now()}
    if not url:
        identity["mind"] = None
        write_identity(identity)
        return 0
    wait = float(os.environ.get("MIND_WAIT", "20"))
    mind = measure(url, os.environ.get("MODEL_NAME", "").strip(), wait)
    identity["mind"] = mind
    write_identity(identity)

    if mind["context"]:
        # The harness budgets its prompts against this number. Give it the
        # engine's real one, clamped to what PRE will accept.
        ctx = max(CTX_MIN, min(CTX_MAX, mind["context"]))
        try:
            with open(CONTEXT_FILE, "w") as f:
                f.write(f"{ctx}\n")
        except OSError:
            pass

    if not mind["reachable"]:
        print(f"[holon] WARNING: the mind at {url} is not reachable from inside this container",
              file=sys.stderr)
    elif not mind["served"]:
        print(f"[holon] WARNING: {url} is up but serves no model called \"{mind['model']}\" "
              f"(it has: {', '.join(mind.get('models', [])[:6]) or 'none'})", file=sys.stderr)
    else:
        ctx = f", context {mind['context']}" if mind["context"] else ""
        print(f"[holon] this deck carries {mind['model']} via {mind['engine'] or 'an engine'} at {url}{ctx}")
    return 0


def wire():
    identity = read_json(IDENTITY)
    mind = identity.get("mind")
    if not isinstance(mind, dict) or not mind.get("url"):
        return 0
    if not mind.get("reachable") or not mind.get("served"):
        # The engine may simply have been slower than the harness (a model
        # still loading). Look once more; the context budget stays as it is.
        again = measure(mind["url"], os.environ.get("MODEL_NAME", "").strip(), 0)
        if again["reachable"]:
            mind = again
    port = os.environ.get("PRE_WEB_PORT", "7749")
    headers = {"Content-Type": "application/json"}
    try:
        with open(os.path.join(PRE_DIR, "auth-token")) as f:
            token = f.read().strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
    except OSError:
        pass
    body = json.dumps({"type": "openai", "base_url": mind["url"],
                       "model": mind.get("model") or "holon", "api_key": "local"}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/provider", data=body,
                                 headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            wired = resp.status == 200
    except (OSError, ValueError) as e:
        wired = False
        print(f"[holon] WARNING: could not wire the harness to its mind ({e}) — set it in the GUI",
              file=sys.stderr)
    mind["wired"] = wired
    identity["mind"] = mind
    identity["checked_at"] = now()
    write_identity(identity)
    if wired:
        print(f"[holon] harness wired to {mind.get('model')} at {mind['url']} ✓")
    return 0


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else ""
    if action == "probe":
        sys.exit(probe())
    if action == "wire":
        sys.exit(wire())
    print("usage: mind_probe.py probe|wire", file=sys.stderr)
    sys.exit(2)
