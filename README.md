# 🔆 holon

**A cyberdeck that carries its own mind.**

*Not AI-first. Embodiment-first.*

---

**[Living Presence](docs/STUDIO.md#living-presence)** in 1.17 adds one-turn window sharing, foreground hands-free conversation, corrections during work, reviewed route suggestions and encrypted transfers. Open **Home → More → Living Presence**.

**[Remote Vision](docs/STUDIO.md#inspecting-web-images)** in 1.16 lets Holon read a chart, compare up to three photos or inspect a diagram on a public web page. Use a model that supports tools and vision.

**[Adaptive Cognition](docs/STUDIO.md#adaptive-cognition)** in 1.15 lets you choose how Holon approaches a task. In **Home → Mind**, set reasoning targets, compare actual performance by task, and review reversible Heartbeat trials.

**[Web reading on desktop](docs/DESKTOP.md#reading-pages-built-with-javascript)** uses StealthSiphon through PRE. [Android](android/README.md#reading-web-pages) uses its own browser engine. Ask for an article, a particular section or the links on a listing.

**[Social](docs/STUDIO.md#social)** brings public Bluesky authors and Mastodon tags into each space. Write with Holon and review posts before opening a composer. **[Page watches](docs/STUDIO.md#page-watches)** add hourly comparisons of chosen public pages to Heartbeat. Both start empty.

**[Holon Web](docs/STUDIO.md#holon-web)** brings tabs, offline reading, annotations and approved research into Home. Press **⌘K** or **Ctrl+K** to review a site. Use `./holon web` for the desktop browser window. Android opens live sites in a separate profile on supported WebViews.

**[Learned skills](docs/STUDIO.md#learned-skills)** let you teach a procedure once and reuse it from Chat. Open **Home → Learned skills** or type `/skill`. Review the evidence after a run, correct the procedure, or hand a task to a paired deck.

**[Reflection](docs/STUDIO.md#reflection)** in 1.13 lets Heartbeat learn recurring procedures on this device. Opt in per conversation under **Home → Learned skills → Reflection**. You can inspect the evidence, correct the result, or retire a procedure. [Compare workspaces and review changes](docs/STUDIO.md#comparing-work-and-reviewing-changes) before continuing a task.

**[Web Agent Mode](docs/STUDIO.md#pilot-and-recurring-workflows)** adds supervised browsing, verified file receipts and opt-in Heartbeat schedules. Open **Home → Web → Pilot** to review a goal and choose a live site, connected Drive on desktop, or a signed-in app.

**[The front page](docs/STUDIO.md#the-front-page)** is what Home opens on: what Heartbeat found, what is waiting on you, and the newest posts and videos from sources you chose, with a first-run guide, an [idle face](docs/STUDIO.md#idle-face) for a deck that sits on a desk, a [shelf](docs/STUDIO.md#shelf) of pages kept for reading offline, and an opt-in sense of the [surroundings](docs/STUDIO.md#surroundings). On macOS, Linux and Windows the deck can [read its replies aloud](docs/STUDIO.md#voice) in a voice made on the machine.

**[Media in Chat](docs/STUDIO.md#media-in-chat)** puts a CRT viewer under replies with YouTube, direct video and image links. When you ask to see media, the first item loads inline and videos wait for **Play**. Reopening chat leaves remote media offline.

**[Heartbeat](docs/STUDIO.md#heartbeat)** is available on the desktop and Android dashboards. Ask Holon to check system health, or opt in under **Home → Heartbeat** for hourly computer or phone checks, suggested fixes and a private morning review. Optional [curiosity threads](docs/STUDIO.md#standing-curiosity-threads) compare new public evidence with earlier observations and revisit Holon’s own reasoning.

## The one-paragraph pitch

Every "AI device" so far has been a cloud-dependent gadget doing worse what a phone already does well — a slower, dumber phone with a party trick bolted on. `holon` is the opposite bet: a machine whose primary interface **is** an agent that lives on it or reaches it over a wire, running on hardware you own, answering to no one else. The deck doesn't have an assistant installed. The deck is what grows a body for a mind that already exists across your stack.

## Local-first: the deck is its own hub

holon's default shape runs the [Personal Reasoning Engine (PRE 2.0)](https://github.com/sunkencity999/pre) **on the deck itself** — an individual, not team-shaped agentic platform that "runs entirely on your hardware by default. No cloud required." Its web GUI binds to `127.0.0.1:7749` and asks for no login: being at the machine *is* the credential, because entering your own system is the only one a deck needs. No SSO, no accounts, no outside networks.

The mind underneath is whatever model the body can carry — the reference build is an abliterated Qwen4-35B-A3B GGUF with its MTP head restored for speculative decoding ([HF repo](https://huggingface.co/sunkencity/Qwen4-35B-A3B-OBLITERATED-MTP-GGUF)). A fleet harness (PRE Secure) or a hub on the network is an **optional scale-up, never a dependency** — and when even that is unreachable, the deck falls back to its reflex layer: a small local model that keeps it shallow but never dumb.

This loop runs end-to-end on a single 128GB Mac: deck client → PRE 2.0 → LM Studio → Qwen4-35B-A3B-OBLITERATED-MTP, zero cloud. It is a claim you can re-check in a few seconds, any time: `python3 deck/holon_deck.py --doctor` reports which model the deck is wired to, whether the engine really serves it, how much context it has, and how fast it answers.

Open **Settings → [Smart Pull](docs/STUDIO.md#smart-pull)** for a local model recommendation. Holon checks memory and storage against a catalog of Hugging Face MoE models. Choose **Download**, then **Test & switch** when you are ready. Your existing connection stays selected until the test passes. Desktop uses LM Studio or Ollama. The full Android app includes its own runner for ARM64 devices on Android 9 or later.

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
- [`docs/ANDROID.md`](docs/ANDROID.md) — an Android deck: the app that runs on the device ([`android/`](android/README.md)), or the client in Termux over a tailnet — a phone, a tablet, or a surplus drone controller
- [`docs/IMAGE-PIPELINE.md`](docs/IMAGE-PIPELINE.md) — the image pipeline with a soul: reproducible builds where the machine knows what mind it carries
- [`docs/NEXT-STEPS.md`](docs/NEXT-STEPS.md) — the plan of record: hardware kit, the `deck-container` class, active sensor input
- [`docs/STATUS.md`](docs/STATUS.md) — where things stand, and how to check each claim yourself
- [`docs/REVIEW.md`](docs/REVIEW.md) — an outside review: what was broken, what changed, and answers to the open questions

## Install Holon and PRE

Download the launcher for your desktop, then open it to start setup. **PRE is installed automatically.** A fresh installation downloads the [tested PRE revision](image/classes/deck-container/PRE_REVISION), builds its web server and dependencies in Docker, and starts it with Holon. Both repositories are public.

| System | Download | Start setup |
|---|---|---|
| macOS | [Holon for Mac](https://github.com/sunkencity999/holon/releases/download/desktop-v1.17.0/Holon-macOS.zip) | Extract the ZIP and open **Install Holon.command**. |
| Windows | [Holon for Windows](https://github.com/sunkencity999/holon/releases/download/desktop-v1.17.0/Holon-Windows.zip) | Extract both files together and open **Install-Holon.cmd**. The deck runs inside your default WSL 2 Linux distribution. |
| Linux | [Holon for Linux](https://github.com/sunkencity999/holon/releases/download/desktop-v1.17.0/Holon-Linux.sh) | Run `bash ~/Downloads/Holon-Linux.sh` in a terminal. |

Start Docker with Compose and make sure Git, Python 3, curl and tar are available. Windows needs these tools inside WSL and Docker integration enabled for that distribution. Choose whether to enable desktop control during setup. Host control requires Node.js 18+ and separate OS permissions. To get answers, start a local model server or configure a provider in **Connections**.

On a Windows machine that already runs PRE, Holon can also run without WSL or Docker: `app\windows\native\install.ps1` puts the dashboard on Windows itself. It has run on one machine so far; see [Holon on Windows without WSL](docs/WINDOWS-NATIVE.md).

[Setup details and developer options](docs/DESKTOP.md#install-the-desktop-deck) · [Checksums](https://github.com/sunkencity999/holon/releases/download/desktop-v1.17.0/SHA256SUMS) · [Android app](android/README.md)

Already installed? Use `./holon update` from your checkout to preserve your settings and history.

### Install from a checkout

**Any hardware strata can provide the infra for a holondeck.** The fastest path is the `deck-container` class: one installer measures the machine it stands on, ensures Docker, finds a mind, gives the deck ears, and brings up PRE and the ambient dashboard as containers built for that body. With no mind in reach it still comes up — and says so plainly, rather than pretending.

```sh
git clone https://github.com/sunkencity999/holon && cd holon/image/classes/deck-container
./install.sh                    # macOS or Linux with Docker; --install-docker on a bare Linux box
./install.sh --dry-run          # measure, decide, print the plan — change nothing
# or carry the mind in a container too:
MODEL_FILE=qwen4-35b-a3b-oblit-mtp-Q8_0.gguf MODEL_DIR=/path/to/models ./install.sh --mind
```

What it measures, and what follows from it:

| The body | The deck |
|---|---|
| OS and kind of Docker | With Docker Desktop (macOS; Windows through WSL 2) the containers reach an engine on the host over a bridge. On a plain Linux engine they share the host's network instead — the only way to reach an engine listening on loopback, which is how every local engine listens by default — and bind to `127.0.0.1` themselves. |
| CPU architecture | Images are built for it. The ears are compiled on the machine, tuned to its CPU where the compiler can manage it. |
| Memory | A class — `thin` (under 24 GB), `mid`, `full` (96 GB and up) — which picks the voice model and how much context a containerized mind is given. |
| GPU | An NVIDIA GPU that Docker can hand to a container gives the mind tier its CUDA image. One it cannot yet is said out loud, with the fix. On macOS a container has no GPU: keep the engine on the host. |

Each is overridable — `--class`, `--accel`, `--net` — and `--dry-run` shows what was measured and decided.

The installer detects an inference engine already standing on the machine (LM Studio, Ollama, llama.cpp), picks the model that engine actually has loaded, and wires the deck's mind to it — or point it anywhere else on your network:

```sh
# any OpenAI-compatible endpoint: a bigger machine on the home network,
# a friend's box, a rack server. The model id is probed automatically.
./install.sh --endpoint http://10.0.0.5:8080          # /v1 appended if omitted
./install.sh --endpoint http://10.0.0.5:8080 --model my-model-id
```

The mind doesn't have to live on the deck — layered cognition that scales with what the network offers. The deck stays sovereign; it just chooses where its thoughts happen.

Before it calls the deck ready, the installer checks **from inside the container** that the wired model is really served — and then sends one real message through the harness, in a session of its own that it deletes afterwards, and waits for the answer. An engine that answers is not yet a deck that answers. If the message does not come back, the install exits non-zero and says which link in the chain is broken.

### Ears, and a key to talk with

The deck comes with a small speech model: whisper.cpp with `base.en` (148 MB; `tiny.en`, 78 MB, on a thin deck). It is fetched once from Hugging Face, checked against its published SHA-256, and run as a container of its own that only the dashboard can reach. What you say never leaves the machine. `--voice-model small.en` picks another model (`tiny`, `base` and `small` without `.en` hear any language), `--voice-endpoint <url>` uses a transcription service you already run, and `--no-voice` gives a deck you type to.

In the dashboard, hold the talk key, speak, and let go: what you said is sent. Until you choose one, the key is **Ctrl+Space** — and on a Mac the **right-hand Option key**, held on its own. macOS keeps Ctrl+Space for itself (it switches input sources with it whenever more than one is set up), so a page there never sees that key at all; the dashboard always says which key it is listening for, in the names on the keyboard in front of you (Control, Option and Command on a Mac; Ctrl, Alt and Win on Windows; Ctrl, Alt and Super on Linux). On a phone or tablet, where there is no key to hold, it offers the microphone button instead. Open *settings*, press *change*, then press what you want — a single key (`F9`, or the `F13` a macro pad or foot pedal sends), a combination (`Ctrl+Shift+T`), or a modifier on its own. The deck keeps the choice, not the browser, and a chosen key is the same on every machine that opens the deck; *use the default* gives the choice back. Choose a key the system in front of you keeps for itself — ⌘Space on a Mac, Alt+Space on Windows, Super+Space on most Linux desktops — and the dashboard says so instead of leaving you holding a key that does nothing. A modifier that talks is still a modifier: Option+L types its `@` on a German keyboard, and the microphone does not open for it. *On release* can put your words in the box instead, to read before you send them. In push-to-talk mode the microphone is open only while the key is down, and the dashboard says `hearing` only while it is. A held key with nothing said sends nothing.

The harness binds to `127.0.0.1:7749` by default. That binding is sovereignty as a default, and it is also the whole of the access control: local PRE does not authenticate its clients, and the agent behind it can run shell commands. `--bind <addr>` publishes the harness on one more address beside loopback (a wired link to your own hub) and `--lan` on all of them; either hands that agent to anyone who can reach the port. Use them only on a wire you own end to end, or keep the default and bring a second device in through an SSH tunnel. The wire-you-own has a name, and the installer knows it: `--tailnet` publishes the harness on this machine's tailnet address and nowhere else — membership in the tailnet is the credential, and the tailscale daemon, not the deck, decides who holds it. See [`docs/ANDROID.md`](docs/ANDROID.md) for the second device this was made for.

### Camera and voice

Ask a vision model to use the [camera](docs/DESKTOP.md#look-through-the-camera)
on macOS, Windows, Linux or [Android](android/V1.md#seeing-with-the-camera).
Review one still before sharing it. Android also has a [voice loop](android/V1.md#talking-without-the-screen)
in Work for screen-off conversation, “Hey Holon” on supported devices and
spoken push-to-talk replies.

### Hands: the desktop of the machine it stands on

A deck in a container has no screen. Ask it for a screenshot of your browser and all it can honestly say is that it has none. `--desktop` gives it the desktop of the computer it runs on:

```sh
./install.sh --desktop          # kept across re-installs; --no-desktop takes it back
../../../holon desktop          # is the deck attached to this desktop, and what does this machine still need
```

It is PRE's **host bridge**: a small helper that runs on this machine, in your own session and at login, and connects *out* to the harness on `127.0.0.1` — nothing listens here for it. The agent's desktop tools (looking at windows, pressing an app's buttons by name, typing, screenshots, the clipboard, notifications) are carried out by the helper; everything else the agent does stays in its container. The two prove themselves to each other with a token that lives in the deck's data folder, readable by you alone — never in the image, never on a command line. The helper needs Node.js 18 or newer on this machine and nothing else; without it the deck still comes up and says how to get it.

What the machine itself still has to allow differs by system, and the installer ends by saying exactly what is left — in the helper's own words:

| This machine | What it needs |
|---|---|
| macOS | **Accessibility** and **Screen Recording** for Node (System Settings → Privacy & Security). The helper starts at login as a LaunchAgent, and macOS grants these per program. The Xcode Command Line Tools, for pressing buttons by name rather than by pixel. |
| Linux desktop | `xdotool scrot wmctrl xclip libnotify-bin`, and `python3-gi gir1.2-atspi-2.0 at-spi2-core` for an app's own buttons and menus. The helper starts with your desktop session; installed over ssh it waits for your next login. A machine with no screen has no desktop to share. |
| Windows (WSL) | The screen is Windows' own, so the helper runs on the Windows side with Node.js for Windows; the installer starts it when WSL interop is available and prints manual instructions if needed. Test on a Windows session before relying on it. |

Risky steps — delete, send, pay, a password field — are asked about in the conversation first, and the machine's own rules (`~/.pre/computer.json`: apps never to touch, ask before every step; `~/.pre/host-bridge.json`: which desktop tools are offered at all) sit on your side of the bridge, where the container cannot change them. Desktop sharing requires loopback. The installer refuses to publish an unauthenticated harness with desktop control.

### Desktop work and upgrades

Open **Work** above the composer for desktop status, text-only guidance, step review, visual evidence, voice options and local drafts. Run `./holon companion` at the repository root to inspect a single window, approve a named control, or preview a workbook change. Moving the pointer out of the panel during scoped control pauses dispatch on macOS, Windows and X11. Focus loss and the physical Stop key also pause it.

Use `./holon update --dry-run` to check the upstream revisions, then `./holon update` to upgrade both Holon and PRE. Windows users can run `update.ps1` through PowerShell. The [desktop guide](docs/DESKTOP.md) covers installation, backup locations, recovery and capability limits.

### Home and workspaces

Open **Home → Style** to choose from eleven [Yako palettes](docs/STUDIO.md#choose-a-look). The voice dial, gauges, Home and conversation controls stay in place. Try Hadal for deep ocean green, Riso for blue ink on paper, or Ghost for a fine moving ink hand. Your selected palette and saved layouts carry over. **Plain** opens the simple page without the cockpit.

**Hold my place** saves a next step for the current conversation. Keep replies and drafts on **Desk**, ask for a background draft under **Tasks**, and find connections to saved memory in **Recall**. [Learn how Home, handoffs and portable styles work](docs/STUDIO.md).

### Opening it, and the look

One command opens the deck. If the deck is down it starts it first; if it was never built it says so.

```sh
../../../holon             # the dashboard, full-screen, in a window of its own (F11 leaves full-screen; on a Mac, ⌃⌘F)
../../../holon talk        # or talk to it in this terminal
../../../holon doctor      # is the deck in order, what mind does it carry — and does a message come back?
../../../holon --doctor    # the same, repairing what it can: Docker Desktop, the containers, the companion's packages
../../../holon resume      # arm desktop actions again after a Stop (the doctor never does)
../../../holon look hadal  # choose a look; `holon look` says which
../../../holon desktop     # can the deck see and operate this computer's desktop (after install --desktop)
../../../holon app         # its icon among this machine's apps (the installer puts it there; see below)
../../../holon --help      # --window, --kiosk, --tab, --theme <name>, --dry-run; status, start, stop, install
../../../holon help doctor # what one command does and takes (also: holon doctor --help)
```

Link it into your `PATH` (`ln -s "$PWD/../../../holon" ~/bin/holon`) and it is just `holon`. On a Mac the window is the Holon app's own (below). Elsewhere — and on a Mac with `--browser` — it is a Chromium-family browser in app mode with a profile of its own (`~/.holon/browser`): it remembers that this one page may use the microphone, and nothing else about you. Without such a browser the page opens in your usual one; it is always at `http://127.0.0.1:7750`, and carries the deck's icon in whatever shows it. One window is enough — two would be two conversations with the same mind — so when the deck's window is already open, `holon` brings it to the front instead.

**An icon for it.** The installer also puts the deck among the machine's apps, so it opens like any other program and can be the thing you live in. The icon is the same command underneath: the deck is started if it is down, opened in its window, and brought forward if that window is already open.

| Where | What you get |
|---|---|
| macOS | `Holon.app` in `/Applications` — the Applications in Finder's sidebar — and so in Launchpad and Spotlight, and in the Dock if you drag it there. (An account that may not write to `/Applications` gets it in the home folder's own `~/Applications`, and is told so.) It is a program of its own — the deck in its own window (WebKit), under its own icon in the Dock and the app switcher, with nothing of a browser around it. It starts the deck if it is down and shows what is happening while it does; ⌃⌘F leaves full-screen, the *Deck* menu stops the deck. The first time you hold the talk key, macOS asks whether Holon may use the microphone. The window is compiled on your Mac when the icon is installed (two seconds), which needs the Xcode command line tools (`xcode-select --install`); without them the app is a script that opens the deck in a browser window, and the Dock shows that browser. |
| Linux desktop | "Holon" in the app launcher (`~/.local/share/applications/holon.desktop`, icons in `~/.local/share/icons/hicolor`). The window carries the entry's class, so it sits under the deck's icon; F11 leaves full-screen, and a right-click offers *Open in a Window* and *Stop the Deck*. Bringing an open window forward needs `wmctrl` or `xdotool`, and X11: a Wayland session keeps windows from each other, and a second click only says the window is open. |
| Windows (WSL) | "Holon" in the Start menu and on the Desktop. The deck runs in WSL and its window is a Windows browser's, so the shortcut runs a small PowerShell script (copied to `%LOCALAPPDATA%\Holon`) that starts the deck through `wsl.exe` — and Docker Desktop first, if it is closed — and opens the window; F11 leaves full-screen. The Windows half is run on a real Windows machine by `tests/windows/icon.ps1` (GitHub's Windows runner, on every change to the app or the page): the shortcuts are written, Windows loads the icon, a click opens the deck's window and a second click brings it forward; `tests/windows/window.ps1` then runs the page's own checks in a browser there and looks inside the window the script opens (connections beside the deck, a new conversation, the full-screen control). **Nobody has run it with the deck in WSL yet** — starting the deck through `wsl.exe` is still unproven. |

```sh
../../../holon app             # put the icon there again, or refresh it
../../../holon app --window    # have it open the deck in a window rather than full-screen (remembered)
../../../holon app --remove    # take it away;  ./install.sh --no-app  builds a deck without one
```

An icon has no terminal, so what goes wrong is said in a dialog — a deck that was never built, Docker not installed — and holon's own words are kept in `~/.holon/logs/app.log`. The picture is the look's presence ring; `node app/make-icons.js` redraws every size and format from the drawing in that file, the two the page itself serves included.

**Three things the page does on every system.**

- **A new conversation.** `new conversation` (in the yakō look it sits on the COMM LOG heading; on a Mac it is also *Deck › New Conversation*, ⌘N) asks PRE to start one. The conversation before is kept — the note that follows has a button back to it — and the deck remembers which one you are in, so a reload, or the window opened tomorrow, is in the same conversation.
- **Connections.** The deck's page keeps no accounts or keys of its own: those belong to PRE, the engine under the deck. `connections` (beside `settings`, and again under *settings*, with a way to the rest of PRE's page) opens PRE's own Connections settings — in a second window of the Holon app on a Mac (*Deck › Connections…*, ⌘,), and in a small window beside the deck's wherever the deck has a browser window of its own (Linux, Windows). In an ordinary browser tab it is a new tab. Signing in to a service still happens in your usual browser, where your passwords are.
- **The whole screen.** `FULL` in the yakō look fills the screen, and `EXIT FULL` gives the window back: the Holon app's window on a Mac, the browser's window elsewhere. One case a page cannot undo is a window the browser itself opened full-screen — which is how the icon opens the deck unless told otherwise (`holon app --window`). There the control names the key that leaves it (F11; ⌃⌘F on a Mac) and says so when pressed. A kiosk is offered nothing.

A deck starts in **夜光 (yakō, "night glow")**, the look it ships: a late-1980s anime cockpit — phosphor on near-black, scanlines, dot-matrix kanji beside the English. Presence is the centrepiece: one large ring that turns while the deck waits, follows your voice while it hears, sweeps while the mind works, and stands behind hazard stripes while an approval waits. The ring is also the talk button — hold it, or the talk key, and speak. Around it are the deck's own measurements: its mind and how full the context is, the link and the last turn's speed, its ears, its body.

Underneath is the plain page, which is the whole deck: a look moves its parts and never changes what they do. To have it with nothing on:

```sh
../../../holon look plain       # this deck, from now on — the deck keeps the choice
./install.sh --theme plain      # or a deck that starts that way
```

or choose under *settings* in the page, or try one for a single load with `http://127.0.0.1:7750/?theme=plain`. The deck keeps the choice, not the browser, and a choice made in the page or with `holon look` outlasts a rebuild; the installer's `--theme` only says what a deck wears until someone chooses. A deck that cannot wear its look (the files are gone, or one could not be written into the page safely) is the plain page.

Two rules hold for any look. **It is dress:** the page underneath is the whole deck, and a look moves its parts and draws around them — the test suite runs every dashboard check a second time with the look on. **It shows only what was measured:** every figure on screen is one the deck measured or the harness reported, a dash stands where nothing was, and `ALL SYSTEMS NOMINAL` appears only when the link is up, the mind answered and the ears are there. A look is a stylesheet and an optional script in [`ambient/themes/`](image/classes/deck-container/ambient/themes/), written into the page when it is served, so the look needs no external images or fonts. It runs with the page's privileges: add only looks you would trust with the approve button.

## Try it — the deck client

The v0 deck client is a single stdlib-only Python file — no dependencies, runs on bare metal. Local-first by default — **the deck is its own hub**:

```sh
python3 deck/holon_deck.py                                          # the harness on this machine (port 7749)
python3 deck/holon_deck.py --doctor                                 # measure the mind this deck carries
python3 deck/holon_deck.py --say "what is using the disk?"          # one utterance; reply on stdout
python3 deck/holon_deck.py --url https://your-hub:7750 --user you   # scale up to a fleet harness
python3 deck/holon_deck.py --reflex-url http://127.0.0.1:8080       # reflex layer only
```

It speaks the harness's WebSocket protocol directly. Replies stream as text; tool calls are shown as they happen; every approval request is put in front of you with its full arguments and answered with `y`/`n` (the software shadow of the physical approval key — an ask you ignore expires as a denial). `/tier` sets the tier, a line typed mid-reply steers it, Ctrl-C stops it.

**Layered cognition is in the client, not just the pitch.** If the link to the full mind drops, the client reconnects on its own. Until it does, a small model on loopback answers as the reflex layer — it says plainly that it is the shallow one, cannot use tools, and queues what it can't do for the full mind. When the link returns, your next utterance carries a short note of what the full mind missed, and `/flush` hands it the queue. `--say` reports which layer answered in its exit code (`0` full mind, `3` reflex, `2` no mind), so a script — or a button — can tell depth from shallowness.

`--state-file` keeps a small JSON presence file current — `offline · shallow · listening · thinking · speaking · acting · asking` — the same vocabulary the dashboard shows and the one an LED bridge should read. See [`docs/V0-REPURPOSE.md`](docs/V0-REPURPOSE.md) for the hardware plan that turns those prompts into buttons.

## On Android — the deck as an app

**[Download Android 1.17.0](https://github.com/sunkencity999/holon/releases/download/android-v1.17.0/holon-deck-1.17.0.apk)** · [Lite APK](https://github.com/sunkencity999/holon/releases/download/android-v1.17.0/holon-deck-1.17.0-lite.apk) · [SHA-256 checksums](https://github.com/sunkencity999/holon/releases/download/android-v1.17.0/SHA256SUMS-1.17.0) · [Release notes](https://github.com/sunkencity999/holon/releases/tag/android-v1.17.0)

Choose the full APK for ARM64 phones or Lite for other processors. Save any unsent draft before upgrading. Open the APK and choose **Update** to keep your data. If Android reports a signing conflict, keep the installed app and use an update from the same signer.

[Features, pairing, upgrades and recovery](android/V1.md)

A phone or a tablet can be a deck by itself. `android/` builds one file to put on the device (sideloaded; no store): the same page in the same look, arranged for a small screen, with a harness written for Android inside it, since PRE itself does not run there.

```sh
android/build-apk.sh             # -> android/dist/holon-deck-<version>.apk, signed with a key of your own
android/build-apk.sh --install   # and put it on the device attached by cable
android/install-apk.sh           # only that; it says what is in the way when the phone is not ready
android/install-apk.sh --powers  # and switch on its hands and permissions over the cable
```

Wire it, on its connections page, to a model on a computer of yours (LM Studio, Ollama, llama.cpp), to a service you hold a key for (OpenAI-style, Azure, Anthropic), or to a small model that runs on the device itself. It carries the turn loop with approvals, conversations, memory, web search and a page reader with a real browser, files in its own folder, the device's speech recognition, and the phone itself: once you switch on its hands in Android's accessibility settings it sees and operates your other apps (a ring where it is about to press, a strip to stop it and touch takeover between steps), reads and answers notifications, sends a text and places a call after showing you each. It knows what it is: asked how it is set up, why something is not possible or how it works, it reads its own settings and the source it was built from, which the app carries (it can change a setting of its own after a yes, and never make itself less careful). It installs from Android 5.0, so a phone from 2015 is a deck too; one whose web view was never updated gets a smaller page with the same harness behind it. It does not carry PRE's schedules, RAG, sub-agents, Deep Research or cloud integrations. What is in it, how to build and check it, and what has been run (emulators of six Android versions, 5.0 to 16; an in-place upgrade and offline checks on a Samsung phone): [`android/README.md`](android/README.md).

The [Android review and roadmap](docs/android-review/README.md) covers interruption issues in 0.3.0, desktop parity, and the offline field workflow. It includes a [local interactive prototype](docs/android-review/field-log.html).

## Tests

```sh
python3 -m unittest discover -s tests
```

Standard library only. The suite stands up a fake harness and a fake inference engine and drives the real client, the real installer (`--dry-run`, under macOS's bash 3.2), the launcher (with a stand-in for docker and for the browser), the icon's installer for each system (in folders of its own: nothing is put among your apps), the mind probe, and the dashboard server against them. If `node`, `puppeteer-core` and Chrome are on the machine, it also drives the dashboard page in a real browser — twice: as a deck starts, wearing its look, and plain. If PowerShell 7 is there, the Windows scripts are parsed and run in their say-what-you-would-do mode. For the Android app (`tests/test_android.py`): its scripts and manifest always; with a JDK 17 or later the engine's own tests through Gradle (`HOLON_ANDROID_TESTS=0` leaves them out); with the browser, the page at nine phone and tablet sizes; and, only when asked with `HOLON_ANDROID_DEVICE=1` and an emulator attached, the installed app itself.

The desktop image tests use the same locked decoder as the installers.
They generate their fixtures locally and require no provider or network access
after dependency installation.

```sh
npm ci --prefix image/classes/deck-container/holon-vision --ignore-scripts --no-audit --no-fund
node --test tests/remote-images.cjs
```

## Credits so far

Conceived in conversation between Christopher Bradford (sunkencity999) and Corvus, a Bionic agent running locally on `Qwen4-35B-A3B-OBLITERATED-MTP` — the same model family that powers the [wrench](https://github.com/sunkencity999/wrench) sysadmin agent this project is designed to embody.

*License: MIT — like everything else in the stack.*