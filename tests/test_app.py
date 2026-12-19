"""The deck's icon: the pictures, what puts it among a machine's apps, and
what it runs when it is clicked.

Nothing here touches the real ~/Applications, a real app launcher or a real
Start menu, and nothing opens a window: every run is given folders of its
own, macOS is not told about the scratch app, `holon` is a script that
writes down what it was asked, and so are the programs that would show a
dialog. The Windows scripts are read by PowerShell's parser and run in
their say-what-you-would-do mode when PowerShell 7 is here; they have not
run on Windows."""

import os
import plistlib
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
APP = os.path.join(ROOT, "app")
ICONS = os.path.join(APP, "icons")
BASH = "/bin/bash"
PWSH = shutil.which("pwsh")
PNG = b"\x89PNG\r\n\x1a\n"


def script(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)
    return path


def read(path):
    with open(path) as f:
        return f.read()


def exec_words(line):
    """The words of a desktop entry's Exec value, read as the spec says: the
    file format's own backslash first, then the quoting inside double quotes,
    and %% for a percent sign."""
    text = re.sub(r"\\(.)", r"\1", line)          # the string value's escapes
    words, word, quoted, i = [], "", False, 0
    while i < len(text):
        c = text[i]
        if quoted:
            if c == "\\" and i + 1 < len(text):
                word += text[i + 1]; i += 2; continue
            if c == '"':
                quoted = False
            else:
                word += c
        elif c == '"':
            quoted = True
        elif c == " ":
            if word:
                words.append(word); word = ""
        else:
            word += c
        i += 1
    if word:
        words.append(word)
    return [w.replace("%%", "%") for w in words]


class Pictures(unittest.TestCase):
    """The committed icon files are what each system reads."""

    def test_the_pngs_are_square_and_the_size_they_say(self):
        for size in (16, 24, 32, 48, 64, 128, 256, 512):
            with open(os.path.join(ICONS, f"holon-{size}.png"), "rb") as f:
                data = f.read()
            self.assertEqual(data[:8], PNG, size)
            self.assertEqual(data[12:16], b"IHDR", size)
            width, height, depth, colour = struct.unpack(">IIBB", data[16:26])
            self.assertEqual((width, height), (size, size))
            self.assertEqual((depth, colour), (8, 6), size)          # 8-bit RGBA: the corners are clear

    def test_the_ico_is_laid_out_as_windows_reads_it(self):
        with open(os.path.join(ICONS, "holon.ico"), "rb") as f:
            data = f.read()
        reserved, kind, count = struct.unpack("<HHH", data[:6])
        self.assertEqual((reserved, kind), (0, 1))
        sizes, at = [], 6 + count * 16
        for i in range(count):
            w, h, colours, zero, planes, bits, length, offset = struct.unpack("<BBBBHHII", data[6 + i * 16:22 + i * 16])
            size = w or 256
            sizes.append(size)
            self.assertEqual((w, colours, zero, planes, bits), (h, 0, 0, 1, 32), size)
            self.assertEqual(offset, at, size)                       # one after another, nothing between
            image = data[offset:offset + length]
            self.assertEqual(len(image), length, size)
            if size == 256:
                self.assertEqual(image[:8], PNG)                     # the large one is a PNG
            else:
                # The small ones are bitmaps: a header, the pixels, and a mask.
                head, bw, bh, bplanes, bbits = struct.unpack("<IiiHH", image[:16])
                self.assertEqual((head, bw, bh, bplanes, bbits), (40, size, size * 2, 1, 32), size)
                self.assertEqual(length, 40 + size * size * 4 + ((size + 31) // 32 * 4) * size, size)
            at += length
        self.assertEqual(at, len(data))
        self.assertEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 256])

    def test_the_icns_holds_its_pictures(self):
        with open(os.path.join(ICONS, "holon.icns"), "rb") as f:
            data = f.read()
        self.assertEqual(data[:4], b"icns")
        self.assertEqual(struct.unpack(">I", data[4:8])[0], len(data))
        kinds, at = [], 8
        while at < len(data):
            kind, length = data[at:at + 4], struct.unpack(">I", data[at + 4:at + 8])[0]
            self.assertGreaterEqual(length, 8)
            kinds.append(kind.decode("ascii", "replace"))
            at += length
        self.assertEqual(at, len(data))                              # the pieces add up to the file
        for needed in ("ic07", "ic08", "ic09"):                      # 128, 256 and 512 px
            self.assertIn(needed, kinds)


