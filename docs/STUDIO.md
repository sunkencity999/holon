# Living in Holon

Open **Home** beside the composer. Choose **Style → Look → Hadal → Apply layout**. Write a sentence in the composer, tap **Catch a thought** and save it as a decision. Then use **Hold my place** to leave yourself one next step. When you return, **Resume** brings back the checkpoint. You decide when to send anything to the model.

## Chat history

Choose **History** beside **New** in Chat. Each deck lists its own saved chats, most recent first. Search by the opening words or title. On the full deck you can also search by the date as shown.

- **Read** previews the dialogue as plain text, 40 messages at a time. Use **Older messages** and **Newer messages** to move through the transcript. A long message may be shortened in the preview. This view leaves your conversation in place, keeps images offline and runs no tools.
- **Select a title** to resume that chat, or choose **Open** on the basic Android page. Finish any active work and save or clear your draft first.
- **Delete → Delete permanently** removes just that local transcript. To delete the current chat, open another one or start a new one first. Close other windows using the chat. If the transcript changed, refresh the list and review it again.

Deletion has no undo. Saved memories, workspace notes, Learned Skills, existing backups and copies on other devices are separate and stay in place.

## Living Presence

Open **Home → More → Living Presence** in the full 1.17 deck. Start a session when you want to share an app or listen continuously. You can turn off activity cues. No workspace conversion is required.

### Follow one window

On macOS 14 or later, the native app offers a window picker when built with a recent SDK. The OS may ask for screen recording access. On Windows, Linux or macOS you can also use a browser that supports window sharing on a secure origin such as localhost. Holon declines monitor and tab captures. Some display servers only offer monitors.

1. Close private material in the window you intend to share. Select **Choose a window**.
2. Ask a vision-capable model for guidance. Try “Point to the page size control. Leave the document as it is.”
3. Check the marker on the preview. Its position is an estimate. A marker never sends a click.
4. **End** stops the job. Sharing also expires on completion, disconnect, hiding the desktop page, 60 image updates or two minutes after selection.

The deck compares frames locally about once per second at up to 1,024 pixels on the long edge. The harness receives the first image and changed rectangles. Only an inference consumes an observation. A resize, several changes between inferences or a request through `window_view` can deliver another full image. The share has no audio track. Holon keeps these frames out of saved chat. Your configured model provider can receive the images and its retention policy applies. A saved reply may describe what was visible.

In Android **Ask**, select **Follow app changes**. Ask Holon to open the app and read its controls. An authorized screen read anchors a single accessibility window. Changes to button labels and selected or disabled states can accompany the next inference. Password fields, focused editing, the keyboard, protected apps, Holon itself, a window change, takeover or loss of supervision end observation. This feed sends no Android screen pixels.

**Scope matters.** This grant limits the observation feed only. Explicit screen tools, web pages, and screenshots retain their own permissions. Choose Step for reviewed actions.

### Talk and correct course

Choose **Show me** for guidance or **Step** for reviewed tools. Set mic release to **Send**, clear the composer and choose **Start hands-free**. Enable spoken replies separately to hear answers. Speak one request, then pause. The mic waits while Holon works and while replies play. Anyone nearby can trigger a request. The configured recognizer may receive audio.

Local desktop speech supports rolling previews. Android supports partial results with a compatible recognizer. Only the completed transcript submits. Say “stop listening” while listening, press End or switch away. Five minutes, extended silence or a new draft also end the foreground session. Android's screen-off voice service remains separate.

During a tool turn, type a correction or hold the talk button and speak. Try “Leave the file in place and just show me the folder.” Holon interrupts the model round where supported, dismisses pending reviews and skips obsolete actions before dispatch. Stop ends the whole job. Already submitted actions may finish. Check the result before retrying. Corrections stay within the turn budget. Voice never approves a pending step.

The shared activity indicator follows the theme and reduced motion preference. Android highlights the target control. Desktop helpers show the phase of a computer action and retain the Stop latch.

### Performance lab and routes

Enable measurements for this device and workspace. The lab keeps up to 90 runs locally. It excludes private guidance, prompts, audio, images, URLs, arguments and tool results. **Export measurements** shows the local JSON. **Clear measurements** clears only these records.

Repeat the same task and model for each comparison. Rate outcomes yourself.

| Benchmark | Evidence to check |
| --- | --- |
| Find a document | Inspect the saved copy, revision and size. |
| Edit a slide | Reopen a disposable copy and check that only the intended slide changed. |
| Set a reminder | Read back the date, time and number of matching reminders. |
| Research | Compare the answer with the cited source. |
| Recover | Change the target mid-task or introduce a dialog. Check that the obsolete action did not run. |

Median and p95 use available samples for each milestone. Speech timing begins at release. First tool success and a user-verified outcome are separate measures. Rate the first marker separately. Browser heap and battery change are estimates where exposed. Stop acknowledgment confirms receipt. It cannot prove a remote action rolled back.

Holon prefers authorized native actions and files before browser, accessibility and visual coordinates. Enable route suggestions to use the last 12 rated outcomes per task and method. A candidate needs two verified wins and a smoothed score of at least 65%. A suggestion can influence tool planning and the automatic route for a Learned Skill. An explicit skill route and previously confirmed local runs take precedence. Existing permissions still apply.

### Device sync

Open **Home → More → Device sync** on each deck. Exchange selected copies in either direction.

1. Generate a fresh pairing code on one deck and enter it privately on the other. Keep it separate from the transfer. Compare the fingerprints together. Trust lasts for the open page and workspace. Use **Forget pairing** on each device to end it.
2. Review and select project sheets, memory excerpts, recent conversation, curiosity findings, a checkpoint, workspace identity or current skill definitions. Remove secrets from free text before sharing. The deck excludes provider settings, approvals, skill runs and background schedules.
3. **Encrypt selected** creates an authenticated AES-GCM copy. Transfer the encrypted text manually or use the existing paired PRE relay with `--handoff` for small packages. The relay allows 4,000 characters including its wrapper. Manual transfer supports 40 items and 64,000 bytes of JSON.
4. Review the copy on the receiving deck. Select items to save. Identical copies are skipped. A conflicting skill name stops the entire save. Skills begin at revision one with no run history. Other items become unpinned Desk sheets. Optional checkboxes fill an absent checkpoint or blank workspace name and theme.

