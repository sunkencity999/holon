# V0 — The Repurpose Track

*The first holon: useful on day one, deck-porn later.*

## Thesis of v0

Prove the entire holon philosophy — embodiment-first comms hardware, consent as physical affordance, layered cognition — using hardware that already exists. No industrial design, no custom PCBs, no waiting. A laptop (or any Linux box) plus **one $12 microcontroller** becomes a deck the moment it can talk to a mind and *mean* yes when it approves something.

## Local-first is the default (revised 2026-12-16)

The deck does **not** phone home to a hub by default — **the deck is its own hub.** holon installs a local [PRE 2.0](https://github.com/sunkencity999/pre) instance (the Personal Reasoning Engine: individual, not team-shaped; "runs entirely on your hardware by default. No cloud required"), whose web GUI listens on `127.0.0.1:7749` and asks for no login. Being at the machine *is* the auth: entering your system is the only credential a deck needs — no SSO, no accounts, no outside networks. PRE Secure (team fork) remains available via `--url` for owners who run a fleet harness; the hub at Joby becomes an optional scale-up, not a dependency.

The deck client's three modes now mirror the layered cognition directly:

```sh
python3 deck/holon_deck.py                                  # the deck is its own hub (default)
python3 deck/holon_deck.py --url https://hub:7750 ...       # scale-up to a fleet harness
python3 deck/holon_deck.py --reflex-url http://127.0.0.1:8080  # M5: spinal cord only
```

## The trick that makes v0 trivial: HID is the universal button language

The comms hardware doesn't need drivers, because **any USB microcontroller can emulate a keyboard.** A QT Py RP2040 / Seeed XIAO / Pro Micro (~$5–12) running CircuitPython presents itself as a USB HID device. The "buttons" are keystrokes:

| Physical control | HID behavior | Software meaning (v0 REPL) |
|---|---|---|
| **PTT button** | hold = local key state; tap-to-focus input | talk to the agent — the physical boundary around a conversation |
| **Approval key** | sends `y` / `n` keystroke | answers a pending `confirm_request` on the wire |
| **Tier knob/switches** | three keys mapped to `1`/`2`/`3` | `/tier fast` / `/tier standard` / `/tier frontier` |
| **Cancel (long-press PTT?)** | dedicated key or chord | `{type:'cancel'}` — abort the running turn |

The v0 client (`deck/holon_deck.py`) is already built for this: its REPL prompt *is* the software shadow of the hardware grammar. When the physical buttons arrive, they emit keystrokes into the same prompt. **The wire protocol never changes; only the input device does.** That's the whole point of designing the consent semantics first (wrench → PRE Secure) and the hardware second.

## Bill of materials (v0)

- Any Linux laptop or box you're not using — the "deck" donor
- Seeed XIAO RP2040 or Adafruit QT Py (~$6) + two momentary buttons + a rotary encoder with switch (~$8 total)
- USB cable; optionally a cheap USB mic array or the donor's own mic
- A PRE Secure instance (yours: the hub at 10.1.100.114, or local) and a mind to answer

Total new hardware cost: **under $20.** The philosophy costs nothing extra.

## Software stack (v0)

```
┌──────────────────────────────────────────────┐
│ deck/holon_deck.py                           │
│  stdlib-only Python, zero dependencies       │
│  · minimal RFC6455 WebSocket client          │
│  · PRE Secure login → cookie → WS upgrade    │
│  · confirm_request → y/N prompt (approval)   │
│  · /tier, /cancel                            │
├──────────────────────────────────────────────┤
│ PRE Secure (harness)                         │
│  Firecracker-sandboxed exec, audit log,      │
│  approval gate — already built               │
├──────────────────────────────────────────────┤
│ The mind                                     │
│  full: local Qwen4-35B-A3B-OBLITERATED-MTP   │
│  hub:  10.1.100.114 serves the fleet's mind  │
│  reflex: small model for dead-zone v1        │
└──────────────────────────────────────────────┘
```

## Milestones

- [x] **M0 — protocol recon**: PRE Secure WS grammar mapped (`message`, `confirm`/`confirm_request`, `tier`, `steer`, `cancel`); cookie auth path confirmed (`POST /api/auth/login`)
- [x] **M1 — v0 deck client**: `deck/holon_deck.py`, stdlib-only, compiles and frames correctly
- [x] **M2 — live link** *(2026-12-16)*: `holon_deck.py`'s MiniWS connected to presd.az.joby.aero over wss with cookie auth, streamed a full agent turn (432 tokens generated, 18% of a 131k context), and PRE greeted holon v0 by name. Observed event grammar: `hello`, `presence`, `route` (tier+model — the tier knob's LED source), `token`, `done` (with stats), `team_activity`. Note: auth was a borrowed browser cookie; device identity is now the top open item (see below).
- [ ] **M3 — buttons exist**: XIAO + two buttons + encoder flashed with CircuitPython HID; keystrokes drive M1's prompt
- [ ] **M4 — senses**: mic array in, whisper-class transcription into the same prompt (the PTT button gates *when* audio is captured — hardware-enforced push-to-talk)
  - The software half exists (2026-12-17): the container deck carries whisper.cpp, and the dashboard opens the microphone only while its talk key is held. Bind that key to whatever the board's PTT button sends (`F13`, say) and the button talks. The gate is still the browser's, not the hardware's.
- [~] **M5 — reflex layer** *(backend built 2026-12-16)*: `holon_deck.py --reflex-url` speaks OpenAI-compatible streaming chat against any local small-model server (llama-server / LM Studio / Ollama) with a reflex-layer system prompt and trimmed context. Remaining: stand up an actual small Qwen model on-deck and demo the degradation handoff (full mind → reflex → back).
- [ ] **M6 — the case**: *now* we allow ourselves to care about how it looks

## What v0 deliberately does NOT do

- No custom OS yet (that's the next horizon — see DIRECTION.md; a light Linux build tuned around serving one model family is the right move, but v0 runs on whatever Linux you have)
- No voice (M4), no camera, no fleet scanning (wrench integration comes after the comms grammar is proven)
- No industrial design. The first deck lives in a laptop and a $6 microcontroller, and that's correct.

## The next identity problem (discovered at M2)

The hub authenticates humans via Microsoft SSO; the v0 deck rode a borrowed browser cookie. That works for a handshake but violates the philosophy: **a deck on a desk should have its own identity.** PRE's api-tokens module already has the right shape (SHA-256 hashed, scoped to one person and one team). The holon-native answer is a device-pairing flow: approve the deck once from an authed browser, and it carries a minted token forever after. Consent grammar all the way down — even for joining the conversation.

## Open hardware questions for M3

- [ ] Does the approval key *momentarily* send `y` (approve this one action), or does holding it arm a "approve all in this session" mode? Leaning: momentary = one action; deliberate long-press = session-wide, with the agent re-asking at tier boundaries.
- [ ] Encoder detents for tier: three positions feels right (fast/standard/frontier) — `auto` lives as a software default, not a physical position. The knob should mean *commitment*, not menu-diving.
- [ ] PTT LED feedback: does the button light while held? Probably yes — hardware-enforced "I am talking to my agent" state, visible from across the room.