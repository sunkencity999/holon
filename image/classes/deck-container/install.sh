#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon-deck installer — the container class (deck-container)
#
# Identifies the host, ensures Docker, finds a mind for the deck — an
# inference engine already standing on this machine, an OpenAI-compatible
# endpoint elsewhere on your network, or holon's own containerized mind —
# and brings up the harness and the ambient dashboard wired to it. Then it
# checks, from inside the container, that the mind actually answers.
#
#   ./install.sh                          auto-detect an engine, else guide
#   ./install.sh --endpoint http://10.0.0.5:8080     a mind on your network
#   MODEL_FILE=small.gguf ./install.sh --mind        holon's own mind tier
#   ./install.sh --dry-run                show the plan, change nothing
#
# Flags:
#   --engine <ollama|lmstudio|llamacpp|container|none>   skip detection
#   --endpoint <url>   any OpenAI-compatible endpoint (/v1 appended if absent)
#   --model <id>       model id to wire (else: a loaded model, else the first)
#   --mind             containerized mind tier (also: --profile mind)
#   --lan              publish the harness on every interface (see warning)
#   --bind <addr>      publish the harness on one address, e.g. a wired link
#   --install-docker   install Docker when missing (Linux only)
#   --dry-run          resolve everything, print the plan, touch nothing
#
# Env: PRE_WEB_PORT (7749)  AMBIENT_PORT (7750)  MODEL_DIR  MODEL_FILE
#      MIND_CTX (32768)  MIND_IMAGE  PRE_SRC (a PRE checkout)  PRE_REF
#      HOLON_EXTRA_ORIGINS (browser origins allowed to reach the harness)
#
# Written for bash 3.2, because that is what macOS ships.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"

say()  { echo "[holon] $*"; }
warn() { echo "[holon] $*" >&2; }
die()  { echo "[holon] $*" >&2; exit 1; }
usage() { sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

INSTALL_DOCKER=0 LAN=0 MIND=0 DRY_RUN=0
ENGINE_CHOICE="" ENDPOINT_URL="" MODEL_CHOICE="" BIND_ADDR=""
need() { [[ $# -ge 2 ]] || die "$1 needs a value"; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --lan)      LAN=1; shift ;;
    --bind)     need "$@"; BIND_ADDR="$2"; shift 2 ;;
    --mind)     MIND=1; shift ;;
    --profile)  need "$@"; [[ "$2" == "mind" ]] || die "unknown --profile: $2 (only 'mind')"; MIND=1; shift 2 ;;
    --engine)   need "$@"; ENGINE_CHOICE="$2"; shift 2 ;;
    --endpoint) need "$@"; ENDPOINT_URL="$2"; shift 2 ;;
    --model)    need "$@"; MODEL_CHOICE="$2"; shift 2 ;;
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

PORT="${PRE_WEB_PORT:-7749}"
AMBIENT="${AMBIENT_PORT:-7750}"
DATA_DIR="$HERE/data/pre"
MODEL_DIR="${MODEL_DIR:-$HERE/models}"
MODEL_FILE="${MODEL_FILE:-}"
PRE_REPO="${PRE_REPO:-https://github.com/sunkencity999/pre}"
PROBE_TIMEOUT="${HOLON_PROBE_TIMEOUT:-3}"
BUILD="$HERE/.build"

# Prompts only make sense with a human at a terminal.
INTERACTIVE=0
if [[ -t 0 && $DRY_RUN -eq 0 ]]; then INTERACTIVE=1; fi

# ── Identify the host ────────────────────────────────────────────────
OS="$(uname -s)"
DISTRO="unknown"
# shellcheck disable=SC1091
[[ -r /etc/os-release ]] && DISTRO=$(. /etc/os-release && echo "${ID:-unknown}")
echo "┌─ holon installer (deck-container) ──────────────"
echo "│ host OS:   $OS ($DISTRO)"
echo "│ repo:      $REPO_ROOT"
echo "└──────────────────────────────────────────────────"

command -v curl >/dev/null 2>&1 || die "curl is required"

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
  if ! docker info >/dev/null 2>&1; then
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

# wire <name> <base as this host reaches it> <base as the container reaches it>
wire() {
  local model rc=0
  model=$(choose_model "$2") || rc=$?
  case $rc in
    0) ;;
    2) die "$(engine_label "$1") is answering at $2 but serves no models yet — load or pull one, then re-run." ;;
    *) return 1 ;;
  esac
  [[ -n "$model" ]] || die "could not determine a model id at $2 — pass --model <id>"
  ENGINE_NAME="$1" ENGINE_PROBE="$2" ENGINE_URL="$3" ENGINE_MODEL="$model"
}

wire_local() {  # an engine on this machine's loopback, by convention port
  local port
  port=$(engine_port "$1")
  wire "$1" "http://127.0.0.1:$port/v1" "http://host.docker.internal:$port/v1"
}

