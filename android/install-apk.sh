#!/usr/bin/env bash
# Put the deck's app on the phone that is attached by cable, and say what is in
# the way when it cannot be.
#
#   android/install-apk.sh               the build in android/dist (the full one first;
#                                        the lite one for a phone that is not 64-bit ARM)
#   android/install-apk.sh <file.apk>    that file
#   android/install-apk.sh --check       say what is attached and whether it is ready;
#                                        nothing is installed, nothing is changed
#   android/install-apk.sh --powers      give the app that is on the phone everything a
#                                        cable can give it: its hands (seeing and operating
#                                        the other apps), the notifications, and Android's
#                                        permissions (microphone, contacts, calendar,
#                                        location, texts, calls). Nothing is installed.
#   android/install-apk.sh --no-powers   take the hands and the notifications back
#
# The phone needs USB debugging switched on (Settings > Developer options: opening
# them does not switch it on) and has to allow this computer once, on its own
# screen. With more than one device attached, say which: ANDROID_SERIAL=<serial>.
# adb is looked for in HOLON_ADB, on PATH, then in the Android SDK (ANDROID_HOME).
#
# No cable, or no debugging: copy the file to the phone and open it there. The
# hands and the notifications are then switched on by hand, in Android's settings
# (the deck's connections page opens them).
#
# Works with bash 3.2.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say()  { printf '  %s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
# An error and the way out of it: the first line is what is wrong, the rest what to do.
stuck() {
    printf 'ERROR: %s\n' "$1" >&2; shift
    for line in "$@"; do printf '       %s\n' "$line" >&2; done
    exit 1
}

check=0; file=""; powers=""
for arg in "$@"; do
    case "$arg" in
        --check) check=1 ;;
        --powers) powers=on ;;
        --no-powers) powers=off ;;
        -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        -*) fail "unknown argument: $arg (see --help)" ;;
        *) [ -z "$file" ] || fail "one file at a time: $file, and then $arg"
           file="$arg" ;;
    esac
done

[ -z "$powers" ] || [ -z "$file" ] || fail "--powers and --no-powers install nothing: leave the file out."
[ -z "$powers" ] || [ "$check" = 0 ] || fail "--check changes nothing: leave --powers out."

