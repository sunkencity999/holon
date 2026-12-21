#!/usr/bin/env bash
# macOS, Linux and Windows under WSL. Never source the installer's .env.
set -euo pipefail
root="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$root/deck/update.py" "$@"
