#!/usr/bin/env bash
# desktop-deps.sh — what a Linux desktop needs for Holon's "working" indicator
# and for the return to Holon afterwards (holon-presence.py):
#
#   the indicator   Python's GTK 3 bindings, with cairo
#   the return      wmctrl or xdotool
#   host tools      AT-SPI, notifications, mail handoff and X11 utilities
#
#   desktop-deps.sh              what is missing, and the command that installs it
#                                (exit 1 when something is missing)
#   desktop-deps.sh --command    that command and nothing else
#   desktop-deps.sh --install    run it: as root, or through sudo
#       --no-prompt              ... only when that takes no password
#
# The deck can run with limited desktop support if a package is unavailable.
#
# For the tests: HOLON_HOST_DISTRO names the distribution, HOLON_PRESENCE_PROBE
# is a program that prints what is missing ("indicator", "return", both, or
# nothing), HOLON_HOST_ROOT says whether this is root (1 or 0), HOLON_SUDO
# stands in for sudo.
# Written for bash 3.2.
set -euo pipefail

MODE="check" PROMPT=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --command)   MODE="command" ;;
    --install)   MODE="install" ;;
    --no-prompt) PROMPT=0 ;;
    -h|--help)   sed -n '2,/^# Written for bash/p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)           echo "desktop-deps.sh: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

# Check binaries and bindings without starting a client or reading a screen.
missing() {
  if [[ -n "${HOLON_PRESENCE_PROBE:-}" ]]; then "$HOLON_PRESENCE_PROBE"; return 0; fi
  local m=""
  # The same imports holon-presence.py makes; require_foreign is the cairo
  # bridge (python3-gi-cairo on Debian), which is a package of its own.
  python3 -c '
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib, Gtk
import cairo
gi.require_foreign("cairo")' >/dev/null 2>&1 || m="indicator"
  if ! command -v wmctrl >/dev/null 2>&1 && ! command -v xdotool >/dev/null 2>&1; then
    m="${m:+$m }return"
  fi
  python3 -c 'import gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi' >/dev/null 2>&1 || m="${m:+$m }atspi"
  if ! command -v espeak-ng >/dev/null && ! command -v espeak >/dev/null; then m="${m:+$m }speech"; fi
  if ! command -v uv >/dev/null && ! python3 -c 'import ensurepip' >/dev/null 2>&1; then m="${m:+$m }venv"; fi
  command -v notify-send >/dev/null 2>&1 || m="${m:+$m }notify"
  if ! command -v xdg-open >/dev/null || ! command -v xdg-mime >/dev/null; then m="${m:+$m }xdg"; fi
  if [[ -n "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" && "${XDG_SESSION_TYPE:-}" != wayland ]]; then
    local tool
    for tool in xdotool scrot xclip; do
      command -v "$tool" >/dev/null 2>&1 || m="${m:+$m }$tool"
    done
  fi
  echo "$m"
}

# The package manager this distribution uses, by its own name or its parent's.
family() {
  local id="${HOLON_HOST_DISTRO:-}" like=""
  if [[ -z "$id" && -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    id=$(. /etc/os-release && echo "${ID:-}")
    # shellcheck disable=SC1091
    like=$(. /etc/os-release && echo "${ID_LIKE:-}")
  fi
  case " $id $like " in
    *" debian "*|*" ubuntu "*|*" raspbian "*|*" linuxmint "*|*" pop "*)    echo apt ;;
    *" fedora "*|*" rhel "*|*" centos "*|*" rocky "*|*" almalinux "*)     echo dnf ;;
    *" arch "*|*" manjaro "*|*" endeavouros "*)                           echo pacman ;;
    *)                                                                    echo unknown ;;
  esac
}

