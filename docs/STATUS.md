# STATUS — where holon stands

*Snapshot for outside eyes. Written 2026-12-16 by Corvus, partner-agent on this project.
Revised the same day after an outside review by Claude, and again on the 17th when the
installer learned to measure its hardware and the deck got ears — see [`REVIEW.md`](REVIEW.md).
The rule adopted in that revision: nothing on this page is called proven unless a
command on this page re-checks it.*

## What holon is, in one breath

A cyberdeck reimagined as an AI-first machine: the operating interface *is* the agent.
The hardware provides senses and sovereignty; a mind — local when possible, networked
when needed — provides the intelligence. "Layered cognition that degrades gracefully":
a weak deck still carries a small local mind; a strong one carries more; and any deck
can reach a bigger mind on the network. The deck stays sovereign either way — it just
chooses where its thoughts happen.

## What is proven — and the command that proves it

Checked live on macOS / Docker Desktop with LM Studio, 2026-12-16 and -17:

| Claim | Check it |
|---|---|
| The deck is wired to a model its engine really serves, and a message sent through the harness comes back | `python3 deck/holon_deck.py --doctor` → exit 0, with a `turn ✓` row |
| A full turn works end to end: client → PRE (container) → LM Studio → Qwen4-35B-A3B-OBLITERATED-MTP | `python3 deck/holon_deck.py --say "say hello"` → reply on stdout, exit 0 |
| The installer measures the machine, finds the engine, picks the model it has loaded, and refuses to call a deck ready until a real message has come back | `./install.sh --dry-run`, then `./install.sh` |
| The deck hears: speech becomes words, silence becomes nothing | `curl -H 'Content-Type: audio/wav' --data-binary @you.wav http://127.0.0.1:7750/transcribe` with a 16 kHz mono recording |
| The talk key can be one key, a combination, or a modifier on its own, and the deck remembers it | the *settings* panel in the dashboard; `curl http://127.0.0.1:7750/settings` |
| On a Mac the talk key nobody chose is the right-hand Option key, because macOS keeps Ctrl+Space (found 2026-12-18 on this Mac: *Select the previous input source* is Ctrl+Space, switched on, with several input sources — the page never received the key). A chosen key is the same everywhere and can be given back; a modifier that talks does not open the microphone when it is used to type | `python3 -m unittest tests.test_container` — the browser checks open the page as a Mac and as another machine; `tests.test_app.OwnWindow` holds the key in the Mac app's own web view. **Not seen:** a person's finger on the real key (the tests send the key inside the program) |
| The dashboard speaks of keys the way the machine in front of you does: Control / Option / Command on a Mac, Ctrl / Alt / Win on Windows, Ctrl / Alt / Super on Linux; a key that system keeps for itself is chosen with a word about it; a touch screen is offered the microphone button, not a key; `holon` names the way out of full-screen in the same terms (F11, or ⌃⌘F on a Mac) | `python3 -m unittest tests.test_container tests.test_launcher` — the browser checks open the one page as Linux, Windows, a Mac, a machine set to Japanese and a touch screen. **Chrome on a Mac stood in for all of them:** the page was told which system it was on. Not opened in a browser on Windows |
| One command brings the deck up if it is down and opens it full-screen in a window of its own | `./holon` (`./holon --dry-run` prints the plan). On this Mac a Chrome window started the same way reported `display-mode: fullscreen`, 1728 px wide on a 1728 px screen |
| A deck starts in its look (夜光 yakō) and does exactly what the plain page does | `python3 -m unittest tests.test_container` — every browser check runs on a deck as it starts, and a second time on the plain page; `./holon look plain`, `./install.sh --theme plain`, or `/?theme=plain` for the page with nothing on. A choice made in the page or with `holon look` outlasts a rebuild |
| The deck has an icon among the machine's apps, and the icon does what `holon` does: starts the deck if it is down, opens its window, brings an open window forward | `python3 -m unittest tests.test_app tests.test_launcher`. Run for real on Linux (a Debian 12 container with a virtual screen, openbox and Chromium): `holon app` wrote an entry that passes `desktop-file-validate`; the first click opened the deck full-screen in a window of the entry's class, the second brought it forward (with `wmctrl`, and with `xdotool` alone) and opened no second window; *Open in a Window* was not full-screen; with the deck gone and no Docker, a dialog said so. Asked of that Linux the way a desktop asks (2026-12-19): GIO lists Holon among the apps to show, and finds it by "holon", "deck" and "assistant"; the icon theme resolves all eight sizes; a menu built from the standard menu file (LXDE's) has it under Accessories; `gtk-launch holon` opens it; the window's own icon, read back from the window, is the ring and not Chromium's; after `holon app --remove` every one of those answers is empty. On a Mac the app goes into `/Applications` — the Applications in Finder's sidebar — and into the home folder's `~/Applications` only where that is closed to the account, saying so; one copy is kept. On this Mac it is in `/Applications`: `plutil -lint` and `codesign --verify --deep --strict` pass, Spotlight finds it, macOS has that one Holon on record, and its program handed a click to a stand-in `holon` |
| On a Mac the deck is a program of its own: `Holon.app` holds the deck's page in its own window (WebKit), under its own Dock icon, and `holon` opens that app | `python3 -m unittest tests.test_app.OwnWindow tests.test_launcher`. On this Mac (macOS 27.2, Apple Silicon) the installer compiled it in two seconds and signed it; `codesign --verify --strict` passes. Its web view loaded the dashboard against a stand-in harness and ears behind a transparent window: the 夜光 look drew as it does in Chrome (picture looked at), the page reached the harness, the right-hand Option key arrived as that key, the app answered WebKit's microphone question for the deck's page, and 16 kHz speech from WebKit's stand-in microphone reached the ears and was sent. Launched once for real, in the background and in a window, against the same stand-in: macOS listed it as a foreground app named Holon with one 1280-wide window, it did not take the front, and its page reached the harness |
| On Windows the Start menu and Desktop icons are written, Windows loads the icon, a click opens the deck in a window of its own and a second click brings that window forward | `.github/workflows/windows-icon.yml` runs `tests/windows/icon.ps1` on GitHub's Windows runner whenever the app or the page changes. 2026-12-19, Windows 10.0.26100 with Windows PowerShell 5.1: the dashboard ran on Windows itself; `install-app.ps1` wrote both shortcuts (read back: hidden PowerShell, the copied script, the port, the mode, the icon file); Windows loaded the icon at 16, 24, 32, 48 and 256 px; opening the Start menu shortcut started Chrome as an app window on the deck's page with the deck's own profile, and the window took the page's title; a second open logged `open window: focused` and left one window; a browser there named the unchosen key `Ctrl + Space`; `-Remove` took everything away. Windows itself lists Holon among the Start menu's apps (`Get-StartApps`), and the picture it draws for each shortcut and for the open window is the deck's ring — compared with the deck's icon, and looked at in the pictures the run keeps (the taskbar, the title bar, the Start menu's search result). **Not covered:** WSL — see below |
| The page carries the deck's icon (a browser's tab, and the window a Chromium-family browser gives the deck) | `python3 -m unittest tests.test_container` — served from the dashboard under `img-src 'self'`, loaded in the browser checks |
| A new conversation is started from the page (`new conversation`; on a Mac also *Deck › New Conversation*): the harness makes it, the deck remembers which one it is in, a reload or a reconnect stays in it, and the one before is a press away | `python3 -m unittest tests.test_container` (the dashboard asks the harness; a harness that says no leaves the deck where it was; a name that is not a conversation's is refused) and the browser checks. In headless Chrome on this Mac, in Chromium in the Linux container, and in the window the Linux icon opens (2026-12-19) |
| PRE's connections are reached from the deck's page, in a window that belongs to the deck: a second window of the Holon app on a Mac, a small window beside the deck's where the deck has a browser window of its own, a new tab in an ordinary tab. PRE's page opens on its Connections settings (`?open=connections`) and is given no hold on the deck's page | Mac: `tests.test_app.OwnWindow` — in the app's web view the link is sent beside the deck, and the app's second window (on no screen) loaded the stand-in's page at 760 px. By hand, the same unseen window against a real PRE started from a scratch home: Settings filled the window with Connections at the top, 16 cards, nothing wider than the window (picture looked at). Linux (container, Chromium app window on a virtual screen, `tests/browser/appwindow.js`): the click opened a 760 × 860 window of its own with no address bar, `window.opener` was null there, the deck's page stayed. Chrome makes a window asked for with `noopener` a tab, so the small window is opened empty, let go of, then sent on. **Not seen:** the Mac app's second window on a real screen; a real sign-in to a service from it |
| The look's full-screen control (`FULL`) fills the screen and gives the window back, and says so truthfully in each kind of window | Browser checks (`tests/browser/dashboard.js`): in a window the page fills the screen itself and undoes it; in a window the browser put full-screen it names the key that leaves it (F11; ⌃⌘F on a Mac) and a press changes nothing; a kiosk is offered nothing, also after a reload; in Holon's own window it asks the window and shows what the window says. Mac app: the page in WebKit asked the window (`ask window`, `do fullscreen`) and its label followed the answers — **the real window going full-screen was not watched** (it would have covered this Mac's screen). Linux, real windows: `FULL` and `EXIT FULL` changed the window's state (`fullscreen` / `normal`); the icon's default full-screen window read `全画面 F11`, a real F11 (xdotool) left it and the control became `FULL` again; a kiosk (`holon --kiosk`, which now tells its page it is one) showed no control and ignored F11 |
| A look cannot loosen the page: it is written in under the page's own nonce, the content policy is unchanged, and one that could close its tag is not worn | `python3 -m unittest tests.test_container.Dashboard` |
| The client survives an idle link, reconnects when it drops, falls back to a reflex model, and carries deferred work forward | `python3 -m unittest tests.test_deck` |
| With `--desktop` the deck sees and operates the desktop of the machine it runs on: asked for a screenshot, the agent in the container took one of this Mac's screen through PRE's host bridge and the picture came back into the conversation (2026-12-18) | A second deck in a scratch copy, on its own ports: `./install.sh --desktop` made the token, wrote the helper's login item and reported what was missing; with the helper running, `./holon desktop` → attached, and a real turn used `display_info`, `screenshot` and `computer` on the Mac. **Not yet run:** the helper started by launchd at login (in that check it was started by hand, with launchd left alone), and so the macOS permission step for Node. |
| A link, a model's output, or a stray keypress cannot make the dashboard speak or approve for you | `python3 -m unittest tests.test_container` (drives a real browser when Chrome is present) |

Checked on Linux — arm64, Docker Engine 29 and Compose 5 **inside a docker-in-docker
container**, not on a bare machine — with an "Ollama" listening on loopback only:

| Claim | How it was checked |
|---|---|
| A plain Linux engine gets the host's network, and the deck reaches an engine that listens only on `127.0.0.1` | `./install.sh` → `the deck is ready ✓`; the only listening sockets were on `127.0.0.1`, and the ports refused connections on the machine's other address |
| holon's own mind tier (`--mind`) carries a deck with nothing else installed, bridged and on the host network | `MODEL_FILE=qwen2.5-0.5b-instruct-q4_k_m.gguf ./install.sh --mind` (and `--net host`) → ready ✓, context 16384, `--say` answered |
| The ears build and hear on Linux | a spoken WAV through `/transcribe` came back as its words |

The whole suite: `python3 -m unittest discover -s tests` — 228 tests, standard library
only, run against a fake harness, a fake engine and fake ears. When Chrome is installed
the dashboard is driven in it twice: 128 checks on a deck as it starts (wearing its
look), 114 on the plain page. On a Mac with the Xcode command line tools the app's own
window is compiled and its web view is driven too. When PowerShell 7 is installed the
Windows scripts are parsed and run in their say-what-you-would-do mode; Windows itself
runs them on GitHub's runner: `tests/windows/icon.ps1` (the icon: 34 checks on
2026-12-19, and it keeps pictures of what Windows drew), then
`tests/windows/window.ps1` (the page's own checks in a browser on Windows, and the
window the shortcut's script opens, looked into through the browser's debugging port).

On Linux the suite was run in a throwaway container of the deck's own image (Debian 12,
Chromium, as root, so with `HOLON_CHROME_ARGS=--no-sandbox`, and with a Japanese font
added — without one, the check that counts the pixels of the large kanji fails):
everything passes except the six `Compose` tests, which need Docker inside the
container. The Mac halves of the launcher and the app installer run there through
stand-ins; the app's own window is a Mac program and is skipped. The icon was then
clicked there for real, on a virtual screen with openbox (2026-12-19, this code): the
entry passes `desktop-file-validate`; the first click opened the deck full-screen in a
window of the entry's class, and the page in that window — asked through Chromium's
debugging port — called itself Linux, named the key `Ctrl + Space` and carried the
deck's icon; `holon` said F11 leaves full-screen; the second click brought the window
forward and opened no other; *Open in a Window* was a window; with the deck gone and
no Docker, a dialog said so. The window was then looked into (`tests/browser/appwindow.js`,
21 checks, Chromium 156): the page knows it is in a window of its own; the way to
PRE's connections opens a small window beside it; a new conversation starts, is kept
across a reload, and the one before is a press away; the full-screen control works in
both directions, and in a window the browser itself put full-screen it names F11 —
which was then pressed for real and left it. (As root in a container Chromium keeps a
warning bar above the page, so a full-screen page there is 56 px short of the screen.)