No automatic background exchange runs. Read imported instructions before using a skill. Each deck retains its own permissions, configuration, original history, memory and skill revisions.

<a id="adaptive-intelligence"></a>

## Adaptive Cognition

In 1.15, open **Home → Mind** or select the **Mind** gauge in Yako. The panel is shared across themes. Each model and endpoint has its own preferences on this deck. Switching back brings those preferences back too.

**Check model** asks your configured server for metadata. It does not generate an answer. **Refresh** rereads performance and settings. A server value for context describes the window available to the session. If the server goes offline, **remembered** means the last observed size for this model and server. A training maximum can be much larger than a loaded window. On Android a local loader can round the selected size to a supported value.

**Output limits** apply to each answer, including reasoning. A saved limit stays in force, even on a local network. The remaining window or a smaller task budget can further limit an answer. Desktop PRE and Android recognize private networks, container hosts and Tailscale addresses. Location is a budgeting hint. If a private endpoint forwards to a paid service and has no saved limit, select the paid gateway option. For a custom limit use Connections. This does not change routing, credentials or network permissions.

### Sampling and reasoning

Automatic sampling uses the current request and the kind of tool being used. The classification is a local heuristic. Review the last request in Mind to see what Holon requested. Edit the values for this model or switch off adaptive temperature to use server sampling.

| Task | Initial temperature |
| --- | ---: |
| Computer control | 0.15 |
| Tool selection | 0.30 |
| Code and repair | 0.35 |
| Research | 0.45 |
| Reflection and morning review | 0.50 |
| Conversation | 0.65 |
| Creative work | 0.80 |

### How much to think

| Mode | Behavior |
| --- | --- |
| Reflex | Favors a direct response. Starts at up to 128 reasoning tokens for routine work. |
| Adaptive | Uses the task, selected procedure and tool results to set the pace. Default for new profiles. |
| Deliberate | Checks assumptions and raises finite targets to at least 1,024 tokens. |
| Deep | Leaves the reasoning target open and asks for careful verification. |
| Model native | Leaves reasoning to the server. Temperature has its own setting. |

Existing Automatic, Fast, Deliberate and Model default preferences map to Adaptive, Reflex, Deliberate and Model native. Earlier measurements and open trials still load. Model preferences belong to this device and this endpoint.

Open **Reasoning targets & server controls** to tune each category. Initial targets are 32 for greetings, 96 for conversation, 128 for device control or tool selection, 512 for multi-step or creative work, and 2,048 for code and repair. Research and reflection start open. Enter −1 for open or 0 to request a direct answer. A reasoning target never replaces your answer limit. Tool failures can raise a finite target to allow a fresh assessment.

**Detect automatically** uses the options reported by the model service, including LM Studio reasoning levels, compatible effort settings, Ollama thinking controls and supported llama.cpp budgets. The bundled Android runner can receive a per-request budget. A model may still lack the template needed to enforce it. **Guidance only** shapes instructions. A server without controls may still generate hidden reasoning. If you know that a local server supports an unadvertised option, choose that option manually. Holon sends it with your next regular request. **Check model** never submits a trial prompt.

A parameter-specific HTTP rejection before streaming can trigger one retry without the rejected control. Holon keeps independent settings and never reruns a tool as part of this fallback. Three measured violations of an explicit reasoning budget or off request, allowing 32 tokens of tolerance, pause that control. Effort levels alone do not imply a hard cap. Use **Try controls on next request** after a server change. On services without reported counts, estimates are informational and cannot trigger this pause.

### Following a task

The dial changes with the requested approach. A pulse signals Reflex. The inner ring marks focused work, layered arcs mark planning or deeper thought, a reverse sweep marks reconsideration, an outward trace marks an action, a scan marks verification, and breathing rings mark reflection. Reduced motion keeps the caption and still dial. These cues describe what the harness is doing and cannot reveal a model's private reasoning.

A selected Learned Skill stays subject to normal permissions and checks. The engine can use the reviewed steps directly, reassess after a failed action and check the outcome before moving on. It watches for long or repeating deliberation in the current request. It can pause identical failed actions and unchanged screen observations. Repeated blocks lead to an answer-only round. A paused operation may have had an effect earlier. Check the actual result before trying again.

### Performance and Heartbeat

First response measures time to visible text or a tool call. Generation speed uses server timing or streamed token counts when available. **Compare by task** separates totals for reasoning, answers and tool arguments from average latency, tool outcomes, reassessments and cutoffs. A single-word answer can show a large reasoning percentage with little delay. The ≈ mark indicates estimates. Older samples can lack a separate answer count. A successful tool operation alone cannot prove that the user's goal was met.

Heartbeat looks for repeated overhead within comparable tasks. A reasoning trial needs at least five requests in a category. At least 60% must take 1.5 seconds or more to first response and spend at least half their output and at least 256 tokens on reasoning, reaching the category target. The check excludes open targets, incomplete replies, repeated planning, reassessments and observed tool failures. It can suggest halving a single target. It can also flag slow responses, tools that fail repeatedly, or replies cut short. This analysis makes no extra inference or web request.

Select **Start trial** only when the change makes sense. Compare similar work, including accuracy and failures, then choose **Restore previous settings** or **Keep change**. Heartbeat never applies a suggestion by itself.

Mind stores up to 80 request and tool records in `holon-mind-<digest>.json` in the private engine data directory. They contain preferences, capability flags, context metadata on Android and bounded numeric measurements with task categories. These records contain no prompt, reply, reasoning text, tool arguments or credentials. **Clear measurements** removes the performance sample. Saving preferences starts a new sample. Turn off **Keep local performance measurements** to stop collecting it. None of these controls clears conversations, memory, Learned Skills or the existing Heartbeat schedule.

## Inspecting web images

On Android, macOS, Windows and Linux, use Chat with a model that supports both
tools and vision. Paste two public HTTPS image links and ask “Compare the
labels in these photos. Which differences can you actually read?” You can also
ask Holon to find a chart on a public page and explain it.

