#!/bin/bash
# holon deck-container entrypoint — the agent-as-init of the container class.
# No shell as the default surface: start the harness, auto-wire it to the
# mind service when one is configured, and let the deck connect.
set -euo pipefail

mkdir -p /root/.pre /root/.holon

# When a command is supplied (the ambient dashboard rides this same image),
# run exactly that — no duplicate harness inside the companion container.
if [[ $# -gt 0 ]]; then
  exec "$@"
fi

echo "[holon] starting PRE harness on :${PRE_WEB_PORT:-7749} ..."
node /opt/pre/web/server.js &
PRE_PID=$!

# Wait for the harness to answer its own health probe.
for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:${PRE_WEB_PORT:-7749}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# Auto-wire the mind: when MIND_URL is set (the compose 'mind' service), point
# PRE's provider at it. The harness connects to its own brain without anyone
# opening a settings page — the container knows what mind it carries.
TOKEN=""
[[ -f /root/.pre/auth-token ]] && TOKEN=$(cat /root/.pre/auth-token)
if [[ -n "${MIND_URL:-}" && -n "$TOKEN" ]]; then
  if curl -sf -X POST \
      -H "Authorization: Bearer $TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"type\":\"openai\",\"base_url\":\"${MIND_URL}\",\"model\":\"${MODEL_NAME:-holon}\",\"api_key\":\"local\"}" \
      "http://127.0.0.1:${PRE_WEB_PORT:-7749}/api/provider" >/dev/null; then
    echo "[holon] harness auto-wired to the mind at ${MIND_URL} ✓"
  else
    echo "[holon] WARNING: could not auto-wire provider (mind still starting? set it in the GUI)" >&2
  fi
fi

echo "[holon] the deck is ready. Connect with:"
echo "        HOLON_AUTH_TOKEN=\$(cat data/pre/auth-token) python3 holon_deck.py --local-pre"

wait "$PRE_PID"