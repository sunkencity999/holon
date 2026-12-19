"""The deck on Android: the app's build scripts, what the app asks of a
device, the engine it carries, and the page at the sizes of phones and tablets.

What runs depends on what the machine has, and each part says so when it is
skipped:

  always           the scripts (syntax under /bin/bash, their arguments), the
                   manifest, the icon, what is kept out of the repo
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
    """build-apk.sh and build-llama.sh: read by the bash a Mac ships, and
    honest about what they are asked."""

    SCRIPTS = [os.path.join(ANDROID, "build-apk.sh"), os.path.join(ANDROID, "llama", "build-llama.sh")]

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
        for name in ("android/device.js", "browser/phone.js", "browser/fake-mind.js"):
            r = subprocess.run(["node", "--check", os.path.join(HERE, name)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_the_device_check_will_not_clear_a_real_phone_unasked(self):
        text = read(os.path.join(HERE, "android", "device.js"))
        self.assertIn('process.env.HOLON_ANDROID_ANY_DEVICE !== "1"', text)
        self.assertIn("ro.kernel.qemu", text)


class WhatTheAppAsksOfADevice(unittest.TestCase):
    """The manifest: what the app may do, and what it has no way to do."""

    @classmethod
    def setUpClass(cls):
        cls.manifest = ET.parse(os.path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml")).getroot()
        cls.app = cls.manifest.find("application")

    def test_its_permissions_are_these_and_no_others(self):
        asked = sorted(p.get(NS + "name") for p in self.manifest.findall("uses-permission"))
        self.assertEqual(asked, sorted([
            "android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE",
            "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
            "android.permission.POST_NOTIFICATIONS", "android.permission.WAKE_LOCK",
            "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS",
            "android.permission.READ_CALENDAR", "android.permission.READ_CONTACTS",
            "android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION",
            "com.android.alarm.permission.SET_ALARM",
        ]))

    def test_it_cannot_send_call_or_write_for_you(self):
        # Messages, mail, calls and calendar entries are opened as drafts in the person's own apps.
        text = read(os.path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml"))
        for never in ("SEND_SMS", "CALL_PHONE", "READ_SMS", "WRITE_CALENDAR", "WRITE_CONTACTS", "READ_CALL_LOG",
                      "CAMERA", "READ_EXTERNAL_STORAGE", "MANAGE_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW",
                      "BIND_ACCESSIBILITY_SERVICE", "REQUEST_INSTALL_PACKAGES", "ACCESS_BACKGROUND_LOCATION"):
            self.assertNotIn(never, text)

    def test_only_its_window_is_open_to_other_apps(self):
        open_to_others = [n.get(NS + "name") for kind in ("activity", "service", "receiver", "provider")
                          for n in self.app.findall(kind) if n.get(NS + "exported") == "true"]
        self.assertEqual(open_to_others, [".MainActivity"])
        for kind in ("service", "receiver", "provider"):
            for n in self.app.findall(kind):
                self.assertEqual(n.get(NS + "exported"), "false", n.get(NS + "name"))

    def test_nothing_of_it_is_backed_up(self):
        self.assertEqual(self.app.get(NS + "allowBackup"), "false")
        self.assertEqual(self.app.get(NS + "fullBackupContent"), "false")
        self.assertTrue(os.path.isfile(os.path.join(ANDROID, "app", "src", "main", "res", "xml", "no_backup.xml")))

    def test_it_installs_from_android_8_and_names_its_version(self):
        build = read(os.path.join(ANDROID, "app", "build.gradle.kts"))
        self.assertIn("minSdk = 26", build)
        self.assertRegex(build, r'versionName = "\d+\.\d+\.\d+"')
        self.assertIn('applicationId = "org.holon.deck"', build)
        # The on-device runner can be left out: an app for any processor.
        self.assertIn('excludes += "**/libllama-server.so"', build)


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
    """The installed debug app where it really runs. It clears the app's data
    and resizes the screen as it goes, so it is run only when asked for, and
    device.js itself refuses a real phone."""

    def test_the_app_does_what_the_deck_does(self):
        apk = _debug_apk()
        self.assertTrue(apk, "no debug build: run android/build-apk.sh --debug")
        env = dict(os.environ, HOLON_PUPPETEER=PUPPETEER, HOLON_ADB=ADB)
        env.pop("HOLON_PICTURES", None)
        r = subprocess.run(["node", os.path.join(HERE, "android", "device.js"), apk],
                           capture_output=True, text=True, timeout=1500, env=env)
        if r.returncode == 2:
            self.skipTest(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "no emulator is attached")
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-8000:])
        self.assertRegex(r.stdout, r"all \d+ passed")


if __name__ == "__main__":
    unittest.main()
