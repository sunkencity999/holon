#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# install-app.sh — put the deck's icon among this machine's apps.
#
#   macOS    /Applications/Holon.app          (Finder's Applications, Launchpad,
#                                             Spotlight, the Dock): the deck in
#                                             a window of its own under its own
#                                             Dock icon, when this Mac can
#                                             compile it (see below). Where you
#                                             may not write to /Applications,
#                                             ~/Applications/Holon.app instead
#   Linux    "Holon" in the app launcher      (~/.local/share/applications,
#                                              ~/.local/share/icons/hicolor)
#   Windows  Start menu and Desktop "Holon"   (from WSL, through PowerShell;
#                                              see app/windows/)
#
# The icon does what `holon` does: brings the deck up if it is down, opens
# it in a window of its own, and if that window is already open brings it
# to the front.
#
# On a Mac that window is the app's own (app/macos/holon-window.swift, a
# WebKit window): Holon is then a program in the Dock and the app switcher,
# not a browser's window. It is compiled here, once per version of its
# source, which needs the Xcode command line tools (xcode-select --install).
# Without them the app is a script that opens the deck in a browser window.
#
#   install-app.sh               install or refresh
#   install-app.sh --window      … and have the icon open the deck in a window
#   install-app.sh --kiosk       … as a kiosk
#   install-app.sh --tab         … in your usual browser
#   install-app.sh --fullscreen  … full-screen, which is what it does unasked
#   install-app.sh --remove      take away what this script put there
#   install-app.sh --dry-run     say what would be done, and do none of it
#   install-app.sh --quiet       say nothing but errors
#
# The way the icon opens the deck is remembered (~/.holon/app-mode), so a
# refresh — the deck's installer does one — keeps it. `holon app …` is the
# same command. Exit: 0 done · 1 could not · 2 bad arguments.
#
# For tests and unusual machines:
#   HOLON_APPS_DIR           macOS: the one folder the app goes in (default:
#                            /Applications, or ~/Applications if that is closed)
#   HOLON_SYSTEM_APPS_DIR    macOS: a folder to stand in for /Applications
#   XDG_DATA_HOME            Linux: default ~/.local/share
#   HOLON_APP_OS             Darwin | Linux | WSL: write that system's files
#   HOLON_APP_NO_REGISTER=1  macOS: do not tell the system about the app
#   HOLON_APP_NATIVE=0       macOS: the script app, even where the window could be compiled
#   HOLON_POWERSHELL         WSL: the Windows PowerShell to hand over to
#   AMBIENT_PORT             the dashboard's port, when no deck is built yet
#   HOLON_HOME               ~/.holon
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
ICONS="$HERE/icons"
CLASS_DIR="${HOLON_CLASS_DIR:-$ROOT/image/classes/deck-container}"

HOLON_HOME="${HOLON_HOME:-$HOME/.holon}"
MODE_FILE="$HOLON_HOME/app-mode"

REMOVE=0 DRY_RUN=0 QUIET=0 MODE=""
for arg in "$@"; do
  case "$arg" in
    --window)     MODE="window" ;;
    --kiosk)      MODE="kiosk" ;;
    --tab)        MODE="tab" ;;
    --fullscreen) MODE="fullscreen" ;;
    --remove|--uninstall) REMOVE=1 ;;
    --dry-run)    DRY_RUN=1 ;;
    --quiet)      QUIET=1 ;;
    -h|--help)    sed -n '2,/^# Written for bash/p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "[holon] app: unknown argument: $arg (try --help)" >&2; exit 2 ;;
  esac
done

say()  { [[ $QUIET -eq 1 ]] || echo "[holon] $*"; }
fail() { echo "[holon] app: $*" >&2; exit 1; }

# Asked for now, or as it was chosen before, or full-screen.
ASKED="$MODE"
if [[ -z "$MODE" ]]; then
  MODE="fullscreen"
  if [[ -f "$MODE_FILE" ]]; then
    case "$(head -n 1 "$MODE_FILE" 2>/dev/null)" in window) MODE="window" ;; kiosk) MODE="kiosk" ;; tab) MODE="tab" ;; esac
  fi
fi
# Called once the icon is in place (or gone).
remember_mode() {
  if [[ $REMOVE -eq 1 ]]; then rm -f "$MODE_FILE"; return 0; fi
  [[ -n "$ASKED" ]] || return 0
  mkdir -p "$HOLON_HOME" 2>/dev/null && printf '%s\n' "$MODE" > "$MODE_FILE" 2>/dev/null || true
}

