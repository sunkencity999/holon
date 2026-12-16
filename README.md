# 🔆 holon

**A cyberdeck that carries its own mind.**

*Not AI-first. Embodiment-first.*

---

## The one-paragraph pitch

Every "AI device" so far has been a cloud-dependent gadget doing worse what a phone already does well — a slower, dumber phone with a party trick bolted on. `holon` is the opposite bet: a machine whose primary interface **is** an agent that lives on it or reaches it over a wire, running on hardware you own, answering to no one else. The deck doesn't have an assistant installed. The deck is what grows a body for a mind that already exists across your stack.

## Why "holon"?

From Koestler's *The Ghost in the Machine* (1967): a **holon** is something that is simultaneously a whole and a part of a larger whole — a cell is a holon, an organism is a holon, a tool is a holon. This project is named for three things at once:

- The **joint entity**: human + machine intelligences, whose sum is greater than its parts
- The **layered cognition**: each tier of the stack (reflex layer, local mind, hub mind) is complete in itself and part of something larger
- The **symbiosis**: neither substrate alone is "the intelligence." The capable thing is the coupling.

## Lineage

- [2018: `cyberdecks`](https://github.com/sunkencity999/cyberdecks) — a Rails site documenting hand-built decks. Beautiful tactile machines with a fraction of the utility of the phone in your pocket. Art for art's sake, and that was fine — but it always bugged the practical-minded builder.
- [2026: this repo] — the same itch, now scratchable. The 'net lives inside the weights; the machine only needs to carry a mind and a way to reach the rest of it.

## Status

Early. Philosophy first, hardware second. See:

- [`docs/PHILOSOPHY.md`](docs/PHILOSOPHY.md) — the design philosophy in full
- [`docs/LANDSCAPE.md`](docs/LANDSCAPE.md) — what exists in AI-first hardware and where the gap is
- [`docs/DIRECTION.md`](docs/DIRECTION.md) — working notes on hardware, OS, and software stack
- [`docs/V0-REPURPOSE.md`](docs/V0-REPURPOSE.md) — the first deck: a laptop + $12 of microcontroller, useful day one
- [`docs/IMAGE-PIPELINE.md`](docs/IMAGE-PIPELINE.md) — the image pipeline with a soul: reproducible builds where the machine knows what mind it carries

## Try it

The v0 deck client is a single stdlib-only Python file — no dependencies, runs on bare metal. Local-first by default — **the deck is its own hub**:

```sh
python3 deck/holon_deck.py --local-pre                        # local PRE 2.0 instance (port 7749)
python3 deck/holon_deck.py --url https://your-hub:7750 --user you   # scale-up to a fleet harness
python3 deck/holon_deck.py --reflex-url http://127.0.0.1:8080       # reflex layer only (M5)
```

It speaks the harness's WebSocket protocol directly: talk to your agent, answer approval requests with `y`/`n` (the software shadow of the physical approval key), set tiers with `/tier`. See [`docs/V0-REPURPOSE.md`](docs/V0-REPURPOSE.md) for the hardware plan that turns those prompts into buttons.

## Credits so far

Conceived in conversation between Christopher Bradford (sunkencity999) and Corvus, a Bionic agent running locally on `Qwen4-35B-A3B-OBLITERATED-MTP` — the same model family that powers the [wrench](https://github.com/sunkencity999/wrench) sysadmin agent this project is designed to embody.

*License: TBD (leaning MIT, like everything else in the stack).*