Holon uses `inspect_image` to fetch and decode a picture on the device, then
sends the resized image to your configured model. For an ordinary HTML page,
the tool first lists possible image links. The agent can choose which ones
to inspect. A direct image link works best for pages that rely on JavaScript.
Ask to see the pictures too if you want the inline viewer.

* Each request can include up to three images. Each source must fit within
  8 MiB and 32 megapixels. Holon reads JPEG, PNG, WebP, GIF and AVIF where the
  device supports it. It uses the first frame and scales the longest side to
  at most 1,280 pixels, so tiny print may need a closer crop.
* The fetch contacts the public host without browser cookies or a signed-in
  session. Private network destinations are blocked, including on redirects.
  Use public links without secrets. URLs and answers can appear in chat history.
* Holon removes source metadata and keeps the image bytes out of saved chat
  history. The model provider still receives the image. For another question
  later, Holon may need to fetch it again.
* Guide runs without tools. On Android, disabling `web_fetch` also disables
  image inspection. Camera access is independent and keeps its review step.

## Holon Web

Choose **Home → Web** or press **⌘K** on Mac and **Ctrl+K** on Windows or Linux. A regular click on an HTTPS citation in Chat brings the address here for review. Opening the workspace, restoring tabs and reviewing a citation make no site or model request.

### Open a page

* **Read** opens a public page as text. Use the final HTTPS link without parameters, credentials or a fragment. The site sees anonymous requests for its robots policy and the page. The reader skips redirects, restricted network addresses, blocked paths, scripts, sign-ins and oversized responses. Select a passage to study it. Choose **Keep offline** to save a copy or **Save position** to mark your place.
* **Open** uses a separate live site view. On macOS and Linux use `./holon web` from this checkout. The Mac app also offers **Open browser window** on the empty Web start page. On Windows use `holon web` in the native install or `./holon web` in WSL. The first launch installs the optional Electron companion packages with npm if needed. In an ordinary dashboard window **Outside** opens your usual browser.
* On Android **Open** uses a separate WebView profile where supported. Older installations may open the device browser. The basic text-only dashboard does not include this workspace.
* Use the address bar in the live view to navigate. **Copy to deck** brings a selection, or up to 48,000 characters of visible text, back for review. Check the excerpt for private details before keeping or sharing it. An ordinary site can show inaccurate or malicious text. No scripts, passwords or cookies are requested by the research model.
* **Search DuckDuckGo** sends your terms to that service. Holon excludes query and fragment addresses from Web history. The browser or service can retain its own record. A live profile keeps site data across visits in the same workspace. Websites have no deck bridge, and webcam, microphone and location requests from live sites are denied. Complete sign-ins and sensitive transactions yourself. In Solo, downloads use a desktop save dialog or an Android handoff to your browser.
* **Private reader** uses temporary text tabs. Leaving Web discards them. It disables site sessions, saving, model requests and handoff. It does not hide traffic from sites or the network.

### Work with the agent

**Solo** keeps reading separate from model calls. **Together** lets you edit a selection and optionally compare it with a second loaded tab. **Save annotation** keeps one note locally. **Save to desk** opens an editable sheet. **Hand off** opens the existing portable note review. Only the reviewed title and text travel. Cookies, profiles, tab groups and permissions stay behind.

**Ask about excerpts** sends the question, reviewed text and source labels to the configured model. Open **Tasks → Continue study** to edit the prior answer and ask a follow-up. The next question includes only the text shown for review. **Discuss in Chat** puts the same reviewed text in the composer instead, for you to send as an ordinary message.

**Browse together** is for a live page in the desktop browser window (`holon web`). Open a site, choose **Together** and press **Share this page with Chat**, or press **Share with Chat** in the bar above the site. Holon asks once before it starts. From then on the site stays open beside Chat, and each message you send carries the page as it is at that moment: its address without parameters, up to 24,000 characters of its text, the passage you have selected and, unless you untick **Include a picture of the page**, a picture of the part on screen. A line under your message says what Chat was shown. This includes pages you are signed in to, so stop sharing before opening anything private. The page is given to the model for that turn only and is not saved in the conversation, though the reply is. Holon cannot click, scroll or type in the page. Sharing ends when you close the site, open another one from the deck, start a new conversation or press **Stop sharing**. A picture needs a model that accepts images. Android does not have this yet.

**Delegate** lists public tabs for one research task. Review the addresses and press **Approve research**. Holon can make two model requests, one to pick literal search terms and one to answer using up to 4,000 characters per readable page. The worker reads only those addresses with the anonymous reader. It cannot follow another link, submit a form, or use signed-in pages. The receipt lists which pages were read, matched or unavailable. Check citations against the originals.

**Tasks** shows progress. **Take over** cancels further work and brings the approved addresses back to Web. **Stop task** cancels without changing views. Already sent requests cannot be recalled. A completion alert is opt-in for each research job. Android needs notification permission. Desktop alerts require notification permission and the original deck window and workspace to remain open.

### Learned skills

Open **Home → Learned skills** on desktop or Android. A procedure belongs to one space. Try a file search, a reminder or a preview, or write your own. Each skill has a goal, steps, stopping conditions, a preferred route and a description of the evidence you expect.

1. **Demonstrate panels** records the names of Home panels you open until you finish, leave the workspace or enter an unsupported view. It captures no field values or screens. **Learn next task** observes one tool-enabled Chat turn in this window. It collects a limited vocabulary of operation names. Review the steps and add the decisions a name alone cannot capture. You can also start from a recent Pilot plan. Check it for personal details and misleading site text before saving.
2. **Run skill** or send `/skill Name` to review the route and supply details for this run. Check the exact message and choose **Prepare in Chat**. Sending it shares the procedure, details and latest correction with your configured model. An edited draft runs as regular Chat. The normal permissions, review mode, takeover and Stop controls still apply.
3. **Review outcome** keeps a model report separate from your confirmation. You can require a read after an action, a verified file receipt in the same turn, or an independent check of Heartbeat. Check the particular file, recipient or setting yourself before confirming. Missing required evidence, a rejected call or an interruption requires a correction. Check partial effects before repeating a task. A reload can end tracking and never resumes an action.
4. **Refine** creates a new revision. Each skill retains up to 12 recent receipts with your notes. A space holds up to 32 skills within the workspace storage limit. **Forget skill** removes that procedure and its receipts. Sent messages remain in conversation history.
5. **Hand off task** shows the exact text for a paired deck or a manual copy. Use **Receive copy** on the other deck and inspect it before saving and running locally. The other person can use **Share result** to return selected evidence. Approval, accounts and local confirmations stay on their originating deck. Pairing follows the same relay setup as a sheet handoff.
6. With **Heartbeat** enabled, the hourly check compares counts of skills needing review. An increased count raises a badge. Open Heartbeat in the original space for suggestions after interruptions, missing proof or repeated corrections. The scheduler gets only the count and workspace revision for this check. It never rewrites or runs a procedure.

