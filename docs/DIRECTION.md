# Direction: Hardware & Software Working Notes

*Early brainstorm — deliberately rough. This is where we imagine out loud.*

## The stack, top to bottom

```
┌─────────────────────────────────────────────┐
│  THE MIND (scales with the build)           │
│  full: Q8_0-class MoE on-deck (128GB rigs)  │
│  mid:  small local model + hub scale-up     │
│  thin: reflex-layer 3-4B, queues to hub     │
├─────────────────────────────────────────────┤
│  THE HARNESS                                │
│  PRE Secure lineage — sandboxed-by-default  │
│  agentic platform: Firecracker-microVM exec │
│  isolation, audit-first logging, human      │
│  approval gate for real-world actions       │
├─────────────────────────────────────────────┤
│  THE OS (custom Linux build)                │
│  nearly hardware-agnostic; flashable onto   │
│  laptops and deck builds alike              │
│  AI-first input: the agent IS the interface │
├─────────────────────────────────────────────┤
│  THE BODY                                   │
│  senses: mic array, camera, wifi/bt scan    │
│  comms hardware: PTT button, keyboard       │
│  consent hardware: approval key/knob        │
│  I/O: ethernet + USB jack-in to remote mind│
└─────────────────────────────────────────────┘
```

## Software starting points (all sunkencity999-owned)

- **[pre-secure](https://github.com/sunkencity999/pre-secure)** — the harness. Sandboxed-by-default agentic AI platform: every agent command runs in a disposable Firecracker microVM; everything is logged; real-world actions require an explicit auditable path back to a human. The approval gate already exists as software — holon's job is to give it a *body* (the physical consent affordance). Node.js/TypeScript server today.
- **[wrench](https://github.com/sunkencity999/wrench)** — the senses and the fleet memory. Patrols, drift, health scores, forecasts, backups, compliance. The deck's "perceive your world" feature is wrench at the far end of the wire. Policy tiers (observe → suggest → repair → autonomous) map directly onto the consent hardware.
- **Model serving**: llama.cpp / LM Studio on whatever metal carries the build — including `Qwen4-35B-A3B-OBLITERATED-MTP` GGUFs ([HF repo](https://huggingface.co/sunkencity/Qwen4-35B-A3B-OBLITERATED-MTP-GGUF)) with MTP speculative decoding for speed.

## The OS question (open)

A custom Linux build, nearly hardware-agnostic, flashable onto laptops and deck builds:

- **AI-first input** means the shell is not a shell. The default surface is the conversation; terminals exist but are what the agent opens when it needs them, not what you live in.
- Candidate base: something minimal and reproducible (Buildroot / NixOS / vanilla Debian + custom layer — TBD). The point is not the distro; the point is that *the agent is the session manager.*
- Offline-first posture: everything degrades to the reflex layer without network, per PHILOSOPHY.md §4.

## Hardware question (open)

Two tracks, both valid:

1. **Repurpose track** — flash the OS onto existing laptops/hand-me-means hardware; the "deck" is a case, a battery, and the comms/consent hardware bolted on. Cheap first prototype; proves the software thesis fast.
2. **Purpose-built track** — the real deck: industrial design around the senses + PTT + approval key + jack-in I/O. Compute commoditized (Pi-class or module), budget into build quality and battery.

The repurpose track should come first. Useful on day one; deck-porn later.

## Open questions to think through

- [ ] What exactly does the reflex layer do when the hub is unreachable — how much cached context does it carry?
- [ ] Approval key semantics: momentary (press=approve-this-one) vs rotary (tier selector)? Both?
- [ ] Does the deck have its own identity/keypair in the fleet, or is it purely a window onto minds that live elsewhere?
- [ ] Voice privacy in public: does the PTT button double as a "speak vs type" mode indicator with visible state?
- [ ] What's the v0 demo? (Candidate: laptop + PTT button + approval key + mic array, running PRE Secure harness against local model, talking to wrench on the hub.)

## Naming

**holon** — Koestler, *The Ghost in the Machine* (1967): something simultaneously a whole and a part of a larger whole. The joint entity; the layered cognition; the symbiosis. Renaming is cheap if we find better.