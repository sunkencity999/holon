# Native Intelligence in Holon 1.21

Ask **“How much space is free on this device?”** Then try **“Set media volume to 35 percent.”** In Chat, watch for **Native**, **CLI**, **Browser** and **Screen** on the activity lines. A verified change includes a fresh reading. A handoff means an app received a request. A completed command only established that it exited successfully.

## 0 · Know the machine

Open **Home → Native actions** on the full dashboard. The physical device can differ from the engine running PRE or the machine running the model. A Mac running PRE in Docker can show macOS as its device and Linux as its engine. A phone using a remote model works on the phone.

The inventory checks the connected helper or Android tools without running a command recipe, changing settings or requesting a new grant. Installed adapters can still be refused by the OS. Refresh after changing permissions. To establish a baseline, use the same task, model and machine several times and compare elapsed time, steps, approvals and verified outcomes. **More → Living Presence** has optional longer-lived benchmarks.

## 1 · Give StackChan a voice

Open **Home → StackChan → Voice & movement → Speaking voice**. Choose a voice, save it and use **Preview saved voice**. The profile is independent of wake listening, public search, chat recall, quiet hours and announcements. Existing profiles default to system speech. Changing the voice requires no firmware change.

| Choice | Desktop | Android |
| --- | --- | --- |
| System | macOS speech, Windows System.Speech or Linux espeak-ng/espeak | Installed local text-to-speech voice |
| Natural | Piper through the deck’s optional local voice service | Best installed offline voice for the current language |
| Premium | Requires a local Piper voice ending in `-high` | Requests a high-quality local voice |
| Remote | Owner-enrolled HTTPS service | Owner-enrolled HTTPS service |

Desktop Piper can be installed with `./holon install --mouth` or `--mouth-voice` and the name of a supported voice. The installer fetches the voice on first setup. Selecting a profile does not install a model. A missing service or unsupported voice falls back locally. Check **Last voice** after a preview. System speech must be available for fallback.

Choose **Follow character** for Sage’s measured delivery, Sprout’s livelier pace or Sentinel’s lower pitch. Speed, pitch and pauses are adjustable. System voices use their standard sentence timing at the default pause. Pronunciations take up to twelve lines, for example `PRE=prey`. **Level speech** reduces bass rumble and evens out volume. The bridge converts audio to mono 16 kHz with a short taper at its edges. Very long speech is capped at about 19 seconds per clip. Use **Stop voice** to cancel a pending reply. Tap the robot during playback to interrupt it.

**Match local deck speech** shares pacing with local spoken replies where supported. Desktop Piper takes speed and pauses. Browser speech uses local voice, speed and pitch where available. Android uses local speech for deck replies. This option never sends general deck replies to the remote voice service.

### Optional HTTPS voice

Only select Remote if the service may receive the text being spoken, including any material from private recall. On desktop create `~/.holon/voice.json` in the account running the bridge. On Android use `voice.json` in Holon’s app-specific external files directory. Configure the endpoint locally, outside Chat.

```json
{"url":"https://speech.example.org/speak"}
```

The service should accept a JSON POST with `text`, `rate` (percent), `pause` (milliseconds) and optional `pitch` (percent), and return a mono PCM16 WAV up to 8 MB at 8–96 kHz. Redirects, URL credentials, query strings and fragments are refused. The model cannot supply this URL. Only the selected Remote mode uses it.

## 2 · Act on the physical host

| System | Direct paths | Limits |
| --- | --- | --- |
| macOS | Built-in display brightness, output volume and mute, display sleep via pmset, per-user launch services | Requires an active built-in panel for brightness. Changing sleep may require privileges |
| Windows | WMI panel brightness, Core Audio volume and mute, display sleep and adaptive brightness preferences via powercfg, service status | Needs driver support. Policy may restrict scripts or power plans |
| Linux | Backlight level, pactl volume and mute, GNOME idle delay, automatic brightness, auto-rotate and input feedback, systemctl user services | Depends on the session, device and installed commands. GNOME preferences may exist without a sensor |
| Android | Device and display readings, brightness, screen timeout, rotation, touch feedback, volume, Clock intents, media keys, flashlight, supported apps and communication tools | Uses Android permissions. No desktop shell, ADB or root requirement |

The desktop helper also exposes host uptime, hardware and free space on the home volume. Commands run with its existing rights. No automatic elevation. PRE's ordinary shell and file tools retain their own scope. Holon asks before applying a new desktop write, checks the previous value again and reads the result back. A review is short-lived and single use. Android volume is checked against the actual hardware step.

### Desktop system controls

On **Home → Native actions** choose **Check brightness** or enter a percentage and choose **Draft change**. Review the draft and send it in Chat. You can also ask **“Mute my speakers”** or **“Check display sleep on battery.”** The controls use the physical desktop even when PRE runs in Docker. The helper does not request administrator rights.

The agent can refresh the host inventory with `native_action` and `action: "capabilities"`. Only listed operations are offered. Read a setting with its `get_` action. Give `set_brightness` a whole-number `value` from 1 to 100. Give `set_mute`, `set_adaptive_brightness`, `set_auto_rotate` and `set_touch_sounds` an explicit boolean `enabled`. Mute applies to audio output only. Desktop brightness leaves automatic preferences unchanged, so an ambient sensor may adjust it later.

