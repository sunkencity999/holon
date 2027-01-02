"""The deck on Android: the app's build scripts, what the app asks of a
device, the engine it carries, and the page at the sizes of phones and tablets.

What runs depends on what the machine has, and each part says so when it is
skipped:

  always           the scripts (syntax under /bin/bash, their arguments), what
                   the install says when a phone is not ready (adb is a stand-in),
                   the manifest, the icon, what is kept out of the repo
  a JDK 17+        the engine's own tests, through Gradle (the first run fetches
                   Gradle and the Kotlin libraries; HOLON_ANDROID_TESTS=0 skips)
  node, puppeteer-core and Chrome
                   the page in a headless browser at nine sizes: the deck a
                   computer serves, in its look and plain, and (with the JDK)
                   the deck the app carries
  HOLON_ANDROID_DEVICE=1, adb and one emulator attached
                   the installed debug app itself (tests/android/device.js);
                   it clears the app's data, so it is asked for by name

Nothing here needs the Android SDK, a phone, or a model."""

import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
ANDROID = os.path.join(ROOT, "android")
AMBIENT = os.path.join(ROOT, "image", "classes", "deck-container", "ambient")
BASH = "/bin/bash"
NS = "{http://schemas.android.com/apk/res/android}"
ENGINE_BIN = os.path.join(ANDROID, "engine", "build", "install", "holon-engine", "bin", "holon-engine")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def _first(*paths):
    for p in paths:
        if p and os.path.exists(os.path.expanduser(p)):
            return os.path.expanduser(p)
    return None


def _jdk():
    """A JDK of 17 or later, found the way build-apk.sh finds one."""
    seen = [os.environ.get("JAVA_HOME") or ""]
    try:
        seen.append(subprocess.run(["/usr/libexec/java_home", "-v", "17+"], capture_output=True, text=True, timeout=20).stdout.strip())
    except (OSError, subprocess.SubprocessError):
        pass
    seen += ["/opt/homebrew/opt/openjdk@21", "/opt/homebrew/opt/openjdk@17", "/opt/homebrew/opt/openjdk",
             "/usr/local/opt/openjdk@17", "/usr/local/opt/openjdk"]
    seen += sorted(glob.glob("/usr/lib/jvm/java-21-openjdk*")) + sorted(glob.glob("/usr/lib/jvm/java-17-openjdk*")) + ["/usr/lib/jvm/default-java"]
    for home in seen:
        java = os.path.join(home, "bin", "java") if home else ""
        if not (java and os.access(java, os.X_OK)):
            continue
        try:
            said = subprocess.run([java, "-version"], capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.SubprocessError):
            continue
        if re.search(r'version "(1[7-9]|[2-9][0-9])', said.stderr + said.stdout):
            return home
    return None


JDK = _jdk() if os.environ.get("HOLON_ANDROID_TESTS") != "0" else None
PUPPETEER = _first(os.environ.get("HOLON_PUPPETEER"), "~/pre/web/node_modules/puppeteer-core")
CHROME = _first(os.environ.get("HOLON_CHROME"),
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Chromium.app/Contents/MacOS/Chromium",
                shutil.which("chromium") or "", shutil.which("chromium-browser") or "",
                shutil.which("google-chrome") or "")
BROWSER = bool(shutil.which("node") and PUPPETEER and CHROME)
ESPRIMA = _first(os.environ.get("HOLON_ESPRIMA"), "~/pre/web/node_modules/esprima")     # reads JavaScript up to 2017

_built = {}


def gradle_engine():
    """The engine's tests and its desk program, built once for the whole run.
    Returns (exit code, what Gradle said). The app is left out: with no
    ANDROID_HOME the build holds the engine alone, which needs only a JVM."""
    if "engine" not in _built:
        env = dict(os.environ, JAVA_HOME=JDK, PATH=os.path.join(JDK, "bin") + os.pathsep + os.environ.get("PATH", ""))
        for name in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
            env.pop(name, None)
        r = subprocess.run([os.path.join(ANDROID, "gradlew"), "--no-daemon", "--console=plain", "-q", ":engine:test", ":engine:installDist"],
                           cwd=ANDROID, capture_output=True, text=True, timeout=1500, env=env)
        _built["engine"] = (r.returncode, (r.stdout + r.stderr)[-6000:])
    return _built["engine"]