# ── the file ──
# The build in android/dist to send when none is named. $1 = lite: only a build without the model runner will do.
# Keep the full/Lite and signing preferences. Within a variant choose
# the highest version even if an older APK was downloaded more recently.
pick() {
    local best=9 rank f chosen="" version newest=0
    for f in "$here"/dist/holon-deck-*.apk; do
        [ -f "$f" ] || continue
        case "$f" in *-lite-debug.apk) rank=4 ;; *-debug.apk) rank=3 ;; *-lite.apk) rank=2 ;; *) rank=1 ;; esac
        if [ "${1:-}" = lite ]; then case "$f" in *-lite.apk|*-lite-debug.apk) ;; *) continue ;; esac; fi
        version=0
        if [[ "${f##*/}" =~ ^holon-deck-([0-9]{1,6})\.([0-9]{1,6})\.([0-9]{1,6})(-lite)?(-debug)?\.apk$ ]]; then
            version=$((10#${BASH_REMATCH[1]} * 1000000000000 + 10#${BASH_REMATCH[2]} * 1000000 + 10#${BASH_REMATCH[3]}))
        fi
        if (( rank < best || (rank == best && version > newest) )); then
            newest=$version; best=$rank; chosen="$f"
        fi
    done
    printf '%s' "$chosen"
}
named=1
if [ "$check" = 0 ] && [ -z "$powers" ]; then
    if [ -z "$file" ]; then
        named=0
        file="$(pick)"
        [ -n "$file" ] || fail "nothing is built yet: run android/build-apk.sh first, or name a file."
    fi
    [ -f "$file" ] || fail "there is no file $file"
fi

# ── adb ──
adb_bin="${HOLON_ADB:-}"
[ -n "$adb_bin" ] || adb_bin="$(command -v adb || true)"
if [ -z "$adb_bin" ]; then
    for d in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" /opt/homebrew/share/android-commandlinetools \
             /usr/local/share/android-commandlinetools "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
        if [ -n "$d" ] && [ -x "$d/platform-tools/adb" ]; then adb_bin="$d/platform-tools/adb"; break; fi
    done
fi
if [ -z "$adb_bin" ] || [ ! -x "$adb_bin" ]; then
    stuck "adb was not found, so nothing can be sent over the cable." \
          "Install it (macOS: brew install android-platform-tools; Debian/Ubuntu: apt install adb;" \
          "or sdkmanager \"platform-tools\"), or name it in HOLON_ADB." \
          "Without it: copy the file to the phone and open it there."
fi

# ── what is attached ──
# One line a device, as adb lists them: its serial and what state it is in.
"$adb_bin" start-server >/dev/null 2>&1 || true
seen="$("$adb_bin" devices 2>/dev/null | tr -d '\r' | awk 'NR > 1 && NF >= 2 { print $1, $2 }' || true)"
count() { printf '%s\n' "$seen" | awk -v state="$1" '$2 == state { n++ } END { print n + 0 }'; }

without_cable="Without the cable: copy the file to the phone and open it there."
[ -z "$file" ] || without_cable="Without the cable: copy $file to the phone and open it there."

serial="${ANDROID_SERIAL:-}"
if [ -n "$serial" ]; then
    state="$(printf '%s\n' "$seen" | awk -v s="$serial" '$1 == s { print $2; exit }')"
    [ -n "$state" ] || stuck "ANDROID_SERIAL names $serial, and no such device is attached." \
                             "What is: $(printf '%s\n' "$seen" | awk 'NF { printf "%s (%s)  ", $1, $2 }')"
elif [ "$(count device)" = 1 ]; then
    serial="$(printf '%s\n' "$seen" | awk '$2 == "device" { print $1; exit }')"; state=device
elif [ "$(count device)" -gt 1 ]; then
    stuck "more than one device is attached, and nothing says which one is meant." \
          "They are: $(printf '%s\n' "$seen" | awk '$2 == "device" { printf "%s  ", $1 }')" \
          "Say which: ANDROID_SERIAL=<one of them> $0"
else
    serial="$(printf '%s\n' "$seen" | awk 'NF { print $1; exit }')"
    state="$(printf '%s\n' "$seen" | awk 'NF { print $2; exit }')"
fi

case "$state" in
    device) ;;
    "") stuck "no phone is seen over the cable, so nothing was installed." \
              "A phone that is plugged in and still not seen has USB debugging switched off. On the phone:" \
              "  Settings > Developer options > USB debugging   (opening Developer options does not switch it on)" \
              "  Samsung: if that switch is grey, or nothing changes, switch off Auto Blocker first" \
              "           (Settings > Security and privacy > Auto Blocker)" \
              "Then unplug the cable, plug it in again, unlock the phone and allow this computer when it asks." \
              "A cable that only charges shows nothing either." \
              "$without_cable" ;;
    unauthorized)
        stuck "the phone has not allowed this computer yet, so nothing was installed." \
              "Unlock the phone and answer \"Allow USB debugging?\" on its screen (tick \"Always allow from this computer\")," \
              "then run this again." \
              "No question on its screen: unplug the cable and plug it in again. Still none:" \
              "Developer options > Revoke USB debugging authorizations, then plug it in again." ;;
    offline)
        stuck "the phone is attached and does not answer (adb calls it offline)." \
              "Unplug the cable, plug it in again and unlock the phone; then run this again." ;;
    no) stuck "this account may not use the phone's USB port." \
              "On Linux that is a missing udev rule: install android-sdk-platform-tools-common (Debian/Ubuntu)" \
              "or android-udev-rules, then plug the phone in again." ;;
    *)  stuck "the phone is attached and not ready (adb says: $state)." \
              "Unplug the cable, plug it in again and unlock the phone; then run this again." ;;
