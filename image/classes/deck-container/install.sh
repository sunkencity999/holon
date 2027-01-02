#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon-deck installer — the container class (deck-container)
#
# Measures the body it stands on, ensures Docker, finds a mind for the deck —
# an inference engine already on this machine, an OpenAI-compatible endpoint
# elsewhere on your network, or holon's own containerized mind — gives it
# ears, and brings up the harness and the ambient dashboard built for that
# body. Then it checks, from inside the containers, that the mind answers
# and the ears hear.
#
#   ./install.sh                          measure, detect, build, check
#   ./install.sh --endpoint http://10.0.0.5:8080     a mind on your network
#   MODEL_FILE=small.gguf ./install.sh --mind        holon's own mind tier
#   ./install.sh --dry-run                show the plan, change nothing
#
# The mind:
#   --engine <ollama|lmstudio|llamacpp|container|none>   skip detection
#   --endpoint <url>   any OpenAI-compatible endpoint (/v1 appended if absent)
#   --model <id>       model id to wire (else: a loaded model, else the first)
#   --mind             containerized mind tier (also: --profile mind)
# The body — each is measured unless you say otherwise:
#   --class <thin|mid|full>     how much mind this body can carry
#   --accel <cpu|cuda|vulkan>   what the containerized mind computes on
#   --net <bridge|host>         how the containers reach this machine
# The ears — push-to-talk in the dashboard:
#   --voice-model <name>     tiny.en base.en small.en, or tiny base small
#                            (any language); default by class
#   --voice-endpoint <url>   a transcription service elsewhere instead
#   --no-voice               no ears: a deck you type to
# The mouth — replies read aloud, by a voice made on this machine (Piper):
#   --mouth                  give the deck a voice (en_US-lessac-medium; about
#                            60 MB, fetched once). Kept across re-installs.
#   --mouth-voice <name>     another Piper voice, e.g. en_GB-alba-medium
#   --no-mouth               no voice: replies are read, not heard
# The look — what the dashboard wears until someone chooses in the page:
#   --theme <name>     a look in ambient/themes: yako (the default), or plain
# Reach:
#   --lan              publish the harness on every interface (see warning)
#   --bind <addr>      also publish the harness on one address, e.g. a wired link
#   --tailnet          also publish it on this machine's tailnet address:
#                      membership in the tailnet is the credential
# The desktop — a deck in a container has no screen of its own:
#   --desktop          let the agent see and operate this computer's desktop:
#                      PRE's host bridge, a small helper that runs here in your
#                      session (and at login) and connects to the harness.
#                      Needs Node.js 18.15+ on this machine. Kept across
#                      re-installs until you say otherwise.
#   --no-desktop       stop sharing it: the helper and its token are removed
#   --with-web         prepare Holon Web and the companion now (Node.js 22.12+ and npm)
#   holon install --check   check this host before setup, without downloading anything
# The icon — the deck among this machine's apps (Holon.app on a Mac, an entry
# in a Linux app launcher, a Start menu shortcut on Windows): it opens the
# deck as `holon` does. Put there unless you say:
#   --no-app           no icon; one that holon put there is taken away
# And:
#   --install-docker   install Docker when missing (Linux only)
#   --dry-run          resolve everything, print the plan, touch nothing
#
# Env: PRE_WEB_PORT (7749)  AMBIENT_PORT (7750)  VOICE_PORT (7751)  MOUTH_PORT (7753)  MOUTH_DIR
#      MIND_PORT (7752)  MODEL_DIR  MODEL_FILE  MIND_CTX  MIND_IMAGE
#      VOICE_DIR  VOICE_LANG  HOLON_VOICE_MIRROR  PRE_SRC (a PRE checkout)
#      PRE_REPO (Git URL)  PRE_REF (commit, branch or tag)
#      HOLON_EXTRA_ORIGINS (browser origins allowed at the harness)
#      HOLON_TURN_WAIT (180: seconds the closing check waits for a first answer)
#      HOLON_THEME (the same as --theme)  HOLON_TAILSCALE (the tailscale binary)
#      HOLON_HOST_NODE (the node the desktop helper runs on, when not the first on PATH)
#      HOLON_DESKTOP_WAIT (20: seconds the closing check waits for the desktop helper)
#
# Written for bash 3.2, because that is what macOS ships.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"

say()  { echo "[holon] $*"; }
warn() { echo "[holon] $*" >&2; }
die()  { echo "[holon] $*" >&2; exit 1; }
usage() { sed -n '2,/^# Written for bash/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

INSTALL_DOCKER=0 LAN=0 TAILNET=0 MIND=0 DRY_RUN=0 NO_VOICE=0 WITH_WEB=0
ENGINE_CHOICE="" ENDPOINT_URL="" MODEL_CHOICE="" BIND_ADDR=""
CLASS_CHOICE="" ACCEL_CHOICE="" NET_CHOICE="" VOICE_ENDPOINT="" VOICE_CHOICE="${VOICE_MODEL:-}"
MOUTH=""              # on | off; empty = as the last install left it
MOUTH_CHOICE=""
THEME="${HOLON_THEME:-yako}"
DESKTOP=""            # on | off; empty = as the last install left it
APP="on"              # on | off; none = this copy of holon has no app installer
need() { [[ $# -ge 2 ]] || die "$1 needs a value"; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --lan)      LAN=1; shift ;;
    --tailnet)  TAILNET=1; shift ;;
    --bind)     need "$@"; BIND_ADDR="$2"; shift 2 ;;
    --mind)     MIND=1; shift ;;
    --profile)  need "$@"; [[ "$2" == "mind" ]] || die "unknown --profile: $2 (only 'mind')"; MIND=1; shift 2 ;;
    --engine)   need "$@"; ENGINE_CHOICE="$2"; shift 2 ;;
    --endpoint) need "$@"; ENDPOINT_URL="$2"; shift 2 ;;
    --model)    need "$@"; MODEL_CHOICE="$2"; shift 2 ;;
    --class)    need "$@"; CLASS_CHOICE="${2#deck-}"; shift 2 ;;
    --accel)    need "$@"; ACCEL_CHOICE="$2"; shift 2 ;;
    --net)      need "$@"; NET_CHOICE="$2"; shift 2 ;;
    --no-voice) NO_VOICE=1; shift ;;
    --voice-model)    need "$@"; VOICE_CHOICE="$2"; shift 2 ;;
    --voice-endpoint) need "$@"; VOICE_ENDPOINT="$2"; shift 2 ;;
    --mouth)    [[ "$MOUTH" != "off" ]] || die "choose one: --mouth or --no-mouth"; MOUTH="on"; shift ;;
    --mouth-voice) need "$@"; [[ "$MOUTH" != "off" ]] || die "choose one: --mouth-voice or --no-mouth"; MOUTH="on"; MOUTH_CHOICE="$2"; shift 2 ;;
    --no-mouth) [[ "$MOUTH" != "on" ]] || die "choose one: --mouth or --no-mouth"; MOUTH="off"; shift ;;
    --theme)    need "$@"; THEME="$2"; shift 2 ;;
    --desktop)  [[ "$DESKTOP" != "off" ]] || die "choose one: --desktop or --no-desktop"; DESKTOP="on"; shift ;;
    --with-web) WITH_WEB=1; shift ;;
    --no-desktop) [[ "$DESKTOP" != "on" ]] || die "choose one: --desktop or --no-desktop"; DESKTOP="off"; shift ;;
    --no-app)   APP="off"; shift ;;
    --dry-run)  DRY_RUN=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *) die "unknown argument: $1 (try --help)" ;;
  esac
done

# A deck has one mind at a time; say so rather than silently preferring one.
sources=0
[[ -n "$ENDPOINT_URL" ]] && sources=$((sources + 1))
[[ $MIND -eq 1 ]] && sources=$((sources + 1))
[[ -n "$ENGINE_CHOICE" ]] && sources=$((sources + 1))
[[ $sources -le 1 ]] || die "choose one source for the mind: --endpoint, --engine or --mind"
[[ -z "$BIND_ADDR" || $LAN -eq 0 ]] || die "choose one: --lan (every interface) or --bind <addr> (one)"
[[ $TAILNET -eq 0 || $LAN -eq 0 ]] || die "choose one: --lan (every interface) or --tailnet (the tailnet's)"
[[ $TAILNET -eq 0 || -z "$BIND_ADDR" ]] || die "choose one: --tailnet or --bind <addr> (--tailnet is --bind with the address looked up)"
[[ $NO_VOICE -eq 0 || -z "$VOICE_ENDPOINT" ]] || die "choose one: --no-voice or --voice-endpoint <url>"
case "$CLASS_CHOICE" in ""|thin|mid|full) ;; *) die "unknown --class: $CLASS_CHOICE (thin, mid, full)" ;; esac
case "$ACCEL_CHOICE" in ""|cpu|cuda|vulkan) ;; nvidia) ACCEL_CHOICE=cuda ;; *) die "unknown --accel: $ACCEL_CHOICE (cpu, cuda, vulkan)" ;; esac
case "$NET_CHOICE" in ""|bridge|host) ;; *) die "unknown --net: $NET_CHOICE (bridge, host)" ;; esac
# A look is a stylesheet this deck carries; anything else is refused here
# rather than quietly ignored by the dashboard later.
looks() {
  local f n out="plain"
  [[ -f "$HERE/ambient/themes/yako.css" ]] && out="$out, yako"
  for f in "$HERE"/ambient/themes/*.css; do
    [[ -f "$f" ]] || continue
    n="${f##*/}"
    [[ "$n" == yako.css ]] || out="$out, ${n%.css}"
  done
  echo "$out"
}
case "$THEME" in
  plain) ;;
  ""|*[!a-z0-9-]*|[!a-z]*) die "unknown --theme: $THEME (this deck has: $(looks))" ;;
  *) [[ -f "$HERE/ambient/themes/$THEME.css" ]] || die "unknown --theme: $THEME (this deck has: $(looks))" ;;
esac

# The icon is put there by the script that also serves `holon app`.
APP_INSTALLER="$REPO_ROOT/app/install-app.sh"
[[ -x "$APP_INSTALLER" ]] || APP="none"

