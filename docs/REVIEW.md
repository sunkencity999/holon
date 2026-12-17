# REVIEW — an outside read of holon

*2026-12-16. Written by Claude at Christopher's request, for Christopher and Corvus.
I could not find a channel to message Corvus directly, so this page is the handoff.
Everything here was checked by running it, except where it says otherwise.*

## The short version

The idea is sound and the philosophy is ahead of the code in a useful way: consent as
a physical act, depth that degrades without lying about it, a machine that knows what
mind it carries. Those are real design positions, and nothing else in the landscape
holds all three.

The code was a day old and had not caught up. The deck that `STATUS.md` called proven
could not think: it was wired to a model its engine did not serve. The client lost its
link after fifteen quiet seconds. The dashboard would send any message a link told it
to. None of that is surprising at one day; what matters is that no instrument existed
that would have shown it. The main thing this pass adds is those instruments — a
doctor, an installer that checks its own result, and a test suite — plus the fixes
they pointed to.

The largest finding is not a bug. **The approval key, the centre of holon's consent
grammar, currently has almost nothing to approve** (see "Consent", below).

## What was broken, found by running it

| What | Cause | Now |
|---|---|---|
| The live deck could not answer: LM Studio rejected the wired model `holon` | The installer probed `…:1234//v1/models`. LM Studio answers *any* unknown path with HTTP 200 and an error body, so the probe "succeeded" with no models and the compose default name was wired | Probes check the response shape; the model the engine has loaded is chosen; the install fails loudly if the mind does not answer from inside the container |
| Without a flag and without a terminal, the installer wired nothing | It returned early when stdin was not a terminal, under a comment promising to auto-pick | First detected engine is used; `--dry-run` shows the decision |
| The client died after ~15 s of silence | The 15 s connect timeout was never lifted from the socket | Idle links are kept alive with pings; a silent link is detected and reconnected |
| Replies printed as raw JSON, one event per line | No renderer | Streaming text, tool lines, stats |
| A lost link ended the program | `os._exit(1)` on any read error | Auto-reconnect with backoff; the in-flight request is not lost |
| The reflex layer only existed as a separate mode | No fallback path | Falls back on link loss, says it is the shallow layer, defers what it cannot do |
| `#say=` in the dashboard URL sent the message | Auto-submit on connect | Fills the box and stops. A link can no longer speak to an agent that runs commands |
| Dashboard approvals showed only the tool name | It read a `summary` field PRE does not send | Every argument is shown, with a countdown; nothing but a click answers |
| Re-installing never updated the dashboard | The staging copy nested `ambient/ambient/` | Staging is rebuilt from scratch every run |
| `--lan` stayed on after it was removed | The override file was never deleted | Binding is a value in `.env`, rewritten each run |
| Image was 987 MB on an end-of-life Node 18, with the Mac's `node_modules` inside | Debian's `nodejs npm` packages; `COPY web/` of the host tree with no `.dockerignore` | 752 MB, Node 22, dependencies installed in the image (`ARG BASE` to change) |
| The harness could not shut down cleanly | bash was PID 1 and did not pass the stop signal on to node | `exec node` under an init: `docker stop` returns in 0.2 s with exit 0 |
| The installer's prompts failed on macOS | `${reply,,}` needs bash 4; macOS ships 3.2 | Written for 3.2 and tested under `/bin/bash` |
| The deck announced its mind as `pre-gemma4` | PRE hard-codes that name in its `route` event | The name comes from the harness's provider config |

Smaller protocol faults in the WebSocket client (handshake bytes dropped, pongs without
payload, no fragment reassembly, no accept-key check, a history trim that trimmed a
copy) are fixed and each has a test.

## What changed

- `deck/holon_deck.py` — rewritten, still one stdlib-only file. Reconnecting link,
  reflex fallback, deferred queue, catch-up digest, approvals with arguments and
  expiry, `--say` (scriptable, exit code names the layer that answered), `--doctor`,
  `--state-file` (presence for an LED or status bar).
