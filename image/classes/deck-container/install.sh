#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon-deck installer — the container class (deck-container)
#
# Identifies the host OS, ensures Docker, detects any inference engine
# already standing on this machine (Ollama / LM Studio / llama.cpp), and
# brings up a holondeck wired to it. If no engine is found, it prompts
# you to choose one for your platform — or uses its own containerized
# mind tier, which needs nothing from the host but Docker.
#
#   ./install.sh                      # auto-detect an engine, else guide
#   MODEL_FILE=qwen4.gguf \
#   MODEL_DIR=/path/to/models ./install.sh --profile mind   # built-in mind
#
# Flags:
#   --engine <ollama|lmstudio|llamacpp|container|none>  skip the prompt
#   --endpoint <url>   an OpenAI-compatible endpoint on your network — the
#                      mind can live on another machine in the house
#   --model <id>       model id for --endpoint (else probed from /models)
#   --install-docker   attempt a Docker install when missing (Linux only)
#   --lan              bind the harness to 0.0.0.0 for other deck devices
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"
INSTALL_DOCKER=0 LAN=0 PROFILE="" ENGINE_CHOICE="" ENDPOINT_URL="" MODEL_CHOICE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --lan) LAN=1; shift ;;
    --profile) PROFILE="$2"; shift 2 ;;
    --engine) ENGINE_CHOICE="$2"; shift 2 ;;
    --endpoint) ENDPOINT_URL="$2"; shift 2 ;;
    --model) MODEL_CHOICE="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

# ── Identify the host ────────────────────────────────────────────────
OS="$(uname -s)"
DISTRO="unknown"
[[ -r /etc/os-release ]] && DISTRO=$(. /etc/os-release && echo "${ID:-unknown}")
echo "┌─ holon installer (deck-container) ──────────────"
echo "│ host OS:   $OS ($DISTRO)"
echo "│ repo:      $REPO_ROOT"
echo "└──────────────────────────────────────────────────"

# ── Docker, or instructions to get it ────────────────────────────────
if ! command -v docker >/dev/null 2>&1; then
  if [[ "$OS" == "Darwin" ]]; then
    echo "[holon] Docker not found. On macOS:" >&2
    echo "         brew install --cask docker   (then open Docker.app once)" >&2
    exit 1
  fi
  if [[ $INSTALL_DOCKER -eq 1 ]]; then
    echo "[holon] installing Docker ($DISTRO) ..."
    curl -fsSL https://get.docker.com | sh
  else
    echo "[holon] Docker not found. Re-run with --install-docker, or install it manually." >&2
    exit 1
  fi
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "[holon] 'docker compose' plugin is required but missing." >&2
  exit 1
fi

# ── Wait for the engine to actually answer ───────────────────────────
# The CLI can be present while the daemon is still booting — or, on macOS,
# waiting on Docker Desktop's first-launch setup. Rather than failing with
# an opaque error later, wait here and tell the human exactly what to do.
docker_engine_ready() { docker info >/dev/null 2>&1; }
if ! docker_engine_ready; then
  if [[ "$OS" == "Darwin" ]]; then
    echo "[holon] Docker CLI found, but the engine isn't answering yet."
    command -v open >/dev/null 2>&1 && open -a Docker 2>/dev/null || true
    echo "[holon] waiting for the Docker engine (up to 5 minutes) ..."
    echo "        if Docker Desktop shows a first-launch setup, complete it —"
    echo "        this script continues on its own once the engine is up."
  else
    echo "[holon] Docker CLI found, but the daemon isn't running. Trying to start it ..."
    sudo -n systemctl start docker 2>/dev/null || systemctl --user start docker 2>/dev/null || true
  fi
  _ready=0
  for _ in $(seq 1 150); do
    if docker_engine_ready; then _ready=1; break; fi
    sleep 2
  done
  if [[ $_ready -ne 1 ]]; then
    echo "[holon] Docker engine still isn't responding after waiting." >&2
    echo "        Start it (Docker Desktop / 'sudo systemctl start docker') and re-run." >&2
    exit 1
  fi
  echo "[holon] Docker engine is up ✓"
fi