esac

on_phone() { "$adb_bin" -s "$serial" shell "$@" 2>/dev/null | tr -d '\r' || true; }
model="$(on_phone getprop ro.product.model)"
[ -n "$model" ] || model="the device"
abi="$(on_phone getprop ro.product.cpu.abi)"
sdk="$(on_phone getprop ro.build.version.sdk)"
case "$sdk" in ''|*[!0-9]*) sdk=0 ;; esac

pkg=org.holon.deck
hands="$pkg/$pkg.DeckHands"
notices="$pkg/$pkg.DeckNotices"
# What a setting that is a list of services holds (Android says "null" for one never set).
listed() { on_phone settings get secure "$1" | awk 'NR == 1 && $0 != "null" { print }'; }
has() { case ":$1:" in *":$2:"*) return 0 ;; *) return 1 ;; esac; }
onoff() { if has "$(listed "$1")" "$2"; then printf on; else printf off; fi; }

if [ "$check" = 1 ]; then
    release="$(on_phone getprop ro.build.version.release)"
    say "ready: $model (Android ${release:-?}, ${abi:-?})"
    case "$abi" in arm64-v8a|"") ;; *) say "       not 64-bit ARM: it takes the lite build (android/build-apk.sh --lite)" ;; esac
    if [ "$sdk" -gt 0 ] && [ "$sdk" -lt 21 ]; then
        say "       older than Android 5: the app does not install there"
        exit 0
    fi
    # The browser engine the deck's page is drawn with. An old one is shown the small page.
    webview="$(on_phone dumpsys webviewupdate | sed -n 's/.*Current WebView package.*, *\([0-9][0-9]*\)\.[0-9.]*).*/\1/p' | head -1)"
    if [ -z "$webview" ]; then
        for w in com.google.android.webview com.android.webview; do
            webview="$(on_phone dumpsys package "$w" | sed -n 's/.*versionName=\([0-9][0-9]*\)\..*/\1/p' | head -1)"
            [ -z "$webview" ] || break
        done
    fi
    if [ -n "$webview" ]; then
        if [ "$webview" -ge 84 ]; then say "       web view $webview: it shows the whole deck"
        else say "       web view $webview (older than 84): it shows the deck's small page. Updating \"Android System WebView\""
             say "       on the phone (Play Store) brings the whole deck"; fi
    else
        say "       Android System WebView could not be verified. Enable or update it before opening Holon."
    fi
    if [ "$sdk" -ge 24 ]; then
        say "       For embedded YouTube, use a current Android System WebView. Suggested links need YouTube or a browser."
    else
        say "       Use Source to open YouTube in a browser on this Android version."
    fi
    if [ "$sdk" -gt 0 ] && [ "$sdk" -lt 28 ] && [ "$abi" = arm64-v8a ]; then say "       older than Android 9: no model on the phone itself; the deck is wired to a model server"; fi
    if [ "$sdk" -gt 0 ] && [ "$sdk" -lt 24 ]; then say "       older than Android 7: the deck's hands press things by name, but cannot put a finger on a point or swipe"; fi
    if [ -n "$(on_phone pm path "$pkg")" ]; then
        installed="$(on_phone dumpsys package "$pkg" | sed -n 's/^ *versionName=\([^ ]*\).*/\1/p' | head -1)"
        [ -z "$installed" ] || say "       Installed version: $installed. Updates keep the existing app data."
        say "       Holon is installed. Its hands: $(onoff enabled_accessibility_services "$hands"); the notifications: $(onoff enabled_notification_listeners "$notices")"
    else
        say "       Holon is not installed yet"
    fi
    exit 0
fi

