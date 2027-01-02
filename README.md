# Holon

**A cyberdeck that carries its own mind.**

Holon turns the computer or phone you own into an AI-first workspace. The agent is the interface. Talk to it, show it a window, ask it to operate an app and interrupt it if the plan changes. Run the model on this machine, on your home server or with a provider you choose.

[Download](#install-holon-and-pre) · [Try it](#your-first-task) · [Upgrade](#updating-an-existing-deck) · [Build](#for-builders)

[![Holon in Yako. System gauges on the left, the glowing push-to-talk dial in the center, and a conversation about a field laptop’s battery on the right.](docs/images/holon-yako.png)](docs/images/holon-yako.png)

*Holon 1.17 in 夜光 (Yako). The dial doubles as the talk button. Here the deck is ready with the mic closed. The conversation and readings are examples.*

## Why build a cyberdeck?

In 2018, [cyberdecks](https://github.com/sunkencity999/cyberdecks) documented hand-built computers. We kept asking, **what would make you reach for a deck every morning when you already have a phone and a laptop?**

For us, it’s the relationship between **you, the agent and the work**. You decide what’s worth doing and what a good result looks like. The agent can remember a decision, notice a change and carry out a procedure you’ve refined together. When you return to the project, the deck can bring back both where you stopped and how you like the work done.

We call that **augmented intelligence**. A *holon* is both a whole and part of something larger. A phone can be a complete deck, use a larger model at home and pass work to a laptop. Each device keeps its own permissions.

**Embodiment** starts with the machine itself. Ask Holon [how it hears you](docs/DESKTOP.md#inspect-holon-from-inside-a-conversation) and it can inspect its own software and connections. You should be able to tell when it’s listening, thinking, acting or waiting for you. That’s why the same dial and controls anchor all [eleven Yako palettes](docs/STUDIO.md#choose-a-look).

Our goal is for the deck to be where you spend your computing day. Today Holon runs on top of macOS, Windows, Linux and Android. A [bootable image](docs/IMAGE-PIPELINE.md) and [physical talk and approval keys](docs/V0-REPURPOSE.md) are longer-term projects.

## Install Holon and PRE

**New in 1.21.2** · [StackChan setup](docs/STACKCHAN.md) accepts robots that still run M5Stack’s `stack-chan` 1.2 software and keeps their stored settings. The [native Windows preview](docs/WINDOWS-NATIVE.md) gains `holon body`.

**System controls · 1.21.1** · [Direct system controls](docs/NATIVE-INTELLIGENCE.md#desktop-system-controls) add display brightness and speaker mute on supported desktops. Android can adjust screen, rotation and feedback settings with your permission.

[Native Intelligence](docs/NATIVE-INTELLIGENCE.md) gives direct device tools priority, shows how actions were verified and adds StackChan voice profiles. Open **Home → Native actions** to see the capabilities of the machine you’re using.

**Chat history · 1.20.1** · Open [Chat → History](docs/STUDIO.md#chat-history) to find, read, resume or delete an earlier conversation on this deck.

[Embodiment](docs/STACKCHAN.md) gives Holon a physical presence on a CoreS3 StackChan. Open **Home → StackChan** for setup, expressions, the wireless joystick, optional sensing and “Hi, ESP” conversations. Wake voice can check live public information and, with your permission, recall chats and memory aloud. [Living Deck](docs/LIVING-DECK.md) continues to work without a robot.

**Already have a deck?** [Update it in place](#updating-an-existing-deck) to keep your settings, history, memory and Learned Skills.

### Desktop

The desktop installer brings in the [Personal Reasoning Engine (PRE)](https://github.com/sunkencity999/pre) automatically. PRE runs the agent’s tools and manages conversation history and memory. Each release pins a [tested PRE revision](image/classes/deck-container/PRE_REVISION).

Start Docker with Compose and have Git, Python 3.8+, curl and tar available. On Windows, install those tools in your default WSL 2 distribution and enable Docker Desktop integration for it. The installer brings in PRE, the browser used for web reading, remote image decoding and Wrench. Mail uses the accounts already in your mail client.

| Download 1.21.2 | First install |
|---|---|
| [macOS](https://github.com/sunkencity999/holon/releases/download/desktop-v1.21.2/Holon-macOS.zip) | Extract the ZIP and open **Install Holon.command**. Xcode Command Line Tools enable the native window. |
| [Windows](https://github.com/sunkencity999/holon/releases/download/desktop-v1.21.2/Holon-Windows.zip) | Extract both files together and open **Install-Holon.cmd**. |
| [Linux](https://github.com/sunkencity999/holon/releases/download/desktop-v1.21.2/Holon-Linux.sh) | In the download folder, run `bash Holon-Linux.sh` as your regular user. |

The launcher creates `~/holon`. Open Holon from your apps or visit [the local dashboard](http://127.0.0.1:7750).

Open **Home → Mail & Body** and send the unchanged **Ask Holon about this device** draft. Holon takes a [fresh Wrench reading](docs/MAIL-AND-WRENCH.md) before the model answers, even in a long conversation. Edit the question to include earlier context. Large local prompts also get more startup time on desktop.

[Desktop guide](docs/DESKTOP.md#install-the-desktop-deck) · [Native Windows preview](docs/WINDOWS-NATIVE.md) · [Release notes](https://github.com/sunkencity999/holon/releases/tag/desktop-v1.21.2) · [SHA-256 checksums](https://github.com/sunkencity999/holon/releases/download/desktop-v1.21.2/SHA256SUMS)

### Android

Open the APK on your phone or tablet. Android carries the same dashboard and its own Kotlin engine. It works independently of a desktop or PRE.

- **[Full APK 1.21.1](https://github.com/sunkencity999/holon/releases/download/android-v1.21.1/holon-deck-1.21.1.apk)** for ARM64. The included local model runner needs Android 9 or newer and enough free memory.
- **[Lite APK 1.21.1](https://github.com/sunkencity999/holon/releases/download/android-v1.21.1/holon-deck-1.21.1-lite.apk)** for any processor. Connect to a model server for answers.

Android 1.21.1 adds [reviewed system controls](docs/NATIVE-INTELLIGENCE.md#android-system-controls) for brightness, screen timeout, rotation and touch feedback. Both APKs install on Android 5.0 or newer. Older WebViews get a simpler chat interface.

[Android setup](android/README.md#first-start) · [Features and recovery](android/V1.md) · [Release notes](https://github.com/sunkencity999/holon/releases/tag/android-v1.21.1) · [SHA-256 checksums](https://github.com/sunkencity999/holon/releases/download/android-v1.21.1/SHA256SUMS-1.21.1)

## Choose where the model runs

Holon is **local-first**. You can run a conversation entirely on your own hardware without a Holon account. Model weights are a separate download.

- **Already running a model?** Desktop setup looks for LM Studio, Ollama or llama.cpp. Use **Connections** to choose a model, point either deck at a server on your network or configure a hosted provider.
- **Want a model that fits?** [Settings → Smart Pull](docs/STUDIO.md#smart-pull) checks memory and disk space against a curated list of Hugging Face models. Choose **Download**, then **Test & switch**. Holon keeps your current connection until the candidate answers. Desktop Smart Pull needs the host helper and a local LM Studio or Ollama server.
- **Going offline?** Test your local model before you leave. [Ask reflex](docs/DESKTOP.md#voice-and-offline-work) on desktop and **Offline answer** on Android need a working local model. Without one you can still save drafts, read saved pages and use Practice.

Open [Home → Mind](docs/STUDIO.md#adaptive-cognition) to inspect the context window, see how much of an answer went to reasoning and compare performance by task. Some servers ignore reasoning controls. Holon labels estimates separately from reported usage.

## Your first task

No model yet? Open **Work → Practice** and preview, apply and undo a sample change. The exercise runs locally without control of your apps.

With a tool-capable model connected, choose **Step** in **Work** on desktop or beside **Ask** on Android. Type the request below or hold the dial to speak. The default talk key is **Right Option** on Mac and **Ctrl+Space** on Windows and Linux.

> Check the health of this machine. What can you measure about memory, storage and battery? Tell me which readings are missing. Suggest one next step and leave the system unchanged.

Review the `deck_health` call. On Android, look for phone storage and battery condition. On a Docker installation, the desktop helper supplies host readings. If the helper is disconnected, Holon can still report on the container. The health tool can suggest repairs but cannot perform them.

Save the next step with **Hold my place** in [Home](docs/STUDIO.md#return-to-a-project). Tomorrow, **Resume** brings it back for review. You decide when to send it.

## What changes when the agent is the interface?

### Work beside it

[Living Presence](docs/STUDIO.md#living-presence) lets you ask about something while it’s changing. Try *“Point to the page size control. Leave the document as it is.”*

- **Desktop** — In **PRE** or **Step**, open **Home → More → Living Presence → Choose a window**. A vision model can receive the first frame and changes for one turn, up to two minutes. The marker is an estimate and never clicks. Use the native picker on supported macOS 14+ builds or a browser that offers individual window sharing on localhost.
- **Android** — In **Ask**, open **Home → More → Living Presence → Follow app changes**. After an authorized Accessibility read, Holon follows changes to controls in one app window. This feed carries labels and states without screen pixels. Changing windows or taking over ends observation.

A single Chat request can take up to 60 rounds of work across several tools. You can change direction along the way. For example, hold the talk button or type *“Leave the file where it is. Just show me the folder.”* Holon can interrupt the current round and skip pending actions. **Stop** cancels remaining work. Anything already handed to another app may finish, so check the result before retrying.

### Give it eyes, ears and hands

| You want to… | What to use |
|---|---|
| Talk while your hands are busy | Choose **Show me** or **Step**, set mic release to **Send** and start hands-free in Living Presence. Enable [spoken replies](docs/STUDIO.md#voice) to hear answers. Android also has a separate [screen-off voice loop](android/V1.md#talking-without-the-screen) with optional “Hey Holon” filtering. |
| Show it a part on a workbench | Review one photo before sending it from [desktop](docs/DESKTOP.md#look-through-the-camera) or [Android](android/V1.md#seeing-with-the-camera). A vision model can also [inspect a diagram or compare up to three public images](docs/STUDIO.md#inspecting-web-images). |
| Operate the machine | Enable the optional [desktop helper](docs/DESKTOP.md#while-holon-operates-the-desktop) or [Android Accessibility service](android/README.md#what-the-deck-may-do-on-the-device). Use the [desktop companion](docs/DESKTOP.md#control-one-window) for control within one window. Wayland limits desktop control and takeover. |
| Find a file on a site you use | Use [Home → Web → Pilot](docs/STUDIO.md#pilot-and-recurring-workflows). For live sites, launch `./holon web` on desktop or use a supported Android WebView. Sign in yourself. Request a verified download and check that the file matches your goal. |
| Research without losing your place | [Holon Web](docs/STUDIO.md#holon-web) keeps tabs, annotations and offline copies. Compare selected passages or approve public pages for research. Ask to see a clip and the [CRT viewer](docs/STUDIO.md#media-in-chat) can load it inline. Video waits for Play. |

### Ask about the machine and prepare a message

**Home → Mail & Body** adds two independent, opt-in controls for the current workspace. Try “Check storage on this machine. If it’s running low, draft an email to support explaining what changed.” A one-time reading stays out of the baseline. With scheduled readings enabled, Heartbeat can use Wrench to distinguish a persistent change from a single sample.

Holon is the agent for Wrench. Measurements and forecasts run locally. When you ask Holon to interpret them, it uses the active Chat model. Changing models in Connections also changes who interprets the next report.

Mail starts with a private preview in Chat. Review the account and recipients before opening a composer. Inbox access, sharing text with a model and sending are separate decisions. See [Mail clients, Wrench readings and release checks](docs/MAIL-AND-WRENCH.md) for platform limits and Thunderbird setup.

### Teach it how you work

Suppose you check a supplier’s manual every week. Save the current revision to **Desk**, leave a note about the part you care about and set a [page watch](docs/STUDIO.md#page-watches) on the public listing. When it changes, ask Holon to compare the revisions.

In [Learned Skills](docs/STUDIO.md#learned-skills), save that procedure with a stopping rule such as *“If two editions match, ask me which one.”* Specify what counts as proof, review the outcome and refine the steps. Use `/skill` to bring a procedure back into Chat.

With [Heartbeat](docs/STUDIO.md#heartbeat) enabled, turn on [Reflection](docs/STUDIO.md#reflection) for a space. It reviews patterns of tool use locally. After three verified runs and at least a 75% success rate, Holon can suggest the same approach on a similar task. Inspect the evidence, restore an earlier version or retire a pattern. Learning a procedure grants no new permissions.

### Come back to a deck that kept your place

**Home** brings together your checkpoints, decisions, [saved reading](docs/STUDIO.md#shelf) and [sources you follow](docs/STUDIO.md#social). **Recall** connects project notes with memory. Spaces have separate sheets and checkpoints but share long-term memory and model connections.

Opt into **Home → Heartbeat** for hourly system checks, suggested repairs and a morning review of recent work. Optional [curiosity threads](docs/STUDIO.md#standing-curiosity-threads) follow new evidence, projects people are building, hardware and model capabilities, changes to earlier findings and weaknesses in Holon’s own reasoning. Repeated identical findings stay in the report without another alert.

Moving from laptop to phone? [Device sync](docs/STUDIO.md#device-sync) lets you choose notes, memory excerpts, conversations or skills, transfer an encrypted copy and review it on arrival. It’s a manual exchange. Each deck keeps its original history, credentials and approvals.

### Let the deck notice changes

Open **Home → Living Deck**. Plot changes in the room and the machine, review what Holon learned overnight, or grant a Standing Order to watch an inbox. For example, drop a new Markdown file into a watched folder and have a summary ready when you return. Choose what can run, what reaches your model and when the deck should stay quiet. [Set up Living Deck](docs/LIVING-DECK.md).

## What you control

- **Show me** offers guidance without tools. Speaking to Holon never approves a pending action. **Step** asks before each top-level tool call. Read the arguments because a single command can do several things. Normal **PRE** (desktop) and **Ask** (Android) use their own permission rules. Sharing a window limits that observation feed only. Other tools have separate access. Use **Stop** in Holon or tap the working strip on Android to take over.
- **Your configured model** may receive prompts, selected context, images and tool results. Speech can use local recognition or a configured service. Web requests contact the sites involved. When Heartbeat is enabled, its morning review can send excerpts of recent memories and conversations to the configured model. If inference fails, Holon looks locally for unfinished work.
- **The standard desktop install** keeps the dashboard on `127.0.0.1:7750` and PRE on `127.0.0.1:7749`. Local PRE can run commands without a separate login. Keep it on loopback. A phone can connect to a model server on your private network while PRE stays private.

## Updating an existing deck

Save drafts and finish active tasks first. In-place updates retain settings, history, memory and Learned Skills.

**Desktop** — Start Docker and use the existing checkout. The updater needs a clean Git working tree and enough space for a backup. It follows the configured default branches for Holon and PRE, which can be ahead of a packaged release. Preview the revisions before upgrading.

```sh
./holon update --dry-run
./holon update
```

The updater backs up deck data under `image/classes/deck-container/data/upgrades/`. Protect these copies like the live installation. Reopen Holon afterward. On macOS, quit with **⌘Q** and reopen from Applications. Windows users can run the commands in WSL or use [`update.ps1`](update.ps1). See [pinning revisions, backup locations and recovery](docs/DESKTOP.md#update-holon-and-pre).

**Android** — Open the new APK and choose **Update**. If Android reports a signature mismatch, keep the existing app installed. Uninstalling erases private data. Check the [signing certificate](android/V1.md) and [recovery options](android/V1.md#recovery-and-testing).

## For builders

[StackChan with PRE Buddy](docs/STACKCHAN.md) gives Holon a physical face, a voice and opt-in senses. Open **Home → StackChan** on macOS, Windows, Linux or Android to connect, tune the character, check the joystick and manage permissions. A new robot needs your approval before desktop setup writes firmware. Known robots reconnect without reflashing.

For 1.17.0, we tested in-place upgrades on macOS and two Android phones. The [desktop checks](https://github.com/sunkencity999/holon/actions/runs/52689825804) cover the PRE integration on macOS, Windows and Linux. The [Android checks](https://github.com/sunkencity999/holon/actions/runs/52689825760) include Android 5 and 16 emulators. Live app control still depends on the target app and the permissions on your machine.

The [shared dashboard](image/classes/deck-container/ambient/) is the face of the deck. On desktop the [installer](image/classes/deck-container/install.sh) stages PRE and [integrates Holon](image/classes/deck-container/integrate.py) into that copy. On Android the [Kotlin engine](android/engine/src/main/kotlin/holon/engine/) runs the conversation and tool loop. The [Android app](android/app/src/main/kotlin/org/holon/deck/) connects it to the phone. [Compare the two runtimes](android/README.md#what-it-carries-of-pre-and-what-it-does-not).

<details>
<summary>Install from source and check the desktop deck</summary>

Use a fresh checkout on macOS, Linux or inside WSL. The desktop prerequisites above apply. These commands select the same Holon revision as the desktop release.

```sh
git clone https://github.com/sunkencity999/holon.git
cd holon
git checkout -b release-1.21.2 desktop-v1.21.2
./holon install --check
./holon install --dry-run
./holon install
./holon
```

Use `./holon install --help` for a network model (`--endpoint`), a local GGUF (`--mind`), speech input and optional spoken replies (`--mouth`). The optional host helper (`--desktop`) needs Node.js 18.15+ and OS permissions.

Run `./holon install --check` to [check prerequisites](docs/DESKTOP.md#check-before-installing). Add `--with-web` to the install command to prepare Holon Web at installation time. Holon Web setup needs Node.js 22.12+ with npm. On Windows, install Node.js on the Windows side for both the helper and Holon Web.

| From the checkout | What it does |
|---|---|
| `./holon doctor` | Check the model and send a real test turn through PRE. |
| `./holon desktop` | Check host control and missing permissions. |
| `./holon resume` | Re-enable desktop actions after a latched Stop. |
| `./holon web` | Open a live browser alongside the deck. |
| `./holon companion` | Open window controls and workbook previews. |
| `./holon look hadal` | Change the palette. Use `yako` to return to the original, or `plain` for a simpler page. |
| `./holon talk` | Talk to PRE in a terminal. |
| `./holon --help` | See window, app, service and diagnostic commands. |

For a hardware build, the [standalone Python client](deck/holon_deck.py) speaks PRE’s WebSocket protocol using the standard library. Run `python3 deck/holon_deck.py --help`. Try `--state-file` for an external indicator or `--local-pre --reflex-url http://127.0.0.1:8080` with a small local fallback server. The fallback can answer without tools and queue work for PRE. Use `/flush` to hand it over when the link returns.

</details>

<details>
<summary>Build Android and run the tests</summary>

Follow the [Android build guide](android/README.md#build-it) for the SDK, JDK and signing setup. A build signed with your own key cannot update an app signed with the published release key. Use an emulator or a separate test device.

```sh
android/build-apk.sh
android/build-apk.sh --lite
```

Run the Python suite from the root. Browser, JVM and platform-specific tests depend on the tools installed. The separate image tests use local fixtures.

```sh
python3 -m unittest discover -s tests
(
  cd image/classes/deck-container/holon-vision
  npm ci --ignore-scripts
)
node --test tests/remote-images.cjs
```

[Desktop checks](docs/DESKTOP.md#verification) · [Android checks](android/README.md#check-it) · [Dashboard performance measurements](docs/PERFORMANCE.md) · [Continuous integration](https://github.com/sunkencity999/holon/actions)

</details>

## Origins

Christopher Bradford ([@sunkencity999](https://github.com/sunkencity999)) and Corvus, a Bionic agent running locally on `Qwen4-35B-A3B-OBLITERATED-MTP`, conceived Holon in conversation. The project draws on the physical craft of [cyberdecks](https://github.com/sunkencity999/cyberdecks) and the human approval model of [wrench](https://github.com/sunkencity999/wrench). The name comes from Arthur Koestler’s *The Ghost in the Machine*.

[Original philosophy](docs/PHILOSOPHY.md) · [Hardware sketches](docs/DIRECTION.md) · [Sensor design](docs/SENSORS.md) · [MIT license](LICENSE)
