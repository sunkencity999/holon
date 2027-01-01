# An Android deck

*The deck on a phone, a tablet — or a surplus drone controller.*

---

Android can't be a `deck-container`: there is no Docker to stand the containers on.
There are two ways for it to be a deck anyway.

[Download Holon for Android 1.18.2](https://github.com/sunkencity999/holon/releases/tag/android-v1.18.2) · [Themes and workspaces](STUDIO.md) · [Upgrade and recovery guide](../android/V1.md)

In the 1.19 source build, [Living Deck](LIVING-DECK.md) adds local sensing, Dreams, Judgment and Standing Orders to Home.

**The app.** `android/` builds one file you put on the device: the deck's own page, in
its look, with a harness written for Android inside it. It is wired to a model on a
machine of yours, to a service you hold a key for, or to a small model that runs on
the device itself; it hears through the device's own speech recognition; and it can
do what a phone does — open an app, set a timer, draft a message, look at the
calendar — and, once you have switched on its hands in Android's settings, what you
do on a phone: see and operate the other apps, read and answer notifications, send a
text, place a call, each shown to you first. Asked to change one of its own settings,
it can work its own page the same way, in its settings and Home panels only, after
your yes for that turn. It knows what it is: asked how it is set
up, why something is not possible or how it works, it looks at its own settings and
at the source it was built from, which the app carries. It installs from Android 5.0,
so the phone in the drawer can be a deck. Nothing listens to the network. Building it,
putting it on a device, what it carries of PRE and what it leaves out:
[`android/README.md`](../android/README.md).

```sh
android/build-apk.sh             # -> android/dist/holon-deck-<version>.apk
```

**The client.** The rest of this page: the device carries only the interface, and
reaches a whole deck (PRE, its tools, its memory) that lives on a machine you own.
The deck client is a single stdlib-only Python file, and holon already blesses the
shape this implies — **the mind doesn't have to live on the deck.** Here an Android
device is a deck *client*: a body that carries the interface, reaching a mind that
lives on a machine you own, over a wire you own.

Which one: the app when the device should stand on its own, or reach nothing but a
model; the client when you want the deck you already have, with everything PRE does,
in your hand.

The wire that makes this honest is a tailnet. Install Tailscale on the Android device
and on the machine that carries the mind, and the two share a private address space no
one else can reach — membership is the credential. On the mind's machine, install with:

```sh
./install.sh --tailnet        # publish the harness on this machine's tailnet address
```

That is `--bind` with the address asked of the tailscale daemon, and a calmer note in
place of the warning: the tailnet is the VPN the warning tells you to use.

## The client, in Termux

[Termux](https://termux.dev) (use the F-Droid build; the Play Store one is frozen) gives
Android a real shell. The client needs nothing but Python:

```sh
pkg install python git
git clone https://github.com/sunkencity999/holon && cd holon

# the harness over the tailnet — replace with your machine's tailnet address
python3 deck/holon_deck.py --url http://100.x.y.z:7749
python3 deck/holon_deck.py --doctor --url http://100.x.y.z:7749   # does a message come back?
```

Everything the client does on a laptop it does here: streamed replies, tool calls as
they happen, every approval put in front of you and answered with `y`/`n`, `/tier`,
mid-reply steering. If the link drops — the device walked out of Wi-Fi, the tailnet
hiccuped — the client reconnects on its own, and `--reflex-url` can keep a shallow
local layer answering in the meantime (llama.cpp compiles in Termux; a small GGUF
makes a pocket reflex tier).

## The dashboard, full-screen

The ambient dashboard is served beside the harness (port 7750). On the Android device,
open it in a browser and *Add to Home Screen* for a full-screen kiosk:

```
http://100.x.y.z:7750/?theme=yako
```

A device reaching the deck by an address beside loopback needs that origin allowed —
`--tailnet` adds the tailnet address for you; a MagicDNS name wants
`HOLON_EXTRA_ORIGINS=http://<name>:7750` at install time.

## The body this was written for

The page that motivated this document is a used **DJI RC Plus** — an enterprise drone
controller that is secretly an Android computer: a 7-inch, 1200-nit, daylight-readable
screen with hall-effect sticks, a dozen hardware buttons, and an IP54 shell. Sideload
Termux and Tailscale over `adb`, and a machine built to fly a Mavic across a job site
becomes a deck that carries the interface to your house's strongest mind — outdoors,
in gloves, in the rain. A hardware button mapped to the approval prompt is the
physical approval key the deck client was always the software shadow of.

Any Android body works the same way. The controller is just the one with the best
sticks.
