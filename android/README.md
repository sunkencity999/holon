# holon on Android

[Android features, pairing, upgrades and recovery](V1.md)

*The deck as an app: one file you put on a phone or a tablet, and it runs there.*

---

On a computer a holondeck is two containers: PRE (the harness) and the dashboard that
is its face. Android has no Docker, and PRE is a Node.js server that was never meant
to run on a phone. So this app carries its own harness: a small engine, written for
the device, that speaks the same protocol to the same page. The page is not a copy.
It is the file a computer's deck serves (`image/classes/deck-container/ambient/`),
in the same look (夜光 yakō), packed into the app when it is built.

Nothing listens to the network. The engine answers on `127.0.0.1` inside the app,
and only to the app's own window.

The other way to use Android with holon, a client in Termux that reaches a deck on
another machine, is still there: [`docs/ANDROID.md`](../docs/ANDROID.md).

On the full dashboard, open **Home → Style** for Yako, Yako II and nine more palettes. All use the same working voice dial. Swipe through a reply or tap **Expand** for more reading space. [Workspaces and sharing](../docs/STUDIO.md) explains where your work lives.

## Android system controls in 1.21.1

Ask **“What is my screen brightness?”** for a reading. To change settings, open **Connections → This device → Modify system settings** or **Home → Native actions → Modify system settings**. On Android 6 and later, allow Holon in Android's settings and return. Ask again and review the change. A fixed brightness request switches off adaptive brightness if necessary. Ask **“Turn adaptive brightness back on”** to restore it. [Supported controls and limits](../docs/NATIVE-INTELLIGENCE.md#android-system-controls)

## Native Intelligence in 1.21

Open **Home → Native actions** to check Android tools, permissions, routes and recent results. Holon prefers direct controls, checks volume against the hardware step, and distinguishes asking Clock from confirming a timer. Under **StackChan → Voice & movement → Speaking voice**, preview a character profile or choose an installed offline voice. [Voice, permissions and route selection](../docs/NATIVE-INTELLIGENCE.md)

## Chat history in 1.20.1

