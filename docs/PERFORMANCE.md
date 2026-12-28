# Holon 1.7 performance and interaction review

The highest measured costs were local. Small response fragments repeated work across the entire dashboard. A stationary voice dial redrew the same geometry every frame. Reopening Home recreated a chart even if its inputs had stayed the same. On a long-lived phone, several paths read the entire archive just to show a handful of messages.

## Measured dashboard work

A headless Chrome window on an Apple silicon Mac used the real desktop dashboard, disposable storage, fake speech and a fake harness at 1360 × 850. The baseline checkout was db0dfa3. The figures below are observations from one development machine. They measure JavaScript and canvas activity. Model inference, remote latency, battery use and native frame rates require separate measurements.

| Interaction | Before | 1.7 |
|---|---:|---:|
| Yako startup, voice and identity requests | 3 + 2 | 1 + 1 |
| Yako idle, canvas strokes over one second | 7,860 | 144 |
| Render 40 synthetic history rows | 9.4 ms | 4.1 ms |
| Dispatch 200 fragments and finish, median of four bursts | 121.4 ms | 4.15 ms |
| Dashboard paint events per burst | 201 | 2 |
| Reopen Hadal Home, median of eight warm visits | 6.1 ms | 0.5 ms |

Run **node tests/browser/performance.cjs** from the repository root with HOLON_CHROME pointing to Chrome and HOLON_PUPPETEER pointing to puppeteer-core. The driver starts its own dashboard. It checks the output, event counts, duplicate requests, pause behavior, reading position, art reuse and recovery from an unavailable workspace. Local milliseconds are informational. The stream fixture deliberately dispatches 200 fragments in a single task. Its 7,800 characters and all 200 events must survive. Real replies typically span multiple frames.

## What changed

| Area | Finding and repair | What remains |
|---|---|---|
| Chat and voice | The renderer now appends buffered text once per frame, flushes at boundaries and repaints controls when activity changes. Speech, receipts and tool events stay on the original event stream. History restores in one layout pass, including when a startup warning arrived first. | Completing a very large reply still renders the final Markdown. Profile large tables and code before adopting an incremental parser. |
| Desktop harness | The dashboard explicitly requests 40 visible messages. PRE serializes just the selected text and media rows for that request. Existing clients retain their original contract. | PRE still owns and loads the full conversation. Cold session load and model context processing remain separate costs. |
| Android storage | The dashboard and morning review can read recent JSONL records from the end. Lookup counts use file metadata. The session picker ranks files before reading summaries and reads each file as a stream. | The picker still counts turns in up to 60 conversations. Investigate a rebuildable local index if measured latency remains high. No log rewrite or migration is required. |
| Presence | A separate layer holds the dial, numerals and glass. Only changing lights and waveform redraw. Idle motion has a lower cadence. Hidden and covered dials stop. Reduced motion keeps status changes visible. | Canvas stroke counts do not measure GPU power. Record native power and frame timing during long dictation sessions. |
| Home and navigation | The return point sits above setup. Hadal and Orrery highlight the state of the current space. One cached drawing survives navigation. A retry after a failed workspace read keeps Chat reachable. Returning to an idle conversation preserves scroll position. | Reading positions are transient. Content reflow after resizing can move the text. |
| Social, Shelf and Heartbeat | Today checks again when the link returns. Concurrent refreshes on a view share one read. Failed feed rounds keep saved posts and count toward the opt-in hourly limit. The UI allows time for robots and content reads. Public feed format selectors work on both engines. | Server outages still require retry. A disconnected write can have an unknown result, so it is never blindly replayed. |
| Camera, media, control and background work | Permission checks, private guidance, visible approvals, Stop and explicit network opt-ins stay in place. No background engagement tasks were added. Media from history still waits for user action. | Separate provider or OS delays from deck latency when diagnosing these features. No changes to provider timeouts, speech recognition models, device permissions or takeover policy. |

## Android 1.7.1

Work and Voice request a small status response that skips the archive. Connections reuses up to 60 titles and message counts in memory. The first full listing still reads the conversations. A changed conversation is read again on the next listing. The index disappears on process exit and the original JSONL files remain authoritative. Background Connections pages pause polling until visible again.

The model now reads backwards to the oldest full exchange that fits its context. It applies the same private-message filtering and shortening rules as before. The regression test compares retained rows with full replay across six window sizes. In a 505-record fixture with a small window, the reader visited seven records. A conversation that fits in full still requires a full read.

The following are warm median HTTP response times from one Apple silicon Mac running the Android engine on the JVM. The test creates 60 synthetic conversations with 400 messages each. Each route runs ten times in the order shown, with its first sample excluded from the median. The first full status request in 1.7.1 paid the cost of building the index, taking 58.6 ms. These observations measure local engine work and exclude WebView rendering, device storage performance, inference and battery use.

| Local request | 1.7.0 | 1.7.1 |
|---|---:|---:|
| Hadal dashboard | 5.30 ms | 2.86 ms |
| Work and Voice status | 23.60 ms | 0.38 ms |
| Full status | 19.94 ms | 1.47 ms |
| Connections page | 20.11 ms | 2.77 ms |

To repeat, run `(cd android && ./gradlew :engine:installDist)` then `python3 tests/android/performance.py android/engine/build/install/holon-engine/bin/holon-engine`. Keep the engine build unchanged until the run finishes.

## Interaction checks

Use the same workspace on a short phone, foldable, tablet and desktop. Check that Home, Chat, Stop and approval controls are reachable, even with large type. Start a reply, scroll up, read earlier text, then return to the end. Open Home and come back. Save a note, set a checkpoint and verify the new highlight agrees with the written heading. Repeat with Focus or Ghost and reduced motion. A user can do the same work without the illustrations.

For future assessment, prioritize time to resume work, failed first actions, readability and user-initiated retries. Collect these only in controlled tests or with informed consent. This release adds no usage tracking.