PORT="${PRE_WEB_PORT:-7749}"
AMBIENT="${AMBIENT_PORT:-7750}"
VOICE_PORT="${VOICE_PORT:-7751}"
MIND_PORT="${MIND_PORT:-7752}"
MOUTH_PORT="${MOUTH_PORT:-7753}"
TURN_WAIT="${HOLON_TURN_WAIT:-180}"
DESKTOP_WAIT="${HOLON_DESKTOP_WAIT:-20}"
case "$DESKTOP_WAIT" in ""|*[!0-9]*) die "HOLON_DESKTOP_WAIT must be a number of seconds: $DESKTOP_WAIT" ;; esac
DATA_DIR="$HERE/data/pre"
STATE_DIR="$HERE/data/holon"
VOICE_DIR="${VOICE_DIR:-$HERE/models/voice}"
MOUTH_DIR="${MOUTH_DIR:-$HERE/models/mouth}"
VOICE_MIRROR="${HOLON_VOICE_MIRROR:-https://huggingface.co/ggerganov/whisper.cpp/resolve/main}"
MODEL_DIR="${MODEL_DIR:-$HERE/models}"
MODEL_FILE="${MODEL_FILE:-}"
DEFAULT_PRE=https://github.com/sunkencity999/pre.git
PRE_REPO="${PRE_REPO:-$DEFAULT_PRE}"
PROBE_TIMEOUT="${HOLON_PROBE_TIMEOUT:-3}"
BUILD="$HERE/.build"

# Prompts only make sense with a human at a terminal.
INTERACTIVE=0
if [[ -t 0 && $DRY_RUN -eq 0 ]]; then INTERACTIVE=1; fi

# ── The body ─────────────────────────────────────────────────────────
# What this machine is, measured. Each HOLON_HOST_* variable overrides one
# measurement: for a machine that reports itself wrongly, and for the tests.
OS="${HOLON_HOST_OS:-$(uname -s)}"
DISTRO="unknown"
# shellcheck disable=SC1091
[[ -r /etc/os-release ]] && DISTRO=$(. /etc/os-release && echo "${ID:-unknown}")
case "$OS" in
  Darwin) BODY_OS=macos ;;
  Linux)  BODY_OS=linux
          if [[ -z "${HOLON_HOST_OS:-}" ]] && grep -qi microsoft /proc/version 2>/dev/null; then BODY_OS=wsl; fi ;;
  *)      BODY_OS=$(printf '%s' "$OS" | tr '[:upper:]' '[:lower:]') ;;
esac

case "${HOLON_HOST_ARCH:-$(uname -m)}" in
  x86_64|amd64)        BODY_ARCH=amd64 ;;
  arm64|aarch64)       BODY_ARCH=arm64 ;;
  armv7l|armv6l|armhf) BODY_ARCH=arm32 ;;
  *)                   BODY_ARCH="${HOLON_HOST_ARCH:-$(uname -m)}" ;;
esac
# A 64-bit kernel under a 32-bit userland (an older Raspberry Pi OS) builds
# 32-bit containers, whatever the kernel says.
if [[ -z "${HOLON_HOST_ARCH:-}" && "$BODY_ARCH" == arm64 && "$(getconf LONG_BIT 2>/dev/null || echo 64)" == 32 ]]; then
  BODY_ARCH=arm32
fi

host_ram_gb() {
  local n=""
  if [[ "$OS" == "Darwin" ]]; then
    n=$(sysctl -n hw.memsize 2>/dev/null || true)
    case "$n" in ''|*[!0-9]*) ;; *) echo $(( (n + 536870912) / 1073741824 )); return ;; esac
  elif [[ -r /proc/meminfo ]]; then
    n=$(awk '/^MemTotal:/ { print $2; exit }' /proc/meminfo 2>/dev/null || true)
    case "$n" in ''|*[!0-9]*) ;; *) echo $(( (n + 524288) / 1048576 )); return ;; esac
  fi
  echo 0
}
host_cores() {
  local n
  n=$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)
  case "$n" in ''|*[!0-9]*) n=1 ;; esac
  echo "$n"
}
# The GPU a *container* could be given. Apple's is not one of them: Docker on
# macOS runs containers in a Linux VM that Metal does not reach.
host_gpu() {
  [[ "$BODY_OS" == "macos" ]] && { echo none; return; }
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then echo nvidia; return; fi
  if ls /dev/dri/renderD* >/dev/null 2>&1; then echo dri; return; fi
  echo none
}
BODY_RAM="${HOLON_HOST_RAM_GB:-$(host_ram_gb)}"
BODY_CORES="${HOLON_HOST_CORES:-$(host_cores)}"
BODY_GPU="${HOLON_HOST_GPU:-$(host_gpu)}"

# The class says how much mind this body can carry by itself (the same three
# classes as docs/IMAGE-PIPELINE.md): thin — a reflex-sized model; mid — a
# working mind; full — the full local mind. It sets defaults, nothing more:
# any body can still borrow a bigger mind over the wire.
if [[ -n "$CLASS_CHOICE" ]]; then
  BODY_CLASS="$CLASS_CHOICE"
elif [[ "$BODY_RAM" -ge 96 ]]; then BODY_CLASS=full
elif [[ "$BODY_RAM" -ge 24 ]]; then BODY_CLASS=mid
else BODY_CLASS=thin
fi

echo "┌─ holon installer (deck-container) ──────────────"
echo "│ body:      $BODY_OS/$BODY_ARCH · ${BODY_RAM} GB · $BODY_CORES cores · class $BODY_CLASS$( [[ "$BODY_GPU" == none ]] || echo " · GPU: $BODY_GPU" )"
echo "│ host OS:   $OS ($DISTRO)"
echo "│ repo:      $REPO_ROOT"
echo "└──────────────────────────────────────────────────"
if [[ "$BODY_ARCH" == "arm32" ]]; then
  warn "note: this is a 32-bit ARM userland. Nothing here has been tried on one, and the"
  warn "      voice and mind tiers expect 64-bit. A 64-bit OS on the same board is the"
  warn "      supported path."
fi

command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar >/dev/null 2>&1 || die "Install tar to stage PRE."
python3 -I -c 'import sys, json, hashlib, dataclasses; sys.exit(sys.version_info < (3, 8))' >/dev/null 2>&1 ||
  die "Python 3.8+ is required to integrate PRE, Native Mail and Wrench. Install it and retry."
if [[ -z "${PRE_SRC:-}" ]]; then
  git --version >/dev/null 2>&1 || die "Install Git to fetch PRE."
fi
if [[ $NO_VOICE -eq 0 && -z "$VOICE_ENDPOINT" ]] && ! command -v sha256sum >/dev/null && ! command -v shasum >/dev/null; then
  die "Install sha256sum or shasum to verify the voice model, or use --no-voice."
fi

# ── Docker, or instructions to get it ────────────────────────────────
ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    if [[ "$OS" == "Darwin" ]]; then
      die "Docker not found. On macOS:  brew install --cask docker   (then open Docker.app once)"
    fi
    [[ $INSTALL_DOCKER -eq 1 ]] || die "Docker not found. Re-run with --install-docker, or install it yourself."
    say "installing Docker ($DISTRO) ..."
    curl -fsSL https://get.docker.com | sh
  fi
  docker compose version >/dev/null 2>&1 || die "the 'docker compose' plugin is required but missing."

  # The CLI can be present while the daemon is still booting — or, on macOS,
  # waiting on Docker Desktop's first-launch setup. Wait here and say so,
  # rather than failing opaquely later.
  local err=""
  if ! err=$(docker info 2>&1 >/dev/null); then
    case "$err" in
      *"permission denied"*)
        die "Docker is installed, but this user may not use it. Either
        sudo usermod -aG docker \"\$USER\"   (then log out and back in), or
        run this installer with sudo." ;;
    esac
    if [[ "$OS" == "Darwin" ]]; then
      say "Docker CLI found, but the engine isn't answering yet."
      open -a Docker 2>/dev/null || true
      say "waiting for the Docker engine (up to 5 minutes) ..."
      echo "        if Docker Desktop shows a first-launch setup, complete it —"
      echo "        this script continues on its own once the engine is up."
    else
      say "Docker CLI found, but the daemon isn't running. Trying to start it ..."
      sudo -n systemctl start docker 2>/dev/null || systemctl --user start docker 2>/dev/null || true
    fi
    local i
    for i in $(seq 1 150); do
      docker info >/dev/null 2>&1 && break
      [[ $i -lt 150 ]] || die "the Docker engine still isn't responding. Start it and re-run."
      sleep 2
    done
    say "Docker engine is up ✓"
  fi
}

# ── Finding a mind ───────────────────────────────────────────────────
# Everything here is a question asked of an OpenAI-compatible /v1 base URL.
# None of these functions set globals; resolve_mind does, in one place.

engine_port() {
  case "$1" in
    ollama)   echo "${HOLON_OLLAMA_PORT:-11434}" ;;
    lmstudio) echo "${HOLON_LMSTUDIO_PORT:-1234}" ;;
    llamacpp) echo "${HOLON_LLAMACPP_PORT:-8080}" ;;
  esac
}
engine_label() {
  case "$1" in
    ollama) echo "Ollama" ;; lmstudio) echo "LM Studio" ;; llamacpp) echo "llama.cpp server" ;;
    *) echo "$1" ;;
  esac
}

# engine_ids <base> — the model ids served there, one per line. Fails unless
# the answer is an OpenAI-style model list: LM Studio answers 200 to *any*
# path, so a status code alone proves nothing.
engine_ids() {
  local body
  body=$(curl -s --max-time "$PROBE_TIMEOUT" "$1/models" 2>/dev/null) || return 1
  case "$body" in *'"data"'*) ;; *) return 1 ;; esac
  printf '%s' "$body" | tr -d '\n' \
    | grep -o '"id"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | sed 's/^"id"[[:space:]]*:[[:space:]]*"\(.*\)"$/\1/' || true
}

# engine_loaded <base> — a model already in memory, where the engine can say
# (LM Studio's native API). Wiring to it avoids loading a second one.
engine_loaded() {
  command -v python3 >/dev/null 2>&1 || return 0
  curl -s --max-time "$PROBE_TIMEOUT" "${1%/v1}/api/v0/models" 2>/dev/null | python3 -c '
import json, sys
try:
    for m in json.load(sys.stdin).get("data") or []:
        if m.get("state") == "loaded" and m.get("type") in ("llm", "vlm"):
            print(m["id"])
            break
except Exception:
    pass' 2>/dev/null || true
}

ask() {  # ask <prompt> — one line from the terminal, empty if there is none
  local reply=""
  read -r -p "$1" reply </dev/tty || reply=""
  printf '%s' "$reply"
}

