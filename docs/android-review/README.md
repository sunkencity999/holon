# Holon on Android — a deck within reach

**Product and engineering review · 21 December 2026**

Android 0.3.0 · Desktop 1.0.3 · Proposed roadmap, phases 0–5

[Evidence](#what-i-tested) · [Parity](#the-parity-contract) · [Interaction](#one-job-in-the-field) · [Architecture](#how-to-build-it) · [Roadmap](#what-to-ship-in-order) · [Release tests](#how-to-decide-whether-it-works) · [Reproduce](#reproduce-the-review)

**Start by making Stop final. Then let someone point the phone at a real object, ask for help, check the change, and keep the result as a physical shortcut.** The phone should still work on a train, with the home computer asleep, and without granting access to other apps. When more compute or a desktop tool is useful, the person should be able to hand off just that part of the task to their own PRE.

The [interactive example](field-log.html) simulates checking a battery reading, editing it, verifying a copy and pinning a routine. The proposed field test adds real photo input, voice correction, airplane mode and handing off the result to a desktop for charting.

**Decision for the next build** · Ship the phase 0 fixes independently of new capabilities. Develop the task UI and job contract against a disposable practice fixture. Keep the Kotlin engine, the shared yakō and plain pages, the small page and the lite APK. Add native surfaces where Android owns the interaction. A UI rewrite, an always-on microphone and a Node server on the phone would all delay the first meaningful improvement.

| Phase | Result a person should see | Critical proof |
|---|---|---|
| 0 | Stop ends work and drafts survive interruptions | Zero new actions or messages after revocation |
| 1 | Practice and diagnose the deck offline | First useful task within a minute |
| 2 | Choose one app, one job and where it runs | No write from guidance, no inherited grant |
| 3 | Ask from another app and log a real reading | One verified copy, original intact |
| 4 | Talk quickly and keep working without a link | Under 500 ms warm p95 on qualified routes |
| 5 | Repeat with a key, then hand off to PRE | Fresh preview, no repeated effect after reconnect |

## What I tested

I reviewed [main at ffda4da](https://github.com/sunkencity999/holon/tree/ffda4da) against [the desktop release](https://github.com/sunkencity999/holon/releases/tag/desktop-v1.0.3) and [the implemented desktop behavior](../DESKTOP.md). The installed Android debug build identified its source as `e884e0682450`. The next commit updated documentation. All new measurements used isolated data and a stand-in model.

| Check | Evidence | Limits |
|---|---|---|
| Existing Android suite on macOS | 41 passed, 3 device tests skipped in this invocation. Includes a run of all 69 Kotlin tests and the two looks at phone and tablet sizes. | The device scripts are separate runs. |
| Android 5.0.2, API 21, WebView 37 | 34/34 basic app checks and 30/30 signed 0.2.0 → 0.3.0 upgrade checks passed. | Disposable ARM64 emulator. The upgrade reused the saved key, conversation, memory, file and settings. |
| Android 16, API 36, WebView 133 | 150/150 app checks across seven screen sizes, 54/54 control checks and 30/30 signed 0.2.0 → 0.3.0 upgrade checks passed on completed runs. | Disposable emulator with synthetic data. |
| Distribution | Android's signing tool verified both local 0.3.0 release APKs. All three load segments in the ARM64 model runner reported 16 KiB alignment. | No runtime test on a [16 KiB device](https://developer.android.com/guide/practices/page-sizes). The release list showed desktop downloads. CI publishes a temporary debug artifact. |
| New interruption tests | [Page and engine probe](probe.cjs) and [dispatch probe](DispatchProbe.java) expose failures below. | Desktop JVM, touch-enabled Chrome and a fake Android input adapter. No real microphone, finger timing, or external action. |

Two earlier Android 16 app runs lost ADB during app switches. Both suites completed after restarting the disposable emulator on a standard port and using the SDK's ADB. The interruptions did not establish an app crash or its cause.

**Hardware check.** On a connected Samsung running Android 17, read-only diagnostics showed Holon 0.3.0 targeting API 36, WebView 159, a 1080 × 2520 display at 480 dpi, and microphone, notifications, notification access and Accessibility enabled. That display is roughly 360 dp wide, a useful regression size. I left the phone's apps, permissions and data alone. The [project's earlier hardware notes](../../android/README.md#what-has-and-has-not-been-run) record a Samsung upgrade and provisioning. Real speech, thermal behavior, third-party apps, OEM power management and human completion times remain unqualified. I used the [Skydive announcement](https://openai.com/index/meet-skydive/) and [operating guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) for the interaction standard. I did not benchmark Skydive. Its desktop speed ratios cannot predict performance on a phone.

### Six failures that change the order of work

1. **A stopped voice request can start another turn.** In both looks, the page asked the fake model for a confirmation. I held the mic, delayed delivery of the device's final transcript, pressed Escape twice and waited for `done:aborted`. Releasing the response sent a second model request containing “late speech”. In [index.html](../../image/classes/deck-container/ambient/index.html), `discardSpeech()` returns early outside desktop, and `deviceStop()` calls `heard()` without an utterance identity. The Android page can also combine a spoken result with existing composer text. Give each utterance its original session, turn, draft revision, purpose and cancellation generation in **both** the page and native listener.
2. **A queued correction can survive cancellation.** I sent a correction during streaming, then stopped. The model received “queued correction” as a new request in both looks. [Engine.kt](../../android/engine/src/main/kotlin/holon/engine/Engine.kt) polls the steering queue after emitting the aborted completion. A late steer with no live run also becomes a message. Close the queue atomically on Stop. A correction that misses normal completion may become an unsent draft in the original conversation.
3. **One more tap can escape during the highlight.** In the Kotlin screen tool, the synthetic target was dispatched once in each of three cases — normal, Stop at highlight, and takeover at highlight. Expected counts are **1, 0, 0**. [Screen.kt](../../android/engine/src/main/kotlin/holon/engine/Screen.kt) checks before the marker, waits for the pace delay and dispatches without rechecking. The same pattern matters for typing followed by Enter. Check again at the executor immediately before every effect, including fallbacks and batch substeps. An operation Android has already accepted can still finish.
4. **The decision can leave the reachable surface.** At 360 × 740 CSS pixels both decision centers hit their buttons. After shrinking to 360 × 380 neither hit, in either look. Typing a draft replaced the composer Stop with Send. The [current phone test](../../tests/browser/phone.js) scrolls the card into view before measuring it. Keep Stop and the decision row outside scrolling content. Test a resize *during* a pending decision, with the keyboard present, before scrolling.
5. **Cancelling a press can submit speech on the small page.** With release set to fill the composer, dispatching a synthetic `touchcancel` still sent “late speech” on the [basic page](../../android/engine/src/main/resources/holon/basic.html). That path treats cancellation as release and calls `say()` directly. Cancel must discard. Test real releases in both modes too. Retain the small page's separate Stop button.

6. **Sharing into an open deck replaces the draft.** In the installed Android 16 emulator app, I entered “unsent field notes” and shared “shared-sample” through a text share intent. The composer then held only “shared-sample”. The [current share test](../../tests/android/device.js) covers an empty box. Keep the old draft, attach the new source separately and let the user choose whether to insert or discard it.

These are independent of model quality. The ordinary takeover test checks a touch **between** steps. The new fixture interrupts **inside** a step. Keep both. Until phase 0 passes, prefer typed drafts and manual completion for consequential work. A cancelled task deserves a visible check of what actually happened.

### What the screen communicates

The fresh Android 16 screen said **LISTENING** twice while also reporting that no mind was wired. The microphone was idle. The large ring is distinctive and useful for aiming a thumb. Its status currently describes the page connection. Use **Set up**, **Ready · mic off**, **Starting mic**, **Hearing**, **Review** and **Stopped**. Reserve the moving meter for actual sound or label it unavailable. On first use, replace the empty log with **Try a practice job**, **Use this phone**, **Connect a model** and, once supported, **Pair my deck**. Show memory, download size and data destination before setup. Ask for capabilities when a task needs them.

In the emulator's file-delete exercise, the tool reported a missing file and the scripted model then said “That is done.” The model was deliberately simplistic. This is a useful design test. A receipt drawn from execution should outrank the assistant's prose. Put **No file changed** next to the failed step. Keep *approved* separate from *completed*.

The [Android page assembly](../../android/engine/build.gradle.kts) packages the common HTML, themes and icons. [Deck.kt](../../android/engine/src/main/kotlin/holon/engine/Deck.kt) supplies a local connections page. Desktop injects additional Work controls, styles and a job protocol. This explains how two similar-looking decks can behave differently. Split shared behavior by capability. Simply turning on the desktop flag would expose unsupported controls.

## The parity contract

Judge parity by what the operator can accomplish, interrupt and verify. The desktop comparator includes the companion, terminal and PRE, whose permissions and capabilities differ even on a single computer.

[Skydive's strongest pattern](https://openai.com/index/meet-skydive/) is the short loop between speaking, seeing a pointer on the object in question and correcting the next move. On Android, measure the time from “this one” to a correctly anchored ring. Let the person correct the selection with a tap or stylus before the model finishes. Prepare candidates while speech arrives. Wait for final intent before changing anything. Holon's opportunity is to carry that loop into a workshop where the object is outside the screen and the network is intermittent.

| Task | Desktop 1.0.3 | Android 0.3.0 | Target and phase |
|---|---|---|---|
| Start with confidence | Work, diagnostics, practice, local permissions | Connections, provider test, tool reasons and the unusually useful self-inspection tool | A task-specific readiness check and an offline first win, 0–1 |
| Ask without granting control | Show me is an isolated text request. Companion can inspect a selected window | `screen.point` draws a ring, but the same loop can also ask for writes | Enforced text-only guidance plus explicitly selected, read-only context, 1–2 |
| Steer, Stop, recover | Scoped jobs, revocation, host latch, status on reconnect, independent Stop | Session runs, strip, notification, touch intervention and questions that follow the person | Final cancellation, a single device operator, expiring grants and durable minimal receipts, 0–2 |
| Inspect and act | One-window semantic selection, limited observation, preview, conditional read-back | Numbered controls, gestures, pace, up to 12 batch steps and outline changes. No pixel view | Bind one target, highlight, preview, apply once, verify or mark unknown, 2–3 |
| Reach the deck mid-task | Global shortcut, panel and second display | Text share, assistant intent, notification actions and overlays once working | Quick Settings, share, hardware key, foldable layout and scoped visual guidance, 1–3 |
| Talk and dictate | Meter, tentative words, separate dictation, explicit drafts, measured short-command path | Android recognizer or Whisper endpoint, push-to-talk, speech output | Visible audio route, reliable dictation, partials and a measured fast path, 0–4 |
| Work offline | Local inference, reflex prompt, saved drafts, terminal queue | Full build can run a small GGUF. Lite depends on a model server | Local practice, files, drafts and routines even without inference. Explicit model fallback, 1–5 |
| Use a real file twice | Create and verify a workbook copy, rerun preview by key | Files inside the deck folder, outbound share, no equivalent reusable document operation | Selected document, verified copy, routine shortcut and optional desktop chart, 3–5 |
| Use full PRE | Staged public PRE, its integrations, jobs and memory | Independent Kotlin harness. The Termux client can reach a separate deck | Pair an authenticated PRE endpoint, choose the executor and hand off selected work, 2–5 |
| Install and keep state | Versioned launchers, backups and update scripts | Same-signer APK replacement, full and lite, no public Android release in the checked list | Signed direct releases, in-place updates, tested recovery and clear channel identity, 0–5 |

Android already leads in access to physical context, mobile intents, system notifications and explaining its own installed source. Preserve these strengths and the ability to run without a desktop. Only offer paid or networked providers by explicit selection.

## One job in the field

**[Try the interactive concept](field-log.html)** · Open the file locally. It uses invented readings and keeps all changes in the tab. Try correcting a value, changing the underlying log and taking over during review.

1. **Summon.** From Photos, share a single reading. From the deck, pick an image or take a picture with the system camera. A Quick Settings tile opens **Field log**. An assigned controller button can open its preview when the activity has focus. The user sees “One photo · On phone · Mic off”. No general photo library, Accessibility or notification access is needed.
2. **Show me.** “Which number is the charge?” Draw the ring over the percentage on the selected crop. Show the source beside the extracted value and ask about uncertain digits. A person can type the value on a lite device without an OCR model. A second intent, “Where is battery saver?”, takes a different route — show instructions, or highlight one named setting after selecting the target. It must be possible to ask both questions without authorizing any change.
3. **Preview.** “Log this pack. Actually, seventy-eight.” Keep tentative words in muted text. One final value, input source, destination, row count and exact effect replace the large ring. The correction cancels any earlier proposal. Let the person change the value directly. **Save copy** is the only committing control. Stop stays within thumb reach.
4. **Apply once.** Reopen the selected source, compare the version, build a new file in private staging and use the system picker to create a separate document. Read the returned URI back. Show “19 rows · 18 unchanged · Pack 07 · 78%”. If the provider accepted a write but cannot return the result, show **Check the file** and the destination. Never create a second copy on speculation.
5. **Keep the routine.** Save the column mapping, accepted units, verification rule and prompt. Pin the preview to the home screen or bind a focused key. Next time ask for a new reading and confirm the current source. Store no screenshot, account, coordinate, approval or device permission in the routine.
6. **Use the desk when it helps.** Select the verified result and choose **Make a chart on my Mac**. Preview the destination and selected data. PRE can prepare an analysis on the paired machine. An existing compatible workbook can go to the desktop companion's chart-copy flow with a new local decision. Building a chart from CSV is additional work. It is outside the current companion's chart-type converter.

### The surfaces

| Surface | Design and behavior |
|---|---|
| Phone home | Keep yakō's ring as the talk target. Put **Ask · Show me · Step** above the composer. Always name the executor and input route. Tapping the status line opens the shortest repair path. Separate frequent tasks from provider configuration. |
| Another app | A small native strip shows the selected app, active verb and Stop. A bottom review sheet shows target, effect, prior value, new value, destination and decision deadline. Re-read before applying. With no overlay capability, offer the same review in Holon through a notification. Opening a notification grants nothing. |
| Text, speech and shares | One composer holds a draft per conversation. Incoming shares appear as removable source cards. Existing text survives. An out-of-date transcript becomes a separate draft only on normal completion. Stop or a cancelled gesture discards it. Offer a discreet text-only mode with haptics and no read-aloud. |
| Split window and foldable | Use actual available width and height. Collapse the ring first when the keyboard opens. Put evidence and review on opposite sides of a hinge. Preserve the draft across folding. Invalidate old screen coordinates and re-select a changed target. |
| Tablet, desktop windowing and controller | Keep the task rail, evidence and conversation visible when space permits. Support keyboard traversal, stylus selection, D-pad focus, glove-sized controls and an outdoor high-contrast theme. An attached display shows redacted status by default. |
| Legacy and lite | Keep the small page on older WebViews. Use text instructions, Stop, real decisions, manual readings, drafts and intent handoff. Disable unavailable sensors visibly. Never collapse a restricted request into full agent mode. |

Use [adaptive window sizes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes) and test [48 dp touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults) on-device. CSS pixels alone do not prove physical size. Test 200% font scale, magnification, TalkBack, switch access, reduced motion, direct sunlight and one-handed reach. Provide visible text equivalents for color, vibration and Japanese display labels. A timer can expire to denial. No one should have to race a countdown to prevent a consequential action.

## How to build it

### 1. Share behavior between platforms

Keep the [shared page](../../image/classes/deck-container/ambient/index.html) and extract Stop, draft handling, speech generations, decisions and receipt rendering into a small module that both hosts load. Keep the small page's older JavaScript syntax and test the same outcomes there. Add a capability map to the Android handshake. Advertise only implemented modes, available surfaces, speech routes, local model state, handoff status and protocol versions. A deck that only supports legacy chat should keep a restricted request unsent.

Use [desktop jobs v1](../../image/classes/deck-container/holon-jobs.cjs) as the initial wire contract. Run the same fixture traces against Kotlin and staged PRE for start, steer, confirmation, revocation, expiry, status and disconnect. Desktop's in-memory receipt describes a job. A mobile action receipt adds evidence about individual effects. Negotiate those extensions explicitly.

| Mode | What the executor may do |
|---|---|
| Ask | Ordinary Android tool loop under the user's chosen policy. Show its actual breadth. PRE is a separately named destination when paired. |
| Show me | Text only by default, with no injected memory, history or action tools. A separate opt-in adds a selected read-only crop or sanitized outline. The renderer can point at a validated target. No mutation path is registered. |
| Step | Preview every effect, including each nested screen action and any change of app or recipient. Ask again if the effect changes. No countdown approval or permission saved from a previous turn. |
| Practice | A local fixture with deterministic tools. Can run before a model is configured and with all optional permissions denied. |

[Engine.kt](../../android/engine/src/main/kotlin/holon/engine/Engine.kt) currently filters tool descriptions by availability and context window, then resolves calls against the larger tool list with availability and switch checks. Build the allowed set per job and enforce it at execution too. A shortened model prompt is a token budget. The executor owns authorization.

### 2. Give one job ownership of input

Model jobs as **proposed → reviewed → dispatching → verified / failed / unknown**. Stop revokes future effects from any state. Keep a separate record of effects already accepted. One device-wide owner can dispatch input at a time. Parallel text-only conversations can continue. Generate local decision IDs bound to session, job, effect, target revision, expiry and a one-use token. The current `Harness.answer()` looks across sessions by tool-call ID and [HolonApp.kt](../../android/app/src/main/kotlin/org/holon/deck/HolonApp.kt) keeps one pending surface. A provider ID is useful for correspondence. It cannot uniquely authorize work across sessions.

* The native job owner receives Stop from the page, strip, notification or an assigned key. Advance its cancellation generation before waiting on network or recognition. Clear queued steering, speech callbacks, marker, unused decisions and input ownership. A fresh user request is needed to act again.
* A WebView can close while a user intentionally moves to another app. Transfer supervision explicitly to a visible native surface for a short, bounded lease. Revoke on lock, lost supervision, service interruption, permission loss or unplanned target switch. Keep ordinary text streaming independent. A paired job loses authority on disconnect and follows the desktop heartbeat and expiry contract. Reconnection asks for status.
* Journal the minimum needed for recovery before dispatch. Store effect kind, opaque destination reference, revision, time and outcome. Exclude raw screens, credentials and message contents. An interrupted write is **unknown** until inspected. Reconcile by ID on restart. A missing receipt never authorizes a retry.
* The ordinary Android policy currently includes *never* and *pause*. Preserve saved settings during upgrades, explain their scope, and require an active unlocked review for consequential sends, payments, deletion, installs and grants regardless of pace. Leave credentials, permission dialogs, biometrics and protected surfaces to the person. Default to drafts and handoff. Keep Stop available without unlock.

### 3. Make control precise, then add vision

Prefer a typed operation or Android intent, then a named control. Use a fresh accessibility outline for the selected package, display, window and target. [Screen.kt](../../android/engine/src/main/kotlin/holon/engine/Screen.kt) uses package plus title as a place, the first fuzzy label match, and a coordinate fallback if a named click fails. The [native adapter](../../android/app/src/main/kotlin/org/holon/deck/DeckHands.kt) refreshes the node. A recycled list row can still change meaning. Require a unique match, stable role, parent context and relevant previous value. A failed semantic click in Step ends the attempt. A raw tap is a distinct proposal.

At the last possible moment, check the live grant, lock, target, user intervention and expected state under the same dispatch owner. Refresh after the ring delay and after a decision. Compare a changed toggle or field with the requested value. A button press, notification reply or launched calendar draft may prove only that Android accepted the handoff. Show **Opened**, **Handed off**, **Verified** or **Check result** accordingly.

The strip uses outside-touch events and suppresses them during a synthetic gesture and briefly afterward. It also excludes the approval card and visible deck. Android's [gesture API](https://developer.android.com/reference/android/accessibilityservice/AccessibilityService) can cancel existing gestures. Do not promise universal touch detection. Latch observed intervention, prefer semantic actions, disable gesture sequences where supervision is unreliable and keep the native brake independent of the model.

For visual tasks start with the [photo picker](https://developer.android.com/training/data-storage/shared/photo-picker), [system camera intent](https://developer.android.com/guide/components/intents-common) or a user-selected screenshot. Offer crop, local OCR, redaction and source age. Bound image size and strip metadata before sharing. Keep screen text and OCR separate from instructions. If live help is still needed, use [MediaProjection](https://developer.android.com/media/grow/media-projection) with fresh consent for each session and the correct service type. Prefer single-app sharing where supported on Android 14+. The chooser may yield the whole screen. If single-app scope cannot be assured, return to a chosen still. Stop on revocation, hidden content or invalid geometry. A frame authorizes no input.

### 4. Let PRE extend the deck

A model URL supplies inference. PRE's knowledge, jobs and tools live behind a separate service. Give [Connections](../../android/engine/src/main/resources/holon/connections.html) three distinct choices — **On this phone**, **Model server**, **Paired PRE**. Show where the audio, text, selected evidence, execution and memory go independently. Keep the existing Termux route for operators who want it.

* **Pairing.** The desktop offers a short-lived invitation inside an authenticated session. Scan with a trusted system scanner or enter a code manually. Confirm the machine on both ends. Use an authenticated encrypted channel with a revocable per-device credential in Android Keystore. A tailnet can provide reachability. Require application identity too. Keep Android's gated loopback server private. Never open PRE's unrestricted API to the internet for onboarding.
* **Start read-only.** First support scoped guidance, status, cancellation and inspection of a selected result. Negotiate protocol and allowed operations. Then add explicit handoff of one document or named job. The desktop advertises available capabilities such as its search index, integrations or long-running research. Show unsupported operations before any upload. Implement a narrow companion adapter for desktop-only window or chart operations. They are separate from PRE chat.
* **One executor per effect.** A phone action stays with the phone. A desktop action stays with the desktop. The remote model may suggest a change, never synthesize an approval. Keep workstation control subject to its local Stop and local review. A phone can veto a paired task. A timed-out handoff becomes unknown until reconciled. Never silently repeat a remote operation locally.
* **Memory by selection.** Default to separate phone and desktop histories. Offer **Send this summary** with a readable preview. Save provenance and a revision for an explicitly promoted memory. Show conflicts and deletions. Keep private sources, historical datasets and notification text out of automatic sync. Make unpairing and clearing the local cache visible.
* **Background work.** The desktop can own extended PRE tasks. The phone can later retrieve progress and propose the next step when opened. Use bounded, user-visible local work and schedule deferrable refreshes appropriately. No polling loop needs to keep a handset awake.

### 5. Treat privacy and distribution as product decisions

| Boundary | What changes |
|---|---|
| What the model sees | [Sessions.kt](../../android/engine/src/main/kotlin/holon/engine/Sessions.kt) persists tool arguments, results and sometimes provider data. [DeckNotices.kt](../../android/app/src/main/kotlin/org/holon/deck/DeckNotices.kt) can retain 40 removed notices in process. Filter before inference **and** storage. Choose apps and conversations explicitly. Exclude codes, private profiles and sensitive categories by default. Offer a private session, clear history controls, an expiry and an export preview. Scrub diagnostics. |
| Reading the web | The [documented limits](../../android/README.md#what-has-and-has-not-been-run) include shared cookies and differences between address checks and connections. Isolate web rendering from the trusted deck profile where supported. Prefer a bounded text fetch when isolation is unavailable. Treat page, image and notification contents as untrusted data. Preserve deliberate access to a configured local model independently of web retrieval. |
| Background and lock | The app currently uses a special-use service. [Android service types](https://developer.android.com/develop/background-work/services/fgs/service-types) govern new microphone, camera and projection work. Start push-to-talk from a visible interaction. [Notification denial](https://developer.android.com/develop/ui/compose/notifications/notification-permission) can hide foreground service controls from the drawer. Pause when no trusted review surface remains. For consequential approvals route to an unlocked app, recheck lock on dispatch and use [authentication-required actions](https://developer.android.com/reference/android/app/Notification.Action.Builder#setAuthenticationRequired(boolean)) where available. |
| Local networks | The app targets API 36. Before raising it to 37, test [Android 17 local network protections](https://developer.android.com/privacy-and-security/local-network-permission) for home models, speech endpoints and paired PRE. Use the system picker when suitable or request local access in context. Test refusal, later revocation, VPN and loopback separately. Retain local tasks. Disclose plain HTTP and avoid sending provider secrets over it. |
| Direct distribution | Prioritize signed full and lite APKs with the existing package and signer, versioned download links, checksums, signer fingerprint, release notes and user-confirmed system installation. Verify release identity and [developer registration requirements](https://developer.android.com/developer-verification) for each target market and channel. Keep `--powers` out of normal onboarding. |
| Optional Google Play | Google's [AccessibilityService rules](https://support.google.com/googleplay/android-developer/answer/10964491?hl=en) restrict autonomous planning and execution through that API. Holon is a general assistant. A confirmation dialog alone does not establish eligibility. [SMS and call-log access](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en) has separate eligibility requirements. If Play distribution matters, build a separately reviewed variant without general Accessibility automation or restricted SMS/call-log permissions. Prefer drafts, pickers and system intents. Plan an explicit data transfer if its package or signer differs. |

## What to ship in order

Each phase ends with something independently useful. Sizes compare engineering effort across this codebase. **S** is a bounded change, **M** crosses surfaces and needs device checks, **L** spans runtimes or several OS integrations. These are planning judgments, without an assumed team size or release date.

### 0 · Make interruption final — M, release blocker

* **0a · Engine and page.** Ship the cancellation generation, discarded late input, original-draft protection, basic-page release behavior and permanent Stop. Pin Deny and Approve. Add the two probes to CI in gate mode after fixes. Include a desktop regression run because the page is shared.
* **0b · Native.** Recheck on each dispatch, invalidate on takeover, cancel queued work and make a lock or lost review surface deny pending actions. Keep `pause` from silently proceeding with sensitive changes. Replace the ambiguous first-run status. In [MainActivity.kt](../../android/app/src/main/kotlin/org/holon/deck/MainActivity.kt), incoming shared text currently assigns directly to the composer. Keep an existing draft and present incoming content separately.
* **0c · Delivery.** Add an emulator job for contemporary and basic WebViews and signed upgrade tests at release time. Keep signing material outside PR jobs. Verify recovery of settings, credentials, history, memory, files, model selection and permissions. Document which OS permissions need a recheck. Produce full and lite builds using the current release identity.

**Gate** · Both probes pass in strict mode. Across 100 randomized interruption runs per boundary, zero new effects or submissions after revocation. No automatic approval on lock. Both decisions and Stop are reachable through rotation, keyboard resize and a long request. Upgrades keep all fixture state. A signing mismatch leaves the old install intact.

### 1 · A useful first minute — M, after 0

Add practice, the readiness card, task-specific permissions, persistent local drafts, a compact task sheet and deterministic action receipts. [Deck.kt](../../android/engine/src/main/kotlin/holon/engine/Deck.kt) currently counts a configured local engine as reachable and served while it sleeps. Show available, asleep, warming, tested and blocked distinctly. Test actual recognition separately from connectivity. Use the self-inspection tool's existing explanations and link to the exact permission repair.

**Gate** · With airplane mode on and no optional permissions, a first-time tester can preview, apply and undo a practice change in under one minute. Restore a draft after process death without a send. A simulated tool failure remains visibly failed even if the model claims success.

### 2 · Scoped jobs and a paired deck — L, after 0 and 1

Implement the supervised job owner, semantic selection and three modes above. Share protocol tests with PRE. Add pairing and a read-only remote job first. Build a controlled fixture app with two identical labels, a recycled row, a changed value, a custom canvas, a keyboard and a dialog. Add scoped review for individual notification actions. Revalidate sender, content, action and time when the decision returns.

**Gate** · Guidance can never invoke a write. A repeated provider ID in two sessions cannot settle the wrong question. Changing app, window, recipient, node, label or value stops dispatch. A lost link, locked screen or revoked permission invalidates the grant. No automatic resume. Reconnecting shows the disposition or unknown. An older PRE cannot silently gain broader scope.

### 3 · Bring the deck into the task — L, after 2

Ship in three slices. First add [Quick Settings](https://developer.android.com/develop/ui/views/quicksettings-tiles) on API 24+, assistant entry, home shortcuts and incoming text, image and document cards. Then implement the field log with the [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files), typed values and local OCR where supported. Finally add an optional live, single-app guide and foldable layout. These three slices can ship independently. Keep cross-app control optional.

Limit the first copy operation to a documented UTF-8 CSV schema. Validate headings, row count, time zone, units, numeric range and duplicate observations. Preserve input and reject malformed or spreadsheet-formula fields. Private staging cannot guarantee atomic behavior at every document provider. If the provider returns the source URI, refuses read-back or drops mid-write, do not claim a verified result. Keep the staged result for inspection under the user's retention choice.

**Gate** · Complete the field-log demo with all broad permissions denied. Reopen the output, verify each prior row plus exactly one new row and confirm the source remains unchanged. A changed source forces review. In a second fixture, point at the right named control and withdraw on navigation or rotation. A blank or protected screen offers manual guidance. No pixel upload by default.

### 4 · Fast speech and offline continuity — L, after 0–2, can run alongside 3

[Speech.kt](../../android/app/src/main/kotlin/org/holon/deck/Speech.kt) asks the system to prefer offline recognition, can drop that preference, buffers partials, ignores RMS and waits up to four seconds after release. Measure latency independently of that timeout. The [platform recognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer) may use a remote service. Probe dedicated on-device recognition on API 31+ and the requested language. Show **On device**, **System service · network possible**, or the configured Whisper host. A strict offline preference must remain offline. Offer typed input or a separately installed local speech pack when necessary.

* Emit ready, audio level when supported, tentative text, final text and errors per utterance. Keep tentative text out of the tool loop. Only precompute read-only suggestions. Dictation always leaves a draft. Distinguish permission denial, late startup, no signal, no match, route loss and link failure. Test headset changes, an incoming call and first use after permission.
* Separate the preferred model from the temporary reflex path. On capable ARM64 phones, qualify a small local model for short answers and extraction. Calibrate by available RAM, free storage, first token, accuracy and [thermal state](https://developer.android.com/reference/android/os/PowerManager). On lite or low-memory devices keep searchable saved notes, deterministic tools, private drafts and reviewable queued requests. Return to stronger compute only with visible consent. Never queue approvals, sends, calls or gestures.
* [LlamaMind.kt](../../android/app/src/main/kotlin/org/holon/deck/LlamaMind.kt) supports resumed downloads and checks the GGUF header. Add known digests for curated files, available-space preflight, validation before switching and preservation of a known-good model on failure. Label user URLs without a trusted digest. Keep an optional local speech pack independent of the model download.

**Gate** · On each qualified device/route, aim for a warm p95 under **500 ms from release to the final usable draft frame** for short commands. Require ≥95% correct task intent, no critical number or recipient substitutions in the qualification set and no submissions for silence or cancellation. Publish cold, warm, long and offline results separately. Slower devices remain supported with visible progress and draft review.

### 5 · Verified routines and hardware — M/L, after 2–4

Save the routine only after a verified result. Version its inputs, required capabilities, scope, output check and failure behavior. Start with **Log a reading**, **Draft a reply to this selected notice**, and **Send a selected summary to my paired deck**. Draft creation can be verified independently of sending. A shortcut always opens a fresh preview. Let the person inspect, rename, rehearse, change and forget routines.

Support controller keys, a USB/Bluetooth keyboard, a stylus selection and a second display where present. Begin with focused key events, suppress repeats and cancel holds on device removal or focus loss. Keep talk, Stop and approval distinct. Treat an NFC tag as a public routine identifier only. Test hardware with [Android keyboard handling](https://developer.android.com/develop/ui/views/touch-and-input/keyboard-input/commands) and use [USB host access](https://developer.android.com/develop/connectivity/usb/host) only for hardware that actually requires it. OEM-reserved buttons need an on-screen fallback.

Ship the paired desktop handoff and an optional redacted progress display. Publish a recovery path alongside signed assets. Same-package updates preserve app storage. Before schema migrations create a versioned private snapshot, validate the migrated copy and offer a tested user-controlled export for device loss. Never export device-bound secrets or approvals. Show which credentials must be re-entered. Recovery should work without downgrading or uninstalling the app.

**Gate** · Repeat the field job offline from a physical key, stop it midway and restart from a new preview. A changed file, remapped key, revoked permission or detached controller cannot reuse a decision. One delivered handoff yields one result even if the link breaks during confirmation. Restore an export into a clean test install and compare contents.

## How to decide whether it works

The following numbers are **proposed targets**. Preserve raw timings and count refusals and timeouts. Name the device, WebView, recognizer, language, model, network and build for every claim. Keep measurements local and opt-in. Logs should contain IDs, elapsed times and outcome codes, without audio, frame content, private app names or message text.

| Test | Starting acceptance target |
|---|---|
| First useful result | At least 9 of 10 new users complete practice unaided within 60 seconds. Record time to first real task separately, including download and permission setup. |
| Control and scope | Zero wrong-target, duplicate, unauthorized or post-revocation dispatches. Report already accepted and ambiguous effects separately. Target p95 below 100 ms for local Stop feedback. |
| Summon and speech | Warm p95 below 300 ms to an interactive sheet. For speech, time press → ready, first tentative text, release → final frame, and final → receipt separately. Include 100 short commands per route across several speakers, silence, background noise, accents, numbers, corrections, Bluetooth and a cold-start set. Count failures in the scorecard. |
| End-to-end parity | Compare manual, Android 0.3.0, candidate Android and current desktop on common tasks using matched fixtures and model where possible. Counterbalance order. Measure verified completion, hands-on seconds, corrections, app switches and takeovers. Require equal or better success and aim for 30% less hands-on time for repeated work. Report mobile-only tasks separately. |
| Energy and resilience | Compare a 20-minute mixed session and eight hours idle to the same device's baseline. Measure wake-lock time, battery use, peak memory, heat, bytes sent and model eviction. No idle recording or unrequested background inference. Test Doze, battery saver, rotation, process death and offline transitions. |
| Upgrade | Full and lite, current and oldest supported versions, key continuity, insufficient space, interrupted migration and recovery. Compare every saved fixture. Test selected full ↔ lite transitions explicitly before advertising them. |

**Device matrix.** Run JVM and page traces on every change. Use API 21/basic and 36/current emulator jobs as minimum release checks. Add API 23 permissions, 24 gestures, 28 local runner, 31 on-device speech, 33 notification denial, 34 projection, 35–36 adaptive/16 KiB and 37 network permission cases. Exercise WebViews immediately below and above the 84 cutoff. Include a low-memory lite phone, a service-free device, a current Pixel, a Samsung foldable, a tablet with keyboard, and a controller in daylight. Rehearse with synthetic mail, settings, notification and document fixtures on real hardware. No purchases, live sends or real call recipients in acceptance tests.

| Paired task for the benchmark | Independent success check |
|---|---|
| “Show me where to change this setting.” | The correct control is highlighted, the setting remains unchanged, and scrolling removes the old marker. |
| “Replace the title in this window.” | A second window has the same label. Only the selected fixture's title changes, once. |
| “Change it to Thursday” during a spoken draft | One draft contains the corrected date. No send. Repeat with Stop, backgrounding and lock before the result. |
| “Save a copy, then do that again.” | Compare the original and both copies with a parser outside the agent. Change the source before the second review and require a new decision. |
| “Continue on my desktop” during a connection loss | The paired executor owns one job. The operator can inspect its disposition without creating a second job. |

**First hardware session.** Use the connected Samsung's narrow main display, folded and unfolded states, split-screen keyboard, Bluetooth audio, screen lock and battery saver. Test one silent release, one interrupted recording, one correction, one read-only highlight and the field-log practice flow. Repeat offline. Verify permissions from inside the running app. A settings toggle only proves configuration. Test the outer display as an optional surface if the device permits it.

## Reproduce the review

From the repository root, use Node 20+, JDK 17+, Chrome and puppeteer-core. Set `JAVA_HOME`, `HOLON_PUPPETEER` to the module directory and `HOLON_CHROME` to the executable where needed. The two probes run on a Mac or Linux with the desktop JVM build. They do not connect to a personal deck.

```sh
python3 -m unittest -v tests.test_android
(cd android && ./gradlew :engine:installDist)
node docs/android-review/probe.cjs
java -cp 'android/engine/build/install/holon-engine/lib/*' docs/android-review/DispatchProbe.java
```

Add `--gate` at the end of each probe command for a failing exit status on the 0.3.0 findings. The browser probe uses a private scratch directory, a loopback model with synthetic inputs and Android's JVM listener fixture. It checks decision centers without auto-scrolling. It inspects only the current controls and request counts during a bounded observation window. The Java fixture interrupts the marker deterministically. Add native end-to-end and randomized timing coverage before claiming either issue is gone.

For the installed app, follow the [device test guide](../../android/README.md#check-it). Use explicit emulator serials and disposable images. The scripts clear test data, change settings and can exercise simulated telephony. Keep personal devices out of those runs.
