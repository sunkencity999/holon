#!/bin/bash
# Holon desktop installer. The release packager fills in the reviewed Holon commit.
# No credentials in this script. Do not run as root or through a download pipe.
set -euo pipefail
revision='@HOLON_COMMIT@'
repo='https://github.com/sunkencity999/holon.git'
target="${HOME:?A home folder is required}/holon"

fail() { printf '\n[holon] %s\n' "$*" >&2; exit 1; }
usage() {
  printf '%s\n' 'Install Holon and PRE in ~/holon.' \
    'Options: --dry-run (temporary checkout only), --desktop (allow host control), --no-voice, --mouth (local spoken replies).' \
    'For an existing deck, run ./holon update from its checkout.'
}
preview=0
desktop=0
mouth=0
hearing=1
for option in "$@"; do
  case "$option" in
    --help|-h) usage; exit 0 ;;
    --dry-run) preview=1 ;;
    --desktop) desktop=1 ;;
    --no-voice) hearing=0 ;;
    --mouth) mouth=1 ;;
    *) usage; fail "Unknown option: $option" ;;
  esac
done
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Download the packaged installer from the Holon release, or run ./holon install from a checkout.'
printf 'Holon desktop + PRE  ·  %.12s\n' "$revision"
if [[ $preview -eq 0 ]]; then
  [[ $EUID -ne 0 ]] || fail 'Run as your regular desktop user. Do not use sudo.'
  if [[ -f "$target/image/classes/deck-container/.build/.env" ]]; then
    fail "An installed deck is already at $target. To keep its settings and history, run ~/holon/holon update."
  fi
  if [[ -e "$target" || -L "$target" ]]; then
    fail "$target already exists. Nothing was changed. For a trusted Holon checkout, run ./holon install there to finish setup."
  fi
fi
for tool in git python3 curl tar; do
  command -v "$tool" >/dev/null || fail "Install $tool and run this file again."
done
git --version >/dev/null || fail 'Complete Git setup. On macOS, install the Command Line Tools.'
python3 --version >/dev/null || fail 'Complete Python 3 setup and try again.'

if [[ $preview -eq 1 ]]; then
  temp="$(mktemp -d)" || fail 'Cannot create a temporary checkout.'
  trap 'rm -rf -- "$temp"' EXIT
  target="$temp/holon"
else
  if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
    fail 'Install Docker with the Compose plugin. On Windows, enable Docker Desktop integration for your default WSL distribution.'
  fi
  if [[ "$(uname -s)" == Darwin ]] && ! docker info >/dev/null 2>&1; then
    echo 'Starting Docker Desktop. Complete any setup it requests.'
    open -a Docker || fail 'Start Docker Desktop and try again.'
    for ((attempt=0; attempt<90; attempt++)); do
      if docker info >/dev/null 2>&1; then break; fi
      sleep 2
    done
  fi
  existing="$(docker ps -aq --filter label=com.docker.compose.project=holon)" ||
    fail 'Start Docker and check that your account can use it. In WSL, check Docker Desktop integration.'
  [[ -z "$existing" ]] || fail 'A Holon Docker project already exists. Use ./holon update in its original checkout.'
  if [[ $mouth -eq 0 && $hearing -eq 1 && -t 0 ]]; then
    echo 'Speech input is included by default. Optional offline spoken replies use a separate Piper voice download.'
    printf 'Set up local spoken replies too? [y/N] '
    read -r choice || choice=''
    case "$choice" in y|Y|yes|YES|Yes) set -- "$@" --mouth ;; esac
  fi
  if [[ $desktop -eq 0 && -t 0 ]]; then
    echo 'Optional desktop control lets PRE see your screen and operate apps through a helper that runs at login.'
    printf 'Enable it on this computer? Requires Node.js 18+ and OS permissions. [y/N] '
    read -r choice || choice=''
    case "$choice" in y|Y|yes|YES|Yes) set -- "$@" --desktop ;; esac
  fi
fi
# Never execute scripts from a pre-existing folder, even on a retry.
mkdir -m 700 -- "$target" || fail "Could not create $target."
if ! git clone --quiet --no-checkout -- "$repo" "$target"; then
  rmdir -- "$target" 2>/dev/null || true
  fail "Could not fetch Holon into $target. Check your network."
fi
git -C "$target" checkout -q -B main "$revision" || fail 'Could not check out the release commit.'
[[ "$(git -C "$target" rev-parse HEAD)" == "$revision" ]] || fail 'Unexpected Holon revision. Stopping.'
cd "$target"
unset HOLON_CLASS_DIR PRE_SRC PRE_REPO PRE_REF
./holon install "$@"
