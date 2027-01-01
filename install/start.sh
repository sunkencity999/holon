#!/bin/bash
# Holon desktop installer. The release packager fills in the reviewed Holon commit.
# No credentials in this script. Do not run as root or through a download pipe.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/runtime.sh"
revision='@HOLON_COMMIT@'
repo='https://github.com/sunkencity999/holon.git'
target="${HOME:?A home folder is required}/holon"

fail() { printf '\n[holon] %s\n' "$*" >&2; exit 1; }
usage() {
  printf '%s\n' 'Install Holon and PRE in ~/holon.' \
    'Options: --check (local prerequisites only), --dry-run (temporary checkout only),' \
    '         --desktop (allow host control), --with-web (install Holon Web and companion),' \
    '         --no-voice, --mouth (local spoken replies).' \
    'For an existing deck, run ./holon update from its checkout.'
}
preview=0
check=0
web=0
desktop=0
mouth=0
hearing=1
for option in "$@"; do
  case "$option" in
    --help|-h) usage; exit 0 ;;
    --check) check=1 ;;
    --with-web) web=1 ;;
    --dry-run) preview=1 ;;
    --desktop) desktop=1 ;;
    --no-voice) hearing=0 ;;
    --mouth) mouth=1 ;;
    *) usage; fail "Unknown option: $option" ;;
  esac
done
if [[ $check -eq 0 ]]; then
  [[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Download the packaged installer from the Holon release, or run ./holon install from a checkout.'
  printf 'Holon desktop + PRE  ·  %.12s\n' "$revision"
fi
if [[ $preview -eq 0 && $check -eq 0 ]]; then
  [[ $EUID -ne 0 ]] || fail 'Run as your regular desktop user. Do not use sudo.'
  if [[ -f "$target/image/classes/deck-container/.build/.env" ]]; then
    fail "An installed deck is already at $target. To keep its settings and history, run ~/holon/holon update."
  fi
  if [[ -e "$target" || -L "$target" ]]; then
    fail "$target already exists. Nothing was changed. For a trusted Holon checkout, run ./holon install there to finish setup."
  fi
fi
os=$(uname -s)
node=node
if [[ "$os" == Darwin ]]; then
  # Finder and login shells need not have the same PATH.
  export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:/Applications/Docker.app/Contents/Resources/bin"
elif [[ -n "${WSL_DISTRO_NAME:-}" ]] || grep -qi microsoft /proc/version 2>/dev/null; then
  os=WSL
  node=node.exe
fi
missing=""
for tool in git curl tar; do
  "$tool" --version >/dev/null 2>&1 || missing="$missing $tool"
done
python3 -I -c 'import sys, json, hashlib, dataclasses; sys.exit(sys.version_info < (3, 8))' >/dev/null 2>&1 || missing="$missing python3 (3.8+)"
if [[ $hearing -eq 1 ]] && ! command -v sha256sum >/dev/null && ! command -v shasum >/dev/null; then
  missing="$missing sha256sum or shasum (voice model verification)"
fi
if [[ -n "$missing" ]]; then
  case "$os" in
    Darwin) echo 'Install the Command Line Tools with xcode-select --install and Python 3 if needed.' ;;
    *) echo 'On Debian / Ubuntu or Ubuntu in WSL: sudo apt install git python3 curl tar coreutils ca-certificates' ;;
  esac
  fail "Missing or unusable:$missing. Install these and try again."
fi
if [[ $preview -eq 0 || $check -eq 1 ]]; then
  docker compose version >/dev/null 2>&1 ||
    fail 'Install Docker with the Compose plugin. On Windows, use WSL 2 and enable Docker Desktop integration for the default distribution.'
fi
node_ok=0
web_ok=0
"$node" -e 'process.exit(typeof require("fs").statfsSync === "function" && parseInt(process.versions.node) >= 18 ? 0 : 1)' >/dev/null 2>&1 && node_ok=1
if [[ $node_ok -eq 1 ]] && holon_web_runtime "$os" >/dev/null; then
  web_ok=1
fi
if [[ "$os" == WSL ]]; then
  echo 'Use Windows Node.js and npm for host features (winget install OpenJS.NodeJS.LTS).'
  if ! command -v wslpath >/dev/null || ! command -v powershell.exe >/dev/null; then
    web_ok=0
    echo 'Enable Windows interop in WSL for the Start menu shortcut and Holon Web.'
    command -v wslpath >/dev/null || node_ok=0
  fi
fi
if [[ $node_ok -eq 0 ]]; then
  echo 'Optional desktop helper unavailable. Install Node.js 18.15+ for host control, Native Mail and Wrench readings.'
fi
if [[ $web_ok -eq 0 ]]; then
  echo 'Optional Holon Web and companion setup needs Node.js 22.12+ and npm on the desktop.'
fi
if [[ $check -eq 1 ]]; then
  docker info >/dev/null 2>&1 || fail 'Start Docker and verify that this account can use it.'
  echo "Core tools and Docker Compose ready ($os). PRE, Chromium, the image decoder and Wrench forecast code ship in the build."
  if [[ $node_ok -eq 1 ]]; then echo 'Desktop helper runtime ready. Host control needs your permission.'; fi
  if [[ $web_ok -eq 1 ]]; then echo 'Holon Web runtime prerequisites found.'; fi
  [[ $desktop -eq 0 || $node_ok -eq 1 ]] && [[ $web -eq 0 || $web_ok -eq 1 ]] || exit 1
  exit 0
fi

if [[ $preview -eq 1 ]]; then
  temp="$(mktemp -d)" || fail 'Cannot create a temporary checkout.'
  trap 'rm -rf -- "$temp"' EXIT
  target="$temp/holon"
else
  [[ $desktop -eq 0 || $node_ok -eq 1 ]] || fail 'Install the desktop prerequisites or retry without --desktop.'
  [[ $web -eq 0 || $web_ok -eq 1 ]] || fail 'Install the Web prerequisites or retry without --with-web.'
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
  if [[ $web -eq 0 && $web_ok -eq 1 && -t 0 ]]; then
    printf 'Download Holon Web and the desktop companion now? Otherwise they install on first use. [y/N] '
    read -r choice || choice=''
    case "$choice" in y|Y|yes|YES|Yes) set -- "$@" --with-web ;; esac
  fi
  if [[ $desktop -eq 0 && $node_ok -eq 1 && -t 0 ]]; then
    echo 'Optional desktop control lets PRE see your screen and operate apps through a helper that runs at login.'
    echo 'Native Mail and Wrench use this helper. Each still needs separate opt-in under Home → Mail & Body.'
    printf 'Enable the helper on this computer? Requires OS permissions. [y/N] '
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