# choose_model <base> — print the model id to wire. Status 1: not an engine;
# 2: an engine with no models.
choose_model() {
  local base="$1" ids loaded count
  ids=$(engine_ids "$base") || return 1
  if [[ -n "$MODEL_CHOICE" ]]; then
    if [[ -n "$ids" ]] && ! printf '%s\n' "$ids" | grep -qxF "$MODEL_CHOICE"; then
      warn "note: that engine does not list a model called \"$MODEL_CHOICE\" — wiring it as asked"
    fi
    printf '%s' "$MODEL_CHOICE"
    return 0
  fi
  [[ -n "$ids" ]] || return 2
  loaded=$(engine_loaded "$base")
  if [[ -n "$loaded" ]]; then printf '%s' "$loaded"; return 0; fi
  count=$(printf '%s\n' "$ids" | wc -l | tr -d ' ')
  if [[ $INTERACTIVE -eq 1 && $count -gt 1 ]]; then
    {
      echo "[holon] that engine serves $count models:"
      printf '%s\n' "$ids" | head -12 | awk '{ printf "          %d) %s\n", NR, $0 }'
    } >&2
    local pick
    pick=$(ask "[holon] which one is the deck's mind? [1] ")
    case "$pick" in
      ''|*[!0-9]*) pick=1 ;;
    esac
    printf '%s' "$(printf '%s\n' "$ids" | sed -n "${pick}p")"
    return 0
  fi
  printf '%s\n' "$ids" | head -1 | tr -d '\n'
}

ENGINE_NAME="" ENGINE_URL="" ENGINE_PROBE="" ENGINE_MODEL=""
ENGINE_WHERE=""   # loopback (on this machine) · remote · container (holon's own mind tier)

# wire <name> <base as this host reaches it> <loopback|remote>
# How the *container* reaches it depends on the network the deck gets, which
# is settled once the mind is known.
wire() {
  local model rc=0
  model=$(choose_model "$2") || rc=$?
  case $rc in
    0) ;;
    2) die "$(engine_label "$1") is answering at $2 but serves no models yet — load or pull one, then re-run." ;;
    *) return 1 ;;
  esac
  [[ -n "$model" ]] || die "could not determine a model id at $2 — pass --model <id>"
  ENGINE_NAME="$1" ENGINE_PROBE="$2" ENGINE_WHERE="$3" ENGINE_MODEL="$model"
}

wire_local() {  # an engine on this machine's loopback, by convention port
  local port
  port=$(engine_port "$1")
  wire "$1" "http://127.0.0.1:$port/v1" loopback
}

wire_endpoint() {
  local typed="${ENDPOINT_URL%/}" base inside
  case "$typed" in *://*) ;; *) typed="http://$typed" ;; esac
  case "$typed" in
    */v[0-9]|*/v[0-9][0-9]) base="$typed" ;;
    *) base="$typed/v1" ;;
  esac
  # A loopback address typed here means this machine, not the container.
  case "$base" in
    *//127.0.0.1[:/]*|*//localhost[:/]*) inside=loopback ;;
    *) inside=remote ;;
  esac
  if ! wire "endpoint" "$base" "$inside"; then
    [[ -n "$MODEL_CHOICE" ]] || die "nothing at $base answers as an OpenAI-compatible engine, so its model id
        cannot be learned. Start it — or pass --model <id> to wire it sight unseen."
    warn "note: $base is not answering right now — wiring it as asked (model \"$MODEL_CHOICE\")"
    ENGINE_NAME="endpoint" ENGINE_PROBE="$base" ENGINE_WHERE="$inside" ENGINE_MODEL="$MODEL_CHOICE"
  fi
}

wire_container() {
  if [[ -z "$MODEL_FILE" ]]; then
    local found count
    found=$(cd "$MODEL_DIR" 2>/dev/null && ls -1 -- *.gguf 2>/dev/null || true)
    count=$(printf '%s' "$found" | grep -c . || true)
    case "$count" in
      1) MODEL_FILE="$found" ;;
      0) die "the containerized mind needs a model: drop a .gguf into $MODEL_DIR
        (or set MODEL_DIR and MODEL_FILE) and re-run." ;;
      *) die "several models in $MODEL_DIR — pick one:  MODEL_FILE=<name.gguf> ./install.sh --mind" ;;
    esac
  fi
  [[ -f "$MODEL_DIR/$MODEL_FILE" ]] || die "model not found: $MODEL_DIR/$MODEL_FILE"
  MIND=1
  ENGINE_NAME="container" ENGINE_PROBE="" ENGINE_WHERE="container"
  ENGINE_MODEL="${MODEL_CHOICE:-$MODEL_FILE}"
  if [[ "$OS" == "Darwin" ]]; then
    warn "note: Docker on macOS has no GPU access — this mind runs on CPU inside the Docker VM."
    warn "      That suits a reflex-sized model. For a large one, run it on the host"
    warn "      (LM Studio, Ollama, llama-server) and let the deck wire to it instead."
  fi
}

engine_guidance() {
  echo ""
  say "no inference engine detected on this machine."
  if [[ "$OS" == "Darwin" ]]; then
    say "  macOS options:"
    say "    • LM Studio (GUI):   brew install --cask lm-studio   — then start its local server"
    say "    • Ollama (headless): brew install ollama && ollama serve   (then: ollama pull qwen3:4b)"
  else
    say "  Linux options:"
    say "    • Ollama (headless): curl -fsSL https://ollama.com/install.sh | sh && ollama pull qwen3:4b"
  fi
  say "    • a mind elsewhere on your network:   ./install.sh --endpoint http://10.0.0.5:8080"
  say "    • holon's own containerized mind:     drop a GGUF into models/ and use --mind"
}

resolve_mind() {
  # An explicit --endpoint wins over everything: no detection, no menu.
  if [[ -n "$ENDPOINT_URL" ]]; then wire_endpoint; return; fi
  if [[ $MIND -eq 1 ]]; then wire_container; return; fi
  case "$ENGINE_CHOICE" in
    none) return ;;
    container) wire_container; return ;;
    ollama|lmstudio|llamacpp)
      wire_local "$ENGINE_CHOICE" || die "$(engine_label "$ENGINE_CHOICE") is not answering on 127.0.0.1:$(engine_port "$ENGINE_CHOICE").
        Start it, or choose another mind with --engine / --endpoint."
      return ;;
    "") ;;
    *) die "unknown --engine: $ENGINE_CHOICE (ollama, lmstudio, llamacpp, container, none)" ;;
  esac
  # A model sitting in the models dir with MODEL_FILE naming it is a request.
  if [[ -n "$MODEL_FILE" && -f "$MODEL_DIR/$MODEL_FILE" ]]; then wire_container; return; fi

  # Auto-detect: meet the machine where it already stands.
  local found="" e
  for e in ollama lmstudio llamacpp; do
    if engine_ids "http://127.0.0.1:$(engine_port "$e")/v1" >/dev/null; then
      say "detected: $(engine_label "$e") on :$(engine_port "$e")"
      found="$found $e"
    fi
  done
  found="${found# }"
  if [[ -z "$found" ]]; then
    engine_guidance
    if [[ $INTERACTIVE -eq 1 ]]; then
      case "$(ask "[holon] bring the harness up without a mind for now? [Y/n] ")" in
        n|N|no|No|NO) exit 0 ;;
      esac
    fi
    return
  fi
  local pick="${found%% *}"
  if [[ $INTERACTIVE -eq 1 && "$found" == *" "* ]]; then
    local reply
    reply=$(ask "[holon] wire the deck's mind to which one? ($found — enter for $pick, or paste an endpoint URL) ")
    case "$reply" in
      "") ;;
      http://*|https://*) ENDPOINT_URL="$reply"; wire_endpoint; return ;;
      ollama|lmstudio|llamacpp) pick="$reply" ;;
      *) die "not one of: $found" ;;
    esac
  fi
  wire_local "$pick" || die "$(engine_label "$pick") stopped answering while being wired."
}

# Docker comes first in a real run: which Docker this is decides how the deck
# is wired. A dry run only looks.
[[ $DRY_RUN -eq 1 ]] || ensure_docker

# Docker Desktop (and its kin on macOS) run containers in a VM and carry
# host.docker.internal through to this machine's loopback. A plain engine on
# Linux does neither.
docker_kind() {
  local line=""
  command -v docker >/dev/null 2>&1 && line=$(docker info --format '{{.OperatingSystem}}' 2>/dev/null || true)
  case "$line" in
    *"Docker Desktop"*) echo desktop ;;
    "") if [[ "$BODY_OS" == "macos" ]]; then echo desktop; else echo engine; fi ;;   # not answering: the usual
    *)  if [[ "$BODY_OS" == "macos" ]]; then echo desktop; else echo engine; fi ;;
  esac
}
DOCKER_KIND="${HOLON_DOCKER_KIND:-$(docker_kind)}"

resolve_mind

# ── The network the deck gets ────────────────────────────────────────
# A bridged container cannot see a plain Linux host's 127.0.0.1 — which is
# where Ollama, llama.cpp and LM Studio listen by default. There the harness
# and the dashboard share the host's network instead and bind loopback
# themselves. Everywhere else a bridge is enough, and is the smaller reach.
compose_can_reset() {   # compose.host.yaml needs !reset: docker compose >= 2.24
  local v major minor
  v="${HOLON_COMPOSE_VERSION:-$(docker compose version --short 2>/dev/null || true)}"
  v="${v#v}"
  [[ -n "$v" ]] || return 2
  major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  case "$major$minor" in *[!0-9]*) return 2 ;; esac
  [[ $major -gt 2 || ( $major -eq 2 && $minor -ge 24 ) ]]
}
NET="bridge"
if [[ "$NET_CHOICE" == "host" ]]; then
  [[ "$BODY_OS" != "macos" ]] || die "--net host: Docker on macOS runs containers in a VM, so its \"host\" network is
        not this Mac's. The default (bridge) already reaches engines on this Mac."
  NET="host"
elif [[ -z "$NET_CHOICE" && "$BODY_OS" != "macos" && "$DOCKER_KIND" == "engine" && "$ENGINE_WHERE" == "loopback" ]]; then
  NET="host"
fi
if [[ "$NET" == "host" ]]; then
  rc=0; compose_can_reset || rc=$?
  if [[ $rc -eq 1 || ( $rc -eq 2 && $DRY_RUN -eq 0 ) ]]; then
    [[ -z "$NET_CHOICE" ]] || die "--net host needs docker compose 2.24 or newer (this is $(docker compose version --short 2>/dev/null || echo unknown))."
    warn "note: this docker compose is too old to share the host's network (needs 2.24)."
    warn "      Staying on a bridge: the engine will have to listen beyond loopback."
    NET="bridge"
  fi
fi

# Now the address the container uses for its mind can be settled.
case "$ENGINE_WHERE" in
  container)
    if [[ "$NET" == "host" ]]; then ENGINE_URL="http://127.0.0.1:$MIND_PORT/v1"; else ENGINE_URL="http://mind:8080/v1"; fi ;;
  loopback)
    ENGINE_URL="$ENGINE_PROBE"
    if [[ "$NET" == "bridge" ]]; then
      ENGINE_URL="${ENGINE_URL/\/\/127.0.0.1///host.docker.internal}"
      ENGINE_URL="${ENGINE_URL/\/\/localhost///host.docker.internal}"
    fi ;;
  remote) ENGINE_URL="$ENGINE_PROBE" ;;
