# Living in Holon

Open **Home** beside the composer. Choose **Style → Look → Hadal → Apply layout**. Write a sentence in the composer, tap **Catch a thought** and save it as a decision. Then use **Hold my place** to leave yourself one next step. When you return, **Resume** brings back the checkpoint. You decide when to send anything to the model.

## Choose a look

Your existing choice survives an update. Original **夜光 yakō** remains the default. **Settings** also lists all twelve looks. Switching the look keeps an unsent composer draft in the same window. Save sheet edits before changing it.

**Connections** follows the current look on Android, macOS, Linux and Windows. A temporary preview also applies to Connections. Opening PRE separately keeps its own theme.

On Android phones in **Yako** or **Yako II**, swipe vertically through a long reply or tap **Expand** above the conversation. The ring folds into a small mic beside **Connections**. Hold it to speak as usual. Tap **Full mic** or use Android **Back** to bring back the ring. A new conversation starts with the full ring.

| Look | A place to start |
|---|---|
| Yako | The original cockpit, voice ring and live gauges |
| Yako II | A second cockpit with brighter type and warm highlights |
| Hadal | A nautical chart with waypoints for an empty space, a saved sheet and a checkpoint |
| Riso | Paper, print textures and a desk for writing and reviewing decisions |
| Relay | High contrast controls for voice and field notes |
| Canopy | Branching illustrations and quick observation capture |
| Kintsugi | Warm ink and gold for reflective writing |
| Orrery | Orbital drawings and a shortcut to Recall |
| Strata | A field notebook with contour lines |
| Monolith | Monochrome, compact instrument graphics |
| Ghost | A quiet workspace without an illustration |
| Plain | The original simple chat page |

Yako, Yako II and Plain open in Chat. The other looks open on Home when idle with an empty composer. You can switch between Chat and Home without changing the conversation. Active turns and approvals bring Chat forward. The full dashboard is shared by desktop and Android. Older Android devices using the basic page keep their lightweight chat view.

## Return to a project

- **Switch space** names the current conversation or starts a separate one. Each space has its own sheets, decision list and checkpoint. Choose a return look and optionally narrow the tool policy to text only or step review. Spaces share the same engine, configured connections and long-term memory. They are organizational boundaries.
- **Hold my place** can include the composer draft if you select that option. Restoring a checkpoint leaves the text in the composer for review. Replacing a saved draft keeps the previous draft as a sheet.
- **What changed?** lists edits, the newest checkpoint and background activity since you last marked the changes reviewed. The briefing is assembled on this deck.
- **Desk** captures text, a reply or a reference to a file the agent just created. Pin a sheet, compare it side by side, read Markdown or branch one of its ten previous versions. A file reference leaves the original file in place. Resolving a decision removes it from the open list. Discuss places your chosen text in the composer.
- **Checklist** turns a sheet into a custom progress widget. Choose this type on the Desk, write one item per line and pin it. Tap the widget on Home to check off items.
- **Recall** searches this space and up to 40 matching engine memories. Expand a memory for an excerpt of up to 4,000 characters and related sheets ranked by shared words. Copying the excerpt creates an editable draft. Manage originals in Connections or PRE.

## Leave a draft running

In **Tasks**, check the request and select **Start background task**. The configured model receives that request with a drafting instruction. Provider costs and retention may apply. Only one background request can run at once, for up to two minutes and 1,536 output tokens. It has no tools, chat history, memory or delegated permissions. You can close the page while the engine runs. If Android stops the engine or the desktop service restarts, check the receipt. Interrupted requests are never replayed automatically.

Use **Stop task** in Tasks to cancel the draft. The main Stop control is for foreground work. Reopen Tasks to read the result and use **Save to desk** for a durable working copy. Save important results before moving devices.

## Customize the deck

**Style** previews the reading size, typeface, density and three Home shortcuts for each look. Set a function key on a connected keyboard to open a view or capture text. The key works while the page has focus if the operating system delivers it. Keep the push-to-talk key separate.

Use **Ask Holon to design** to put a request in the composer. Add your preferences, send it and choose **Preview last reply** under Style. Review the controls and use **Apply layout**. A style can only choose among built-in values. **Copy settings to field** and **Preview imported style** let you exchange this JSON without sharing conversations, workspaces or credentials.

Ctrl or Command + Shift + J captures the composer in the active window when available. In the optional desktop companion, use **Catch in Holon** to open typed or pasted text in a new composer. The browser can retain the link in its history. Avoid secrets.

## Move a sheet between devices

Choose a sheet and **Hand off**. You can copy the portable JSON yourself and review it in **More → Hand off** on the receiving deck. The envelope contains only a format identifier, title and text. Keep it under 4,000 characters including JSON formatting.

For paired delivery, follow the [pairing instructions](../android/V1.md#pair-one-desktop) and start the desktop relay with `node android/pre-bridge.cjs --handoff`. Set `AMBIENT_PORT` if the dashboard uses a port other than 7750. On desktop choose **Offer sheet to phone**, then **Get offered sheet** on Android within ten minutes. In the other direction, choose **Send sheet to desktop**, then **Check incoming** on desktop. Review the text and save a copy. Clear the desktop inbox before receiving another sheet. Withdraw an offer to remove the stored copy.

This is a manual snapshot. Edits on one deck never overwrite work on another. No ongoing synchronization is enabled.

## Storage and recovery

Save work before closing the app. Unsaved sheet edits are held in this window only. Holon stores workspace data separately in `studio-v1.json` beside the dashboard settings. It checks the file revision before saving. If another window wrote first, review your text and save a branch to keep both revisions. At the 2 MiB workspace limit, export your work and remove unwanted sheets before retrying.

**More → Export workspace data** shows the raw data for every space, including saved drafts, versions, task references and handoffs. Keep it private. Desktop backups and [Android recovery](../android/V1.md#recovery-and-testing) cover the workspace file. Task results are stored separately in the engine's local `holon-briefs` folder and excluded from Android portable recovery. Sheet text, model requests and conversations may contain sensitive information. Protect exports accordingly.