# packages <family> <missing> — the packages that fill the gap there.
packages() {
  local p=""
  case "$1:$2" in apt:*indicator*)    p="python3-gi python3-gi-cairo gir1.2-gtk-3.0" ;;
                  dnf:*indicator*)    p="python3-gobject python3-cairo gtk3" ;;
                  pacman:*indicator*) p="python-gobject python-cairo gtk3" ;;
  esac
  case "$2" in *return*) p="${p:+$p }wmctrl" ;; esac
  if [[ "$2" == *atspi* ]]; then
    case "$1" in
      apt) p="$p gir1.2-atspi-2.0 at-spi2-core"; [[ "$2" == *indicator* ]] || p="$p python3-gi" ;;
      dnf) p="$p at-spi2-core"; [[ "$2" == *indicator* ]] || p="$p python3-gobject" ;;
      pacman) p="$p at-spi2-core"; [[ "$2" == *indicator* ]] || p="$p python-gobject" ;;
    esac
  fi
  if [[ "$2" == *notify* ]]; then
    if [[ "$1" == apt ]]; then p="$p libnotify-bin"; else p="$p libnotify"; fi
  fi
  if [[ "$2" == *speech* ]]; then p="$p espeak-ng"; fi
  if [[ "$2" == *venv* && "$1" == apt ]]; then p="$p python3-venv"; fi
  if [[ "$2" == *xdg* ]]; then p="$p xdg-utils"; fi
  local tool
  for tool in xdotool scrot xclip; do
    if [[ " $2 " == *" $tool "* ]]; then p="$p $tool"; fi
  done
  echo "${p# }"
}

# install_words <family> <packages> — the command, without sudo.
install_words() {
  case "$1" in
    apt)    echo "apt-get install -y $2" ;;
    dnf)    echo "dnf install -y $2" ;;
    pacman) echo "pacman -S --needed --noconfirm $2" ;;
  esac
}

is_root() {
  case "${HOLON_HOST_ROOT:-}" in 1) return 0 ;; 0) return 1 ;; esac
  [[ "$(id -u)" -eq 0 ]]
}

what() {  # what <missing> — in a person's words
  case "$1" in
    "indicator return") echo "the working indicator (Python's GTK 3 bindings, with cairo) and the return to Holon (wmctrl or xdotool)" ;;
    indicator)          echo "the working indicator (Python's GTK 3 bindings, with cairo)" ;;
    return)             echo "the return to Holon (wmctrl or xdotool)" ;;
    *)                  echo "desktop components ($1)" ;;
  esac
}

MISSING="$(missing)"
FAMILY="$(family)"
WORDS=""
if [[ -n "$MISSING" && "$FAMILY" != unknown ]]; then
  WORDS="$(install_words "$FAMILY" "$(packages "$FAMILY" "$MISSING")")"
fi
SHOWN="$WORDS"
if [[ -n "$WORDS" ]] && ! is_root; then SHOWN="sudo $WORDS"; fi

report() {
  if [[ -z "$MISSING" ]]; then
    echo "the working indicator and the return to Holon have what they need"
    return 0
  fi
  echo "not installed: $(what "$MISSING")"
  if [[ -n "$SHOWN" ]]; then echo "install:  $SHOWN"
  else echo "install them with this system's package manager (it is not one this script knows by name)"; fi
  return 1
}

case "$MODE" in
  check)   report ;;
  command) [[ -n "$SHOWN" ]] || exit 1; echo "$SHOWN" ;;
  install)
    [[ -n "$MISSING" ]] || { report; exit 0; }
    [[ -n "$WORDS" ]] || { report || true; exit 1; }
    # shellcheck disable=SC2206
    cmd=($WORDS)
    if ! is_root; then
      sudo="${HOLON_SUDO:-sudo}"
      if ! command -v "$sudo" >/dev/null 2>&1; then
        echo "this takes root, and sudo is not here. As root:  $WORDS"; exit 1
      elif "$sudo" -n true >/dev/null 2>&1; then
        cmd=("$sudo" -n "${cmd[@]}")
      elif [[ $PROMPT -eq 1 && -t 0 ]]; then
        cmd=("$sudo" "${cmd[@]}")
      else
        echo "this takes your password. Run it yourself:  $SHOWN"; exit 1
      fi
    fi
    echo "running:  ${cmd[*]}"
    if ! "${cmd[@]}" && [[ "$FAMILY" == apt ]]; then
      # A package list that has gone stale is the usual reason on Debian.
      upd=("${cmd[@]}")
      n=${#upd[@]}
      # Replace "install -y <packages...>" with "update", keeping sudo's words.
      i=0; head=()
      while [[ $i -lt $n && "${upd[$i]}" != "install" ]]; do head+=("${upd[$i]}"); i=$((i + 1)); done
      "${head[@]}" update && "${cmd[@]}" || true
    fi
    MISSING="$(missing)"
    if [[ -z "$MISSING" ]]; then report; exit 0; fi
    echo "still not installed: $(what "$MISSING")"
    echo "try it yourself:  $SHOWN"
    exit 1 ;;
esac
