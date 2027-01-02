#!/usr/bin/env python3
"""
holon ambient dashboard — the deck's screen, when it has one.

A stdlib-only server for one page (index.html, beside this file): presence,
conversation, approval requests shown with their arguments, and the talk
key. The browser talks to the harness directly over WebSocket; this server
hands the page its connection details and the deck's identity, keeps the
deck's few interface settings, and carries speech to the deck's ears.

The page has one look of its own — plain — and may wear another: a theme is
a stylesheet and an optional script in themes/, written into the page when
it is served. A theme changes how the deck looks, never what it does: the
plain page underneath is the whole deck. A deck starts in 夜光 (yako), the
look it ships, and falls back to plain whenever that cannot be worn.

It answers only to its own machine. Requests whose Host header is not a
loopback name are refused — that is what stops a page elsewhere on the web
from reaching it by pointing a DNS name at 127.0.0.1 — and the page may not
be framed, so an approve button cannot be dressed up as something else.
Requests that change or carry something (settings, audio) must also come
from this page itself, not from another site open in the same browser.

  GET  /            the page (?theme=<name> to try a look without keeping it)
  GET  /identity    what the deck is, and what mind it carries
  GET  /voice       whether the deck has ears right now
  GET  /settings    interface settings (the talk key, what releasing it does,
                    the look) and which conversation the deck is in
  GET  /icon-32.png, /icon-256.png   the deck's icon, for the tab or window
                    the page is shown in
  PUT  /settings    change them ("session": "new" starts a conversation, an
                    id returns to that one, null to the deck's first)
  POST /transcribe  a WAV recording in, {"text": ...} out
  GET  /mouth       whether the deck can speak right now
  POST /speak       {"text": ...} in, a WAV recording out

Env:
  AMBIENT_PORT         port to serve on (default 7750)
  AMBIENT_BIND         address to bind (default 0.0.0.0 — inside a container,
                       where compose decides what the host publishes)
  AMBIENT_PRE_PORT     harness port as the *browser* reaches it (default 7749)
  AMBIENT_HARNESS      harness base URL as *this server* reaches it
                       (default http://127.0.0.1:<AMBIENT_PRE_PORT>)
  AMBIENT_HOSTS        extra Host names to answer to, comma-separated
  HOLON_STT_URL        where speech becomes text: a whisper.cpp server's
                       /inference, or any OpenAI-style transcription endpoint
                       that takes a multipart "file". Empty: no ears.
  HOLON_STT_NAME       what to call those ears on the page (e.g. "base.en")
  HOLON_STT_MODEL      "model" field sent with each request (default whisper-1;
                       whisper.cpp ignores it)
  HOLON_TTS_URL        where text becomes speech: the deck's mouth (mouth/server.py),
                       its /speak. Empty: the deck has no voice of its own, and the
                       page may use the browser's.
  HOLON_TTS_NAME       what to call that voice on the page (e.g. "en_US-lessac-medium")
  HOLON_SETTINGS_FILE  where settings live (default /var/lib/holon/settings.json)
  HOLON_THEME          the look a deck starts with, until someone chooses one
                       in the page (default yako; plain if this deck has no
                       such look)
  HOLON_TOKEN_FILE     bearer token file; only matters if the harness enforces one
  HOLON_IDENTITY_FILE  the deck's self-description (default ~/.pre/holon-deck.json)
"""

import io
import hmac
import stat
from html.parser import HTMLParser
from pathlib import Path
import json
import wave
import os
import re
import secrets
import socket
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PRE_PORT = os.environ.get("AMBIENT_PRE_PORT", "7749")
HARNESS = os.environ.get("AMBIENT_HARNESS", f"http://127.0.0.1:{PRE_PORT}").rstrip("/")
TOKEN_PATH = os.environ.get("HOLON_TOKEN_FILE", os.path.expanduser("~/.pre/auth-token"))
IDENTITY_PATH = os.environ.get("HOLON_IDENTITY_FILE", os.path.expanduser("~/.pre/holon-deck.json"))
SETTINGS_PATH = os.environ.get("HOLON_SETTINGS_FILE", "/var/lib/holon/settings.json")
STT_URL = os.environ.get("HOLON_STT_URL", "").strip()
STT_NAME = os.environ.get("HOLON_STT_NAME", "").strip()
STT_MODEL = os.environ.get("HOLON_STT_MODEL", "whisper-1").strip()
STT_TIMEOUT = float(os.environ.get("HOLON_STT_TIMEOUT", "60"))
TTS_URL = os.environ.get("HOLON_TTS_URL", "").strip()
TTS_NAME = os.environ.get("HOLON_TTS_NAME", "").strip()
# A few sentences at a time. A recording of them at 22 kHz is a few hundred KiB.
MAX_SAY = 1200
MAX_SPOKEN = 8 * 1024 * 1024
ALLOWED_HOSTS = {"localhost", "127.0.0.1"} | {
    h.strip().lower() for h in os.environ.get("AMBIENT_HOSTS", "").split(",") if h.strip()}
SESSION = "web:general"  # the harness's default conversation — shared with its own GUI
# A conversation is the harness's to name: "project:channel", as its own page makes them.
SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,31}:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
THEME_DIR = os.path.join(HERE, "themes")
THEME_NAME = re.compile(r"[a-z][a-z0-9-]{0,31}")
PLAIN = "plain"          # the page as it is, with nothing added
STARTS_IN = "yako"       # what a deck wears when nobody has said: the look it ships

# A minute of 16 kHz mono speech is under 2 MiB; nothing longer is a
# push-to-talk utterance.
MAX_AUDIO = 4 * 1024 * 1024
MAX_SETTINGS = 4096