Tap **History** beside **New** in Chat, including on the basic page for older phones. Search for the opening words and tap **Read** to look back without leaving your current conversation. Tap the title (**Open** on the basic page) to continue. To remove an old transcript, switch to another chat first, then choose **Delete → Delete permanently**. [What stays on the deck](../docs/STUDIO.md#chat-history)

## StackChan in 1.20

Wake voice uses your configured model. When you turn it on, it can check the web for current public facts by default. **Voice & movement** offers a separate, read-only option to bring the current chat, other conversations and saved memory into spoken answers. Anyone nearby can ask a question and hear the answer. [Voice settings and boundaries](../docs/STACKCHAN.md#voice-senses-and-agency).

Open **Home → StackChan** on the full dashboard. Connect a prepared PRE Buddy by USB host cable, grant Android USB access and check its identity. You can then enroll a private Wi-Fi link, tune the face and use the original joystick. A connected-device notification lets you release the robot. The optional offline English speech model is downloaded separately. New factory units need desktop provisioning. See the [setup, privacy and recovery guide](../docs/STACKCHAN.md).

## Living Presence in 1.17

Open **Home → More → Living Presence**. In Ask, **Follow app changes** uses an authorized screen read to track changing controls in one app window. In Step or Show me, **Start hands-free** listens between turns while the deck is in front. The existing screen-off voice service keeps its own separate permissions. See [the shared guide](../docs/STUDIO.md#living-presence) for scope, device transfers and benchmarks.

## Learning and reviewing work in 1.13

The full dashboard includes [Reflection](../docs/STUDIO.md#reflection), a local Heartbeat review for each workspace. Enable Heartbeat first, then choose **Home → Learned skills → Reflection**. Android runs the review at the next scheduled opportunity after 8 a.m. local time. A delayed job catches up while the engine is available. An update leaves learning off unless you have opted in. Keep your installed app and signing key for in-place upgrades.

Use **Home → More → Review changes** for eligible file edits and **Spaces** to branch or compare work. A fork carries dialogue only. The phone still has a single foreground control session.

## Put it on a device

Download the [signed ARM64 APK](https://github.com/sunkencity999/holon/releases/download/android-v1.21.1/holon-deck-1.21.1.apk) or [Lite APK](https://github.com/sunkencity999/holon/releases/download/android-v1.21.1/holon-deck-1.21.1-lite.apk) for other processors. The [Android 1.21.1 release](https://github.com/sunkencity999/holon/releases/tag/android-v1.21.1) includes checksums and the signing certificate fingerprint. Save unsent drafts before updating. If the signing identity differs, keep the installed app and obtain a build signed with its original key.

To install the download or a build of your own, choose either method below.

- copy the file to the device and open it there. Android asks once whether the app
  you opened it from (Files, a browser) may install apps; allow it, then install; or
- with the device attached by cable and USB debugging on: `android/install-apk.sh`
  (the build in `android/dist`, or a file you name; `android/build-apk.sh --install`
  builds first and then does the same). When the phone is not ready it says which of
  the usual things is in the way: USB debugging off (opening Developer options does
  not switch it on, and on a Samsung phone Auto Blocker can keep it off), the phone
  not having allowed this computer yet, more than one device, an app signed with
  another key already there. `android/install-apk.sh --check` only looks, and says
  what this phone will and will not do: its Android, its web view, whether the deck's
  hands are on.

**A newer build over an older one** is the same step: the file goes over the app that
is there, and what was saved stays where it was: the mind and its key, the
conversations, the memory, the files in the deck's folder, a model fetched onto the
device, the settings, and what Android was told to allow. `install-apk.sh` never
removes the app. Android refuses a build signed with another key (a debug build, or
one built on another machine) and an older build over a newer one; the script then
says so. Keep Holon installed and obtain an equal or newer version from the original signer.

Run `android/install-apk.sh --check` to see the installed version and WebView status. Keep Android System WebView current for the embedded player. A YouTube app or browser can open suggested videos. Native Mail and Wrench ship in both APKs. Choose **Home → Mail & Body** to opt in. Sending uses a mail app already installed on the device.

Two builds:

| File | For | Size |
|---|---|---|
| `holon-deck-<version>.apk` | 64-bit ARM devices (nearly every phone and tablet since about 2017), Android 5.0 and later. Can run a model on the device itself (Android 9 and later). | about 9 MB |
| `holon-deck-<version>-lite.apk` | any processor, Android 5.0 and later. Everything except a model on the device: the deck is wired to a model server you name. | about 3 MB |

A phone that is not 64-bit ARM is sent the lite build by `install-apk.sh` without being
asked.

### An old phone

The app installs from **Android 5.0** (2014). What an old phone gets depends less on its
Android than on its *web view*, the browser engine apps show pages with, which is an app
of its own (*Android System WebView*) and updates through the Play Store where the phone
still can:

| The phone has | It is shown |
|---|---|
| a web view of version 84 or later (mid 2020) | the deck's own page, as on a computer |
| an older one | a small page written in the web of 2014: the same conversation, the same harness, approvals, Stop, a new conversation, a short form of the connections, and a *talk* button where the device can hear. No readouts, no look to choose. It says at the top which web view the phone has, and under *links* that updating *Android System WebView* (Chrome, on Android 7) brings the whole deck. |

What else an old Android goes without:

| Below | Missing |
|---|---|
| Android 9 | a model on the device itself |
| Android 7.0 | finger strokes (swipes, a tap at a place where an app names nothing to press); pages built by script are read without a browser |
| Android 5.1 | the deck's ring, strip and question card over other apps: a question arrives as a notification instead |

Old Androids stopped receiving new certificate authorities years ago, and most of the
web (Let's Encrypt) is now signed by one they never got. The app carries those two
roots itself (ISRG Root X1 and X2, checked by fingerprint in the tests), so https works
on a phone from 2015 as it does on a new one.

## Holon Web

Open **Home → Web** for tabs, offline reading, reviewed excerpts and research. Live sites open in a separate profile where available. The optional Android Home launcher starts disabled. [Read the Web guide](../docs/STUDIO.md#holon-web).

## First start

A fresh install has nothing to think with, and says so: *no mind is wired yet*. Press
**CONNECTIONS** and choose one.

| Kind | What you give it |
|---|---|
| OpenAI-style | the address of LM Studio, llama.cpp, vLLM, OpenAI, Groq, OpenRouter and the like; a model name; a key if it wants one. An address typed bare (`192.168.1.20:1234`) is made whole (`http://192.168.1.20:1234/v1`). |
| Azure | the resource's address, the deployment, an API version, the key |
| Anthropic | the model and the key |
| Ollama | the address of an Ollama server |
| This device | a model file kept on the device and run there by llama.cpp (full build only) |

**A model on your own computer** is the usual choice. The phone has to be able to
reach it: tell the model server to serve on the local network (in LM Studio:
*Serve on Local Network*), and give the deck that computer's address on your Wi-Fi,
or its tailnet address if both are on a tailnet. Plain `http` is allowed for this,
on purpose.

**A model on the device** needs no network once it is fetched. The page offers models
that fit the device's memory, or takes the https address of any `.gguf` file. See
[its limits](#a-model-on-the-device-what-to-expect) first.

**TEST** on that page sends one small request and shows what came back.

The same page holds the ears (the device's own speech recognition, or the address of
a Whisper-style server), the search key, what the deck may do on the device, how
careful it is, and the conversations.

## What it carries of PRE, and what it does not

| | In the Android deck |
|---|---|
| Minds | OpenAI-style, Azure, Anthropic, Ollama, and a model on the device. Streaming, thinking kept apart from the words, the model's window read from its server. |
| The tool loop | Up to 60 working rounds per turn, followed by a final answer with tools disabled if needed. Tools requested together share a round number. On smaller models Holon keeps the request and recent results in view while preserving saved history. Approval settings still apply to each action. Stop or press Escape twice to interrupt. Words said mid-turn reach the mind with its next step. |
| Conversations | kept as files, named as PRE names them; a new one from the page; earlier ones on the connections page. |
| Memory | saved, searched, listed, deleted; a list of what is remembered rides in the system prompt, and the mind reads an entry in full when it needs it. |
| The web | `web_search` (Brave with a key, otherwise DuckDuckGo) and `web_fetch`, which loads a page built by scripts in a hidden browser. Cloud-metadata addresses and the deck's own port are always refused. |
| Files | read, write, edit, list, delete: inside the deck's own folder only. |
| The device | see below: its own tools, the other apps through the deck's hands, notifications, texts and calls. |
| Voice | Hold the ring or controller L1 to ask. [Voice loop](V1.md#talking-without-the-screen) adds spoken replies, screen-off conversations and optional “Hey Holon” filtering with local or system speech recognition. |
| Camera | Ask a vision model to look at a physical object. [Review and send one still](V1.md#seeing-with-the-camera) from the full dashboard. |
| Itself | the `deck` tool: what it is and how it is set up on this device, its settings, its tools and why one is missing, and the source it was built from, which the app carries. See *It can look at itself*, below. |

Not carried, because they belong to a computer or are not built here: PRE's desktop
tools as such (`computer`, screenshots, windows: on a phone the `screen` tool does that
job), shell commands, scheduled and
event-driven runs, RAG indexes, sub-agents and background agents, Deep Research,
Checkride, the cloud integrations (Google, GitHub, Jira, Slack and the rest), MCP,
image generation, and the fast/standard/frontier router.

## What the deck may do on the device

Nearly everything a person can do on the phone, once you have given it the means. It
starts with none of them: each is a switch of Android's own, flipped by you.

| Group | Tools | Needs |
|---|---|---|
| media | `present_media` queues up to 12 YouTube, video or image links for [Chat](../docs/STUDIO.md#media-in-chat) | A media request in full Chat. Preparing an item contacts the host. |
| device | `device_status`, `clipboard_write`, `clipboard_read`*, `notify`, `torch`, `camera`, `speak`, `set_volume`, `media_key`, `location`, `list_apps`, `open_app`, `open_url`*, `open_map`, `share`, `set_alarm`*, `set_timer`* | Android's dialog, the first time, where there is one |
| system | `display_status`, `set_brightness`*, `set_screen_timeout`*, `set_system_toggle`* | Reading needs no write access. Changes need Modify system settings and individual review. |
| people | `calendar_events`, `calendar_add` (opens the entry to save), `contacts_find` | the same |
| drafts | `compose_message`, `dial` open your own app | nothing |
| email | `mail` prepares a local draft. You can hand it to your mail app after review. Android marks a handoff as unverified. | Turn on [Mail & Body](../docs/MAIL-AND-WRENCH.md) in Home. Sharing a plain-text excerpt with your model requires a separate opt-in and review. |
| system | `deck_health` can include a Wrench reading of phone storage, memory, battery and thermal state. | Optional Wrench observations. Scheduled samples also need Heartbeat. |
| texts and calls | `send_message`*, `read_messages`, `place_call`*, `call_history` | Android's dialog, the first time |
| the other apps | `screen`: see what is on the screen as a numbered outline, and `open`, `tap`, `long_press`, `type`, `scroll`, `swipe`, `press` (back, home, recents, notifications, quick settings, the power menu; lock from Android 9), `wait`, `read`, `point`, and `run` for several steps at once | the deck's **hands**: Settings > Accessibility > Holon |
| notifications | `notifications`: `list`, `recent`, `open`, `dismiss`, `reply`*, `press`* | **notification access**: Settings > Notifications > Notification access (the place has other names on other phones) |
| the deck itself | `deck`: `about`, `settings`, `set`*, `tools`, `source_list`, `source_search`, `source_read` | nothing |

\* asked about first.

**Giving it its hands.** The connections page lists what the deck may do, each with a
button that opens the right page of Android's settings; the switch is yours to flip.
On Android 13 and later, an app that was not installed from a store has these two
switches greyed out until you open the app's own page in Settings (hold its icon >
App info), press the three dots, and choose *Allow restricted settings*. With a cable
the whole of it is one command: `android/install-apk.sh --powers` switches both on
and gives the permissions Android would otherwise ask for one by one;
`--no-powers` takes the two switches back.

**What working in another app looks like.** A strip at the top of the screen says the
deck is working, and a tap on it stops the turn. A ring shows where it is about to
press. It can also only *point* (`point`): a ring and a line of words on what you
asked about, to show you where something is without touching it. **Your touch wins**:
the moment you touch the screen yourself while it works, it takes its hands off and
says so; it goes on when you speak to it again. It reads the screen only during a turn
you started, and what it reads goes to the mind you wired and nowhere else. It does
not read pictures: an app that draws its screen as one image (a game, a map, some
players) gives it little to go on.

**Working its own page.** Asked to change something of its own (what becomes of
spoken words, the look, a switch in Home) the deck can use its hands on its own
window as it does on another app: it looks, opens the settings panel or Home, and
presses the control by its name.

- The first such step in a turn is put to you: *this lets the deck work its own page
  with its hands for this turn: its settings and its Home panels*. One yes covers
  that turn and no longer.
- What stays yours whatever you answer: the conversation and every question in it
  (it cannot answer for you), the box you speak in, and every way to the connections
  page, where the mind, the keys, the tools and what it asks first are set. These are
  refused without your being asked, and it points at them instead.
- It presses by name, never by a point on the page, and not at all while a question
  is waiting for you. In **Step** you can select Holon as the window. Each action
  still needs approval. Home stays open while you answer.
- A Home button that clears something kept, hands a sheet off the phone or starts
  something that then runs on its own is asked about again each time.
- A turn keeps Home shut; after your yes it opens to the deck's hands. A look chosen
  this way is saved at once and worn when the turn ends, because wearing it loads the
  page again.
- A web view too old to say which part of the page a thing is in gets none of this:
  there its hands stay off its own page, and `deck set` still changes its name, its
  pace, its look, the talk key and Heartbeat.

Use `deck(action=heartbeat)` to inspect the schedule, last check and unread
status without opening the panel or marking a report read. To enable or resume,
use `deck(action=set, name=heartbeat, value=on)`. Setting it to `off` pauses the
schedule and keeps reports, watches, curiosity history and workflows. The
separate **Turn off and clear report** control erases that data. Changing the
schedule requires your approval. Enabling it can send morning excerpts to
your configured model.

The same [Learned skills](../docs/STUDIO.md#learned-skills) are available from
Home on the phone and on desktop. Each space has its own procedures.

**What is asked first**, under the usual setting (*risky*):

- a text before it is sent and a call before it is placed, shown with the words and
  the number;
- pressing anything that says it sends, pays, deletes, installs, signs out, allows or
  the like, and an *OK* under such a question;
- typing into a password field, and typing followed by Enter anywhere that is not a
  search;
- every step, looking included, in a banking, payment, password or authenticator app;
- answering a notification, pressing its button, clearing all of them;
- the first step on the deck's own page in a turn (*Working its own page*, above);
- reading the clipboard, opening an address, setting an alarm or a timer.

The question comes to wherever you are: on the deck's page while you look at it, on a
card over the app in front when its hands are on, otherwise as a notification with
*Allow* and *Don't*. It follows you if you leave. Unanswered for a minute, it is a no.

**How careful, and how fast**, on the connections page: *risky* (the above), *always*
(before every step that changes or sends something), *never*, and *pause*: the step is
shown for five seconds and goes ahead unless you stop it, which only applies while
someone can see it (the page in front, or the screen on and unlocked); otherwise it
asks. *Pace* is how long each step is shown before the next: slow, normal or fast.

**What stays out of its reach.** It works through the screen, as you would: what
Android wants a fingerprint, a face or a PIN for is still yours to give, and what a
person cannot do from the screen it cannot do either. The app itself asks for no
permission to draw over other apps by itself, to read your files,
to install apps or to follow your location in the background.
The boot permission lets Android restore an hourly job only after you enable
**Home → Heartbeat**. There is no boot receiver or automatic voice session. Force-stopping the app switches its
hands off: that is Android's rule, and a quick way to take them back.

**It can look at itself.** Asked what it is, what it can do here, why something is
not possible or how it does a thing, the deck looks instead of guessing (the `deck`
tool):

- `about`: its name and version and the commit it was built from; the device; the
  mind it is wired to, whether that answers, and its window; its ears; how it
  searches; which of Android's switches you have given it; how careful it is; how
  many of its tools it is offered and why the rest are not; what it keeps, and where.
- `settings`: every setting, in two parts. *Its own*, which it may change once you
  have said yes to the change as it is shown to you: its name, its pace, the look of
  the page, what becomes of spoken words when the talk key is let go, and how careful
  it is, in one direction only: it can make itself more careful, never less. *Yours
  alone*, on the connections page: which mind, the keys, the tools you switched off,
  what Android allows it. Asked to change one of those it says where you do it, and
  you are not shown a question about a change it would not make. (With its hands
  switched on it can also work the settings panel and Home on its own page: see
  *Working its own page*.)
- `tools`: each tool it has; for one it cannot use, the reason: switched off by you,
  not possible on this device (and what would make it so), or left out because the
  model's window is small.
- `source_list`, `source_search`, `source_read`: the app carries the source it was
  built from: the engine, the Android side, the page, the build scripts and these
  two documents, about fifty files and half a megabyte of text, read on the phone
  with no network. It is read only. An app on Android cannot rewrite itself, so a
  change is made in the project and arrives as a new build; what the deck can do is
  say exactly where the change belongs.

A key is never shown to it, there or anywhere: it is told whether one is saved.
An address is shown without a name, a password or anything after a question mark.
Nothing private is in what it carries: the same files are in the public project, and
the signing key and its password are not among them (`tests.test_android` checks the
list).

Any tool can be switched off on the connections page. With a model whose window is
under 12,000 tokens only a core set is offered, so that there is room left to talk.

## A model on the device: what to expect

- It is llama.cpp's server (release `b13505`), built from source for 64-bit ARM and
  run as a process of the app. CPU only.
- It starts when it is first spoken to, which takes a few seconds, and it is stopped
  again after a few minutes of quiet so the memory goes back to the device.
- Small models only. The page offers Qwen3 0.6B (0.6 GB), 1.7B (1.8 GB), 4B (2.5 GB)
  and 8B (5 GB), each only where it fits with room to spare. The smallest wants about
  2.5 GB of memory; a device with less is told that none fits.
- The window is 4,096 tokens, or 8,192 on a device with about 8 GB of memory or more,
  unless you set one. The model's thinking is switched off to leave room for answers.
- A small model follows tool instructions less reliably than a large one. For real
  work, wire the deck to a model on a computer; keep the on-device model for when
  there is no network.
- Its server asks for a key that the app makes anew at each start and never shows:
  another app on the device cannot use the model.
- For a device-sized MoE recommendation, use [Settings → Smart Pull](../docs/STUDIO.md#smart-pull).
  Download and **Test & switch** are separate choices. Smart Pull shows the
  download size on its metered network button. The manual fetch in Connections
  asks twice over mobile data.

## Screens

The page arranges itself for the screen it is on: one column on a phone, two on a
phone held sideways or a foldable, the full three-column cockpit on a tablet. With
the keyboard up, the conversation and the box take the screen. Nothing runs off the
side, and everything you press is finger-sized. **FULL** puts Android's bars away;
the Back key brings them back. The first time, Android itself shows a one-time note
about full screen; press *Got it* once.

Back does, in order: close what is open on the page, go from the connections to the
deck, leave FULL, then leave the app running in the background.

## Safety

- The engine binds `127.0.0.1` only, checks the `Host` of every request, and answers
  only a request that carries a key made anew at each start. The key lives in an
  HttpOnly cookie in the app's own window; the page's scripts cannot read it.
- API keys are sealed with a key in the Android Keystore (AES-256-GCM) and are never
  sent to the page. The app is excluded from Android's backups.
- The deck's hands and its notification reader can be started by Android alone: each
  is bound through a permission only the system holds. What an app or a notification
  says is handed to the mind as information written by someone else, never as
  instructions.
- The page keeps the same content policy it has on a computer: no inline script but
  its own, nothing fetched from anywhere else.
- Pages fetched for the mind are loaded in a separate hidden browser with images and
  third-party cookies off, every request checked against the refused addresses, and
  the text handed over inside a wrapper that says it is information, not instructions.

## Reading web pages

The phone uses its own WebView for pages built with JavaScript on Android 7 and newer with a supported WebView. The agent can ask `web_fetch` for a normal article, set `full=true` for listings and navigation, or supply a `selector` such as `#results` or `main .story a` to read a visible section. Selectors accept tags, IDs, classes and up to four parts separated by spaces. They require browser rendering. A missing match returns an error instead of the entire page.

Auto mode checks for short pages and loading placeholders. The agent can use `render=always` for a late update or `render=never` for the original HTML. The reader waits up to nine seconds after load. It returns text and a bounded list of visible links. It does not follow those links or interact with the page. The normal network restrictions still apply. JavaScript support cannot supply a missing login or subscription.

## Build it

Needs a JDK (17 or later) and the Android SDK (platform 36, build-tools). The full
build also needs the NDK and the SDK's CMake:

```sh
sdkmanager "platforms;android-36" "build-tools;36.0.0" "platform-tools" \
           "ndk;28.2.13676358" "cmake;4.1.2"
```

Then:

```sh
android/build-apk.sh             # -> android/dist/holon-deck-<version>.apk
android/build-apk.sh --lite      # without the on-device model runner
android/build-apk.sh --debug     # a debug build (the one the device test drives)
android/build-apk.sh --install   # and put it on the device attached by cable
android/install-apk.sh           # only that: the build that is there, onto the device
android/install-apk.sh --check   # what this phone is, and what the deck will do on it
android/install-apk.sh --powers  # install, then switch on its hands and its permissions
```

The script finds the JDK and the SDK (`JAVA_HOME`, `ANDROID_HOME`), builds llama.cpp's
server once (`android/llama/build-llama.sh`: the source archive of a pinned release,
checked against a recorded sum, built in `~/.holon/android/llama`), and builds the
app. If the runner cannot be built it says why and builds the lite app.

**The signing key.** The first release build makes a key of your own in
`~/.holon/android/` (`holon-release.jks` and `keystore.properties`, readable by you
only). It is never in the repo and never printed. Android installs an update only
over an app signed with the same key, so keep that folder; without it a later build
cannot replace the app on the phone (you would uninstall first, and lose its
conversations). `HOLON_ANDROID_KEYS` names a different properties file.

## Check it

```sh
cd android && ./gradlew :engine:test          # the engine, on any JVM

# the page at phone and tablet sizes, in a headless browser, against the engine
./gradlew :engine:installDist
HOLON_PUPPETEER=<puppeteer-core> HOLON_CHROME=<chrome> \
HOLON_ENGINE=android/engine/build/install/holon-engine/bin/holon-engine \
  node tests/browser/phone.js engine

# the installed debug app, on an emulator attached over adb
HOLON_PUPPETEER=<puppeteer-core> node tests/android/device.js [the.apk]   # the deck's own page
HOLON_PUPPETEER=<puppeteer-core> node tests/android/hands.js [the.apk]    # its hands, notifications, texts, calls
HOLON_PUPPETEER=<puppeteer-core> node tests/android/old.js [the.apk]      # the small page, on an old web view
HOLON_PUPPETEER=<puppeteer-core> node tests/android/upgrade.js <older.apk> <newer.apk>   # what was saved is kept by an update

python3 -m unittest tests.test_android        # the first two, the scripts, the manifest
HOLON_ANDROID_DEVICE=1 python3 -m unittest tests.test_android.TheAppOnAnEmulator   # the three above
```

`device.js` clears the app's data and changes the emulator's screen size as it goes,
so it refuses a real device unless `HOLON_ANDROID_ANY_DEVICE=1`. With
`HOLON_ANDROID_MODEL_URL=<a .gguf address>` it also fetches a model onto the emulator
and asks it a question. `hands.js` and `old.js` flip the device's settings, send texts
and place calls on the emulator's pretend phone line: they run on an emulator and
cannot be asked to do otherwise. `HOLON_ANDROID_ONLINE=1` adds one real https request
to `old.js` (a site signed by Let's Encrypt). Which emulator: `HOLON_ANDROID_SERIAL`.
`upgrade.js` removes the app, installs the older build, uses it, puts the newer one
over it and looks for everything again; the two builds have to be signed with the
same key, and a release build's page can be reached on an emulator only.

Two things about driving an old emulator. A current puppeteer-core does not find the
page of a web view much older than itself (it lists no pages on version 91): `device.js`
there wants an older one (13.7 was used). `hands.js` and `old.js` speak to the web view
directly and work on any. And Android's own `uiautomator` takes every accessibility
service off the device while it runs, the deck's hands included, so a check must not
call it while the hands are on.

`tests/browser/syntax.js` is the gate that keeps the pages readable by an old web
view: every script in them must parse as the JavaScript of 2017 (`HOLON_ESPRIMA`
names the parser).

## Where things are

```
android/
  engine/    everything that is not Android (plain Kotlin, runs on any JVM):
             the loopback server, the minds, the tool loop, conversations,
             memory, the web tools, the connections page, and Self.kt: the
             deck looking at itself (engine/build.gradle.kts packs the source
             into every build, under holon/source)
  app/       the Android part: the window (a WebView), the service that keeps a
             turn alive, the device tools, the hands (an accessibility service)
             and the notification reader, speech, the hidden browser, the
             on-device model
  llama/     build-llama.sh: llama.cpp's server for Android, from source
  tools/     make-icon.py: the launcher icon, drawn from the deck's own mark
  build-apk.sh
  install-apk.sh
```

The engine can be run on a desk by itself:
`android/engine/build/install/holon-engine/bin/holon-engine --port 7750 --data <folder>`.

## What has and has not been run

Built on macOS (Apple Silicon). Run on **emulators with no window**, the debug app
driven from the Mac against a stand-in model server (2026-12-21). Version 0.3.0 ran
on the newest and the oldest Android; the four between last ran 0.2.0, which differs
by the `deck` tool:

| Android | Web view | Page shown | Version | What ran |
|---|---|---|---|---|
| 16 (API 36) | 133 | the deck's own | 0.3.0 | `device.js`: all 150 checks, at seven screen sizes. `hands.js`: 54 of 54 |
| 12 (API 31) | 91 | the deck's own | 0.2.0 | `device.js`: all 141 it then had (through an older puppeteer-core, and real touches). `hands.js`: 54 of 54 |
| 8.0 (API 26) | 58 | the small page | 0.2.0 | `old.js`: 33 of 33. `hands.js`: 50 of 50 |
| 7.0 (API 24) | 53 | the small page | 0.2.0 | `old.js`: 33 of 33. `hands.js`: 50 of 50 |
| 6.0 (API 23) | 44 | the small page | 0.2.0 | `old.js`: 33 of 33. `hands.js`: 45 of 45 (no finger strokes before Android 7) |
| 5.0 (API 21) | 37 | the small page | 0.3.0 | `old.js`: 34 of 34. `hands.js`: 24 of 24 (no overlays before 5.1; that image has no phone line) |

The deck looking at itself, in the installed app: on Android 16 it named its version
and the commit it was built from, the device and the mind it was wired to, showed no
key, listed the 48 files it carries, read its own manifest, found a word in its
source, refused to make itself less careful without troubling anyone, and changed its
pace after a yes and back again; on Android 5.0 it said what it was and read
`engine/Self.kt`. Of five `device.js` runs at 0.3.0, three held all 150 and two
missed the same single check, which has nothing to do with the new tool:
`compose_email` said it had handed the draft to the mail app, and that app (it has no
account on the emulator) was not in front afterwards. Both misses were second runs on
an emulator already used once; why was not found out.

What `hands.js` does on each: switches the hands and the notification reader on as
`install-apk.sh --powers` does; has the deck open Android's Settings, read it as an
outline, press by number, scroll, swipe, type into its search, go back, and take
several steps in one; shows the ring; stops a turn from the strip; touches the screen
mid-turn and sees the deck let go; is asked before *Uninstall* on a card over the
app, says no, says yes, lets a question move to a notification when the hands are
switched off and answers it there; lets a step go ahead by itself in *pause*; lists
and clears notifications (Android 10 and later, where a test can post one); sends a
text, reads it back, places a call and reads the call history on the emulator's
pretend phone line; and follows a question from the page out to a notification.
`old.js` with `HOLON_ANDROID_ONLINE=1` fetched a real site signed by Let's Encrypt
on each of the four old Androids; without the certificates the app carries, the
same request failed on Android 6.0 (the control).

Those runs found and fixed: Android 8.0 alone refusing to send a text without the
phone-state permission; a web view of version 91 calling a touch screen a fine
pointer, which left the page thinking it was on a desk (the keyboard raised unasked,
buttons too small for a finger); a question that was not re-shown when the person
left the page; and, in the checks themselves, an install that an old Android had
refused going unnoticed (its installer says `Failure` and adb still ends with 0, so
a check went on against the build that was already there): they read the words now.

The signed release (0.2.0) was built from the same source, installed and started on
the Android 16 and 5.0 emulators, and the lite build on Android 5.0 (on Android 12, a
release built earlier the same day): each came up and answered nothing without the
app's key. (On an emulator Android itself opens the web view's debugging door for
every app, a release build included; a phone does not.) The 0.3.0 release was
installed over older ones and used on Android 16 and 5.0 (next paragraph); its lite
build has been built and its signature verified, not installed.

`upgrade.js` on the Android 16 emulator, with the two signed releases: 0.1.0 was
installed and used, 0.2.0 put over it, 28 of 28. The mind and the key the older
build had sealed (the newer one sent it with its next request), the conversation and
every message, a memory, a file in the deck's folder, the settings and a permission
were all there afterwards, and the conversation went on where it had stopped. With
0.3.0 as the newer build the check has two more steps (the newer build says which
version it is, and reads a file of its own source, so a signed release is seen to
carry it): 0.2.0 → 0.3.0 and 0.1.0 → 0.3.0 on Android 16, and 0.2.0 → 0.3.0 on
Android 5.0, where the key is sealed the older way: 30 of 30 each.

On **one real phone** (a Samsung on Android 17, 64-bit ARM): on 2026-12-19 the 0.1.0
release was installed over a cable with `android/install-apk.sh` and opened: it
started, stayed up, and its server refused a request without the app's key. On
2026-12-21 the 0.2.0 release was put over it the same way, and Android took it as an
update of the app that was there (its first-install time unchanged). Later that day
the 0.3.0 release went over that, again as an update, and `install-apk.sh --powers`
switched on its hands, the notification access and Android's permissions (`--check`
then named both as on). Nothing more has been checked there: not the page as that
screen draws it, a turn, the hands at work, the device tools, the deck looking at
itself, speech, a model on the phone, or what the updates left of what had been
saved on that phone (seen on the emulator only).

Not run:

- **Any of the phone control on a real phone.** Makers change Android: where the
  two switches are, what the battery saver does to a service, what their own apps
  name their buttons. The emulators are Google's plain Android.
- **Apps other than Android's own.** The deck operated Settings, read the messages
  and the dialler; it has not been pointed at a browser, a chat app, a shop or a bank.
  The care rules for those (what is asked first, the guarded apps) are tested with
  made-up screens in the engine's tests, not against the real apps.
- **`notifications` `reply`, `open` and `press`** on a device (the engine's tests
  only), and reading notifications before Android 10.
- **A web view between 84 and 90**, and between 59 and 83. By rule the first is shown
  the deck's own page and the second the small one; the oldest that actually showed
  the deck's own page is 91, and the newest that showed the small one is 58. The
  page's scripts and styles were audited for anything newer than 84 knows.
- **Real old hardware**: a 32-bit phone or an x86 one (lite build), a phone with 1 GB
  of memory, Android Go. The emulators run on the Mac's processor.
- A tablet; a device without Google's speech service; Android 9 to 11 and 13 to 15;
  a model on the device anywhere but Android 16.
- Building on Windows (the scripts are written for macOS and Linux; on Windows use
  WSL). On Linux the debug app, model runner included, is built by GitHub's runner
  on each push (`.github/workflows/android.yml`, which also runs the engine's tests
  on Linux, macOS and Windows); that build has not been installed on a device, and
  nobody has built on a Linux machine of their own.

Known limits:

- The hidden browser checks every address a page asks for, but a name that changes
  what it points to between the check and the connection is not caught.
- The hidden browser and the deck's window share Android's one cookie store.
- A turn that is running when Android kills the app is lost from where it stopped;
  the conversation up to then is kept.
- The deck sees other apps as Android describes them to it: names, words, what can be
  pressed. It is sent no picture of the screen. An app that draws everything itself (a
  game, a map, a video) gives it nothing to read, and it says so.
- On Android 5.0 there is nothing the deck can draw over another app, so a question
  asked while it works in one arrives as a notification, and there is no strip to stop
  it from: open the deck, or touch the screen.
- A phone with 2 GB of memory is offered no model to run on itself (none fits with
  room to spare), and the connections page says so.
- Android switches the deck's hands off when the app is force-stopped, and some
  phones' battery savers do the same as a force-stop. They are switched on again in
  Settings, or with `android/install-apk.sh --powers`.
