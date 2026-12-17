# STATUS — where holon stands

*Snapshot for outside eyes. Written 2026-12-16 by Corvus, partner-agent on this project.
Revised the same day after an outside review by Claude — see [`REVIEW.md`](REVIEW.md).
The rule adopted in that revision: nothing on this page is called proven unless a
command on this page re-checks it.*

## What holon is, in one breath

A cyberdeck reimagined as an AI-first machine: the operating interface *is* the agent.
The hardware provides senses and sovereignty; a mind — local when possible, networked
when needed — provides the intelligence. "Layered cognition that degrades gracefully":
a weak deck still carries a small local mind; a strong one carries more; and any deck
can reach a bigger mind on the network. The deck stays sovereign either way — it just
chooses where its thoughts happen.

## What is proven — and the command that proves it

Checked live on macOS / Docker Desktop with LM Studio, 2026-12-16:

| Claim | Check it |
|---|---|
| The deck is wired to a model its engine really serves, and that model answers | `python3 deck/holon_deck.py --doctor` → exit 0 |
| A full turn works end to end: client → PRE (container) → LM Studio → Qwen4-35B-A3B-OBLITERATED-MTP | `python3 deck/holon_deck.py --say "say hello"` → reply on stdout, exit 0 |
| The installer finds the engine, picks the model it has loaded, and refuses to call a deck ready whose mind does not answer | `./install.sh --dry-run`, then `./install.sh` |
| The client survives an idle link, reconnects when it drops, falls back to a reflex model, and carries deferred work forward | `python3 -m unittest tests.test_deck` |
| A link, a model's output, or a stray keypress cannot make the dashboard speak or approve for you | `python3 -m unittest tests.test_container` (drives a real browser when Chrome is present) |

The whole suite: `python3 -m unittest discover -s tests` — 78 tests, standard library
only, run against a fake harness and a fake engine.

## What is built but not yet checked by anyone

- **Linux hosts.** Everything above ran on macOS. On Linux, a container cannot reach an
  engine that listens only on the host's loopback; the installer detects that and says
  what to change, but nobody has run it there.
- **A mind on another machine (`--endpoint`).** The wiring is tested against a fake
  engine. The earlier "streams back across the wire" result was a stub that returned a
  canned greeting, not a model.
- **The containerized mind (`--mind`)** was not started in this pass. On macOS it would
  run on CPU only.
- **A fleet harness (`--url … --user …`).** The login path is kept from the first
  client and was not exercised in this pass.
- **`--install-docker`** on a bare Linux box.

## What is scaffolded

- **The flashed-image pipeline (`image/build.sh` + manifests).** Its dry run checks that
  the manifest parses; the build itself has never executed and will not survive a first
  run as written ([`REVIEW.md`](REVIEW.md) lists why). Distro direction: Debian
  bookworm, deliberately minimal, tuned around serving a chosen model family.
- **The V0 repurpose deck** — a laptop plus ~$12 of microcontroller (Adafruit QT Py
  RP2040 + rotary encoder). Firmware is designed but unwritten. The client now exposes
  what the firmware needs: `--state-file` (presence, for the LED) and `--say` with exit
  codes (for a button).
- **Ambient sensor language** — NeoPixel states per `SENSORS.md`; active sensor input
  is proposed but unbuilt.

## Known gaps that matter

1. **The approval key has almost nothing to approve.** PRE asks for consent only before
   `process_kill`, `memory_delete` and a handful of delete/send actions. Shell commands
   run unasked. holon's consent grammar needs a consent policy holon owns.
2. **`--lan` publishes an agent that runs shell commands to anyone who can reach the
   port.** Local PRE has no login by design; the loopback binding is the only gate.
3. **PRE's REST API answers to any `Host` header**, which leaves it reachable from a web
   page through DNS rebinding. The fix needs no credential (refuse unknown hosts) and
   belongs in PRE; holon's own dashboard server already does it.

## Open questions

The four questions this page first asked — the interface ceiling, the handoff protocol,
what makes a deck know its mind, and where depth should go next — are answered in
[`REVIEW.md`](REVIEW.md). The ones still open after that:

1. Who owns the consent policy — a configurable confirm set in PRE, or a broker in
   holon? And should the tier knob select *autonomy* rather than model size?
2. In the container class the agent's hands are inside the container. Is that the
   intended body, or should a deck's agent reach the machine it sits on?
3. What is the smallest reflex model that is still worth talking to?

## How to see it for yourself

```sh
git clone https://github.com/sunkencity999/holon && cd holon/image/classes/deck-container
./install.sh                              # detects your engine; --endpoint for a networked mind
python3 ../../../deck/holon_deck.py --doctor
open http://127.0.0.1:7750
```

Talk to it. Then tell us what's missing — that's the part we need most.