An icon cache is where a Linux install can leave a lie behind. GTK trusts a
`icon-theme.cache` in the icon folder over the folder itself, so a cache that
predates the icon hides it, and one made at install still names it after it is gone
(seen: the desktop gave a name with no picture behind it). The installer therefore
never starts a cache, and brings an existing one up to date both when it adds the icon
and when it removes it. Run with the real `gtk-update-icon-cache` in the container:
with no cache, none was made and the icon was found; with one already there, the icon
was found after install, was gone after `--remove`, and another program's icon in the
same folder was found throughout.

Checked for the **Android app** (`android/`), 2026-12-19 and 2026-12-21 — built on
macOS (Apple Silicon), run on **arm64 emulators with no window**: Android 16
throughout, and Android 12, 8.0, 7.0, 6.0 and 5.0 where a row names them. One real
phone has had the first build installed and started, 0.2.0 and then 0.3.0 put over
it, and its hands switched on over the cable (the last two rows); nothing else has
been checked on a real device:

| Claim | How it was checked |
|---|---|
| The app is one signed file to put on a device, with and without the on-device model runner, and it installs from Android 5.0 | `android/build-apk.sh` (8.0 MB at 0.3.0), `--lite` (1.9 MB), `--debug`; `apksigner verify --min-sdk-version 21` on both; the 0.2.0 release installed and started on the Android 16, 12 and 5.0 emulators and its lite build on Android 5.0, each answering nothing without the app's key; the 0.3.0 release installed over older ones and used on Android 16 and 5.0 (the update row). The 0.3.0 lite build has been built and verified, not installed |
| The engine the app carries does what the harness does: a turn in words, steps with approval, Stop, words said mid-turn, a window too small, the OpenAI, Anthropic and Ollama wire formats, a model on the machine itself, conversations, memory, the connections page | `cd android && ./gradlew :engine:test` — 69 tests on a JVM, no Android needed (the screen outline, its numbering, what is asked first and the notifications among them, against made-up screens); also `python3 -m unittest tests.test_android` (44 tests) |
| The page fits and works at the sizes of phones, tablets and the windows between (nine sizes, 320 px wide and up): nothing off the side, everything pressed is finger-sized, the keyboard is not raised unasked, a turn and an approval work | `tests/browser/phone.js` in headless Chrome, through `tests.test_android`: the app's engine in its look (331 checks) and plain (198), a computer's deck in its look (288) and plain (155) |
| The installed app does what the deck does: its window and key, the look, Back and FULL, the connections saved and the key sealed, a turn, an approval, the real soft keyboard, each of the 22 device tools (among them a notification, the calendar, contacts, location, a timer, the dialler without a call, and a text message whose words were read back from the messages app, unsent), a page built by script read through a hidden browser, words shared from another app, the microphone asked for, the service that ends when idle, and six other screen sizes | `tests/android/device.js` on the Android 16 emulator, a stand-in model server on the Mac: 150 checks at 0.3.0. Five runs: three held all 150, two missed the same one, `compose_email` (the deck said it had handed the draft over, and the mail app, which has no account on the emulator, was not in front afterwards; both misses were second runs on an emulator already used once, and why was not found out: on a run that held, Android logged the start as accepted). And at 0.2.0 all 141 of that day on Android 12, whose web view (91) is the oldest that has shown the deck's own page. The emulator has no account, so its mail, calendar and maps apps opened on their welcome screens: that the deck handed them a draft was checked, what they showed of it was not |
| With its hands switched on in Android's settings, the deck sees and operates the other apps, and is stopped by a touch | `tests/android/hands.js`, 2026-12-21: on Android's own Settings app it opened it, read it as a numbered outline, pressed by number, read, went back, scrolled, swiped, typed into the search, took several steps in one, and pointed at a row with a ring; a tap on its strip stopped the turn; a touch on the screen mid-turn made it let go. Android 16: 54 of 54. Android 12: 54 of 54. Android 8.0 and 7.0: 50 of 50. Android 6.0: 45 of 45 (no finger strokes there). Android 5.0: 24 of 24 (nothing can be drawn over another app there, and that image has no phone line) |
| A step that sends, removes or lets something in is put to the person wherever they are | the same: *Uninstall* on an app's page asked about on a card over that app (no, then yes), *OK* under a question asked about, *Cancel* not; the question moved to a notification when the hands were switched off, and was answered there; a question asked on the deck's page followed the person out as a notification; in *pause* the step went ahead after five seconds and was stopped when told. What is asked first in a banking or password app, and for a password field, is checked against made-up screens in the engine's tests only |
| Asked to change something of its own, the deck works its own page with its hands: its settings and its Home panels after one yes for the turn, never the conversation, the box or a way to the connections | `tests/android/hands.js` on the Android 16 emulator, 2026-12-26 (1.6.1, a stand-in model): a point, the connections button and the box were each refused with nobody asked; the first step in its settings was asked about on the page, a no left them shut, a yes let it open them and change what becomes of spoken words (the saved setting changed); in the next turn, after a yes, it scrolled and closed the settings, opened Home, which a turn otherwise keeps shut, read its Recall view, and was refused *Manage memory*, which leads to the connections; a look chosen by its hands was saved and worn when the turn ended. 67 of 67 with these, and 67 of 67 on the Android 12 emulator, whose web view (91) tells the page's part names too. `cd android && ./gradlew :engine:test`: 102 tests; against made-up pages, a part that calls itself "settings" inside the conversation stays the conversation's, a waiting question and a Step job keep its hands off, a page that names none of its parts is not worked, the yes is for the page as it was when asked, and a Home button that clears something is asked about by itself. The update from the published 1.4.0 to 1.6.1 (`tests/android/upgrade.js`, Android 12 emulator): 30 of 30 in four runs of five; in the first, on an emulator just made, everything saved was kept but no turn could be started from the page until it was loaded again, which was not seen again and not explained. Not run: Android 8.0 and older (the small page there has neither panel; a web view that tells no part names is covered by the engine's tests only), a real phone with its hands on, and a real model choosing these steps |
| The daily reading may answer as long as the person set for the mind, or an eighth of the model's window (4,096 to 16,384 tokens) where they set nothing; an answer cut off at the limit is shown as incomplete, never used in part | `CuriosityTest` in `cd android && ./gradlew :engine:test` (103 tests): a window of 262,144 asks for 16,384, 65,536 for 8,192, a small or unset one 4,096; a **longest answer** of 48,000 or of 512 is what is sent; a cut-off answer is refused as the limit. `tests/desktop-jobs.cjs` holds the computer's deck to the same rule. 2026-12-26 (1.6.2), Android 16 emulator, a stand-in model: `tests/android/device.js` 155 of 155, and `tests/android/upgrade.js` from 1.6.0 30 of 30. Not run: a real model that thinks first completing a reading. On a computer, PRE still holds a hosted or OpenAI-compatible connection with no limit of its own to 4,096 |
| It reads and clears notifications, sends a text, reads texts, places a call, reads the call history | the same, on the emulator's pretend phone line: a notification posted by the check was listed and cleared (Android 10 and later); a text sent after a yes and read back with one that came in; a call placed after a yes and found in the history. Android 8.0 alone would not send a text without the phone-state permission: found by this check, fixed. `notifications` `reply`, `open` and `press` are checked in the engine's tests only |
| An old phone is a deck: the app runs from Android 5.0, with a small page where the web view is older than 84 | `tests/android/old.js`, 2026-12-21, on Android 8.0 (web view 58), 7.0 (53), 6.0 (44) and 5.0 (37): 33 of 33 on each: the small page fits and what is pressed is finger-sized, the mind wired from its short form, a turn, a step asked about and refused, the date and the state of the device, the calendar, memory, Android's own keyboard, the mind and the sealed key still there after a restart, Back. With `HOLON_ANDROID_ONLINE=1` each fetched a site signed by Let's Encrypt; a build without the two certificates the app carries failed that on Android 6.0 |
| The deck can look at itself: what it is and how it is set up on the device, its settings, its tools and why one is missing, and the source it was built from, which the app carries. It changes a setting of its own only after a yes, can make itself more careful and never less, and is never shown a key | 2026-12-21, version 0.3.0. `SelfTest` in the engine's tests (15): what `about` tells and that no key, name, password or query string of an address is in it; a change asked about first, a no leaving it as it was; less careful, the person's settings and a value that does not exist each refused without a question; each tool's state; every Kotlin file carried whole, read a page at a time with the pages making the file, found by a short name, searched. `tests.test_android`: the build's list holds every source file of the engine and the app, each the size it says, and nothing that looks like a key. In the installed app: `device.js` on Android 16 (ten checks: the version and commit it names, the mind, no key, 48 files carried, the manifest read from inside the app, a word found, a setting changed after a yes and put back), `old.js` on Android 5.0 (two), and in the **signed release** through `upgrade.js` on Android 16 and 5.0 (two). Not checked: a real model using the tool unprompted, on any device |
| A newer build put over an older one keeps what the person saved | `tests/android/upgrade.js`, 2026-12-21, Android 16 emulator, the two signed releases: 0.1.0 installed and used, 0.2.0 installed over it (`adb install -r`, as `install-apk.sh` does it), 28 of 28: the mind and the key the older build sealed, the conversation with every message, a memory, a file in the deck's folder, the settings and a permission were there afterwards, and the conversation went on. With 0.3.0 as the newer build (30 checks, the last two being the newer build naming its version and reading its own source): 0.2.0 → 0.3.0 and 0.1.0 → 0.3.0 on Android 16, and 0.2.0 → 0.3.0 on Android 5.0, where the key is sealed the older way: 30 of 30 each. On the real phone below, 0.2.0 went over 0.1.0 the same way and Android counted it as an update; what it kept there was not looked at |
| Over a cable, one command gives the deck its hands and its permissions, and takes the switches back | `android/install-apk.sh --check`, `--powers`, `--no-powers` against the Android 16 emulator (both services bound, ten permissions given, then both off) and `--check` on Android 7.0 and 8.0; every branch (an older Android, a permission refused, hands that would not come on, a phone that is not 64-bit ARM) with a stand-in adb in `tests.test_android.PuttingItOnAPhone` |
| A model fetched onto the device runs there and answers; its server refuses a request without the app's key | the same, with `HOLON_ANDROID_MODEL_URL`: Qwen3 0.6B (0.6 GB) fetched in 37 s, started, a question answered (four further checks; run once, earlier the same day). The emulator runs on the Mac's processor, so its speed says nothing about a phone |
| The app's engine holds a turn with a real model on another machine, and takes a step on the device | emulator → LM Studio on the Mac (`10.0.2.2:1234`): the window read from the server (301,251 tokens), an answer in 4 s, one `device_status` step and its answer |
| The engine's tests pass on Linux, macOS and Windows, and the app builds on Linux, model runner included | `.github/workflows/android.yml` on GitHub's runners, 2026-12-19: the 36 engine tests on `ubuntu-latest`, `macos-latest` and `windows-latest`; `tests.test_android` on Linux (22 tests, the page at phone sizes among them); `android/build-apk.sh --debug` there built llama.cpp with the runner's NDK (about 5 minutes) and a 7.8 MB debug app, kept as the artifact `holon-deck-debug`. The first run failed on Windows, where the engine's file tools named a file with a backslash; fixed, and the next run passed. Again on 2026-12-22 (UTC) at 0.2.0, on a head of `main` that held it: the 54 engine tests on the three systems, `tests.test_android` on Linux (43 tests, the page's JavaScript-of-2017 gate among them) and the debug build. And the same day at 0.3.0 (`e884e06`): the engine's tests on the three systems, the deck looking at itself among them (69 on the Mac), `tests.test_android` on Linux (44 tests, 3 for an emulator skipped) and the debug build. The app a runner builds has not been installed anywhere |
| The signed app installs on a real phone over a cable and starts there | 2026-12-19, a Samsung phone on Android 17 (arm64): `android/install-apk.sh --check` named it as ready, `android/install-apk.sh` installed the release build; the app was then opened, its process stayed up, its server answered 403 without the app's key, and Android logged no crash for it. 2026-12-21: the 0.2.0 release installed over it the same way, and Android counted it as an update of the app that was there (first-install time unchanged, version 0.2.0); it was not opened from here. Later that day the 0.3.0 release, built from `e884e06`, went over that the same way (again an update: first-install time unchanged, version 0.3.0), and at the owner's word `android/install-apk.sh --powers` switched on its hands, the notification access and Android's permissions; `--check` then named both as on, and Android had logged no crash for the app. Still not opened from here. Not checked there: the page as that screen draws it, a turn, the hands at work (switched on, never used), the device tools, speech, a model on the phone, what the update kept of what was saved |
| When the phone is not ready, the install says which of the usual things is in the way: no phone seen (USB debugging off), this computer not yet allowed, offline, no permission to the port, more than one device, and Android's own refusals (another key, a newer version, the wrong processor, no room, a no on the phone's screen) | `tests.test_android.PuttingItOnAPhone`, with a stand-in for adb: every state and every refusal, and which build is picked when none is named. On the real phone only the ready state and a successful install were seen; the first attempt there, before this script, failed with USB debugging off and a message that did not say so |

## What is built but not yet checked by anyone

- **A bare Linux machine.** The Linux run above was a container pretending to be one.
  Nothing suggests a real one differs, but nobody has stood at it.
- **GPUs.** `--accel cuda` and `--accel vulkan` render to valid compose files and the
  images exist for both architectures; neither has run on hardware. Vulkan is opt-in
  for that reason.
- **x86-64 on real hardware.** Both images build for `linux/amd64` and start — the
  harness image runs, the ears load their model — but under emulation on an Apple
  Silicon Mac, not on an x86-64 machine.
- **Windows (WSL)** and **32-bit ARM** are recognised by the installer and untried.
  (The Windows side of the icon has run on Windows; the deck itself, in WSL, has not.)
- **A real microphone.** Push-to-talk was driven in Chrome with a recorded sentence as
  the microphone stream — real browser, real recorder, real speech model — but not with
  a person and a headset. Safari and Firefox are untried.
- **The look, anywhere but Chrome on a Mac.** yakō was looked at in screenshots — every
  presence, windows from 760 to 1728 px wide, at 1x and 2x — and once on the live deck.
  Its kanji are drawn with whatever Japanese type the machine has: on a Linux box with
  no CJK font they are boxes (seen in the container run of the icon; the rest of the
  look drew as it should). Safari and Firefox are untried.
  The Japanese labels were written by a model and have not been read by a Japanese
  speaker.
- **The launcher, on a real Linux desktop.** It has opened the deck on Linux only in a
  container (X11, openbox, Chromium). GNOME, KDE, Wayland (where an open window cannot
  be brought forward), `--kiosk`, other Chromium-family browsers, starting Docker
  Desktop when it is closed, and the fall back to your usual browser when there is no
  Chromium at all are written and untried; the tests use a stand-in for docker and for
  the browser.
- **The Mac app, used by a person.** The app's own window has been launched once, in
  the background and against a stand-in deck. Not seen: the icon clicked in the Dock or
  Launchpad; full-screen and kiosk (both would have covered the screen of the person
  working on this Mac); the real microphone — macOS's question for Holon, and how long
  the first word waits for it (WebKit's stand-in microphone took most of a second to
  open); the app starting a deck that is down through the real `holon start` (the
  bring-up was run with a stand-in holon); the failure sheet and the *Deck* menu; a
  second `holon` bringing the running app forward (tested with a stand-in for `open`).
  It has run on macOS 27 on Apple Silicon only; the app asks for macOS 12 or newer.
- **The Mac app as a script** (a Mac without the Xcode command line tools):
  `Holon.app` has been written and inspected, not double-clicked. Its program is a
  shell script, so the first real launch is also the first test that macOS starts it
  without asking for Rosetta (the bundle says it is native; this Mac has Rosetta, so it
  cannot show the difference). Bringing an open browser window forward asks AppKit to
  activate the browser's process — the call answers yes for the app already in front,
  and whether macOS honours it from the icon's process has not been seen.
- **The Mac app's two new doings, on a real screen.** The page asking the window to
  fill the screen, and PRE's page opening in a second window, were run in the app's
  web view with windows nobody sees. Not seen: the window actually going full-screen
  and back from the page's control, the second window over a full-screen deck, the
  *Deck* menu's New Conversation and Connections, and a sign-in to a service started
  from that window (it is handed to the person's browser).
- **The Windows icon with a deck in WSL behind it.** The Windows half now runs on a
  real Windows machine (the table above), but that machine had no WSL: the dashboard
  was already answering, so the icon never had to start the deck. `wsl.exe … holon
  start`, starting Docker Desktop first, and the hand-over from a WSL shell to
  PowerShell that `holon app` makes are unproven. Nobody has looked at the window
  either: the runner has a desktop, and no one in front of it.
- **A mind on another machine (`--endpoint`).** The wiring is tested against a fake
  engine. The earlier "streams back across the wire" result was a stub that returned a
  canned greeting, not a model.
- **A fleet harness (`--url … --user …`).** The login path is kept from the first
  client and was not exercised.
- **`--install-docker`** on a bare Linux box.
- **The Android app on a real device, past installing, starting and updating it.** Everything
  above ran on emulators: Google's plain Android 16, 12, 8.0, 7.0, 6.0 and 5.0, on the
  Mac's processor. Not run: a turn or any tool on a real phone, and least of all the
  deck's hands there, since makers change where the switches are, what a battery
  saver does to a service and what their apps call their buttons; apps other than
  Android's own (a browser, a chat app, a shop, a bank); a tablet; Android 9 to 11
  and 13 to 15; a web view between 59 and 90 (58 and older showed the small page, 91
  and 133 the deck's own); a device with no speech service; the lite build on a
  32-bit or x86 device; a phone with 1 GB of memory; a model on a phone's own
  processor and memory; hours in a pocket (what Android does to the app and to its
  hands in the background); mobile data.
- **A real model using the `deck` tool on its own account.** Every check of the
  deck looking at itself told a stand-in which step to take; whether a model reaches
  for it when asked what it is, and reads its source to good purpose, has not been
  watched on any device.
- **Building the Android app on a machine of someone's own that is not a Mac.**
  GitHub's Linux runner builds it on every push that touches it (above), and that
  is the only Linux build so far; on Windows (through WSL) it has not been built
  at all. The signed release build has only been made on the Mac.

## What is scaffolded

- **The flashed-image pipeline (`image/build.sh` + manifests).** Its dry run checks that
  the manifest parses; the build itself has never executed and will not survive a first
  run as written ([`REVIEW.md`](REVIEW.md) lists why). Distro direction: Debian
  bookworm, deliberately minimal, tuned around serving a chosen model family.
- **The V0 repurpose deck** — a laptop plus ~$12 of microcontroller (Adafruit QT Py
  RP2040 + rotary encoder). Firmware is designed but unwritten. The client now exposes
  what the firmware needs: `--state-file` (presence, for the LED) and `--say` with exit
  codes (for a button); and the dashboard's talk key can be bound to whatever key the
  board's button sends (`F13`, say).
- **Ambient sensor language** — NeoPixel states per `SENSORS.md`; active sensor input
  is proposed but unbuilt.

## Known gaps that matter

1. **The approval key has almost nothing to approve.** PRE asks for consent only before
   `process_kill`, `memory_delete` and a handful of delete/send actions. Shell commands
   run unasked. holon's consent grammar needs a consent policy holon owns.
2. **`--lan` publishes an agent that runs shell commands to anyone who can reach the
   port.** Local PRE has no login by design; the loopback binding is the only gate.
3. **PRE's REST API answers to any `Host` header**, which leaves it reachable from a web
   page through DNS rebinding. The fix needs no credential (refuse unknown hosts) and
   belongs in PRE; holon's own dashboard server already does it.
4. **PRE's router is switched off on a holon deck.** Its fast tier always calls one
   named model on a local Ollama, whatever provider is wired; on a deck wired to
   anything else a new session's short message came back empty. holon writes
   `router.json` with the router off — once, and never over a file that is already
   there. PRE's fast tier should use the wired provider, or fall back when its model is
   missing; until then the deck's quick layer is the client's reflex, not PRE's.
5. **The harness's own prompt is about 7,400 tokens** before a word is said (measured
   on Qwen). A mind with an 8k context cannot hold a conversation through it, so the
   thin class gives the containerized mind 16k. Nobody has measured what that costs on
   a Pi. A leaner prompt for small decks belongs in PRE.
6. **The deck's voice is opt-in and unmeasured on small machines.** Replies can be
   read aloud by Piper (`holon mouth`, `./holon install --mouth`), exercised on one
   Windows PC and in CI on x86-64 and arm64 Linux images. Nobody has timed it on a
   Pi, and nobody has listened to it on a Mac or a Linux desktop.
7. **`--desktop` widens what `--lan` gives away.** A deck that shares its machine's
   desktop and is published beyond loopback hands that desktop — screen, keyboard,
   pointer — to anyone who can reach the port, and lets them answer the agent's
   "allow this step?" themselves. The installer warns; nothing refuses. On Linux the
   helper has been run on an X11 desktop inside a container, not on a bare machine;
   on Windows (WSL) not at all.

## Open questions

The four questions this page first asked — the interface ceiling, the handoff protocol,
what makes a deck know its mind, and where depth should go next — are answered in
[`REVIEW.md`](REVIEW.md). The ones still open after that:

1. Who owns the consent policy — a configurable confirm set in PRE, or a broker in
   holon? And should the tier knob select *autonomy* rather than model size?
2. In the container class the agent's hands are inside the container. Is that the
   intended body, or should a deck's agent reach the machine it sits on?
3. What is the smallest reflex model that is still worth talking to?

## How to see it for yourself

```sh
git clone https://github.com/sunkencity999/holon && cd holon/image/classes/deck-container
./install.sh --theme yako                 # measures the machine, detects your engine; --endpoint for a networked mind
../../../holon doctor
../../../holon                            # the deck, full-screen — hold Ctrl+Space (on a Mac, Right Option) and talk
```

Talk to it. Then tell us what's missing — that's the part we need most.