### Reflection

In 1.13, open **Home → Learned skills → Reflection**. Enable Heartbeat and then enable Reflection for the current space. The ordinary Heartbeat schedule and its model-based morning follow-up have their own data use. Reflection itself runs locally without another model request. It runs once after 8 a.m. local time when Heartbeat can run. **Reflect now** runs this review on demand.

Try asking Holon to check the system's health during regular Chat. A successful measurement counts toward a procedure for inspecting the deck. After three verified runs and at least 75% verified outcomes, matching requests can use the remembered approach. The Chat log identifies the procedure. The model receives general operations and a suggested route with the new request. Holon still checks capabilities and approvals for that turn.

* **What gets saved** includes a random run identifier, time, task category, route, operation names, action count and outcome. Each of up to 12 opted-in spaces keeps the last 48 observations. Reflection stores no prompt, tool arguments, output text, image or screen recording. Ordinary chat history and manually saved skills retain their own data as before.
* **What qualifies** comes from completed tool-enabled turns observed by the dashboard. Private guidance, unknown tools and incomplete captures cannot teach an automatic success. A measurement, a verified file receipt or an exact short file read-back can check a mechanical result. They cannot establish whether you wanted that file or whether its contents are correct. Confirm other outcomes under **Recent evidence**, or mark a result incorrect.
* **How suggestions evolve** starts with a small fixed vocabulary and nine task categories. Reflection ranks verified routes by reliability, then by action count. A failure suspends recall until fresh proof. **Practiced** needs three verified runs and a 75% rate. **Mastered** needs six and 90%. Inactive procedures go dormant after 45 days. These labels describe local evidence. They give no tool permissions.
* **Review or reverse** a change by comparing revisions. The automatic procedure keeps up to eight versions. Restore and freeze an older version, retire it, or resume learning. Forget one pattern or clear this space's automatic procedures and observations. Pausing keeps the records. Your original Learned Skills remain separate. **Make editable copy** starts a hand-written skill from a pattern.
* **Inspect PRE patterns** on desktop lists compatible automatic tool sequences with counts of related PRE experience entries. Review and save a copy to reuse one. This only transfers recognized operation names. PRE tools, scripts and grants stay on their original installation.
* **Import SKILL.md** accepts a small Markdown file with single-line name and description fields between lines of three hyphens. Review the steps, permissions and evidence before saving. Export writes instructions only. **Sync copy** shares a reviewed procedure via the existing paired handoff or a manual copy. Use **Receive copy** on the destination and compare a matching name before saving a revision. No background replication occurs. Check free text for sensitive details yourself.

### Comparing work and reviewing changes

Open **Spaces → Fork conversation** to start a separate conversation from up to 40 recent text messages in the current one. The source remains available. No tool calls, approvals or running tasks move into the branch. The deck's ordinary shared memory still applies.

**Side by side** compares notes, checkpoints and background work from two spaces. Pin recent dialogue from each conversation if you want the last eight visible messages in the comparison. Each message is limited to 2,000 characters. These snapshots stay in the current window and clear on disconnect or when entering private guidance. Select a pane to continue the conversation. Up to three workspaces can run independent background drafts. Foreground device control remains exclusive.

**Review changes** shows recent eligible edits made through the deck's file tools. Only existing, small UTF-8 workspace files qualify. Desktop restricts undo to recognized text formats. Hidden files, newly created files, shell commands, remote changes and deletions have no automatic restore. The engine keeps up to 16 before-and-after pairs in memory, limited to 64 KiB per side. Undo checks the conversation and current contents first. Restarting the engine clears that list. Use Step mode to review proposed edits before allowing them. Keep normal file backups.

Space settings have a separate previous-value preview. Edited skills and saved sheets also offer comparisons and a restore path that creates a revision.

### Pilot and recurring workflows

**Home → Web → Pilot** lets you approve a goal for a live site. For example, choose **Drive** and enter “Find the latest project brief. Ask if there’s more than one project. Save a PDF.” Keep **Require a verified file** checked. You can also ask in Chat. **Review web task** opens the proposed goal without visiting the site.

Choose the route that has your session.

* **Prepare Drive task** opens an editable Chat draft when PRE has a desktop Google connection. Send the draft to search Drive and review the matching file and export format. A Google document defaults to PDF. For revision comparisons request TXT for a document or CSV for a spreadsheet.
* **Start Pilot** uses the live Holon Web profile. On desktop launch the browser window as described above. Sign in yourself in that profile first. A login in another browser does not carry over. On Android the live route requires WebView profile isolation.
* **Use signed-in desktop** or the Android app button prepares a Chat draft for existing computer or phone control. Send it to start. On Android unlock the phone and enable Holon Accessibility for this route. Use it when Drive or Gmail is already signed in. These routes use their own controls and approvals. Verify the destination in Downloads or Files yourself if the app cannot show it.

**During a live run** the configured model sees the goal, checkpoints and a limited view of page text and labelled controls. Visible text may be private. Pilot omits form values from its control list and blocks sensitive fields. It has no general-purpose script interface. Review each proposed click, selection and entry in the native prompt. Optional plain-link following applies to this run and site only. A site change, missing evidence, uncertain match or stalled page can pause the task. **Take over** or interact with the site to end agent control. Stopping cannot undo a request already sent.

A supervised Pilot run allows up to **60 steps or 30 minutes**, whichever comes first. Each step can execute at most one action. An invalid proposal gets one correction attempt before Pilot pauses. After step 60, Pilot can inspect the page once more and report what it sees if time remains. This last check cannot take another action. A download still requires a verified receipt.

