#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# holon image pipeline — M-IP1 (v0, "prove it before perfecting it")
#
# Input:  hardware class + mind manifest
# Output: a flashable image where the machine knows what mind it carries
#
# v0 strategy: scripted Debian bootstrap (the pragmatic base from
# docs/IMAGE-PIPELINE.md §1). One hardware class for now — whatever
# x86_64/arm64 box you're standing the first deck on. Buildroot/NixOS
# decision (M-IP2) waits until this script's friction points are known.
#
# Usage:
#   ./build.sh --class deck-full --mind manifests/qwen4-35b-a3b.toml --out dist/
#   ./build.sh --dry-run ...        # validate the scaffold, build nothing
#
# Requirements (real builds): root, debootstrap, qemu-user for cross-arch.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

CLASS="" MIND="" OUT="dist/" DRY_RUN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --class) CLASS="$2"; shift 2 ;;
    --mind)  MIND="$2";  shift 2 ;;
    --out)   OUT="$2";   shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$CLASS" && -n "$MIND" ]] || { echo "usage: build.sh --class <deck-thin|deck-mid|deck-full> --mind <manifest.toml> [--out dir] [--dry-run]" >&2; exit 2; }
[[ -f "$MIND" ]] || { echo "mind manifest not found: $MIND" >&2; exit 2; }

# ── The soul: read the mind manifest ────────────────────────────────
# Minimal TOML scrape — v0 keeps dependencies at zero, same discipline
# as the deck client. M-IP3 formalizes this format.
manifest_get() { sed -nE "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"([^\"]*)\".*/\1/p" "$MIND" | head -1; }
# section-aware scrape for keys that repeat across sections (v0 simplicity;
# M-IP3 formalizes the parser)
manifest_section_get() { awk -F'[][]' -v sec="$1" -v key="$2" '
  /^\[/ { cur=$2 } cur==sec && $0 ~ "^[[:space:]]*" key "[[:space:]]*=" {
    match($0, /"[^"]*"/); print substr($0, RSTART+1, RLENGTH-2); exit }' "$MIND"; }

MIND_FAMILY=$(manifest_get family)
MIND_QUANT=$(manifest_get quant)
MIND_SPEC=$(manifest_get spec)
REFLEX_MODEL=$(manifest_section_get reflex model)
[[ -n "$MIND_FAMILY" ]] || { echo "manifest missing [mind].family" >&2; exit 2; }

echo "┌─ holon image pipeline (v0) ─────────────────────"
echo "│ class: $CLASS"
echo "│ mind:  $MIND_FAMILY ($MIND_QUANT, spec=$MIND_SPEC)"
echo "│ reflex: $REFLEX_MODEL"
echo "└──────────────────────────────────────────────────"

if [[ $DRY_RUN -eq 1 ]]; then
  echo "[dry-run] scaffold valid; would build into $OUT"
  exit 0
fi

# ── Stage 1: the body (boring on purpose) ───────────────────────────
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
ARCH=$([[ "$CLASS" == deck-thin ]] && echo arm64 || echo amd64)
ROOTFS="$WORK/rootfs"

echo "[1/5] bootstrapping minimal Debian rootfs ($ARCH)..."
sudo debootstrap --variant=minbase --foreign bookworm "$ROOTFS" http://deb.debian.org/debian
sudo cp /usr/bin/qemu-"$ARCH"-static "$ROOTFS/usr/bin/" 2>/dev/null || true
sudo chroot "$ROOTFS" /debootstrap/debootstrap --second-stage

# Minimal package set: nothing a deck doesn't need. No desktop, no docs,
# no manpages. The agent is the session manager; it reads none of this.
sudo tee "$ROOTFS/etc/apt/sources.list" >/dev/null <<< "deb http://deb.debian.org/debian bookworm main"
sudo chroot "$ROOTFS" apt-get update -qq
sudo chroot "$ROOTFS" apt-get install -y --no-install-recommends \
  ca-certificates curl nodejs systemd-sysv sudo git

# ── Stage 2: the serving stack (tuned, not generic) ─────────────────
echo "[2/5] installing llama.cpp (pinned revision, $CLASS flags)..."
# M-IP1 pins nothing yet — v0 builds current master. The pin lands with
# M-IP2's per-class build matrix (serving/llama.cpp-pin).
sudo chroot "$ROOTFS" bash -c '
  apt-get install -y --no-install-recommends build-essential cmake libcurl4-openssl-dev || true
  git clone --depth 1 https://github.com/ggml-org/llama.cpp /opt/llama.cpp
  cmake -B /opt/llama.cpp/build -S /opt/llama.cpp -DGGML_NATIVE=ON -DLLAMA_CURL=ON
  cmake --build /opt/llama.cpp/build --target llama-server -j"$(nproc)"
  cp /opt/llama.cpp/build/bin/llama-server /usr/local/bin/
'

# ── Stage 3: the harness (PRE, individual) ──────────────────────────
echo "[3/5] installing PRE web GUI..."
sudo chroot "$ROOTFS" bash -c '
  git clone --depth 1 https://github.com/sunkencity999/pre /opt/pre
  cd /opt/pre/web && npm install --omit=dev --no-audit --no-fund
'

# ── Stage 4: the soul (mind manifest + agent-as-init) ───────────────
echo "[4/5] writing the soul..."
sudo mkdir -p "$ROOTFS/etc/holon"
cp "$MIND" "$ROOTFS/etc/holon/mind.toml"
sudo tee "$ROOTFS/etc/holon/class" >/dev/null <<< "$CLASS"

# agent-as-init: no display manager, no login shell as default surface.
# First boot → reflex layer up → full mind loads if the body can carry it
# → the deck introduces itself. (M-IP4 polishes the ritual.)
sudo tee "$ROOTFS/etc/systemd/system/holon-agent.service" >/dev/null <<UNIT
[Unit]
Description=holon agent — the session manager of this machine
After=network.target

[Service]
Type=simple
ExecStart=/usr/local/bin/holon-firstboot
Restart=always

[Install]
WantedBy=multi-user.target
UNIT

sudo tee "$ROOTFS/usr/local/bin/holon-firstboot" >/dev/null <<'FB'
#!/bin/bash
# The first-boot ritual. The machine knows what mind it carries because
# /etc/holon/mind.toml says so — the manifest is read, not guessed.
set -euo pipefail
MIND=/etc/holon/mind.toml
get() { sed -nE "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"([^\"]*)\".*/\1/p" "$MIND" | head -1; }

# 1. Reflex layer comes up first — the deck is never dumb, only shallow.
#    (Model weights are fetched from the owner's mirror on first boot;
#     see IMAGE-PIPELINE.md open questions.)
# 2. If the body can carry the full mind per /etc/holon/class, load it.
# 3. PRE web GUI binds 127.0.0.1:7749 — entering your system is the auth.
exec node /opt/pre/web/server.js
FB
sudo chmod +x "$ROOTFS/usr/local/bin/holon-firstboot"
sudo chroot "$ROOTFS" systemctl enable holon-agent.service 2>/dev/null || true

# ── Stage 5: the artifact ───────────────────────────────────────────
echo "[5/5] packaging..."
mkdir -p "$OUT"
sudo tar -C "$ROOTFS" --xattrs -cpf "$OUT/holon-$CLASS-$(date +%Y%m%d).tar.xz" .
echo ""
echo "done: $OUT/holon-$CLASS-*.tar.xz"
echo "flash it, power on, and the deck introduces itself."