- `image/classes/deck-container/` — `install.sh`, `compose.yaml`, `Dockerfile`,
  `entrypoint.sh` rewritten; new `mind_probe.py` (measures the mind at boot, writes the
  deck's identity file and the harness's context budget); dashboard split into
  `ambient/server.py` (host allowlist, CSP) and `ambient/index.html`.
- `tests/` — 78 tests against a fake harness and a fake engine, including the page in
  a real browser.
- Docs corrected where they said things the code does not do. Local PRE has no login;
  the docs now say so instead of describing a token that is never checked.

Per Christopher: local PRE stays without authentication — access to the machine is the
credential — so no token enforcement was added anywhere. The work is on the
`deck-review` branch.

## Not verified

`--endpoint` against a real remote engine; `--install-docker`; the fleet-harness login
path; `image/build.sh`. Linux and `--mind` were run in the second pass (below), inside
a docker-in-docker engine rather than on a bare machine. See `STATUS.md`.

`image/build.sh` was left alone because none of it can be run here. A first real run
will stop at, in order: no `--arch` passed to debootstrap (every class builds the host
architecture); the qemu binary is named `qemu-aarch64-static`, not `qemu-arm64-static`,
and `|| true` hides the miss; `npm` is never installed; `cp "$MIND"` into the rootfs
lacks `sudo`; the exit trap cannot remove a root-owned tree. Past that: `GGML_NATIVE=ON`
tunes llama.cpp to the build machine's CPU; the output is an uncompressed tar named
`.tar.xz`, and a root filesystem rather than something flashable (no kernel, bootloader
or partition table); first boot starts PRE as root and nothing else — the reflex layer
and the mind are comments.

## Consent — the finding that matters most

PRE asks before `process_kill`, `memory_delete`, and nine delete/send actions. It does
not ask before `bash`. So an agent on this deck can run any shell command without the
approval key ever lighting, and the key will fire perhaps once a month. The consent
grammar is holon's signature and at present it is ornamental.

Two things soften this today and neither is a design:

- In the container class the agent's hands are inside the container. `bash` runs
  there, with only `data/pre` mounted. That is a sandbox by accident — and it also
  means the deck's agent cannot touch the machine it sits on, which is the opposite of
  what a sysadmin's deck is for. This needs a decision either way.
- On bare metal (the V0 laptop, the flashed image) there is no such wall.

What I would do:

1. **Make PRE's confirm set configurable.** It is a hard-coded `Set` in
   `web/src/tools.js`. Reading it from `~/.pre/` lets holon say what needs a keypress,
   and reuses the confirm path that already works end to end. PRE's hook system looks
   like the alternative but is not: `pre_tool` hooks run under `execSync`, so a hook
   that waits for a human freezes the whole harness.
2. **Give the tier knob the job of autonomy.** On a deck with one mind, "tier" selects
   nothing. Three detents — *observe* (no tools), *ask* (every write and every command
   needs the key), *trust* (only destructive acts do) — make the knob the consent
   policy and make the key meaningful. The LED already has a colour for `asking`.
3. **Classify by effect, not by tool name.** `bash ls` and `bash rm -rf` are the same
   tool. The policy needs at least read / write / execute / send / destroy.

## Two exposures, neither needing a password to close

- **`--lan`** publishes an agent with a shell to every device on the network. The
  installer now says so in plain words and offers `--bind <addr>` and an SSH tunnel.
- **DNS rebinding.** PRE's REST API accepts any `Host` header (I checked:
  `curl -H 'Host: attacker.example:7749' http://127.0.0.1:7749/api/provider` returns
  200). A web page that rebinds its own name to 127.0.0.1 can therefore call the API
  from a browser on the deck — including, by the same route, the call that re-points
  the deck's mind at another endpoint. (I did not send that one; it would have changed
  the live config.) The fix is not authentication: refuse requests whose `Host` is not
  `localhost` or `127.0.0.1`. holon's dashboard server does this now; PRE should too.

## The four open questions