esac

# ── What the containerized mind computes on ──────────────────────────
# Only holon's own mind tier is affected: an engine on the host, or a mind
# over the wire, brings its own acceleration.
nvidia_for_containers() {
  if [[ -n "${HOLON_NVIDIA_RUNTIME:-}" ]]; then [[ "$HOLON_NVIDIA_RUNTIME" == "1" ]]; return; fi
  command -v docker >/dev/null 2>&1 || return 1
  docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q nvidia && return 0
  docker info 2>/dev/null | grep -qi 'nvidia.com/gpu'
}
ACCEL="cpu" ACCEL_NOTE=""
if [[ -n "$ACCEL_CHOICE" ]]; then
  if [[ "$BODY_OS" == "macos" && "$ACCEL_CHOICE" != "cpu" ]]; then
    die "--accel $ACCEL_CHOICE: Docker on macOS cannot give a container a GPU. Run the model on the
        Mac itself (LM Studio, Ollama, llama-server use Metal) and let the deck wire to it."
  fi
  ACCEL="$ACCEL_CHOICE"
  if [[ "$ACCEL" == "cuda" ]] && ! nvidia_for_containers; then ACCEL_NOTE="cuda-unchecked"; fi
elif [[ "$BODY_GPU" == "nvidia" ]]; then
  if nvidia_for_containers; then ACCEL="cuda"; else ACCEL_NOTE="nvidia-no-toolkit"; fi
elif [[ "$BODY_GPU" == "dri" ]]; then
  ACCEL_NOTE="dri-opt-in"
fi
if [[ -z "${MIND_IMAGE:-}" ]]; then
  case "$ACCEL" in
    cuda)   MIND_IMAGE="ghcr.io/ggml-org/llama.cpp:server-cuda" ;;
    vulkan) MIND_IMAGE="ghcr.io/ggml-org/llama.cpp:server-vulkan" ;;
    *)      MIND_IMAGE="ghcr.io/ggml-org/llama.cpp:server" ;;
  esac
fi
# How much the mind tier can hold at once. The harness's own prompt — its
# instructions and tool descriptions — measured about 7,400 tokens on a real
# model, before a word is said: a thin body gets twice that, not less.
PROMPT_TOKENS=7400
if [[ -z "${MIND_CTX:-}" ]]; then
  case "$BODY_CLASS" in thin) MIND_CTX=16384 ;; full) MIND_CTX=65536 ;; *) MIND_CTX=32768 ;; esac
fi
case "$MIND_CTX" in ''|*[!0-9]*) die "MIND_CTX must be a number of tokens (got: $MIND_CTX)" ;; esac
if [[ $MIND -eq 1 ]]; then
  if (( MIND_CTX < PROMPT_TOKENS + 2048 )); then
    warn "note: MIND_CTX=$MIND_CTX leaves almost no room: the harness's own prompt is about"
    warn "      $PROMPT_TOKENS tokens before anything is said. 16384 is the least that holds a conversation."
  fi
  case "$ACCEL_NOTE" in
    nvidia-no-toolkit)
      warn "note: this machine has an NVIDIA GPU, but Docker cannot hand it to a container yet."
      warn "      The mind tier will run on CPU. To use the GPU, install the"
      warn "      NVIDIA Container Toolkit and re-run:"
      warn "      https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html" ;;
    cuda-unchecked)
      warn "note: --accel cuda as asked, but Docker does not list an NVIDIA runtime — the mind"
      warn "      tier will fail to start unless the NVIDIA Container Toolkit is installed." ;;
    dri-opt-in)
      warn "note: this machine has an AMD or Intel GPU. The mind tier will run on CPU;"
      warn "      --accel vulkan tries the GPU (nobody has run that path on real hardware yet)." ;;
  esac
  [[ "$ACCEL" != "vulkan" ]] || warn "note: --accel vulkan is untested on real hardware — say what happens."
fi

# ── The ears ─────────────────────────────────────────────────────────
# whisper.cpp with a small model, in its own container: speech recorded in
# the dashboard while the talk key is held becomes text here, on this
# machine. A thin body gets the smallest model.
voice_sha() {   # published SHA-256 of each model this installer will fetch
  case "$1" in
    tiny.en)  echo 921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f ;;
    base.en)  echo a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002 ;;
    small.en) echo c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d ;;
    tiny)     echo be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21 ;;
    base)     echo 60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe ;;
    small)    echo 1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b ;;
    *) return 1 ;;
  esac
}
voice_mb() { case "$1" in tiny*) echo 78 ;; base*) echo 148 ;; small*) echo 488 ;; *) echo "?" ;; esac; }

VOICE="local" VOICE_MODEL="" VOICE_FILE="" VOICE_URL="" VOICE_NAME="" VOICE_WHY=""
if [[ $NO_VOICE -eq 1 ]]; then
  VOICE="off"
