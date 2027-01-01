"""The launcher: one command that brings the deck up and opens it.

Nothing here touches a real deck or a real browser. The deck is the real
dashboard server on a spare port, started by a stand-in for docker; the
browser is a script that writes down what it was asked to do."""

import importlib.util
import json
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
import urllib.request

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
HOLON = os.path.join(ROOT, "holon")
SERVER = os.path.join(ROOT, "image", "classes", "deck-container", "ambient", "server.py")


def spare_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def script(path, text):
    with open(path, "w") as f:
        f.write(text)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)
    return path


def wait_for(cond, timeout=10.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


class Launcher(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="holon-launch-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.port = spare_port()
        # /identity looks up /api/provider. Get a local 404 from the threaded
        # dashboard without depending on another port being unused.
        self.no_provider = f"http://127.0.0.1:{self.port}"
        self.cls = os.path.join(self.tmp, "class")           # a deck class directory of our own
        self.build = os.path.join(self.cls, ".build")
        self.home = os.path.join(self.tmp, "home")
        self.asked = os.path.join(self.tmp, "browser.asked")
        self.browser = script(os.path.join(self.tmp, "browser"),
                              f'#!/bin/sh\nprintf "%s\\n" "$@" > "{self.asked}.tmp" && mv "{self.asked}.tmp" "{self.asked}"\n')
        self.env = {"PATH": os.environ["PATH"], "HOME": self.tmp, "HOLON_CLASS_DIR": self.cls,
                    "HOLON_HOME": self.home, "HOLON_BROWSER": self.browser, "AMBIENT_PORT": str(self.port),
                    "HOLON_WAIT": "15",
                    # Never this machine's own packages (or its sudo): see deps().
                    "HOLON_DESKTOP_DEPS": os.path.join(self.tmp, "no-desktop-deps.sh")}

    def built(self):
        """As the installer leaves it: a build directory that names the port."""
        os.makedirs(self.build)
        with open(os.path.join(self.build, ".env"), "w") as f:
            f.write(f"COMPOSE_FILE=compose.yaml\nAMBIENT_PORT={self.port}\nVOICE_NAME=\"whisper.cpp · base.en\"\n")

    def deck(self):
        """The real dashboard, on the spare port, with nothing behind it."""
        env = dict(os.environ, AMBIENT_PORT=str(self.port), AMBIENT_BIND="127.0.0.1", AMBIENT_HARNESS=self.no_provider,
                   HOLON_TOKEN_FILE="/nonexistent", HOLON_IDENTITY_FILE="/nonexistent", HOLON_STT_URL="",
                   HOLON_SETTINGS_FILE=os.path.join(self.tmp, "state", "settings.json"))
        env.pop("HOLON_THEME", None)
        # These cases start with an already running dashboard. Bind it before
        # testing the launcher. The docker() cases still boot a separate process.
        spec = importlib.util.spec_from_file_location("ambient_launcher_test", SERVER)
        dashboard = importlib.util.module_from_spec(spec)
        with mock.patch.dict(os.environ, env, clear=True):
            spec.loader.exec_module(dashboard)
        # HTTPServer resolves its server_name at bind time. A reverse lookup
        # for this test's loopback address can take 35 seconds on a Mac runner.
        with mock.patch.object(socket, "getfqdn", return_value="localhost"):
            server = dashboard.serve(self.port, "127.0.0.1")
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.shutdown)
        self.assertTrue(self.answering(), "the dashboard did not answer")

    def answering(self):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/identity", timeout=2):
                return True
        except OSError:
            return False

    def run_it(self, *args, **env):
        return subprocess.run(["/bin/bash", HOLON, *args], capture_output=True, text=True, timeout=60,
                              env={**self.env, **env})

    def asked_for(self):
        self.assertTrue(wait_for(lambda: os.path.exists(self.asked)), "the browser was never asked")
        with open(self.asked) as f:
            return f.read().split("\n")[:-1]

    # ── opening ──

    def test_it_opens_the_deck_in_a_window_of_its_own_full_screen(self):
        self.built()
        self.deck()
        r = self.run_it()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("full-screen", r.stdout)
        asked = self.asked_for()
        self.assertIn(f"--app=http://127.0.0.1:{self.port}/", asked)
        self.assertIn("--start-fullscreen", asked)
        # Its own profile: the page's microphone permission lives there, and
        # nothing of the user's own browser does.
        self.assertIn(f"--user-data-dir={self.home}/browser", asked)
        self.assertTrue(os.path.isdir(os.path.join(self.home, "browser")))
        self.assertIn("--no-first-run", asked)

    def test_the_ways_of_opening(self):
        self.built()
        self.deck()
        for args, has, lacks in ((["--window"], [], ["--start-fullscreen", "--kiosk"]),
                                 (["--fullscreen"], ["--start-fullscreen"], ["--kiosk"]),
                                 # A kiosk's page is told it is one, so it offers no way out it does not have.
                                 (["open", "--kiosk"], ["--kiosk", f"--app=http://127.0.0.1:{self.port}/?kiosk=1"], ["--start-fullscreen"]),
                                 (["--kiosk", "--theme", "yako"], [f"--app=http://127.0.0.1:{self.port}/?theme=yako&kiosk=1"], ["--start-fullscreen"]),
                                 (["--theme", "yako"], [f"--app=http://127.0.0.1:{self.port}/?theme=yako", "--start-fullscreen"], [])):
            if os.path.exists(self.asked):
                os.unlink(self.asked)
            r = self.run_it(*args)
            self.assertEqual(r.returncode, 0, r.stderr)
            asked = self.asked_for()
            for flag in has:
                self.assertIn(flag, asked, args)
            for flag in lacks:
                self.assertNotIn(flag, asked, args)

    def test_more_words_for_the_browser_are_passed_on(self):
        self.built()
        self.deck()
        r = self.run_it("--window", HOLON_BROWSER_ARGS="--remote-debugging-port=9333  --force-device-scale-factor=1")
        self.assertEqual(r.returncode, 0, r.stderr)
        asked = self.asked_for()
        self.assertEqual(asked[-2:], ["--remote-debugging-port=9333", "--force-device-scale-factor=1"], asked)
        self.assertIn(f"--app=http://127.0.0.1:{self.port}/", asked)

    def test_the_way_out_is_said_in_the_keys_of_the_machine(self):
        # A window with no title bar: how to leave it is F11 on Linux and
        # Windows, and Control-Command-F on a Mac. A kiosk can only be closed.
        self.built()
        self.deck()
        for system, args, said, never in (("Linux", [], "(leave full-screen with F11)", "⌘"),
                                          ("Linux", ["--kiosk"], "closing it: Alt+F4", "F11"),
                                          ("Linux", ["--window"], "in a window", "leave"),
                                          ("Darwin", [], "(leave full-screen with ⌃⌘F", "F11"),
                                          ("Darwin", ["--kiosk"], "quitting: ⌘Q", "Alt+F4"),
                                          ("Darwin", ["--window"], "in a window", "leave")):
            if os.path.exists(self.asked):
                os.unlink(self.asked)
            r = self.run_it(*args, HOLON_OS=system)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.asked_for()
            self.assertIn(said, r.stdout, (system, args))
            self.assertNotIn(never, r.stdout, (system, args))

    def test_it_says_what_it_would_do_and_does_none_of_it(self):
        self.built()
        self.deck()
        r = self.run_it("--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), f"PLAN deck=up url=http://127.0.0.1:{self.port}/ mode=fullscreen "
                                           f"browser={self.browser} profile={self.home}/browser")
        r = self.run_it("--tab", "--theme", "yako", "--dry-run")
        self.assertIn(f"url=http://127.0.0.1:{self.port}/?theme=yako mode=tab browser=default", r.stdout)
        time.sleep(0.3)
        self.assertFalse(os.path.exists(self.asked))
        self.assertFalse(os.path.exists(self.home))

    def test_one_window_is_enough(self):
        self.built()
        self.deck()
        # Something already running with the deck's profile: its window.
        open_already = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)",
                                         f"--user-data-dir={self.home}/browser"])
        self.addCleanup(open_already.wait, 5)
        self.addCleanup(open_already.terminate)
        self.assertTrue(wait_for(lambda: subprocess.run(["pgrep", "-f", "--", f"--user-data-dir={self.home}/browser"],
                                                        capture_output=True).returncode == 0))
        # This machine has no way to bring it forward (a stand-in says so): it is still not opened twice.
        bin_dir = os.path.join(self.tmp, "ways")
        os.makedirs(bin_dir)
        for name in ("osascript", "wmctrl", "xdotool"):
            script(os.path.join(bin_dir, name), "#!/bin/sh\nexit 1\n")
        r = self.run_it(PATH=bin_dir + os.pathsep + self.env["PATH"])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("already open. (Close it", r.stdout)
        time.sleep(0.3)
        self.assertFalse(os.path.exists(self.asked))

    def test_an_open_window_is_brought_to_the_front(self):
        self.built()
        self.deck()
        window = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)",
                                   f"--user-data-dir={self.home}/browser"])
        self.addCleanup(window.wait, 5)
        self.addCleanup(window.terminate)
        # One of the browser's helpers, started later: it carries the profile too, and is not the window.
        helper = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", "--type=renderer",
                                   f"--user-data-dir={self.home}/browser"])
        self.addCleanup(helper.wait, 5)
        self.addCleanup(helper.terminate)
        self.assertTrue(wait_for(lambda: subprocess.run(["pgrep", "-f", "--", f"--user-data-dir={self.home}/browser"],
                                                        capture_output=True).returncode == 0))
        bin_dir = os.path.join(self.tmp, "ways")
        os.makedirs(bin_dir)
        asked = os.path.join(self.tmp, "raise.asked")
        script(os.path.join(bin_dir, "osascript"),
               f'#!/bin/sh\nfor a in "$@"; do last="$a"; done\necho "osascript $last" >> "{asked}"\necho raised\n')
        script(os.path.join(bin_dir, "wmctrl"), f'#!/bin/sh\necho "wmctrl $*" >> "{asked}"\n')
        path = bin_dir + os.pathsep + self.env["PATH"]
        # A Mac: AppKit is asked for that process, by its id.
        r = self.run_it(PATH=path, HOLON_OS="Darwin")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("already open — brought to the front", r.stdout)
        # Linux under X: the window is found by the class it was opened with.
        r = self.run_it(PATH=path, HOLON_OS="Linux", DISPLAY=":9")
        self.assertIn("already open — brought to the front", r.stdout)
        with open(asked) as f:
            self.assertEqual(f.read().splitlines(), [f"osascript {window.pid}", "wmctrl -x -a holon-deck"])
        # Linux with no X display (Wayland keeps windows from each other): said, and nothing pretended.
        r = self.run_it(PATH=path, HOLON_OS="Linux")
        self.assertIn("already open. (Close it", r.stdout)
        time.sleep(0.3)
        self.assertFalse(os.path.exists(self.asked))                  # and never a second window

    # ── the Holon app, on a Mac that has it ──

    def holon_app(self, kind="native", made_from=ROOT):
        """As `holon app` leaves it: an app that says which kind it is and whose holon it opens."""
        apps = os.path.join(self.tmp, "Applications")
        app = os.path.join(apps, "Holon.app")
        os.makedirs(os.path.join(app, "Contents", "MacOS"))
        os.makedirs(os.path.join(app, "Contents", "Resources"))
        script(os.path.join(app, "Contents", "MacOS", "holon"), "#!/bin/sh\nsleep 60\n")
        for name, text in (("window", kind), ("holon-home", made_from)):
            with open(os.path.join(app, "Contents", "Resources", name), "w") as f:
                f.write(text + "\n")
        # macOS's `open`, writing down what it was asked.
        bin_dir = os.path.join(self.tmp, "mac")
        os.makedirs(bin_dir)
        self.opened = os.path.join(self.tmp, "open.asked")
        script(os.path.join(bin_dir, "open"), f'#!/bin/sh\nprintf "%s\\n" "$@" > "{self.opened}"\n')
        mac = {"PATH": bin_dir + os.pathsep + self.env["PATH"], "HOLON_OS": "Darwin", "HOLON_APPS_DIR": apps,
               "HOLON_BROWSER": ""}
        return app, mac

    def was_opened(self):
        with open(self.opened) as f:
            return f.read().split("\n")[:-1]

    def test_on_a_mac_with_the_holon_app_the_deck_opens_in_it(self):
        self.built()
        self.deck()
        app, mac = self.holon_app()
        r = self.run_it("--dry-run", **mac)
        self.assertEqual(r.stdout.strip(), f"PLAN deck=up url=http://127.0.0.1:{self.port}/ mode=fullscreen app={app}")
        for args, words, said, out in (([], ["--fullscreen"], "in the Holon app, full-screen", "⌃⌘F"),
                                       (["--window", "--theme", "plain"], ["--window", "--theme", "plain"], "in the Holon app, in a window", ""),
                                       (["--kiosk"], ["--kiosk"], "in the Holon app, as a kiosk", "⌘Q")):
            r = self.run_it(*args, **mac)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn(said, r.stdout)
            self.assertIn(out, r.stdout)                              # the way out, in a Mac's keys
            self.assertNotIn("F11", r.stdout)
            self.assertEqual(self.was_opened(), [app, "--args", *words], args)
        self.assertFalse(os.path.exists(self.asked))                  # no browser was asked for anything
        # Your usual browser is still one word away, and so is a browser window of the deck's own.
        r = self.run_it("--tab", **mac)
        self.assertEqual(self.was_opened(), [f"http://127.0.0.1:{self.port}/"])
        self.assertNotIn("app=", self.run_it("--browser", "--dry-run", **mac).stdout)
        r = self.run_it("--dry-run", **{**mac, "HOLON_BROWSER": self.browser})   # a browser named is a browser wanted
        self.assertIn(f"browser={self.browser}", r.stdout)

    def test_the_holon_app_is_found_in_either_applications_folder(self):
        # Where the installer puts it: /Applications, or the home folder's own.
        self.built()
        self.deck()
        app, mac = self.holon_app()                                   # in <home>/Applications
        system = os.path.join(self.tmp, "system-apps")
        os.makedirs(system)
        anywhere = {**mac, "HOLON_APPS_DIR": "", "HOLON_SYSTEM_APPS_DIR": system, "HOME": self.tmp}
        r = self.run_it("--dry-run", **anywhere)
        self.assertIn(f"app={app}", r.stdout)
        there = os.path.join(system, "Holon.app")
        os.rename(app, there)
        r = self.run_it("--dry-run", **anywhere)
        self.assertIn(f"app={there}", r.stdout)
        os.rename(there, os.path.join(self.tmp, "elsewhere.app"))     # in neither: a browser window, as before
        r = self.run_it("--dry-run", **anywhere)
        self.assertNotIn("app=", r.stdout)

    def test_the_holon_app_already_open_is_brought_forward_not_opened_twice(self):
        self.built()
        self.deck()
        app, mac = self.holon_app()
        program = os.path.join(app, "Contents", "MacOS", "holon")
        running = subprocess.Popen([program])
        self.addCleanup(running.wait, 5)
        self.addCleanup(running.terminate)
        self.assertTrue(wait_for(lambda: subprocess.run(["pgrep", "-f", "--", program], capture_output=True).returncode == 0))
        r = self.run_it("--window", **mac)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("already open — brought to the front", r.stdout)
        self.assertEqual(self.was_opened(), [app])                    # asked for as it is: macOS shows the one that runs

    def test_only_an_app_with_a_window_of_its_own_made_from_this_holon_is_used(self):
        self.built()
        self.deck()
        # The script app opens a browser window by running holon: handing back to it would never end.
        app, mac = self.holon_app(kind="browser")
        self.assertNotIn("app=", self.run_it("--dry-run", **mac).stdout)
        shutil.rmtree(os.path.dirname(app)); shutil.rmtree(os.path.join(self.tmp, "mac"))
        # Another copy of holon's app is another deck's.
        app, mac = self.holon_app(made_from="/somewhere/else/holon")
        self.assertNotIn("app=", self.run_it("--dry-run", **mac).stdout)
        # And it is a Mac's: the same folder on Linux means nothing.
        self.assertNotIn("app=", self.run_it("--dry-run", **{**mac, "HOLON_OS": "Linux"}).stdout)

    def test_a_deck_that_is_down_is_started_before_the_app_is_opened(self):
        self.built()
        app, mac = self.holon_app()
        log, env = self.docker(starts_deck=True)
        self.addCleanup(self.stop_started_deck)
        env = {**mac, "PATH": os.path.join(self.tmp, "mac") + os.pathsep + env["PATH"]}
        r = self.run_it(**env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("the deck is down — starting it", r.stdout)
        self.assertTrue(self.answering())
        self.assertEqual(self.was_opened(), [app, "--args", "--fullscreen"])

    def test_on_linux_the_window_carries_the_decks_class(self):
        # The app entry names the same class, so the window sits under the deck's icon.
        self.built()
        self.deck()
        r = self.run_it(HOLON_OS="Linux")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("--class=holon-deck", self.asked_for())
        os.unlink(self.asked)
        r = self.run_it(HOLON_OS="Darwin")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("--class=holon-deck", self.asked_for())

    # ── a deck that is not up ──

    def test_a_deck_that_was_never_built_is_said_plainly(self):
        for args in ([], ["--dry-run"], ["look"], ["status"], ["start"], ["stop"], ["desktop"]):
            r = self.run_it(*args)
            self.assertEqual(r.returncode, 2, args)
            self.assertIn("no deck has been built here yet", r.stderr)
            self.assertIn("holon install", r.stderr)
        self.assertFalse(os.path.exists(self.asked))

    def docker(self, starts_deck):
        """A stand-in for docker: says the engine is running, writes down what
        it was asked and where, and — if told to — "starts the deck"."""
        bin_dir = os.path.join(self.tmp, "bin")
        os.makedirs(bin_dir)
        log = os.path.join(self.tmp, "docker.asked")
        start = ""
        if starts_deck:
            start = (f'AMBIENT_PORT={self.port} AMBIENT_BIND=127.0.0.1 AMBIENT_HARNESS={self.no_provider} HOLON_STT_URL= '
                     f'HOLON_TOKEN_FILE=/nonexistent HOLON_IDENTITY_FILE=/nonexistent '
                     f'HOLON_SETTINGS_FILE="{self.tmp}/state/settings.json" '
                     f'nohup "{sys.executable}" "{SERVER}" >/dev/null 2>&1 &\n  echo $! > "{self.tmp}/deck.pid"\n')
        script(os.path.join(bin_dir, "docker"),
               f'#!/bin/sh\necho "$(pwd -P) :: $*" >> "{log}"\nif [ "$1 $2 $3" = "compose up -d" ]; then\n  :\n  {start}fi\nexit 0\n')
        return log, {"PATH": bin_dir + os.pathsep + self.env["PATH"]}

    def stop_started_deck(self):
        try:
            with open(os.path.join(self.tmp, "deck.pid")) as f:
                os.kill(int(f.read()), 15)
        except (OSError, ValueError):
            pass

    def test_a_deck_that_is_down_is_started_and_then_opened(self):
        self.built()
        log, env = self.docker(starts_deck=True)
        self.addCleanup(self.stop_started_deck)
        self.assertFalse(self.answering())
        r = self.run_it(**env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("the deck is down — starting it", r.stdout)
        with open(log) as f:
            asked = f.read()
        # In the directory the installer left, where compose finds this deck's .env.
        self.assertIn(f"{os.path.realpath(self.build)} :: compose up -d", asked)
        self.assertTrue(self.answering())
        self.assertIn(f"--app=http://127.0.0.1:{self.port}/", self.asked_for())

    def test_start_brings_the_deck_up_and_opens_nothing(self):
        self.built()
        log, env = self.docker(starts_deck=True)
        self.addCleanup(self.stop_started_deck)
        r = self.run_it("start", **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(f"the deck is up:  http://127.0.0.1:{self.port}/", r.stdout)
        self.assertTrue(self.answering())
        with open(log) as f:
            asked = f.read()
        self.assertIn("compose up -d", asked)
        # Already up: said again, and docker is left alone.
        r = self.run_it("start", **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(log) as f:
            self.assertEqual(f.read(), asked)
        self.assertEqual(self.run_it("start", "now", **env).returncode, 1)
        time.sleep(0.3)
        self.assertFalse(os.path.exists(self.asked))                  # the browser was never asked

    def test_app_is_the_icons_installer(self):
        apps = os.path.join(self.tmp, "Applications")
        r = self.run_it("app", "--window", "--dry-run", HOLON_APPS_DIR=apps, HOLON_APP_OS="Darwin")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"PLAN app=install os=macos at={apps}/Holon.app mode=window holon={HOLON}", r.stdout)
        self.assertFalse(os.path.exists(apps))
        r = self.run_it("app", "--sideways")
        self.assertEqual(r.returncode, 2)

    def test_a_deck_that_does_not_come_up_is_not_opened(self):
        self.built()
        log, env = self.docker(starts_deck=False)
        r = self.run_it(HOLON_WAIT="2", **env)
        self.assertEqual(r.returncode, 1)
        self.assertIn("did not answer", r.stderr)
        self.assertIn("docker compose logs", r.stderr)          # and says where to look
        self.assertFalse(os.path.exists(self.asked))

    def test_a_browser_that_is_not_here_is_said_plainly(self):
        self.built()
        self.deck()
        r = self.run_it("--dry-run", HOLON_BROWSER="no-such-browser-anywhere")
        self.assertEqual(r.returncode, 1)
        self.assertIn("HOLON_BROWSER names nothing that is here", r.stderr)

    # ── the look ──

    def test_the_look_can_be_read_and_changed(self):
        self.built()
        self.deck()
        r = self.run_it("look")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "yako"), r.stderr)   # what a deck starts in
        r = self.run_it("look", "plain")
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(os.path.join(self.tmp, "state", "settings.json")) as f:
            self.assertEqual(json.load(f)["theme"], "plain")          # kept by the deck
        self.assertEqual(self.run_it("look").stdout.strip(), "plain")
        self.assertIn("look: plain", self.run_it("status").stdout)
        self.assertEqual(self.run_it("look", "yako").returncode, 0)
        self.assertEqual(self.run_it("look").stdout.strip(), "yako")
        self.assertIn("look: yako", self.run_it("status").stdout)
        r = self.run_it("look", "nope")
        self.assertEqual(r.returncode, 1)
        self.assertIn("plain, yako", r.stderr)                        # the deck's own refusal, passed on
        for bad in ('x"y', "../yako", "Yako", "-x", ""):
            r = self.run_it("look", bad)
            self.assertEqual(r.returncode, 1, bad)
            self.assertIn("not a look's name", r.stderr, bad)
        self.assertEqual(self.run_it("look").stdout.strip(), "yako")  # the refusals changed nothing

    # ── the rest ──

    # ── the desktop ──

    def helper(self, desktop="on", attached=True, ready=True):
        """A deck built with the desktop option, and a stand-in node that
        writes down what the helper was asked."""
        self.built()
        with open(os.path.join(self.build, ".env"), "a") as f:
            f.write(f"HOLON_DESKTOP={desktop}\n")
        os.makedirs(os.path.join(self.build, "web"))
        helper = script(os.path.join(self.build, "web", "pre-host-bridge.js"), "// stand-in\n")
        log = os.path.join(self.tmp, "node.asked")
        node = script(os.path.join(self.tmp, "node"),
                      f'#!/bin/sh\necho "$*" >> "{log}"\n'
                      f'case "$2" in --status) echo "PRE host bridge"; exit {0 if attached else 1} ;; '
                      f'--check) echo "what this computer can offer"; exit {0 if ready else 1} ;; esac\nexit 0\n')
        return helper, log, {"HOLON_HOST_NODE": node}

    def test_desktop_under_wsl_checks_windows_node(self):
        helper, log, env = self.helper(desktop="windows")
        os.rename(env["HOLON_HOST_NODE"], os.path.join(self.tmp, "node.exe"))
        script(os.path.join(self.tmp, "wslpath"), '#!/bin/sh\necho "$2"\n')
        r = self.run_it("desktop", PATH=self.tmp + os.pathsep + self.env["PATH"])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Windows desktop", r.stdout)
        with open(log) as f:
            self.assertEqual(f.read().splitlines(), [f"{helper} --status", f"{helper} --check"])

    def test_desktop_asks_the_helper_how_it_stands_and_what_is_missing(self):
        helper, log, env = self.helper()
        r = self.run_it("desktop", **env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("PRE host bridge", r.stdout)
        self.assertIn("what this computer can offer", r.stdout)
        with open(log) as f:
            self.assertEqual(f.read().splitlines(), [f"{helper} --status", f"{helper} --check"])

    def test_desktop_fails_when_the_helper_is_not_attached_or_the_machine_is_not_ready(self):
        for attached, ready in ((False, True), (True, False)):
            shutil.rmtree(self.build, ignore_errors=True)
            _, _, env = self.helper(attached=attached, ready=ready)
            r = self.run_it("desktop", **env)
            self.assertEqual(r.returncode, 1, (attached, ready))
            self.assertIn("what this computer can offer", r.stdout)   # both are always shown

    def test_what_follows_desktop_goes_to_the_helper_as_it_is(self):
        helper, log, env = self.helper()
        self.assertEqual(self.run_it("desktop", "--status", "--json", **env).returncode, 0)
        with open(log) as f:
            self.assertEqual(f.read().splitlines(), [f"{helper} --status --json"])

    def test_a_deck_that_does_not_share_the_desktop_says_how_to(self):
        _, log, env = self.helper(desktop="off")
        r = self.run_it("desktop", **env)
        self.assertEqual(r.returncode, 0)
        self.assertIn("does not share this computer's desktop", r.stdout)
        self.assertIn("holon install --desktop", r.stdout)
        self.assertFalse(os.path.exists(log))

    def test_a_deck_from_before_the_desktop_option_and_a_machine_without_node(self):
        self.built()
        r = self.run_it("desktop")
        self.assertEqual(r.returncode, 1)
        self.assertIn("built before it could share a desktop", r.stderr)
        shutil.rmtree(self.build)
        _, _, _ = self.helper()
        r = self.run_it("desktop", HOLON_HOST_NODE="")
        self.assertEqual(r.returncode, 1)
        self.assertIn("needs Node.js", r.stderr)

    # ── help, the doctor, resume ──

    def test_each_command_says_what_it_does(self):
        r = self.run_it("help")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("holon — open the deck.", r.stdout)
        self.assertIn("holon help [command]", r.stdout)
        for name in ("open", "talk", "doctor", "resume", "look", "status", "start", "stop",
                     "companion", "desktop", "app", "update", "install"):
            r = self.run_it("help", name)
            self.assertEqual(r.returncode, 0, name)
            self.assertIn("holon", r.stdout.splitlines()[0], name)
        # Asked of the command itself, where the command is this script's own.
        for name in ("doctor", "resume", "status", "stop"):
            self.assertEqual(self.run_it(name, "--help").stdout, self.run_it("help", name).stdout, name)
        self.assertIn("--fix", self.run_it("doctor", "--help").stdout)
        r = self.run_it("help", "frobnicate")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no such command", r.stderr)

    def harness(self):
        """Something that answers /api/health as PRE does, named in the deck's .env."""
        import http.server

        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/api/health" else 404)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *a):
                pass

        with mock.patch.object(socket, "getfqdn", return_value="localhost"):
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Health)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with open(os.path.join(self.build, ".env"), "a") as f:
            f.write(f"PRE_WEB_PORT={server.server_address[1]}\n")

    def doctor_env(self, env):
        """Nothing of this checkout's own companion, whatever state it is in."""
        return dict(env, HOLON_COMPANION_DIR=os.path.join(self.tmp, "companion"))

    def test_the_doctor_says_what_is_wrong_and_fix_repairs_it(self):
        self.built()
        self.harness()
        log, env = self.docker(starts_deck=True)
        env = self.doctor_env(env)
        self.addCleanup(self.stop_started_deck)
        r = self.run_it("doctor", "--quick", **env)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"FAIL\s+dashboard")
        self.assertRegex(r.stdout, r"ok\s+harness")
        self.assertIn("holon doctor --fix repairs", r.stdout)
        self.assertIn("1 wrong", r.stdout)
        self.assertFalse(self.answering())                            # looking changes nothing
        with open(log) as f:
            self.assertNotIn("compose up", f.read())
        r = self.run_it("--doctor", "--quick", **env)                 # the short way to say doctor --fix
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"fixed\s+dashboard")
        self.assertIn("in order (1 repaired)", r.stdout)
        self.assertTrue(self.answering())
        with open(log) as f:
            self.assertIn(f"{os.path.realpath(self.build)} :: compose up -d", f.read())
        r = self.run_it("doctor", "--quick", **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"ok\s+dashboard")
        self.assertIn("the deck is in order", r.stdout)
        self.assertNotIn("repaired", r.stdout)

    def test_the_doctor_says_what_it_could_not_repair(self):
        self.built()
        self.harness()
        log, env = self.docker(starts_deck=False)
        r = self.run_it("doctor", "--fix", "--quick", HOLON_WAIT="2", **self.doctor_env(env))
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"FAIL\s+dashboard")
        self.assertIn("docker compose logs", r.stdout)                # where to look
        self.assertIn("still wrong", r.stdout)

    def test_the_doctor_on_a_deck_that_was_never_built(self):
        r = self.run_it("doctor", "--fix", **self.doctor_env({}))
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn("no deck has been built here yet", r.stdout)
        self.assertIn("holon install", r.stdout)

    def test_the_doctor_reinstalls_a_companion_that_is_behind(self):
        self.built()
        self.harness()
        self.deck()
        log, env = self.docker(starts_deck=False)
        companion = os.path.join(self.tmp, "companion")
        os.makedirs(os.path.join(companion, "node_modules", ".bin"))
        script(os.path.join(companion, "node_modules", ".bin", "electron"), "#!/bin/sh\nexit 0\n")
        with open(os.path.join(companion, "package-lock.json"), "w") as f:
            f.write('{"new": true}\n')
        with open(os.path.join(companion, "node_modules", ".holon-lock"), "w") as f:
            f.write('{"old": true}\n')
        npm = os.path.join(self.tmp, "npm.asked")
        script(os.path.join(self.tmp, "bin", "node"), '#!/bin/sh\nif [ "$1" = --version ]; then echo v22.12.0; fi\n')
        script(os.path.join(self.tmp, "bin", "npm"), f'#!/bin/sh\necho "$(pwd -P) :: $*" >> "{npm}"\nexit 0\n')
        env = self.doctor_env(env)
        r = self.run_it("doctor", "--quick", **env)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"FAIL\s+companion")
        self.assertFalse(os.path.exists(npm))
        r = self.run_it("doctor", "--fix", "--quick", **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"fixed\s+companion")
        with open(npm) as f:
            self.assertIn(f"{os.path.realpath(companion)} :: ci", f.read())
        self.assertRegex(self.run_it("doctor", "--quick", **env).stdout, r"ok\s+companion")

    def test_the_doctors_own_words_and_the_clients_do_not_mix(self):
        r = self.run_it("doctor", "--fix", "--url", "http://127.0.0.1:1")
        self.assertEqual(r.returncode, 1)
        self.assertIn("take no other words", r.stderr)
        self.assertEqual(self.run_it("resume", "now").returncode, 1)

    @unittest.skipUnless(shutil.which("node") and os.name == "posix", "needs Node.js, and a HOME of its own")
    def test_resume_arms_desktop_actions_and_the_doctor_never_does(self):
        self.built()
        self.harness()
        self.deck()
        with open(os.path.join(self.build, ".env"), "a") as f:
            f.write("HOLON_DESKTOP=on\n")
        log, env = self.docker(starts_deck=False)
        env = self.doctor_env(env)
        gate = os.path.join(self.tmp, ".holon", "desktop-gate.json")      # HOME is self.tmp
        self.assertRegex(self.run_it("doctor", "--quick", **env).stdout, r"ok\s+desktop")   # no latch yet: armed
        os.makedirs(os.path.dirname(gate))
        with open(gate, "w") as f:
            json.dump({"paused": True, "epoch": "stopped"}, f)
        r = self.run_it("doctor", "--fix", "--quick", **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)        # a warning, not a failure
        self.assertRegex(r.stdout, r"warn\s+desktop")
        self.assertIn("holon resume", r.stdout)
        with open(gate) as f:
            self.assertTrue(json.load(f)["paused"])                   # --fix left it alone
        r = self.run_it("resume", **env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("armed again", r.stdout)
        with open(gate) as f:
            now = json.load(f)
        self.assertIs(now["paused"], False)
        self.assertNotEqual(now["epoch"], "stopped")
        self.assertEqual(os.listdir(os.path.dirname(gate)), ["desktop-gate.json"])   # nothing left beside it
        self.assertRegex(self.run_it("doctor", "--quick", **env).stdout, r"ok\s+desktop")
        self.assertIn("were not paused", self.run_it("resume", **env).stdout)

    def deps(self, missing=True, installs=True):
        """A stand-in desktop-deps.sh: says what is missing, and writes down
        that it was asked to install."""
        asked = os.path.join(self.tmp, "deps.asked")
        here = os.path.join(self.tmp, "deps.here")
        if not missing:
            open(here, "w").close()
        path = script(os.path.join(self.tmp, "desktop-deps.sh"),
                      "#!/bin/sh\n"
                      f'if [ "$1" = --install ]; then echo "$*" >> "{asked}"; '
                      + (f': > "{here}"; exit 0; fi\n' if installs else "exit 1; fi\n")
                      + f'[ -e "{here}" ] && {{ echo "all here"; exit 0; }}\n'
                      'echo "not installed: the return to Holon (wmctrl or xdotool)"\n'
                      'echo "install:  sudo apt-get install -y wmctrl"\nexit 1\n')
        return asked, {"HOLON_DESKTOP_DEPS": path, "HOLON_OS": "Linux"}

    def test_on_linux_the_doctor_looks_after_what_the_working_indicator_needs(self):
        self.built()
        self.harness()
        self.deck()
        with open(os.path.join(self.build, ".env"), "a") as f:
            f.write("HOLON_DESKTOP=on\n")
        _, env = self.docker(starts_deck=False)
        env = self.doctor_env(env)
        # Missing: a warning that names the command, and nothing is installed unasked.
        asked, deps = self.deps()
        r = self.run_it("doctor", "--quick", **env, **deps)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"warn\s+indicator\s+not installed: the return to Holon")
        self.assertIn("sudo apt-get install -y wmctrl", r.stdout)
        self.assertFalse(os.path.exists(asked))
        # --fix installs, and never in a way that could ask for a password.
        r = self.run_it("doctor", "--fix", "--quick", **env, **deps)
        self.assertRegex(r.stdout, r"fixed\s+indicator")
        with open(asked) as f:
            self.assertEqual(f.read().split(), ["--install", "--no-prompt"])
        self.assertRegex(self.run_it("doctor", "--quick", **env, **deps).stdout, r"ok\s+indicator")
        # An install that cannot be done stays a warning with the command.
        os.remove(os.path.join(self.tmp, "deps.here"))
        _, deps = self.deps(installs=False)
        r = self.run_it("doctor", "--fix", "--quick", **env, **deps)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"warn\s+indicator")
        self.assertIn("sudo apt-get install -y wmctrl", r.stdout)
        # A Mac has its own indicator and needs none of this.
        r = self.run_it("doctor", "--quick", **env, **dict(deps, HOLON_OS="Darwin"))
        self.assertNotIn("indicator", r.stdout)

    def test_it_is_found_through_a_link(self):
        # The expected way onto the PATH: a link in ~/bin.
        link_dir = os.path.join(self.tmp, "links", "deep")
        os.makedirs(link_dir)
        os.symlink(HOLON, os.path.join(self.tmp, "links", "holon-real"))
        os.symlink(os.path.join("..", "holon-real"), os.path.join(link_dir, "holon"))     # a relative link to a link
        r = subprocess.run([os.path.join(link_dir, "holon"), "--help"], capture_output=True, text=True, timeout=20,
                           env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("holon — open the deck.", r.stdout)
        r = subprocess.run([os.path.join(link_dir, "holon"), "talk", "--help"], capture_output=True, text=True,
                           timeout=20, env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("--doctor", r.stdout)                           # the deck client's own help: it found the repo

    def test_nonsense_is_refused(self):
        for args, why in ((["frobnicate"], "unknown argument"), (["--theme"], "--theme needs a name"),
                          (["--theme", "Ya ko"], "not a look's name"), (["open", "open"], "unknown argument"),
                          (["status", "now"], "takes no arguments")):
            r = self.run_it(*args)
            self.assertEqual(r.returncode, 1, args)
            self.assertIn(why, r.stderr, args)
        r = self.run_it(HOLON_WAIT="soon")
        self.assertEqual(r.returncode, 1)
        self.assertIn("HOLON_WAIT", r.stderr)

    def test_the_launcher_is_clean_shell(self):
        self.assertEqual(subprocess.run(["/bin/bash", "-n", HOLON], capture_output=True).returncode, 0)
        self.assertTrue(os.access(HOLON, os.X_OK))
        if shutil.which("shellcheck"):
            r = subprocess.run(["shellcheck", "-S", "warning", HOLON], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == "__main__":
    unittest.main()