# The talk key is a KeyboardEvent.code plus the modifiers held with it. A
# modifier on its own ("AltRight") is a binding too. Ctrl+Space is the
# default because every keyboard has it and no browser claims it. macOS does,
# though: there Ctrl+Space switches input sources and never reaches a page. So
# the deck also says whether anybody chose the key (ptt_chosen); while nobody
# has, the page on a Mac holds the right-hand Option key instead.
DEFAULT_SETTINGS = {
    "ptt": {"code": "Space", "ctrl": True, "alt": False, "shift": False, "meta": False},
    "ptt_release": "send",   # "send": the utterance ships on release; "fill": it lands in the box
    "theme": PLAIN,          # or the name of a theme in themes/
    "ptt_chosen": False,     # true once somebody picked the talk key
    "session": SESSION,      # the conversation the deck is in; another once somebody starts one
}
MODIFIERS = ("ctrl", "alt", "shift", "meta")
# The page's icon: these two files and nothing else under icons/.
ICONS = {"/icon-32.png": "holon-32.png", "/icon-256.png": "holon-256.png"}
KEY_CODE = re.compile(r"[A-Za-z][A-Za-z0-9]{0,31}")
# On their own these keys already mean something on this page.
RESERVED_BARE = {"Enter", "NumpadEnter", "Escape", "Tab", "Backspace", "Delete"}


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


def read_json(path):
    try:
        with open(path) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def read_identity():
    return read_json(IDENTITY_PATH)


# ── themes ─────────────────────────────────────────────────────────────
# themes/<name>.css is the look; themes/<name>.js, if there is one, may
# rearrange the page and draw on it. Both are written into the page under
# its own nonce, so the content policy stays as strict as it is for the
# plain page: nothing is loaded by address, from here or anywhere else.

def themes():
    """{name: label} for every look this deck can wear, plain first."""
    found = {PLAIN: PLAIN}
    try:
        names = sorted(os.listdir(THEME_DIR), key=lambda n: (n != "yako.css", n))
    except OSError:
        names = []
    for name in names:
        stem, ext = os.path.splitext(name)
        if ext != ".css" or not THEME_NAME.fullmatch(stem) or stem == PLAIN:
            continue
        label = stem
        try:
            with open(os.path.join(THEME_DIR, name), encoding="utf-8") as f:
                # The first line may name the theme:  /* label: 夜光 yakō */
                m = re.match(r"\s*/\*\s*label:\s*(.{1,40}?)\s*\*/", f.readline())
            if m:
                label = m.group(1)
        except (OSError, ValueError):
            continue
        found[stem] = label
    return found


def default_theme():
    """The look a deck wears until someone chooses one: the installer's
    (HOLON_THEME) when this deck carries it, else the look it ships, else
    plain — which is always here."""
    looks = themes()
    name = os.environ.get("HOLON_THEME", "").strip().lower()
    if name in looks:
        return name
    return STARTS_IN if STARTS_IN in looks else PLAIN


def theme_parts(name):
    """(css, js) of a theme, or two empty strings for plain — and for a
    theme that is missing, unreadable, or could close the tag it is written
    into. A look that cannot be worn safely is not worn."""
    if name == PLAIN or name not in themes():
        return "", ""
    parts = []
    for ext, closer in ((".css", "</style"), (".js", "</script")):
        try:
            with open(os.path.join(THEME_DIR, name + ext), encoding="utf-8") as f:
                text = f.read()
        except FileNotFoundError:
            text = ""
        except (OSError, ValueError):
            return "", ""
        if closer in text.lower() or "<!--" in text:
            return "", ""
        parts.append(text)
    if name != STARTS_IN and "/* base: yako */" in parts[0].splitlines()[:2]:
        base, cockpit = theme_parts("yako")
        if not base or not cockpit:
            return "", ""
        return base + "\n" + parts[0], cockpit
    return parts[0], parts[1]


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


def desktop_status():
    """Expose capabilities only. PRE's full status contains unrelated private state."""
    token = read_token()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        req = urllib.request.Request(HARNESS + "/api/status", headers=headers)
        with urllib.request.urlopen(req, timeout=2) as resp:
            status = json.loads(resp.read(1024 * 1024))["desktop"]
        out = {k: status[k][:240] for k in ("where", "os", "label", "computer", "reason")
               if isinstance(status.get(k), str)}
        for key, fields in (("bridge", ("connected", "configured")),
                            ("permissions", ("accessibility", "screenRecording"))):
            group = status.get(key) or {}
            out[key] = {k: group[k] for k in fields if isinstance(group.get(k), bool)}
        return out
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


class HarnessSaidNo(Exception):
    """The harness was asked for something and did not give it."""


def new_session():
    """A conversation of the harness's own making, as the "+ Session" button
    on its page makes one. Returns its id; raises HarnessSaidNo."""
    headers = {"Content-Type": "application/json"}
    token = read_token()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = json.dumps({"project": "web", "channel": "general"}).encode()
    try:
        req = urllib.request.Request(HARNESS + "/api/sessions/new", data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=5) as resp:
            made = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        e.close()
        raise HarnessSaidNo(f"the harness refused to start a conversation (HTTP {e.code})")
    except (OSError, ValueError):
        raise HarnessSaidNo("the harness did not answer")
    made = made.get("id") if isinstance(made, dict) else None
    if not isinstance(made, str) or not SESSION_ID.fullmatch(made):
        raise HarnessSaidNo("the harness did not name the conversation it started")
    return made


# ── settings ───────────────────────────────────────────────────────────

