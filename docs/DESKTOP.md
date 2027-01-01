# Holon desktop

The dashboard, terminal and optional desktop companion can run independently. These features target Windows with WSL, Linux and macOS. The Android app keeps its own runtime.

Open **Home → Style** to change the look of the deck. The [workspace guide](STUDIO.md) covers saved work, checkpoints, memory, handoffs and keyboard shortcuts.

## Install the desktop deck

1. Install Docker with Compose, Git, Python 3.8+, curl and tar. On Windows, [set up WSL 2](https://learn.microsoft.com/en-us/windows/wsl/install) and [enable Docker Desktop integration](https://docs.docker.com/desktop/features/wsl/) for your default Linux distribution. Use the Linux tools inside WSL. On Mac, the Xcode Command Line Tools allow the installer to build the native window.
2. Choose a [desktop download](../README.md#install-holon-and-pre). The browser saves a file. Open the launcher yourself, under your normal account. Review the [shell script](../install/start.sh) and [Windows wrapper](../install/Install-Holon.cmd) or compare the file with the release’s SHA256SUMS. OS security prompts may appear. If policy blocks downloaded scripts, use the checkout instructions instead.
3. The launcher creates `~/holon` (inside WSL on Windows), checks out the release commit, and calls `./holon install`. It stops if the destination or an existing Holon Compose project is present. To preview the install, run the downloaded Bash file with `--dry-run`. This uses a temporary Git checkout, removed on exit. To finish an interrupted installation, check the checkout and run `./holon install` there.
4. Enable desktop control only on a computer you want the agent to operate. It needs Node.js 18.15 or newer on the host, including Windows Node.js for WSL. Without it you can still use PRE inside the container. The installer can set up local voice recognition independently.
5. Open the Holon icon or visit [the local deck](http://127.0.0.1:7750). If you have no model running, open **Connections** to configure one.

### Check before installing

From this checkout, run `./holon install --check`. The check uses local tools and Docker, leaves the deck alone and works alongside an existing installation. Add `--desktop` or `--with-web` to require those prerequisites. A dry run serves a different purpose. It previews the configuration and can discover local model servers.

| Capability | Setup |
|---|---|
| Dashboard, PRE and its web reader | Start Docker with Compose. Provide Git, Python 3.8+, curl and tar. The build installs PRE packages, Chromium, fonts, the image decoder and Wrench's forecast code. |
| Microphone and speech | Speech input needs `sha256sum` or `shasum` to verify the model. Use `--no-voice` for a text-only install. Add `--mouth` for spoken replies. |
| Host control, Native Mail and Wrench | Choose `--desktop` to install the login helper. Review OS permissions. Open **Home → Mail & Body** to enable features per workspace. [Client setup and limits](MAIL-AND-WRENCH.md) cover Thunderbird pairing, Outlook and optional Linux tools. |
| Holon Web and companion | Choose `--with-web` for the extra download, or run `./holon companion --install` later without starting a window. Setup needs Node.js 22.12+ with npm. On macOS setup also checks Homebrew if a shell selects an older Node. |

The release scripts built from this checkout accept the same check. Run `bash "Install Holon.command" --check` on macOS, `Install-Holon.cmd --check` from Command Prompt on Windows, or `bash Holon-Linux.sh --check` on Linux. The check does not contact a model, test mail accounts or grant host access.

### Check the deck on first launch

The 1.13 setup guide includes **Awakening**. Check the model, context when reported, speech input, host control and Heartbeat. Use **Check again** after reconnecting a service. A configured address alone cannot establish reachability. Confirm the microphone by speaking and review the host's system permissions in Work. A service check takes no picture and records no audio.

The packaged interactive installer offers a separate local voice download for spoken replies. Choose **--mouth** to request it explicitly. The existing input setup remains available independently. Windows uses the same install script in WSL.

The [Reflection and changes guide](STUDIO.md#reflection) explains how to review PRE patterns, keep a previous version of a procedure and restore eligible local edits.

### How PRE is installed

The [installer](../image/classes/deck-container/install.sh) fetches the public [PRE repository](https://github.com/sunkencity999/pre) at [PRE_REVISION](../image/classes/deck-container/PRE_REVISION). It verifies the commit, stages the server from `web/`, and applies the Holon integration to the staged copy. Docker installs the runtime packages from PRE’s lockfile. The required `harness` service runs PRE and setup checks its health. Models and provider credentials are separate.

For PRE development, run `PRE_SRC="$HOME/pre" ./holon install` from a fresh Holon checkout to include local edits. The installer never searches neighboring folders for code. For an installed deck use `./holon update --pre-repo "$HOME/pre"` to deploy the last local PRE commit and remember that Git source. To return to published updates, run `./holon update --pre-repo https://github.com/sunkencity999/pre.git`. Updates refresh staged code. Restart clients that already loaded a module. For a different first-install Git source use `PRE_REPO` and optionally `PRE_REF` (branch, tag or commit).

## Start with the dashboard

Open **Work** above the composer. Check which machine answers, which permissions are missing, where words and audio go, and whether the installed PRE supports scoped jobs. A configured model endpoint may itself be a proxy. A connected bridge alone cannot prove an app will accept input.

| Mode | What happens when you send |
|---|---|
| PRE | PRE runs its usual tool loop and permissions. This is the default for compatibility. A category approval can last until the turn ends. |
| Show me | The provider receives a single text question with no tools or previous messages. PRE records the exchange. Select PRE again to use ordinary tools. |
| Step | Each top-level PRE tool waits for a decision. Read the arguments. One command, agent or workflow can do several things. |

The [integration script](../image/classes/deck-container/integrate.py) checks every required insertion point before writing. Standard setup and upgrades stop if the integration fails, before switching the running engine. A custom PRE source used for development can still fall back to plain PRE chat with a warning. A restricted draft stays unsent. The source checkout of PRE stays independent.

**Stop** stays above the composer as you type. Press Escape twice to discard speech, close pending decisions and request cancellation. A job runs until it is finished or you stop it: no time limit ends it. It loses its grant when its window disconnects. A decision expires in 60 seconds. Reconnecting asks for the interrupted job's status when available. Receipts are bounded and in memory. A revoked job can have effects already in flight. Inspect those effects before retrying.

For a one-minute practice run, open **Practice**, choose **Show me**, change Line to Column, preview, apply once and restore. The simulated chart stays in the page. **Last observation** opts in to displaying PRE images during a turn. A marker shows a reported element or click. Images are transient on this surface. PRE may store explicit screenshots and chat artifacts. **Response times** shows measured browser intervals.

## Interactive tables and HTML

In **PRE** or **Step**, ask a tool-capable model to “Use `data_view` to make a sortable equipment checklist. Give the radio 88% battery, the camera 35% and the lamp 24%. Mark anything below 40% for charging.”

Sort by selecting a column heading or type **Charge** to filter. **Expand** and **Restore** keep your current view. **Close** unloads the document. Reopening starts it from the original file.

For a custom interface, try “Build a self-contained interactive HTML calculator that estimates how long my battery will last as I change its capacity and power draw.” Choose **Run here** to start the HTML inside Chat. The deck puts generated content in a sandboxed frame. Its controls belong to the document, not to the deck. Keep secrets out of generated interfaces. External libraries, API requests, account access, popups and form submissions are unavailable there.

New tables open automatically during a live turn. Other HTML waits for a click. Reopening recent history restores cards without running the files, including tables from earlier versions. The viewer accepts local HTML artifacts up to 2 MiB. It requires the saved file.

## Reading pages built with JavaScript

Ask Holon which web reader is available. The `deck_inspect` tool reports the active engine and whether it can render JavaScript. PRE includes [StealthSiphon](https://github.com/sunkencity999/stealthsiphon) as a library. No second server or MCP registration is needed.

The agent can use `web_fetch` to read the main text, request a full listing with `full=true`, or focus on a section such as `#results` with `selector`. If a page loads text late, `render=true` requests a browser pass where available. This browser is separate from your normal browsing session. A sign-in, subscription or access restriction may still require your attention.

## While Holon operates the desktop

A chat turn can use up to 60 working rounds. The progress label shows the current round, so tools requested together share a number. Holon asks the model to verify the result as the budget runs low. If it uses all 60 rounds, it gets a final chance to report what worked and what remains, with tools disabled. Stop and takeover still interrupt the run.

The separate PRE MCP agent endpoint defaults to 15 iterations and accepts a requested limit of up to 60, including its final answer.

When a turn starts using this computer's desktop (the `computer` tool, a screenshot, opening or focusing an app), a thin violet border appears on every screen with a small **HOLON · WORKING** badge at the top of the main one. It stays until the reply is finished. Then the border turns green, the badge reads **HOLON · DONE** for a moment, and Holon's own window comes to the front, where the answer is. The Android app does the same with its strip.

- The indicator never takes the keyboard and lets every click through, so the agent's own clicks land where it aimed. It cannot be clicked.
- **Hold Esc for a second to stop.** The badge says so (**HOLON · WORKING · hold Esc to stop**) wherever the helper can hear the key: Windows, Linux on X, and macOS where it lets the helper ask. That sets the same Stop latch as the companion's Stop key; a tap of Esc does nothing, and the key still reaches the app that has the keyboard. Under Wayland the key cannot be heard and the badge does not offer it: use **Stop** in Holon or the companion.
- While the Stop latch is set the border is amber and the badge reads **HOLON · PAUSED · holon resume**. Every desktop tool is refused, with words that tell the model why, until `holon resume` (or Resume in the companion) arms it again. A turn that asks for the desktop while it is paused shows the same badge, so a paused desktop does not look like nothing happening.
- On Windows 10 2004 and later it is left out of screen captures, so the model does not see it. macOS is asked for the same and recent versions do not always honour it. Linux has no such switch, so there the indicator is taken off the screen while each desktop call runs (the model's pictures are taken inside those calls) and put back while the model thinks.
- Holon's window is found by what opened it: the Holon app on a Mac, otherwise the browser window `holon` opens with the deck's own profile. On Linux bringing it forward needs `wmctrl` or `xdotool` and an X session.
- When Holon's window cannot be brought forward (a deck open as a tab in your usual browser, a Wayland session), a system notification says **Holon is done** instead.
- Linux uses the GTK 3 and Cairo Python bindings on X or XWayland. On Debian, Ubuntu, Fedora and Arch, `holon install --desktop` offers to install missing packages through the system package manager. It also checks AT-SPI, notifications, mail handoff and window activation. On X11 it checks `xdotool`, `scrot` and `xclip`. Run `image/classes/deck-container/desktop-deps.sh` to see what’s missing and the proposed command. Declining installation leaves those features unavailable.
- A turn that ends without saying so (a crash, a lost connection) is taken to be over after two minutes without a desktop call, and the indicator leaves by itself ten seconds after its file stops being rewritten.

It runs where the desktop is: in PRE itself when PRE runs on this computer, in the host helper when PRE is in a container. Set `HOLON_PRESENCE=off` in that program's environment for neither the indicator nor the return, or `HOLON_PRESENCE=no-return` for the indicator alone. The state is one small file, `~/.holon/desktop-presence.json` (`working`, `paused`, `done` or `idle`, and when). [holon-presence.cjs](../image/classes/deck-container/holon-presence.cjs) writes it and starts the helper for this system, which is beside it.

## Inspect Holon from inside a conversation

In PRE or Step mode, ask **“Look into yourself. Trace how a voice
request reaches the model and comes back as an action on my screen.”**
Holon starts with the deck’s identity and component map. PRE provides
reasoning and tools. Its working directory covers only the engine.

The read-only `deck_inspect` tool has four ways to explore the installed build.

| Ask for | What Holon can examine |
|---|---|
| An overview | Build revisions, configured provider, operating environment, live speech and desktop status, and how requests move through the deck |
| A component | The selected source files for the dashboard, PRE engine, host bridge, companion, launcher or updater |
| A search | Literal matches across the source catalog, with file IDs and line numbers |
| An excerpt | Numbered lines from one catalog file, with a continuation line for longer files |

The catalog contains selected code and documentation packaged during installation.
It includes implementations for other systems. Their presence does not mean they
are running. The tool reads no live conversation, memory, key or settings files.
Returned excerpts enter the current conversation and can reach your model provider.
Show me stays text only. Standalone PRE installations keep their own identity.

## Check speech and desktop access

In PRE or Step, ask “Use deck_status to check speech and screen access.”
This reads the dashboard’s speech status and the desktop helper’s capabilities
without opening the microphone or capturing your screen. The speech endpoint
belongs to the dashboard. The PRE container can have no microphone, display
or speech URL of its own while both services work on your computer.

For a visual check, ask “Read the window on my screen without changing it.”
The agent can inspect available interface elements or request a screenshot.
A screenshot goes to the selected model, which needs vision support to read
the pixels. Live View previews stay in the dashboard. Show me is text only.
Desktop tools still respect the Stop latch, permissions and approvals.

## Look through the camera

Use the Holon dashboard on macOS, Windows or Linux with a vision-capable
model that supports tools. Ask “Use the camera to describe what’s on my desk.”
In PRE or Step mode, the camera tool opens a request for review. Show me is
text only. The browser or Mac app may ask for camera access the first time.

Choose **Open camera**, choose a camera if more than one appears, then
**Take photo**. Holon closes the live feed. You can **Retake**, **Decline**
or **Send photo**. Only the reviewed JPEG goes to the active model service,
for the next model request. The provider can retain it. The Holon tool
does not save the photo in PRE history or artifacts. The textual answer
can be saved. Closing the page, hiding it or stopping the turn discards
any unshared frame. This feature requires the updated PRE integration and
a local dashboard window with camera support. It works independently of
desktop control and screen recording.

## Voice and offline work

Holon.app uses the Mac input selected in **System Settings → Sound → Input**. Grant Holon microphone access when prompted. If the permission dialog interrupts the press, hold the microphone or Right Option again. Wait for **hearing**, speak and watch the **Mac microphone** meter. Release to finish. The recording stays in memory until release and is limited to one minute. The strip above the composer reports a silent input, a draft awaiting review or receipt by PRE.

If the meter stays flat, check the selected device, hardware mute switch and input level. Check **System Settings → Privacy & Security → Microphone → Holon**. Accessibility is for controlling other apps. **Work → Voice** also offers the browser recorder, with optional unprocessed input and tentative words. These microphone preferences stay on this device.

- Hold the talk key or microphone. Optional tentative words use a local speech service while held. The recognizer receives at most six seconds per preview and only one preview request at a time. Final recognition still uses the complete recording. Preview work can contend with final recognition on slow machines.
- **Speak replies aloud** (**Home → More → Voice**) reads each finished reply. Install the deck with `./holon install --mouth` for a voice made on this machine by Piper; see [Voice](STUDIO.md#voice). The talk key, Stop and Escape cut it short.
- **Start dictation** latches the microphone until Finish or the normal talk timeout. It always leaves a draft. Edits, losing focus, Stop, a session switch or a lost link invalidate pending audio. No spoken word grants permission. Read-aloud needs a voice the browser reports as local.
- **Save composer on this device** keeps text in this browser profile for the current session. Reopen the draft, edit it, and explicitly return it to an empty composer. Reconnection never sends it. Delete sensitive drafts when done. This storage is separate from the terminal's deferred queue.
- **Ask reflex** sends only the composer text to a configured local OpenAI-compatible endpoint. Ambient accepts a local loopback address, the Docker host alias or the bundled mind. Set `HOLON_REFLEX_URL` and optionally `HOLON_REFLEX_MODEL` for Compose to override the installed local engine. The companion uses a loopback endpoint independently, defaulting to port 1234.
- `./holon doctor --desktop` checks five synthetic text questions on the selected local model and reports answers and timing. This test cannot qualify vision or grant control.

## Use the companion from another application

Run `./holon companion` from the checkout, including in WSL. The first run installs the locked Electron dependencies with npm. Windows needs Windows Node.js with npm, WSL interop and a graphical session. Windows stages its native dependencies under the current user's local app data. Linux needs a logged-in graphical desktop. Headless users can continue to use `./holon talk`. The optional panel has no inbound network listener.

| Action | Default binding |
|---|---|
| Bring the floating panel to the pointer's display | Ctrl+Shift+Space or Command+Shift+Space. Set `HOLON_SUMMON` to change it. |
| Open the saved routine's preview | F13 |
| Pause the host helper and discard pending actions | F14 or Ctrl/Command+Shift+Escape |

These keys work with a keyboard or a switch that emits the corresponding key. A failed global registration is listed in the panel. The buttons remain available. **Second display** mirrors task status and ranges. Without a second monitor, move the extra window manually.

### Control one window

Open **Control a window → List windows**. Select a window and choose **Inspect controls**. This reads accessible control names and checks supported field values locally. It requires no screen capture. During selection, the integrated PRE helper pauses and earlier turns lose their desktop grant. Finish any PRE work before selecting a window. The normal PRE chat has its own wider permissions.

- **Windows** runs [UI Automation](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.automationelement) in Windows PowerShell. Elevated and protected windows may be unavailable.
- **macOS** uses Swift from the Xcode Command Line Tools and [Accessibility](https://developer.apple.com/documentation/applicationservices/axuielement). If refused, check System Settings → Privacy & Security → Accessibility for the application launching the helper. The PRE host helper and companion can have separate grants.
- **Linux** uses [AT-SPI](https://gnome.pages.gitlab.gnome.org/at-spi2-core/libatspi/class.Accessible.html). On Debian or Ubuntu install `python3-gi gir1.2-atspi-2.0 at-spi2-core`. Use a desktop session with accessibility enabled and a Python 3 installation that can import `gi`.

Choose a named control. To replace text, supply the full new value. **Preview action** works offline. **Suggest a control** sends the instruction and control labels to the configured loopback model. Labels can contain sensitive information. The model can nominate one index. It cannot supply the replacement text or approve the change.

Review the window, process, control and effect. **Apply once** checks the same window and accessibility objects again, including the supported field contents and toggle states. The native worker holds those values in memory until release. A changed snapshot, ambiguous label, missing permission or expired selection requires a fresh review. The scan is bounded to 900 nodes and 120 supported controls. Password controls reported by the OS are excluded. Custom canvases and controls without usable labels may need manual input.

Text replacements and toggles get a bounded read-back. Presses can send, purchase or delete immediately. Check the app before approving. A button press has no general postcondition, so the companion reports its outcome as unknown and releases the window. It never retries. The app can change other windows or external state in response. No selection can undo an operation the OS has accepted.

While inspecting, the panel checks pointer movement every 30 ms and again before dispatch. Movement outside the panel by at least five logical pixels from the starting position pauses locally. Focus changes, Stop, screen lock and sleep revoke pending actions. **Resume** requires a fresh selection. [Wayland lacks reliable global pointer coordinates](https://www.electronjs.org/docs/latest/api/screen), so it uses focus loss and explicit Stop. PRE's separate host computer tool compares settled cursor positions between calls and batch steps where it can read the pointer. Movement during synthetic input can be missed. The original corner failsafe remains available.

### Work with a saved chart

1. Use **Choose workbook** to pick a saved local `.xlsx` under 16 MiB with exactly one simple standard line or clustered column chart and local cell references. Save any open editor changes first. The companion works on the disk version. Stacked, combination, signed and macro-enabled files are outside this operation.
2. **Show me** presents the editor's chart menu path. The optional [Electron window picker](https://www.electronjs.org/docs/latest/api/session#sessetdisplaymediarequesthandlerhandler-opts) offers up to eight named windows. Choose one explicitly for a brief local view. Click the preview to mark a point. The marker clears on detected changes. Sharing expires after 15 seconds. The panel sends no frames to the model. Wayland uses in-panel instructions and disables window observation when a window-only source cannot be assured.
3. Type “Make it columns” and choose **Plan change** for a local model suggestion. Only a supported chart type can open a preview. Or choose **Preview copy** directly. The preview shows the output name, new type and source ranges. Focus loss, expiry, a changed file or Stop invalidates the preview. **Apply once** checks the original again, creates an exclusive sibling file, compares the chart references and every other workbook part, then reads the copy back. It never replaces an existing file. Chart-specific formatting can differ. Open the copy in the editor to check its appearance.
4. **Save verified routine** stores a content fingerprint and source chart type. Select the source again and press F13. A changed sheet or existing output requires review. **Trash verified copy** requires an unchanged output. **Forget** removes the saved routine. The original remains in place.

The local Stop latch lives in `~/.holon/desktop-gate.json` in the host user's account. It covers the integrated PRE host helper, including pending bridge calls. **Resume** allows a fresh turn. Older helpers cannot acknowledge it. Stop the PRE turn in the dashboard as well for container commands or remote tools. No action can retract an operation already handed to an external app.

## Update Holon and PRE

Run from the Holon checkout with Docker running and Python 3 installed. Finish active tasks first. Use a clean Git checkout with an existing Compose installation and enough space for a complete backup of both state directories. The update needs network access to both repositories and the image build dependencies.

```sh
./holon update --dry-run
./holon update
# Equivalent entry point on Linux, macOS or inside WSL
./update.sh
```

From Windows PowerShell, open the checkout in WSL or pass the distribution and Linux path explicitly.

```powershell
.\update.ps1 -Distro 'Ubuntu' -HolonPath '/home/me/holon' -DryRun
.\update.ps1 -Distro 'Ubuntu' -HolonPath '/home/me/holon'
```

The default targets are the current default branch heads on Holon's origin and the installed PRE source's origin. The deployed PRE web tree is refreshed independently of the developer's PRE checkout. Use `--pre-repo` for a moved or private origin. Use `--holon-ref` and `--pre-ref` to select explicit trusted revisions. PowerShell accepts `-PreRepo`, `-HolonRef` and `-PreRef`. Use a credential manager for private origins. Dry run fetches revisions and checks ancestry. It performs no build, service restart or data migration.

The updater refuses divergent histories, local Holon changes, changed service names or mounts, and published desktop control. It builds first, stops the previously running affected services, backs up their data, swaps generated code and restarts only those services. The existing `.env` stays in place. The upgraded startup keeps the PRE provider, router and context settings. Models, browser profiles, CLI memory, routines, token files and mounted data stay at their existing locations. Reopen clients after an upgrade to load the new page and companion.

On macOS the updater also refreshes an existing native Holon.app for this checkout. Save drafts, quit with **⌘Q** and reopen Holon from Applications. If upgrading from a version older than Desktop 1.0.2, run `./holon app` once after updating to build the new window. Reloading the page alone keeps the old executable.

### Recovery

Each upgrade prints a private directory under `image/classes/deck-container/data/upgrades/`. Protect it like the live installation. It can contain credentials, conversations, memory, history and settings. Keep enough space for both the archives and Docker's rollback images.

- `pre.tar` holds the PRE data mount. `holon.tar` holds dashboard state. `previous/` retains the old generated code and a copy of the original environment. `images.json` lists the rollback tags. A replaced native Mac app is archived as `previous/Holon.app.zip`.
- If startup fails, the updater attempts to restore the previous code and image tags. It does not overwrite live data with an older snapshot. A PRE version may have started a migration before failing, so an automatic code rollback cannot guarantee schema compatibility.
- For manual recovery, stop the deck and helper. Preserve a separate copy of the current data. Extract each archive into its own new empty directory with the original permissions and ownership. Inspect the contents before pointing `DATA_DIR` and `HOLON_STATE_DIR` in the backed-up environment at those restored directories. Use the matching previous build and image tags. Check the provider, conversation history and settings before resuming. Never run a volume purge as part of an update.

## Verification

```sh
python3 -m unittest tests.test_update tests.test_app tests.test_container tests.test_deck tests.test_launcher tests.test_miniws
node tests/desktop-jobs.cjs
node --test tests/presence.cjs
node docs/desktop-review/probe.cjs
(cd app/companion && npm ci && npm test)
```

The browser probe uses isolated fake audio and PRE. Test OS permissions, keyboard conflicts, window selection, capture revocation and secondary displays on each actual deployment before relying on them. The desktop CI workflow exercises Windows UI Automation with a disposable WinForms window, Linux AT-SPI with two GTK windows under Xvfb, and Swift type checking on macOS.

### Measure speech latency

Short, mono 16 kHz PCM recordings sent to the bundled recognizer use [whisper.cpp request parameters](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/examples/server/server.cpp) to size the encoder window to the full utterance plus trailing context. The fast path disables temperature retries. After an empty result with a signal or a repeated phrase, a final recording gets a second pass with the standard context. The retry can exceed 500 ms. Both passes apply the same no-speech filter. Set `HOLON_STT_FAST=0` in the installed Compose environment and recreate ambient to compare the default decoding behavior. The tradeoff can affect accuracy. Long dictation and external service configurations retain the standard request.

To repeat the measurement, prepare several short WAV files and a matching `.txt` reference for each, including an empty reference for silence. Start a separate local whisper.cpp test server. Set `CHROME` to the browser executable if needed. The test routes synthetic audio through the real recorder and dashboard with a disposable PRE fixture. It checks normalized transcripts and measures from pointer release to the draft’s next animation frame. Silence stays out of the latency distribution. Set `PARTIALS=1` for a separate test with tentative recognition enabled.

```sh
HOLON_PUPPETEER="$HOME/pre/web/node_modules/puppeteer-core" \
HOLON_TEST_STT_URL=http://127.0.0.1:8080/inference \
node tests/browser/voice-latency.cjs /path/to/fixtures/*.wav
```

### What was exercised during development

| Check | Observed result |
|---|---|
| macOS browser, both looks | Approve, Deny and Stop remained reachable at 1366×768, 1024×600, 800×480 and 640×480. Releasing a delayed transcript after Stop sent no second message. |
| Local speech | On an Apple silicon Mac with four Whisper CPU threads and base.en, eight synthetic English commands matched after punctuation and case normalization. Median 203.5 ms, slowest 288 ms. Silence produced an empty draft. The earlier full-context chart test took 1.32 seconds. These are fixture measurements, not a guarantee on live audio or other hardware. |
| Local model | All five text checks passed with a 256-token budget in one run. A shorter budget had produced incomplete answers. Model results vary. |
| Workbook | A generated eight-row workbook reopened independently as a column chart with unchanged values. Tests include prefixed XML, stale revisions, changed output, accidental repeats and proposal expiry. |
| PRE | Integration tested against `5917b8b` in a disposable copy. A network-isolated WebSocket test used a deterministic model stub with the actual PRE server and tool dispatcher. |
| Updates | Two disposable Git repositories, simulated health failure, an isolated Compose project with real Docker mounts, and a PowerShell argument test with distribution and directory names containing spaces. |

The Mac used for development denied Accessibility. The permission refusal and Swift build passed. A live Mac window edit, mixed display scales, secondary displays, external switches and physical pointer interruption still need interactive validation. The automated checks used synthetic audio and disposable windows. Remote control and arbitrary recorded workflows remain outside the desktop companion.
