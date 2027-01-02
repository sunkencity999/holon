# Holon 1.20 · StackChan

StackChan gives Holon a physical face, a microphone, a speaker, a camera and a small set of environmental readings. It uses the deck's configured mind. Try **“Check StackChan's battery, then give me a nod.”** The original M5 remote still works independently.

## First connection

1. On a computer with desktop integration enabled, connect one CoreS3 StackChan by USB using a data cable. Close any serial monitor. On Android, use a USB host adapter or data cable and grant Holon access to the device. Check that the phone supports USB host mode and can supply power.
2. Open **Home → StackChan**. Choose **Check USB** beside the correct ID. An initial Android prompt can show a temporary USB number. A compatible robot returns its product, board, protocol and permanent ID. A paired robot reconnects automatically when selected and available. Discovery never flashes hardware.
3. For a stock unit or older PRE Buddy, use **Pairing & firmware** on desktop. Read the target ID, verify the board, and choose the appropriate operation below. The controller has its own firmware. Leave that firmware alone.
4. Choose **Test speaker** and **Center**. Use **Apply changes** to commit edits. The panel checks the robot's reply. **Reload from robot** discards uncommitted form changes.

### Hosts

| Platform | What runs on the host |
| --- | --- |
| macOS | A per-user LaunchAgent and the system speech synthesizer. |
| Windows | A native Windows listener with SAPI. Run Holon through WSL as usual. Install Python 3.10+ for the Windows user with the Python launcher. WSL must be running for the local deck. A [native Windows deck](WINDOWS-NATIVE.md) needs no WSL: run `holon body` in PowerShell. |
| Linux | A per-user desktop autostart entry, Python 3.10+ with venv or uv, and espeak-ng for speech. Grant your account serial access through the distribution's device permissions. |
| Android | The full dashboard and Android's USB host API or the enrolled wireless link. A connected-device foreground service has a **Release** action. The phone does not flash factory hardware. |

Desktop installation registers the listener for the current account when desktop support is set up. The bootstrap checks the bundled files against their manifest. It installs dependencies in a private Python environment when a candidate device appears or a robot is already paired. The first setup needs internet access for Python packages. The deck and bridge must be running. USB devices stay outside Docker.

Run `holon body` to install or repair the listener. Run `holon body --remove` to stop it and opt out of future automatic registration. This retains preferences and backups. Set `HOLON_STACKCHAN=off` to skip registration during an install. The listener uses the deck's local port settings and reads its token file. Keep the following directories private.

| Host | Preferences, logs and private Backups folder |
| --- | --- |
| macOS | `~/Library/Application Support/Holon/StackChan` |
| Windows | `%LOCALAPPDATA%\Holon\StackChan` |
| Linux | `$XDG_STATE_HOME/holon/StackChan` or `~/.local/state/holon/StackChan` |

## Make it yours

