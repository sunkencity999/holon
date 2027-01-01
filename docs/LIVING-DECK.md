# Living Deck in Holon 1.19

Open **Home → Living Deck** in the workspace you want the deck to look after. The same controls are available in every Yako variant, including Ghost. Start with **Dreams** if you want continuity between days, or **Senses** if you want a history of the device or room.

## 0. Check what is available

**Overview** shows available, unavailable and disabled capabilities, the most recent successes where known, and where to change access. The desktop agent can inspect this through `deck_inspect`. Android uses `deck(action=about)`. They get capability status without credentials, private interests, order receipts or observation history. Use **Refresh** to update the open panel.

Living Deck runs only with [Heartbeat](STUDIO.md#heartbeat) enabled. Heartbeat already has a daily review that can send excerpts to your configured model. Read its terms first. Upgrading enables no new source, review, model access or grant, even if Heartbeat is already on.

Each space keeps its own settings and records on this device. The desktop service must be running. Checks run about once a minute while the engine is available and idle. Android also uses the existing hourly system job. Sleep, power management and active work can delay a check. This is unsuitable for emergency monitoring.

## 1. Senses

**Body** samples available machine measurements about every five minutes. Desktop uses the authenticated host helper and Wrench for CPU, available memory and battery readings. Android uses available memory, battery and device thermal status. On a phone, the separate **Local sources** switch samples available light, pressure, ambient temperature and humidity sensors only while Holon is visible and unlocked. There is no ambient microphone, camera or location capture.

The graph covers up to 24 hours. A break longer than six minutes resets the continuous observation period. A reading older than six minutes is marked stale. The deck compares changes with a recent median once it has five prior observations. Only a room temperature reading can trigger the room warning. The default is **above 26 °C for 15 minutes**. Change it in Senses. Hot hardware tells you nothing definite about the room.

### Connect a room sensor

In **Senses → External sensors**, select the adapter and one measurement, then choose **Create sensor key**. The key appears once. Generating another for the same pair replaces it. **Disconnect** revokes it. Run the bridge on the same device as the engine using the port shown with the key. The desktop default is 7749. Android shows its current loopback port and requires a same-device sender. The Python bridge runs separately and is not bundled into the APK.

From a source checkout, use one of these commands. On Windows use `py -3` if needed. Direct serial access requires the optional `pyserial` package. Standard input and Home Assistant use the Python standard library.

```sh
python3 deck/holon_sensor.py temperature --usb /dev/cu.usbmodem101
python3 deck/holon_sensor.py temperature --usb /dev/ttyACM0
py -3 deck/holon_sensor.py temperature --usb COM4
python3 deck/holon_sensor.py temperature --usb -
python3 deck/holon_sensor.py temperature --home wss://ha.example.org/api/websocket --entity sensor.study_temperature
```

Use `--port NUMBER` for a different port. The bridge prompts for the sensor key and, if needed, a Home Assistant token. You can supply them through `HOLON_SENSOR_KEY` and `HA_TOKEN` in the bridge process. Keep tokens out of chat, logs, URLs and command history. The Home Assistant token stays with the adapter. Use a trusted TLS certificate for a network host.

An ESP32 or other serial source should emit a JSON object such as `{"temperature":24.4}` on its own line at 115200 baud. Supported measurements are `temperature` in °C, `humidity` in percent, `light` in lux, `pressure` in hPa and `presence` as 0 or 1 from an occupancy sensor. The Home Assistant adapter also converts °F and Pa. It forwards actual updates for the selected entity only. A quiet or disconnected source leaves a gap. The bridge forwards at most one reading a minute. Restart it after a disconnect or key change.

## 2. Dreams

Enable **Review this workspace locally**. Once each day, from 03:00 local time or on **Review now**, an idle pass looks for statements of preference, decisions, follow-ups and research interests. This uses English phrase and overlap rules with no extra model call. It can miss paraphrases and flag false conflicts. Use **Evidence and links** to review the source turn and possible connections.

- The pass examines up to 16 recent user entries and compares them locally with up to 36 saved notes. Desktop also links matching PRE graph entities. The time window is 36 hours. For older desktop records without timestamps, PRE uses a recently modified session and a bounded tail of that file.
- A repeated claim can become **supported**. **Verify claim** records human confirmation. Possible contradictions wait for review. Existing source memories and the PRE graph stay unchanged. PRE no longer refreshes a memory’s verification date just because a model thinks it still sounds plausible.
- Derived entries archive after 90 days without support, verification or restoration. Archive and restore are reversible. Up to 96 entries and six references per entry are retained. At capacity, new entries wait until you clear observations.
- The morning brief shows changes and, when [Reflection](STUDIO.md#reflection) is enabled, the last outcomes for learned patterns. Reflection retains its own schedule and control of skill versions.

In **Judgment**, you can separately allow the configured chat model to use up to five supported or confirmed claims from this workspace and inspect current readings. The model may run elsewhere. Disputed, tentative and archived claims stay out of this context. The deck treats past statements as evidence only. They grant no permission.

## 3. Judgment

Add up to 12 standing interests, one per line. Turn on review of Heartbeat findings to include its device issues and new Curiosity evidence. This does not start a new web search. Temporary interests from Dreams expire after seven days.

**Decision history** explains why a change was observed, remembered, held for a brief or allowed to interrupt. The deck suppresses repeated findings for up to seven days. Temporary interests alone cannot interrupt. Only sustained room warnings can interrupt in this version. Quiet hours default to 22:00–08:00. Equal hours disable the quiet interval. **Companion deck** keeps Living Deck alerts silent. Android also suppresses the general Heartbeat notification when all participating Judgment workspaces are quiet. The original report remains available.

## 4. Standing Orders

Ask the agent to “Draft a Standing Order” or open **Home → Standing Orders**. For an Android model with a context window under 12,000 tokens, include the words “Standing Order” so the deck reserves room for that tool. For a first test, make an empty folder called `Inbox` inside your desktop home directory’s `Holon` folder or inside the Android deck workspace. Choose a Markdown watch, **Queue for review** and a one-day expiry. Select **Review grant**, check the directory and method, then **Grant on this device**. Wait for the baseline receipt before adding a file. After two stable scans, inspect **Run history**.

| Trigger | Scope |
| --- | --- |
| File | One existing direct subfolder and one extension, TXT, Markdown or PDF. No recursion. The first scan ignores existing files. Limit of 256 directory entries and 64 matches. |
| Daily | Once at or after a local hour, record the latest Heartbeat time and issue count. |
| Room | One approved temperature source, using the sustained warning rule. |
| Event | A local sender with its own one-time key supplies a unique event ID. |
| Android notification | An eligible notification from one app package, subject to notification access. Only the app identity is used in the order. |

Choose **Record silently** or **Queue for review** for any trigger. File orders can also send a summary request to the currently configured model with no tools. Approving this allows up to 6,000 characters per changed file and up to 480 characters of review criteria, optionally copied from a Learned Skill. The source skill stays unchanged. Text files are limited to 128 KiB. PDF extraction uses at most five pages of a file up to 1 MiB and requires Android 15 or later on phones. Scans without text may fail. Optional comparison against Dreams runs locally and attaches possible links to the receipt.

An order cannot send mail, operate the screen, execute commands or grant another order. Grants last 1–90 days. Each space holds up to 12 orders, eight receipts per order and 12 summary attempts per local day. Orders handle at most one event every five minutes. A claimed job interrupted by a restart is marked for review without automatic replay. **Pause** or **Revoke** stops new runs. Content already sent to a model cannot be recalled. Pausing an event order invalidates its key and resuming issues a fresh one.

### Local event input

Send a JSON POST to `http://127.0.0.1:PORT/holon-event` with `Content-Type: application/json` and `Authorization: Bearer KEY`. Keep the engine on loopback. Use a body such as `{"id":"import_728"}` for an event grant or `{"value":24.4}` for a sensor key. Use at most 1 KiB. IDs may contain up to 64 letters, digits, underscores or hyphens. The deck accepts no browser origin. A 202 acknowledges acceptance, not completion. Check the grant, schedule, cadence and recent IDs if refused. Never use these keys to sign into a deck.

## 5. Live with more than one deck

Home shows a dot for a new brief or order proposal. **Overview → Read brief aloud** speaks the highlighted findings on request. A short visual cue marks a new daily review and respects reduced motion.

Use **Mark reviewed**, then **Device sync → Include reviewed findings** to transfer matching health and Curiosity fingerprints in a manually encrypted copy. Preview and accept on the other deck. This does not transfer readings, grants, sensor keys or Dreams. Each deck keeps its own schedule. There is no automatic network pairing.

## Pause or remove

**Pause here** stops Living Deck in this workspace. Turning off Heartbeat also stops scheduled Living Deck work across the device. Unexpired grants may resume when re-enabled. Revoke any you no longer want.

**Clear observations** removes curves, derived notes and decision history. Grants and order receipts remain. **Forget Living Deck here** also removes this space’s configuration, grants, keys and receipts. Neither action changes original chats, settings outside Living Deck, saved memories or Learned Skills. The separate local file is `holon-life-v1.json` in the private engine data directory. Keep backups containing this file private.