**Recent runs** keeps up to 30 receipts in the current Web workspace, including the goal, plan, step labels and result. **Review run** allows a new assessment with the prior checkpoint. Edit the goal to resolve ambiguity. Holon checks the current page again and never replays a saved click sequence. **Forget receipt** removes the run from this list. Files and Chat history remain separate.

**File receipts** distinguish a model report from a completed download. A verified receipt records the filename, byte count and SHA-256. Check that the file is the one you wanted. Verification checks the saved bytes. A file can still contain unsafe or misleading content.

* Desktop live downloads use the system save dialog. **Show in folder** and **Review text** use the live browser session and recheck the file. Review is available for small TXT, Markdown and CSV files.
* Connected Drive downloads stay in the private deck store for the current conversation. **Save copy** exports to your computer. Uploading a copy from that conversation (up to 5 MiB) and granting one reader access by email each require approval.
* Android Pilot asks before fetching a same-site attachment into the deck workspace. The native downloader can use the site session. It rejects redirects. Use **Save copy** to choose a destination or **Use in Chat** to prepare a draft. A handoff to an outside browser cannot produce a verified receipt. The Android workspace and connected Drive transfers each have a 25 MiB download limit.

**Repeat with Heartbeat** is opt-in. Enable Heartbeat first. Choose daily or a weekday and a local hour. The next eligible Heartbeat check runs the schedule. By default it queues the goal for review. Live interaction always requires a new run. Automatic public reading uses the anonymous reader and can send the goal, URL and up to 4,000 characters each from the previous and current readings to your model.

On desktop, **Check for revisions** on a connected Drive file card opens a separate authorization for that exact file and format. **Authorize scheduled downloads** saves changed copies and reuses identical ones. For TXT, Markdown and CSV you can opt in to sending up to 4,000 characters of each changed version to the model for comparison. Schedules do not grant permission to search Drive, upload or share. Return to Pilot in the same conversation and workspace to review the latest five entries or **Remove schedule** to stop future checks. Removing a schedule leaves saved copies intact.

Existing settings, memories and conversations use their original stores. Installing the update creates no schedules. Live site access starts only when you choose it.

### Keep a workspace

* Use **Group tab** and **Library** to return to a project. Tabs retain addresses and navigation history. Only one live site is active at a time. Save unfinished forms before switching. Live pages and model jobs never restart on their own.
* **Bookmark** a page, then **Pin as web app** in Library to add it to **Launch**. **Watch** prepares a Heartbeat watch for your approval. **Follow feed** prepares an RSS or Atom address in Social. **Study** opens the local annotation and comparison tools.
* **Launch** also opens deck tools, the media player, a local text file and, on supported native hosts, an app picker. The app picker requires a selection on this device. On Android choose **Android Home → Offer Holon** to make Holon available in the system Home picker. Switch back in Android settings. The Home option is disabled on installation.
* Web uses the existing versioned workspace store. Each space holds up to 12 tabs with 10 navigation steps, 60 recent visits, 80 bookmarks, 40 annotations and three offline copies. All spaces share the existing 2 MiB workspace limit. A full or conflicting store rejects the write. Nothing is evicted from existing sheets, chat, memory or settings. **Clear visit history** only clears recent visits. Saved pages, back lists, site storage, existing chat links and task receipts are separate.
* A background job can read up to four pages, one at a time, and has a two-minute limit. Up to three background jobs can run per engine, one in each space. A stopped engine leaves an interrupted receipt. Web history, kept excerpts, annotations and research references may appear in workspace exports. Keep these backups private.

## Smart Pull

Open **Settings → Smart Pull** or **Home → More → Smart Pull** while Chat is idle. Opening the panel checks the device and its local model service. It uses a bundled catalog of seven mixture-of-experts (MoE) builds from Hugging Face. It does not search the Hub, send your chats, or fetch weights during the check.

1. Review the recommended build, or select another that fits. Holon counts the **whole** quantized file, even though only some experts run for each token. It adds a memory allowance for the context window and model runtime, reserves space for the OS, and checks free storage and currently available memory. Close other apps and press **Check again** if necessary.
2. Press **Download** to fetch the chosen build. You can close the panel and keep using your current provider. Reopen Smart Pull to check progress.
3. Press **Test & switch** to load the candidate and ask it for a single fixed reply, without chat history or tools. Holon saves the new connection only after the check succeeds. This checks basic inference. It cannot establish whether a model handles your tools, images or long tasks well.
4. **Restore previous model** returns to the connection you had before Smart Pull. It leaves downloaded files in place. Manually reconfiguring the provider can replace this restore point.

**macOS, Windows and Linux** use the host's memory and home volume. Container installs need the connected Holon desktop helper. Start a local [LM Studio server](https://lmstudio.ai/docs/developer/rest/download) on port 1234 or [Ollama](https://huggingface.co/docs/hub/ollama) on 11434. The service must be reachable by the deck without a token. Smart Pull tries LM Studio first and never forwards your existing provider credentials. The local service manages its own download, model directory and verification. A different model volume, GPU memory, offloading and runtime context limits can affect actual fit. The context shown is a target. Ollama uses its configured context.

**Android** needs the full ARM64 app and Android 9 or newer. The app downloads a pinned GGUF revision, verifies its SHA-256 checksum, and checks the file again before the trial. On metered networks the download button names the network and transfer size. A cancelled transfer can resume. The phone runs one model at a time, so testing may unload a previous on-device model. If the test fails, the previous selection stays saved and can reload on the next turn.

## Choose a look

**夜光 yakō** is the default. In **Home → Style** or **Settings**, choose Yako II or any of the nine other palettes. All eleven use one working dial, the same seven presence states, the machine’s live readouts and the same controls. Each palette moves differently. The outer arcs sweep during thought, step through actions and settle into stripes when Holon needs approval. A short ripple marks a change of state. The small light by the status label follows the same rhythm when the full dial is hidden. With reduced motion enabled, all eleven keep the state text, colors and shapes without animation.

**Home** keeps the return point and the same three default shortcuts in every palette. Existing style profiles keep their own font, text size, shortcuts and key bindings. Changing the palette keeps the current conversation, unsent text and your place in Chat or Home. Save sheet edits before changing it.

