# Holon desktop

The dashboard, terminal and optional desktop companion can run independently. These features target Windows with WSL, Linux and macOS. The Android app keeps its own runtime.

## Start with the dashboard

Open **Work** above the composer. Check which machine answers, which permissions are missing, where words and audio go, and whether the installed PRE supports scoped jobs. A configured model endpoint may itself be a proxy. A connected bridge alone cannot prove an app will accept input.

| Mode | What happens when you send |
|---|---|
| PRE | PRE runs its usual tool loop and permissions. This is the default for compatibility. A category approval can last until the turn ends. |
| Show me | The provider receives a single text question with no tools or previous messages. PRE records the exchange. Select PRE again to use ordinary tools. |
| Step | Each top-level PRE tool waits for a decision. Read the arguments. One command, agent or workflow can do several things. |

A server without the Holon protocol can run only the original PRE chat. A restricted draft stays unsent. The protocol runs inside the staged PRE web server. [The integration script](../image/classes/deck-container/integrate.py) checks every required insertion point before writing. If PRE changes those interfaces, installation reports the fallback. The source checkout of PRE stays independent.

**Stop** stays above the composer as you type. Press Escape twice to discard speech, close pending decisions and request cancellation. A job loses its grant on disconnect, after 15 seconds without a heartbeat or after 15 minutes total. A decision expires in 60 seconds. Reconnecting asks for the interrupted job's status when available. Receipts are bounded and in memory. A revoked job can have effects already in flight. Inspect those effects before retrying.

For a one-minute practice run, open **Practice**, choose **Show me**, change Line to Column, preview, apply once and restore. The simulated chart stays in the page. **Last observation** opts in to displaying PRE images during a turn. A marker shows a reported element or click. Images are transient on this surface. PRE may store explicit screenshots and chat artifacts. **Response times** shows measured browser intervals.

### Voice and offline work

- Hold the talk key or microphone. Optional tentative words use a local speech service while held. The recognizer receives at most six seconds per preview and only one preview request at a time. Final recognition still uses the complete recording. Preview work can contend with final recognition on slow machines.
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
| Pause the host helper and discard the workbook preview | F14 or Ctrl/Command+Shift+Escape |

These keys work with a keyboard or a switch that emits the corresponding key. A failed global registration is listed in the panel. The buttons remain available. **Second display** mirrors task status and ranges. Without a second monitor, move the extra window manually.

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

### Recovery

Each upgrade prints a private directory under `image/classes/deck-container/data/upgrades/`. Protect it like the live installation. It can contain credentials, conversations, memory, history and settings. Keep enough space for both the archives and Docker's rollback images.

- `pre.tar` holds the PRE data mount. `holon.tar` holds dashboard state. `previous/` retains the old generated code and a copy of the original environment. `images.json` lists the rollback tags.
- If startup fails, the updater attempts to restore the previous code and image tags. It does not overwrite live data with an older snapshot. A PRE version may have started a migration before failing, so an automatic code rollback cannot guarantee schema compatibility.
- For manual recovery, stop the deck and helper. Preserve a separate copy of the current data. Extract each archive into its own new empty directory with the original permissions and ownership. Inspect the contents before pointing `DATA_DIR` and `HOLON_STATE_DIR` in the backed-up environment at those restored directories. Use the matching previous build and image tags. Check the provider, conversation history and settings before resuming. Never run a volume purge as part of an update.

## Verification

```sh
python3 -m unittest tests.test_update tests.test_app tests.test_container tests.test_deck tests.test_launcher tests.test_miniws
node tests/desktop-jobs.cjs
node docs/desktop-review/probe.cjs
(cd app/companion && npm ci && npm test)
```

The browser probe uses isolated fake audio and PRE. Test OS permissions, keyboard conflicts, window selection, capture revocation and secondary displays on each actual deployment before relying on them. The native companion currently targets a single workbook transformation. It does not automate arbitrary editor windows or attach highlights to live accessibility controls.

### What was exercised during development

| Check | Observed result |
|---|---|
| macOS browser, both looks | Approve, Deny and Stop remained reachable at 1366×768, 1024×600, 800×480 and 640×480. Releasing a delayed transcript after Stop sent no second message. |
| Local speech | On one synthetic chart instruction, the tentative prefix appeared 2.68 seconds into the hold. The full local Whisper transcript matched the phrase 1.32 seconds after release. This single run missed the proposed 500 ms release target. |
| Local model | All five text checks passed with a 256-token budget in one run. A shorter budget had produced incomplete answers. Model results vary. |
| Workbook | A generated eight-row workbook reopened independently as a column chart with unchanged values. Tests include prefixed XML, stale revisions, changed output, accidental repeats and proposal expiry. |
| PRE | Integration tested against `5917b8b` in a disposable copy. A network-isolated WebSocket test used a deterministic model stub with the actual PRE server and tool dispatcher. |
| Updates | Two disposable Git repositories, simulated health failure, an isolated Compose project with real Docker mounts, and a PowerShell argument test with distribution and directory names containing spaces. |

Still to verify in interactive OS sessions are Windows cold startup, permissions and revocation, capture at mixed display scales, global shortcuts, multi-monitor behavior and real external switches. The Linux check used a headless container. No live screen or microphone was used for the new capture tests. The companion uses an explicitly selected file, manual markers and a short menu hint. General-purpose window-scoped command grants, automatic pointer takeover, paired remote control and arbitrary recorded workflows remain outside this implementation.
