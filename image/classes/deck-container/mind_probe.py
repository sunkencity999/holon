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
          And keep every turn on that mind: see settle_router().

  wire    Once the harness answers: point its provider at the mind, and
          record whether that took.

The identity file is the deck's self-description. The installer reads it to
report the truth instead of assuming it; the dashboard shows it; and it is
where a flashed image's first-boot ritual would start.

Env: MIND_URL  MODEL_NAME ("" or "auto" = whatever the engine has loaded)
     ENGINE_NAME  MIND_WAIT (seconds to wait for the engine, default 20)
     PRE_WEB_PORT
     HOLON_BODY   what the installer measured of the machine underneath:
                  "os=linux,arch=arm64,ram_gb=8,cores=4,class=thin,..."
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
ROUTER_FILE = os.path.join(PRE_DIR, "router.json")
ROUTER_OFF = {
    "enabled": False,
    "holon": "Written by holon so that every turn goes to the mind this deck is wired to. "
             "To have PRE's own router back, set \"enabled\" to true here or switch it on in "
             "PRE's settings; holon only writes this file when there is none.",
}
BUILD_STAMP = "/etc/holon/build.json"
# PRE accepts a context file only within these bounds (web/src/constants.js).
CTX_MIN, CTX_MAX = 2048, 16 * 1024 * 1024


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
        d = None
    items = d.get("data") if isinstance(d, dict) else None
    out = {}
    for m in items if isinstance(items, list) else []:
        if (isinstance(m, dict) and m.get("state") == "loaded"
                and m.get("type") in ("llm", "vlm") and m.get("id")):
            out[m["id"]] = m.get("loaded_context_length")
    if out:
        return out
    # v1 separates the file's training maximum from each loaded instance.
    try:
        d = get_json(root + "/api/v1/models", timeout=2.0)
    except (OSError, ValueError):
        return {}
    items = d.get("models") if isinstance(d, dict) else None
    for m in items if isinstance(items, list) else []:
        if not isinstance(m, dict) or m.get("type") not in (None, "llm", "vlm"):
            continue
        instances = m.get("loaded_instances")
        for instance in instances if isinstance(instances, list) else []:
            if not isinstance(instance, dict) or not isinstance(instance.get("config"), dict):
                continue
            name = instance.get("id") or m.get("key")
            size = instance["config"].get("context_length")
            if isinstance(name, str) and name and isinstance(size, int) and CTX_MIN <= size <= CTX_MAX:
                out[name] = size
                if len(instances) == 1 and isinstance(m.get("key"), str):
                    out[m["key"]] = size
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


def body():
    """The machine underneath, as the installer measured it from outside —
    a container cannot see its host's memory or GPU for itself."""
    out = {}
    for pair in os.environ.get("HOLON_BODY", "").split(","):
        key, sep, value = pair.partition("=")
        if sep and key.strip():
            value = value.strip()
            out[key.strip()] = int(value) if value.isdigit() else value
    return out or None


def settle_router():
    """Keep every turn on the mind this deck is wired to.

    PRE ships with a router that sends short messages to a "fast" tier, and
    that tier always calls one named model on a local Ollama, whatever the
    provider is. A deck wired to anything else has no such model: the turn
    comes back empty, and a new deck's first "hello" is exactly that turn.
    holon's layers live in the deck client instead (full mind, reflex), so
    the router is switched off — once, and only where no router.json exists.
    A file that is already there is the person's own choice and is left alone.

    Returns "off", or "on" when a file of theirs has the router running."""
    if os.path.exists(ROUTER_FILE):
        current = read_json(ROUTER_FILE)
        return "on" if current.get("enabled", True) else "off"
    try:
        os.makedirs(PRE_DIR, exist_ok=True)
        tmp = ROUTER_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump(ROUTER_OFF, f, indent=1)
            f.write("\n")
        os.replace(tmp, ROUTER_FILE)
    except OSError as e:
        print(f"[holon] WARNING: could not write {ROUTER_FILE} ({e})", file=sys.stderr)
        return "on"
    return "off"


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
        mind["model"] = next((key for key in loaded if key in ids), ids[0] if ids else "")
        mind["floating"] = True
    mind["served"] = bool(mind["model"]) and mind["model"] in ids
    ctx = loaded.get(mind["model"]) or llama_ctx(url)
    if isinstance(ctx, int) and CTX_MIN <= ctx <= CTX_MAX:
        mind["context"] = ctx
    return mind


def smart_target():
    """A tested Settings choice takes precedence over first-install defaults."""
    store = read_json(os.path.join(PRE_DIR, "connections.json")).get("_provider")
    if not isinstance(store, dict) or store.get("active") != "holon_local":
        return None
    local = store.get("holon_local")
    if not isinstance(local, dict):
        return None
    url = local.get("base_url")
    if url not in (f"http://{host}:{port}/v1" for host in ("127.0.0.1", "host.docker.internal")
                   for port in (1234, 11434)):
        return None
    return url, local.get("model") or ""


def probe():
    smart = smart_target()
    url, wanted = smart or (os.environ.get("MIND_URL", "").strip().rstrip("/"),
                            os.environ.get("MODEL_NAME", "").strip())
    identity = {"deck": read_json(BUILD_STAMP) or {"class": "deck-container"}, "body": body(),
                "checked_at": now()}
    if not url:
        identity["mind"] = None
        write_identity(identity)
        return 0
    wait = float(os.environ.get("MIND_WAIT", "20"))
    mind = measure(url, wanted, wait)
    if smart:
        mind["engine"] = "LM Studio" if url.endswith(":1234/v1") else "Ollama"
        mind["wired"] = True
    preserve = bool(smart) or identity["deck"].get("preserve_config")
    if not preserve:
        mind["router"] = settle_router()
    identity["mind"] = mind
    write_identity(identity)

    if mind["context"] and not preserve:
        # The same validated bounds are used by PRE at startup.
        ctx = mind["context"]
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
    if mind.get("router") == "on":
        print("[holon] WARNING: PRE's router is on (data/pre/router.json): short messages go to its "
              "fast tier — a fixed Ollama model — not to the mind above. If they come back empty, "
              "delete that file and restart; holon will switch the router off.", file=sys.stderr)
    return 0


def wire():
    if smart_target() or read_json(BUILD_STAMP).get("preserve_config"):
        print("[holon] keeping the existing PRE provider")
        return 0
    identity = read_json(IDENTITY)
    mind = identity.get("mind")
    if not isinstance(mind, dict) or not mind.get("url"):
        return 0
    if not mind.get("reachable") or not mind.get("served"):
        # The engine may simply have been slower than the harness (a model
        # still loading). Look once more; the context budget stays as it is.
        again = measure(mind["url"], os.environ.get("MODEL_NAME", "").strip(), 0)
        if again["reachable"]:
            again["router"] = mind.get("router")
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