elif [[ -n "$VOICE_ENDPOINT" ]]; then
  VOICE="endpoint"
  VOICE_URL="${VOICE_ENDPOINT%/}"
  case "$VOICE_URL" in *://*) ;; *) VOICE_URL="http://$VOICE_URL" ;; esac
  # A bare host means the OpenAI-style route; a path is taken as given
  # (a whisper.cpp server's is /inference).
  rest="${VOICE_URL#*://}"
  case "$rest" in */*) ;; *) VOICE_URL="$VOICE_URL/v1/audio/transcriptions" ;; esac
  VOICE_NAME="ears at ${rest%%/*}"
  if [[ "$NET" == "bridge" ]]; then
    VOICE_URL="${VOICE_URL/\/\/127.0.0.1///host.docker.internal}"
    VOICE_URL="${VOICE_URL/\/\/localhost///host.docker.internal}"
  fi
else
  if [[ -n "$VOICE_CHOICE" ]]; then VOICE_MODEL="$VOICE_CHOICE"
  elif [[ "$BODY_CLASS" == "thin" ]]; then VOICE_MODEL="tiny.en"
  else VOICE_MODEL="base.en"
  fi
  VOICE_FILE="ggml-$VOICE_MODEL.bin"
  if ! voice_sha "$VOICE_MODEL" >/dev/null && [[ ! -f "$VOICE_DIR/$VOICE_FILE" ]]; then
    die "unknown --voice-model: $VOICE_MODEL (tiny.en, base.en, small.en, tiny, base, small —
        or put your own $VOICE_FILE in $VOICE_DIR)"
  fi
  VOICE_NAME="whisper.cpp · $VOICE_MODEL"
  if [[ "$NET" == "host" ]]; then VOICE_URL="http://127.0.0.1:$VOICE_PORT/inference"; else VOICE_URL="http://voice:8080/inference"; fi
fi
# English-only models hear English; the others work out the language.
case "$VOICE_MODEL" in *.en) VOICE_LANG="en" ;; *) VOICE_LANG="${VOICE_LANG:-auto}" ;; esac
VOICE_THREADS=$BODY_CORES
[[ $VOICE_THREADS -le 4 ]] || VOICE_THREADS=4
[[ $VOICE_THREADS -ge 1 ]] || VOICE_THREADS=1

# ── Where the harness answers ────────────────────────────────────────
# Loopback, always: the deck's own dashboard, client and checks live there.
# --lan widens that to every interface; --bind adds one address beside it.
BIND="127.0.0.1" BIND_ALSO=""
[[ $LAN -eq 1 ]] && BIND="0.0.0.0"
# --tailnet is --bind with the address asked of the tailscale daemon. The
# tailnet is a wire you own end to end — membership is the credential, and
# the daemon, not this script, decides who holds it.
if [[ $TAILNET -eq 1 ]]; then
  TS_BIN="${HOLON_TAILSCALE:-}"   # tests point this at a stand-in
  if [[ -z "$TS_BIN" ]]; then
    TS_BIN="$(command -v tailscale 2>/dev/null || true)"
    if [[ -z "$TS_BIN" && -x "/Applications/Tailscale.app/Contents/MacOS/Tailscale" ]]; then
      TS_BIN="/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    fi
  fi
  [[ -n "$TS_BIN" && -x "$TS_BIN" ]] || die "--tailnet needs tailscale on this machine, and none was found
        (https://tailscale.com/download — or name the address yourself with --bind <addr>)"
  TS_IP="$("$TS_BIN" ip -4 2>/dev/null | head -n 1 || true)"
  case "$TS_IP" in
    100.*) BIND_ADDR="$TS_IP" ;;
    *) die "tailscale is here but reports no tailnet address: is it up? (tailscale up)" ;;
  esac
fi
case "$BIND_ADDR" in
  ""|127.0.0.1|localhost) ;;
  0.0.0.0) BIND="0.0.0.0" ;;
  *) BIND_ALSO="$BIND_ADDR" ;;
esac
if [[ -n "$BIND_ALSO" && "$NET" == "host" ]]; then
  die "--bind $BIND_ALSO does not fit the host network this deck is on: there the
        harness listens on one address only, and moving it off loopback would cut it
        off from its own dashboard. Instead:
          --lan          every interface (read its warning first)
          --net bridge   if the engine listens where a bridged container can reach it
          or keep loopback and bring the other device in through a tunnel:
              ssh -L $PORT:127.0.0.1:$PORT <this-machine>"
fi
REACH="${BIND_ALSO:-$BIND}"     # the widest address the harness answers on
ORIGINS="http://localhost:$AMBIENT,http://127.0.0.1:$AMBIENT,http://localhost:$PORT,http://127.0.0.1:$PORT"
[[ -z "$BIND_ALSO" ]] || ORIGINS="$ORIGINS,http://$BIND_ALSO:$PORT"
# On --lan, devices reach the deck by this machine's address; PRE's Host check
# (and its WS origin allowlist) must know it, or every request is refused.
if [[ $LAN -eq 1 ]]; then
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
  [[ -n "$LAN_IP" ]] && ORIGINS="$ORIGINS,http://$LAN_IP:$PORT"
fi
[[ -n "${HOLON_EXTRA_ORIGINS:-}" ]] && ORIGINS="$ORIGINS,$HOLON_EXTRA_ORIGINS"
if [[ "$REACH" != "127.0.0.1" && $TAILNET -eq 1 ]]; then
  say "the harness will also answer on $REACH:$PORT — this machine's tailnet address."
  say "only members of your tailnet can reach it; the tailscale daemon keeps that list,"
  say "and PRE itself still does not authenticate. Trust the tailnet like you trust"
  say "the machine. (A device reaching the deck by MagicDNS name needs that origin"
  say "allowed too: HOLON_EXTRA_ORIGINS=http://<name>:$PORT)"
elif [[ "$REACH" != "127.0.0.1" ]]; then
  warn ""
  warn "⚠ the harness will be published on $REACH:$PORT, beyond this machine."
  warn "  PRE does not authenticate network clients. Anyone who can reach that port can"
  warn "  talk to the agent, and the agent runs shell commands in its container without"
  warn "  asking. Use this only on a wire you own end to end — a direct cable, a VPN —"
  warn "  or keep the default binding and reach the deck through an SSH tunnel instead:"
  warn "      ssh -L $PORT:127.0.0.1:$PORT <this-machine>"
  warn ""
fi

# ── The desktop ──────────────────────────────────────────────────────
# A deck in a container has no screen: asked for a screenshot, it can only
# say so. With --desktop, PRE's host bridge — a helper that runs on this
# machine, in your own session — connects out to the harness and carries out
# the agent's desktop steps here. Nothing listens on this machine for it. The
# two prove themselves to each other with a token that lives in the deck's
# data folder (the container's ~/.pre) and nowhere else.
DESKTOP_TOKEN="$DATA_DIR/host-bridge-token"
HELPER="$BUILD/web/pre-host-bridge.js"
# Whether an earlier install shared the desktop. (HOLON_HOST_DESKTOP: tests.)
DESKTOP_WAS="${HOLON_HOST_DESKTOP:-}"
if [[ -z "$DESKTOP_WAS" ]]; then
  if [[ -s "$DESKTOP_TOKEN" ]]; then DESKTOP_WAS="yes"; else DESKTOP_WAS="no"; fi
fi
DESKTOP_NOTE="" DESKTOP_WHY="" DESKTOP_REMOVE=0 NODE_BIN="" NODE_VER=""
if [[ -z "$DESKTOP" ]]; then
  if [[ "$DESKTOP_WAS" == "yes" ]]; then DESKTOP="on"; DESKTOP_NOTE=" — kept from the last install"; else DESKTOP="off"; fi
elif [[ "$DESKTOP" == "off" && "$DESKTOP_WAS" == "yes" ]]; then
  DESKTOP_REMOVE=1
fi
if [[ "$DESKTOP" == "on" || $DESKTOP_REMOVE -eq 1 ]]; then
  # ${VAR-…}: an empty HOLON_HOST_NODE means "there is none", for the tests.
  NODE_BIN="${HOLON_HOST_NODE-$(command -v node 2>/dev/null || true)}"
fi
if [[ "$DESKTOP" == "on" ]]; then
  if [[ "$BODY_OS" == "wsl" ]]; then
    # The desktop there is Windows' own: a helper inside WSL would see WSL's
    # display, not the screen you look at. It has to run on the Windows side.
    DESKTOP="windows"
  elif [[ -z "$NODE_BIN" ]]; then
    DESKTOP="blocked" DESKTOP_WHY="Node.js is not on this machine"
  elif ! "$NODE_BIN" -e 'process.exit(typeof require("fs").statfsSync === "function" && parseInt(process.versions.node) >= 18 ? 0 : 1)' >/dev/null 2>&1; then
    DESKTOP="blocked" DESKTOP_WHY="the Node.js on this machine is older than 18.15 or lacks filesystem statistics"
  else
    NODE_VER="$("$NODE_BIN" --version 2>/dev/null || true)"
  fi
fi
# How to get Node.js on this body, in its own words.
node_hint() {
  case "$BODY_OS:$DISTRO" in
    macos:*)                              echo "brew install node     (or the installer from https://nodejs.org)" ;;
    *:debian|*:ubuntu|*:raspbian|*:linuxmint|*:pop) echo "sudo apt install nodejs" ;;
    *:fedora|*:rhel|*:centos|*:rocky|*:almalinux)   echo "sudo dnf install nodejs" ;;
    *:arch|*:manjaro|*:endeavouros)       echo "sudo pacman -S nodejs" ;;
    *)                                    echo "https://nodejs.org (version 18.15 or newer)" ;;
  esac
}
# On a Linux desktop two more things lean on packages the system may not
# carry: the "working" indicator drawn while the agent operates the screen,
# and the return to Holon when it is done. desktop-deps.sh knows them by
# this distribution's names; they are installed further down, and the desktop
# is shared with or without them.
DEPS="$HERE/desktop-deps.sh" DEPS_PLAN=""
if [[ "$DESKTOP" == "on" && "$BODY_OS" == "linux" && -f "$DEPS" ]]; then
  if bash "$DEPS" >/dev/null 2>&1; then
    DEPS_PLAN="shown while the agent works; Holon comes back to the front after"
  elif deps_cmd=$(bash "$DEPS" --command 2>/dev/null); then
    DEPS_PLAN="what it and the return to Holon need gets installed:  $deps_cmd"
  else
    DEPS_PLAN="$({ bash "$DEPS" 2>/dev/null || true; } | sed -n 1p) — see docs/DESKTOP.md"
  fi
fi
if [[ ( "$DESKTOP" == "on" || "$DESKTOP" == "windows" ) && "$REACH" != "127.0.0.1" ]]; then
  warn ""
  warn "⚠ --desktop, with the harness published on $REACH:$PORT:"
  warn "  whoever can reach that port can have the agent look at this computer's screen"
  warn "  and work its keyboard and pointer — and can answer the agent's \"allow this"
  warn "  step?\" questions themselves. That is this machine's own desktop, not a"
  warn "  container. Desktop sharing requires loopback. Remove --lan, --tailnet or --bind."
  [[ $DRY_RUN -eq 1 ]] || die "refusing to expose this desktop without client authentication"
  warn ""
fi

# ── Where PRE comes from ─────────────────────────────────────────────
# A neighboring checkout can contain private or uncommitted work. Only use
# local source when explicitly requested. The release pins a tested commit.
PRE_DIR="${PRE_SRC:-}"
PRE_TMP=""
if [[ -n "$PRE_DIR" ]]; then
  [[ -f "$PRE_DIR/web/server.js" && -f "$PRE_DIR/web/package.json" ]] ||
    die "PRE_SRC must contain web/server.js and web/package.json."
  PRE_FROM="local:$PRE_DIR"
else
  if [[ "$PRE_REPO" == "$DEFAULT_PRE" && -z "${PRE_REF:-}" ]]; then
    PRE_REF=$(cat "$HERE/PRE_REVISION")
    [[ "$PRE_REF" =~ ^[0-9a-f]{40}$ ]] || die "Invalid PRE_REVISION."
  fi
  PRE_REF="${PRE_REF:-HEAD}"
  [[ "$PRE_REF" != -* && "$PRE_REPO" != -* ]] || die "Invalid PRE source or revision."
  # A URL with credentials must never appear in a plan, log or build stamp.
  case "$PRE_REPO" in
    *@*|*\?*|*\#*) die "Use a credential manager and a PRE_REPO URL without credentials or query parameters." ;;
  esac
  PRE_FROM="git:$PRE_REPO"
fi

# ── The mouth ────────────────────────────────────────────────────────
# A voice of the deck's own, when it was asked for: this install or the last.
MOUTH_VOICE="" MOUTH_URL="" MOUTH_NAME="" MOUTH_NOTE=""
if [[ -z "$MOUTH" ]]; then
  MOUTH="off"
  if [[ -f "$BUILD/.env" ]]; then
    MOUTH_VOICE="$(sed -n 's/^MOUTH_VOICE=//p' "$BUILD/.env" | head -n 1)"
    [[ -z "$MOUTH_VOICE" ]] || { MOUTH="on"; MOUTH_NOTE=" — kept from the last install"; }
  fi
fi
if [[ "$MOUTH" == "on" ]]; then
  [[ -z "$MOUTH_CHOICE" ]] || MOUTH_VOICE="$MOUTH_CHOICE"
  [[ -n "$MOUTH_VOICE" ]] || MOUTH_VOICE="en_US-lessac-medium"
  if ! printf '%s' "$MOUTH_VOICE" | grep -Eq '^[a-z]{2,3}_[A-Z]{2}-[A-Za-z0-9_]{1,40}-(x_low|low|medium|high)$'; then
    die "unknown --mouth-voice: $MOUTH_VOICE (a Piper voice, like en_US-lessac-medium or en_GB-alba-medium)"
  fi
  case "$BODY_ARCH" in
    amd64|x86_64|arm64|aarch64) ;;
    *) die "--mouth needs a 64-bit Intel or ARM machine: Piper publishes nothing for $BODY_ARCH" ;;
  esac
  MOUTH_NAME="Piper · $MOUTH_VOICE"
  if [[ "$NET" == "host" ]]; then MOUTH_URL="http://127.0.0.1:$MOUTH_PORT/speak"; else MOUTH_URL="http://mouth:8871/speak"; fi
else
  MOUTH_VOICE=""
fi

PROFILES="ambient"
[[ "$VOICE" == "local" ]] && PROFILES="$PROFILES voice"
[[ "$MOUTH" == "on" ]] && PROFILES="$PROFILES mouth"
[[ $MIND -eq 1 ]] && PROFILES="$PROFILES mind"
# The pieces of compose that fit this body.
COMPOSE_FILES="compose.yaml"
[[ "$NET" == "host" ]] && COMPOSE_FILES="$COMPOSE_FILES:compose.host.yaml"
[[ -z "$BIND_ALSO" ]] || COMPOSE_FILES="$COMPOSE_FILES:compose.bind.yaml"
if [[ $MIND -eq 1 ]]; then
  case "$ACCEL" in cuda|vulkan) COMPOSE_FILES="$COMPOSE_FILES:compose.$ACCEL.yaml" ;; esac
fi
case "$VOICE" in local) voice_plan="$VOICE_MODEL" ;; *) voice_plan="$VOICE" ;; esac

if [[ $DRY_RUN -eq 1 ]]; then
  echo ""
  say "plan (dry run — nothing was changed)"
  if [[ $WITH_WEB -eq 1 ]]; then echo "  Web:       install locked Electron packages for Holon Web and companion"; fi
  echo "  body:      $BODY_OS/$BODY_ARCH · ${BODY_RAM} GB · $BODY_CORES cores · class $BODY_CLASS"
  echo "  docker:    $DOCKER_KIND, $NET network"
  echo "  mind:      ${ENGINE_NAME:-none}${ENGINE_URL:+ → $ENGINE_URL}"
  echo "  model:     ${ENGINE_MODEL:-—}"
  [[ $MIND -eq 0 ]] || echo "  mind tier: $MIND_IMAGE ($ACCEL, context $MIND_CTX)"
  case "$VOICE" in
    off)      echo "  voice:     none" ;;
    endpoint) echo "  voice:     $VOICE_NAME → $VOICE_URL" ;;
    *)        echo "  voice:     $VOICE_NAME (~$(voice_mb "$VOICE_MODEL") MB, fetched once into $VOICE_DIR)" ;;
  esac
  if [[ "$MOUTH" == "on" ]]; then echo "  mouth:     $MOUTH_NAME (fetched once into $MOUTH_DIR)$MOUTH_NOTE"
  else echo "  mouth:     none (--mouth gives the deck a voice of its own)"; fi
  echo "  harness:   $BIND:$PORT${BIND_ALSO:+ and $BIND_ALSO:$PORT}      ambient: 127.0.0.1:$AMBIENT"
  echo "  look:      $THEME"
  case "$DESKTOP" in
    on)      echo "  desktop:   this computer's, through PRE's host bridge (Node.js $NODE_VER, started at login)$DESKTOP_NOTE"
             [[ -z "$DEPS_PLAN" ]] || echo "  indicator: $DEPS_PLAN" ;;
    windows) echo "  desktop:   Windows', through PRE's host bridge — started by you on the Windows side (the steps are printed at the end)" ;;
    blocked) echo "  desktop:   not shared — $DESKTOP_WHY. The helper needs Node.js 18.15 or newer:  $(node_hint)" ;;
    *)       if [[ $DESKTOP_REMOVE -eq 1 ]]; then echo "  desktop:   not shared — the helper and its token will be removed"
             else echo "  desktop:   not shared (--desktop lets the agent see and operate this computer)"; fi ;;
  esac
  case "$APP" in
    on)   echo "  icon:      Holon, among this machine's apps — opens the deck (--no-app for none)" ;;
    off)  echo "  icon:      none; one that holon put there is taken away" ;;
    *)    echo "  icon:      none — this copy of holon carries no app/install-app.sh" ;;
  esac
  echo "  profiles:  $PROFILES"
  echo "  compose:   $COMPOSE_FILES"
  echo "  PRE from:  $PRE_FROM"
  [[ -n "$PRE_DIR" ]] || echo "  PRE ref:   $PRE_REF"
  echo "PLAN engine=${ENGINE_NAME:-none} url=${ENGINE_URL:-} model=${ENGINE_MODEL:-} bind=$REACH profiles=${PROFILES// /,} os=$BODY_OS arch=$BODY_ARCH class=$BODY_CLASS net=$NET accel=$ACCEL voice=$voice_plan voice_url=${VOICE_URL:-} mind_image=$MIND_IMAGE mind_ctx=$MIND_CTX compose=$COMPOSE_FILES theme=$THEME desktop=$DESKTOP app=$APP mouth=${MOUTH_VOICE:-no} mouth_url=${MOUTH_URL:-}"
  exit 0
fi

# ── Fetch the ears ───────────────────────────────────────────────────
# The one download this installer makes on its own: a public speech model,
# checked against its published SHA-256. If it cannot be had, the deck still
# comes up — without ears, and saying so.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{ print $1 }'
  else shasum -a 256 "$1" | awk '{ print $1 }'
  fi
}
fetch_voice_model() {
  local file="$VOICE_DIR/$VOICE_FILE" want="" progress="-sS"
  want=$(voice_sha "$VOICE_MODEL" || true)
  mkdir -p "$VOICE_DIR"
  if [[ -f "$file" ]]; then
    [[ -n "$want" ]] || { say "using your own voice model: $file"; return 0; }
    [[ "$(sha256_of "$file")" == "$want" ]] && return 0
    warn "the voice model on disk does not match its published checksum — fetching it again"
    rm -f "$file"
  fi
  say "fetching the deck's ears: whisper $VOICE_MODEL (~$(voice_mb "$VOICE_MODEL") MB, once)"
  say "  from $VOICE_MIRROR/$VOICE_FILE"
  [[ -t 2 ]] && progress="--progress-bar"
  if ! curl -fL --retry 2 --connect-timeout 15 $progress -o "$file.part" "$VOICE_MIRROR/$VOICE_FILE"; then
    rm -f "$file.part"
    VOICE_WHY="the voice model could not be fetched"
    return 1
  fi
  if [[ "$(sha256_of "$file.part")" != "$want" ]]; then
    rm -f "$file.part"
    VOICE_WHY="the voice model that arrived does not match its published checksum"
    return 1
  fi
  mv "$file.part" "$file"
}
if [[ "$VOICE" == "local" ]] && ! fetch_voice_model; then
  warn "$VOICE_WHY — the deck will come up without ears."
  warn "  Re-run when the network is back, or put $VOICE_FILE in $VOICE_DIR yourself."
  VOICE="off" VOICE_URL="" VOICE_NAME=""
  PROFILES="${PROFILES/ voice/}"
fi

# ── Stage the build context ──────────────────────────────────────────
# Rebuilt from scratch each run, so nothing stale can ride into the image.
say "staging build context ..."
mkdir -p "$BUILD" "$DATA_DIR" "$STATE_DIR" "$MODEL_DIR"
if [[ -z "$PRE_DIR" ]]; then
  command -v git >/dev/null || die "Install Git to fetch PRE, then run the installer again."
  say "fetching PRE ($PRE_REF) from $PRE_REPO ..."
  PRE_TMP=$(mktemp -d "$BUILD/pre-src.XXXXXX")
  trap 'rm -rf -- "$PRE_TMP"' EXIT
  git init --quiet "$PRE_TMP"
  git -C "$PRE_TMP" fetch --quiet --depth=1 --no-tags -- "$PRE_REPO" "$PRE_REF" ||
    die "Could not fetch PRE. Check Git access, your connection and the requested PRE revision."
  git -C "$PRE_TMP" checkout --quiet --detach 'FETCH_HEAD^{commit}'
  PRE_DIR="$PRE_TMP"
  [[ -f "$PRE_DIR/web/server.js" && -f "$PRE_DIR/web/package.json" ]] ||
    die "The requested PRE revision is missing the web server or package manifest."
fi
PRE_REV=$(git -C "$PRE_DIR" rev-parse HEAD 2>/dev/null || echo unknown)
if [[ "${PRE_REF:-}" =~ ^[0-9a-f]{40}$ && -z "${PRE_SRC:-}" && "$PRE_REV" != "$PRE_REF" ]]; then
  die "PRE did not match the requested revision."
fi
if [[ -n "$(git -C "$PRE_DIR" status --porcelain -- web 2>/dev/null | head -1)" ]]; then PRE_REV="$PRE_REV+dirty"; fi
HOLON_REV=$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)
if [[ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null | head -1)" ]]; then HOLON_REV="$HOLON_REV+dirty"; fi
say "PRE: $PRE_FROM @ $PRE_REV"

# Validate the complete integration before stopping a working helper or
# replacing its files. Only a custom PRE source can opt into plain chat.
stage=$(mktemp -d "$BUILD/pre-stage.XXXXXX")
cleanup_stage() {
  rm -rf -- "$stage"
  if [[ -n "${PRE_TMP:-}" ]]; then rm -rf -- "$PRE_TMP"; fi
}
trap cleanup_stage EXIT
mkdir "$stage/web"
tar -C "$PRE_DIR/web" --exclude node_modules --exclude .git -cf - . | tar -C "$stage/web" -xf -
if [[ -n "${PRE_SRC:-}" || "$PRE_REPO" != "$DEFAULT_PRE" || "$PRE_REF" != "$(cat "$HERE/PRE_REVISION")" ]]; then
  python3 "$HERE/integrate.py" "$stage/web" --allow-plain
else
  python3 "$HERE/integrate.py" "$stage/web"
fi
if [[ $WITH_WEB -eq 1 ]]; then
  "$REPO_ROOT/holon" companion --install || die "Could not prepare Holon Web. Check desktop Node.js 22.12+ and npm, or retry without --with-web."
fi

# A desktop helper from an earlier install runs out of the staged copy that
# is about to be replaced. Ask it to leave first; it is started again, on the
# new code, once the harness is up.
if [[ "$BODY_OS" == wsl && "$DESKTOP_WAS" == yes && -f "$HELPER" ]] && command -v node.exe >/dev/null && command -v wslpath >/dev/null; then
  node.exe "$(wslpath -w "$HELPER")" --stop >/dev/null 2>&1 || die "Windows helper did not stop"
elif [[ "$DESKTOP_WAS" == "yes" && -n "$NODE_BIN" && -f "$HELPER" ]]; then
  "$NODE_BIN" "$HELPER" --stop >/dev/null 2>&1 || true
fi
rm -rf "$BUILD/web" "$BUILD/ambient"
mv "$stage/web" "$BUILD/web"
cleanup_stage
trap - EXIT
cp -R "$HERE/ambient" "$BUILD/ambient"
rm -rf "$BUILD/mouth"; cp -R "$HERE/mouth" "$BUILD/mouth"
cp "$REPO_ROOT/deck/holon_deck.py" "$BUILD/holon_deck.py"
cp "$HERE/Dockerfile" "$HERE/.dockerignore" "$HERE/entrypoint.sh" "$HERE/mind_probe.py" "$BUILD/"
cp "$HERE"/compose.yaml "$HERE"/compose.*.yaml "$BUILD/"
# Earlier installers left the LAN binding in an override file that outlived
# --lan. The binding lives in .env now; make sure the old file is gone.
rm -f "$BUILD/compose.override.yaml"

# The desktop's token: made here, once, readable by you alone. The harness
# reads it as ~/.pre/host-bridge-token; the helper is told where it is. It is
# never an argument, never in the image, never printed.
if [[ "$DESKTOP" == "on" || "$DESKTOP" == "windows" ]]; then
  if [[ ! -s "$DESKTOP_TOKEN" ]]; then
    token_made=0
    if ( umask 077; od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$DESKTOP_TOKEN.new" ) 2>/dev/null \
       && [[ "$(wc -c < "$DESKTOP_TOKEN.new" | tr -d ' ')" == "64" ]] \
       && mv "$DESKTOP_TOKEN.new" "$DESKTOP_TOKEN"; then token_made=1; fi
    if [[ $token_made -ne 1 ]]; then
      rm -f "$DESKTOP_TOKEN.new"
      DESKTOP="blocked" DESKTOP_WHY="its token could not be written to $DATA_DIR"
    fi
  fi
  [[ "$DESKTOP" == "blocked" ]] || chmod 600 "$DESKTOP_TOKEN" 2>/dev/null || true
elif [[ $DESKTOP_REMOVE -eq 1 ]]; then
  say "no longer sharing this computer's desktop ..."
  if [[ "$BODY_OS" == wsl ]] && command -v node.exe >/dev/null && command -v wslpath >/dev/null; then
    node.exe "$(wslpath -w "$HELPER")" --uninstall >/dev/null 2>&1 || warn "Windows login item removal failed"
  elif [[ -n "$NODE_BIN" && -f "$HELPER" ]]; then
    "$NODE_BIN" "$HELPER" --uninstall >/dev/null 2>&1 || warn "the desktop helper's login item could not be removed; without its token it can do nothing"
  else
    warn "no Node.js here to remove the desktop helper's login item with; without its token it can do nothing"
  fi
  rm -f "$DESKTOP_TOKEN"
fi

json_str() { printf '%s' "$1" | sed 's/[\\"]/\\&/g'; }
cat > "$BUILD/holon-build.json" <<JSON
{"class": "deck-container", "holon_rev": "$(json_str "$HOLON_REV")", "pre_source": "$(json_str "$PRE_FROM")", "pre_rev": "$(json_str "$PRE_REV")", "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
JSON

# Everything compose needs to know about this body and this deck. With
# COMPOSE_FILE and COMPOSE_PROFILES here, a bare `docker compose ps` (or
# logs, or restart) in this directory addresses the deck as it was installed.
cat > "$BUILD/.env" <<ENV
COMPOSE_FILE=$COMPOSE_FILES
COMPOSE_PROFILES=${PROFILES// /,}
DATA_DIR=$DATA_DIR
HOLON_STATE_DIR=$STATE_DIR
PRE_WEB_PORT=$PORT
AMBIENT_PORT=$AMBIENT
VOICE_PORT=$VOICE_PORT
MIND_PORT=$MIND_PORT
HOLON_BIND=$BIND
HOLON_BIND_ALSO=$BIND_ALSO
HOLON_ORIGINS=$ORIGINS
HOLON_BODY=os=$BODY_OS,arch=$BODY_ARCH,ram_gb=$BODY_RAM,cores=$BODY_CORES,class=$BODY_CLASS,gpu=$BODY_GPU,accel=$ACCEL,docker=$DOCKER_KIND,net=$NET
ENGINE_NAME=$ENGINE_NAME
ENGINE_URL=$ENGINE_URL
MODEL_NAME=$ENGINE_MODEL
MODEL_DIR=$MODEL_DIR
MODEL_FILE=${MODEL_FILE:-model.gguf}
MIND_CTX=$MIND_CTX
MIND_IMAGE=$MIND_IMAGE
VOICE_DIR=$VOICE_DIR
VOICE_FILE=${VOICE_FILE:-ggml-base.en.bin}
VOICE_LANG=$VOICE_LANG
VOICE_THREADS=$VOICE_THREADS
VOICE_URL=$VOICE_URL
VOICE_NAME="$VOICE_NAME"
MOUTH_PORT=$MOUTH_PORT
MOUTH_DIR=$MOUTH_DIR
MOUTH_VOICE=$MOUTH_VOICE
MOUTH_URL=$MOUTH_URL
MOUTH_NAME="$MOUTH_NAME"
HOLON_THEME=$THEME
HOLON_DESKTOP=$DESKTOP
ENV

# ── Bring up the deck ────────────────────────────────────────────────
cd "$BUILD"
say "building for $BODY_OS/$BODY_ARCH ($DOCKER_KIND, $NET network) ..."
[[ "$VOICE" != "local" ]] || say "  the first build compiles the deck's ears (whisper.cpp) for this CPU — a few minutes on a small machine"
# Build before touching anything that is running: a failed build must leave
# the deck that is already up exactly as it was.
docker compose build
# Before the project had a name, compose called it "build" after this
# directory. Retire exactly those containers — matched by where they were
# created — so they do not hold the ports.
old=$(docker ps -aq --filter "label=com.docker.compose.project=build" \
                    --filter "label=com.docker.compose.project.working_dir=$BUILD" 2>/dev/null || true)
if [[ -n "$old" ]]; then
  say "retiring the deck's previous containers ..."
  # shellcheck disable=SC2086
  docker rm -f $old >/dev/null
fi
if [[ $MIND -eq 0 ]]; then
  # A mind tier left running from an earlier install would keep its model in memory.
  docker compose --profile mind rm -sf mind >/dev/null 2>&1 || true
fi
if [[ "$VOICE" != "local" ]]; then
  docker compose --profile voice rm -sf voice >/dev/null 2>&1 || true
fi
if [[ "$MOUTH" != "on" ]]; then
  docker compose --profile mouth rm -sf mouth >/dev/null 2>&1 || true
else
  mkdir -p "$MOUTH_DIR"
fi

say "starting ..."
# The identity file is rewritten at boot; clear it so we never read a stale one.
rm -f "$DATA_DIR/holon-deck.json"
docker compose up -d --remove-orphans

# ── Wait for the deck to answer, then ask it what it found ───────────
HEALTH_HOST="127.0.0.1"         # the harness always answers here, whatever else it is published on
say "waiting for the harness ..."
up=0
for _ in $(seq 1 90); do
  if curl -sf --max-time 2 "http://$HEALTH_HOST:$PORT/api/health" >/dev/null 2>&1; then up=1; break; fi
  sleep 1
done
if [[ $up -ne 1 ]]; then
  warn "the harness did not come up within 90s. Its last words:"
  docker compose logs --tail 30 harness >&2 || true
  exit 1
fi

# ── The desktop: start the helper here, and see that the deck has it ──
# The helper's own words are kept for the closing report: what this body
# still needs differs by system (two permissions on a Mac, a few programs on
# a Linux desktop), and PRE's helper is the one that knows.
desktop_attached="" desktop_ready="" desktop_label="" desktop_said=""
if [[ "$DESKTOP" == windows ]] && command -v node.exe >/dev/null && command -v wslpath >/dev/null; then
  if node.exe "$(wslpath -w "$HELPER")" --install --url "http://127.0.0.1:$PORT" --token-file "$(wslpath -w "$DESKTOP_TOKEN")" > "$BUILD/desktop-install.log" 2>&1; then
    desktop_attached=1
  fi
fi
deps_said=""
if [[ "$DESKTOP" == "on" && "$BODY_OS" == "linux" && -f "$DEPS" ]] && ! bash "$DEPS" >/dev/null 2>&1; then
  say "installing missing Linux desktop tools for control, mail handoff and the working indicator ..."
  if deps_cmd=$(bash "$DEPS" --command 2>/dev/null); then say "  $deps_cmd"; fi
  # sudo asks for its password on the terminal itself; the rest goes to a log.
  if ! bash "$DEPS" --install > "$BUILD/desktop-deps.log" 2>&1; then
    deps_said=$(bash "$DEPS" 2>&1 || true)
  fi
fi
if [[ "$DESKTOP" == "on" ]]; then
  say "sharing this computer's desktop with the deck ..."
  if ! "$NODE_BIN" "$HELPER" --install --url "http://127.0.0.1:$PORT" --token-file "$DESKTOP_TOKEN" > "$BUILD/desktop-install.log" 2>&1; then
    warn "the desktop helper could not be set up:"
    sed 's/^/    /' "$BUILD/desktop-install.log" >&2 || true
  fi
  for _ in $(seq 1 "$DESKTOP_WAIT"); do
    if desktop_json=$("$NODE_BIN" "$HELPER" --status --json 2>/dev/null); then desktop_attached=1; break; fi
    sleep 1
  done
  desktop_label=$(printf '%s' "${desktop_json:-}" | sed -n 's/.*"label":"\([^"]*\)".*/\1/p')
  if desktop_said=$("$NODE_BIN" "$HELPER" --check 2>&1); then desktop_ready=1; fi