class TheScripts(unittest.TestCase):
    """build-apk.sh, build-llama.sh and install-apk.sh: read by the bash a Mac
    ships, and honest about what they are asked."""

    SCRIPTS = [os.path.join(ANDROID, "build-apk.sh"), os.path.join(ANDROID, "llama", "build-llama.sh"),
               os.path.join(ANDROID, "install-apk.sh")]

    def test_they_are_read_by_the_bash_a_mac_ships(self):
        for path in self.SCRIPTS:
            self.assertTrue(os.access(path, os.X_OK), path + " is not executable")
            r = subprocess.run([BASH, "-n", path], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            text = read(path)
            # bash 3.2 has none of these.
            for later in ("declare -A", "mapfile", "readarray", "${var,,}", "&>>", "|&", "coproc"):
                self.assertNotIn(later, text, f"{os.path.basename(path)} uses {later!r}")
            self.assertIsNone(re.search(r"\$\{[A-Za-z_]+(,,|\^\^)\}", text), os.path.basename(path))

    @unittest.skipUnless(shutil.which("shellcheck"), "needs shellcheck")
    def test_shellcheck_finds_nothing_that_matters(self):
        r = subprocess.run(["shellcheck", "-S", "warning"] + self.SCRIPTS, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_help_is_given_before_anything_is_looked_for(self):
        with tempfile.TemporaryDirectory() as home:
            env = {"HOME": home, "PATH": "/usr/bin:/bin"}       # no JDK, no SDK: help needs neither
            r = subprocess.run([BASH, self.SCRIPTS[0], "--help"], capture_output=True, text=True, env=env)
            self.assertEqual(r.returncode, 0, r.stderr)
            for word in ("--lite", "--debug", "--install", "~/.holon/android"):
                self.assertIn(word, r.stdout)
            r = subprocess.run([BASH, self.SCRIPTS[0], "--release-the-kraken"], capture_output=True, text=True, env=env)
            self.assertEqual(r.returncode, 1)
            self.assertIn("ERROR: unknown argument", r.stderr)
            self.assertEqual(os.listdir(home), [], "asking for help made something")

    def test_the_runner_goes_where_the_app_carries_it(self):
        r = subprocess.run([BASH, self.SCRIPTS[1], "--where"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(os.path.normpath(r.stdout.strip().splitlines()[-1]),
                         os.path.join(ANDROID, "app", "src", "main", "jniLibs", "arm64-v8a", "libllama-server.so"))

    def test_llama_is_one_named_release_checked_before_use(self):
        text = read(self.SCRIPTS[1])
        self.assertRegex(text, r'TAG="\$\{HOLON_LLAMA_TAG:-b\d+\}"')
        self.assertRegex(text, r'SUM="\$\{HOLON_LLAMA_SHA256:-[0-9a-f]{64}\}"')
        # The sum is compared before the archive is unpacked.
        self.assertLess(text.index("$SUM"), text.index("tar "), "the archive is unpacked before it is checked")
        # No web page of its own, nothing fetched while it builds, no OpenSSL to find.
        for flag in ("-DLLAMA_BUILD_UI=OFF", "-DLLAMA_USE_PREBUILT_UI=OFF", "-DLLAMA_OPENSSL=OFF", "-DGGML_NATIVE=OFF"):
            self.assertIn(flag, text)

    def test_the_key_and_what_is_built_stay_out_of_the_repo(self):
        ignored = read(os.path.join(ANDROID, ".gitignore"))
        for line in ("app/src/main/jniLibs/", "*.apk", "local.properties", "build/"):
            self.assertIn(line, ignored.splitlines(), line + " is not ignored")
        apk = read(self.SCRIPTS[0])
        self.assertIn('keys="${HOLON_ANDROID_KEYS:-$HOME/.holon/android/keystore.properties}"', apk)
        self.assertIn("-storepass:env", apk)                    # the password is on no command line
        self.assertNotRegex(apk, r"-storepass\s+[\"$A-Za-z]")
        self.assertIn("chmod 600", apk)
        kept = []
        for folder, dirs, files in os.walk(ANDROID):
            dirs[:] = [d for d in dirs if d not in ("build", ".gradle", ".kotlin", "dist", "jniLibs")]
            kept += [os.path.join(folder, f) for f in files if f.endswith((".jks", ".keystore", ".p12")) or f == "keystore.properties"]
        self.assertEqual(kept, [], "a signing key is inside the repo")

    def test_the_drivers_are_sound_javascript(self):
        if not shutil.which("node"):
            self.skipTest("needs node")
        for name in ("android/device.js", "android/hands.js", "android/old.js", "android/reach.js", "android/upgrade.js",
                     "browser/phone.js", "browser/fake-mind.js", "browser/syntax.js"):
            r = subprocess.run(["node", "--check", os.path.join(HERE, name)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_the_device_check_will_not_clear_a_real_phone_unasked(self):
        text = read(os.path.join(HERE, "android", "device.js"))
        self.assertIn('process.env.HOLON_ANDROID_ANY_DEVICE !== "1"', text)
        self.assertIn("ro.kernel.qemu", text)

    def test_the_checks_that_take_a_device_over_run_on_an_emulator_only(self):
        # hands.js and old.js switch settings, send texts and place calls, and upgrade.js removes the app
        # with all it holds before it begins: there is no way to ask them for a real phone.
        reach = read(os.path.join(HERE, "android", "reach.js"))
        self.assertIn("ro.kernel.qemu", reach)
        self.assertNotIn("HOLON_ANDROID_ANY_DEVICE", reach)
        for name in ("hands.js", "old.js", "upgrade.js"):
            text = read(os.path.join(HERE, "android", name))
            self.assertIn('require("./reach")', text, name)
            self.assertIn("emulator()", text, name)
            self.assertNotIn("HOLON_ANDROID_ANY_DEVICE", text, name)
        # The one program that reads the screen for a test also takes every accessibility service off the
        # device while it runs: the deck's hands with it. hands.js may call it only while they are off.
        hands = read(os.path.join(HERE, "android", "hands.js"))
        self.assertIn("uiautomator", hands)
        self.assertIn("Only with the deck's hands off", hands)


# A stand-in for adb: it lists the devices the test names, and installs or
# refuses as the test says. What it was asked to install goes into a file.
FAKE_ADB = r"""#!/bin/bash
# A stand-in for adb: it lists the devices it is told to, answers what the script asks a phone,
# and keeps the phone's settings as files in FAKE_STATE.
case "$*" in
    start-server) exit 0 ;;
    devices) printf 'List of devices attached\n'; printf '%b' "${FAKE_DEVICES:-}"; printf '\n'; exit 0 ;;
esac
serial=""
if [ "$1" = "-s" ]; then serial="$2"; shift 2; fi
if [ "$1" = "install" ]; then
    printf '%s %s\n' "$serial" "$3" >> "$FAKE_LOG"
    printf 'Performing Streamed Install\n'
    if [ -n "${FAKE_FAILURE:-}" ]; then printf 'adb: failed to install %s: Failure [%s]\n' "$3" "$FAKE_FAILURE"; exit 1; fi
    printf 'Success\n'
    exit 0
fi
[ "$1" = "shell" ] || exit 0
shift
state="${FAKE_STATE:-/nonexistent}"
# A list of services, with one added (or taken out) once.
relist() {  # file, component, on|off
    old=""; [ -f "$state/$1" ] && old="$(cat "$state/$1")"
    new=""; IFS=:; for one in $old; do [ -n "$one" ] && [ "$one" != "$2" ] && new="${new:+$new:}$one"; done; unset IFS
    [ "$3" = on ] && new="${new:+$new:}$2"
    if [ -n "$new" ]; then printf '%s' "$new" > "$state/$1"; else rm -f "$state/$1"; fi
}
# What was asked, as one line: the script sends some of it as one word and some as several.
asked="$*"
case "$asked" in
    "getprop ro.product.model") printf '%s\r\n' "${FAKE_MODEL:-Stand-in 9}" ;;
    "getprop ro.build.version.release") printf '%s\r\n' "${FAKE_RELEASE:-16}" ;;
    "getprop ro.build.version.sdk") printf '%s\r\n' "${FAKE_SDK:-36}" ;;
    "getprop ro.product.cpu.abi") printf '%s\r\n' "${FAKE_ABI:-arm64-v8a}" ;;
    "dumpsys webviewupdate") [ -z "${FAKE_WEBVIEW:-}" ] || printf 'Current WebView Update Service state\r\n  Current WebView package (name, version): (com.google.android.webview, %s.0.7204.63)\r\n' "$FAKE_WEBVIEW" ;;
    "dumpsys package "*) [ -z "${FAKE_OLD_WEBVIEW:-}" ] || printf '    versionCode=240311900 minSdk=21 targetSdk=22\r\n    versionName=%s.0.2403.119\r\n' "$FAKE_OLD_WEBVIEW" ;;
    "pm path org.holon.deck") [ "${FAKE_INSTALLED:-1}" = 0 ] || printf 'package:/data/app/org.holon.deck-1/base.apk\r\n' ;;
    "settings get secure "*) key="${asked##* }"; if [ -f "$state/$key" ]; then cat "$state/$key"; printf '\r\n'; else printf 'null\r\n'; fi ;;
    "settings delete secure "*) [ -n "${FAKE_LOCKED:-}" ] || rm -f "$state/${asked##* }" ;;
    "settings put secure "*)
        rest="${asked#settings put secure }"; key="${rest%% *}"; value="${rest#* }"; value="${value#\'}"; value="${value%\'}"
        [ -n "${FAKE_LOCKED:-}" ] || printf '%s' "$value" > "$state/$key" ;;
    "cmd notification allow_listener "*) relist enabled_notification_listeners "${asked##* }" on ;;
    "cmd notification disallow_listener "*) relist enabled_notification_listeners "${asked##* }" off ;;
    "pm grant "*)
        perm="${asked##*.}"
        case " ${FAKE_REFUSED:-} " in *" $perm "*) printf 'java.lang.SecurityException: not a changeable permission type\n' >&2; exit 255 ;; esac
        printf '%s\n' "$perm" >> "$state/granted" ;;
    "cmd appops set "*) printf '%s\n' "$asked" >> "$state/appops" ;;
esac
exit 0
"""


class PuttingItOnAPhone(unittest.TestCase):
    """install-apk.sh: the app goes onto the one phone that is ready, and when
    none is, the script says which of the usual things is in the way. adb is a
    stand-in here; no phone and no real adb are touched."""

    SCRIPT = os.path.join(ANDROID, "install-apk.sh")

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="holon-install-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.adb = os.path.join(self.tmp, "adb")
        with open(self.adb, "w", encoding="utf-8") as f:
            f.write(FAKE_ADB)
        os.chmod(self.adb, 0o755)
        self.log = os.path.join(self.tmp, "installed.txt")
        self.state = os.path.join(self.tmp, "phone")            # the stand-in phone's settings, a file each
        os.makedirs(self.state)
        self.apk = os.path.join(self.tmp, "holon-deck-9.9.9.apk")
        with open(self.apk, "wb") as f:
            f.write(b"not really an app")

    def run_it(self, *args, devices="", script=None, **more):
        env = {"PATH": "/usr/bin:/bin", "HOME": self.tmp, "TMPDIR": self.tmp, "HOLON_ADB": self.adb,
               "FAKE_DEVICES": devices, "FAKE_LOG": self.log, "FAKE_STATE": self.state}
        env.update(more)
        return subprocess.run([BASH, script or self.SCRIPT] + list(args), capture_output=True, text=True, env=env)

    def installed(self):
        return read(self.log).split("\n")[:-1] if os.path.exists(self.log) else []

    def setting(self, name):
        path = os.path.join(self.state, name)
        return read(path) if os.path.exists(path) else None

    def test_it_goes_onto_the_one_phone_that_is_ready(self):
        r = self.run_it(self.apk, devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("installing on Stand-in 9", r.stdout)
        self.assertIn("installed. It is called Holon", r.stdout)
        self.assertIn("--powers", r.stdout, "the way to give it its hands is said once it is on the phone")
        self.assertEqual(self.installed(), ["R5X " + self.apk])
        self.assertEqual(os.listdir(self.state), [], "installing changes nothing on the phone but the app")
        # A phone that has not allowed this computer does not stand in the way of one that has.
        os.remove(self.log)
        r = self.run_it(self.apk, devices="AAA\\tunauthorized\\nR5X\\tdevice\\n")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.installed(), ["R5X " + self.apk])
        self.assertEqual([n for n in os.listdir(self.tmp) if n.startswith("holon-install.")], [], "its notes were left behind")

    def test_no_phone_seen_is_said_in_the_phones_own_terms(self):
        r = self.run_it(self.apk)
        self.assertEqual(r.returncode, 1)
        self.assertTrue(r.stderr.startswith("ERROR: no phone is seen over the cable"), r.stderr)
        for words in ("USB debugging", "opening Developer options does not switch it on", "Auto Blocker",
                      "plug it in again", "only charges", "copy " + self.apk + " to the phone"):
            self.assertIn(words, r.stderr)
        self.assertEqual(self.installed(), [])

    def test_a_phone_that_is_not_ready_is_told_apart(self):
        for line, said in (("R5X\\tunauthorized\\n", ("has not allowed this computer yet", "Allow USB debugging?", "Revoke USB debugging authorizations")),
                           ("R5X\\toffline\\n", ("does not answer", "offline")),
                           ("????????????\\tno permissions (user in plugdev group; are your udev rules wrong?); see [http://developer.android.com/tools/device.html]\\n",
                            ("may not use the phone's USB port", "udev")),
                           ("R5X\\trecovery\\n", ("not ready (adb says: recovery)",))):
            r = self.run_it(self.apk, devices=line)
            self.assertEqual(r.returncode, 1, line)
            for words in said:
                self.assertIn(words, r.stderr, line)
            self.assertNotIn("no phone is seen", r.stderr, line)
        self.assertEqual(self.installed(), [])

    def test_two_phones_need_a_word_about_which(self):
        two = "R5X\\tdevice\\nemulator-5554\\tdevice\\n"
        r = self.run_it(self.apk, devices=two)
        self.assertEqual(r.returncode, 1)
        self.assertIn("more than one device is attached", r.stderr)
        self.assertIn("R5X", r.stderr); self.assertIn("emulator-5554", r.stderr); self.assertIn("ANDROID_SERIAL=", r.stderr)
        self.assertEqual(self.installed(), [])
        r = self.run_it(self.apk, devices=two, ANDROID_SERIAL="emulator-5554")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.installed(), ["emulator-5554 " + self.apk])
        r = self.run_it(self.apk, devices=two, ANDROID_SERIAL="gone")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no such device is attached", r.stderr)

    def test_a_refusal_by_android_is_put_in_words(self):
        for reason, said in (
                ("INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package org.holon.deck signatures do not match newer version; ignoring!",
                 ("signed with another key", "Keep the existing app", "conversations")),
                ("INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected", ("a newer Holon is already on", "Keep the existing app")),
                ("INSTALL_FAILED_NO_MATCHING_ABIS: Failed to extract native libraries, res=-113", ("not a 64-bit ARM device", "--lite")),
                ("INSTALL_FAILED_OLDER_SDK: Requires newer sdk version #21", ("older than 5",)),
                ("INSTALL_FAILED_INSUFFICIENT_STORAGE", ("no room",)),
                ("INSTALL_FAILED_USER_RESTRICTED: Install canceled by user", ("refused the app", "Play Protect")),
                ("INSTALL_PARSE_FAILED_NOT_APK: something else entirely", ("could not be installed", "INSTALL_PARSE_FAILED_NOT_APK"))):
            r = self.run_it(self.apk, devices="R5X\\tdevice\\n", FAKE_FAILURE=reason)
            self.assertEqual(r.returncode, 1, reason)
            self.assertTrue(r.stderr.startswith("ERROR: "), r.stderr)
            for words in said:
                self.assertIn(words, r.stderr, reason)
            self.assertNotIn("installed. It is called", r.stdout)
            self.assertNotIn("uninstall org.holon.deck", r.stderr)

    def test_a_check_installs_nothing(self):
        r = self.run_it("--check", devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("ready: Stand-in 9 (Android 16, arm64-v8a)", r.stdout)
        self.assertNotIn("lite", r.stdout)
        r = self.run_it("--check", devices="R5X\\tdevice\\n", FAKE_ABI="x86_64")
        self.assertIn("it takes the lite build", r.stdout)
        r = self.run_it("--check")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no phone is seen", r.stderr)
        self.assertEqual(self.installed(), [])
        self.assertEqual(os.listdir(self.state), [], "a check changes nothing on the phone")

    def test_a_check_says_what_an_old_phone_will_and_will_not_do(self):
        new = self.run_it("--check", devices="R5X\\tdevice\\n", FAKE_WEBVIEW="138")
        self.assertIn("web view 138: it shows the whole deck", new.stdout)
        self.assertIn("Holon is installed. Its hands: off; the notifications: off", new.stdout)
        for words in ("older than Android", "small page"):
            self.assertNotIn(words, new.stdout)
        # A phone from a drawer: Android 6, the web view it left the factory with.
        old = self.run_it("--check", devices="R5X\\tdevice\\n", FAKE_RELEASE="6.0", FAKE_SDK="23", FAKE_OLD_WEBVIEW="44", FAKE_INSTALLED="0")
        self.assertEqual(old.returncode, 0, old.stderr)
        self.assertIn("ready: Stand-in 9 (Android 6.0, arm64-v8a)", old.stdout)
        self.assertIn("web view 44 (older than 84): it shows the deck's small page", old.stdout)
        self.assertIn("Android System WebView", old.stdout)
        self.assertIn("older than Android 9: no model on the phone itself", old.stdout)
        self.assertIn("older than Android 7: the deck's hands press things by name", old.stdout)
        self.assertIn("Holon is not installed yet", old.stdout)
        # Older than the app can be put on at all.
        older = self.run_it("--check", devices="R5X\\tdevice\\n", FAKE_RELEASE="4.4", FAKE_SDK="19")
        self.assertIn("older than Android 5: the app does not install there", older.stdout)
        # With the two switches on, it says so.
        with open(os.path.join(self.state, "enabled_accessibility_services"), "w") as f:
            f.write("com.example.reader/.Reader:org.holon.deck/org.holon.deck.DeckHands")
        r = self.run_it("--check", devices="R5X\\tdevice\\n")
        self.assertIn("Its hands: on; the notifications: off", r.stdout)

    def test_a_cable_gives_the_deck_its_powers_and_takes_them_back(self):
        hands, notices = "org.holon.deck/org.holon.deck.DeckHands", "org.holon.deck/org.holon.deck.DeckNotices"
        # Another service the person relies on (a screen reader) is already on: it stays on.
        with open(os.path.join(self.state, "enabled_accessibility_services"), "w") as f:
            f.write("com.example.reader/.Reader$Talk")
        r = self.run_it("--powers", devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.setting("enabled_accessibility_services"), "com.example.reader/.Reader$Talk:" + hands)
        self.assertEqual(self.setting("accessibility_enabled"), "1")
        self.assertEqual(self.setting("enabled_notification_listeners"), notices)
        granted = self.setting("granted").split()
        for perm in ("RECORD_AUDIO", "READ_CONTACTS", "READ_CALENDAR", "ACCESS_FINE_LOCATION", "SEND_SMS", "READ_SMS", "CALL_PHONE", "READ_CALL_LOG", "POST_NOTIFICATIONS"):
            self.assertIn(perm, granted)
        self.assertNotIn("READ_PHONE_STATE", granted, "asked for on Android 8.0 only")
        self.assertIn("ACCESS_RESTRICTED_SETTINGS allow", self.setting("appops"))
        self.assertNotIn("WRITE_SETTINGS", granted)
        self.assertNotIn("WRITE_SETTINGS", self.setting("appops"))
        for words in ("given on Stand-in 9", "its hands", "it still asks before it sends", "the notifications: it can read them", "--no-powers", "force-stopped"):
            self.assertIn(words, r.stdout)
        self.assertEqual(self.installed(), [], "giving powers installs nothing")
        # Given twice, it is there once.
        self.run_it("--powers", devices="R5X\\tdevice\\n")
        self.assertEqual(self.setting("enabled_accessibility_services"), "com.example.reader/.Reader$Talk:" + hands)
        self.assertEqual(self.setting("enabled_notification_listeners"), notices)
        # Taken back: the deck's are gone, the other service is as it was.
        r = self.run_it("--no-powers", devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.setting("enabled_accessibility_services"), "com.example.reader/.Reader$Talk")
        self.assertIsNone(self.setting("enabled_notification_listeners"))
        self.assertIn("taken back on Stand-in 9", r.stdout)
        self.assertIn("Settings > Apps > Holon > Permissions", r.stdout)

    def test_powers_on_an_older_android_and_on_a_phone_that_refuses(self):
        hands, notices = "org.holon.deck/org.holon.deck.DeckHands", "org.holon.deck/org.holon.deck.DeckNotices"
        # Android 8.0: the notifications are a setting like the hands, and there is no permission for showing notifications.
        r = self.run_it("--powers", devices="R5X\\tdevice\\n", FAKE_SDK="26", FAKE_REFUSED="SEND_SMS READ_SMS")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.setting("enabled_accessibility_services"), hands)
        self.assertEqual(self.setting("enabled_notification_listeners"), notices)
        self.assertNotIn("POST_NOTIFICATIONS", self.setting("granted"))
        self.assertIn("READ_PHONE_STATE", self.setting("granted"), "Android 8.0 will not send a text without it")
        self.assertIsNone(self.setting("appops"))
        self.assertIn("not given (this phone has no such thing, or keeps it back): SEND_SMS, READ_SMS", r.stdout)
        self.run_it("--no-powers", devices="R5X\\tdevice\\n", FAKE_SDK="26")
        self.assertIsNone(self.setting("enabled_accessibility_services"))
        self.assertIsNone(self.setting("enabled_notification_listeners"))
        # Android 5: permissions were given when the app was installed; there is nothing to grant.
        os.remove(os.path.join(self.state, "granted"))
        r = self.run_it("--powers", devices="R5X\\tdevice\\n", FAKE_SDK="21")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIsNone(self.setting("granted"))
        self.assertNotIn("Android's permissions:", r.stdout)
        self.run_it("--no-powers", devices="R5X\\tdevice\\n", FAKE_SDK="21")
        # A phone that will not have its settings changed over the cable: the way by hand is said, and nothing is claimed.
        r = self.run_it("--powers", devices="R5X\\tdevice\\n", FAKE_LOCKED="1")
        self.assertEqual(r.returncode, 1)
        self.assertTrue(r.stderr.startswith("ERROR: Stand-in 9 would not switch the deck's hands on from here"), r.stderr)
        for words in ("Settings > Accessibility > Holon", "Allow restricted settings"):
            self.assertIn(words, r.stderr)
        self.assertNotIn("given on", r.stdout)
        # Nothing to give them to.
        r = self.run_it("--powers", devices="R5X\\tdevice\\n", FAKE_INSTALLED="0")
        self.assertEqual(r.returncode, 1)
        self.assertIn("Holon is not on Stand-in 9 yet", r.stderr)
        # And they are asked for by themselves.
        r = self.run_it("--powers", self.apk, devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 1); self.assertIn("install nothing", r.stderr)
        r = self.run_it("--check", "--powers", devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 1); self.assertIn("--check changes nothing", r.stderr)
        self.assertEqual(self.installed(), [])

    def test_a_phone_that_is_not_64_bit_arm_is_sent_the_lite_build(self):
        home = os.path.join(self.tmp, "android"); dist = os.path.join(home, "dist"); os.makedirs(dist)
        script = os.path.join(home, "install-apk.sh"); shutil.copy(self.SCRIPT, script)
        full, lite = os.path.join(dist, "holon-deck-0.1.0.apk"), os.path.join(dist, "holon-deck-0.1.0-lite.apk")
        with open(full, "wb") as f:
            f.write(b"x")
        r = self.run_it(devices="R5X\\tdevice\\n", script=script, FAKE_ABI="armeabi-v7a")
        self.assertEqual(r.returncode, 1)
        self.assertIn("not a 64-bit ARM device (armeabi-v7a)", r.stderr); self.assertIn("--lite", r.stderr)
        self.assertEqual(self.installed(), [])
        with open(lite, "wb") as f:
            f.write(b"x")
        r = self.run_it(devices="R5X\\tdevice\\n", script=script, FAKE_ABI="armeabi-v7a")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("sending the lite build", r.stdout)
        self.assertEqual(self.installed(), ["R5X " + lite])
        # A file that is named is the one that is sent, whatever the phone is.
        os.remove(self.log)
        r = self.run_it(full, devices="R5X\\tdevice\\n", script=script, FAKE_ABI="armeabi-v7a")
        self.assertEqual(self.installed(), ["R5X " + full])

    def test_the_build_it_picks_when_none_is_named(self):
        # A copy of the script beside a dist folder of its own: the real one holds real builds.
        home = os.path.join(self.tmp, "android"); dist = os.path.join(home, "dist"); os.makedirs(dist)
        script = os.path.join(home, "install-apk.sh"); shutil.copy(self.SCRIPT, script)
        r = self.run_it(devices="R5X\\tdevice\\n", script=script)
        self.assertEqual(r.returncode, 1)
        self.assertIn("nothing is built yet", r.stderr)
        when = 1_700_000_000
        for i, name in enumerate(("holon-deck-0.1.0.apk", "holon-deck-0.1.0-lite.apk", "holon-deck-0.1.0-lite-debug.apk", "holon-deck-0.1.0-debug.apk")):
            path = os.path.join(dist, name)
            with open(path, "wb") as f:
                f.write(b"x")
            os.utime(path, (when + i * 60, when + i * 60))       # the full build is the oldest of them
        for expected in ("holon-deck-0.1.0.apk", "holon-deck-0.1.0-lite.apk", "holon-deck-0.1.0-debug.apk"):
            if os.path.exists(self.log):
                os.remove(self.log)
            r = self.run_it(devices="R5X\\tdevice\\n", script=script)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(self.installed(), ["R5X " + os.path.join(dist, expected)])
            os.remove(os.path.join(dist, expected))

    def test_an_older_apk_copied_today_does_not_replace_the_latest_release(self):
        from pathlib import Path
        home = Path(self.tmp) / "android"
        dist = home / "dist"
        dist.mkdir(parents=True)
        script = home / "install-apk.sh"
        shutil.copy(self.SCRIPT, script)
        for version in ("1.18.0", "1.18.0-lite", "1.9.1", "1.21.0-debug"):
            (dist / ("holon-deck-" + version + ".apk")).touch()
        r = self.run_it(devices="R5X\\tdevice\\n", script=str(script))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.installed(), ["R5X " + str(dist / "holon-deck-1.18.0.apk")])

    def test_what_it_is_asked_is_checked_first(self):
        r = self.run_it("--help", HOLON_ADB="/nowhere/adb")
        self.assertEqual(r.returncode, 0, r.stderr)
        for words in ("--check", "--powers", "--no-powers", "ANDROID_SERIAL", "HOLON_ADB", "USB debugging"):
            self.assertIn(words, r.stdout)
        self.assertNotIn("set -euo", r.stdout)
        r = self.run_it("--sideways")
        self.assertEqual(r.returncode, 1); self.assertIn("ERROR: unknown argument", r.stderr)
        r = self.run_it(os.path.join(self.tmp, "no-such.apk"), devices="R5X\\tdevice\\n")
        self.assertEqual(r.returncode, 1); self.assertIn("there is no file", r.stderr)
        r = self.run_it(self.apk, HOLON_ADB="/nowhere/adb")
        self.assertEqual(r.returncode, 1)
        self.assertIn("adb was not found", r.stderr); self.assertIn("copy the file to the phone", r.stderr)
        self.assertEqual(self.installed(), [])

    def test_the_build_hands_the_install_to_it(self):
        build = read(os.path.join(ANDROID, "build-apk.sh"))
        self.assertIn('exec "$here/install-apk.sh" "$out"', build)
        self.assertNotIn("adb_bin", build, "the build script still talks to adb itself")
        r = subprocess.run([BASH, os.path.join(ANDROID, "build-apk.sh"), "--help"], capture_output=True, text=True,
                           env={"HOME": self.tmp, "PATH": "/usr/bin:/bin"})
        self.assertIn("install-apk.sh", r.stdout)
        self.assertNotIn("set -euo", r.stdout)


class WhatTheAppAsksOfADevice(unittest.TestCase):
    """The manifest: what the app may do, and what it has no way to do."""

    @classmethod
    def setUpClass(cls):
        cls.manifest = ET.parse(os.path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml")).getroot()
        cls.app = cls.manifest.find("application")

    def test_its_permissions_are_these_and_no_others(self):
        asked = sorted(p.get(NS + "name") for p in self.manifest.findall("uses-permission"))
        self.assertEqual(asked, sorted([
            "android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.RECEIVE_BOOT_COMPLETED",
            "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
            "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE", "android.permission.CHANGE_NETWORK_STATE",
            "android.permission.BLUETOOTH", "android.permission.BLUETOOTH_ADMIN",
            "android.permission.BLUETOOTH_SCAN", "android.permission.BLUETOOTH_CONNECT",
            "android.permission.POST_NOTIFICATIONS", "android.permission.WAKE_LOCK",
            "android.permission.FOREGROUND_SERVICE_MICROPHONE", "android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS",
            "android.permission.WRITE_SETTINGS",
            "android.permission.READ_CALENDAR", "android.permission.READ_CONTACTS",
            "android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION",
            "com.android.alarm.permission.SET_ALARM",
            # Texts and calls the deck sends and places itself, each shown to the person first.
            "android.permission.SEND_SMS", "android.permission.READ_SMS",
            "android.permission.CALL_PHONE", "android.permission.READ_CALL_LOG",
            "android.permission.READ_PHONE_STATE",
        ]))
        # Android 8.0 alone will not send a text without the phone's state: asked for there and nowhere else.
        state = [p for p in self.manifest.findall("uses-permission") if p.get(NS + "name") == "android.permission.READ_PHONE_STATE"]
        self.assertEqual([p.get(NS + "maxSdkVersion") for p in state], ["26"])
        platform = read(os.path.join(ANDROID, "app", "src", "main", "kotlin", "org", "holon", "deck", "AndroidPlatform.kt"))
        self.assertIn("if (Build.VERSION.SDK_INT == 26) listOf(Manifest.permission.READ_PHONE_STATE)", platform)

    def test_what_it_still_has_no_way_to_do(self):
        # Its hands and its ear for notifications are switches in Android's own settings; nothing here
        # lets it draw over other apps by itself, install anything, write the person's calendar or
        # contacts, read their files, follow them in the background, or run the device.
        text = read(os.path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml"))
        for never in ("WRITE_CALENDAR", "WRITE_CONTACTS", "WRITE_CALL_LOG", "RECEIVE_SMS", "RECEIVE_MMS", "ANSWER_PHONE_CALLS",
                      "PROCESS_OUTGOING_CALLS", "FOREGROUND_SERVICE_CAMERA", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE",
                      "MANAGE_EXTERNAL_STORAGE", "READ_MEDIA_", "SYSTEM_ALERT_WINDOW", "REQUEST_INSTALL_PACKAGES",
                      "REQUEST_DELETE_PACKAGES", "ACCESS_BACKGROUND_LOCATION", "QUERY_ALL_PACKAGES",
                      "WRITE_SECURE_SETTINGS", "BIND_DEVICE_ADMIN", "PACKAGE_USAGE_STATS",
                      "sharedUserId", "isAccessibilityTool"):
            self.assertNotIn(never, text)

    def test_only_its_window_and_what_android_itself_binds_are_open(self):
        open_to_others = [n.get(NS + "name") for kind in ("activity", "service", "receiver", "provider")
                          for n in self.app.findall(kind) if n.get(NS + "exported") == "true"]
        self.assertEqual(open_to_others, [".MainActivity", ".DeckHands", ".DeckNotices", ".DeckTile"])
        browser = next(a for a in self.app.findall("activity") if a.get(NS + "name") == ".WebActivity")
        self.assertEqual(browser.get(NS + "exported"), "false")
        home, = self.app.findall("activity-alias")
        self.assertEqual(home.get(NS + "name"), ".HomeLauncher")
        self.assertEqual(home.get(NS + "enabled"), "false")
        self.assertEqual(home.get(NS + "targetActivity"), ".MainActivity")
        # The services are open to Android alone: each names a permission only the system holds.
        guards = {n.get(NS + "name"): n.get(NS + "permission") for n in self.app.findall("service")}
        self.assertEqual(guards[".HeartbeatJob"], "android.permission.BIND_JOB_SERVICE")
        self.assertEqual(guards[".DeckTile"], "android.permission.BIND_QUICK_SETTINGS_TILE")
        self.assertEqual(guards[".DeckHands"], "android.permission.BIND_ACCESSIBILITY_SERVICE")
        self.assertEqual(guards[".DeckNotices"], "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE")
        for kind in ("service", "receiver", "provider"):
            for n in self.app.findall(kind):
                if n.get(NS + "name") not in (".DeckHands", ".DeckNotices", ".DeckTile"):
                    self.assertEqual(n.get(NS + "exported"), "false", n.get(NS + "name"))
        # A yes or no pressed on the deck's notification reaches the deck and nobody else can send one.
        self.assertEqual([n.get(NS + "name") for n in self.app.findall("receiver")], [".BodyPermission", ".DeckAnswers"])

    def test_its_hands_say_what_they_are_in_androids_settings(self):
        res = os.path.join(ANDROID, "app", "src", "main", "res")
        hands = ET.parse(os.path.join(res, "xml", "hands.xml")).getroot()
        self.assertEqual(hands.get(NS + "canRetrieveWindowContent"), "true")
        self.assertEqual(hands.get(NS + "canPerformGestures"), "true")
        self.assertEqual(hands.get(NS + "accessibilityEventTypes"), "typeAllMask")   # what keeps Android's picture of the screen current
        self.assertEqual(hands.get(NS + "notificationTimeout"), "0")
        for never in ("canRequestFilterKeyEvents", "canTakeScreenshot", "canControlMagnification", "canRequestTouchExplorationMode",
                      "canRequestFingerprintGestures"):
            self.assertIsNone(hands.get(NS + never), never)            # no keys watched, no pictures taken
        strings = {n.get("name"): (n.text or "") for n in ET.parse(os.path.join(res, "values", "strings.xml")).getroot().findall("string")}
        self.assertEqual(hands.get(NS + "description"), "@string/hands_about")
        self.assertEqual(hands.get(NS + "summary"), "@string/hands_summary")
        self.assertIn("when you ask", strings["hands_about"])
        self.assertIn("when you ask", strings["hands_summary"])

    def test_nothing_of_it_is_backed_up(self):
        self.assertEqual(self.app.get(NS + "allowBackup"), "false")
        self.assertEqual(self.app.get(NS + "fullBackupContent"), "false")
        self.assertTrue(os.path.isfile(os.path.join(ANDROID, "app", "src", "main", "res", "xml", "no_backup.xml")))

    def test_it_installs_from_android_5_and_names_its_version(self):
        build = read(os.path.join(ANDROID, "app", "build.gradle.kts"))
        self.assertIn("minSdk = 21", build)
        self.assertRegex(build, r'versionName = "\d+\.\d+\.\d+"')
        self.assertIn('applicationId = "org.holon.deck"', build)
        # The on-device runner can be left out: an app for any processor.
        self.assertIn('excludes += "**/libllama-server.so"', build)
        # Dates and times as the app writes them came with Android 8: below it the app carries them.
        self.assertIn("isCoreLibraryDesugaringEnabled = true", build)
        self.assertIn("coreLibraryDesugaring(", build)


class WhatAnOldPhoneIsGiven(unittest.TestCase):
    """Android 5 to 8, and a web view that was never updated: an icon it can draw, the
    certificates it lacks, and a page its browser can read."""

    RES = os.path.join(ANDROID, "app", "src", "main", "res")

    def test_an_icon_for_androids_that_draw_no_adaptive_ones(self):
        import struct
        for folder, side in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
            path = os.path.join(self.RES, "mipmap-" + folder, "ic_launcher.png")
            self.assertTrue(os.path.isfile(path), path)
            with open(path, "rb") as f:
                head = f.read(24)
            self.assertEqual(head[:8], b"\x89PNG\r\n\x1a\n", folder)
            self.assertEqual(struct.unpack(">II", head[16:24]), (side, side), folder)
        self.assertTrue(os.path.isfile(os.path.join(self.RES, "mipmap-anydpi-v26", "ic_launcher.xml")))

    def test_the_certificates_an_old_android_lacks_are_the_two_named(self):
        import base64, hashlib
        pem = read(os.path.join(self.RES, "raw", "isrg_roots.pem"))
        found = re.findall(r"-----BEGIN CERTIFICATE-----(.*?)-----END CERTIFICATE-----", pem, re.S)
        # ISRG Root X1 and X2 (Let's Encrypt), by the fingerprints their owner publishes. Nothing else may be added
        # here unseen: what is in this file is trusted by the app on every Android.
        self.assertEqual(sorted(hashlib.sha256(base64.b64decode(body)).hexdigest() for body in found), sorted([
            "96bcec06264976f37460779acf28c5a7cfe8a3c0aae11a8ffcee05c0bddf08c6",
            "69729b8e15a86efc177a57afb7171dfc64add28c2fca8cf1507e34453ccb1470",
        ]))
        network = read(os.path.join(self.RES, "xml", "network.xml"))
        self.assertIn('<certificates src="system" />', network)
        self.assertIn('<certificates src="@raw/isrg_roots" />', network)
        self.assertEqual(re.findall(r'<certificates src="([^"]+)"', network), ["system", "user", "@raw/isrg_roots"])
        # Android 5 and 6 do not read that file: there the app adds the two itself, beside the device's own list.
        old = read(os.path.join(ANDROID, "app", "src", "main", "kotlin", "org", "holon", "deck", "OldTrust.kt"))
        self.assertIn("if (Build.VERSION.SDK_INT >= 24) return", old)
        self.assertIn("R.raw.isrg_roots", old)
        self.assertIn("OldTrust.install(this)", read(os.path.join(ANDROID, "app", "src", "main", "kotlin", "org", "holon", "deck", "HolonApp.kt")))

    def test_the_small_page_is_written_in_the_web_of_2014(self):
        # Shown where the web view is older than the deck's own page needs (Deck.FULL_FROM).
        deck = read(os.path.join(ANDROID, "engine", "src", "main", "kotlin", "holon", "engine", "Deck.kt"))
        self.assertIn("const val FULL_FROM = 84", deck)
        page = read(os.path.join(ANDROID, "engine", "src", "main", "resources", "holon", "basic.html"))
        scripts = re.findall(r"<script\b[^>]*>(.*?)</script>", page, re.S)
        self.assertTrue(scripts)
        code = re.sub(r"//[^\n]*", "", "\n".join(scripts))
        for name, later in (("an arrow function", r"=>"), ("a template string", r"`"), ("let", r"\blet\s"), ("const", r"\bconst\s"),
                            ("a class", r"\bclass\s+\w+\s*[{(]"), ("async", r"\basync\b"), ("await", r"\bawait\b"), ("a spread", r"\.\.\."),
                            ("fetch", r"\bfetch\("), ("a promise", r"\bPromise\b"), ("for-of", r"for\s*\([^)]*\bof\b"),
                            ("includes()", r"\.includes\("), ("startsWith()", r"\.startsWith\("), ("Object.assign", r"Object\.assign")):
            self.assertIsNone(re.search(later, code), "basic.html uses " + name)
        styles = "\n".join(re.findall(r"<style\b[^>]*>(.*?)</style>", page, re.S))
        for name, later in (("grid", r"display:\s*grid"), ("a custom property", r"var\(--"), ("gap", r"[^-]gap:"), ("inset", r"\binset:"),
                            ("clamp()", r"clamp\("), ("min()", r"[\s:]min\("), ("dvh", r"\d[ds]vh\b")):
            self.assertIsNone(re.search(later, styles), "basic.html's style uses " + name)
        self.assertIn("display: -webkit-flex", styles)               # the flex box as a 2014 web view spells it

    @unittest.skipUnless(shutil.which("node") and ESPRIMA, "needs node and the esprima package (HOLON_ESPRIMA)")
    def test_the_decks_own_page_is_written_in_the_javascript_of_2017(self):
        # Nothing newer in the page, its look, or the app's own connections page: an old web view stops at
        # the first thing it cannot read and shows nothing at all.
        files = [os.path.join(AMBIENT, "index.html"), os.path.join(AMBIENT, "themes", "yako.js"),
                 os.path.join(AMBIENT, "life.js"), os.path.join(AMBIENT, "buddy.js"), os.path.join(AMBIENT, "native.js"),
                 os.path.join(AMBIENT, "living.js"), os.path.join(AMBIENT, "continuity.js"), os.path.join(AMBIENT, "studio.js"), os.path.join(AMBIENT, "evolution.js"), os.path.join(AMBIENT, "skills.js"), os.path.join(AMBIENT, "social.js"), os.path.join(AMBIENT, "front.js"), os.path.join(AMBIENT, "pilot.js"), os.path.join(AMBIENT, "web.js"), os.path.join(AMBIENT, "instruments.js"), os.path.join(AMBIENT, "media.js"),
                 os.path.join(ANDROID, "engine", "src", "main", "resources", "holon", "connections.html"),
                 os.path.join(ANDROID, "engine", "src", "main", "resources", "holon", "mobile.js"),
                 os.path.join(ANDROID, "engine", "src", "main", "resources", "holon", "basic.html")]
        r = subprocess.run(["node", os.path.join(HERE, "browser", "syntax.js")] + files,
                           capture_output=True, text=True, env=dict(os.environ, HOLON_ESPRIMA=ESPRIMA))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"all \d+ scripts parse")


class ThePageAndTheIcon(unittest.TestCase):
    """The app carries the deck's own page and the deck's own mark, not copies."""

    def test_the_page_is_the_one_a_computer_serves(self):
        build = read(os.path.join(ANDROID, "engine", "build.gradle.kts"))
        self.assertIn("../image/classes/deck-container/ambient", build)
        copies = []
        for folder, dirs, files in os.walk(ANDROID):
            dirs[:] = [d for d in dirs if d not in ("build", ".gradle", ".kotlin", "dist")]
            copies += [os.path.join(folder, f) for f in files if f in ("index.html", "yako.css", "yako.js")]
        self.assertEqual(copies, [], "android/ keeps a copy of the deck's page")
        self.assertTrue(os.path.isfile(os.path.join(AMBIENT, "index.html")))
        self.assertTrue(os.path.isfile(os.path.join(ANDROID, "engine", "src", "main", "resources", "holon", "connections.html")))

    def test_the_page_has_what_a_small_screen_and_the_app_need(self):
        page = read(os.path.join(AMBIENT, "index.html"))
        self.assertIn("touch-action: manipulation", page)            # a tap is a press at once
        self.assertIn('"android"', page)
        self.assertIn("holonWindow", page)                           # the app's window answers the page through this
        self.assertIn("data-unwired", page)                          # a fresh install says what to do first
        self.assertNotIn("autofocus", page.split("<script")[0])      # a phone's keyboard is not raised unasked

    def test_the_icon_is_drawn_from_the_marks_own_script(self):
        with tempfile.TemporaryDirectory() as out:
            r = subprocess.run([sys.executable, os.path.join(ANDROID, "tools", "make-icon.py")],
                               capture_output=True, text=True, env=dict(os.environ, HOLON_ICON_RES=out))
            self.assertEqual(r.returncode, 0, r.stderr)
            drawn = sorted(os.path.relpath(os.path.join(d, f), out) for d, _, fs in os.walk(out) for f in fs)
            self.assertIn(os.path.join("mipmap-anydpi-v26", "ic_launcher.xml"), drawn)
            for name in drawn:
                kept = os.path.join(ANDROID, "app", "src", "main", "res", name)
                self.assertTrue(os.path.isfile(kept), name + " is not in the app")
                self.assertEqual(read(os.path.join(out, name)), read(kept), name + " is not what the script draws: run android/tools/make-icon.py")
                ET.parse(kept)                                       # and it is sound XML


@unittest.skipUnless(JDK, "needs a JDK 17 or later (JAVA_HOME); HOLON_ANDROID_TESTS=0 skips on purpose")
class TheEngine(unittest.TestCase):
    """The harness the app carries, on this machine's JVM: its own tests."""

    def test_the_engine_passes_its_own_tests(self):
        code, said = gradle_engine()
        self.assertEqual(code, 0, said)
        results = glob.glob(os.path.join(ANDROID, "engine", "build", "test-results", "test", "*.xml"))
        self.assertTrue(results, "Gradle wrote no results")
        ran = failed = 0
        for path in results:
            suite = ET.parse(path).getroot()
            ran += int(suite.get("tests", "0"))
            failed += int(suite.get("failures", "0")) + int(suite.get("errors", "0"))
        self.assertGreaterEqual(ran, 30)
        self.assertEqual(failed, 0)
        self.assertTrue(os.access(ENGINE_BIN, os.X_OK), "the engine's desk program was not built")

    def test_the_build_carries_the_source_it_was_made_from(self):
        """The deck can read its own code (Self.kt): every build packs it, and nothing of the builder's own."""
        code, said = gradle_engine()
        self.assertEqual(code, 0, said)
        carried = os.path.join(ANDROID, "engine", "build", "resources", "main", "holon", "source")
        rows = [line.split("\t") for line in read(os.path.join(carried, "files.list")).splitlines() if line]
        names = [row[0] for row in rows]
        # Every Kotlin file of the engine and of the app, whichever are added later.
        for folder, short in (("engine/src/main/kotlin/holon/engine", "engine"), ("app/src/main/kotlin/org/holon/deck", "app")):
            for name in sorted(os.listdir(os.path.join(ANDROID, *folder.split("/")))):
                if name.endswith(".kt"):
                    self.assertIn(short + "/" + name, names)
        for name in ("app/AndroidManifest.xml", "page/index.html", "page/connections.html", "page/basic.html",
                     "docs/README.md", "docs/ANDROID.md", "build/build-apk.sh", "build/app/build.gradle.kts"):
            self.assertIn(name, names)
        # Each is where the list says, whole. (Named with forward slashes on every system.)
        resources = os.path.join(ANDROID, "engine", "build", "resources", "main")
        for name, size, where in rows:
            self.assertNotIn("\\", name)
            self.assertEqual(os.path.getsize(os.path.join(resources, *where.split("/"))), int(size), name)
            self.assertNotRegex(name, r"(?i)keystore|local\.properties|\.jks|\.p12|\.env|\.pem")
        # Carried as text, so that no packaging step takes a file for source and leaves it out.
        for folder, dirs, files in os.walk(carried):
            for name in files:
                self.assertTrue(name.endswith(".txt") or name == "files.list", name)
        stamp = dict(line.split(": ", 1) for line in read(os.path.join(carried, "build.txt")).splitlines() if ": " in line)
        self.assertRegex(stamp.get("commit", ""), r"^([0-9a-f]{7,40}|unknown)$")
        self.assertIn(stamp.get("changed"), ("yes", "no"))
        self.assertRegex(stamp.get("built", ""), r"^\d{4}-\d\d-\d\d$")


@unittest.skipUnless(BROWSER, "needs node, puppeteer-core (HOLON_PUPPETEER) and Chrome (HOLON_CHROME)")
class ThePageAtPhoneSizes(unittest.TestCase):
    """The deck's page in a real headless browser, at the sizes of phones,
    tablets and the windows between: everything fits, everything can be
    pressed, and the deck still does what it does."""

    def drive(self, deck, **more):
        env = dict(os.environ, HOLON_PUPPETEER=PUPPETEER, HOLON_CHROME=CHROME, HOLON_PYTHON=sys.executable, **more)
        env.pop("HOLON_THEME", None)
        env.pop("HOLON_PICTURES", None)
        if "HOLON_DASH_THEME" not in more:
            env.pop("HOLON_DASH_THEME", None)
        r = subprocess.run(["node", os.path.join(HERE, "browser", "phone.js"), deck],
                           capture_output=True, text=True, timeout=900, env=env)
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-6000:])
        self.assertRegex(r.stdout, r"all \d+ checks passed")
        return r.stdout

    def test_a_computers_deck_in_its_look(self):
        self.drive("python")

    def test_a_computers_deck_on_the_plain_page(self):
        self.drive("python", HOLON_DASH_THEME="plain")

    @unittest.skipUnless(JDK, "needs a JDK 17 or later for the engine the app carries")
    def test_the_deck_the_app_carries(self):
        code, said = gradle_engine()
        self.assertEqual(code, 0, said)
        self.drive("engine", HOLON_ENGINE=ENGINE_BIN, JAVA_HOME=JDK)

    @unittest.skipUnless(JDK, "needs a JDK 17 or later for the engine the app carries")
    def test_the_deck_the_app_carries_on_the_plain_page(self):
        code, said = gradle_engine()
        self.assertEqual(code, 0, said)
        self.drive("engine", HOLON_ENGINE=ENGINE_BIN, JAVA_HOME=JDK, HOLON_DASH_THEME="plain")


def _adb():
    found = _first(os.environ.get("HOLON_ADB"), shutil.which("adb") or "")
    if found:
        return found
    for sdk in (os.environ.get("ANDROID_HOME"), os.environ.get("ANDROID_SDK_ROOT"), "~/Library/Android/sdk", "~/Android/Sdk",
                "/opt/homebrew/share/android-commandlinetools", "/usr/local/share/android-commandlinetools"):
        found = _first(os.path.join(sdk, "platform-tools", "adb") if sdk else None)
        if found:
            return found
    return None


def _debug_apk():
    built = sorted(glob.glob(os.path.join(ANDROID, "dist", "holon-deck-*-debug.apk")), key=os.path.getmtime)
    built = [p for p in built if "-lite-" not in os.path.basename(p)]
    return built[-1] if built else _first(os.path.join(ANDROID, "app", "build", "outputs", "apk", "debug", "app-debug.apk"))


ADB = _adb() if os.environ.get("HOLON_ANDROID_DEVICE") == "1" else None


@unittest.skipUnless(ADB and shutil.which("node") and PUPPETEER,
                     "asked for with HOLON_ANDROID_DEVICE=1; needs adb, node, puppeteer-core and one emulator attached")
class TheAppOnAnEmulator(unittest.TestCase):
    """The installed debug app where it really runs. These clear the app's data,
    resize the screen, flip the device's settings, send texts and place calls as
    they go, so they are run only when asked for, and each refuses a real phone.

    Which of the three says anything depends on the emulator: device.js is for a
    web view that shows the deck's own page (84 or later), old.js for one that
    does not, hands.js for any."""

    def drive(self, name, held):
        apk = _debug_apk()
        self.assertTrue(apk, "no debug build: run android/build-apk.sh --debug")
        env = dict(os.environ, HOLON_PUPPETEER=PUPPETEER, HOLON_ADB=ADB)
        env.pop("HOLON_PICTURES", None)
        r = subprocess.run(["node", os.path.join(HERE, "android", name), apk],
                           capture_output=True, text=True, timeout=1500, env=env)
        if r.returncode == 2:
            self.skipTest(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "no emulator is attached")
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-8000:])
        self.assertRegex(r.stdout, held)

    def web_view(self):
        """The emulator's web view, as its own number; None when it cannot be told."""
        r = subprocess.run([ADB, "shell", "dumpsys", "webviewupdate"], capture_output=True, text=True, timeout=60)
        m = re.search(r"Current WebView package.*?,\s*(\d+)\.", r.stdout)
        if not m:
            for name in ("com.google.android.webview", "com.android.webview"):
                r = subprocess.run([ADB, "shell", "dumpsys", "package", name], capture_output=True, text=True, timeout=60)
                m = re.search(r"versionName=(\d+)\.", r.stdout)
                if m:
                    break
        return int(m.group(1)) if m else None

    def test_the_app_does_what_the_deck_does(self):
        seen = self.web_view()
        if seen is not None and seen < 84:
            self.skipTest(f"this emulator's web view is {seen}: it is shown the small page (see the old-phone check)")
        self.drive("device.js", r"all \d+ passed")

    def test_the_app_on_an_old_phone(self):
        seen = self.web_view()
        if seen is None or seen >= 84:
            self.skipTest("this emulator's web view shows the deck's own page: the small page is for one older than 84")
        self.drive("old.js", r"\d+ of \d+ held \(")

    def test_the_decks_hands_on_the_device(self):
        self.drive("hands.js", r"\d+ of \d+ held \(")


if __name__ == "__main__":
    unittest.main()
