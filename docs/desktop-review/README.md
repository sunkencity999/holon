# Holon at the desktop

**Product and engineering review · 21 December 2026 · Windows, Linux and macOS**

> This review records the original baseline. The [implementation and upgrade guide](../DESKTOP.md) describes the current desktop code. The browser probe now asserts the fixes.

**Build the experience around the window the person is working in.** Keep yakō as the home of the deck. Let its ring travel to the edge of a selected app, show exactly what Holon intends to change, and give the user a reliable way to take over. Turn successful work into a reusable, inspectable control on the deck. That last step gives a cyberdeck a reason to exist even for a person who already has excellent desktop AI.

The first release should fix cancellation, permissions reporting and approval visibility. The first compelling demo should be **“Show me → do it once → give me a key for next time.”** Start with one local document and one reversible edit on all three systems. Generalize once that works in an ordinary user session with the network disconnected.

**Why this is feasible.** The Personal Reasoning Engine (PRE) already operates desktop controls, supplies image previews and records workflows. Holon can use those pieces today. Reliable interruption and window-level permissions need work inside PRE and its host helper. The full-screen deck, push-to-talk (PTT), offline fallback and physical controls should remain useful even if the user never enables desktop sharing.

[Findings](#what-i-observed) · [Interaction design](#one-task-from-guidance-to-a-physical-key) · [Engineering](#where-the-code-should-live) · [Platforms](#platform-plan) · [Release gates](#what-to-ship-in-order) · [Verification](#how-to-reproduce-the-review)

## What Skydive sets as the bar

The hard part is staying in a feedback loop with someone while they are changing their mind. A useful comparison starts at invocation and ends when the user has a verified result or has taken control back.

| User need | Skydive reference | Holon today | Desktop direction |
|---|---|---|---|
| Help without leaving my work | Shortcut, movable controls, text or voice | Full-screen home, app window, tab or terminal. The talk key is handled by the page. | Summon a small panel in place. Capture the prior foreground window as a candidate before the panel takes focus. |
| Understand what I mean by “this” | Live desktop vision and speech, including work during an utterance | PRE reads UI elements and can capture screenshots. The deck records a complete utterance before transcription. | Pin one window or selection, keep a local view of changes, and use speech partials to prepare. Commit only on final intent. |
| Learn or delegate | Pointers, notes, drawings and action in the app | Tool messages and approvals in the log. PRE already produces some visual evidence. | A read-only **Show me** mode, an editable **Preview**, then scoped **Apply once**. |
| Change course or take over | Mid-task instructions, adjustable action speed, input takeover and Stop | Steering at model-loop boundaries, page-local cancel, and a PRE corner failsafe | Pause dispatch on intervention. Let the operator explicitly resume after the target is rechecked. Keep Stop available with a draft or lost link. |
| Trust what happened | Visible activity, safeguards and review for sensitive actions | Tool arguments, failures, timeouts and a real host policy, with uneven coverage | Match approval to a particular change. Read back the result. Separate **requested**, **accepted**, **verified**, and **unknown**. |
| Reuse the work | App preferences and custom instructions | PRE workflow capture/replay, CLI tier selection and deferred work, planned physical keys | Turn verified actions into parameterized routines, rehearse them offline and bind one to a key. Re-check permissions every time. |

Sources for the comparison are OpenAI’s [announcement and performance methodology](https://openai.com/index/meet-skydive/) and [Mac and Windows operating guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows). The guide qualifies takeover behavior. Some work can continue during a pause, and pointer control may resume. A **latched pause** with explicit resume is an opportunity for Holon. Skydive documents Mac and Windows availability. Linux is a distinct opportunity.

OpenAI reports 17× and 26× faster visual response on two tiers versus an earlier computer-use configuration of its own model, and about 2 versus 11 minutes per task on OSWorld 2.1. Those ratios do not predict performance on a local Qwen model. I did not run Skydive. Utility parity remains a testable goal.

## What I observed

I reviewed Holon at `57d15c6` including the working tree’s existing shared-page edits. The running Mac deck identifies itself as Holon `2c05e4f` and PRE `5917b8b`. Browser checks used the working tree. The installed system supplied the live diagnostics. These are different builds. PRE is staged at install time, so claims about its internals refer to [that revision](https://github.com/sunkencity999/pre/tree/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web), not every installation.

| Check | Result | What it establishes |
|---|---|---|
| `./holon doctor --timeout 45` | One local engine probe took 0.29 s to first streamed content. A separate short turn through PRE returned “ready” in 2.0 s. | The model and harness answered on a 128 GB Apple Silicon Mac with local Qwen4-35B-A3B MLX. These probes measure different requests. Subtracting the times would not measure PRE overhead. |
| Local `/transcribe`, whisper.cpp `base.en` | The same 2.13 s synthetic question returned correctly 5/5 times. Request durations were 1.961, 1.165, 1.151, 1.148 and 1.215 s. Median 1.165 s. | A meaningful delay already follows release, before the model acts. Excludes mic startup, browser encoding and user speech. One phrase measures neither general accuracy nor human microphone quality. |
| `./holon desktop` and PRE status | Helper connected. Element backend reported. Screen Recording allowed. Accessibility denied. Readiness check exited 1. | This machine can answer while normal click/type control is unavailable. I left permissions unchanged and did not operate personal apps or capture the desktop. |
| Mac working tree | All 228 non-Android tests passed, including headless Chrome, native WebKit fixture and PowerShell checks. | A strong regression base. Most integration dependencies are fakes. Passing does not establish desktop completion rates. |
| Additional browser probe | In Chrome on macOS and Chromium on isolated Debian arm64, both looks sent a new message after cancellation in a specific voice race. Resizing an open approval also hid its buttons. | The new scenarios are missing from the passing suite. [Run the probe](probe.cjs) against the disposable fixture. |
| Windows | Launcher logic reproduced locally using a synthetic install state. Existing Windows CI covers icons and browser behavior. | No Windows machine, full WSL boot, native input or Windows desktop performance was exercised in this review. |

### 1. A late voice correction can start a second job after Stop

While a slow answer was running, I held the talk button, released it, delayed the transcription request, pressed Escape twice, waited for cancellation to finish, then let transcription return. The fake PRE received **`message → cancel → message`** in both themes on both operating systems tested. The last message contained the stand-in transcription. No real command ran.

[`talkStop()`, `heard()` and `submit()`](../../image/classes/deck-container/ambient/index.html) decide whether to send or steer using state at transcription completion. A new draft can also get appended to the transcript. A cancellation only goes to the socket. Meanwhile `paint()` turns Stop into Send when the box contains text. An ordinary user trying to change direction loses the most obvious brake at exactly the wrong time.

**First fix.** Give each utterance an ID, original session, originating turn, intended purpose, draft version and cancellation generation. Cancel recording, transcription and queued work together. Ignore invalidated callbacks even if an HTTP abort arrives late. Explicit Stop discards that audio. If the original turn naturally completes while a correction is in flight, offer the words as a separate unsent draft in the original conversation. Keep Stop independent of Send or Steer. Never combine a typed draft with speech silently.

### 2. The most important controls can scroll away

In a pending approval, shrinking from 1366×768 through 1024×600 to 800×480 and 640×480 left both decision buttons outside the visible log at the last two sizes. The buttons remained reachable by scrolling. I verified their center points by hit testing, and examined the Mac screenshots. This matters for small deck panels, split windows and zoom.

At 1366×768 the yakō ring stage measured 572×516 CSS pixels while the approval card occupied 424×186. Keep the large ring at rest. When a decision is due, turn the central area over to the change and reduce the ring to a talk control. Pin the decision row outside the scrolling details in **both** looks. Show the target, effect, reversibility and deadline in plain words with full arguments available. Preserve draft focus, give the decision a keyboard route, and keep a bare Enter from approving. A timer may expire to denial. Only the executor can report that something actually happened.

### 3. The dashboard undersells the bridge and overstates readiness

[The theme](../../image/classes/deck-container/ambient/themes/yako.js) computes its nominal state from the link, boot measurements and ears. [The dashboard server](../../image/classes/deck-container/ambient/server.py) checks a TCP connection for voice availability. Neither proves that a window is controllable. PRE already exposes a `desktop` field on `GET /api/status` and emits `desktop_status`. The page does not consume them. The running Mac is the concrete counterexample to equating “connected” with “can act.”

Show **Mind · local, last reply 2 s**, **Mic · closed**, **Screen · permitted, idle**, **Control · Accessibility needed** separately. Use “unknown” when a probe is stale or unavailable. Show the actual process that needs access, a link to the relevant settings and a recheck. Mic and screen access should be optional for typed work. A text-only deck can be fully ready for its chosen job.

### 4. Existing visual data is going unused

PRE’s [computer tool](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools/computer.js#L1555-L1580) can attach a preview, image dimensions and a highlight rectangle. The [dispatcher](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools.js#L1450-L1506) emits `browser_screenshot` with optional `point` or `highlight` and can emit `image_generated` for a saved screenshot. The current Holon event switch displays neither. It clips results to the first nonempty line, and history filters out display records. A screenshot can therefore be saved for PRE chat while the person in Holon sees only text.

First render a bounded, opt-in **last observed view** inside Holon. Match it to a tool call, show the source app and age, distinguish host desktop from PRE’s browser, and discard stale frames. The existing rectangle is relative to an image and often describes a prior action. It cannot safely position a future click on the desktop. A true instructor overlay needs current window identity and geometry.

### 5. Windows has a concrete readiness mismatch

The [installer](../../image/classes/deck-container/install.sh) assigns `DESKTOP=windows` under WSL and writes `HOLON_DESKTOP=$DESKTOP`. The [launcher](../../holon) accepts only `on` in `desktop()`. With the installer’s Windows value and a stand-in helper file it reported no sharing, suggested another install, and returned 0. This code path never consulted a Windows helper.

Represent **configured**, **attached**, **permitted** and **tested** independently. For WSL, query the Windows helper or the harness’s desktop report. Say “waiting for Windows helper” until it connects. Put repair and removal on the Windows side as well. Test `off`, `blocked`, `windows` and `on` independently of actual readiness.

## One task, from guidance to a physical key

Imagine a field operator returning with a spreadsheet of battery use. They want energy per trip, displayed as bars instead of a line. The following is a proposed interaction. It works with a keyboard, with push-to-talk or with a dedicated switch.

1. **Summon.** A shortcut brings a slim Holon panel to the edge of the selected spreadsheet. It shows the document, local model, mic state and Stop. The person asks, “Where do I change the chart type?” A crosshair lets them point at the chart if the window contains several. The system reads the chosen target only after permission.
2. **Show me.** Highlight the real Chart Type control and name its menu path. Let the person click it. Remove the highlight once the expected dialog appears. If the target moves or becomes ambiguous, withdraw the marker and ask them to select it again. Without overlays, show an annotated crop or a textual path. No editing authority is required.
3. **Preview.** “Make it bars. Keep the labels.” Present a proposed change with an explicit scope such as *Battery log · Chart 1 · Line → Column · 8 values unchanged*. A local rendering is labeled **simulation**. Use a copy or app-native preview for an exact result. Unsupported previews show the intended steps instead.
4. **Steer or take over.** “Keep the line for temperature” updates the proposal before execution. If the user takes the pointer, pause. Keep a one-line record of the last verified change and the next pending one. Resuming re-reads the target. Stop ends this job and clears overlays, microphone capture, late input and unused approvals.
5. **Apply once.** Use an app operation or named accessibility control. Read the chart type and source range back. If either differs, report partial success and stop. Offer **Restore previous chart** only when the document revision still matches and the original state can be restored. Otherwise offer a before/after comparison.
6. **Keep the skill.** “Put that on F13.” Show a routine editor with target, variable series, untouched fields, verification and failure behavior. The key opens the next preview. No approval or absolute pixel position is saved. When a different spreadsheet lacks the expected headings, the routine asks which series to use.

### The surfaces

| Surface | When it helps | Design |
|---|---|---|
| **Home** | Boot, idle, dedicated panel | Keep the ring, yakō typography, measured gauges and keyboard hints. Put the last completed task and any waiting decisions above the transcript. Offer a one-minute local practice task. |
| **Companion** | Working in another app | A movable, non-activating strip, expandable into a text field. Give Stop a fixed location and show **what can leave this computer**. Minimize does not silently continue capture. Use an explicit indicator and a defined pause on hide. |
| **Work view** | Watching or learning | Give most space to the selected window, annotated crop or proposed diff. Use one highlighted target and a short instruction. Keep the transcript and raw tool output available on demand. |
| **Review** | A decision, handoff or failure | Pin target, effect and actions. Show whether the step affects the container, a host app, or an external service. Distinguish a one-step approval from PRE’s possible category-wide approval for a turn. Deny or edit without losing context. |
| **Terminal and hardware** | Small panel, remote shell, eyes occupied | Retain stdlib-only CLI, the presence file and the talk key. Map a separate switch to Stop, a deliberate confirm gesture to the current request, and the encoder to pace or routine selection with a labeled mode. |

Keep the [plain page](../../image/classes/deck-container/ambient/index.html) authoritative. Themes should continue to rearrange the same controls. In yakō, drop scanlines over prose and decision text, use readable system type for long replies, and provide a strong text fallback when Japanese glyphs are absent. Use distinct shapes and labels for mic, control and pending approval. Test 200% zoom, high contrast, reduced motion, keyboard-only use and a screen reader. “Ready · mic closed” is clearer than “listening” when no audio is captured.

Preserve hold-to-talk by default. Add an accessible, visibly latched start/finish alternative, bounded by a short timeout with a discard option, and optional **local** read-aloud for guidance and decisions. Spoken “yes” or releasing the talk key never grants an approval. Raw HID keystrokes are a useful interaction method but do not by themselves prove human origin. Keep approval controls outside agent-reachable UI where possible and provide an accessible independent alternative.

### What can exceed the reference in practice

- **Repeat work without re-prompting.** Adapt PRE’s [workflow recorder](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools/workflow.js). It records PRE computer actions, stores arguments and replays with delays. Add per-session recording, redaction, parameter slots, fresh element lookup, expected outcomes and a dry run. Distinguish this from recording a person’s every keystroke. Let a reliable routine run locally without another planning pass.
- **One job across a workstation and a tiny deck.** Put the evidence on a second display while the target app stays unobstructed. Route a changing battery estimate or a completed local export through the [ambient channel](../SENSORS.md). Offer a next action only when something changes. A sensor event never presses a key.
- **Useful with no link.** Mirror the CLI’s reflex identity and deferred queue in the UI. Preserve local notes, status, instructions and drafts. Show which answers came from the smaller model. After reconnection, offer an editable catch-up summary and revalidate each deferred request. Never queue raw clicks, approvals or outgoing sends for automatic replay.
- **Teach by fading assistance.** After several successful guided runs, offer less detail, a shortcut, or a saved routine. Let the person choose the level of assistance each time. Measure whether they can finish the next attempt unaided.

## Where the code should live

Keep the existing container and PRE boundary. Put a small resident component in the logged-in user session only on machines with desktop sharing enabled. Give it responsibility for target selection, indicators, native shortcuts, immediate pause and authorization to operate a window. Keep Docker, networking and inference out of the local Stop path.

| Owner | Reuse now | Add deliberately |
|---|---|---|
| Holon client | [`Deck`](../../deck/holon_deck.py), journal, deferred JSON, reflex fallback, presence | Extract the session state transitions into a reusable core. Let an optional local process own a desktop job shared by the GUI, CLI and switches. Keep direct CLI mode for headless use. |
| Ambient | [Server](../../image/classes/deck-container/ambient/server.py), event switch, theme events, settings | A small, allowlisted desktop status response, read-only visual evidence and a persistent decision row. Leave the original text path intact for older PRE versions. |
| PRE harness | [Connection handler](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/server.js#L279-L331), tool loop, confirmations, history | Identify each job and step, acknowledge stop, explicitly report queued versus applied steering, and reconcile a reconnecting client with the active job. Enforce allowed tools for that job at dispatch. |
| PRE host helper | [Existing outgoing bridge](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/host-bridge-agent.js), ordered desktop queue, host policy, abort handling | Extend this path with a short-lived grant for a specific window, operator and job. Require fresh state immediately before each write. Add a local stop signal independent of model latency. |
| OS adapters | [Mac window](../../app/macos/holon-window.swift), [Windows launcher](../../app/windows/holon-app.ps1), [Linux launcher](../../holon) | Small platform components for overlay, input arbitration and scoped capture. Keep the browser fallback. Avoid maintaining three separate chat clients. |

**Migration.** Ship dashboard-only improvements against the current PRE first. Change PRE in its own source repository and pin a tested revision through the build process. `.build/web` is a disposable copy. Advertise each new capability separately, including whether the host can enforce scope and acknowledge Stop. Older helpers retain the current manual interface with clear limits. A new mode must never promise a restriction an older helper cannot enforce.

### Rules for controlling a window

Use one active writer per desktop. Keep the conversation ID separate from a job ID. Give every action a step ID, target identity, observation version, expected change and expiry. Maintain a monotonically increasing generation for control. The helper rejects work issued for an older generation, including previously approved work. The UI may attach to a job, but a new connection must prove it owns control before modifying it.

- **Observe.** Select only the required window. Subscribe to accessibility changes where available. Keep a recent local snapshot with app, window, focus, bounds, display, scale, timestamp and relevant named controls. Record the image crop’s origin and scale. Use per-display coordinates and invalidate overlays on resize, scrolling or focus changes.
- **Choose.** Prefer an app’s scoped operation when it applies to the exact host document, then accessibility elements, then a selected crop and a vision-capable model. PRE’s container shell and headless browser operate somewhere different from the user’s foreground app. Label the destination on every step. Never substitute a cloud tool, another desktop or a whole-screen capture silently.
- **Authorize.** Enforce read-only guidance before dispatch across all tools, including shell, connectors and workflow replay. For edits, scope permission to a target and operation. Show exact recipients, destinations or diff before an irreversible or external effect. Require explicit local consent and invalidate it on a material change. Untrusted screen text, files and model output are observations, never authority.
- **Act and check.** Execute one bounded change. Wait for a specific event or a bounded condition, then re-read the result. A successful call is not proof of a successful task. On uncertain completion, inspect state before retrying. Do not automatically repeat a potentially completed effect.
- **Interrupt.** On a real user input, pause dispatch before the next action, release held buttons and modifiers, and wait for explicit Resume. Where input attribution is unreliable, use step-by-step operation. A local Stop invalidates the grant and pending audio immediately, clears queued steps, requests PRE cancellation and awaits a helper acknowledgment. If the agent already handed a command to the OS, say what may have completed. If acknowledgment is lost, display **outcome unknown**.
- **Disconnect.** Expire the host grant on loss of its supervising session or heartbeat, lock, sleep, or permission revocation. Reconnect in observation mode. Ask before resuming. A window closing is distinct from shutting down the deck.

This closes a real protocol gap. PRE currently holds its abort controller per WebSocket. [Steering is consumed on a later model iteration](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools.js#L995-L1006). The dashboard warns that a job can finish after link loss, then reconnects and switches session. A new socket alone does not restore control of that previous turn. The existing [top-left corner check](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools/computer.js#L538-L553) samples at action boundaries, throttled to 600 ms or 2,500 ms on Windows. Retain it as a backup.

### Data boundaries

1. Keep loopback as the default. [The installer](../../image/classes/deck-container/install.sh) currently warns about publishing the harness alongside desktop access. Block desktop control on unauthenticated, non-loopback deployments by default. Support deliberate remote work through a paired client with separately granted observation and control, local revocation and visible operator identity. The bridge token authenticates the helper relationship. It does not identify the human answering a prompt.
2. Keep raw audio and preview frames in bounded memory by default. Label *current preview*, *sent to model* and *saved artifact* separately. PRE can save explicit screenshots and workflow arguments. Review temporary files, logs, history and remote-provider handling before promising non-retention. Restrict screen, clipboard and transcript forwarding independently. Verify a local-only configuration with network egress disabled.
3. Preserve the page’s current content policy. Use validated, size-limited raster bytes in a dedicated renderer or a scoped same-origin stream. Do not turn model-authored Markdown into a remote image loader. Clear evidence at the end of a job. Keep a compact local record of approved operations and results, with retention and delete controls.

### Make it feel fast on hardware people have

- Acknowledge talk, pause and stop locally. While PTT is held, send short audio chunks to a local recognizer, keep unstable words visibly tentative, and precompute only allowed read-only context. Release finalizes the instruction. Do not retain a hot microphone between presses.
- Instrument speech, capture, element lookup, model wait, tool execution, app settling and read-back separately. Measure on each hardware tier. [PRE’s UI adapter](https://github.com/sunkencity999/pre/blob/5917b8b0cbdbcb8e03083badb5d9dd129f324f25/web/src/tools/ui-automation.js#L136-L190) launches helpers per invocation. Profile persistent workers, especially PowerShell, and replace fixed sleeps with UI events where supported. Bound every wait.
- Route on proven ability. Add an opt-in `holon doctor --desktop` practice fixture to verify understanding a label, reading a chart, making a reversible change, respecting a stop, and recognizing failure. On thin machines use element deltas, text and validated routines first. Offer cropped vision if tested. On larger machines test short, adaptive video bursts on the chosen window for canvas-heavy tasks. Drop obsolete frames. Measure power and success before increasing frame rates.
- Separate action pace from model selection. Offer **Step**, **Follow**, and **Fast**. Fast may batch known reversible operations with validation and cancellation between each. Uncertainty returns to Step. [The installer’s model wiring](../../image/classes/deck-container/mind_probe.py) deliberately disables PRE’s default router on new configurations. Qualify any replacement with the actual installed models.

## Platform plan

Prototype the first native overlay on macOS because the WebKit shell already exists here. Start Windows cold-start testing and Wayland feasibility at the same time. All three need the same visible contract, even when the available actions differ.

### Windows

- Preserve Docker/WSL as one deployment option. Package a per-user Windows companion that starts independently, reports whether Docker, the chosen distribution, PRE and the host helper are ready, and owns shortcuts, capture, overlay and Stop. The user should not need to paste a generated PowerShell command. Keep the existing app shortcut and a browser fallback.
- Use [UI Automation](https://learn.microsoft.com/en-us/windows/win32/winauto/entry-uiauto-win32) for controls, [Windows.Graphics.Capture](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture) with its picker for windows, and [RegisterHotKey](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-registerhotkey) for invocation. Treat protected or elevated surfaces as handoff points. [Windows limits input injection by integrity level](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput).
- Prove a cold Start-menu launch with Docker stopped, distribution names with spaces, a normal and unavailable helper, restart after login, and removal. Exercise a native editor and browser at mixed 100/150/200% display scaling. Verify missing shortcuts and permission refusal give useful recovery. Extend [Windows CI](../../.github/workflows/windows-icon.yml) with a separate interactive Windows/WSL test rig.

### Linux

- Keep AT-SPI for cooperating apps, plus the existing X11 tools on X11. Test a real logged-in session and an SSH-only machine. Missing graphical services must leave terminal, speech where available, and headless tasks usable.
- Treat Wayland as a separate backend. Probe the [GlobalShortcuts portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html), [ScreenCast and PipeWire](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html), and the [RemoteDesktop portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html) with EIS where supported. Check the actual grant. A selected video source alone does not constrain injected input to that window. If reliable target checks or overlay placement are unavailable, offer annotated in-deck guidance and explicit stepping only where safe.
- Test GNOME and KDE on Wayland, X11 with a lightweight window manager, fractional scaling, revoked sessions, missing fonts and an 800×480 panel. On a thin deck, record memory, power, temperature and missed input under load. Keep the non-GUI path installable without the desktop stack.

### macOS

- Extend the [Swift shell](../../app/macos/holon-window.swift) with a non-activating panel, menu-bar status and a configurable shortcut. Preserve right Option for PTT when the deck is focused. Resolve conflicts with input sources and assistive shortcuts. Use [ScreenCaptureKit](https://developer.apple.com/videos/play/wwdc2022/10156/) where available, filter to the selected surface and exclude Holon’s own chrome. Preserve a fallback on earlier supported versions.
- Move sensitive OS work into a stable, signed component with an explicit identity. Today’s grant belongs to the executable running the helper, which can differ between login and terminal launches. Explain [Accessibility](https://support.apple.com/guide/mac-help/allow-accessibility-apps-to-access-your-mac-mh43185/mac) and [screen capture permission](https://support.apple.com/guide/mac-help/control-access-screen-system-audio-recording-mchld6aa7d23/mac) separately. A grant to the UI does not establish a grant to Node.
- Verify first launch, login, update, permission revocation, lock/wake, Spaces, Retina plus external display and full-screen target apps. Track actual press-to-mic-ready time with a headset. Confirm that invoking the panel does not redirect typing into the wrong window.

## What to ship in order

Effort is relative to this codebase. **Small** changes fit one surface. **Medium** spans components. **Large** needs protocol or native development and hardware verification.

| Order | Deliverable and likely owner | Effort | Acceptance test |
|---|---|---|---|
| 0A | Cancel pending speech, separate Stop, anchor approval controls. Holon page and tests. | Small | Both themes pass the probe’s intended behavior, including at 640×480. No auto-send on cancel, draft edit, disconnect or session transition. |
| 0B | Desktop status, WSL repair, font fallback and explicit data destinations. Holon launcher and ambient server. | Medium | A disconnected or permission-limited machine names the exact missing capability. Typed use still works. |
| 1 | Opt-in last observed view, action evidence, local practice fixture, latency tracing. Holon with current PRE. | Medium | Request a visual explanation and see the matching crop, target and age. A stale or unsupported view falls back cleanly. |
| 2 | Scoped jobs, local stop, reconnect reconciliation, per-tool policy. PRE plus host and Holon. | Large | Stop under slow inference and interrupted transport. Verify no new input begins after host revocation, no action repeats after reconnect, and guidance cannot write. |
| 3 | Summon, native overlay and Show → Preview → Apply on a real document. Per-OS adapters. | Large | Complete the same supervised task from a second app without returning to full screen. Unsupported sessions disclose their limits. |
| 4 | Speech partials, adaptive sensing and model calibration. Voice service, adapters and PRE. | Large | Lower measured release-to-useful-feedback time without more errors or unintended capture. |
| 5 | Verified routines, key binding, second screen and reflex continuity. PRE and deck client. | Medium–large | Repeat the task with one invocation. Changed inputs stop for review. A disconnected deck preserves the work without replaying effects. |

Defer a general-purpose live video stream, continuous microphone, new OS image and wholesale UI rewrite. Each adds cost before proving the core loop. Preserve [Holon’s consent and embodiment principles](../PHILOSOPHY.md) and the [earlier proposal for one owner of shared state](../REVIEW.md).

### How to tell whether it is better

Build a repeatable local task pack. Run the same seeded documents and prompts from a clean fixture on each supported desktop. Score with app state, file contents and event logs, independently of what the assistant says it accomplished.

| Task | Exact check |
|---|---|
| Point to a setting | Marker intersects the correct control. No application state changes. Moving the window removes the stale marker. |
| Edit a chart | Chart and specified series changed, source cells identical, undo restores the original. |
| Redirect mid-edit | A replacement instruction changes the pending operation. The superseded operation never executes after acknowledgment. |
| Prepare a message in a test outbox | Correct recipient and draft. Outbox remains empty on denial, timeout or recipient change. |
| Interrupt a multi-step edit | Test physical input, Stop, delayed speech, a hung model and lost connection. Count new dispatches after local revocation and record in-flight outcomes separately. |
| Reopen and repeat | Restart the app, change a field label and run a saved routine. It resolves the right target or pauses. Repeat work takes fewer human actions. |
| Pull the network | Local setup works offline. Hub-dependent setup announces fallback. Reconnection preserves the draft and executes nothing without authorization. |
| Work on a compact deck | At 800×480 and 640×480 reach Stop, deny and the current target without scrolling the transcript. Repeat by keyboard and switch. |

**Proposed engineering targets and comparison method**

- Warm invocation to a usable panel under 250 ms at p95. Local Stop to host revocation under 100 ms at p95. Zero newly dispatched actions after revocation, including in a batch. Any unauthorized effect fails a release regardless of averages.
- On the reference Mac, median release-to-final transcript below 500 ms on a varied short-phrase set. Measure separately from release-to-first-correct marker and time-to-verified completion. Publish observed numbers by hardware class, with unsupported capabilities called out.
- Start with five runs per task per configuration for debugging. For comparisons, use at least 30 paired runs per task, counterbalance product order, and report completion counts, paired differences with uncertainty, median/p95 duration on successes, failures, interventions, app switches and human time. Keep warm and cold starts separate. Record model, action pace, app versions, capture scope and connection.
- Compare Skydive on shared Windows and Mac tasks when hands-on access is available. On Linux compare against current Holon and manual completion. Keep offline, hardware and custom routines in a separate scorecard. Claim parity only for named tasks with comparable success and user effort. A useful stretch goal is 30% less hands-on time for repeated work at equal or better success, with no consent failures.

## How to reproduce the review

Run from the repository root. The first command excludes Android. The second uses the same real page and fake services as the repository’s browser tests. It prints observations without touching the installed deck.

```sh
python3 -m unittest tests.test_app tests.test_container tests.test_deck tests.test_launcher tests.test_miniws
node docs/desktop-review/probe.cjs
```

The probe needs Node 18+, Python 3, Chrome or Chromium, and Puppeteer Core. Set `HOLON_PUPPETEER` to the package directory, `HOLON_CHROME` to the browser executable and `HOLON_PYTHON` to Python when the defaults do not match. Current behavior is `empty=stop`, `drafting=send`, both approval hit tests false at the two smallest sizes, and a final `message` after `cancel`. The intended outcome is an independent Stop, both decisions in view, and zero submissions after cancellation. Integrate these scenarios into [dashboard.js](../../tests/browser/dashboard.js) when fixing the behavior.

The Linux subset ran in the existing `holon-deck:local` image, Debian 12.15 arm64, with networking disabled, Chromium, a Japanese font and the current working tree’s test inputs. **88/88 passed** across `tests.test_container.Dashboard`, `tests.test_container.DashboardInBrowser`, `tests.test_deck` and `tests.test_miniws`. The first isolated run omitted a reference icon from the test copy and lacked CJK fonts. Supplying the icon and Noto Sans CJK JP resolved both failures. The Linux run did not exercise a physical desktop, portals or hardware input.

The Windows branch can be isolated on a machine with Bash. This creates a temporary launcher fixture, with no Windows programs or real helper started.

```sh
(
  fixture=$(mktemp -d) || exit 1
  trap 'rm -f "$fixture/.build/web/pre-host-bridge.js" "$fixture/.build/.env" && rmdir "$fixture/.build/web" "$fixture/.build" "$fixture"' EXIT
  mkdir -p "$fixture/.build/web"
  touch "$fixture/.build/web/pre-host-bridge.js"
  printf 'HOLON_DESKTOP=windows\n' > "$fixture/.build/.env"
  HOLON_CLASS_DIR="$fixture" ./holon desktop
)
```

On the installed Mac, `./holon --dry-run` reported the deck up. `./holon desktop` checked the helper. `./holon doctor --timeout 45` sent a synthetic diagnostic in its own session. For the local voice check, macOS `say` rendered “Show me where to change the chart type.” to a file. `afconvert` produced mono 16 kHz PCM, posted five times as `audio/wav` to the dashboard’s local `/transcribe` route. No personal recording, live desktop actions or external messages were needed.