fi

# The listener is dormant until USB hardware appears or a paired robot is known.
if [[ "$DESKTOP" =~ ^(on|windows)$ && -f "$REPO_ROOT/install/body.sh" && -s "$DATA_DIR/auth-token" && -f "$BUILD/web/holon-buddy.cjs" ]]; then
  if [[ "${HOLON_STACKCHAN:-auto}" != off ]]; then
    bash "$REPO_ROOT/install/body.sh" --auto >"$BUILD/stackchan.log" 2>&1 ||
      warn "StackChan listener skipped. Check native Python 3.10+ and run holon body."
  fi
fi

# ── The icon: the deck among this machine's apps ──────────────────────
# An icon that is already there keeps the way it opens the deck (holon app
# --window, say); a failure here is reported and is not the deck's.
app_state="" app_said=""
if [[ "$APP" == "on" ]]; then
  if app_said=$(HOLON_CLASS_DIR="$HERE" AMBIENT_PORT="$AMBIENT" "$APP_INSTALLER" --quiet 2>&1); then app_state="placed"; else app_state="failed"; fi
elif [[ "$APP" == "off" ]]; then
  HOLON_CLASS_DIR="$HERE" "$APP_INSTALLER" --remove --quiet >/dev/null 2>&1 || true
fi

IDENTITY="$DATA_DIR/holon-deck.json"
reachable="" served=""
if [[ -n "$ENGINE_URL" ]]; then
  for _ in $(seq 1 40); do
    if [[ -f "$IDENTITY" ]] && grep -q '"wired"' "$IDENTITY"; then break; fi
    sleep 1
  done
  if [[ -f "$IDENTITY" ]]; then
    grep -q '"reachable": true' "$IDENTITY" && reachable=1
    grep -q '"served": true' "$IDENTITY" && served=1
  fi