wire_endpoint() {
  local typed="${ENDPOINT_URL%/}" base inside
  case "$typed" in *://*) ;; *) typed="http://$typed" ;; esac
  case "$typed" in
    */v[0-9]|*/v[0-9][0-9]) base="$typed" ;;
    *) base="$typed/v1" ;;
  esac
  # Inside the container "localhost" is the container itself: a loopback
  # address typed here means this host.
  inside="$base"
  inside="${inside/\/\/127.0.0.1///host.docker.internal}"
  inside="${inside/\/\/localhost///host.docker.internal}"
  if ! wire "endpoint" "$base" "$inside"; then
    [[ -n "$MODEL_CHOICE" ]] || die "nothing at $base answers as an OpenAI-compatible engine, so its model id
        cannot be learned. Start it — or pass --model <id> to wire it sight unseen."
    warn "note: $base is not answering right now — wiring it as asked (model \"$MODEL_CHOICE\")"
    ENGINE_NAME="endpoint" ENGINE_PROBE="$base" ENGINE_URL="$inside" ENGINE_MODEL="$MODEL_CHOICE"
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
  ENGINE_NAME="container" ENGINE_PROBE="" ENGINE_URL="http://mind:8080/v1"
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

resolve_mind

# ── Where the harness answers ────────────────────────────────────────
BIND="127.0.0.1"
[[ $LAN -eq 1 ]] && BIND="0.0.0.0"
[[ -n "$BIND_ADDR" ]] && BIND="$BIND_ADDR"
ORIGINS="http://localhost:$AMBIENT,http://127.0.0.1:$AMBIENT,http://localhost:$PORT,http://127.0.0.1:$PORT"
case "$BIND" in
  127.0.0.1|0.0.0.0) ;;
  *) ORIGINS="$ORIGINS,http://$BIND:$PORT" ;;
esac
[[ -n "${HOLON_EXTRA_ORIGINS:-}" ]] && ORIGINS="$ORIGINS,$HOLON_EXTRA_ORIGINS"
if [[ "$BIND" != "127.0.0.1" ]]; then
  warn ""
  warn "⚠ the harness will be published on $BIND:$PORT, beyond this machine."
  warn "  PRE does not authenticate network clients. Anyone who can reach that port can"
  warn "  talk to the agent, and the agent runs shell commands in its container without"
  warn "  asking. Use this only on a wire you own end to end — a direct cable, a VPN —"
  warn "  or keep the default binding and reach the deck through an SSH tunnel instead:"
  warn "      ssh -L $PORT:127.0.0.1:$PORT <this-machine>"
  warn ""
fi

# ── Where PRE comes from ─────────────────────────────────────────────
PRE_DIR="${PRE_SRC:-}"
if [[ -z "$PRE_DIR" && -f "$HOME/pre/web/server.js" ]]; then PRE_DIR="$HOME/pre"; fi
if [[ -n "$PRE_DIR" ]]; then
  [[ -f "$PRE_DIR/web/server.js" ]] || die "PRE_SRC=$PRE_DIR has no web/server.js"
  PRE_FROM="local:$PRE_DIR"
else
  PRE_FROM="git:$PRE_REPO${PRE_REF:+@$PRE_REF}"
fi

PROFILES="ambient"
[[ $MIND -eq 1 ]] && PROFILES="ambient mind"

if [[ $DRY_RUN -eq 1 ]]; then
  echo ""
  say "plan (dry run — nothing was changed)"
  echo "  mind:      ${ENGINE_NAME:-none}${ENGINE_URL:+ → $ENGINE_URL}"
  echo "  model:     ${ENGINE_MODEL:-—}"
  echo "  harness:   $BIND:$PORT      ambient: 127.0.0.1:$AMBIENT"
  echo "  profiles:  $PROFILES"
  echo "  PRE from:  $PRE_FROM"
  echo "PLAN engine=${ENGINE_NAME:-none} url=${ENGINE_URL:-} model=${ENGINE_MODEL:-} bind=$BIND profiles=${PROFILES// /,}"
  exit 0
fi

ensure_docker

# ── Stage the build context ──────────────────────────────────────────
# Rebuilt from scratch each run, so nothing stale can ride into the image.
say "staging build context ..."
mkdir -p "$BUILD" "$DATA_DIR" "$MODEL_DIR"
if [[ -z "$PRE_DIR" ]]; then
  rm -rf "$BUILD/pre-src"
  # shellcheck disable=SC2086
  git clone --quiet --depth 1 ${PRE_REF:+--branch "$PRE_REF"} "$PRE_REPO" "$BUILD/pre-src"
  PRE_DIR="$BUILD/pre-src"
