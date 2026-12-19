# holon on Android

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

## Put it on a device

Build it (below), or take a built `holon-deck-<version>.apk`, then either:

- copy the file to the device and open it there. Android asks once whether the app
  you opened it from (Files, a browser) may install apps; allow it, then install; or
- with the device attached and USB debugging on: `adb install -r holon-deck-<version>.apk`
  (or `android/build-apk.sh --install`).

Two builds:

| File | For | Size |
|---|---|---|
| `holon-deck-<version>.apk` | 64-bit ARM devices (nearly every phone and tablet since about 2017), Android 8 and later. Can run a model on the device itself (Android 9 and later). | about 7 MB |
| `holon-deck-<version>-lite.apk` | any processor, Android 8 and later. Everything except a model on the device: the deck is wired to a model server you name. | about 1.1 MB |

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
| The tool loop | up to 30 steps a turn; a step that reaches outside the deck is put in front of you first (*risky*, *always* or *never*); Stop ends a turn where it is; words said mid-turn are given to the mind with its next step. |
| Conversations | kept as files, named as PRE names them; a new one from the page; earlier ones on the connections page. |
| Memory | saved, searched, listed, deleted; a list of what is remembered rides in the system prompt, and the mind reads an entry in full when it needs it. |
| The web | `web_search` (Brave with a key, otherwise DuckDuckGo) and `web_fetch`, which loads a page built by scripts in a hidden browser. Cloud-metadata addresses and the deck's own port are always refused. |
| Files | read, write, edit, list, delete: inside the deck's own folder only. |
| The device | see below. |
| Voice | hold the microphone: the device's own recognition, or a server you name. `speak` says a reply aloud. |

Not carried, because they belong to a computer or are not built here: operating a
desktop (`computer`, screenshots, windows), shell commands, scheduled and
event-driven runs, RAG indexes, sub-agents and background agents, Deep Research,
Checkride, the cloud integrations (Google, GitHub, Jira, Slack and the rest), MCP,
image generation, and the fast/standard/frontier router.

## What the deck may do on the device

The deck sends nothing by itself. A message, an email, a call or a calendar entry is
opened as a draft in your own app, for you to send. Where Android has a permission
for something, Android's own dialog is the consent, asked the first time it is needed.

| Group | Tools |
|---|---|
| device | `device_status`, `clipboard_write`, `clipboard_read`*, `notify`, `torch`, `speak`, `set_volume`, `media_key`, `location`, `list_apps`, `open_app`, `open_url`*, `open_map`, `share`, `set_alarm`*, `set_timer`* |
| phone | `compose_message`, `compose_email`, `dial` (opens the dialler; places no call) |
| people | `calendar_events`, `calendar_add` (opens the entry to save), `contacts_find` |

\* asked about first, every time, unless you set the deck to *never* ask.

Tools that open another app need the deck on screen. Any tool can be switched off on
the connections page. With a model whose window is under 12,000 tokens only a core
set is offered, so that there is room left to talk.

## A model on the device: what to expect

- It is llama.cpp's server (release `b13505`), built from source for 64-bit ARM and
  run as a process of the app. CPU only.
- It starts when it is first spoken to, which takes a few seconds, and it is stopped
  again after a few minutes of quiet so the memory goes back to the device.
- Small models only. The page offers Qwen3 0.6B (0.6 GB), 1.7B (1.8 GB), 4B (2.5 GB)
  and 8B (5 GB), each only where it fits with room to spare.
- The window is 4,096 tokens, or 8,192 on a device with about 8 GB of memory or more,
  unless you set one. The model's thinking is switched off to leave room for answers.
- A small model follows tool instructions less reliably than a large one. For real
  work, wire the deck to a model on a computer; keep the on-device model for when
  there is no network.
- Its server asks for a key that the app makes anew at each start and never shows:
  another app on the device cannot use the model.
- Fetching over mobile data asks twice.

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
- The page keeps the same content policy it has on a computer: no inline script but
  its own, nothing fetched from anywhere else.
- Pages fetched for the mind are loaded in a separate hidden browser with images and
  third-party cookies off, every request checked against the refused addresses, and
  the text handed over inside a wrapper that says it is information, not instructions.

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
android/build-apk.sh --install   # and install it on the device attached over adb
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
HOLON_PUPPETEER=<puppeteer-core> node tests/android/device.js [the.apk]

python3 -m unittest tests.test_android        # the first two, and the scripts
```

`device.js` clears the app's data and changes the emulator's screen size as it goes,
so it refuses a real device unless `HOLON_ANDROID_ANY_DEVICE=1`. With
`HOLON_ANDROID_MODEL_URL=<a .gguf address>` it also fetches a model onto the emulator
and asks it a question.

## Where things are

```
android/
  engine/    everything that is not Android (plain Kotlin, runs on any JVM):
             the loopback server, the minds, the tool loop, conversations,
             memory, the web tools, the connections page
  app/       the Android part: the window (a WebView), the service that keeps a
             turn alive, the device tools, speech, the hidden browser, the
             on-device model
  llama/     build-llama.sh: llama.cpp's server for Android, from source
  tools/     make-icon.py: the launcher icon, drawn from the deck's own mark
  build-apk.sh
```

The engine can be run on a desk by itself:
`android/engine/build/install/holon-engine/bin/holon-engine --port 7750 --data <folder>`.

## What has and has not been run

Built on macOS (Apple Silicon). Run on an **Android 16 arm64 emulator** only, with no
window: the debug app through `tests/android/device.js` (every check, at seven screen
sizes, including a model fetched onto the emulator and asked a question), and the
signed release and lite builds installed and started. Of the drafts the deck hands to
other apps, only the text message was read back from the other app's screen: the
emulator has no account, so its mail, calendar and maps apps opened on their welcome
screens instead of the draft.

Not run: **any real phone or tablet**; Android 8 to 15; a device without Google's
speech service; a 32-bit or x86 device (lite build); building on Windows (the
scripts are written for macOS and Linux; on Windows use WSL). On Linux the debug
app, model runner included, is built by GitHub's runner on each push
(`.github/workflows/android.yml`, which also runs the engine's tests on Linux,
macOS and Windows); that build has not been installed on a device, and nobody has
built on a Linux machine of their own. The emulator's processor is the Mac's, so
the on-device model's speed there says nothing about a phone.

Known limits:

- The hidden browser checks every address a page asks for, but a name that changes
  what it points to between the check and the connection is not caught.
- The hidden browser and the deck's window share Android's one cookie store.
- A turn that is running when Android kills the app is lost from where it stopped;
  the conversation up to then is kept.