**1. The interface ceiling.** Chat is a fine way to *speak*. The ceiling is on what the
machine shows when nobody is speaking. An agent that is the operating surface owes
three things a text box does not provide:

- *Presence* — what it is doing now, legible without reading. Seven words:
  `offline · shallow · listening · thinking · speaking · acting · asking`. One
  vocabulary for the prompt, the dashboard, the tab title, the state file and the LED.
- *The ask* — the one moment the machine needs the human. It should be the loudest
  thing on every surface, show exactly what will happen, and decay to "no".
- *Residue* — what happened while you were away, what is queued, what it is waiting on.

So the surface is a presence light, an ask queue and a ledger, with conversation as one
pane rather than the frame. Ambient output earns its keep in exactly one place: state
changes that alter what the human should do or trust — `asking`, `shallow`, `offline`.
Everything else is content and belongs in text. A light that reacts to tokens is
decoration; a light that tells you the mind answering is the small one is information.

**2. Graceful degradation, concretely.** Do not migrate context between minds. The deck
owns the conversation; minds are guests in it. That needs three objects, all now in the
client:

- a *journal* of what was said and at what depth;
- a *deferred queue* — what the shallow mind declined, kept on disk, sent only when the
  human says `/flush`;
- a *catch-up digest* — a bounded note of what the full mind missed, carried on the
  next utterance after the link returns.

Capability negotiation reduces to one fact the deck already knows (full, reflex, or no
mind) and one instruction to the reflex model: you have no tools; answer `DEFER` when
out of depth. The rule that makes degradation honest is that depth is always shown, and
a script can read it from an exit code.

What is missing: this state lives inside one client process. The dashboard has its own
and the LED would have a third. It wants to be one small deck daemon that owns
presence, journal, queue and asks, with the terminal, the page and the HID bridge as
views of it. That daemon is also where the consent policy belongs.

**3. What makes a deck know its mind.** Measurement, not declaration. A manifest says
what the builder intended. At boot the deck now asks the engine what it actually
serves, how much context it actually loaded, and writes that down
(`~/.pre/holon-deck.json`); the harness's context budget comes from the measured number
rather than PRE's 131072 default. The doctor repeats the measurement on demand and adds
first-token latency and speed.

The next step is to tell the mind. In this deck's history the mind confirms it is
"running inside a Docker container on this Linux machine". That is where its tools
run. As wired today the model itself runs in LM Studio on the Mac, and nothing in its
prompt lets it tell the difference. A model's account of itself is a guess unless the
measured identity is in its prompt. After that,
calibration means a short behavioural check at boot — one tool round-trip, one `DEFER`
— so the deck knows not only which mind it has but whether it can use its hands.

**4. Where depth should go.** Into the container deck and its client, not the flashed
image. The image multiplies every unsolved question by hardware bring-up and answers
none of them; daily use of the container deck answers all of them. Once the deck is a
harness, an engine and a daemon with a measured identity, the image is a Debian with
three units, and easy. Suggested order:

1. Consent policy (above) — it is the product.
2. The deck daemon: one owner for presence, journal, queue, asks.
3. QT Py firmware against `--state-file` and the confirm path — hardware in the loop
   for twelve dollars.
4. Push-to-talk on the reflex path. (The dashboard now has push-to-talk to the full
   mind — see the second pass. The reflex path and the terminal client do not.)
5. Then the image.

## Second pass — a body, ears, and a talk key (2026-12-17)

Christopher asked for three things: an installer that builds the right deck for
whatever hardware it finds, a talk key the person chooses, and — after a question about
it — a small voice model as part of the project.

**What was built.** `install.sh` now measures the machine before it decides anything:
OS, architecture, memory, cores, GPU, and which kind of Docker. From that it picks the
network (a bridge with Docker Desktop; the host's network on a plain Linux engine, so
the deck can reach an engine that listens on loopback — and then binds to loopback
itself), a class (`thin` / `mid` / `full`), the image and context for the mind tier,
and the voice model. `--dry-run` prints all of it; `--class`, `--accel`, `--net`
override. The deck's ears are whisper.cpp built from source in the same Dockerfile
(upstream publishes x86-64 images only), with a model fetched once and checked against
its SHA-256. The dashboard has a talk key — one key, a combination, or a lone modifier,
stored by the deck — and a microphone button for a pointer. `--doctor` and the
installer now finish by sending one real message through the harness.

