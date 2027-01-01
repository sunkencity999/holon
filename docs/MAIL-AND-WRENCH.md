# Native Mail and Wrench

Open **Home → Mail & Body** in the workspace where you want to work. Both features start off. A workspace follows a conversation. Your mail accounts stay in the mail client. Holon never asks you to paste an email password into Chat.

## A first task

1. Open **Access & clients**, turn on **Enable Wrench observations** and **Allow mail previews**. Leave **Local preview** selected and save.
2. Select **Measure now**. Check the device name, time and any unavailable measurements. One reading cannot establish a trend.
3. In regular Chat, try “Check how much storage this machine has left. Draft an email to support@example.org with just the free space and any change you can verify. Leave out device names and file paths.”
4. Open the private draft card and review the plain text. With local preview, the draft stays on this deck. Nothing opens or sends. Your usual Chat provider still processes your prompt and any health result requested by the model.
5. To use a client, choose **Detect clients**, select one and save. For an account-specific client, grant account listing, then choose one identity. Use **Review account setup** to open system account settings where supported. Some clients manage their own accounts.

Keep an existing message in the mail app if you need to retain it. An unsubmitted Holon preview is temporary. Leaving the page can discard it. A composer handoff only means that Holon asked the selected handler to open. Check all recipients and the From account in the client, especially with a generic mail handler.

## What the agent can do

The `mail` tool proposes a review in regular Chat. It can inspect availability, offer account setup or a draft, and propose a search if the selected adapter allows it. Inbox results stay in the Mail & Body panel. Select a header to read up to 4,000 characters of plain text. Some clients can mark a message read or sync it from a server. Remote images and attached files are excluded. A reply starts with a single sender. Confirm the address yourself. On Thunderbird a reply uses the original message reference. Other composers prepare a new message.

A model request cannot grant access, choose a mailbox, press the final button or run a repair. A local preview uses the deck UI even if the host helper is unavailable. The generated HTML viewer has no approval controls. A private card cannot be replayed from saved history. Changing access or the selected account invalidates the pending plan. A plan is single use and expires after 90 seconds.

The mail adapter accepts plain addresses separated by commas, up to 12 in each of To, Cc and Bcc. Subject and body limits are 240 and 8,000 characters. System mail links also have a 1,950-character encoded limit. Use the client for rich text, signatures, file selection or longer messages. Holon rejects attachments in direct saves and sends. There is no attachment permission in this version.

**Model sharing is optional.** With the separate sharing switch enabled, approve a specific visible excerpt to summarize it. The configured model can be remote. The request runs without action tools and the result stays in this panel. On Android, share plain text into Holon or paste it, open Mail & Body and check the excerpt before approving. Do not send the text through ordinary Chat if you want to keep it out of chat history. Ordinary prompts, screen sharing, clipboard use and other independent tools have their own privacy boundaries.

## Client support