fi
PRE_REV=$(git -C "$PRE_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)
if [[ -n "$(git -C "$PRE_DIR" status --porcelain -- web 2>/dev/null | head -1)" ]]; then PRE_REV="$PRE_REV+dirty"; fi
HOLON_REV=$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)
if [[ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null | head -1)" ]]; then HOLON_REV="$HOLON_REV+dirty"; fi
say "PRE: $PRE_FROM @ $PRE_REV"

rm -rf "$BUILD/web" "$BUILD/ambient"
mkdir -p "$BUILD/web"
# The host's node_modules must never enter the image: they were built for
# this OS, not the container's. The image installs its own from the lockfile.
tar -C "$PRE_DIR/web" --exclude node_modules --exclude .git -cf - . | tar -C "$BUILD/web" -xf -
cp -R "$HERE/ambient" "$BUILD/ambient"
cp "$REPO_ROOT/deck/holon_deck.py" "$BUILD/holon_deck.py"
cp "$HERE/Dockerfile" "$HERE/.dockerignore" "$HERE/entrypoint.sh" "$HERE/mind_probe.py" "$HERE/compose.yaml" "$BUILD/"
# Earlier installers left the LAN binding in an override file that outlived
# --lan. The binding lives in .env now; make sure the old file is gone.
rm -f "$BUILD/compose.override.yaml"

json_str() { printf '%s' "$1" | sed 's/[\\"]/\\&/g'; }
cat > "$BUILD/holon-build.json" <<JSON
{"class": "deck-container", "holon_rev": "$(json_str "$HOLON_REV")", "pre_source": "$(json_str "$PRE_FROM")", "pre_rev": "$(json_str "$PRE_REV")", "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
JSON

cat > "$BUILD/.env" <<ENV
DATA_DIR=$DATA_DIR
PRE_WEB_PORT=$PORT
AMBIENT_PORT=$AMBIENT
HOLON_BIND=$BIND
HOLON_ORIGINS=$ORIGINS
ENGINE_NAME=$ENGINE_NAME
ENGINE_URL=$ENGINE_URL
MODEL_NAME=$ENGINE_MODEL
MODEL_DIR=$MODEL_DIR
MODEL_FILE=${MODEL_FILE:-model.gguf}
MIND_CTX=${MIND_CTX:-32768}
MIND_IMAGE=${MIND_IMAGE:-ghcr.io/ggml-org/llama.cpp:server}
ENV

# ── Bring up the deck ────────────────────────────────────────────────
cd "$BUILD"
say "building the image ..."
# Build before touching anything that is running: a failed build must leave
# the deck that is already up exactly as it was.
# shellcheck disable=SC2046
docker compose $(printf -- '--profile %s ' $PROFILES) build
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

say "starting ..."
# The identity file is rewritten at boot; clear it so we never read a stale one.
rm -f "$DATA_DIR/holon-deck.json"
# shellcheck disable=SC2046
docker compose $(printf -- '--profile %s ' $PROFILES) up -d --remove-orphans

# ── Wait for the deck to answer, then ask it what it found ───────────
HEALTH_HOST="$BIND"
[[ "$BIND" == "0.0.0.0" ]] && HEALTH_HOST="127.0.0.1"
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

echo ""
if [[ -z "$ENGINE_URL" ]]; then
  echo "┌─ the harness is up — with no mind wired ────────"
elif [[ -n "$reachable" && -n "$served" ]]; then
  echo "┌─ the deck is ready ✓ ───────────────────────────"
else
  echo "┌─ the deck is up, but it cannot think yet ✗ ─────"
fi
echo "│ harness:  http://$HEALTH_HOST:$PORT   (PRE web GUI)"
echo "│ ambient:  http://127.0.0.1:$AMBIENT   (the dashboard)"
if [[ -n "$ENGINE_URL" ]]; then
  echo "│ mind:     $ENGINE_MODEL"
  echo "│           via $(engine_label "$ENGINE_NAME") at $ENGINE_URL"
  if [[ -z "$reachable" ]]; then
    echo "│           ✗ the container cannot reach it"
  elif [[ -z "$served" ]]; then
    echo "│           ✗ reachable, but it does not serve a model by that name"
  else
    echo "│           ✓ answering, checked from inside the container"
  fi
fi
echo "│"
echo "│ talk:     python3 $REPO_ROOT/deck/holon_deck.py"
echo "│ check:    python3 $REPO_ROOT/deck/holon_deck.py --doctor"
echo "└──────────────────────────────────────────────────"

if [[ -z "$ENGINE_URL" ]]; then
  say "re-run with --engine, --endpoint or --mind when there is a mind to wire."
  exit 0
fi
if [[ -n "$reachable" && -n "$served" ]]; then exit 0; fi

if [[ -z "$reachable" && "$ENGINE_NAME" == "container" ]]; then
  warn "the mind tier is still loading its model, or failed to:  docker compose -p holon logs mind"
elif [[ -z "$reachable" ]] && engine_ids "$ENGINE_PROBE" >/dev/null; then
  # This machine can reach the engine; the container cannot.
  if [[ "$ENGINE_URL" == *host.docker.internal* ]]; then
    gw=$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null || echo 172.17.0.1)
    warn "the engine answers on this machine's loopback, but a container cannot see the"
    warn "host's loopback on Linux. Have the engine listen where the container can reach it:"
    warn "    Ollama:     OLLAMA_HOST=0.0.0.0 ollama serve"
    warn "    llama.cpp:  llama-server --host 0.0.0.0 ..."
    warn "    LM Studio:  server settings ▸ serve on local network"
    warn "  0.0.0.0 also exposes the engine to your LAN; binding $gw (the Docker bridge)"
    warn "  instead keeps it private to containers. Then re-run this installer."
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
