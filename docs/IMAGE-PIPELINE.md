# The Image Pipeline With a Soul

*Planning doc, 2026-12-16. Not a distro — an appliance with an opinion.*

## The thesis in one line

**Don't fork Linux; own the image.** The deliverable is not a distribution to maintain forever — it's a reproducible build pipeline whose output is a flashed artifact where *the machine knows what mind it carries*. Flash the same pipeline on a Pi and a 128GB Mac, and each gets its correct tier of the layered cognition. That's PHILOSOPHY.md §4 as a build artifact.

## Why not a from-scratch distro

- Kernel/fork maintenance is a moat nobody wants: security updates forever, for zero product value
- "Nearly hardware agnostic" argues for *one pipeline targeting classes of hardware*, not one codebase to rule them all
- Linux is open source for exactly this: take what exists (Alpine-grade minimalism as the base discipline), own only the layer that has a soul

## The three layers of the image

### 1. Base — the body (boring on purpose)

A minimal, reproducible rootfs. Candidates, in order of temptation:

- **Buildroot** — smallest footprint, fully declarative, ideal for the Pi-class thin builds; x86 + ARM from one config tree
- **NixOS flake** — best reproducibility story and per-hardware-class overlays fall out naturally; heavier conceptually
- **Scripted Debian/Alpine bootstrap** — the pragmatic v0: a single `build.sh` that produces a flashable image anyone can read

Decision deferred to M-IP2; the pipeline's interface (input: hardware class + mind manifest → output: flashable image) is fixed regardless.

### 2. The serving stack — tuned, not generic

llama.cpp compiled **per hardware class** with flags matched to it, pinned in the image:

| Hardware class | Example | Mind tier | Serving config |
|---|---|---|---|
| `deck-thin` | Pi 5 / old laptop | reflex layer (3–4B Q4) | small context, CPU-first |
| `deck-mid` | 48GB Mac / mid GPU box | working mind (Q4_K_M 30B-class MoE) | MTP speculative decoding where supported |
| `deck-full` | 128GB unified memory | the full local mind (Q8_0 35B-A3B) | MTP spec-decode + max context |

The Qwen family is the reference (chat templates ship inside the GGUF; MTP/NextN tensors are first-class in current llama.cpp converters), but the manifest format is model-agnostic — a deck should be able to carry *a* mind, not only *the* mind.

### 3. The soul — the mind manifest + agent-as-init

Two things make this an appliance and not a server install:

**The mind manifest** (`/etc/holon/mind.toml`, baked into the image):

```toml
[deck]
class = "deck-full"          # selects serving config at build time

[mind]
family = "qwen4-35b-a3b"     # what this body carries
quant  = "Q8_0"              # matched to the class's memory
spec   = "mtp"               # speculative decoding strategy
reflex = "qwen4-3b-q4"       # the spinal cord model, same image

[presence]
default_surface = "agent"    # first boot greets you through the agent
```

**Agent-as-init.** No display manager. No login shell as the default surface. The session manager of a holon is its agent: first boot → the reflex layer comes up → if the full mind fits, it loads → the deck greets you. Terminals exist; they are what the *agent* opens when it needs them, not what the human lives in. (PRE 2.0's web GUI on loopback :7749 is the reference implementation of the local interface — the image ships it pre-wired as the fallback surface.)

## The pipeline itself

```
holon-image/
  classes/deck-thin.buildroot    # or .nix / .sh per the M-IP2 decision
  classes/deck-mid.*
  classes/deck-full.*
  manifests/qwen4-35b-a3b.toml   # mind manifests are data, not code
  serving/llama.cpp-pin          # pinned revision + per-class build flags
  soul/init-agent                # the agent-as-init unit + first-boot ritual
  build.sh                       # input: class + manifest → output: .img/.iso
```

One command, two inputs (hardware class, mind manifest), one output: a deck that knows what it is.

## Milestones

- [x] **M-IP0** — this doc; philosophy locked
- [~] **M-IP1** *(scaffold built 2026-12-16)* — `image/build.sh` v0: scripted Debian bootstrap → llama.cpp (llama-server) → PRE web GUI → mind manifest written to `/etc/holon/mind.toml` → agent-as-init systemd unit (`holon-firstboot`). The dry run checks that the manifest parses and nothing more; the build steps themselves have never executed (see [`REVIEW.md`](REVIEW.md) for what a first real run will hit). Remaining: a real build on spare hardware (needs root + debootstrap). **The local equivalent runs today**: deck client → PRE 2.0 (:7749, loopback only) → LM Studio (:1234) → Qwen4-35B-A3B-OBLITERATED-MTP — full loop on one Mac, zero cloud; `holon_deck.py --doctor` re-checks it.
- [ ] **M-IP2** — decide base tech (Buildroot vs NixOS vs bootstrap) based on M-IP1's friction points; write `deck-thin` and `deck-full` classes
- [ ] **M-IP3** — mind manifest format finalized; two manifests shipped (Qwen reference + one non-Qwen to prove agnosticism)
- [ ] **M-IP4** — agent-as-init first-boot ritual: flash → power on → the deck introduces itself, by name, in the owner's voice-configured tone
- [ ] **M-IP5** — flash tooling: `holon-flash --class deck-full --mind qwen4-35b-a3b --to /dev/rdiskN`

## Open questions

- [ ] Does the reflex model live in the same image as the full mind (one artifact, tier selected at runtime by available memory) or separate images per class? Leaning: same image, runtime selection — "the deck discovers its own depth" is a better first-boot story than "you picked wrong."
- [ ] Model weights: shipped in the image (huge, offline-perfect) or fetched on first boot from a URL the owner controls (small image, sovereignty preserved)? Leaning: fetch-from-your-own-mirror, with the manifest pinning checksums — sovereignty includes *your* distribution channel.
- [ ] Where does wrench's sensor stack live in all this? (Candidate answer: the deck runs wrench's collectors; the fleet memory stays wherever the owner anchors it.)