def clean_settings(raw):
    """Settings as this deck will store them: known keys only, each checked.
    Raises ValueError with a sentence a person can act on."""
    if not isinstance(raw, dict):
        raise ValueError("settings must be a JSON object")
    out = json.loads(json.dumps(DEFAULT_SETTINGS))
    out["theme"] = default_theme()
    if "theme" in raw:
        if not isinstance(raw["theme"], str) or raw["theme"] not in themes():
            raise ValueError("this deck has no look by that name (it has: " + ", ".join(themes()) + ")")
        out["theme"] = raw["theme"]
    if raw.get("ptt") is not None:                # null: nobody's choice, the deck's default
        ptt = raw["ptt"]
        if not isinstance(ptt, dict) or not isinstance(ptt.get("code"), str):
            raise ValueError("the talk key needs a key code")
        code = ptt["code"]
        if not KEY_CODE.fullmatch(code):
            raise ValueError("that is not a key this deck recognises")
        mods = {m: ptt.get(m, False) for m in MODIFIERS}
        if any(not isinstance(v, bool) for v in mods.values()):
            raise ValueError("modifiers are true or false")
        if code in RESERVED_BARE and not any(mods.values()):
            raise ValueError(f"{code} on its own is needed for typing — add a modifier, or pick another key")
        out["ptt"] = {"code": code, **mods}
        # Decks from before this was recorded wrote the default down with
        # every other change: Ctrl+Space with no word about who chose it is
        # taken as nobody's choice.
        chosen = raw.get("ptt_chosen")
        out["ptt_chosen"] = chosen if isinstance(chosen, bool) else out["ptt"] != DEFAULT_SETTINGS["ptt"]
    if "ptt_release" in raw:
        if raw["ptt_release"] not in ("send", "fill"):
            raise ValueError('ptt_release is "send" or "fill"')
        out["ptt_release"] = raw["ptt_release"]
    if raw.get("session") is not None:            # null: the deck's first conversation
        if not isinstance(raw["session"], str) or not SESSION_ID.fullmatch(raw["session"]):
            raise ValueError("that is not the name of a conversation")
        out["session"] = raw["session"]
    return out


def load_settings():
    stored = read_json(SETTINGS_PATH)
    if stored.get("theme") not in themes():
        stored.pop("theme", None)                 # a theme that was removed: back to the deck's default
    try:
        return clean_settings(stored)
    except ValueError:
        return clean_settings({})                 # a damaged file is not a broken deck


# One change at a time. Each request has a thread of its own, and a change is
# read-merge-write: two that overlap would lose one of the changes — or, both
# writing through the same temporary file, leave something that is not JSON.
SETTINGS_LOCK = threading.Lock()


# One independent, revisioned file. Never repair a damaged workspace by
# replacing it with defaults. Existing sessions and settings are not part of it.
STUDIO_LIMIT = 2 * 1024 * 1024