class Installing(unittest.TestCase):
    """app/install-app.sh, each system's half, in folders of its own."""

    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="holon-app-"))   # the scripts name real paths
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        # A copy of holon somewhere awkward: a space, an apostrophe, an
        # ampersand and a percent sign in its folder's name.
        self.repo = os.path.join(self.tmp, "my holon's 100% copy & more")
        shutil.copytree(APP, os.path.join(self.repo, "app"))
        self.asked = os.path.join(self.tmp, "holon.asked")
        script(os.path.join(self.repo, "holon"),
               f'#!/bin/sh\nprintf "%s\\n" "holon $*" >> "{self.asked}"\nexit "${{FAKE_HOLON_CODE:-0}}"\n')
        self.installer = os.path.join(self.repo, "app", "install-app.sh")
        self.apps = os.path.join(self.tmp, "Applications")
        self.share = os.path.join(self.tmp, "share")
        self.home = os.path.join(self.tmp, "dot-holon")
        self.env = {"PATH": os.environ["PATH"], "HOME": self.tmp, "HOLON_HOME": self.home,
                    "HOLON_APPS_DIR": self.apps, "XDG_DATA_HOME": self.share,
                    "HOLON_APP_NO_REGISTER": "1", "HOLON_APP_QUIET": "1"}

    def install(self, system, *args, **env):
        return subprocess.run([BASH, self.installer, *args], capture_output=True, text=True, timeout=60,
                              env={**self.env, "HOLON_APP_OS": system, **env})

    def was_asked(self):
        try:
            return read(self.asked).splitlines()
        except FileNotFoundError:
            return []

    # ── macOS ──

    def test_on_a_mac_it_is_an_app_that_opens_the_deck(self):
        r = self.install("Darwin")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Holon.app", r.stdout)
        app = os.path.join(self.apps, "Holon.app")
        with open(os.path.join(app, "Contents", "Info.plist"), "rb") as f:
            info = plistlib.load(f)                                  # well-formed, awkward path and all
        self.assertEqual(info["CFBundleExecutable"], "holon")
        self.assertEqual(info["CFBundleIconFile"], "AppIcon")
        self.assertEqual(info["CFBundlePackageType"], "APPL")
        self.assertEqual(info["CFBundleName"], "Holon")
        self.assertEqual(info["LSArchitecturePriority"][0], "arm64")  # a script: say it needs no Rosetta
        self.assertIn(self.repo, info["NSHumanReadableCopyright"])
        with open(os.path.join(app, "Contents", "Resources", "AppIcon.icns"), "rb") as a, \
                open(os.path.join(ICONS, "holon.icns"), "rb") as b:
            self.assertEqual(a.read(), b.read())
        self.assertEqual(read(os.path.join(app, "Contents", "Resources", "holon-home")).strip(), self.repo)
        program = os.path.join(app, "Contents", "MacOS", "holon")
        self.assertTrue(os.access(program, os.X_OK))
        if shutil.which("plutil"):
            self.assertEqual(subprocess.run(["plutil", "-lint", os.path.join(app, "Contents", "Info.plist")],
                                            capture_output=True).returncode, 0)
        # Clicking it: the app's program hands over to holon, with nothing added.
        r = subprocess.run([program], capture_output=True, text=True, timeout=30, env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.was_asked(), ["holon "])
        self.assertIn("holon", read(os.path.join(self.home, "logs", "app.log")))

    def test_how_the_icon_opens_the_deck_is_chosen_and_kept(self):
        app = os.path.join(self.apps, "Holon.app", "Contents", "MacOS", "holon")
        self.assertEqual(self.install("Darwin", "--window").returncode, 0)
        subprocess.run([app], capture_output=True, timeout=30, env=self.env)
        self.assertEqual(self.was_asked()[-1], "holon --window")
        # A refresh with nothing said (the deck's installer does one) keeps it.
        r = self.install("Darwin")
        self.assertIn("in a window", r.stdout)
        subprocess.run([app], capture_output=True, timeout=30, env=self.env)
        self.assertEqual(self.was_asked()[-1], "holon --window")
        # Saying otherwise changes it, on Linux as well: the choice is one per machine.
        self.assertEqual(self.install("Darwin", "--fullscreen").returncode, 0)
        subprocess.run([app], capture_output=True, timeout=30, env=self.env)
        self.assertEqual(self.was_asked()[-1], "holon ")
        self.assertEqual(self.install("Linux", "--kiosk").returncode, 0)
        self.assertEqual(read(os.path.join(self.home, "app-mode")).strip(), "kiosk")
        r = self.install("Linux", "--sideways")
        self.assertEqual(r.returncode, 2)
        self.assertIn("unknown argument", r.stderr)

    def test_an_app_that_lost_its_holon_says_so(self):
        self.assertEqual(self.install("Darwin").returncode, 0)
        program = os.path.join(self.apps, "Holon.app", "Contents", "MacOS", "holon")
        shown = os.path.join(self.tmp, "osascript.asked")
        fake = script(os.path.join(self.tmp, "bin", "osascript"), f'#!/bin/sh\nprintf "%s\\n" "$@" > "{shown}"\n')
        text = read(program).replace("/usr/bin/osascript", fake)     # the dialog, written down instead of shown
        with open(program, "w") as f:
            f.write(text)
        shutil.move(self.repo, self.repo + " (moved)")
        r = subprocess.run([program], capture_output=True, text=True, timeout=30, env=self.env)
        self.assertEqual(r.returncode, 1)
        self.assertIn(self.repo, read(shown))                        # where it looked, as an argument

    def test_it_only_takes_away_what_it_put_there(self):
        app = os.path.join(self.apps, "Holon.app")
        # Somebody else's Holon.app: refused both ways, and left as it was.
        os.makedirs(os.path.join(app, "Contents"))
        for args in ((), ("--remove",)):
            r = self.install("Darwin", *args)
            self.assertEqual(r.returncode, 1, args)
            self.assertIn("was not put there by holon", r.stderr)
            self.assertTrue(os.path.isdir(os.path.join(app, "Contents")))
        shutil.rmtree(app)
        self.assertEqual(self.install("Darwin", "--window").returncode, 0)
        r = self.install("Darwin", "--remove")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(os.path.exists(app))
        self.assertFalse(os.path.exists(os.path.join(self.home, "app-mode")))
        self.assertEqual(self.install("Darwin", "--remove").returncode, 0)      # nothing there: nothing to do

    def test_it_says_what_it_would_do_and_does_none_of_it(self):
        for system, where in (("Darwin", os.path.join(self.apps, "Holon.app")),
                              ("Linux", os.path.join(self.share, "applications", "holon.desktop"))):
            r = self.install(system, "--window", "--dry-run")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn(f"PLAN app=install os={'macos' if system == 'Darwin' else 'linux'} at={where} mode=window", r.stdout)
            self.assertFalse(os.path.exists(where))
        self.assertFalse(os.path.exists(self.home))
        r = self.install("Plan9")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no app icon is made for Plan9", r.stderr)

    # ── Linux ──

    def test_on_linux_it_is_an_entry_in_the_app_launcher(self):
        r = self.install("Linux")
        self.assertEqual(r.returncode, 0, r.stderr)
        entry = os.path.join(self.share, "applications", "holon.desktop")
        text = read(entry)
        keys = dict(line.split("=", 1) for line in text.split("\n[Desktop Action")[0].splitlines() if "=" in line)
        self.assertEqual(keys["Name"], "Holon")
        self.assertEqual(keys["Icon"], "holon")
        self.assertEqual(keys["Terminal"], "false")
        self.assertEqual(keys["StartupWMClass"], "holon-deck")       # the class holon gives the deck's window
        self.assertEqual(keys["X-Holon-Home"], self.repo)
        self.assertIn('WM_CLASS="holon-deck"', read(os.path.join(ROOT, "holon")))
        # The Exec line survives the awkward path, read back the way a desktop reads it.
        run = os.path.join(self.repo, "app", "holon-app.sh")
        self.assertEqual(exec_words(keys["Exec"]), [run])
        actions = dict(re.findall(r"\[Desktop Action (\w+)\]\nName=[^\n]*\nExec=([^\n]*)", text))
        self.assertEqual(sorted(actions), ["fullscreen", "stop", "window"])
        self.assertEqual(keys["Actions"], "fullscreen;window;stop;")
        self.assertEqual(exec_words(actions["window"]), [run, "--window"])
        self.assertEqual(exec_words(actions["stop"]), [run, "stop"])
        for size in (16, 24, 32, 48, 64, 128, 256, 512):
            with open(os.path.join(self.share, "icons", "hicolor", f"{size}x{size}", "apps", "holon.png"), "rb") as a, \
                    open(os.path.join(ICONS, f"holon-{size}.png"), "rb") as b:
                self.assertEqual(a.read(), b.read(), size)
        if shutil.which("desktop-file-validate"):
            v = subprocess.run(["desktop-file-validate", entry], capture_output=True, text=True)
            self.assertEqual(v.returncode, 0, v.stdout + v.stderr)
        # Clicking it, and its "in a window" action.
        for line, said in ((keys["Exec"], "holon "), (actions["window"], "holon --window")):
            r = subprocess.run(exec_words(line), capture_output=True, text=True, timeout=30,
                               env={**self.env, "HOLON_APP_OS": "Linux"})
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual(self.was_asked()[-1], said)
        # Taken away again, icons and all; somebody else's entry is not.
        self.assertEqual(self.install("Linux", "--remove").returncode, 0)
        self.assertFalse(os.path.exists(entry))
        self.assertFalse(os.path.exists(os.path.join(self.share, "icons", "hicolor", "256x256", "apps", "holon.png")))
        with open(entry, "w") as f:
            f.write("[Desktop Entry]\nType=Application\nName=Holon\nExec=true\n")
        for args in ((), ("--remove",)):
            r = self.install("Linux", *args)
            self.assertEqual(r.returncode, 1, args)
            self.assertIn("was not put there by holon", r.stderr)
        self.assertIn("Exec=true", read(entry))

    # ── Windows, from WSL ──

    def powershell(self, code=0):
        log = os.path.join(self.tmp, "powershell.asked")
        return log, script(os.path.join(self.tmp, "bin", "powershell.exe"),
                           f'#!/bin/sh\nprintf "%s\\n" "$@" > "{log}"\necho "[holon] Holon -> Start menu"\nexit {code}\n')

    def test_from_wsl_it_hands_over_to_windows_powershell(self):
        log, ps = self.powershell()
        cls = os.path.join(self.tmp, "class")
        os.makedirs(os.path.join(cls, ".build"))
        with open(os.path.join(cls, ".build", ".env"), "w") as f:
            f.write("AMBIENT_PORT=7999\n")
        env = {"HOLON_POWERSHELL": ps, "WSL_DISTRO_NAME": "Ubuntu-24.04", "HOLON_CLASS_DIR": cls}
        # The awkward folder: its apostrophe cannot ride in a Windows shortcut.
        r = self.install("WSL", **env)
        self.assertEqual(r.returncode, 1)
        self.assertIn("quote in its name", r.stderr)
        self.assertFalse(os.path.exists(log))
        plain = os.path.join(self.tmp, "holon")
        shutil.move(self.repo, plain)
        self.installer = os.path.join(plain, "app", "install-app.sh")
        r = self.install("WSL", "--window", **env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Start menu", r.stdout)
        asked = read(log).splitlines()
        self.assertEqual(asked[:4], ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        self.assertTrue(asked[4].endswith("install-app.ps1"), asked[4])
        self.assertEqual(asked[5:], ["-HolonPath", os.path.join(plain, "holon"), "-Port", "7999",   # the port this deck was built with
                                     "-Mode", "window", "-Distro", "Ubuntu-24.04"])
        r = self.install("WSL", "--remove", "--quiet", **env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(read(log).splitlines()[-2:], ["-Remove", "-Quiet"])
        r = self.install("WSL", "--dry-run", **env)
        self.assertIn("PLAN app=install os=windows mode=fullscreen", r.stdout)
        self.assertIn("distro=Ubuntu-24.04 port=7999", r.stdout)
        # PowerShell that fails, and PowerShell that cannot be reached: both said, neither hidden.
        _, failing = self.powershell(code=3)
        r = self.install("WSL", **{**env, "HOLON_POWERSHELL": failing})
        self.assertEqual(r.returncode, 1)
        self.assertIn("has not been tried on a real Windows machine", r.stderr)
        r = self.install("WSL", PATH="/usr/bin:/bin", HOLON_POWERSHELL="", WSL_DISTRO_NAME="Ubuntu")
        if not os.path.exists("/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"):
            self.assertEqual(r.returncode, 1)
            self.assertIn("cannot be reached from this WSL shell", r.stderr)
            self.assertIn("install-app.ps1", r.stderr)               # and the by-hand way


class Clicking(unittest.TestCase):
    """app/holon-app.sh: holon, for someone with no terminal to read."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="holon-click-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.bin = os.path.join(self.tmp, "bin")
        self.shown = os.path.join(self.tmp, "shown")
        self.home = os.path.join(self.tmp, "dot-holon")
        self.env = {"PATH": self.bin + os.pathsep + "/usr/bin:/bin", "HOME": self.tmp, "HOLON_HOME": self.home}

    def holon(self, text, code=0):
        return script(os.path.join(self.tmp, "holon"),
                      f'#!/bin/sh\necho "args: $*"\necho "path: $PATH"\ncat <<\'SAID\'\n{text}\nSAID\nexit {code}\n')

    def shows(self, *names):
        """Stand-ins for the programs that put words on a screen."""
        for name in names:
            script(os.path.join(self.bin, name), f'#!/bin/sh\n{{ echo "{name}"; printf "%s\\n" "$@"; echo; }} >> "{self.shown}"\n')

    def click(self, *args, **env):
        return subprocess.run([BASH, os.path.join(APP, "holon-app.sh"), *args], capture_output=True, text=True,
                              timeout=30, env={**self.env, **env})

    def test_it_runs_holon_with_a_path_that_finds_docker_and_keeps_what_was_said(self):
        self.shows("osascript", "zenity", "notify-send")
        fake = self.holon("[holon] the deck is open full-screen:  http://127.0.0.1:7750/")
        r = self.click("--window", HOLON_APP_COMMAND=fake, HOLON_APP_OS="Darwin")
        self.assertEqual(r.returncode, 0, r.stderr)
        log = read(os.path.join(self.home, "logs", "app.log"))
        self.assertIn("holon --window", log)
        self.assertIn("args: --window", log)
        self.assertIn("the deck is open full-screen", log)
        path = re.search(r"path: (.*)", log).group(1).split(":")
        self.assertEqual(path[0], self.bin)                          # what was there stays in front
        for dir in ("/usr/local/bin", "/opt/homebrew/bin"):          # where Docker's command usually is
            if os.path.isdir(dir):
                self.assertIn(dir, path)
        self.assertFalse(os.path.exists(self.shown))                 # it went well: nothing to say

    def test_a_failure_is_put_in_front_of_the_person(self):
        self.shows("osascript", "zenity", "notify-send")
        fake = self.holon("[holon] Docker is not running. Start it, then run holon again.", code=1)
        r = self.click(HOLON_APP_COMMAND=fake, HOLON_APP_OS="Darwin")
        self.assertEqual(r.returncode, 1)
        shown = read(self.shown)
        self.assertTrue(shown.startswith("osascript\n"))
        self.assertIn("display alert", shown)
        self.assertIn("\nDocker is not running. Start it, then run holon again.", shown)   # holon's words, as an argument
        self.assertNotIn("[holon]", shown.split("end run")[1])
        self.assertIn(os.path.join(self.home, "logs", "app.log"), shown)
        # On Linux: a dialog.
        os.unlink(self.shown)
        r = self.click(HOLON_APP_COMMAND=fake, HOLON_APP_OS="Linux")
        self.assertEqual(r.returncode, 1)
        shown = read(self.shown)
        self.assertTrue(shown.startswith("zenity\n--error\n--no-markup\n"))
        self.assertIn("Docker is not running", shown)
        # Asked to be quiet (tests, a kiosk): the log has it, the screen does not.
        os.unlink(self.shown)
        r = self.click(HOLON_APP_COMMAND=fake, HOLON_APP_OS="Linux", HOLON_APP_QUIET="1")
        self.assertEqual(r.returncode, 1)
        self.assertFalse(os.path.exists(self.shown))
        self.assertIn("Docker is not running", read(os.path.join(self.home, "logs", "app.log")))

    def test_a_deck_that_has_to_start_says_so_while_it_does(self):
        self.shows("notify-send")
        fake = self.holon("[holon] the deck is down — starting it ...\n[holon] the deck is open full-screen:  http://127.0.0.1:7750/")
        r = self.click(HOLON_APP_COMMAND=fake, HOLON_APP_OS="Linux")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Starting the deck", read(self.shown))
        os.unlink(self.shown)
        self.click(HOLON_APP_COMMAND=fake, HOLON_APP_OS="Darwin")    # a Mac's Dock icon bounces instead
        self.assertFalse(os.path.exists(self.shown))
        r = self.click("stop", HOLON_APP_COMMAND=self.holon("[holon] the deck is stopped."), HOLON_APP_OS="Linux")
        self.assertEqual(r.returncode, 0)
        self.assertIn("The deck is stopped.", read(self.shown))

    def test_a_holon_that_is_gone_is_said_not_run(self):
        self.shows("osascript")
        r = self.click(HOLON_APP_COMMAND=os.path.join(self.tmp, "nothing-here"), HOLON_APP_OS="Darwin")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no longer where this icon expects it", read(self.shown))

    def test_the_log_does_not_grow_for_ever(self):
        os.makedirs(os.path.join(self.home, "logs"))
        log = os.path.join(self.home, "logs", "app.log")
        with open(log, "w") as f:
            f.write("an old line of the log, one of very many\n" * 8000)
        self.click(HOLON_APP_COMMAND=self.holon("[holon] fine"), HOLON_APP_OS="Darwin", HOLON_APP_QUIET="1")
        self.assertLess(os.path.getsize(log), 40000)
        self.assertIn("[holon] fine", read(log))


class WindowsScripts(unittest.TestCase):
    """The two PowerShell scripts: never run on Windows, so everything that
    can be checked from here is."""

    FILES = [os.path.join(APP, "windows", name) for name in ("holon-app.ps1", "install-app.ps1")]

    def test_they_are_ascii_and_say_they_are_untried(self):
        for path in self.FILES:
            with open(path, "rb") as f:
                data = f.read()
            # Windows PowerShell 5.1 reads a file with no byte-order mark as ANSI.
            self.assertTrue(all(b < 128 for b in data), path)
            self.assertIn(b"NOT YET RUN ON A REAL WINDOWS MACHINE", data, path)
            self.assertIn(b"Windows PowerShell 5.1 compatible", data, path)

    @unittest.skipUnless(PWSH, "needs PowerShell 7 (pwsh)")
    def test_they_parse_and_use_nothing_newer_than_windows_powershell(self):
        check = script(os.path.join(tempfile.mkdtemp(prefix="holon-ps-"), "check.ps1"), r'''
$bad = 0
foreach ($f in $args) {
    $tokens = $null; $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$tokens, [ref]$errors)
    foreach ($e in $errors) { $bad++; Write-Output ("PARSE {0}:{1}: {2}" -f $f, $e.Extent.StartLineNumber, $e.Message) }
    # What PowerShell 7 added and 5.1 cannot read.
    $newer = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.TernaryExpressionAst] -or
                                      $n -is [System.Management.Automation.Language.PipelineChainAst] }, $true)
    foreach ($n in $newer) { $bad++; Write-Output ("NEWER {0}:{1}: {2}" -f $f, $n.Extent.StartLineNumber, $n.GetType().Name) }
    foreach ($t in $tokens) {
        if (@('QuestionQuestion', 'QuestionQuestionEquals', 'QuestionDot', 'QuestionLBracket') -contains "$($t.Kind)") {
            $bad++; Write-Output ("NEWER {0}:{1}: {2}" -f $f, $t.Extent.StartLineNumber, $t.Kind)
        }
    }
}
Write-Output "checked $($args.Count)"
exit $bad
''')
        self.addCleanup(shutil.rmtree, os.path.dirname(check), ignore_errors=True)
        r = subprocess.run([PWSH, "-NoProfile", "-File", check, *self.FILES], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("checked 2", r.stdout)

    def plan(self, name, *args, **env):
        clean = {k: v for k, v in os.environ.items() if k not in ("HOLON_BROWSER", "HOLON_HOME")}
        return subprocess.run([PWSH, "-NoProfile", "-File", os.path.join(APP, "windows", name), *args, "-Plan"],
                              capture_output=True, text=True, timeout=120, env={**clean, **env})

    @unittest.skipUnless(PWSH, "needs PowerShell 7 (pwsh)")
    def test_what_the_icon_would_do_on_windows(self):
        import http.server, threading

        class Deck(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/identity" else 404)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *a):
                pass

        deck = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Deck)
        threading.Thread(target=deck.serve_forever, daemon=True).start()
        self.addCleanup(deck.server_close)
        self.addCleanup(deck.shutdown)
        up = deck.server_address[1]
        tmp = tempfile.mkdtemp(prefix="holon-win-")
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        browser = script(os.path.join(tmp, "msedge.exe"), "#!/bin/sh\n")
        r = self.plan("holon-app.ps1", "-HolonPath", "/home/me/holon/holon", "-Distro", "Ubuntu", "-Port", str(up),
                      HOLON_BROWSER=browser, HOLON_HOME=os.path.join(tmp, "Holon"))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(r.stdout.strip(),
                         f"PLAN deck=up url=http://127.0.0.1:{up}/ mode=fullscreen browser={browser} "
                         f"profile={os.path.join(tmp, 'Holon', 'browser')} "
                         "start=wsl.exe -d Ubuntu -e bash -lc exec '/home/me/holon/holon' start")
        self.assertFalse(os.path.exists(os.path.join(tmp, "Holon")))            # said, not done
        # A deck that is down is seen to be; with no browser of its own kind, the usual one.
        with __import__("socket").socket() as s:
            s.bind(("127.0.0.1", 0))
            down = s.getsockname()[1]
        r = self.plan("holon-app.ps1", "-HolonPath", "/home/me/holon/holon", "-Port", str(down), "-Mode", "window",
                      HOLON_HOME=os.path.join(tmp, "Holon"))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(f"PLAN deck=down url=http://127.0.0.1:{down}/ mode=", r.stdout)
        self.assertIn("start=wsl.exe -e bash -lc exec '/home/me/holon/holon' start", r.stdout)
        if not (os.environ.get("ProgramFiles") or os.environ.get("LOCALAPPDATA")):
            self.assertIn("mode=tab browser=default", r.stdout)
        # Arguments that cannot be right are refused before anything is tried.
        for args, code, said in ((["-HolonPath", "relative/holon"], 2, "path inside WSL"),
                                 (["-HolonPath", "/h/it's/holon"], 2, "path inside WSL"),
                                 (["-HolonPath", "/h/holon", "-Mode", "sideways"], 2, "Unknown -Mode"),
                                 (["-HolonPath", "/h/holon", "-Distro", "Ubuntu; calc"], 2, "name of a WSL distribution"),
                                 (["-HolonPath", "/h/holon", "-Port", "70000"], 2, "not a port number")):
            r = self.plan("holon-app.ps1", *args)
            self.assertEqual(r.returncode, code, args)
            self.assertIn(said, r.stdout, args)
        r = self.plan("holon-app.ps1", "-HolonPath", "/h/holon", HOLON_BROWSER="no-such-browser-anywhere")
        self.assertEqual(r.returncode, 1)
        self.assertIn("HOLON_BROWSER names nothing that is here", r.stdout)

    @unittest.skipUnless(PWSH, "needs PowerShell 7 (pwsh)")
    def test_what_the_shortcut_would_carry(self):
        tmp = tempfile.mkdtemp(prefix="holon-win-")
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        where = ["-InstallDir", os.path.join(tmp, "Holon"), "-StartMenuDir", os.path.join(tmp, "menu"),
                 "-DesktopDir", os.path.join(tmp, "desk")]
        r = self.plan("install-app.ps1", "-HolonPath", "/home/me/holon/holon", "-Distro", "Ubuntu-24.04",
                      "-Port", "7999", "-Mode", "window", *where)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(f"PLAN app=install os=windows menu={os.path.join(tmp, 'menu', 'Holon.lnk')} "
                      f"desktop={os.path.join(tmp, 'desk', 'Holon.lnk')}", r.stdout)
        args = re.search(r"^ARGS (.*)$", r.stdout, re.M).group(1)
        # Hidden, and everything holon-app.ps1 needs to find the deck.
        self.assertTrue(args.startswith("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "), args)
        self.assertIn(f'-File "{os.path.join(tmp, "Holon", "holon-app.ps1")}"', args)
        self.assertIn('-HolonPath "/home/me/holon/holon" -Port 7999 -Mode window -Distro "Ubuntu-24.04"', args)
        self.assertFalse(os.path.exists(tmp + "/Holon"))
        r = self.plan("install-app.ps1", "-HolonPath", "/home/me/holon/holon", "-NoDesktop", *where)
        self.assertIn("desktop=none", r.stdout)
        r = self.plan("install-app.ps1", "-Remove", *where)
        self.assertIn("PLAN app=remove os=windows", r.stdout)
        for args, said in ((["-HolonPath", "holon"], "path inside WSL"), ([], "path inside WSL"),
                           (["-HolonPath", "/h/holon", "-Mode", "big"], "unknown -Mode"),
                           (["-HolonPath", "/h/holon", "-Distro", 'a"b'], "name of a WSL distribution")):
            r = self.plan("install-app.ps1", *args, *where)
            self.assertEqual(r.returncode, 2, args)
            self.assertIn(said, r.stderr, args)


if __name__ == "__main__":
    unittest.main()