# ── what a cable can give the app, and take back ──
if [ -n "$powers" ]; then
    [ -n "$(on_phone pm path "$pkg")" ] || stuck "Holon is not on $model yet, so there is nothing to give its powers to." \
                                                 "Install it first:   $0"
    # A list of services with ours added or taken out; every other service on the phone (a screen reader, say) stays as it is.
    with() {
        local all="$1" out="" one
        local IFS=:
        for one in $all; do
            [ -n "$one" ] && [ "$one" != "$2" ] || continue
            out="${out:+$out:}$one"
        done
        if [ "$3" = on ]; then out="${out:+$out:}$2"; fi
        printf '%s' "$out"
    }
    put() {     # setting, value; an empty value removes the setting
        if [ -n "$2" ]; then on_phone "settings put secure $1 '$2'" >/dev/null
        else on_phone settings delete secure "$1" >/dev/null; fi
    }
    put enabled_accessibility_services "$(with "$(listed enabled_accessibility_services)" "$hands" "$powers")"
    if [ "$powers" = on ]; then on_phone settings put secure accessibility_enabled 1 >/dev/null; fi
    if [ "$sdk" -ge 27 ]; then
        if [ "$powers" = on ]; then on_phone cmd notification allow_listener "$notices" >/dev/null
        else on_phone cmd notification disallow_listener "$notices" >/dev/null; fi
    else
        put enabled_notification_listeners "$(with "$(listed enabled_notification_listeners)" "$notices" "$powers")"
    fi
    # Android writes its list of notification readers a moment after it is told: it is given that moment.
    tries=0
    while [ "$(onoff enabled_notification_listeners "$notices")" != "$powers" ] && [ "$tries" -lt 4 ]; do sleep 1; tries=$((tries + 1)); done
    got_hands="$(onoff enabled_accessibility_services "$hands")"
    got_notices="$(onoff enabled_notification_listeners "$notices")"

    if [ "$powers" = off ]; then
        [ "$got_hands" = off ] && [ "$got_notices" = off ] || stuck "$model would not take them back (its hands: $got_hands, the notifications: $got_notices)." \
            "Switch them off on the phone: Settings > Accessibility > Holon, and Settings > Notifications > Notification access (\"Device & app notifications\")."
        say "taken back on $model: the deck's hands and the notifications."
        say "Android's own permissions (microphone, contacts and the rest) are taken back on the phone: Settings > Apps > Holon > Permissions."
        exit 0
    fi

    given=""; refused=""
    if [ "$sdk" -ge 23 ]; then
        for perm in RECORD_AUDIO READ_CALENDAR READ_CONTACTS ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION SEND_SMS READ_SMS READ_PHONE_STATE CALL_PHONE READ_CALL_LOG POST_NOTIFICATIONS; do
            [ "$perm" != POST_NOTIFICATIONS ] || [ "$sdk" -ge 33 ] || continue
            [ "$perm" != READ_PHONE_STATE ] || [ "$sdk" = 26 ] || continue      # Android 8.0 alone needs it, to send a text
            if "$adb_bin" -s "$serial" shell pm grant "$pkg" "android.permission.$perm" >/dev/null 2>&1; then given="${given:+$given, }$perm"; else refused="${refused:+$refused, }$perm"; fi
        done
        # From Android 13 an app that did not come from a store may not be switched on by hand until this is allowed; with it, the person can.
        if [ "$sdk" -ge 33 ]; then on_phone cmd appops set "$pkg" ACCESS_RESTRICTED_SETTINGS allow >/dev/null; fi
    fi
    [ "$got_hands" = on ] || stuck "$model would not switch the deck's hands on from here." \
        "Do it on the phone: Settings > Accessibility > Holon (under \"Installed apps\" or \"Downloaded apps\")." \
        "If the switch is grey: Settings > Apps > Holon > the three dots > Allow restricted settings, then try again."
    say "given on $model:"
    say "  its hands: the deck can see and operate the other apps (it still asks before it sends, pays, removes or lets something in)"
    if [ "$got_notices" = on ]; then say "  the notifications: it can read them, clear them and answer from them"
    else say "  NOT the notifications: switch them on by hand (Settings > Notifications > Notification access)"; fi
    [ -z "$given" ] || say "  Android's permissions: $given"
    [ -z "$refused" ] || say "  not given (this phone has no such thing, or keeps it back): $refused"
    say "To take the first two back:   $0 --no-powers"
    say "Android switches the hands off by itself when the app is force-stopped; run this again then."
    exit 0