- **macOS** uses the private DisplayServices framework via the built-in JavaScript automation runtime. Holon checks availability at runtime and targets a single active built-in display, even if a different monitor is primary. A macOS update can change support. Adjust automatic brightness in System Settings.
- **Windows** uses a single active [WMI brightness controller](https://learn.microsoft.com/en-us/windows/win32/wmicoreprov/wmimonitorbrightness). The review shows the nearest supported nonzero step. For adaptive brightness and display sleep choose `source` of `ac` or `battery`. A power-plan preference verifies the saved plan value. Actual adaptation depends on a light sensor and driver.
- **Linux** uses a single [backlight](https://docs.kernel.org/gpu/backlight.html) in `/sys/class/backlight` with existing user write access, the optional `brightnessctl` utility, or the GNOME Power service. GNOME switches require the corresponding GSettings schemas and a writable preference. Auto-rotate changes the inverse orientation lock. The GNOME display delay applies to the session and uses `source: "all"`.

A new display or a different reading during approval invalidates the review. A mismatch on readback stops further actions for that request. Brightness reports a setting rather than a measurement of emitted light. External DDC/CI monitors, microphone mute, touch vibration and dial-pad tones are outside these desktop controls.

### Android system controls

Open **Home → Native actions → Check display** to prepare a read-only question. You can also ask in Chat. The phone reads its own settings even when the model runs elsewhere. No Accessibility service, ADB or root is needed.

For changes, choose **Modify system settings** under **Home → Native actions** or **Connections → This device**. On Android 6 and up, grant [special access](https://developer.android.com/reference/android/Manifest.permission#WRITE_SETTINGS) for Holon in Android. You can revoke it on that same page. Return to Holon and ask again. A blocked request never resumes automatically. Android 5 handles this permission at installation.

| Ask in Chat | What Holon checks |
| --- | --- |
| “Set brightness to 45%” | `set_brightness` accepts whole numbers from 1 to 100. Android stores a level on a 255 scale. The system slider may use a different curve. Holon includes switching off adaptive mode in the same review when needed. |
| “Set screen timeout to two minutes” | `set_screen_timeout` accepts 15–1800 seconds. Device policy can shorten the effective timeout. |
| “Turn on adaptive brightness” or “Disable auto-rotate” | `set_system_toggle` takes a named switch and an explicit boolean. Other choices are touch sounds, dial-pad tones and, through Android 12L, vibrate on tap. |
| “Check my display settings” | `display_status` reports the stored levels, switches, interactive state and write access. An unavailable switch has no reading. |

Each write needs a fresh review, even with automatic approvals. If a value changes during review, Holon stops. **Verified** means Android returned the requested [stored setting](https://developer.android.com/reference/android/provider/Settings.System). Hardware, per-app overrides and manufacturer policies can affect what you experience. The tools cannot write arbitrary keys or secure or global settings.

### Optional fixed commands

By default no custom commands exist. To enroll a trusted operation on a desktop, create `~/.holon/commands.json` in the helper account. Use an absolute path and fixed arguments. This example uses a Unix host with the indicated binary installed.

```json
{"version":1,"enabled":true,"commands":{"os-release":["/usr/bin/uname","-r"]}}
```

On Windows, use a full executable path and JSON-escaped backslashes. Keep the file and its directory private to the owner. Enroll only trusted programs with non-sensitive output. Command names can be seen by the configured model. After approval, up to 3,000 characters of command output can enter Chat. There are no model-supplied switches, string templates or shell expansion. A changed definition invalidates the review. Remove the entry or set `enabled` to false to withdraw it.

## 3 · Choose the shortest reliable route

Holon gives matching device and app tools priority. On recognized requests, the first tool list can omit screen control. An explicit screen request or a missing capability leaves a screen path available. Android can retain the matching tool even when the model’s context is too small for the full list. Use **Prioritize direct tools in this chat** to turn this ranking off in the current window's local preferences. This setting changes tool selection only. Permissions and approvals remain in force.

For example, a phone can check the battery directly, ask Clock to start a timer and then inspect the visible timer when needed. Clock does not return a success receipt. Holon suppresses a duplicate timer or alarm request within the same attempt. A refused or uncertain action stops further dispatch. Inspect the result before asking for another change.

## 4 · Recover from changing screens

Use dedicated operations and connected APIs first, then approved local commands, browser controls, named app elements and finally coordinates. A stale desktop element may be resolved again only when its name and role are unique in the same application and window. If two controls have the same name, inspect the updated view and use a numbered reference. Android reports candidate numbers when available. Existing Stop, takeover, Step and approval boundaries still apply.

## 5 · Learn from results

The Native actions panel keeps the last 30 method, outcome and timing records in window memory. The timer includes approval time. Switching conversations or reloading clears the panel. It stores no command output or arguments. Normal Chat history follows the existing transcript rules.

Existing opt-in Reflection can learn a device procedure from matching verified receipts. Other routes need their usual checks or human review. Learned procedures remain guidance. A successful action cannot grant permission for the next one. Existing conversations, memories, settings, skill versions and review data require no migration.