OS="${HOLON_APP_OS:-}"
if [[ -z "$OS" ]]; then
  OS="$(uname -s)"
  if [[ "$OS" == "Linux" ]] && grep -qi microsoft /proc/version 2>/dev/null; then OS="WSL"; fi
fi

# How the icon opens the deck: nothing for full-screen, which is holon's own way.
OPEN_ARG=""
[[ "$MODE" == "fullscreen" ]] || OPEN_ARG="--$MODE"
HOW="full-screen"
case "$MODE" in window) HOW="in a window" ;; kiosk) HOW="as a kiosk" ;; tab) HOW="in your usual browser" ;; esac

# ── macOS ─────────────────────────────────────────────────────────────
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

# Tell Finder, Spotlight and the Dock about the app (and its icon) now, not
# at the next login.
register_app() {
  touch "$1" 2>/dev/null || true
  [[ "${HOLON_APP_NO_REGISTER:-}" == "1" ]] && return 0
  if [[ -x "$LSREGISTER" ]]; then "$LSREGISTER" "$2" "$1" >/dev/null 2>&1 || true; fi
}

# A string as the text of an XML element.
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# The app's own window is a small Swift program. Can this Mac compile it?
# (xcode-select, not `command -v swiftc`: the swiftc in /usr/bin is a stand-in
# that opens an install dialog.)
NATIVE_SRC="$HERE/macos/holon-window.swift"
NATIVE_DIR="$HOLON_HOME/app-build"
NATIVE=""
native_possible() {
  [[ "${HOLON_APP_NATIVE:-1}" != "0" && "$(uname -s)" == "Darwin" && -f "$NATIVE_SRC" ]] || return 1
  xcode-select -p >/dev/null 2>&1 && command -v swiftc >/dev/null 2>&1
}
# Compile it, or find it compiled: one build per version of the source, kept
# in ~/.holon/app-build, so a refresh (the deck's installer does one) costs
# nothing. Sets NATIVE to the program.
native_build() {
  local sum built old
  sum="$( { cat "$NATIVE_SRC"; uname -m; sw_vers -productVersion 2>/dev/null | cut -d. -f1; } | shasum -a 256 | cut -c1-16)"
  [[ -n "$sum" ]] || return 1
  built="$NATIVE_DIR/holon-window-$sum"
  if [[ ! -x "$built" ]]; then
    mkdir -p "$NATIVE_DIR" || return 1
    say "building the deck's own window (once; under a minute) ..."
    if ! swiftc -swift-version 5 -O -o "$built.new" "$NATIVE_SRC" -framework Cocoa -framework WebKit > "$NATIVE_DIR/build.log" 2>&1; then
      rm -f "$built.new"
      return 1
    fi
    mv "$built.new" "$built" || return 1
    for old in "$NATIVE_DIR"/holon-window-*; do
      [[ "$old" == "$built" || ! -f "$old" ]] || rm -f "$old"
    done
  fi
  NATIVE="$built"
}

# An earlier install may have left the app in the other folder: two of them
# would be two icons for one deck, and macOS would not know which to open.
one_is_enough() {
  local old="${1:+$1/Holon.app}"
  [[ -n "$old" && -e "$old" ]] && ours "$old" || return 0
  register_app "$old" -u
  rm -rf "$old" 2>/dev/null || true
  [[ -e "$old" ]] || say "(the Holon.app that was in $1 is gone: one is enough)"
}

# Where a Mac keeps its apps. /Applications is the folder Finder's sidebar
# opens, and the one people mean by "Applications"; whoever administers the
# Mac may write there. The home folder has an Applications of its own, which
# Launchpad and Spotlight search too but Finder's sidebar does not show: the
# app goes there only when /Applications is closed to you.
MAC_SYSTEM_APPS="${HOLON_SYSTEM_APPS_DIR:-/Applications}"
MAC_HOME_APPS="$HOME/Applications"
# Only an app this script wrote carries this file; nothing else is touched.
ours() { [[ -f "$1/Contents/Resources/holon-home" ]]; }

