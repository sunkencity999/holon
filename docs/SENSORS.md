# Ambient Sensor Design — The Deck That Notices

*Design doc, 2026-12-16. Companion to NEXT-STEPS.md §Active sensor input.*

For the implemented 1.19 sensors, limits and permissions, see [Living Deck](LIVING-DECK.md#1-senses). The rest of this document describes the original design exploration.

## The principle: two channels, never mixed

The deck perceives through **two deliberately separate channels**, and the separation *is* the governance:

| | Human channel | Ambient channel |
|---|---|---|
| Triggered by | The PTT button — held by a hand | Schedule, presence, change |
| Carries | Conversation | Observations |
| Capture rule | Only while held (hardware-enforced) | Rate-limited scans |
| Authority | May lead to actions (with the key) | **Never** carries approval authority |
| Default state | Silent until pressed | Quiet until something *changes* |

The ambient channel exists so the agent can narrate proactively — "this space has three known devices, one unknown" — and stay silent when nothing changed. It is not a surveillance feed; it is a **change detector with manners**.

## Sensor classes (v0 → v1)

### 1. Presence — wifi/bt scanning
The scanner runs on the host (or a sidecar container with network access), not on the deck. It emits *observations*, never raw captures:

```json
{ "source": "presence", "kind": "space_changed",
  "summary": "3 known devices, 1 unknown (MAC 2e:… ), RSSI floor -71dBm",
  "ts": 1797456000, "confidence": 0.8 }
```

Known-device fingerprints live in the owner's store — the deck recognizes *its* world and nothing else. Unknown devices are reported as hashes, never resolved outward. Sovereignty includes the list of places you've been.

### 2. Patrol summaries — wrench at the far end
wrench's sensor stack (health scores, drift events, forecasts) already produces exactly this shape of finding. The integration is not new plumbing: patrol deltas become ambient events through PRE's trigger system. The deck doesn't ask "how are my machines?" — the machines' changes arrive as sentences.

### 3. Vision — on demand, never ambient
Qwen4-35B-A3B is multimodal (the mmproj projector ships with the GGUF repo). Camera capture happens **only when asked** — "what are you looking at?" — and rides the human channel even when the camera is physical. Ambient vision would be a firehose of frames; on-demand vision is a capability.

### 4. Audio — PTT-gated, full stop
The mic belongs to the human channel exclusively. There is no ambient listening in v0 or v1. The hardware makes this honest: capture is gated by the same button that gates conversation.

## Event flow into PRE

PRE already has the organs: event-driven triggers, cron, and a custom-tools directory (`~/.pre/custom_tools`). The wiring:

1. A scanner process (host-side script or sidecar container) writes observations to a local queue
2. PRE's trigger system consumes the queue; each observation becomes an agent turn *only if it passes the governance rules below*
3. The agent narrates or stays quiet — narration is a choice, not a reflex

No new daemon architecture required for v0: the queue is a file, the trigger is PRE's own, and the narrator is the mind already running.

## Governance rules (the ambient constitution)

1. **Rate-limited**: each sensor class has a floor interval; nothing streams
2. **Logged**: every observation that reaches the agent is recorded — what was noticed and when
3. **No authority**: ambient events may inform; they may never trigger an action without the approval key. The agent may notice anything; it may act on nothing without you
4. **Opt-in per class**: presence, patrol, and vision are separate switches; a deck can be deaf to one and not another
5. **Local by default**: observations never leave the deck's trust boundary — no cloud enrichment of MAC addresses, no "improved experience" telemetry. The ambient channel is the most private part of the system *because it sees the most*

## Physical feedback: the NeoPixel language

The QT Py's RGB LED is the ambient channel's only display until a screen exists — and that's enough:

- **Steady dim**: ambient channel armed, nothing changed
- **Slow breath**: observation queued, agent deciding whether to narrate
- **Single blink**: new observation delivered to the mind
- **Off**: ambient channel disarmed (the physical switch is the opt-in)

The point of the language: *you can see that the deck is noticing without it saying a word.* Attention made visible, speech kept for when it matters.

## Implementation path

- [ ] v0: presence scanner script → file queue → PRE trigger → narration; NeoPixel blink via QT Py serial
- [ ] v1: wrench patrol deltas as an observation source (the hub already computes them)
- [ ] v2: the opt-in switches become physical — a second encoder position or a DIP switch per class, because *consent grammar all the way down* includes consent to be noticed