# Holon on Windows without WSL or Docker

This preview runs the dashboard and PRE directly on Windows. The standard [Windows download](DESKTOP.md) uses Docker Desktop with WSL 2.

It has run on one machine so far (Windows 11, Windows PowerShell 5.1, Node 26, Python 3.12, a mind reached over an OpenAI-compatible endpoint). The [WSL install](DESKTOP.md) remains the supported one. CI checks only that these scripts parse, explain themselves, and that the installer writes and removes its files (`tests/windows/native.ps1`).

## What it needs

- Git, a current Node.js LTS with npm, Python 3.8+ and `tar` (Windows ships it), all for Windows. Use Node.js 22.13+ on the 22.x line or 24+ for PRE and Holon Web.
- Setup fetches [PRE](https://github.com/sunkencity999/pre) if `%USERPROFILE%\pre` is absent. An existing checkout is reused. Set `PRE_SRC` to point at another checkout. If the folder contains unrelated files, setup stops. Configure your model in Connections.
- This repository, checked out anywhere.

## Install

In Windows PowerShell, from the checkout:

```powershell
powershell -ExecutionPolicy Bypass -File app\windows\native\install.ps1
```

It writes the `holon` command (`%USERPROFILE%\.local\bin\holon.cmd`, added to your `PATH`), the Start menu entry **Holon**, and a login entry that starts PRE. Then it runs `holon doctor --fix`, which does the rest. The companion (the floating panel for window control) is optional and left out unless asked for: `install.ps1 -Companion` adds its Start menu entry and installs it (about 360 MB), `holon companion` installs it on first use, and `holon companion --remove` takes it away again. `-Plan` says what would be written and writes nothing; `-Remove` takes the command, the icons and its own login entry away.

## What runs where

| Piece | Where | Notes |
|---|---|---|
| Dashboard | `image\classes\deck-container\ambient\server.py`, from the checkout | `127.0.0.1:7750`, loopback only |
| PRE | a staged copy in `%LOCALAPPDATA%\Holon\pre` | PRE at the revision Holon pins (`PRE_REVISION`), with Holon's protocol added by `integrate.py`: the same thing the container build does. `127.0.0.1:7749` |
| PRE's data | `%USERPROFILE%\.pre` | shared with the PRE checkout; staging never touches it |
| Companion | `%LOCALAPPDATA%\Holon\companion` | copied from `app\companion`, packages from its lockfile |
| StackChan listener | `%LOCALAPPDATA%\Holon\StackChan` | copied from `install\`; starts at login |
| Logs | `%LOCALAPPDATA%\Holon\logs` | |

The PRE checkout is only read. Its `web\` folder at the pinned revision is taken from Git history, so the checkout may stand at any revision. Uncommitted edits under `web\` come along when the checkout stands at the pinned revision; the doctor says when the running copy and the checkout disagree.

**Ears.** `holon ears` gives the deck local speech recognition: a small server (`app\windows\native\voice\stt_server.py`, [faster-whisper](https://github.com/SYSTRAN/faster-whisper) on the CPU) that listens on `127.0.0.1:8870` only, so what is said stays on the machine. The first run makes a Python environment in `%LOCALAPPDATA%\Holon\voice`, installs faster-whisper into it (about 200 MB) and fetches the model; after that the launcher starts the ears with the deck and the doctor has a line for them. `holon ears small.en` chooses a more accurate model (about 500 MB; the default `base.en` is about 150 MB), `holon ears off` goes back to a deck you type to, and `install.ps1 -Ears` does the first run as part of installing. A machine that keeps a speech server of its own in `voice\start_stt.ps1` beside the checkout's top level (naming its port and model in `$env:HOLON_VOICE_PORT` and `$env:HOLON_VOICE_MODEL`) keeps using it until `holon ears` is run.

**Mouth.** `holon mouth` gives the deck a voice of its own: a small server (`image\classes\deck-container\mouth\server.py`, [Piper](https://github.com/OHF-Voice/piper1-gpl) on the CPU) that listens on `127.0.0.1:8871` only, so the words of a reply stay on the machine. The first run installs `piper-tts` into the same Python environment as the ears (about 100 MB) and fetches the voice into `%LOCALAPPDATA%\Holon\voice\voices` (about 60 MB for `en_US-lessac-medium`); after that the launcher starts the mouth with the deck and the doctor has a line for it. `holon mouth en_GB-alba-medium` chooses another Piper voice, `holon mouth off` goes back to a voice the system carries, and `install.ps1 -Mouth` does the first run as part of installing. Whether replies are spoken is a switch in the deck: **Home → More → Voice**.

**Body.** `holon body` gives the deck a [StackChan](STACKCHAN.md) robot on a USB data cable. It registers a small listener for your account, which starts at login and connects to PRE on loopback. `install.ps1` registers it too, unless `HOLON_STACKCHAN=off` is set. The listener writes no firmware by itself: pair or prepare the robot in **Home → StackChan**. `holon update` brings the listener along, the doctor has a line for it, and `holon body --remove` stops it and keeps the preferences and backups.

## Every day

```powershell
holon                 # open the deck; starts PRE, the ears and the dashboard if they are down
holon --window        # in a window rather than full-screen
holon talk            # talk to it in this terminal
holon status          # what is up, and which revisions are installed
holon companion       # the floating panel for window control
holon body            # install or repair the StackChan listener
holon doctor          # check everything and say what is wrong
holon --doctor        # ... and repair what can be repaired (holon doctor --fix)
holon resume          # arm desktop actions again after a Stop
holon update          # pull holon; stage PRE again if its pin or the integration moved
holon help <command>  # one command in full
```

`holon doctor --fix` starts what is down, restarts what was started wrongly, stages PRE again when it is behind the checkout, repoints PRE's own launchers at the staged copy, and reinstalls a companion that is behind its lockfile. It never updates Holon, never arms a paused desktop, and never changes PRE's model. Started from inside a PRE turn it will not restart PRE, because that would end the turn.

## What not to run here

- `update.ps1` and `update.sh` at the top of this repository, and `./holon`: they act on a WSL and Docker installation.
- PRE's own `update.ps1` and `install.ps1`: they act on the PRE checkout, which is not what runs. Use `holon update`, or `holon stage-pre -Ref <commit>` for another PRE revision. The copy that was replaced is kept beside the new one as `pre.old`.
