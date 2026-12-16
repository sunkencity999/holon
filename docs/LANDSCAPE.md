# The Landscape: AI-First Hardware, 2024–2026

*Surveyed 2026-12-16. Sources linked inline.*

## The first wave and its casualties

| Device | What it was | Outcome |
|---|---|---|
| **Humane AI Pin** (2024) | Clip-on wearable, laser projector, $699 + $24/mo cloud subscription | ~10k shipped vs 100k goal; more returns than sales at points; raised ~$230–240M; assets sold to HP for $116M (Feb 2025); device bricked Feb 28, 2025 when cloud died |
| **Rabbit R1** (2024) | Pocket handheld with "Large Action Model," $199 | ~130k sold by mid-2024 but only ~5k daily active users by Sept 2024; leaked hard-coded API keys; chats couldn't be deleted |

Sources: [CNET on the 2026 AI hardware scene](https://www.cnet.com/tech/computing/ifa-2026-dedicated-ai-devices-new-product-category), [AlphaCompute market research doc](https://github.com/AlphaCompute/alphaphone/blob/main/docs/market-research/02-agentic-phones-devices.md) (excellent sourced comparison table).

**The consistent failure mode:** cloud-dependent gadgets doing worse what a phone already did well. Hardware that dies with the company. No sovereignty, no local mind, no reason to exist without someone else's server.

## The pivot wave (2026)

- **Rabbit OS3** ([Wired](https://www.wired.com/story/rabbit-r1-os3-jesse-lyu), [Help Net Security](https://helpnetsecurity.com/2026-09-23/rabbit-os3-ai-agent-now-available)): Rabbit abandoned its own hardware as the primary product — OS3 is now an agentic OS delivered through browsers, Telegram, iMessage, and users' own PCs. Hardware is a side line; no R2 planned.
- **The rabbit cyberdeck** ([Rabbit blog, Jan 2026](https://www.rabbit.tech/blog/first-major-update-of-2026-dlam-openclaw-and-a-surprise)): Rabbit announced a DIY-inspired portable cyberdeck for CLI/vibe-coding — good screen, hot-swappable mechanical keyboard, "freedom to choose which model or agent to run." **Validation that the category is coming back** — but theirs is cloud-leaning and aimed at coding, not sovereignty.
- **DLAM**: Rabbit's r1-as-computer-controller — plug into a Mac/PC over USB, screen-share access, agent operates your computer. Interesting direction (device as *peripheral to your machines*, not replacement), still cloud-routed.
- **IFA 2026**: a boom of small AI devices — but each scoped to one narrow use case (note-taking, companionship, health, translation). None is an embodiment terminal for a mind you own.

## The academic edge

- **rosaOS** ([ACL 2026 demo](https://aclanthology.org/2026.acl-demo.47.pdf), Waterloo): an open-source "agentic operating system" — kernel agent mediates an event queue, process agents execute via MCP tools and ROS hardware interfaces. The right architecture instincts (agent-as-OS-kernel, MCP for tool surface) but demonstrated on robots and a desktop companion, not a portable deck with a local mind.

## The gap holon fills

Nobody is shipping:

1. **A device whose primary interface is an agent running on hardware you own** — local-first mind, network only for the broader web and scale-up
2. **Sovereignty as the headline feature** — no subscription, no telemetry pipeline, no third party in the loop
3. **Consent as physical affordance** — approval hardware derived from a real agent-policy design (wrench's tiers), not a settings toggle
4. **Layered cognition** — graceful degradation from full local mind to reflex-layer-only, scaling up over a wire when available

The cyberdeck community (r/cyberDeck and the long tradition of briefcase-computers) has the aesthetics and the builder culture but, pre-LLM, mostly had "more-art-than-capability" machines. The LLM era is what finally makes the form factor *honest*: the deck's whole job — carry a mind, sense the world, reach the net — is now something only a purpose-built embodiment terminal does well.

**Timing note:** Rabbit validating the cyberdeck form factor in early 2026 while pointing their own product at cloud software means the sovereignty-first local-mind deck is currently unclaimed territory.