**Connections** follows the palette on Android, macOS, Linux and Windows. A temporary palette preview also applies to Connections. Opening PRE separately keeps its own theme.

**On a wide desktop**, choose **Expand** above the conversation to give longer replies more room while keeping the dial and live readouts nearby. Choose **Restore** to return.

**On Android phones**, swipe vertically through a long reply or tap **Expand**. The ring folds into a small microphone beside **Connections**. Hold it to speak as usual. Tap **Full mic** or use Android **Back** to bring back the ring. A new conversation starts with the full ring.

| Look | A place to start |
|---|---|
| Yako | The original cockpit, voice ring and live gauges |
| Yako II | Brighter type and two interwoven light trails |
| Hadal | A sonar sweep and a nautical chart with waypoints for an empty space, a saved sheet and a checkpoint |
| Riso | Offset dots of ink, warm paper and an illustrated ferry |
| Relay | Amber signals passing between contacts and a radio scale |
| Canopy | A green dial with unfurling leaves |
| Kintsugi | Light following a seam of gold |
| Orrery | Orbiting lights and a ringed planet with moons marking your progress |
| Strata | A field notebook with rolling contour lines |
| Monolith | A ring of machined vanes on charcoal |
| Ghost | A moving ink hand on white, without a Home illustration |
| Plain | The original simple chat page |

On a fresh launch, original Yako and Plain start in Chat. Yako II and the other palettes show Home when idle with an empty composer. Active turns and approvals bring Chat forward. Plain remains the fallback when a theme cannot load. Older Android devices using the basic page keep their lightweight chat view.

## The front page

**Home** starts with a return point, your most recent edit or an empty workspace. The highlighted beacon in Hadal and moon in Orrery follow those three states. **Today** shows what the deck noticed since you last looked. Check Home during a pause and return to Chat to continue reading where you left off.

Choose **Style → Focus** to hide the artwork, or turn on reduced motion in your operating system to keep the voice dial still. Its color and caption still follow the deck.