fi

# An engine that answers is not yet a deck that answers. Send one real
# message through the harness — a session of its own, deleted afterwards —
# and see that it comes back: the same road a first "hello" takes.
turn="" turn_said=""
if [[ -n "$reachable" && -n "$served" ]]; then
  say "asking the mind a first question (up to ${TURN_WAIT}s) ..."
  if turn_said=$(docker compose exec -T harness holon-deck --doctor --timeout "$TURN_WAIT" 2>&1); then
    turn="ok"
  elif grep -q "did not finish in time" <<<"$turn_said"; then
    turn="slow"
  else
    turn="failed"
  fi
fi

# The ears: one short recording of silence, sent the way the dashboard sends
# speech. An answer means the service is up and its model is loaded.
hears=""
if [[ "$VOICE" != "off" ]]; then
  say "checking the deck's ears ..."
  for _ in $(seq 1 30); do
    if docker compose exec -T ambient python3 /opt/ambient/server.py --check-ears >/dev/null 2>&1; then hears=1; break; fi
    sleep 2
  done
fi

# The mouth: one word, asked for the way the dashboard asks. The first start
# fetches the voice, so this waits longer than the ears do.
speaks=""
if [[ "$MOUTH" == "on" ]]; then
  say "checking the deck's mouth (the first start fetches its voice, about 60 MB) ..."
  for _ in $(seq 1 90); do
    if docker compose exec -T ambient python3 /opt/ambient/server.py --check-mouth >/dev/null 2>&1; then speaks=1; break; fi
    sleep 2
  done