def studio(change=None):
    with SETTINGS_LOCK:
        path = os.path.join(os.path.dirname(SETTINGS_PATH), "studio-v1.json")
        try:
            with open(path, "rb") as f:
                data = f.read(STUDIO_LIMIT + 1)
                if len(data) > STUDIO_LIMIT:
                    raise ValueError("Workspace too large")
                current = json.loads(data.decode())
        except FileNotFoundError:
            current = {"version": 1, "rev": 0, "spaces": {}}

        def valid(doc):
            return (isinstance(doc, dict) and type(doc.get("version")) is int and doc["version"] == 1 and
                    type(doc.get("rev")) is int and doc["rev"] >= 0 and
                    isinstance(doc.get("spaces"), dict) and
                    all(SESSION_ID.fullmatch(k) and isinstance(v, dict) for k, v in doc["spaces"].items()))

        if not valid(current):
            raise ValueError("Unreadable workspace")
        if change is None:
            return 200, current
        if not valid(change):
            return 400, {"error": "Invalid workspace"}
        if change["rev"] != current["rev"]:
            return 409, {"error": "Another window saved changes. Reopen Home before saving."}
        change["rev"] += 1
        data = json.dumps(change, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        if len(data) > STUDIO_LIMIT:
            return 413, {"error": "Workspace storage full"}
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        tmp = path + "." + secrets.token_hex(8)
        try:
            with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        return 200, {"rev": change["rev"]}


def save_settings(settings):
    """Write the settings whole, or not at all. Call with SETTINGS_LOCK held."""
    os.makedirs(os.path.dirname(SETTINGS_PATH) or ".", exist_ok=True)
    tmp = f"{SETTINGS_PATH}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp, "w") as f:
            json.dump(settings, f, indent=1)
            f.write("\n")
        os.replace(tmp, SETTINGS_PATH)
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def change_settings(change):
    """Apply a change that names one setting or several; the rest keep their
    value. Returns the settings as stored. Raises ValueError or OSError."""
    if not isinstance(change, dict):
        raise ValueError("settings must be a JSON object")
    # Whether the talk key was chosen follows from choosing one ("ptt": a
    # key) or giving the choice back ("ptt": null); it is not sent.
    change = {k: v for k, v in change.items() if k != "ptt_chosen"}
    if "ptt" in change:
        change["ptt_chosen"] = change["ptt"] is not None
    # "new": a conversation the harness starts now. Asked before anything is
    # written, so a harness that says no leaves the deck where it was.
    if change.get("session") == "new":
        change["session"] = new_session()
    with SETTINGS_LOCK:
        look_chosen = "theme" in change or read_json(SETTINGS_PATH).get("theme") in themes()
        settings = clean_settings({**load_settings(), **change})
        # What nobody has chosen is not written down, so the deck's defaults
        # keep deciding it until somebody does: the look (HOLON_THEME), and
        # the talk key (which differs by the system the page is opened on).
        unchosen = set() if look_chosen else {"theme"}
        if not settings["ptt_chosen"]:
            unchosen |= {"ptt", "ptt_chosen"}
        if settings["session"] == SESSION:
            unchosen |= {"session"}
        save_settings({k: v for k, v in settings.items() if k not in unchosen})
    return settings


# ── ears ───────────────────────────────────────────────────────────────

def voice_status():
    """Whether speech can become text right now, and by what."""
    if not STT_URL:
        return {"available": False, "reason": "this deck has no voice model installed"}
    parts = urllib.parse.urlsplit(STT_URL)
    port = parts.port or (443 if parts.scheme == "https" else 80)
    try:
        socket.create_connection((parts.hostname, port), timeout=1.5).close()
    except (OSError, TypeError):
        return {"available": False, "name": STT_NAME, "reason": "the deck's ears are not answering"}
    return {"available": True, "name": STT_NAME}


def clean_transcript(text):
    """What was said, without what a speech model adds when nothing was:
    "[BLANK_AUDIO]", "(silence)", "[MUSIC]"."""
    text = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", text or "")
    return re.sub(r"\s+", " ", text).strip()


# A speech model handed silence does not return silence: it puts words to the
# noise — "you", "Thank you." — and release-to-send would ship them to the
# mind. The model also says, per segment, how likely it is that nobody spoke;
# this is Whisper's own line between the two.
NO_SPEECH = 0.6


def heard(data):
    """The words in a transcription response, without any segment the model
    itself rates as probably not speech."""
    if not isinstance(data, dict):
        raise ValueError("the voice service answered, but not with text")
    segments = data.get("segments")
    if isinstance(segments, list) and segments and all(isinstance(seg, dict) for seg in segments):
        kept = []
        for seg in segments:
            doubt = seg.get("no_speech_prob")
            if isinstance(doubt, (int, float)) and not isinstance(doubt, bool) and doubt >= NO_SPEECH:
                continue
            if isinstance(seg.get("text"), str):
                kept.append(seg["text"])
        return clean_transcript("".join(kept))
    if isinstance(data.get("text"), str):
        return clean_transcript(data["text"])
    raise ValueError("the voice service answered, but not with text")


def whisper_options(wav):
    """Avoid padding a short command to 30 seconds on bundled whisper.cpp."""
    url = urllib.parse.urlsplit(STT_URL)
    if (os.getenv("HOLON_STT_FAST", "1") != "1" or not STT_NAME.startswith("whisper.cpp · ")
            or url.hostname not in ("voice", "localhost", "127.0.0.1", "::1") or url.path != "/inference"):
        return {}
    try:
        with wave.open(io.BytesIO(wav)) as audio:
            frames = audio.getnframes()
            if (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) != (16000, 1, 2):
                return {}
            if not frames or frames * 2 > len(wav):
                return {}
    except (wave.Error, EOFError, ValueError, OverflowError):
        return {}
    # 50 encoder positions per second plus trailing context. Leave long
    # dictation to Whisper's default windowing and decoding strategy.
    context = max(192, (frames + 319) // 320 + 64)
    if context >= 1500:
        return {}
    return {"audio_ctx": str(context), "best_of": "1", "temperature_inc": "0"}


def ask_ears(wav, form, options=None):
    boundary = "holon" + secrets.token_hex(16)

    def field(name, value):
        return (f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
                f"{value}\r\n").encode()

    body = b"".join([
        field("response_format", form),
        field("temperature", "0"),
        field("model", STT_MODEL),
        *(field(k, v) for k, v in (options or {}).items()),
        (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\n'
         "Content-Type: audio/wav\r\n\r\n").encode(),
        wav, b"\r\n", f"--{boundary}--\r\n".encode(),
    ])
    req = urllib.request.Request(
        STT_URL, data=body, method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=STT_TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def repeated_phrase(text):
    # A truncated decoding context can cause a phrase to loop. Never clip
    # words out of the user's command. Recheck the original recording.
    words = re.findall(r"\w+", text.casefold())
    return any(words[:size] == words[size:2*size] and
               (len(words) == 2*size or words[:size] == words[2*size:3*size])
               for size in range(1, min(40, len(words)//2) + 1))


def transcribe(wav, tentative=False):
    """Decode the same audio again at default context only when necessary."""
    options = whisper_options(wav)
    try:
        text = heard(ask_ears(wav, "verbose_json", options))
        if options and not tentative and (not text or repeated_phrase(text)):
            with wave.open(io.BytesIO(wav)) as audio:
                samples = memoryview(audio.readframes(audio.getnframes())).cast("h")
                if not any(abs(value) > 8 for value in samples):
                    return ""
            text = heard(ask_ears(wav, "verbose_json"))
        return text
    except urllib.error.HTTPError as e:
        if e.code not in (400, 415, 422):
            raise
        e.close()
    # A service that only speaks the plain form.
    return heard(ask_ears(wav, "json"))


# ── mouth ──────────────────────────────────────────────────────────────

def mouth_url():
    """The deck's own speech service, or "". It is on this machine or beside the
    dashboard in compose: the words of a reply are not sent anywhere else."""
    try:
        parts = urllib.parse.urlsplit(TTS_URL)
        if (parts.scheme != "http" or parts.hostname not in {"mouth", "localhost", "127.0.0.1", "::1"}
                or parts.username or parts.password or parts.query or parts.fragment or parts.path != "/speak"):
            return ""
        return f"http://{parts.netloc}/speak"
    except ValueError:
        return ""


def mouth_status():
    """Whether text can become speech right now, and in what voice."""
    url = mouth_url()
    if not url:
        return {"available": False, "reason": "this deck has no voice installed"}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url[:-len("/speak")] + "/health", timeout=1.5) as resp:
            state = json.loads(resp.read(4096).decode("utf-8", "replace"))
        if isinstance(state, dict) and state.get("ready") is True:
            return {"available": True, "name": TTS_NAME or str(state.get("voice") or "")[:60]}
        return {"available": False, "name": TTS_NAME, "reason": "the deck's voice is still loading"
                if isinstance(state, dict) and not state.get("error") else "the deck's voice could not load"}
    except (OSError, ValueError):
        return {"available": False, "name": TTS_NAME, "reason": "the deck's voice is not answering"}


def say(text, options=None):
    """A WAV recording of text, from the deck's mouth. Raises ValueError or OSError."""
    url = mouth_url()
    if not url or not isinstance(text, str) or not text.strip() or len(text) > MAX_SAY:
        raise ValueError("nothing to say, or no voice")

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    payload = {"text": text}
    for key in ("rate", "pause", "quality"):
        if options and key in options:
            payload[key] = options[key]
    req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
    with opener.open(req, timeout=45) as resp:
        audio = resp.read(MAX_SPOKEN + 1)
    if len(audio) > MAX_SPOKEN or len(audio) < 44 or audio[:4] != b"RIFF" or audio[8:12] != b"WAVE":
        raise ValueError("the voice answered, but not with a recording")
    return audio


def reflex_base():
    """A fixed on-device destination. The page cannot supply a URL or headers."""
    base = os.getenv("HOLON_REFLEX_URL", "").strip().rstrip("/")
    try:
        parsed = urllib.parse.urlsplit(base)
        if (parsed.scheme != "http" or parsed.hostname not in
                {"mind", "host.docker.internal", "localhost", "127.0.0.1", "::1"}
                or parsed.username or parsed.password or parsed.query or parsed.fragment
                or parsed.path not in ("", "/v1")):
            return ""
        return f"http://{parsed.netloc}/v1"
    except ValueError:
        return ""


def reflex(text):
    base = reflex_base()
    if not base or not isinstance(text, str) or not text.strip() or len(text) > 6000:
        raise ValueError("No local question or endpoint")
    # A local server must not redirect a private draft to another host.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    model = os.getenv("HOLON_REFLEX_MODEL", "")
    if not model:
        with client.open(base + "/models", timeout=3) as r:
            model = json.loads(r.read(262144))["data"][0]["id"]
    body = {"model": model, "stream": False, "max_tokens": 512,
            "messages": [{"role": "system", "content": "Answer briefly. You have no tools, live access or memory."},
                         {"role": "user", "content": text}]}
    req = urllib.request.Request(base + "/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with client.open(req, timeout=45) as r:
        reply = json.loads(r.read(1024 * 1024))["choices"][0]["message"]["content"]
    return {"model": model, "text": reply[:12000]}


# Legacy PRE galleries and generated images. Extract references as data only.
# No artifact HTML is put into the dashboard, evaluated or followed here.
ARTIFACTS = Path(os.path.expanduser("~/.pre/artifacts"))
_MEDIA_KEY = secrets.token_bytes(32)
_MEDIA_NAME = re.compile(r"/artifacts/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*")


def _art_open(name):
    if not isinstance(name, str) or len(name) > 512 or not _MEDIA_NAME.fullmatch(name):
        raise ValueError()
    path = ARTIFACTS / name[len("/artifacts/"):]
    if path.resolve(strict=True) != path or not path.is_file():
        raise ValueError()
    f = path.open("rb")
    try:
        st = os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or not os.path.samestat(st, path.stat()) or path.resolve() != path:
            raise ValueError()
        return f
    except BaseException:
        f.close()
        raise


def _media_type(f):
    b = f.read(32)
    f.seek(0)
    if b.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if b.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if b.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if b.startswith(b"RIFF") and b[8:12] == b"WEBP":
        return "image/webp"
    if b[4:12] in (b"ftypavif", b"ftypavis"):
        return "image/avif"
    if b[4:8] == b"ftyp" and b[8:12] in (b"isom", b"iso2", b"mp41", b"mp42", b"M4V ", b"avc1"):
        return "video/mp4"
    if b.startswith(b"\x1aE\xdf\xa3") and b"webm" in b:
        return "video/webm"
    raise ValueError()


def _media_ticket(name):
    return "/media/" + hmac.digest(_MEDIA_KEY, name.encode(), "sha256").hex() + name


class _Gallery(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        if tag not in ("iframe", "img", "video", "source") or len(self.refs) >= 48:
            return
        data = dict(attrs)
        url = data.get("src") or ""
        title = data.get("alt") or data.get("title") or ""
        if tag == "iframe" and not re.match(r"^https://(?:www\.)?youtube(?:-nocookie)?\.com/embed/", url):
            return
        if url and len(url) <= 4096:
            self.refs.append((url, title[:120]))


def media_manifest(names):
    if not isinstance(names, list) or not 1 <= len(names) <= 12:
        raise ValueError()
    items = []
    for name in names:
        if not isinstance(name, str):
            continue
        gallery = _Gallery()
        if name.lower().endswith((".html", ".htm")):
            try:
                with _art_open(name) as f:
                    if os.fstat(f.fileno()).st_size > 1024 * 1024:
                        continue
                    gallery.feed(f.read(1024 * 1024).decode("utf-8", "replace"))
                    gallery.close()
            except (OSError, ValueError, AssertionError, RuntimeError):
                continue
        else:
            gallery.refs.append((name, ""))
        for url, title in gallery.refs:
            if len(items) >= 48:
                return items
            if url.startswith("https://"):
                items.append({"url": url, "title": title})
                continue
            try:
                with _art_open(url) as f:
                    kind = _media_type(f)
                items.append({"local": _media_ticket(url), "type": kind.split("/")[0].title(),
                              "title": title or Path(url).name})
            except (OSError, ValueError, RuntimeError):
                continue
    return items


# Generated HTML runs only in a separate opaque document. A ticket names one
# exact snapshot. A changed file needs a new request from the deck.
_VIEW_NAME = re.compile(r"/artifacts/([a-z0-9_-]{1,120}\.html)")
_VIEW_LIMIT = 2 * 1024 * 1024
_VIEW_KEY = secrets.token_bytes(32)


def interactive_view(name):
    match = _VIEW_NAME.fullmatch(name) if isinstance(name, str) else None
    if not match:
        raise ValueError()
    with _art_open(name) as f:
        data = f.read(_VIEW_LIMIT + 1)
    if not data or len(data) > _VIEW_LIMIT:
        raise ValueError()
    ticket = hmac.digest(_VIEW_KEY, name.encode("ascii") + b"\0" + data, "sha256").hex()
    return "/interactive/" + ticket + "/" + match[1], data


class Handler(BaseHTTPRequestHandler):
    server_version = "holon-ambient"

    # ── who is asking ──
    def _host(self):
        """The Host name if it is one of ours; otherwise refuse and return None."""
        host = host_name(self.headers.get("Host"))
        if host in ALLOWED_HOSTS:
            return host
        # A sibling harness can check reachability without getting access to
        # the dashboard token, settings or a microphone upload endpoint.
        if (host == "ambient" and os.environ.get("HOLON_INTERNAL_HOST") == "ambient"
                and self.command == "GET" and self.path == "/voice"):
            return host
        self._send(403, "text/plain; charset=utf-8",
                   b"holon: this dashboard answers only to its own machine.\n")
        return None

    def _from_this_page(self):
        """True unless a browser says the request came from another site.
        Browsers send Origin on every PUT and POST; a local tool sends none."""
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() != "http://" + (self.headers.get("Host") or "").lower():
            return False
        return self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")

    def _body(self, limit):
        """The request body, or None after answering with the reason there is none."""
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "a Content-Length is required"})
            return None
        if length < 0 or length > limit:
            # Take a modest excess off the wire so the sender gets to read
            # the refusal; anything larger is simply hung up on.
            if 0 <= length <= 4 * limit:
                while length > 0:
                    length -= len(self.rfile.read(min(length, 65536)) or b"x" * length)
            else:
                self.close_connection = True
            self._json(413, {"error": "that is more than this deck will take in one request"})
            return None
        return self.rfile.read(length)

    # ── reads ──
    def _media(self, path):
        name = path[len("/media/") + 64:]
        if (not self._from_this_page() or not _MEDIA_NAME.fullmatch(name)
                or not hmac.compare_digest(path.encode(), _media_ticket(name).encode())):
            return self._send(404, "text/plain", b"Unavailable")
        try:
            f = _art_open(name)
        except (OSError, ValueError, RuntimeError):
            return self._send(404, "text/plain", b"Unavailable")
        with f:
            try:
                kind = _media_type(f)
            except ValueError:
                return self._send(404, "text/plain", b"Unavailable")
            size = os.fstat(f.fileno()).st_size
            first, last = 0, size - 1
            request = self.headers.get("Range")
            if request:
                match = re.fullmatch(r"bytes=(\d{1,18})-(\d{0,18})", request)
                if not match:
                    return self._send(416, "text/plain", b"Unsupported range")
                first, last = int(match[1]), min(last, int(match[2] or last))
                if first > last:
                    return self._send(416, "text/plain", b"Invalid range")
            self.send_response(206 if request else 200)
            if request:
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(last-first+1))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            f.seek(first)
            left = last-first+1
            while left:
                chunk = f.read(min(left, 65536))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def do_GET(self):
        host = self._host()
        if host is None:
            return
        path, _, query = self.path.partition("?")
        if path in ("/", "/index.html"):
            self._page(host, urllib.parse.parse_qs(query).get("theme", [""])[0])
        elif path.startswith("/interactive/"):
            try:
                if query or self.headers.get("Sec-Fetch-Dest", "iframe") != "iframe":
                    raise ValueError()
                ticket, data = interactive_view("/artifacts/" + path.rsplit("/", 1)[-1])
                if not hmac.compare_digest(path, ticket):
                    raise ValueError()
            except (OSError, ValueError, RuntimeError, TypeError):
                return self._json(404, {"error": "View unavailable"})
            policy = ("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; "
                      "style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; "
                      "connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; "
                      "object-src 'none'; frame-ancestors 'self'")
            self._send(200, "text/html; charset=utf-8", data, policy, isolated=True)
        elif path.startswith("/media/"):
            self._media(path)
        elif path == "/identity":
            identity = read_identity()
            self._json(200, {"deck": identity.get("deck"), "body": identity.get("body"),
                             "mind": identity.get("mind"), "live": live_provider()})
        elif path == "/desktop":
            self._json(200, desktop_status())
        elif path == "/voice":
            voice = voice_status()
            if host == "ambient":
                # The harness needs two booleans, no endpoint or custom label.
                voice = {"available": voice["available"], "configured": bool(STT_URL)}
            elif not voice["available"]:
                voice["configured"] = bool(STT_URL)
            if self.headers.get("X-Holon-Senses") == "1":
                voice["configured"] = bool(STT_URL)
                voice["speechOutput"] = bool(mouth_url())
            self._json(200, voice)
        elif path == "/mouth":
            self._json(200, mouth_status())
        elif path == "/settings":
            self._json(200, load_settings())
        elif path == "/studio":
            if not self._from_this_page():
                return self._json(403, {"error": "Open in Holon"})
            try:
                return self._json(*studio())
            except (ValueError, OSError, RecursionError):
                return self._json(500, {"error": "Workspace unavailable. Original file kept."})
        elif path in ICONS:
            try:
                with open(os.path.join(HERE, "icons", ICONS[path]), "rb") as f:
                    self._send(200, "image/png", f.read(), cache="max-age=86400")
            except OSError:
                self._send(404, "text/plain; charset=utf-8", b"not found\n")
        else:
            self._send(404, "text/plain; charset=utf-8", b"not found\n")

    # ── writes ──
    def do_PUT(self):
        if self._host() is None:
            return
        if self.path == "/studio":
            if not self._from_this_page():
                return self._json(403, {"error": "Open in Holon"})
            if self.headers.get_content_type() != "application/json":
                return self._json(415, {"error": "Use JSON"})
            raw = self._body(STUDIO_LIMIT)
            if raw is None:
                return
            try:
                value = json.loads(raw.decode())
                if not isinstance(value, dict):
                    raise ValueError()
                return self._json(*studio(value))
            except (ValueError, OSError, RecursionError):
                return self._json(400, {"error": "Could not save workspace. Original file kept."})
        if self.path.split("?", 1)[0] != "/settings":
            self._send(404, "text/plain; charset=utf-8", b"not found\n")
            return
        if not self._from_this_page():
            self._json(403, {"error": "settings are changed from the dashboard itself"})
            return
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            self._json(415, {"error": "settings are sent as application/json"})
            return
        raw = self._body(MAX_SETTINGS)
        if raw is None:
            return
        try:
            change = json.loads(raw.decode("utf-8"))
        except ValueError:                       # bad JSON, or bytes that are not UTF-8
            self._json(400, {"error": "that is not valid JSON"})
            return
        try:
            settings = change_settings(change)
        except ValueError as e:
            self._json(400, {"error": str(e)})
            return
        except HarnessSaidNo as e:
            self._json(502, {"error": f"{e} — this conversation goes on"})
            return
        except OSError as e:
            self._json(500, {"error": f"the deck could not save its settings ({e.strerror or e})"})
            return
        self._json(200, settings)

    def do_POST(self):
        if self._host() is None:
            return
        if self.path == "/interactive":
            if not self._from_this_page() or self.headers.get_content_type() != "application/json":
                return self._json(403, {"error": "Use the dashboard"})
            raw = self._body(1024)
            if raw is None:
                return
            try:
                ticket, _ = interactive_view(json.loads(raw))
            except (OSError, ValueError, RecursionError, RuntimeError):
                return self._json(404, {"error": "View unavailable"})
            return self._json(200, {"src": ticket})
        if self.path == "/media":
            if not self._from_this_page() or self.headers.get_content_type() != "application/json":
                return self._json(403, {"error": "Use the dashboard"})
            raw = self._body(8192)
            if raw is None:
                return
            try:
                return self._json(200, media_manifest(json.loads(raw)))
            except (ValueError, RecursionError):
                return self._json(400, {"error": "Invalid media list"})
        if self.path == "/speak":
            if not self._from_this_page() or self.headers.get_content_type() != "application/json":
                return self._json(403, {"error": "speech is asked for from the dashboard itself"})
            raw = self._body(4 * MAX_SAY + 64)
            if raw is None:
                return
            try:
                opts = json.loads(raw.decode("utf-8"))
                audio = say(opts.get("text"), opts)
            except (ValueError, AttributeError):
                return self._json(400 if mouth_url() else 503, {"error": "nothing to say, or this deck has no voice"})
            except OSError:
                return self._json(502, {"error": "the deck's voice is not answering"})
            return self._send(200, "audio/wav", audio)
        if self.path.split("?", 1)[0] == "/reflex":
            if not self._from_this_page():
                self._json(403, {"error": "Use the local dashboard."})
                return
            data = self._body(32768)
            if data is None:
                return
            try:
                result = reflex(json.loads(data)["text"])
            except (OSError, ValueError, TypeError, KeyError, IndexError):
                self._json(503, {"error": "Reflex unavailable. Your draft is unchanged."})
                return
            self._json(200, result)
            return
        if self.path.split("?", 1)[0] != "/transcribe":
            self._send(404, "text/plain; charset=utf-8", b"not found\n")
            return
        if not self._from_this_page():
            self._json(403, {"error": "speech is sent from the dashboard itself"})
            return
        if not STT_URL:
            self._json(503, {"error": "this deck has no voice model installed"})
            return
        wav = self._body(MAX_AUDIO)
        if wav is None:
            return
        if len(wav) < 44 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
            self._json(400, {"error": "audio must be a WAV recording"})
            return
        try:
            text = transcribe(wav, tentative=True) if self.headers.get("X-Holon-Preview") == "1" else transcribe(wav)
        except urllib.error.HTTPError as e:
            e.close()
            self._json(502, {"error": f"the deck's ears refused the recording (HTTP {e.code})"})
            return
        except (OSError, ValueError):
            self._json(502, {"error": "the deck's ears are not answering"})
            return
        self._json(200, {"text": text})

    # ── the page ──
    def _page(self, host, try_theme=""):
        try:
            with open(os.path.join(HERE, "index.html"), encoding="utf-8") as f:
                page = f.read()
        except OSError:
            self._send(500, "text/plain; charset=utf-8", b"holon: index.html is missing\n")
            return
        token = read_token()
        settings, looks = load_settings(), themes()
        # ?theme= tries a look for this one page load; the deck's setting stands.
        theme = try_theme if try_theme in looks else settings["theme"]
        css, script = theme_parts(theme)
        if not css:
            theme = PLAIN
        # The harness has a page of its own, where its connections, memory and
        # schedule are kept. This page links there and loads nothing from it.
        # The token rides in the fragment, as the harness's own launchers hand
        # it over: a fragment is not sent to any server.
        pre = f"http://{host}:{PRE_PORT}/"
        key = ("#token=" + urllib.parse.quote(token, safe="")) if token else ""
        def asset(name, prefix="desktop"):
            with open(os.path.join(HERE, prefix + "." + name), encoding="utf-8") as f:
                return f.read()

        try:
            audio = urllib.parse.urlsplit(STT_URL).hostname or "off"
        except ValueError:
            audio = "unknown"
        config = {"desktop": True, "youtube": True, "welcome": os.environ.get("HOLON_WELCOME", "1").strip() != "0", "mouth": bool(mouth_url()), "audio": audio, "reflex": reflex_base(), "ws": f"ws://{host}:{PRE_PORT}/" + (f"?token={token}" if token else ""),
                  "pre": {"page": pre + key, "connections": pre + "?open=connections&holonLook=" + theme + key},
                  "session": settings["session"], "settings": settings, "theme": theme,
                  "themes": [{"name": name, "label": label} for name, label in looks.items()]}
        nonce = secrets.token_urlsafe(16)
        fill = {
            # "</" cannot appear inside a <script>; nothing else in JSON can end one.
            "/*HOLON_CONFIG*/null": json.dumps(config).replace("</", "<\\/"),
            "/*HOLON_THEME_CSS*/": css,
            "/*HOLON_THEME_JS*/": script,
            "/*HOLON_STUDIO_JS*/": "\n".join(asset("js", name) for name in ("instruments", "life", "buddy", "native", "social", "front", "pilot", "web", "evolution", "skills", "living", "continuity", "studio", "media")),
            "/*HOLON_STUDIO_CSS*/": "\n".join(asset("css", name) for name in ("palettes", "studio", "buddy", "living", "media", "web")),
            "/*HOLON_DESKTOP_JS*/": asset("js"),
            "/*HOLON_DESKTOP_CSS*/": asset("css"),
            "__NONCE__": nonce,
        }
        # One pass over the template: what is written in is never read again
        # for further marks.
        page = re.sub("|".join(re.escape(mark) for mark in fill), lambda m: fill[m.group(0)], page)
        # Allow only the dedicated, sandboxed view path on this deck (the
        # published port can differ from the container's listening port).
        authority = self.headers.get("Host", "").lower()
        if not re.fullmatch(re.escape(host) + r"(?::[0-9]{1,5})?", authority):
            return self._json(403, {"error": "Invalid dashboard address"})
        csp = ("default-src 'none'; "
               f"script-src 'nonce-{nonce}'; style-src 'unsafe-inline'; img-src 'self' https: blob:; "
               f"media-src 'self' https: blob:; frame-src https://www.youtube-nocookie.com/embed/ http://{authority}/interactive/; "
               f"connect-src 'self' ws://{host}:{PRE_PORT}; "
               "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self._send(200, "text/html; charset=utf-8", page.encode("utf-8"), csp)

    def _json(self, status, obj):
        self._send(status, "application/json", json.dumps(obj).encode())

    def _send(self, status, ctype, body, csp="default-src 'none'; frame-ancestors 'none'", cache="no-store", isolated=False):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", csp)
        # The microphone is for this page alone, and only this page asks.
        if isolated:
            self.send_header("Permissions-Policy", "microphone=(), camera=(), geolocation=(), display-capture=(), "
                             "clipboard-read=(), clipboard-write=(), payment=(), fullscreen=()")
            self.send_header("X-DNS-Prefetch-Control", "off")
        else:
            self.send_header("Permissions-Policy", "microphone=(self), camera=(self), geolocation=()")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass  # the deck does not narrate its own plumbing


def serve(port, bind="0.0.0.0"):
    return ThreadingHTTPServer((bind, port), Handler)


def check_mouth():
    """Ask for one word the way the page asks for a reply. Used by the
    installer, from inside this container: a recording back means the mouth
    is up and its voice is loaded."""
    if not mouth_url():
        print("no speech service is configured", file=sys.stderr)
        return 1
    try:
        say("Ready.")
    except (OSError, ValueError) as e:
        print(f"the mouth did not answer: {e}", file=sys.stderr)
        return 1
    return 0


def check_ears():
    """Send half a second of silence the way the page sends speech. Used by
    the installer, from inside this container: an answer means the ears are
    up and their model is loaded."""
    if not STT_URL:
        print("no voice service is configured", file=sys.stderr)
        return 1
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\0\0" * 8000)
    try:
        transcribe(buf.getvalue())
    except urllib.error.HTTPError as e:
        e.close()
        print(f"the voice service refused a recording (HTTP {e.code})", file=sys.stderr)
        return 1
    except (OSError, ValueError) as e:
        print(f"the voice service is not answering ({e})", file=sys.stderr)
        return 1
    print(f"ears answer at {STT_URL}")
    return 0


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-ears"]:
        sys.exit(check_ears())
    if sys.argv[1:] == ["--check-mouth"]:
        sys.exit(check_mouth())
    port = int(os.environ.get("AMBIENT_PORT", "7750"))
    # By default this binds every interface *inside the container*; compose
    # publishes it on the host's loopback only. On the host's own network
    # (compose.host.yaml) AMBIENT_BIND keeps it on loopback directly.
    bind = os.environ.get("AMBIENT_BIND", "0.0.0.0")
    print(f"[holon] ambient dashboard on http://127.0.0.1:{port}", flush=True)
    serve(port, bind).serve_forever()