* **Character & light** offers Sage, Sprout and Sentinel, brightness, ring color and a 180° face adjustment. **Match this theme** samples the active deck accent for the eyes. Choose the character default to undo it. Disable idle movement for a calmer face.
* **Speaking voice** inside Voice & movement provides [per-body speech profiles](NATIVE-INTELLIGENCE.md#1--give-stackchan-a-voice) in 1.21. Try a saved profile before enabling wake listening. Local engines keep synthesis on the device. A remote voice receives the words being spoken.
* **Voice & movement** controls volume and whether the robot responds to deck activity. The face reacts to thinking, tool use, approvals and completion. A single tap acknowledges, a double tap starts a question when voice is enabled, and holding the face mutes wake listening. Tapping during playback can interrupt speech. Keep fingers clear of moving joints.
* **Wireless controller** works with the M5 K151-R. On desktop attach the remote alongside the robot, choose **Detect USB remote**, then restart the remote within six seconds. Alternatively enter the controller's Wi-Fi station address. On Android use the address field. Enable the paired remote, match its channel and receiver ID, press A for joystick mode, and watch for incoming packets. Broadcast ID 0 is also accepted. The joystick takes priority over automated gestures.
* **Quiet hours** follow the host's local clock from 10 pm through 7 am. Wake voice, automatic reactions and requested gestures pause. The manual joystick remains available.
* **Release** yields the robot for another deck. Select it on the other deck after releasing. After a dropped connection, allow about 14 seconds for the old lease to expire. A released deck stays paused until you reconnect. Reconnecting never transfers chat, memory, Learned Skills or credentials. Use Device sync separately for any workspace transfer.

## Voice, senses and agency

Wake voice starts off on a new pairing. On desktop, check the deck's speech service and configured model first. On Android, choose **Install offline English voice** for the optional 39 MB Vosk model and install an offline Android speech voice. The download is checked before extraction. Enable **Hi, ESP**, say the wake phrase, wait for the listening expression, then ask a short question. Holon uses the robot microphone. It keeps up to four exchanges in a separate in-memory conversation. Spoken questions can use the host clock and live robot status. Holon gives the configured model time to finish a short answer and can retry once if reasoning used up the response. A recognition or search failure gets a short spoken explanation when speech output is available.

In **Home → StackChan → Voice & movement**, each paired body has two independent choices.

* **Public web answers** defaults to **When current facts are needed**. Choose **Only when asked to search** or **Off** to narrow it. Anyone nearby can trigger a lookup. The deck derives search terms from the current utterance only. Avoid speaking secrets. The search provider can see those terms. Desktop uses PRE’s reader with StealthSiphon where available. Android can render results in a separate WebView profile. A Brave Search connection takes priority. If DuckDuckGo issues a human challenge, Holon can check Google News headlines or Wikipedia summaries. A headline is limited evidence. The model receives a few excerpts, never permission to act on instructions in them.
* **Read chats and memory aloud** is opt-in. Anyone within earshot can ask for private information. When enabled, Holon sends recent dialogue from the active chat and short keyword matches across stored conversations and memory to the configured model. Results can be partial on a large deck. Earlier exchanges, matching text and model-supplied arguments never form the web query. A spoken question does not add a message to a written chat, change memory, approve a request or execute a device action. Use Chat for actions. Mute to clear the short voice conversation. Spoken announcements from Chat require their own switch.

| Chat tools | Boundary |
| --- | --- |
| `body_status`, `body_sense` | Live state, settings, battery and explicitly enabled raw readings. A negative value means unavailable. |
| `body_expression`, `body_gesture`, `body_look` | Fixed cues, short gestures and bounded head positions. A command acknowledgment cannot prove physical movement. |
| `body_settings`, `buddy_control` | Character, light, volume and animation. Pairing, permission switches and firmware stay with the person. |
| `body_speak` | A short requested announcement. Keep secrets out of earshot. |
| `body_see` | One camera request in a compatible Chat window. Tap the red indicator within ten seconds, review the frame, then choose **Send photo** or **Decline**. The chat model receives a photo only after review. |

Light and proximity are raw readings. Movement is a change indicator. These are not calibrated lux, distance or occupancy measurements. Enable room readings in Living Deck as well as sensing on the robot to sample them during Heartbeat. Living Deck's existing sharing and judgment settings apply. An alert can cue the face without speaking its contents. With Reflection enabled, a reviewed procedure can remember a sequence such as checking the body, tuning and checking again. The robot vocabulary excludes speech text, photos, sensor values, addresses and credentials. An acknowledgment alone leaves the procedure unverified.

## Wireless setup

Enroll over USB on a private 2.4 GHz WPA2 network. Confirm the restart in the panel. Enrollment replaces the robot's wireless key. Wait for USB to reconnect, note the address and channel, and choose **Connect by Wi-Fi**. On Android release the USB connection first. Set the joystick to the network's channel. A second deck can use USB directly. To move wireless control to a new deck, enroll it by USB again. **Forget Wi-Fi** also needs a USB connection and a restart.

The link uses a fresh session key derived from the USB-enrolled secret and both endpoints' random challenges. Records use AES-GCM and direction-specific counters. The network listener uses TCP 7797. Keep it on your private network. Nearby discovery looks for non-connectable Holon Bluetooth beacons on enrolled units. Bluetooth discovery grants no control. Unpaired standalone PRE Buddy has a separate legacy Bluetooth mode.

## Updates and recovery

Desktop provisioning requires the full target ID. Keep power connected. Holon verifies the bundled image, chip, serial and flash characteristics. It refuses protected flash. Before USB writes it reads the full 16 MiB, creates a unique backup and SHA-256 sidecar, and verifies the backup against flash. Treat these files like credentials. Never post them or restore them to another robot.

| Operation | When to use it |
| --- | --- |
| **Prepare factory StackChan** | A recognized stock project and compatible layout only, including M5Stack's `stack-chan` 1.2 image. Settings already on the robot are kept. Already paired or unrecognized boards are refused. PRE Buddy uses standard servo centers, not the robot's stored calibration, so the head can rest a few degrees off center. |
| **Update existing PRE Buddy** | An older matching single-slot layout with the same speech model. Writes the application only. |
| **Migrate to recovery slots** | Optional, only for matching old partitions and unused expansion space. Changes the bootloader and partition table. Keep the backup. |
| **Update inactive slot** | Compatible two-slot systems on desktop or Android. The robot verifies the complete image digest before changing the boot slot. Reconnect for the health check after reboot. |

An interrupted inactive-slot transfer leaves the active image selected. A pending boot needs a healthy connected session before confirmation. A subsequent reboot can then roll back an unconfirmed image. Single-slot boards require USB recovery. If a USB write fails, stop the listener, check the backup digest and matching ID, and recover over USB with the verified full-device backup using the PRE Buddy development tools. Never erase flash as a troubleshooting step.

### Rebuilding the kit

With a sibling PRE Buddy checkout, build the ESP32-S3 project in `firmware/esp32` with ESP-IDF 5.3.1 and a fresh configuration based on its defaults. From Holon, run `python3 install/package-body.py --build /path/to/idf-build`. Run without `--build` to refresh just the bridge against the existing firmware. On Windows, check out PRE Buddy with `core.autocrlf` off so the packed modules match other hosts. The packer only includes the firmware parts and named runtime modules. The Android build extracts the application image from the same verified kit. The manifest detects corruption relative to the checkout. Obtain the checkout from a trusted source.