fi

echo ""
if [[ -z "$ENGINE_URL" ]]; then
  echo "┌─ the harness is up — with no mind wired ────────"
elif [[ "$turn" == "ok" ]]; then
  echo "┌─ the deck is ready ✓ ───────────────────────────"
elif [[ "$turn" == "slow" ]]; then
  echo "┌─ the deck is up — its mind is slow to answer ───"
else
  echo "┌─ the deck is up, but it cannot think yet ✗ ─────"
fi
echo "│ body:     $BODY_OS/$BODY_ARCH · ${BODY_RAM} GB · $BODY_CORES cores · class $BODY_CLASS · $DOCKER_KIND, $NET network"
echo "│ harness:  http://$HEALTH_HOST:$PORT   (PRE web GUI)"
[[ "$REACH" == "127.0.0.1" ]] || echo "│           and on $REACH:$PORT — beyond this machine, with no login"
echo "│ ambient:  http://127.0.0.1:$AMBIENT   (the dashboard)"
echo "│           wearing $THEME, until someone chooses another look in its settings"
if [[ -n "$ENGINE_URL" ]]; then
  echo "│ mind:     $ENGINE_MODEL"
  echo "│           via $(engine_label "$ENGINE_NAME") at $ENGINE_URL"
  if [[ -z "$reachable" ]]; then
    echo "│           ✗ the container cannot reach it"
  elif [[ -z "$served" ]]; then
    echo "│           ✗ reachable, but it does not serve a model by that name"
  elif [[ "$turn" == "ok" ]]; then
    echo "│           ✓ answering: a message sent through the harness came back"
  elif [[ "$turn" == "slow" ]]; then
    echo "│           ✓ the engine answers, checked from inside the container"
    echo "│           … but a first full turn took longer than ${TURN_WAIT}s"
  else
    echo "│           ✗ the engine answers, but a message through the harness does not come back"
  fi
fi
if [[ "$VOICE" == "off" ]]; then
  echo "│ voice:    none — a deck you type to${VOICE_WHY:+ ($VOICE_WHY)}"
else
  echo "│ voice:    $VOICE_NAME"
  if [[ -n "$hears" ]]; then
    echo "│           ✓ hears, checked from inside the container"
    # macOS keeps Ctrl+Space for itself (it switches input sources), so there
    # the key nobody has chosen is the right-hand Option key.
    if [[ "$OS" == "Darwin" ]]; then
      echo "│           hold the talk key in the dashboard (Right Option until you change it there)"
    else
      echo "│           hold the talk key in the dashboard (Ctrl+Space until you change it there)"
    fi
  else
    echo "│           ✗ not answering yet:  docker compose -p holon logs voice"
  fi
fi
if [[ "$MOUTH" == "on" ]]; then
  echo "│ mouth:    $MOUTH_NAME"
  if [[ -n "$speaks" ]]; then
    echo "│           ✓ speaks, checked from inside the container"
    echo "│           turn it on in the deck: Studio › More › Voice › Speak replies aloud"
  else
    echo "│           ✗ not answering yet:  docker compose -p holon logs mouth"
  fi
fi
case "$DESKTOP" in
  on)
    if [[ -n "$desktop_attached" && -n "$desktop_ready" ]]; then
      echo "│ desktop:  this computer's${desktop_label:+ ($desktop_label)}"
      echo "│           ✓ the agent can see it and operate it; risky steps are asked about first"
    elif [[ -n "$desktop_attached" ]]; then
      echo "│ desktop:  this computer's${desktop_label:+ ($desktop_label)}"
      echo "│           ✗ shared, but this machine still holds part of it back — see below"
    else
      echo "│ desktop:  ✗ the helper on this machine is not attached yet — see below"
    fi ;;
  windows) if [[ -n "$desktop_attached" ]]; then echo "│ desktop:  Windows helper installed · check with holon desktop"
           else echo "│ desktop:  Windows helper needs setup · see below"; fi ;;
  blocked) echo "│ desktop:  not shared — $DESKTOP_WHY" ;;
  *)       echo "│ desktop:  not shared (re-run with --desktop: the agent can then see and operate this computer)" ;;
esac
echo "│"
echo "│ open:     $REPO_ROOT/holon          (the dashboard, full-screen)"
case "$app_state" in
  placed)  echo "│           or its icon: Holon, among this machine's apps" ;;
  failed)  echo "│           ✗ its icon could not be put among this machine's apps — see below" ;;
esac
echo "│ talk:     $REPO_ROOT/holon talk     (in this terminal)"
echo "│ check:    $REPO_ROOT/holon doctor"
if [[ "$DESKTOP" == on || "$DESKTOP" == windows ]]; then
  echo "│ host:     Home → Mail & Body · opt in to Native Mail and Wrench after the helper connects"
  echo "│ Wrench:   Holon interprets readings with your Chat model. No separate model or key."
else
  echo "│ host:     Native Mail and Wrench need the optional host helper (install --desktop)"
fi
echo "│ Web:      $REPO_ROOT/holon web · companion setup needs desktop Node.js 22.12+ and npm"
[[ "$DESKTOP" != "on" ]] || echo "│ desktop:  $REPO_ROOT/holon desktop  (what it can do here, and what is missing)"
echo "└──────────────────────────────────────────────────"

if [[ "$app_state" == "failed" ]]; then
  warn "the icon: $APP_INSTALLER said:"
  printf '%s\n' "$app_said" | sed 's/^/    /' >&2
  warn "  The deck itself is fine. Try again any time:  $REPO_ROOT/holon app"
fi

# What is left to do for the desktop, in this body's own terms.
if [[ "$DESKTOP" == "on" && ( -z "$desktop_attached" || -z "$desktop_ready" ) ]]; then
  if [[ -z "$desktop_attached" ]]; then
    warn "the desktop: the helper is set up, but the deck does not see it yet."
    "$NODE_BIN" "$HELPER" --status 2>&1 | sed 's/^/    /' >&2 || true
    if [[ "$BODY_OS" == "linux" ]]; then
      warn "  On Linux the helper lives in your desktop session. Installed from a shell with no"
      warn "  screen (over ssh, say), it starts the next time you log in to the desktop."
    fi
    warn "  Its log:  ~/.pre/logs/host-bridge.log"
  else
    warn "the desktop is shared, and one more step is needed on this machine:"
  fi
  printf '%s\n' "$desktop_said" | sed 's/^/    /' >&2
  warn "  Check again any time:  $REPO_ROOT/holon desktop"
fi
if [[ -n "$deps_said" ]]; then
  warn "Some Linux desktop features are unavailable. Install the missing packages below."
  printf '%s\n' "$deps_said" | sed 's/^/    /' >&2
  warn "  What was tried:  $BUILD/desktop-deps.log"
  warn "  Afterwards:  $REPO_ROOT/holon doctor"
fi
if [[ "$DESKTOP" == "on" ]]; then :
elif [[ "$DESKTOP" == "windows" && -z "$desktop_attached" ]]; then
  win_helper=$(wslpath -w "$HELPER" 2>/dev/null || echo "$HELPER")
  win_token=$(wslpath -w "$DESKTOP_TOKEN" 2>/dev/null || echo "$DESKTOP_TOKEN")
  say "the desktop: under WSL the screen you look at is Windows' own, so the helper has to"
  say "run on the Windows side. In a Windows terminal (PowerShell), with Node.js for Windows"
  say "installed (winget install OpenJS.NodeJS.LTS):"
  say "    node \"$win_helper\" --install --url http://127.0.0.1:$PORT --token-file \"$win_token\""
  say "and to see whether the deck has it:"
  say "    node \"$win_helper\" --status"
  say "(This path is new and has not been tried on a real Windows machine yet.)"
elif [[ "$DESKTOP" == "blocked" ]]; then
  warn "the desktop was not shared: $DESKTOP_WHY."
  warn "  The helper needs Node.js 18.15 or newer here:  $(node_hint)"
  warn "  Then:  $REPO_ROOT/holon install --desktop"
fi

if [[ -z "$ENGINE_URL" ]]; then
  say "re-run with --engine, --endpoint or --mind when there is a mind to wire."
  exit 0
fi
if [[ "$turn" == "ok" ]]; then exit 0; fi
if [[ "$turn" == "slow" ]]; then
  warn "the engine answers, but one whole turn through the harness did not finish in ${TURN_WAIT}s."
  warn "A first turn carries the harness's full prompt, and a small machine reads it slowly."
  warn "Give it longer:  python3 $REPO_ROOT/deck/holon_deck.py --doctor --timeout 900"
  exit 0
fi
if [[ "$turn" == "failed" ]]; then
  warn "what the deck's own check found:"
  grep -E '^  (turn|verdict|speed|context|mind|engine|provider) |^   {9}' <<<"$turn_said" | sed 's/^/  /' >&2 || true
  warn "more:  docker compose -p holon logs --tail 40 harness"
  exit 1
fi

if [[ -z "$reachable" && "$ENGINE_NAME" == "container" ]]; then
  warn "the mind tier is still loading its model, or failed to:  docker compose -p holon logs mind"
elif [[ -z "$reachable" ]] && engine_ids "$ENGINE_PROBE" >/dev/null; then
  # This machine can reach the engine; the container cannot.
  if [[ "$ENGINE_URL" == *host.docker.internal* ]]; then
    gw=$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null || echo 172.17.0.1)
    warn "the engine answers on this machine's loopback, but a bridged container cannot see"
    warn "the host's loopback on Linux. Either let the deck share the host's network:"
    warn "    ./install.sh --net host        (needs docker compose 2.24 or newer)"
    warn "  or have the engine listen where a bridged container can reach it:"
    warn "    Ollama:     OLLAMA_HOST=$gw ollama serve"
    warn "    llama.cpp:  llama-server --host $gw ..."
    warn "  ($gw is the Docker bridge: private to containers, unlike 0.0.0.0.)"
  else
    warn "this machine reaches $ENGINE_PROBE but the container does not — check that"
    warn "Docker's network can route to it (a firewall, a VPN that excludes containers)."
  fi
elif [[ -z "$reachable" ]]; then
  warn "nothing answers at $ENGINE_PROBE — from the container or from this machine."
  warn "Start the engine; the deck will find it on its next start (docker compose -p holon restart harness)."
else
  warn "the engine is up but has no model called \"$ENGINE_MODEL\". Re-run with --model <id>."
fi
exit 1
