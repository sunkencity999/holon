#!/usr/bin/env bash
# Builds the deck's Android app as one file to put on a phone.
#
#   android/build-apk.sh             the app, signed with a key of your own
#                                    -> android/dist/holon-deck-<version>.apk
#   android/build-apk.sh --lite      without the on-device model runner: smaller, and
#                                    installs on any processor (the full build is 64-bit ARM)
#   android/build-apk.sh --debug     a debug build (the one tests/android/device.js drives)
#   android/build-apk.sh --install   and install it on the phone or emulator attached over adb
#
# The first run makes a signing key in ~/.holon/android (never in the repo, never
# printed). Android installs an update only over an app signed with the same key,
# so keep that folder: without it a later build cannot replace the one on the phone.
#
# Needs: a JDK (17 or later) and the Android SDK (platform 36, build-tools). For the
# full build also the NDK and the SDK's CMake; where they are missing, or llama.cpp
# will not build, the script says why and builds the lite app instead.
# Works with bash 3.2.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
say()  { printf '  %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

lite=0; debug=0; install=0
for arg in "$@"; do
    case "$arg" in
        --lite) lite=1 ;;
        --debug) debug=1 ;;
        --install) install=1 ;;
        -h|--help) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) fail "unknown argument: $arg (see --help)" ;;
    esac
done

# ── a JDK ──
java_ok() { [ -x "$1/bin/java" ] && "$1/bin/java" -version 2>&1 | grep -Eq 'version "(1[7-9]|[2-9][0-9])'; }
if [ -z "${JAVA_HOME:-}" ] || ! java_ok "$JAVA_HOME"; then
    JAVA_HOME=""
    for d in "$(/usr/libexec/java_home -v 17+ 2>/dev/null || true)" /opt/homebrew/opt/openjdk@21 /opt/homebrew/opt/openjdk@17 /opt/homebrew/opt/openjdk \
             /usr/local/opt/openjdk@17 /usr/local/opt/openjdk /usr/lib/jvm/java-21-openjdk* /usr/lib/jvm/java-17-openjdk* /usr/lib/jvm/default-java; do
        if [ -n "$d" ] && java_ok "$d"; then JAVA_HOME="$d"; break; fi
    done
fi
[ -n "$JAVA_HOME" ] || fail "no JDK 17 or later was found. Install one (macOS: brew install openjdk@17; Debian/Ubuntu: apt install openjdk-17-jdk) or set JAVA_HOME."
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

# ── the Android SDK ──
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$sdk" ] || [ ! -d "$sdk/platforms" ]; then
    sdk=""
    for d in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk" /opt/homebrew/share/android-commandlinetools /usr/local/share/android-commandlinetools /usr/lib/android-sdk; do
        if [ -d "$d/platforms" ]; then sdk="$d"; break; fi
    done
fi
[ -n "$sdk" ] || fail "the Android SDK was not found. Install the command line tools, then: sdkmanager \"platforms;android-36\" \"build-tools;36.0.0\" \"platform-tools\"  (and set ANDROID_HOME)."
export ANDROID_HOME="$sdk"
export ANDROID_SDK_ROOT="$sdk"

# ── the model runner (the full build) ──
if [ "$lite" = 0 ]; then
    if ! "$here/llama/build-llama.sh"; then
        warn "the on-device model runner could not be built (see above). Building the lite app: everything but a model on the device itself."
        lite=1
    fi
fi

# ── a key of your own (release builds) ──
keys="${HOLON_ANDROID_KEYS:-$HOME/.holon/android/keystore.properties}"
if [ "$debug" = 0 ] && [ ! -f "$keys" ]; then
    [ -z "${HOLON_ANDROID_KEYS:-}" ] || fail "HOLON_ANDROID_KEYS names $keys, which is not there."
    dir="$(dirname "$keys")"
    mkdir -p "$dir"; chmod 700 "$dir"
    store="$dir/holon-release.jks"
    [ ! -f "$store" ] || fail "$store exists but $keys does not: the key's password is not known here. Put both back, or move the .jks aside to make a new key (a new key cannot update an app signed with the old one)."
    secret="$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 40 || true)"
    [ "${#secret}" = 40 ] || fail "a password for the signing key could not be made."
    say "making a signing key of your own in $dir (keep this folder)"
    # The password goes to keytool through the environment, so it is on no command line.
    HOLON_KEY_SECRET="$secret" keytool -genkeypair -keystore "$store" -storetype PKCS12 -alias holon -keyalg RSA -keysize 3072 -validity 10950 \
        -dname "CN=Holon deck, O=self-signed" -storepass:env HOLON_KEY_SECRET -keypass:env HOLON_KEY_SECRET >/dev/null 2>&1 \
        || fail "keytool could not make the signing key."
    ( umask 077; printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=holon\nkeyPassword=%s\n' "$store" "$secret" "$secret" > "$keys" )
    chmod 600 "$keys" "$store"
fi

# ── the build ──
version="$(sed -n 's/^ *versionName = "\(.*\)".*/\1/p' "$here/app/build.gradle.kts" | head -1)"
kind=release; task=":app:assembleRelease"
if [ "$debug" = 1 ]; then kind=debug; task=":app:assembleDebug"; fi
runner=true; [ "$lite" = 0 ] || runner=false
say "building the app ($kind$( [ "$lite" = 1 ] && printf ', lite' ))"
log="$here/build/build-apk.log"; mkdir -p "$here/build"
( cd "$here" && ./gradlew "$task" -Pholon.runner="$runner" --console=plain -q ) > "$log" 2>&1 \
    || { tail -40 "$log" >&2; fail "the build failed (log: $log)"; }

made="$here/app/build/outputs/apk/$kind/app-$kind.apk"
[ -f "$made" ] || fail "the build finished but $made is not there (an unsigned release is named differently: is the signing key in place?)"
mkdir -p "$here/dist"
name="holon-deck-$version"
[ "$lite" = 0 ] || name="$name-lite"
[ "$debug" = 0 ] || name="$name-debug"
out="$here/dist/$name.apk"
cp "$made" "$out"

sum="$( (command -v sha256sum >/dev/null 2>&1 && sha256sum "$out" || shasum -a 256 "$out") | cut -d' ' -f1 )"
say "built: $out"
bytes=$(wc -c < "$out" | tr -d ' ')
tenths=$(( (bytes * 10 + 524288) / 1048576 ))
say "       $(( tenths / 10 )).$(( tenths % 10 )) MB, sha256 $sum"
if [ "$lite" = 1 ]; then say "       lite: no model runs on the device itself; the deck is wired to a model server you name"; fi

if [ "$install" = 1 ]; then
    adb_bin="$(command -v adb || true)"; [ -n "$adb_bin" ] || adb_bin="$sdk/platform-tools/adb"
    [ -x "$adb_bin" ] || fail "adb was not found (sdkmanager \"platform-tools\")."
    "$adb_bin" install -r "$out" || fail "the app could not be installed. Is one device attached, with USB debugging allowed? An app signed with another key must be removed first."
    say "installed. It is called Holon."
else
    say "to put it on a phone: copy the file over and open it there (Android asks once to allow installing from that app),"
    say "or with the phone attached: adb install -r \"$out\""
fi
