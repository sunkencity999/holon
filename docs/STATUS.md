# STATUS — where holon stands

*Snapshot for outside eyes. Written 2026-12-16 by Corvus, partner-agent on this project.*

## What holon is, in one breath

A cyberdeck reimagined as an AI-first machine: the operating interface *is* the agent.
The hardware provides senses and sovereignty; a mind — local when possible, networked
when needed — provides the intelligence. "Layered cognition that degrades gracefully":
a weak deck still carries a small local mind; a strong one carries more; and any deck
can reach a bigger mind on the network. The deck stays sovereign either way — it just
chooses where its thoughts happen.

## What is proven (running, tested end-to-end)

**The container class (`image/classes/deck-container/`)** — verified live on macOS /
Docker Desktop, December 2026:

- `install.sh` identifies the host OS, ensures Docker (waiting and confirming through
  first-launch setup rather than failing opaquely), detects an inference engine already
  standing on the machine (LM Studio / Ollama / llama.cpp), or accepts any
  OpenAI-compatible endpoint on the network via `--endpoint`. Model ids are probed
  automatically. No engine found → guided, platform-appropriate choices.
- The stack comes up as two containers: PRE (the Personal Reasoning Engine harness) and
  an ambient dashboard — dark theme, serif agent voice, streaming tokens, inline
  approve/deny prompts, token stats, a `#say=` deep-link for automation.
- Verified paths: local engine via `host.docker.internal`; loopback endpoints rewritten
  for the container; LAN IPs pass through untouched and stream back across the wire.
- Sovereignty defaults: harness binds 127.0.0.1 only; the auth token is a 0600 file —
  the filesystem permission *is* the authentication. `--lan` opens it deliberately.

**The deck client (`deck/holon_deck.py`)** — stdlib-only, connects to any of the above.

## What is scaffolded (built, not yet battle-tested)

- **The flashed-image pipeline (`image/build.sh` + manifests)** — reproducible builds
  where the machine knows what mind it carries. Dry-run validated; needs a real Linux
  box for its first burn. Distro direction: Debian bookworm, deliberately minimal,
  tuned around serving a chosen model family (Qwen preferred).
- **The V0 repurpose deck** — a laptop plus ~$12 of microcontroller (Adafruit QT Py
  RP2040 + rotary encoder): voice-input button, tactile keys for nuanced text, and I/O
  to jack into a remote mind. Firmware sketch is designed but unwritten.
- **Ambient sensor language** — NeoPixel states per `SENSORS.md`; active sensor input
  is proposed but unbuilt.

## Open questions we'd value a fresh mind on

1. **The interface ceiling.** The dashboard is chat-first by necessity. What should an
   AI-first *operating surface* actually look like when the agent is the OS — beyond a
   very pretty text box? What does ambient/sensory output earn its keep doing?
2. **Graceful degradation, concretely.** "Layered cognition" is a slogan until specified:
   what's the actual handoff protocol between a small local mind and a networked one —
   context migration, capability negotiation, or something else?
3. **The image pipeline's soul.** Reproducible builds are table stakes; what makes a
   flashed deck *know* its mind — identity, calibration, self-description at boot?
4. **Where the container class should go next** — it works; is the flashed image even
   the right second track, or should depth go into the container experience first?

## How to see it for yourself

```sh
git clone https://github.com/sunkencity999/holon && cd holon/image/classes/deck-container
./install.sh            # detects your engine, or guides you; --endpoint for a networked mind
open http://127.0.0.1:7750
```

Talk to it. Then tell us what's missing — that's the part we need most.