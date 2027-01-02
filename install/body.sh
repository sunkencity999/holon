#!/usr/bin/env bash
set -eu
base="$(cd "$(dirname "$0")" && pwd)"
envfile="$base/../image/classes/deck-container/.build/.env"
value() { sed -n "s/^$1=//p" "$envfile" | head -n 1; }
if [[ -s "$envfile" && "$*" != *--remove* ]]; then
  token="$(value DATA_DIR)/auth-token"
  if grep -qi microsoft /proc/version 2>/dev/null; then token="$(wslpath -w "$token")"; fi
  set -- --token-file "$token" --harness "$(value PRE_WEB_PORT)" --dashboard "$(value AMBIENT_PORT)" "$@"
fi
if grep -qi microsoft /proc/version 2>/dev/null; then
  # USB and speech belong to the Windows session, even if Docker runs in WSL.
  script="$(wslpath -w "$base/stackchan.py")"
  if command -v py.exe >/dev/null; then exec py.exe -3 -I "$script" "$@"; fi
  exec python.exe -I "$script" "$@"
fi
for py in python3.12 python3.13 python3.11 python3.14 python3.10 python3; do
  if command -v "$py" >/dev/null; then exec "$py" -I "$base/stackchan.py" "$@"; fi
done
exit 1
