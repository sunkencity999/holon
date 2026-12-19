#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon-app.sh — what the deck's icon runs (macOS and Linux).
#
#   holon-app.sh [anything holon takes]      e.g. --window, or stop
#
# An icon has no terminal. So this gives `holon` a PATH that finds Docker,
# keeps what it said in ~/.holon/logs/app.log, says "starting" where a
# desktop can show it, and puts a failure in front of the person who
# clicked: a dialog on a Mac; on Linux a dialog (zenity, kdialog, xmessage)
# or a notification.
#
# Env: HOLON_APP_QUIET=1   show nothing on screen (the log is still written)
#      HOLON_HOME          ~/.holon
#      HOLON_APP_OS        Darwin | Linux: act as on that system (tests)
#
# Written for bash 3.2, because that is what macOS ships.
# ─────────────────────────────────────────────────────────────────────
set -u

SELF="${BASH_SOURCE[0]}"
while [[ -L "$SELF" ]]; do
  at="$(cd -P "$(dirname "$SELF")" && pwd)"
  SELF="$(readlink "$SELF")"
  [[ "$SELF" == /* ]] || SELF="$at/$SELF"
done
HERE="$(cd -P "$(dirname "$SELF")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
HOLON="${HOLON_APP_COMMAND:-$ROOT/holon}"
HOLON_HOME="${HOLON_HOME:-$HOME/.holon}"
OS="${HOLON_APP_OS:-$(uname -s)}"
QUIET="${HOLON_APP_QUIET:-0}"

# A desktop starts its apps with a short PATH: add the places Docker and a
# browser are usually installed, after whatever is already there.
for dir in /usr/local/bin /opt/homebrew/bin "$HOME/.docker/bin" "$HOME/.local/bin" "$HOME/bin" /snap/bin /usr/bin /bin; do
  case ":$PATH:" in *":$dir:"*) ;; *) [[ -d "$dir" ]] && PATH="$PATH:$dir" ;; esac
done
export PATH

LOG_DIR="$HOLON_HOME/logs"
LOG="$LOG_DIR/app.log"
mkdir -p "$LOG_DIR" 2>/dev/null || LOG=/dev/null
# The log is for the last few openings, not for ever.
if [[ -f "$LOG" ]] && [[ "$(wc -c < "$LOG" | tr -d ' ')" -gt 200000 ]]; then
  tail -n 200 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
fi

# A passing word, where the desktop has a way to show one. On a Mac the
# icon bouncing in the Dock already says "starting".
note() {
  [[ "$QUIET" == "1" || "$OS" == "Darwin" ]] && return 0
  command -v notify-send >/dev/null 2>&1 || return 0
  notify-send -a Holon -i holon "Holon" "$1" >/dev/null 2>&1 || true
}
# Something the person has to read.
tell() {
  [[ "$QUIET" == "1" ]] && return 0
  if [[ "$OS" == "Darwin" ]]; then
    command -v osascript >/dev/null 2>&1 || return 0
    # The words are an argument, never part of the script.
    osascript -e 'on run argv' \
              -e 'display alert "Holon" message (item 1 of argv) as warning buttons {"OK"} default button 1' \
              -e 'end run' "$1" >/dev/null 2>&1 || true
  elif command -v zenity >/dev/null 2>&1; then
    zenity --error --no-markup --title="Holon" --width=460 --text="$1" >/dev/null 2>&1 || true
  elif command -v kdialog >/dev/null 2>&1; then
    kdialog --title "Holon" --error "$1" >/dev/null 2>&1 || true
  elif command -v notify-send >/dev/null 2>&1; then
    notify-send -a Holon -i holon -u critical "Holon" "$1" >/dev/null 2>&1 || true
  elif command -v xmessage >/dev/null 2>&1; then
    xmessage -center "Holon: $1" >/dev/null 2>&1 || true
  fi
}

if [[ ! -x "$HOLON" ]]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') holon is not at $HOLON" >> "$LOG"
  tell "Holon is no longer where this icon expects it ($ROOT). Run its installer again from where it is now."
  exit 1
fi

# Run it, keeping what it says, and passing on the lines that mean "wait".
RUN="$(mktemp "${TMPDIR:-/tmp}/holon-app.XXXXXX")" || RUN=/dev/null
echo "$(date '+%Y-%m-%d %H:%M:%S') holon $*" >> "$LOG"
"$HOLON" "$@" 2>&1 | while IFS= read -r line; do
  echo "$line" >> "$RUN"
  case "$line" in
    *"the deck is down"*)               note "Starting the deck…" ;;
    *"Docker Desktop is not running"*)  note "Starting Docker, then the deck…" ;;
  esac
done
code="${PIPESTATUS[0]}"
[[ "$RUN" == /dev/null ]] || cat "$RUN" >> "$LOG"

if [[ "$code" -ne 0 ]]; then
  # holon's own words, without its prefix: the last few lines are the reason.
  said=""
  [[ "$RUN" == /dev/null ]] || said="$(sed -e 's/^\[holon\] *//' -e 's/^ *//' "$RUN" | grep -v '^$' | tail -n 6)"
  tell "${said:-The deck could not be opened (holon ended with status $code).}

More in $LOG"
elif [[ "${1:-}" == "stop" ]]; then
  note "The deck is stopped."
fi
[[ "$RUN" == /dev/null ]] || rm -f "$RUN"
exit "$code"