fi

# A phone that is not 64-bit ARM cannot take the build that carries the model runner.
if [ "$named" = 0 ]; then
    case "$abi" in
        arm64-v8a|"") ;;
        *)  lite="$(pick lite)"
            [ -n "$lite" ] || stuck "$model is not a 64-bit ARM device ($abi), and only the build that carries a model runner is here." \
                                    "Build the lite app, which runs on any processor:   $here/build-apk.sh --lite --install"
            file="$lite"
            say "$model is not 64-bit ARM ($abi): sending the lite build" ;;
    esac
fi

# ── the install ──
if [ "$sdk" -gt 0 ] && [ "$sdk" -lt 21 ]; then fail "$model runs an Android older than 5. Nothing was installed."; fi
say "selected: ${file##*/} · in-place install, no data reset"
say "installing on $model (if the phone asks whether to allow it, say yes there)"
out="$(mktemp "${TMPDIR:-/tmp}/holon-install.XXXXXX")"
trap 'rm -f "$out"' EXIT
if "$adb_bin" -s "$serial" install -r "$file" > "$out" 2>&1; then
    say "installed. It is called Holon: open it on the phone."
    say "Choose optional permissions in Connections. Use --powers only if you want broad device access."
    say "Native Mail and Wrench are built in. Open Home > Mail & Body to opt in. Sending uses a mail app on this phone."
    say "Holon explains Wrench readings with your Chat model. No separate model or key."
    exit 0
fi
why="$(tr -d '\r' < "$out" | awk '/INSTALL_|Failure|failed|rror/ { line = $0 } END { print line }')"
[ -n "$why" ] || why="$(tr -d '\r' < "$out" | awk 'NF { line = $0 } END { print line }')"
case "$why" in
    *INSTALL_FAILED_UPDATE_INCOMPATIBLE*|*"signatures do not match"*)
        stuck "a Holon signed with another key is already on $model, and Android will not replace it." \
              "Keep the existing app installed to preserve conversations, settings, memory and Learned Skills." \
              "Obtain an update signed with the same key as the installed version." ;;
    *INSTALL_FAILED_VERSION_DOWNGRADE*)
        stuck "a newer Holon is already on $model, and Android does not go back." \
              "Keep the existing app installed. Choose an equal or newer version signed with the same key." ;;
    *INSTALL_FAILED_NO_MATCHING_ABIS*)
        stuck "$model is not a 64-bit ARM device, and this build carries a model runner made for one." \
              "Build the lite app, which runs on any processor:   $here/build-apk.sh --lite --install" ;;
    *INSTALL_FAILED_OLDER_SDK*)
        stuck "$model runs an Android older than 5, which the app needs." ;;
    *INSTALL_FAILED_INSUFFICIENT_STORAGE*)
        stuck "$model has no room for the app. Free some space on it and run this again." ;;
    *INSTALL_FAILED_USER_RESTRICTED*|*INSTALL_FAILED_VERIFICATION_FAILURE*|*INSTALL_FAILED_ABORTED*|*CANCELED_BY_USER*)
        stuck "$model refused the app: a question on its screen was answered no, or not answered." \
              "Run this again with the phone unlocked and in view. Play Protect asks about an app it does" \
              "not know: choose to install it anyway. Some phones (Xiaomi) also need \"Install via USB\"" \
              "switched on in Developer options." ;;
    *)  stuck "the app could not be installed on $model." \
              "adb says: ${why:-nothing}" ;;
esac