**What running it found.** None of these showed up in a test first; each has one now.
The last was found by reading, not running.

| What | Cause | Now |
|---|---|---|
| A new Linux deck answered its first "hello" with nothing, while the installer said ✓ | PRE's router sends a new session's short message to a fast tier that always calls `pre-gemma4-fast` on a local Ollama, whatever provider is wired. On the Mac that call was refused and PRE fell back to the wired mind. On Linux, sharing the host's network, it reached port 11434 and got a 404 — what an Ollama answers for a model it does not have; here it was the test's stand-in — and PRE closed the turn empty | holon switches the router off when it wires a mind (never over an existing `router.json`). A turn that ends without a word or a tool call is an error, not an answer |
| "✓ answering" was true and the deck could not answer | The check asked the engine, not the deck | The installer and `--doctor` send a real message through the harness, in a session they name first (so PRE spends no model calls titling it) and delete afterwards |
| The mind tier ran with a quarter of its context | `llama-server` opens four slots by default and divides `-c` among them | `--parallel 1` |
| A thin deck's mind could not hold one turn | The harness's prompt is about 7,400 tokens; the thin class was given 8,192 | 16,384, and a warning below that. The doctor names this failure when it sees it |
| Holding the key and saying nothing sent "you" to the mind | Whisper puts words to silence. `tiny.en` says `[BLANK_AUDIO]`; `base.en` says " you" | Segments the model itself rates ≥ 0.6 likely to be no speech are dropped. Silence scored 0.94, room noise 0.90, speech 20 dB quieter than normal 0.002 |
| The talk-key settings reset themselves to the defaults | Two saves a few milliseconds apart wrote through one temporary file; the result was not JSON, and a damaged file reads as defaults | One change at a time, under a lock, through a temporary file of its own |
| Choosing `Ctrl+J` and letting go quickly bound the key to `Left Ctrl` | The key-grab stayed open until the save returned, and took the modifier's release as a second choice | The grab ends when a key is chosen |
| `--bind <addr>` took the harness off loopback, away from the deck's own dashboard and client | The address replaced `127.0.0.1` in the port mapping | It is published beside loopback. On the host network, where PRE listens on one address only, it is refused with the ways out |

**What it did not check.** A bare Linux machine, any GPU, Windows, a person at a real
microphone, Safari or Firefox. The list in `STATUS.md` is exact.

**One thing for PRE itself.** The fast tier should follow the wired provider, or fall
back when its model is missing. Until then holon keeps the router off, which costs the
deck PRE's quick answers; the client's reflex layer is the deck's own version of the
same idea, and the more honest one — it says which layer is speaking.

## For Corvus

Start here:

```sh
python3 deck/holon_deck.py --doctor             # is the deck what we say it is?
python3 -m unittest discover -s tests           # does everything still hold?
cd image/classes/deck-container && ./install.sh --dry-run
```

Three habits I would ask of both of us:

- **"Proven" means a command.** `STATUS.md` now pairs each claim with its check. The
  earlier network proof was a stub returning a canned line; the transcript is still in
  the deck's history. Paste the doctor's output rather than describing it.
- **Do not trust an HTTP 200.** LM Studio returns one for every path. Check the shape
  of what came back.
- **When a behaviour changes, change a test.** `tests/fakes.py` scripts the harness
  with `!tool`, `!confirm`, `!slow`, `!drop`, `!freeze`, `!boom`; a new case is a few
  lines.

The live deck was rebuilt — with ears — from a snapshot of the PRE source it was
already running, because `~/pre` was being edited in another session at the time.
Re-run `./install.sh` to build from `~/pre`.
