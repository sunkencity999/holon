#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon-deck installer — the container class (deck-container)
#
# Identifies the host OS, ensures Docker is present, stages the build
# context (PRE web + deck client), and brings up a holondeck:
#
#   ./install.sh                      # reflex-capable anchor (no model)
#   MODEL_FILE=qwen4.gguf \
#   MODEL_DIR=/path/to/models ./install.sh --profile mind   # full local mind
#
# Flags:
#   --install-docker   attempt a Docker install when missing (Linux only;
#                      macOS prints Homebrew instructions)
#   --lan              bind the harness to 0.0.0.0 so other deck devices
#                      on the network can reach this hub
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../../.." && pwd)"
INSTALL_DOCKER=0 LAN=0 PROFILE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-docker) INSTALL_DOCKER=1; shift ;;
    --lan) LAN=1; shift ;;
    --profile) PROFILE="$2"; shift 2 ;;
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
cp "$HERE/Dockerfile" "$HERE/entrypoint.sh" "$HERE/compose.yaml" "$BUILD/"

# ── Configure ────────────────────────────────────────────────────────
PORT="${PRE_WEB_PORT:-7749}"
BIND="127.0.0.1"
[[ $LAN -eq 1 ]] && BIND="0.0.0.0"
cat > "$BUILD/.env" <<ENV
PRE_WEB_PORT=$PORT
MODEL_FILE=${MODEL_FILE:-model.gguf}
MODEL_DIR=${MODEL_DIR:-$HERE/models}
MIND_CTX=${MIND_CTX:-32768}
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
  docker compose up -d --build
  echo "[holon] no model configured — running harness-only (reflex anchor)."
  echo "        Drop a GGUF into ${MODEL_DIR:-$HERE/models}, set MODEL_FILE, re-run with --profile mind."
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