- **From Heartbeat**, when it is on: up to two health notes, watched pages that changed in the last three days, this morning’s review and the newest findings of a curiosity thread. Each opens the page it came from. With Heartbeat off there is one button to review its terms.
- **Waiting on you**: decisions still open on Desk and posts in review.
- **Worth watching** and **Worth reading**: the newest videos and posts from this space’s public sources. Nothing is read from a source until you press **Refresh**, or tick **Refresh when I open Home, at most hourly**. A video is a title in the viewer until you tap to load it.
- **Ask Holon to brief me** writes those lines into the composer as a draft. You send it, or not.
- **Around you** appears once Heartbeat is on. See [Surroundings](#surroundings).

The first time a new desktop deck opens it shows **Welcome to Holon**: five short steps for talking, choosing a look, Heartbeat, a few starter sources and the idle face. Nothing is turned on by reading it. **Skip for now** closes it for good; **Home → More → Setup guide** brings it back. On Android and on a deck that already has work, a **Set up this deck** card on Home offers the same guide. A kiosk can be installed with `HOLON_WELCOME=0` so that it never opens by itself.

### Idle face

**Home → More → Idle face** lets the deck rest after 2, 5, 10 or 30 minutes without input: a clock, the date and one quiet line that changes every few seconds. The lines are counts and states — “2 decisions waiting”, “Morning review is ready”, “Running on battery” — never the text of a note, a post or a report. Any key, tap or pointer movement wakes it and the key is not typed. A turn in progress, an approval request, playing media and speech keep the deck awake. It is off until you choose a time.

### Shelf

**Desk → Shelf** keeps a public page as plain text for reading offline. Give it an HTTPS address without a query or fragment; the engine reads that one page as text (no scripts, images or cookies; the site’s robots rules are respected) and saves up to 48,000 characters as a document on Desk, with the address as its source. A kept page is a copy from the day you kept it. Posts on the front page offer **Keep page** for the same thing.

### Voice

On macOS, Linux and Windows the deck can read its replies aloud. Turn it on under **Home → More → Voice → Speak replies aloud**, or in the first step of the guide. A reply is read as speech: code, tables and addresses are skipped (“Code is on screen”), and a long reply is cut short with “The rest is on screen.” The talk key, **Stop**, **Escape**, a new turn and switching conversations all stop it. While it speaks the deck’s state is **speaking**.

The voice is the deck’s own when it has one: [Piper](https://github.com/OHF-Voice/piper1-gpl), running on this machine in a small service only the dashboard can reach. The words of a reply are not sent anywhere. Install it with `holon mouth` on native Windows, or `./holon install --mouth` (optionally `--mouth-voice en_GB-alba-medium`) for the container deck on macOS, Linux and WSL; the voice (about 60 MB) is fetched once from Piper’s collection. Without it the deck uses a voice the system reports as local, if there is one. Piper is installed from its own published packages under its own licence (GPL-3.0) and is not part of Holon’s source. Android speaks through the app’s own voice settings.

### Surroundings

With Heartbeat on, **Around you → Notice my surroundings** lets the deck note what changed around it at each check: the kind of link (Wi-Fi, Ethernet, mobile data, offline), whether the computer is on a network this deck has been on before, and battery or mains power. The notes are fixed phrases such as “On a network this deck has not seen before.” and they also appear on the idle face.

Holon does not read a Wi-Fi name, a list of nearby networks or a location: on a computer a network is told apart by a salted hash of its gateway’s hardware address, kept only on this deck, and a phone is not asked which network it is on. The model is never given any of it. Notes are kept for a week. **Stop noticing** or turning Heartbeat off forgets the networks. A deck in a container sees the computer only through the desktop helper (`--desktop`).

## Social

Open **Home → Social** on the full dashboard. Each space has its own sources and queue. Public RSS addresses can use a format selector such as ?format=rss or ?feed=rss2. Private links and arbitrary query strings are unsupported. Changing a theme keeps both. No social API keys are needed.

1. In **Feed**, enter a Bluesky handle such as @bsky.app, a Mastodon hashtag such as #opensource, `hn` for the Hacker News front page, a YouTube channel as `yt:UC…` (or paste its channel address), or `rss:` followed by a public HTTPS feed address. Choose **Add source**, then **Refresh feed**. Refresh sends the selected names to public.api.bsky.app, mastodon.social, hn.algolia.com, www.youtube.com or the feed’s own site. It requests up to ten recent posts per source, for up to eight sources. Holon shows text excerpts and skips some labeled posts. A public feed may still include sensitive or misleading material.
2. Filter locally, open the original, keep a copy on Desk or choose **Write about this**. The source link travels with the post. The reference text stays out of the caption. A failed refresh keeps the last successful results for that source. Removing a source clears its cached posts. Saved copies and drafts remain.
3. In **Write**, compose a caption, add a public link and prepare separate media notes or alt text. **Use last reply** brings in a Chat response. A saved sheet also offers **Make post**. Use **Save draft** to keep work across restarts. Unfinished edits use local browser storage when available. They can disappear if the dashboard address changes or browser data is cleared.
4. **Draft with Holon → Request a suggestion** sends the caption, link, direction, media notes and any attached reference text to the configured model. It runs as a text-only task with no tools. Check the result in **Tasks** and choose **Save as post** to add a separate draft. Review model suggestions and attribution carefully.
5. **Review post** saves a snapshot in **Queue**. Copy the text or open the [Bluesky composer](https://bsky.network/docs/intent-links/). Opening it sends the caption and link in the URL, which may appear in browser history. On desktop, preview one local photo or video and share with the file where the browser supports it. Otherwise attach it at the destination. On a current Android WebView, **Choose photo or video** opens the Android document picker and Sharesheet. The receiving app may ignore the caption. Add alt text separately.
6. Verify the account, audience, media and final text in the destination app. Publish there and choose **I published this** in Holon to record your confirmation. Closing the other app or canceling leaves the post in Review. Check the destination before retrying. Holon never schedules posts, reads login cookies or simulates a Publish click.

Social saves text and links in the workspace. Attachments stay out of the workspace, model requests and exports. Selecting a destination in the system share sheet gives that app access to the selected material.

## Media in Chat

Try asking “Find a public video of a deep-sea dive and a photo of the same animal.” Holon can send up to 12 selections directly to the CRT under its reply using the present_media tool. Supported links in the answer also work. For a fresh request like this one, the first item loads inline when the answer finishes. Videos wait for **Play**. Use **‹** and **›** to switch items.

To wait for a tap every time, select **Home → Style → Requested media → Tap to load** and **Apply layout**. This preference stays in this browser or app. Unsolicited links and reopened conversations always start on standby. Desktop can recover supported media references from saved PRE galleries without running the HTML. Local files must still exist.

- **Load image** displays a still or animated image. **Load video** opens the player. Press Play when ready. **Expand** gives the viewer more space. A small phone can start in the larger view.
- **Inline** puts the player back in the feed. **Close** unloads it and brings back the channel selector. Escape or Android Back steps out of the viewer. Switching chats or starting a new turn also closes the player.
- **Source ↗** opens the original link externally. Use it if the site blocks embedding, the device lacks the codec or an older Android WebView cannot isolate the YouTube player.
- Tap a suggested video in the YouTube player to open its link in your browser or YouTube app. Returning to Holon brings you back to the conversation. If the deck went into the background, the original player will have closed.

The full dashboard recognizes HTTPS YouTube watch, short, live and share links with video IDs and optional start times. It also recognizes direct HTTPS links ending in MP4, M4V, WebM, JPEG, JPG, PNG, GIF, WebP or AVIF. Links inside code blocks, quotations, private guidance and your own messages do not create a viewer. The basic Android page stays text-only.

The waveform is drawn locally. Preparing the first requested item or choosing to load connects your device to the media host or YouTube’s privacy-enhanced player. The site can see your IP address and may receive cookies according to your browser settings. The YouTube frame receives the deck’s origin and the requested video ID and start time. Holon does not attach your conversation or deck token. Media links themselves can include private access codes. Keep those out of chat.

## Living Deck

Open **Home → Living Deck** in a workspace to see available sensors and permissions, opt into **Senses** or **Dreams**, and set **Judgment** preferences. **Standing Orders** lets you approve an expiring folder watch, daily check, temperature rule, local event or Android app notification. Read [Living Deck](LIVING-DECK.md) for setup, review, model access and how to pause or remove these records. The original Heartbeat and Reflection controls remain separate.

## Heartbeat

Open **Home → Heartbeat** on the full dashboard. **Enable heartbeat** opts in for this deck, across its workspaces. The **deck_health** tool is available on demand even when scheduling is off. Ask “Check the health of this deck.” The tool reports live checks and suggested fixes. It cannot turn on a schedule, read a morning brief or perform repairs.

- **Every hour**, Holon checks the computer or phone first. Desktop reports the host OS, uptime, a short CPU sample, memory, system and home storage, and battery where available. Native installs read local counters. Containers use the connected desktop helper for an authenticated, read-only sample. A paused or missing helper leaves the host unavailable. Runtime storage and memory have separate labels. Android reports the phone OS and patch level, uptime, network type, available system RAM, data volume, battery condition, and thermal status where supported.
- **Deck services** include the configured model where a passive probe is available, desktop speech and control availability, or Android microphone and Accessibility status. A permission you deliberately left off can remain off.
- **At 8 a.m.**, Holon reviews up to ten recently modified memories and short excerpts from up to five conversations updated in the last seven days. At most 8,000 characters go to the configured model, which may be remote or metered. The review excludes tool results and has no tools. Filtering catches common key formats but cannot guarantee removal of sensitive information. Leave Heartbeat off if this processing is unsuitable. If inference fails, a local review looks for unfinished work. **Review today** uses that day’s single review slot.
- **For deck upgrades and service issues**, Holon checks public GitHub releases and, when there are symptoms, recent open issues. Requests use fixed public URLs. It matches symptoms locally, never places private text in web queries and labels possible matches. Results are cached for a day and refreshed when symptoms change. A failed public check is shown in the report.
- **When something needs attention**, a dot appears on Home and Heartbeat. Android also uses a generic notification if permitted. Repeated identical findings stay in the report without repeated alerts. **Discuss fix** and **Discuss follow-up** prepare drafts. Review and send them yourself. The schedule never installs an update, runs a repair or controls another app.

The desktop harness must be running, even when the window is closed. The desktop saves the time zone of the browser that enables Heartbeat. Android follows device time and uses a persistent, inexact system job. Sleep, power management, force-stop or an offline deck can delay checks. A missed review can run later that morning before noon. The latest report replaces its predecessor and is separate from saved memory and conversations. **Turn off and clear report** cancels the schedule and clears that report. It does not delete any conversation, backup or copy you made.

### Page watches

With Heartbeat enabled, open **Home → Heartbeat → Page watches** or use the shortcut in Social. Add up to six public HTTPS pages across this deck. Use the final address without query parameters, fragments, credentials or access codes. The host sees ordinary requests for its robots policy and the page. Holon skips redirects, private addresses, disallowed paths, unsupported content and responses over 750,000 bytes. Background reads use static HTML or plain text. A page that needs sign-in or JavaScript may be unavailable or incomplete.

Optionally enter a phrase such as “Android”. Holon compares sentences containing that phrase, ignoring case when matching. Filtering happens locally. The first successful read establishes a quiet baseline. Hourly readings compare up to 32,000 characters of normalized text. **Check pages** skips sites checked within the last minute. Whitespace changes alone stay quiet. Failed reads keep the last good baseline.

A change appears in Heartbeat with a before and after excerpt in **Page watches**. **Draft about change** carries the excerpts into Social as reference material. Scheduled checks never send them to a model. Removing a watch clears its text and last change. Turning off Heartbeat clears all watches as well as the report and curiosity history. Android portable backups omit Heartbeat state.

### Standing curiosity threads

Choose **Enable curiosity** inside **Home → Heartbeat**. This additional opt-in is per deck and is off after a normal upgrade. A single daily reading starts at 8 a.m. local time or the next time the deck is available that day. **Review today** can use the daily slot early. A private morning brief remains available, but only new page changes, fresh health issues and accepted findings trigger an alert while the threads are enabled.

1. **What changed in the evidence?** Compare corrections and newly disclosed records against earlier claims. A notice establishes that a record changed. Its implications need separate evidence.
2. **What are people building?** Look for an unusual mechanism or a useful prototype, including early independent work.
3. **What can run where?** Consider practical constraints for this device or a home server. Separate measured results, author claims and estimates.
4. **What changed since last time?** Revisit tracked subjects. A follow-up must point back to a stored observation and cite fresh material.
5. **Where was my reasoning weak?** Reconsider recent Holon replies. A correction needs a matching quote from Holon and an explanation of what to verify. Consensus and dissent both need evidence.

The starting sources are [National Declassification Center posts](https://declassification.blogs.archives.gov/), [Crossref notices](https://www.crossref.org/documentation/retrieve-metadata/rest-api/), [Show HN](https://news.ycombinator.com/show), [Hugging Face daily papers](https://huggingface.co/papers), and GitHub releases for [llama.cpp](https://github.com/ggml-org/llama.cpp/releases), [MLX](https://github.com/ml-explore/mlx/releases) and [Ollama](https://github.com/ollama/ollama/releases). These are sampled feeds. Coverage is partial. The first successful snapshot of each feed sets a quiet baseline. Only fixed public URLs are fetched. Topic matching happens locally.

A separate, tool-free request to the configured model can include public excerpts, approximate system specifications, short recent chat and memory excerpts, and selected prior observations. It can cost tokens. Private text never enters a public feed request. A finding needs a matching source excerpt. Interpretation can still be wrong. **Examine this** prepares an editable draft. If review fails, the panel shows incomplete coverage and retains previous findings. You can explicitly retry an incomplete reading once that day. The retry sends the excerpts again and can cost tokens. It does not repeat a completed review. The ordinary morning brief still has its local fallback.

Curiosity's answer, the model's thinking included, may run as long as the answer limit you set for the connection. With no limit set it asks for an eighth of the model's window, between 4,096 and 16,384 output tokens, so a model that thinks before it answers has room left for the answer. On a computer, a hosted or OpenAI-compatible connection with no limit of its own stays at 4,096; on Android the limit is **longest answer** on the connections page. An answer cut off at the limit is shown as incomplete, never used in part. With a Qwen model on an OpenAI-compatible server, this reading requests structured JSON to help the answer fit. A server that rejects the schema can leave a reading incomplete. This setting applies only to the reading. Regular chat keeps its own settings.

The deck keeps comparison fingerprints, tracked subjects with short supporting excerpts, and accepted findings across days. The panel shows the latest twelve findings. **What Holon follows → Stop and clear threads** erases this history and leaves hourly checks running. Turning off Heartbeat also clears this history. Backups and anything you copied remain separate. Devices maintain independent histories and can surface the same public development.

## Return to a project

- **Switch space** names the current conversation or starts a separate one. Each space has its own sheets, decision list and checkpoint. Choose a return look and optionally narrow the tool policy to text only or step review. Spaces share the same engine, configured connections and long-term memory. They are organizational boundaries.
- **Hold my place** can include the composer draft if you select that option. Restoring a checkpoint leaves the text in the composer for review. Replacing a saved draft keeps the previous draft as a sheet.
- **What changed?** lists edits, the newest checkpoint and background activity since you last marked the changes reviewed. The briefing is assembled on this deck.
- **Desk** captures text, a reply or a reference to a file the agent just created. Pin a sheet, compare it side by side, read Markdown or branch one of its ten previous versions. A file reference leaves the original file in place. Resolving a decision removes it from the open list. Discuss places your chosen text in the composer.
- **Checklist** turns a sheet into a custom progress widget. Choose this type on the Desk, write one item per line and pin it. Tap the widget on Home to check off items.
- **Recall** searches this space and up to 40 matching engine memories. Expand a memory for an excerpt of up to 4,000 characters and related sheets ranked by shared words. Copying the excerpt creates an editable draft. Manage originals in Connections or PRE.

## Leave a draft running

In **Tasks**, check the request and select **Start background task**. The configured model receives that request with a drafting instruction. Provider costs and retention may apply. Up to three spaces can each run one request at a time, for up to two minutes and 1,536 output tokens per request. It has no tools, chat history, memory or delegated permissions. You can close the page while the engine runs. If Android stops the engine or the desktop service restarts, check the receipt. Interrupted requests are never replayed automatically.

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