install_macos() {
  local apps app kind="browser" other="" place found=0 foreign=""
  local places
  if [[ -n "${HOLON_APPS_DIR:-}" ]]; then
    apps="$HOLON_APPS_DIR"; places=("$apps")
  else
    places=("$MAC_SYSTEM_APPS" "$MAC_HOME_APPS")
    if [[ -d "$MAC_SYSTEM_APPS" && -w "$MAC_SYSTEM_APPS" ]] && { [[ ! -e "$MAC_SYSTEM_APPS/Holon.app" ]] || ours "$MAC_SYSTEM_APPS/Holon.app"; }; then
      apps="$MAC_SYSTEM_APPS" other="$MAC_HOME_APPS"
    else
      apps="$MAC_HOME_APPS"
    fi
  fi
  app="$apps/Holon.app"
  local mark="$app/Contents/Resources/holon-home"

  if [[ $REMOVE -eq 1 ]]; then
    for place in "${places[@]}"; do
      app="$place/Holon.app"
      [[ -e "$app" ]] || continue
      if ! ours "$app"; then foreign="$app"; continue; fi
      found=1
      if [[ $DRY_RUN -eq 1 ]]; then echo "PLAN app=remove os=macos at=$app"; continue; fi
      register_app "$app" -u
      rm -rf "$app" 2>/dev/null || true
      [[ ! -e "$app" ]] || fail "$app could not be removed."
      say "Holon.app is gone from $place. (The deck itself is untouched; its window's browser profile stays in ~/.holon.)"
    done
    if [[ $found -eq 0 ]]; then
      [[ -z "$foreign" ]] || fail "$foreign was not put there by holon; it is left alone."
      if [[ ${#places[@]} -gt 1 ]]; then say "there is no Holon.app in ${places[0]} or ${places[1]}."
      else say "there is no Holon.app in ${places[0]}."
      fi
    elif [[ $DRY_RUN -eq 0 ]]; then
      rm -rf "$NATIVE_DIR"
    fi
    return 0
  fi

  [[ -f "$ICONS/holon.icns" ]] || fail "the macOS icon is missing: $ICONS/holon.icns"
  if [[ -e "$app" && ! -f "$mark" ]]; then
    fail "$app is already there and was not put there by holon. Move it away, or set HOLON_APPS_DIR."
  fi
  # Where to look for it, in the words of the place it went.
  local find_it="Find it in Launchpad or Spotlight; drag it to the Dock to keep it there."
  if [[ "$apps" == "/Applications" ]]; then
    find_it="Find it in Finder's Applications, Launchpad or Spotlight; drag it to the Dock to keep it there."
  elif [[ -z "${HOLON_APPS_DIR:-}" ]]; then
    find_it="It is in your home folder's Applications (in Finder: Go > Home, then Applications) — not the Applications in Finder's sidebar, which this account may not write to. Launchpad and Spotlight find it; drag it to the Dock to keep it there."
  fi
  native_possible && kind="native"
  if [[ $DRY_RUN -eq 1 ]]; then echo "PLAN app=install os=macos at=$app mode=$MODE holon=$ROOT/holon window=$kind"; return 0; fi

  mkdir -p "$apps" || fail "cannot create $apps"
  if [[ "$kind" == "native" ]] && ! native_build; then
    kind="browser"
    say "the deck's own window did not compile (see $NATIVE_DIR/build.log) — the app opens it in a browser window instead."
  fi
  rm -rf "$app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" || fail "cannot write $app"
  cp "$ICONS/holon.icns" "$app/Contents/Resources/AppIcon.icns"
  printf '%s\n' "$ROOT" > "$mark"
  # Which kind of app this is: `holon` opens a native one instead of a browser.
  printf '%s\n' "$kind" > "$app/Contents/Resources/window"

  # What only one of the two kinds needs. The window: the microphone (asked
  # of the person once, in these words), plain http to the deck on this
  # machine, and a system new enough for WebKit to hand a page the
  # microphone. The script: LSArchitecturePriority, without which an Apple
  # Silicon Mac may take a script for an Intel program and ask for Rosetta.
  local more
  if [[ "$kind" == "native" ]]; then
    more='  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSCameraUsageDescription</key><string>Holon previews a photo when you open the camera. You choose whether to share it with your model.</string>
  <key>NSMicrophoneUsageDescription</key><string>Holon listens while you hold the talk key, and sends what you said to your deck.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSSupportsAutomaticTermination</key><false/>
  <key>NSPrincipalClass</key><string>NSApplication</string>'
  else
    more='  <key>LSMinimumSystemVersion</key><string>10.15</string>
  <key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>'
  fi

  cat > "$app/Contents/Info.plist" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Holon</string>
  <key>CFBundleDisplayName</key><string>Holon</string>
  <key>CFBundleIdentifier</key><string>org.holon.deck</string>
  <key>CFBundleExecutable</key><string>holon</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleShortVersionString</key><string>1.18.0</string>
  <key>CFBundleVersion</key><string>30</string>
$more
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSHumanReadableCopyright</key><string>$(xml "Opens the holon deck at $ROOT")</string>
</dict>
</plist>
PLISTEOF

  if [[ "$kind" == "native" ]]; then
    # The app's program is the window itself. Signed as a whole (ad hoc: no
    # identity is needed for a program built on the machine that runs it), so
    # macOS knows the app the person allowed the microphone for.
    cp "$NATIVE" "$app/Contents/MacOS/holon" || fail "cannot write $app"
    chmod +x "$app/Contents/MacOS/holon"
    if command -v codesign >/dev/null 2>&1; then codesign --force --sign - "$app" >/dev/null 2>&1 || true; fi
    register_app "$app" -f
    one_is_enough "$other"
    say "Holon.app → $apps  (the deck in a window of its own, opened $HOW)"
    say "$find_it"
    say "The first time you hold the talk key, macOS asks whether Holon may use the microphone."
    return 0
  fi

  # The app's program: a few lines that hand over to holon-app.sh in the
  # checkout, so the app is current whenever the checkout is.
  {
    echo '#!/bin/bash'
    echo "# Holon.app — written by holon's app/install-app.sh. Opens the deck."
    printf 'home=%q\n' "$ROOT"
    cat <<'STUBEOF'
run="$home/app/holon-app.sh"
if [ ! -x "$run" ]; then
  /usr/bin/osascript -e 'on run argv' \
    -e 'display alert "Holon" message ("Holon is no longer at " & (item 1 of argv) & ". Run its installer again from where it is now.") as warning' \
    -e 'end run' "$home" >/dev/null 2>&1
  exit 1
fi
STUBEOF
    # shellcheck disable=SC2016   # $run is for the app's program to expand, not for this script
    if [[ -n "$OPEN_ARG" ]]; then printf 'exec "$run" %q\n' "$OPEN_ARG"; else echo 'exec "$run"'; fi
  } > "$app/Contents/MacOS/holon"
  chmod +x "$app/Contents/MacOS/holon"

  register_app "$app" -f
  one_is_enough "$other"
  say "Holon.app → $apps  (opens the deck $HOW, in a browser window)"
  say "$find_it"
  if [[ "${HOLON_APP_NATIVE:-1}" != "0" && "$(uname -s)" == "Darwin" ]]; then
    say "With the Xcode command line tools (xcode-select --install) Holon gets a window and a Dock icon of its own: run this again after installing them."
  fi
}

# ── Linux ─────────────────────────────────────────────────────────────

# One argument of an Exec line, quoted as the desktop entry format asks:
# inside double quotes \ ` $ " are escaped, the backslash doubled again for
# the file format itself, and % written %%.
exec_arg() {
  # shellcheck disable=SC2016
  printf '%s' "$1" | sed -e 's/\\/\\\\\\\\/g' -e 's/`/\\\\`/g' -e 's/\$/\\\\$/g' -e 's/"/\\\\"/g' -e 's/%/%%/g' -e 's/^/"/' -e 's/$/"/'
}

# Let the desktop notice now (the tools are optional). The icon cache is only
# refreshed where one already is: a desktop reads the folders themselves when
# there is none, and a cache made here would go stale — hiding the icons other
# programs put in this folder later, and still naming ours after --remove.
linux_notice() {
  local apps="$1" icons="$2"
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$apps" >/dev/null 2>&1 || true; fi
  [[ -d "$icons" ]] || return 0
  touch "$icons" 2>/dev/null || true
  if [[ -f "$icons/icon-theme.cache" ]] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "$icons" >/dev/null 2>&1 || true
  fi
}

install_linux() {
  local data="${XDG_DATA_HOME:-$HOME/.local/share}" s
  local apps="$data/applications" icons="$data/icons/hicolor"
  local entry="$apps/holon.desktop"

  if [[ $REMOVE -eq 1 ]]; then
    if [[ $DRY_RUN -eq 1 ]]; then echo "PLAN app=remove os=linux at=$entry"; return 0; fi
    if [[ -f "$entry" ]] && ! grep -q '^X-Holon-Home=' "$entry"; then
      fail "$entry was not put there by holon; it is left alone."
    fi
    rm -f "$entry"
    for s in 16 24 32 48 64 128 256 512; do rm -f "$icons/${s}x${s}/apps/holon.png"; done
    linux_notice "$apps" "$icons"
    say "Holon is gone from the app launcher. (The deck itself is untouched.)"
    return 0
  fi

  [[ -f "$ICONS/holon-256.png" ]] || fail "the icons are missing from $ICONS"
  if [[ -f "$entry" ]] && ! grep -q '^X-Holon-Home=' "$entry"; then
    fail "$entry is already there and was not put there by holon. Move it away first."
  fi
  if [[ $DRY_RUN -eq 1 ]]; then echo "PLAN app=install os=linux at=$entry mode=$MODE holon=$ROOT/holon"; return 0; fi

  for s in 16 24 32 48 64 128 256 512; do
    if [[ -f "$ICONS/holon-$s.png" ]]; then
      mkdir -p "$icons/${s}x${s}/apps" && cp "$ICONS/holon-$s.png" "$icons/${s}x${s}/apps/holon.png"
    fi
  done
  mkdir -p "$apps" || fail "cannot create $apps"

  local run main
  run="$(exec_arg "$HERE/holon-app.sh")"
  main="$run"
  [[ -z "$OPEN_ARG" ]] || main="$run $OPEN_ARG"
  # StartupWMClass is the class holon gives the deck's window, so the window
  # sits under this entry's icon.
  cat > "$entry" <<DESKTOPEOF
[Desktop Entry]
Type=Application
Name=Holon
GenericName=Holon deck
Comment=Open the deck, or bring its window to the front
Exec=$main
Icon=holon
Terminal=false
Categories=Utility;
Keywords=AI;assistant;agent;deck;voice;
StartupNotify=true
StartupWMClass=holon-deck
X-Holon-Home=$ROOT
Actions=fullscreen;window;stop;

[Desktop Action fullscreen]
Name=Open Full Screen
Exec=$run --fullscreen

[Desktop Action window]
Name=Open in a Window
Exec=$run --window

[Desktop Action stop]
Name=Stop the Deck
Exec=$run stop
DESKTOPEOF
  chmod 644 "$entry"

  linux_notice "$apps" "$icons"

  say "Holon → the app launcher ($entry; opens the deck $HOW)"
  say "Right-click the icon for a window instead of full-screen, or to stop the deck."
}

# ── Windows, from WSL ─────────────────────────────────────────────────
# The deck runs in WSL; the screen and the Start menu are Windows'. The
# shortcut and what it runs are put on the Windows side by PowerShell.
install_wsl() {
  local ps="${HOLON_POWERSHELL:-}" script port distro="${WSL_DISTRO_NAME:-}" out code
  if [[ -z "$ps" ]]; then
    ps="$(command -v powershell.exe 2>/dev/null || true)"
    [[ -n "$ps" ]] || { [[ -x /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe ]] && ps=/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe; }
  fi
  [[ -n "$ps" ]] || fail "Windows PowerShell cannot be reached from this WSL shell (powershell.exe is not on PATH).
        On the Windows side, run:  powershell -ExecutionPolicy Bypass -File <holon>\\app\\windows\\install-app.ps1 -Distro <name> -HolonPath $ROOT/holon"
  case "$ROOT" in *"'"*|*'"'*) fail "holon's folder has a quote in its name ($ROOT); the Windows shortcut cannot carry it." ;; esac
  port="${AMBIENT_PORT:-7750}"
  if [[ -f "$CLASS_DIR/.build/.env" ]]; then
    port="$(sed -n 's/^AMBIENT_PORT=//p' "$CLASS_DIR/.build/.env" | head -1)"; port="${port:-7750}"
  fi
  if command -v wslpath >/dev/null 2>&1; then script="$(wslpath -w "$HERE/windows/install-app.ps1")"; else script="$HERE/windows/install-app.ps1"; fi

  local args
  args=(-NoProfile -ExecutionPolicy Bypass -File "$script" -HolonPath "$ROOT/holon" -Port "$port" -Mode "$MODE")
  [[ -z "$distro" ]] || args+=(-Distro "$distro")
  [[ $REMOVE -eq 0 ]] || args+=(-Remove)
  [[ $QUIET -eq 0 ]] || args+=(-Quiet)
  if [[ $DRY_RUN -eq 1 ]]; then
    echo "PLAN app=$([[ $REMOVE -eq 1 ]] && echo remove || echo install) os=windows mode=$MODE holon=$ROOT/holon distro=${distro:-default} port=$port via=$ps"
    return 0
  fi
  out="$("$ps" "${args[@]}" 2>&1)"; code=$?
  [[ -z "$out" ]] || printf '%s\n' "$out" | tr -d '\r'
  [[ $code -eq 0 ]] || fail "PowerShell could not put the shortcut in place (status $code). The hand-over from WSL has not been tried on a real Windows machine yet."
}

case "$OS" in
  Darwin) install_macos ;;
  Linux)  install_linux ;;
  WSL)    install_wsl ;;
  *)      fail "no app icon is made for $OS. On Windows, holon runs in WSL: run this there." ;;
esac
[[ $DRY_RUN -eq 1 ]] || remember_mode