# ── Engine detection: meet the machine where it already stands ───────
# Probes the conventional local inference endpoints. The container reaches
# the host via host.docker.internal (wired in compose.yaml), so an engine
# running on the host can be the deck's mind with zero duplication.
ENGINE_URL="" ENGINE_NAME="" ENGINE_MODEL=""

probe_engine() {  # $1=name $2=url $3=openai-models-path
  local name="$1" url="$2" models_path="$3" body
  if body=$(curl -sf --max-time 2 "$url$models_path" 2>/dev/null); then
    ENGINE_NAME="$name"; ENGINE_URL="${url/127.0.0.1/host.docker.internal}"
    # Best-effort: grab the first model id so PRE's provider is pre-filled.
    ENGINE_MODEL=$(printf '%s' "$body" | python3 -c '
import sys, json
try:
    d = json.load(sys.stdin)
    items = d.get("data") or d.get("models") or []
    print(items[0].get("id","") if items else "")
except Exception:
    pass' 2>/dev/null || true)
    return 0
  fi
  return 1
}

detect_engines() {
  local found=0
  if probe_engine "ollama"   "http://127.0.0.1:11434/" "/api/tags"; then
    echo "[holon] detected: Ollama on :11434${ENGINE_MODEL:+ (first model: $ENGINE_MODEL)}"; found=1
  fi
  if probe_engine "lmstudio" "http://127.0.0.1:1234/" "/v1/models"; then
    echo "[holon] detected: LM Studio on :1234${ENGINE_MODEL:+ (first model: $ENGINE_MODEL)}"; found=1
  fi
  if probe_engine "llamacpp" "http://127.0.0.1:8080/" "/health"; then
    echo "[holon] detected: llama.cpp server on :8080"; found=1
  fi
  return $((found == 0))
}

engine_guidance() {
  echo ""
  echo "[holon] no inference engine detected on this machine."
  if [[ "$OS" == "Darwin" ]]; then
    echo "[holon]   macOS options:"
    echo "[holon]     • LM Studio (GUI, MTP speculative decoding support):"
    echo "[holon]         brew install --cask lm-studio"
    echo "[holon]     • Ollama (headless):"
    echo "[holon]         brew install ollama && ollama serve && ollama pull qwen3:4b"
  else
    echo "[holon]   Linux options:"
    echo "[holon]     • Ollama (headless, easiest):"
    echo "[holon]         curl -fsSL https://ollama.com/install.sh | sh && ollama pull qwen3:4b"
  fi
  echo "[holon]     • Or point the deck at any OpenAI-compatible endpoint on your network:"
  echo "[holon]         ./install.sh --endpoint http://10.0.0.5:8080   (your home server's mind)"
  echo "[holon]     • Or use holon's own containerized mind tier — zero host"
  echo "[holon]       dependencies, maximum sovereignty:"
  echo "[holon]         drop a GGUF into models/ and re-run with --profile mind"
}

# Wire the deck's mind to an OpenAI-compatible endpoint on the network —
# a home server, a friend's box, anything that speaks /v1/chat/completions.
wire_endpoint() {
  local u="${ENDPOINT_URL%/}"
  # Be forgiving: accept host:port as well as a full base URL.
  [[ "$u" == */v1 ]] || u="$u/v1"
  if [[ -n "$MODEL_CHOICE" ]]; then
    ENGINE_MODEL="$MODEL_CHOICE"
  else
    # Ask the endpoint which model it serves — probed at the address as
    # typed, because host.docker.internal only resolves inside containers.
    probe_engine "custom" "$u/" "models" || true
  fi
  # Inside the container, "localhost" means the container itself — point it
  # back at the host when the user typed a loopback address.
  u="${u/\/\/127.0.0.1:///host.docker.internal:}"
  u="${u/\/\/localhost:///host.docker.internal:}"
  ENGINE_URL="$u"; ENGINE_NAME="openai-compatible ($ENDPOINT_URL)"
}

choose_engine() {
  # An explicit --endpoint wins over everything: no detection, no menu.
  if [[ -n "$ENDPOINT_URL" ]]; then
    wire_endpoint
    echo "[holon] mind: OpenAI-compatible endpoint at $ENGINE_URL${ENGINE_MODEL:+ (model: $ENGINE_MODEL)}"
    return
  fi
  # Non-interactive: honor --engine, else auto-pick the first detected.
  if [[ -n "$ENGINE_CHOICE" ]]; then
    case "$ENGINE_CHOICE" in
      ollama)   ENGINE_URL="http://host.docker.internal:11434/v1"; ENGINE_NAME="ollama" ;;
      lmstudio) ENGINE_URL="http://host.docker.internal:1234/v1";  ENGINE_NAME="lmstudio" ;;
      llamacpp) ENGINE_URL="http://host.docker.internal:8080/v1";  ENGINE_NAME="llamacpp" ;;
      container|none) : ;;
      *) echo "unknown --engine: $ENGINE_CHOICE" >&2; exit 2 ;;
    esac
    # Ask the engine which model it actually serves, so PRE is wired to a
    # real identifier rather than a placeholder.
    case "$ENGINE_NAME" in
      ollama)   probe_engine ollama   "http://127.0.0.1:11434/" "/api/tags"  || true ;;
      lmstudio) probe_engine lmstudio "http://127.0.0.1:1234/"  "/v1/models" || true ;;
      llamacpp) : ;;
    esac
    # The probe rewrites ENGINE_URL from its own target; restore the canonical base.
    case "$ENGINE_NAME" in
      ollama)   ENGINE_URL="http://host.docker.internal:11434/v1" ;;
      lmstudio) ENGINE_URL="http://host.docker.internal:1234/v1" ;;
      llamacpp) ENGINE_URL="http://host.docker.internal:8080/v1" ;;
    esac
    return
  fi
  if [[ ! -t 0 ]]; then
    # No TTY and no flag: stay silent, harness-only anchor.
    return
  fi
  local detected=()
  detect_engines && true || true
  # (a network endpoint is always an option, even with nothing local)
  # (detect_engines already printed what it found; re-probe quietly for the menu)
  probe_engine "ollama"   "http://127.0.0.1:11434/" "/api/tags" 2>/dev/null && detected+=("ollama") || true
  probe_engine "lmstudio" "http://127.0.0.1:1234/" "/v1/models" 2>/dev/null && detected+=("lmstudio") || true
  probe_engine "llamacpp" "http://127.0.0.1:8080/" "/health"    2>/dev/null && detected+=("llamacpp") || true

  if [[ ${#detected[@]} -gt 0 ]]; then
    echo ""
    echo "[holon] engines available on this host: ${detected[*]}"
    read -r -p "[holon] wire the deck's mind to which one? (enter for first, or paste an OpenAI-compatible endpoint URL) " reply </dev/tty || reply=""
    if [[ "$reply" == http*://* ]]; then
      ENDPOINT_URL="$reply"; wire_endpoint; return
    fi
    local pick="${reply:-${detected[0]}}"
    case "$pick" in
      ollama)   ENGINE_URL="http://host.docker.internal:11434/v1"; ENGINE_NAME="ollama" ;;
      lmstudio) ENGINE_URL="http://host.docker.internal:1234/v1";  ENGINE_NAME="lmstudio" ;;
      llamacpp) ENGINE_URL="http://host.docker.internal:8080/v1";  ENGINE_NAME="llamacpp" ;;
    esac
    [[ -n "$ENGINE_MODEL" ]] || ENGINE_MODEL=""
  else
    engine_guidance
    read -r -p "[holon] proceed without an engine (reflex anchor)? [Y/n] " reply </dev/tty || reply="y"
    if [[ "${reply,,}" == "n" ]]; then exit 0; fi
  fi
}

if [[ "$PROFILE" != "mind" && -z "$ENGINE_CHOICE" ]]; then
  choose_engine
elif [[ -n "$ENGINE_CHOICE" && "$ENGINE_CHOICE" != "none" && "$ENGINE_CHOICE" != "container" ]]; then
  choose_engine
fi

# ── Stage the build context ──────────────────────────────────────────
BUILD="$HERE/.build"
mkdir -p "$BUILD" "$HERE/data/pre" "${MODEL_DIR:-$HERE/models}"
echo "[holon] staging build context ..."
if [[ -d "$HOME/pre/web" ]]; then
  cp -R "$HOME/pre/web/." "$BUILD/web/"          # local PRE checkout wins
else
  rm -rf "$BUILD/pre-src"
  git clone --depth 1 https://github.com/sunkencity999/pre "$BUILD/pre-src"
  mkdir -p "$BUILD/web" && cp -R "$BUILD/pre-src/web/." "$BUILD/web/"
fi
cp "$REPO_ROOT/deck/holon_deck.py" "$BUILD/holon_deck.py"
cp -R "$HERE/ambient" "$BUILD/ambient"
cp "$HERE/Dockerfile" "$HERE/entrypoint.sh" "$HERE/compose.yaml" "$BUILD/"

# ── Configure ────────────────────────────────────────────────────────
PORT="${PRE_WEB_PORT:-7749}"
BIND="127.0.0.1"
[[ $LAN -eq 1 ]] && BIND="0.0.0.0"
cat > "$BUILD/.env" <<ENV
DATA_DIR=$HERE/data/pre
PRE_WEB_PORT=$PORT
MODEL_FILE=${MODEL_FILE:-model.gguf}
MODEL_DIR=${MODEL_DIR:-$HERE/models}
MIND_CTX=${MIND_CTX:-32768}
ENGINE_URL=${ENGINE_URL:-}
MODEL_NAME=${ENGINE_MODEL:-${MODEL_FILE:-holon}}
ENV
# The compose port binding honors LAN via an override file.
if [[ $LAN -eq 1 ]]; then
  cat > "$BUILD/compose.override.yaml" <<OVR
services:
  harness:
    ports: ["${PORT}:${PORT}"]
OVR
fi

# ── Bring up the deck ────────────────────────────────────────────────
echo "[holon] building and starting ..."
cd "$BUILD"
if [[ -n "${MODEL_FILE:-}" && ( "$PROFILE" == "mind" || -f "${MODEL_DIR:-$HERE/models}/${MODEL_FILE:-model.gguf}" ) ]]; then
  docker compose --profile mind up -d --build
  echo "[holon] mind tier: llama-server will load ${MODEL_FILE} (first start may pull the image)"
else
  # The ambient dashboard rides along by default: localhost-only, and it's
  # the surface most people actually want to look at.
  docker compose --profile ambient up -d --build
  if [[ -n "$ENGINE_URL" ]]; then
    echo "[holon] mind: host engine ($ENGINE_NAME) — the harness auto-wires to it on boot"
  else
    echo "[holon] no engine wired — running harness-only (reflex anchor)."
    echo "        Re-run with --engine, or drop a GGUF into ${MODEL_DIR:-$HERE/models} and use --profile mind."
  fi
fi

# ── Wait for the deck to answer ──────────────────────────────────────
echo "[holon] waiting for the harness ..."
for _ in $(seq 1 90); do
  if curl -sf "http://$BIND:$PORT/api/health" >/dev/null 2>&1; then break; fi
  sleep 1
done

TOKEN=""
[[ -f "$HERE/data/pre/auth-token" ]] && TOKEN=$(cat "$HERE/data/pre/auth-token")

echo ""
echo "┌─ the deck is ready ✓ ───────────────────────────"
echo "│ harness:  http://$BIND:$PORT  (PRE web GUI)"
if [[ "$PROFILE" != "mind" ]]; then
  echo "│ ambient:  http://127.0.0.1:${AMBIENT_PORT:-7750}  (the riced dashboard)"
fi
if [[ -n "$ENGINE_URL" ]]; then
  echo "│ mind:     $ENGINE_NAME via $ENGINE_URL"
fi
if [[ -n "$TOKEN" ]]; then
  echo "│ token:    data/pre/auth-token (0600 — the auth IS the permission)"
else
  echo "│ token:    not minted yet; check 'docker compose logs harness'"
fi
echo "│"
echo "│ connect a deck:"
echo "│   HOLON_AUTH_TOKEN=\$(cat data/pre/auth-token) \\"
echo "│     python3 $REPO_ROOT/deck/holon_deck.py --local-pre"
echo "└──────────────────────────────────────────────────"