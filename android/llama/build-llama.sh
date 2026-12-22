#!/usr/bin/env bash
# Builds llama.cpp's server for Android and puts it where the app carries it.
#
#   android/llama/build-llama.sh            build (once; a second run finds it done)
#   android/llama/build-llama.sh --force    build again
#   android/llama/build-llama.sh --where    print where the result goes, and stop
#
# What comes out is one program, app/src/main/jniLibs/arm64-v8a/libllama-server.so:
# the server of a pinned llama.cpp release, for 64-bit ARM, Android 9 and later,
# with nothing to load beside it. It is named like a library because that is the
# only kind of file Android unpacks somewhere an app may run a program from.
#
# It is built from source so that what is inside the app is exactly a release
# anyone can read: the archive is checked against the sum below before use.
#
# Needs: the Android NDK and the SDK's CMake (sdkmanager "ndk;28.2.13676358" "cmake;4.1.2"),
# curl, tar, shasum or sha256sum. Works with bash 3.2.
set -euo pipefail

TAG="${HOLON_LLAMA_TAG:-b13505}"
SUM="${HOLON_LLAMA_SHA256:-0655a1fbbb392b13fc8cf16bc8c1945cd3830136169647d3df87d527b6eab1c7}"
ABI="arm64-v8a"
API="android-28"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="$here/../app/src/main/jniLibs/$ABI/libllama-server.so"
work="${HOLON_LLAMA_WORK:-$HOME/.holon/android/llama}"
stamp="$here/.built-$ABI"
build_id="$TAG-$SUM-relative-paths-v1"

say()  { printf '  %s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

force=0
for arg in "$@"; do
    case "$arg" in
        --force) force=1 ;;
        --where) printf '%s\n' "$out"; exit 0 ;;
        -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) fail "unknown argument: $arg" ;;
    esac
done

if [ "$force" = 0 ] && [ -f "$out" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$build_id" ]; then
    say "llama.cpp $TAG is already built: $out"
    exit 0
fi

# ── the tools ──
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
if [ -z "$ndk" ] && [ -n "$sdk" ] && [ -d "$sdk/ndk" ]; then
    ndk="$(ls -d "$sdk"/ndk/*/ 2>/dev/null | sort | tail -1)"; ndk="${ndk%/}"
fi
[ -n "$ndk" ] && [ -f "$ndk/build/cmake/android.toolchain.cmake" ] \
    || fail "the Android NDK was not found. Set ANDROID_HOME (or ANDROID_NDK_HOME), and install it: sdkmanager \"ndk;28.2.13676358\""

cmake_bin="$(command -v cmake || true)"
ninja_bin="$(command -v ninja || true)"
if [ -n "$sdk" ] && [ -d "$sdk/cmake" ]; then
    sdk_cmake="$(ls -d "$sdk"/cmake/*/bin 2>/dev/null | sort | tail -1)"
    [ -z "$cmake_bin" ] && [ -x "$sdk_cmake/cmake" ] && cmake_bin="$sdk_cmake/cmake"
    [ -z "$ninja_bin" ] && [ -x "$sdk_cmake/ninja" ] && ninja_bin="$sdk_cmake/ninja"
fi
[ -n "$cmake_bin" ] || fail "cmake was not found. Install it: sdkmanager \"cmake;4.1.2\""
[ -n "$ninja_bin" ] || fail "ninja was not found (it comes with the SDK's cmake): sdkmanager \"cmake;4.1.2\""

sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# ── the source: one release, checked ──
mkdir -p "$work"
archive="$work/llama-$TAG.tar.gz"
if [ ! -f "$archive" ] || [ "$(sha "$archive")" != "$SUM" ]; then
    say "fetching llama.cpp $TAG"
    curl -fsSL --retry 3 -o "$archive.part" "https://github.com/ggml-org/llama.cpp/archive/refs/tags/$TAG.tar.gz" \
        || fail "llama.cpp $TAG could not be fetched"
    mv "$archive.part" "$archive"
fi
got="$(sha "$archive")"
[ "$got" = "$SUM" ] || fail "the llama.cpp archive is not the one expected (sha256 $got, wanted $SUM). Nothing was built."

src="$work/src-$TAG"
build="$work/build-$TAG-$ABI"
if [ ! -f "$src/CMakeLists.txt" ]; then
    rm -rf "$src"; mkdir -p "$src"
    tar -xzf "$archive" -C "$src" --strip-components=1
fi
[ "$force" = 1 ] && rm -rf "$build"

# ── the build ──
# Only the server, as one program. Left out on purpose: its own chat page (the deck is the
# page), anything fetched while building, HTTPS and child processes (it is given a model
# file and a port, and speaks to this device alone), and OpenMP (not part of the NDK's
# stable set; llama.cpp's own threads do the work).
say "configuring (NDK $(basename "$ndk"), $ABI, $API)"
# Strip the builder's local source path from __FILE__ in diagnostic strings.
map_source="-ffile-prefix-map=\"$src\"=llama.cpp"
"$cmake_bin" -S "$src" -B "$build" -G Ninja \
    -DCMAKE_MAKE_PROGRAM="$ninja_bin" \
    -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$ABI" -DANDROID_PLATFORM="$API" \
    -DCMAKE_C_FLAGS="$map_source" -DCMAKE_CXX_FLAGS="$map_source" \
    -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
    -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_LLAMAFILE=OFF \
    -DLLAMA_OPENSSL=OFF -DLLAMA_SUBPROCESS=OFF \
    -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_APP=OFF \
    -DLLAMA_BUILD_UI=OFF -DLLAMA_USE_PREBUILT_UI=OFF -DLLAMA_CONNECT=OFF \
    -DLLAMA_BUILD_TOOLS=ON -DLLAMA_BUILD_SERVER=ON -DLLAMA_TOOLS_INSTALL=OFF \
    > "$work/configure-$TAG.log" 2>&1 || { tail -30 "$work/configure-$TAG.log" >&2; fail "configuring llama.cpp failed (log: $work/configure-$TAG.log)"; }

say "building llama-server (several minutes the first time)"
"$cmake_bin" --build "$build" --target llama-server \
    > "$work/build-$TAG.log" 2>&1 || { tail -40 "$work/build-$TAG.log" >&2; fail "building llama.cpp failed (log: $work/build-$TAG.log)"; }

made="$build/bin/llama-server"
[ -f "$made" ] || fail "the build finished but $made is not there"

mkdir -p "$(dirname "$out")"
strip_bin="$(ls "$ndk"/toolchains/llvm/prebuilt/*/bin/llvm-strip 2>/dev/null | head -1)"
if [ -n "$strip_bin" ]; then "$strip_bin" --strip-unneeded -o "$out" "$made"; else cp "$made" "$out"; fi
chmod 755 "$out"
printf '%s' "$build_id" > "$stamp"
say "built: $out ($(( $(wc -c < "$out") / 1048576 )) MB, llama.cpp $TAG)"
