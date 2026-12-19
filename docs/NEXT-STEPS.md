# Next Steps — The Plan of Record

*Written 2026-12-16, after the local sovereignty loop was proven end-to-end.*

## Where we stand

- ✅ M0–M2: protocol recon → stdlib deck client → live link to the Joby hub
- ✅ Local-first default: PRE 2.0 on-deck, loopback-only (no login), full loop on one Mac with zero cloud — re-check with `holon_deck.py --doctor`
- ✅ M5 reflex backend built (degradation handoff demo pending)
- ✅ M-IP1 scaffold: `image/build.sh` + mind manifest (the dry run checks manifest parsing only; the build has never run)

## The hardware kit (M3) — shopping list

The comms/consent hardware. HID is the universal button language, so this whole kit is "a USB keyboard with extra meaning":

| Part | Why | Link | ~Price |
|---|---|---|---|
| **Adafruit QT Py RP2040** | The deck's comms brain: native USB HID (keyboard!), STEMMA QT connector (no soldering), built-in RGB NeoPixel — which is exactly the PTT/tier LED feedback we wanted ("I am talking to my agent," visible from across the room). XIAO-compatible pinout. | [adafruit.com/product/4900](https://www.adafruit.com/product/4900) | $9.95 |
| **Rotary Encoder + Extras** (Adafruit #377) | 24-pulse detented encoder **with a push-button built into the knob** — the tier knob *and* its press action in one part. Detents give the three-position commitment semantics (fast/standard/frontier); `auto` stays software-only. | [adafruit.com/product/377](https://www.adafruit.com/product/377) | $4.50 |
| Two momentary tactile buttons | PTT + approval key. Any 12mm tactile switch works; grab a pack locally or from Mouser/Digikey. | — | ~$3 |
| USB-C cable + breadboard/jumper wires | Bring-up. | — | ~$5 |

**Total: under $25.** (Cheaper alternative if preferred: [Seeed XIAO RP2040 at $3.99](https://www.seeedstudio.com/XIAO-RP2040-v1-0-p-5026.html) — same chip, but no NeoPixel and no STEMMA QT, so the LED feedback needs wiring.)

Firmware plan: CircuitPython on the QT Py — two buttons as keystrokes into `holon_deck.py`'s prompt (the approval key's software shadow already exists), encoder detents mapped to `/tier`, NeoPixel driven by connection/tier state. No protocol changes anywhere; the hardware is *dumb on purpose* — all meaning lives in the deck client and the harness.

## The container question: should any existing machine be able to become a holondeck?

**Yes — and it slots into the architecture as a fourth class, not a hack.** Call it `deck-container`:

```yaml
# docker-compose.yml (the whole soul)
services:
  mind:      # llama-server + the GGUF from the mind manifest
  harness:   # PRE web GUI on :7749, loopback only
  reflex:    # small model for the spinal-cord tier (optional)
```

Why this is right, not just convenient:

1. **It *is* the machine-agnostic thesis.** PHILOSOPHY.md §5 says compute is commoditized and the deck is an embodiment terminal. A container is the purest expression of that: the mind+harness become a portable artifact, and *any* Linux box with Docker — including the Joby hub itself — becomes a holon in one command.
2. **It rehearses M-IP1 for free.** The debootstrap image build (real M-IP1) and the container build share 90% of their content: same llama.cpp pin, same PRE install, same mind manifest, same agent-as-init entrypoint (`holon-firstboot` becomes the compose `command:`). Building the container first surfaces every friction point before we touch partition tables.
3. **Sovereignty survives.** The image runs on hardware you own; publish it to a registry *you* control (GHCR under sunkencity999) or ship it as a tarball. No telemetry, no phone-home — the container is just a very portable body.
4. **It gives the reflex tier somewhere to live on weak hardware.** A Pi 5 can't carry Qwen4-35B but can run PRE + a small reflex model + serve as the deck's network anchor. `deck-container` on a Pi *is* `deck-thin`.

Decision: add `classes/deck-container/` to the image pipeline (compose file + Dockerfile sharing the M-IP1 stages), and make it the **first real build target** — faster feedback than debootstrap, same soul.

## Active sensor input — the ambient channel

The deck's senses shouldn't wait to be asked. Two channels, deliberately separated:

- **The human channel (PTT-gated):** mic/camera capture happens *only* while the button is held — hardware-enforced push-to-talk. This is the conversation; it is intentional and bounded.
- **The ambient channel (active sensing):** scheduled scans feed observations to the agent as *events*, not questions:
  - wifi/bt presence scanning → "this space has three known devices, one unknown" (wrench's sensor stack at the far end)
  - periodic patrol summaries pushed into PRE's event-driven trigger system — the agent narrates proactively when something changed, stays quiet when nothing did
  - camera as *vision input on demand* — Qwen4-35B-A3B is multimodal (the mmproj projector ships with the GGUF repo), so "what are you looking at?" is a real capability, not a demo

The governance rule that keeps ambient from becoming surveillance-of-yourself: **ambient observations are rate-limited, logged, and never carry approval authority.** The agent may notice anything; it may *act* on nothing without the key. Consent grammar all the way down — including for the senses.

Implementation path: PRE custom-tools/MCP endpoints for each sensor class (the harness already has 79 tools and a trigger system to hang them from), with the QT Py's NeoPixel as physical feedback that the ambient channel is live.

## The order of operations

1. **Hardware arrives** → M3: flash the QT Py, buttons + encoder drive `holon_deck.py`
2. **Meanwhile**: `deck-container` class built and run on a spare box (the container *is* the first real image-pipeline build)
3. **Laptop in hand** → M-IP1 real debootstrap build; compare friction against the container to settle M-IP2 (Buildroot vs NixOS vs bootstrap)
4. **Sensors**: ambient channel v0 — wifi scan events into PRE triggers, NeoPixel feedback
5. **M5 demo**: the degradation handoff, live — pull the network cable mid-conversation and watch the deck go shallow without going dumb

## The default surface decision (terminal vs GUI)

PRE ships two interfaces: a native CLI (`engine/pre`, linenoise-based — but macOS-only Objective-C today) and the Node web GUI. The holon answer is that **the deck client *is* the portable terminal interface** — stdlib Python, runs on anything with a shell, over SSH or serial or a deck's own screen. So:

- **Default surface: the terminal.** Agent-as-init means first contact is conversation in a text stream — hardware-agnostic by construction, and it works on the weakest possible body (a serial console on a Pi).
- **The PRE web GUI lives behind the big button.** The envisioned desktop — ambient sensory data plus one large control — opens the GUI when a real screen and keyboard are present. The button is the encoder's push, or a dedicated key: *conversation by default, dashboard on demand.*
- **The QT Py's NeoPixel is the ambient tier** until a display exists: connection state, tier, PTT-active, all readable across the room.

This keeps the philosophy intact at every hardware strata: the agent is always the interface; screens are optional organs.

## Ricing the container — making the infra itself interesting

The container is deliberately boring underneath (debian:bookworm-slim, one harness process) — ricing goes on *top* of it, as optional layers that never compromise the soul:

1. **`ambient` compose profile — the terminal dashboard.** A ttyd-served TUI showing exactly what the QT Py shows, scaled up: connection state, tier, active sensors, recent observations, token spend. One `docker compose --profile ambient up` and the host's browser gets a living status surface. The same information language as the NeoPixel — one design, two resolutions.
2. **The big button, implemented.** The envisioned desktop is real once the encoder exists: its push action opens the PRE web GUI (or the ambient dashboard when no screen is near). Conversation by default, dashboard on demand — the button is the transition between them.
3. **Theme as manifest.** The mind manifest grows a `[presence]` section beyond `default_surface`: accent color, LED language on/off, dashboard profile. Ricing becomes *configuration with taste* — the deck's personality is declared in the same file that declares its mind.
4. **The rule that keeps ricing honest:** every layer is optional and additive. The container must boot to a working deck with `docker compose up` alone — no profiles, no themes, no dashboard. Beauty is earned at runtime, never required at build time.

**Where this stands (2026-12-17).** The first layer is built: the dashboard can wear a look — 夜光 (yakō), an 80s anime cockpit with presence as its one large control (`ambient/themes/yako.css`, `yako.js`) — and `./holon` opens the deck full-screen. Since 2026-12-18 a deck starts in that look (the owner's decision); `--theme plain` at install, the page's settings, or `holon look plain` take it off. Rule 4 still holds where it matters: the plain page underneath is the whole deck, a deck without the theme's files — or with a look that cannot be written into the page safely — is the plain page, and nothing in the build needs the look. The choice lives in the deck's settings, not yet in the mind manifest (item 3), and the look shows only what the deck measured — no decorative telemetry.

## The distro answer (for the record)

Debian bookworm in both classes: `debian:bookworm-slim` for the container, debootstrap `bookworm` for the flashed image. One soul, two delivery mechanisms — and because the container class ships as an image, the host OS stops mattering: Docker Desktop on Windows (WSL2) and macOS runs the identical image; Linux runs it natively.

The deck stops being a document soon. 🐦‍⬛