| Environment | Supported path | Limits and prerequisites |
| --- | --- | --- |
| macOS | System composer, Apple Mail, paired Thunderbird | Apple Mail uses fixed Apple Events handlers. Allow Automation in System Settings if prompted. The Apple adapter requires one identifiable Inbox in the selected account. |
| Windows | System composer, classic Outlook, delegated Graph reader, paired Thunderbird | Run the Windows helper in the signed-in desktop session for a WSL or container deck. Outlook requires its COM interface and a distinct delivery store. Use the default composer if unavailable. |
| Linux desktop | Registered mail app, paired Thunderbird, interactive Mutt or NeoMutt, local notmuch index | The default handler needs xdg-utils. Account settings and storage handoffs require GNOME Control Center. |
| Headless Linux | Local preview and optional local notmuch search | No background terminal sends. An interactive terminal needs a graphical session, a recipient, an ASCII subject and `x-terminal-emulator`. |
| Android | Local preview, account settings, foreground mail handoff and reviewed shared text | Unlock the device and keep Holon visible to open the client. Android uses [ACTION_SENDTO](https://developer.android.com/guide/components/intents-common#Email). There is no inbox provider or direct send on the phone. |

**Desktop inboxes.** Enable account listing and plain-text reading separately. A selection lasts 14 minutes. The helper keeps internal IDs and checks workspace, client and selected identity on every message reference. Search returns up to 12 headers. Apple Mail, Outlook, Graph and Thunderbird check up to 75 Inbox messages. Local notmuch searches the configured index, which may span multiple accounts. Choose it only if that entire index is appropriate. No new index is built. The Graph adapter uses the existing Microsoft Graph PowerShell context with delegated `Mail.Read` and [the signed-in user's Inbox](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0). It cannot establish consent. If that context is unavailable to the helper, the reader stays unavailable.

**Terminal clients.** Choose Mutt or NeoMutt explicitly. The helper writes a private draft in a temporary directory, starts the chosen client with `-H` only in a visible terminal with a TTY, and schedules cleanup after five minutes. A helper crash can leave that temporary file behind. Delete the draft from the client if you no longer want it.

### Pair Thunderbird on a desktop

Use a test profile for the initial trial. The optional extension requires Thunderbird 140 or newer, Node.js and Python 3. Run this from a trusted, fixed Holon checkout on the host as the signed-in user. Substitute `python` for `python3` where appropriate.

```sh
python3 app/thunderbird/pair.py
```

Install the printed XPI using **Add-ons and Themes → Install Add-on From File**. Review its native messaging, account, message and compose permissions and restart Thunderbird. Pair only one profile. The extension has broad permissions inside that profile. A local, per-launch connection links it to the desktop helper. Holon checks workspace grants separately. The launcher uses the checkout path, so run pairing again if you move it. Remove the extension and run `python3 app/thunderbird/pair.py --remove` to unregister the launcher.

**Save and send are different buttons.** A verified draft requires a [Thunderbird save receipt](https://webextension-api.thunderbird.net/en/mv3/compose.html#savemessage-tabid-options). Direct send is off by default and requires its own workspace grant. Inspect the selected identity, recipients, subject and plain text before approving. Holon checks the actual composer again, including attachments and edits. Client-added signatures or formatting can prevent confirmation. A send receipt indicates client submission. It cannot guarantee delivery.

**If the result is unknown**, inspect the open composer, Drafts and Sent in Thunderbird. An uncertain send blocks further direct sends across this deck, even after restart. Acknowledge the check in the originating workspace. Holon never retries automatically. Revoke access through **Access & clients → Save access**. Revocation cannot recall an already submitted message.

## Wrench in the deck

Holon is the agent for Wrench. Choose a model once in **Connections**. **Home → Mail & Body** shows the Chat model when you enable observations. **Ask Holon about this device** prepares an editable question in Chat and leaves existing drafts alone. When you send it, Holon can call `deck_health` and interpret the fresh report in the same conversation, using the model active for that turn. If that model runs remotely, the report goes to its provider. Switching models in Holon requires no Wrench setup.

On desktop and Android, send the unchanged question in regular Chat or Step for a focused check. Holon asks for one reading first, then gives the model the question and fresh result without replaying the conversation. Step still asks for approval. The answer stays in the same chat. Edit the draft, attach a page, share a window or include a saved procedure to use the usual conversation context.

**Measure now** and hourly sampling run locally without a model request. Enabling Wrench does not create another agent, copy a key or start a new service.

The existing host helper measures the physical host. Holon keeps container storage separate and reports no remote model-server measurements. The desktop integration packages the [Wrench 3.2.0 trend functions](https://github.com/sunkencity999/wrench/blob/940a4ec3a9f480273ae82d40576ff203fc483296/wrench/forecast.py) at a pinned revision, checks the packaged digest before executing the isolated Python code and uses no external Python packages. Android implements the same calculation in Kotlin. A missing runtime or failed integrity check leaves current readings available. The standalone Wrench agent, database, configuration and schedules are untouched.

- **Current observation** uses `deck_health` or **Measure now**. Supported signals include system volume and memory headroom, desktop CPU, phone thermals and battery where available. A Mac can report Time Machine backup age. Linux checks supported fixed-inode storage and PipeWire. Windows checks the audio service. Missing counters stay unknown.
- **Scheduled readings** require both Heartbeat and the separate monitoring switch. Heartbeat owns the schedule. The device keeps up to 168 readings and compares at most seven days, starting from each workspace's opt-in. The file is pruned on sampling. Pausing monitoring can leave older local entries on disk until the next sample. Sleep and background limits can leave gaps.
- **Forecasts** need at least eight readings across six hours on the same platform and capacity. A projection to 95% usage requires high confidence and positive growth. The chart shows up to 48 readings, with recent values listed in text. Review the observation time, comparison and confidence before acting. Persistent warnings do not generate a fresh alert at every check.
- **Maintenance** offers a reversible, device-wide pause for scheduled page refresh. Current refreshes may finish. Manual checks, saved pages and other Heartbeat work remain available. Holon verifies the stored policy and restores its previous value on a failed check. Resume through the same panel. Storage cleanup opens the operating system's settings for a person. Other system changes remain recommendations.

## Upgrade, rollback and release checks

The new `holon-native-v1.json` file lives beside engine data in the PRE home or Android app's private data directory. It holds device-local preferences, numeric observations, a bounded action log and unresolved send state. Existing settings, sessions, memory and Learned Skills keep their existing formats. Workspace copies carry no grants. An older build ignores the new file. Preserve it during rollback, especially if there is an unresolved send. Keep the matching helper and desktop build together. A disconnected or older helper cannot provide the new host actions.

| Phase | Gate |
| --- | --- |
| 0. Discovery | Check defaults, expired access, client removal, a restricted or outdated helper and two independent workspaces. |
| 1. First use | Run the sample conversation. Confirm the review card, no mailbox scan, no baseline and no external action. |
| 2. Evidence | Use test accounts with identical subjects. Confirm separate references, plain text, known sensor units and absent readings. |
| 3. Review | Test keyboard navigation, narrow screens, inert HTML in a message, cancellation, history replay and a single reviewed summary. |
| 4. Controlled actions | Verify edited recipients, expired approvals, failed save, missing send receipt, duplicate clicks and restoration after a failed policy check. Use a test mailbox and controlled recipient for any live send. |
| 5. Rollout | Compare existing data before and after update and rollback. Try a Mac, Windows plus WSL, a Linux desktop, Galaxy Flip and S80 before enabling each adapter broadly. Keep the integrations opt-in. |

The automated suites use disposable data. See [native tests](../tests/desktop-native.cjs), [Windows fixtures](../tests/windows/mail.cjs), [staged PRE dispatch](../tests/desktop-vision.cjs), [shared UI](../tests/browser/native.cjs), [Android engine tests](../android/engine/src/test/kotlin/holon/engine/NativeTest.kt) and [Android device checks](../tests/android/native.cjs). Fixture tests cannot establish that a particular client version, local policy, OS permission or mailbox will accept an operation. A live hardware and mailbox trial remains a release gate.
