#!/bin/bash
# holon deck-container entrypoint — the agent-as-init of the container class.
# No shell as the default surface: find out what mind is really out there,
# start the harness, and tell it.
set -euo pipefail

mkdir -p /root/.pre /root/.holon

# When a command is supplied (the ambient dashboard rides this same image),
# run exactly that — no second harness inside the companion container.
if [[ $# -gt 0 ]]; then
  exec "$@"
fi

PORT="${PRE_WEB_PORT:-7749}"

# Before the harness starts: probe the mind from where the harness will stand.
# This writes ~/.pre/holon-deck.json (what the deck is and what it carries)
# and, when the engine reports its real context length, ~/.pre/context — which
# PRE reads once, at startup.
python3 /opt/holon/mind_probe.py probe || true

if [[ -n "${MIND_URL:-}" ]]; then
  # The harness has to be up before it can be told about its mind. Do that
  # from a detached waiter, so node itself receives SIGTERM and gets to shut
  # down cleanly. (The double fork hands the waiter to init, which reaps it.)
  (
    (
      for _ in $(seq 1 120); do
        curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break
        sleep 1
      done
      python3 /opt/holon/mind_probe.py wire || true
    ) &
  )
else
  echo "[holon] no mind configured — the harness keeps whatever provider its GUI sets"
fi

echo "[holon] starting PRE harness on :$PORT ..."
exec node /opt/pre/web/server.js
