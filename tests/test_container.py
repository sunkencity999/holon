"""The container class without Docker: the installer's decisions (--dry-run),
the boot-time mind probe, and the dashboard server."""

import contextlib
import http.server
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import unittest.mock
import urllib.error
import urllib.parse
import urllib.request

sys.dont_write_bytecode = True  # tests must not leave __pycache__ in what gets staged
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
CLASS = os.path.join(ROOT, "image", "classes", "deck-container")
sys.path.insert(0, HERE)

from fakes import FakeEars, FakeEngine, FakeMouth, FakePRE  # noqa: E402

DEAD_PORT = "9"

# Bodies the installer can be told it is standing on (HOLON_HOST_* override
# its measurements).
MAC = {"HOLON_HOST_OS": "Darwin", "HOLON_HOST_ARCH": "arm64", "HOLON_HOST_RAM_GB": "64",
       "HOLON_HOST_CORES": "10", "HOLON_HOST_GPU": "none", "HOLON_DOCKER_KIND": "desktop",
       "HOLON_COMPOSE_VERSION": "2.39.2"}
LINUX_PC = {"HOLON_HOST_OS": "Linux", "HOLON_HOST_ARCH": "x86_64", "HOLON_HOST_RAM_GB": "32",
            "HOLON_HOST_CORES": "16", "HOLON_HOST_GPU": "none", "HOLON_DOCKER_KIND": "engine",
            "HOLON_COMPOSE_VERSION": "2.39.2"}
PI = {"HOLON_HOST_OS": "Linux", "HOLON_HOST_ARCH": "aarch64", "HOLON_HOST_RAM_GB": "8",
      "HOLON_HOST_CORES": "4", "HOLON_HOST_GPU": "none", "HOLON_DOCKER_KIND": "engine",
      "HOLON_COMPOSE_VERSION": "2.39.2"}
# macOS ships bash 3.2 at /bin/bash; the installer has to run there.
BASH = "/bin/bash" if os.path.exists("/bin/bash") else shutil.which("bash")


class SourceCatalog(unittest.TestCase):
    def test_catalog_only_includes_selected_source_inside_the_build(self):
        build = runpy.run_path(os.path.join(CLASS, "integrate.py"))["source_catalog"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            web = root / "web"
            (web / "src").mkdir(parents=True)
            (web / "src/context.js").write_text("// fixture")
            (web / "src/memory.js").write_bytes(b"x" * (512 * 1024 + 1))
            for name in ("settings.json", "src/private.js", ".env"):
                (web / name).write_text("private fixture")
            if os.name != "nt":
                (web / "src/sessions.js").symlink_to(web / ".env")
                (web / "src/tools").symlink_to(root, target_is_directory=True)
                (root / "computer.js").write_text("private fixture")
            files = build(web)["files"]
            self.assertEqual([k for k in files if k.startswith("pre/")], ["pre/web/src/context.js"])
            self.assertEqual(files["pre/web/src/context.js"]["text"], "// fixture")
            self.assertIn("holon/image/classes/deck-container/ambient/server.py", files)


class Installer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="holon-install-")
        self.engines = []

    def tearDown(self):
        for e in self.engines:
            e.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def engine(self, **kw):
        e = FakeEngine(**kw)
        self.engines.append(e)
        return e

    def plan(self, *args, ports=None, env=None):
        """Run install.sh --dry-run; return (exit code, PLAN fields, all output)."""
        full = {
            "PATH": os.environ["PATH"], "HOME": self.tmp,      # no ~/pre checkout
            "MODEL_DIR": os.path.join(self.tmp, "models"),
            "HOLON_PROBE_TIMEOUT": "2",
            # Never probe the real engines on this machine.
            "HOLON_OLLAMA_PORT": DEAD_PORT, "HOLON_LMSTUDIO_PORT": DEAD_PORT,
            "HOLON_LLAMACPP_PORT": DEAD_PORT,
            # A fixed body — a Mac with Docker Desktop — so no decision under
            # test depends on the machine the tests happen to run on.
            **MAC,
            # ... nor on whether this machine's own deck shares its desktop.
            "HOLON_HOST_DESKTOP": "no",
        }
        for name, port in (ports or {}).items():
            full[f"HOLON_{name.upper()}_PORT"] = str(port)
        full.update(env or {})
        r = subprocess.run([BASH, os.path.join(CLASS, "install.sh"), "--dry-run", *args],
                           capture_output=True, text=True, env=full, stdin=subprocess.DEVNULL, timeout=60)
        out = r.stdout + r.stderr
        fields = {}
        for line in r.stdout.splitlines():
            if line.startswith("PLAN "):
                fields = dict(kv.split("=", 1) for kv in line[5:].split(" "))
        return r.returncode, fields, out

    def test_engine_flag_wires_a_real_model_id(self):
        # The bug that left the live deck unable to think: the probe hit
        # "//v1/models", LM Studio answered 200 with an error body, and the
        # model id silently fell back to the placeholder "holon".
        e = self.engine(models=("qwen-big", "other"), quirk_200=True)
        code, plan, out = self.plan("--engine", "lmstudio", ports={"lmstudio": e.port})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "lmstudio")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        self.assertEqual(plan["model"], "qwen-big")
        self.assertNotIn("//v1", " ".join(e.paths))

    def test_a_model_already_in_memory_is_preferred(self):
        e = self.engine(models=("on-disk", "in-memory"), loaded={"in-memory": 8192})
        code, plan, out = self.plan("--engine", "lmstudio", ports={"lmstudio": e.port})
        self.assertEqual(plan.get("model"), "in-memory", out)

    # ── --tailnet: --bind with the address asked of the tailscale daemon ──

    def fake_tailscale(self, ip="100.64.0.7"):
        """A stand-in tailscale that answers `tailscale ip -4`."""
        bindir = os.path.join(self.tmp, "bin")
        os.makedirs(bindir, exist_ok=True)
        path = os.path.join(bindir, "tailscale")
        body = f'echo "{ip}"' if ip else "exit 1"
        with open(path, "w") as f:
            f.write(f"#!/bin/sh\n[ \"$1 $2\" = \"ip -4\" ] || exit 2\n{body}\n")
        os.chmod(path, 0o755)
        return {"HOLON_TAILSCALE": path}

    def test_tailnet_binds_the_tailscale_address(self):
        e = self.engine(models=("m",))
        code, plan, out = self.plan("--tailnet", "--engine", "lmstudio",
                                    ports={"lmstudio": e.port}, env=self.fake_tailscale())
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["bind"], "100.64.0.7")
        self.assertIn("compose.bind.yaml", plan["compose"])
        # The tailnet is a wire you own: the note is calm, not the ⚠ warning.
        self.assertNotIn("\u26a0", out)
        self.assertIn("tailnet", out)

    def test_tailnet_without_tailscale_says_so(self):
        e = self.engine(models=("m",))
        gone = os.path.join(self.tmp, "no-such-tailscale")
        code, plan, out = self.plan("--tailnet", "--engine", "lmstudio",
                                    ports={"lmstudio": e.port}, env={"HOLON_TAILSCALE": gone})
        self.assertNotEqual(code, 0)
        self.assertIn("tailscale", out)
        self.assertIn("--bind", out)  # the way out is named

    def test_tailnet_down_is_a_plain_refusal(self):
        e = self.engine(models=("m",))
        code, plan, out = self.plan("--tailnet", "--engine", "lmstudio",
                                    ports={"lmstudio": e.port}, env=self.fake_tailscale(ip=None))
        self.assertNotEqual(code, 0)
        self.assertIn("is it up", out)

    def test_tailnet_and_lan_refuse_each_other(self):
        code, plan, out = self.plan("--tailnet", "--lan", env=self.fake_tailscale())
        self.assertNotEqual(code, 0)
        self.assertIn("choose one", out)

    # ── --desktop: the deck's hands on the computer it runs on ──

    def fake_node(self, version="v20.11.0", new_enough=True):
        """A stand-in node: answers the version questions and nothing else."""
        bindir = os.path.join(self.tmp, "bin")
        os.makedirs(bindir, exist_ok=True)
        path = os.path.join(bindir, "node")
        with open(path, "w") as f:
            f.write(f'#!/bin/sh\ncase "$1" in -e) exit {0 if new_enough else 1} ;; --version) echo {version} ;; esac\n')
        os.chmod(path, 0o755)
        return {"HOLON_HOST_NODE": path}

    def test_the_deck_gets_an_icon_unless_refused(self):
        code, plan, out = self.plan()
        self.assertEqual((code, plan["app"]), (0, "on"), out)
        self.assertIn("icon:      Holon, among this machine's apps", out)
        code, plan, out = self.plan("--no-app")
        self.assertEqual((code, plan["app"]), (0, "off"), out)
        self.assertIn("icon:      none; one that holon put there is taken away", out)
        # A dry run puts nothing anywhere.
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "Applications")))
        self.assertFalse(os.path.exists(os.path.join(self.tmp, ".holon")))

    def test_the_desktop_is_not_shared_unless_asked(self):
        code, plan, out = self.plan()
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "off")
        self.assertIn("desktop:   not shared (--desktop", out)
        self.assertNotIn("keyboard and pointer", out)

    def test_desktop_shares_this_computers_screen_through_the_host_bridge(self):
        token = os.path.join(CLASS, "data", "pre", "host-bridge-token")
        before = os.path.exists(token)
        code, plan, out = self.plan("--desktop", env=self.fake_node())
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "on")
        self.assertIn("this computer's, through PRE's host bridge (Node.js v20.11.0, started at login)", out)
        self.assertNotIn("keyboard and pointer", out)       # loopback only: nothing to warn about
        self.assertEqual(os.path.exists(token), before)      # a dry run makes no token

    def test_desktop_without_node_is_explained_for_the_body_and_stops_nothing(self):
        code, plan, out = self.plan("--desktop", env={"HOLON_HOST_NODE": ""})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "blocked")
        self.assertIn("Node.js is not on this machine", out)
        self.assertIn("brew install node", out)
        code, plan, out = self.plan("--desktop", env={**LINUX_PC, "HOLON_HOST_NODE": ""})
        self.assertEqual(plan["desktop"], "blocked", out)
        self.assertNotIn("brew", out)
        self.assertIn("nodejs", out)

    def test_a_node_too_old_for_the_helper_is_said_so(self):
        code, plan, out = self.plan("--desktop", env=self.fake_node(version="v16.20.2", new_enough=False))
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "blocked")
        self.assertIn("older than 18", out)

    def test_a_shared_desktop_is_kept_across_installs_until_taken_back(self):
        kept = {**self.fake_node(), "HOLON_HOST_DESKTOP": "yes"}
        code, plan, out = self.plan(env=kept)
        self.assertEqual(plan["desktop"], "on", out)
        self.assertIn("kept from the last install", out)
        code, plan, out = self.plan("--no-desktop", env=kept)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "off")
        self.assertIn("the helper and its token will be removed", out)

    def test_desktop_and_no_desktop_refuse_each_other(self):
        for args in (("--desktop", "--no-desktop"), ("--no-desktop", "--desktop")):
            code, _, out = self.plan(*args)
            self.assertNotEqual(code, 0)
            self.assertIn("choose one: --desktop or --no-desktop", out)

    def test_a_shared_desktop_on_a_published_harness_is_loud(self):
        # Beyond loopback, "the agent's container" stops being the limit of
        # what a stranger on the wire can reach.
        code, plan, out = self.plan("--desktop", "--lan", env=self.fake_node())
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["desktop"], "on")
        self.assertIn("⚠ --desktop, with the harness published on 0.0.0.0:7749", out)
        self.assertIn("keyboard and pointer", out)
        self.assertIn("answer the agent's \"allow this", out)
        code, plan, out = self.plan("--desktop", "--tailnet", env={**self.fake_node(), **self.fake_tailscale()})
        self.assertEqual(code, 0, out)
        self.assertIn("⚠ --desktop, with the harness published on 100.64.0.7:7749", out)
        # Published, but nothing shared: only the older warning.
        code, plan, out = self.plan("--lan")
        self.assertNotIn("keyboard and pointer", out)

    # -- what a Linux desktop needs for the working indicator and the return --

    def fake_probe(self, missing):
        """A stand-in for looking at this machine's packages."""
        path = os.path.join(self.tmp, "probe")
        with open(path, "w") as f:
            f.write(f'#!/bin/sh\necho "{missing}"\n')
        os.chmod(path, 0o755)
        return {"HOLON_PRESENCE_PROBE": path, "HOLON_HOST_ROOT": "0"}

    def test_on_linux_the_plan_names_what_the_working_indicator_needs(self):
        linux = {**LINUX_PC, **self.fake_node()}
        code, plan, out = self.plan("--desktop", env={**linux, "HOLON_HOST_DISTRO": "ubuntu",
                                                      **self.fake_probe("indicator return")})
        self.assertEqual((code, plan["desktop"]), (0, "on"), out)
        self.assertIn("indicator: what it and the return to Holon need gets installed:  "
                      "sudo apt-get install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 wmctrl", out)
        # Only what is missing, in the words of the distribution it is.
        code, plan, out = self.plan("--desktop", env={**linux, "HOLON_HOST_DISTRO": "fedora",
                                                      **self.fake_probe("return")})
        self.assertIn("sudo dnf install -y wmctrl", out)
        self.assertNotIn("python3-gobject", out)
        code, plan, out = self.plan("--desktop", env={**linux, "HOLON_HOST_DISTRO": "arch",
                                                      **self.fake_probe("indicator")})
        self.assertIn("sudo pacman -S --needed --noconfirm python-gobject python-cairo gtk3", out)
        # Nothing missing: nothing to install.
        code, plan, out = self.plan("--desktop", env={**linux, "HOLON_HOST_DISTRO": "ubuntu",
                                                      **self.fake_probe("")})
        self.assertIn("indicator: shown while the agent works", out)
        self.assertNotIn("apt-get", out)
        # A distribution it does not know is told plainly, and the desktop is still shared.
        code, plan, out = self.plan("--desktop", env={**linux, "HOLON_HOST_DISTRO": "void",
                                                      **self.fake_probe("indicator return")})
        self.assertEqual((code, plan["desktop"]), (0, "on"), out)
        self.assertIn("indicator: not installed: the working indicator", out)
        self.assertIn("docs/DESKTOP.md", out)
        # A Mac draws its own; an unshared desktop needs none of it.
        code, plan, out = self.plan("--desktop", env={**self.fake_node(), **self.fake_probe("indicator")})
        self.assertNotIn("indicator:", out)
        code, plan, out = self.plan(env={**LINUX_PC, **self.fake_probe("indicator")})
        self.assertNotIn("indicator:", out)

    def deps(self, *args, missing="indicator return", sudo="works", root="0", distro="ubuntu"):
        """desktop-deps.sh on a machine of our own: a package manager that
        writes down what it was asked and then has the packages, a sudo that
        does or does not need a password."""
        bindir = os.path.join(self.tmp, "bin")
        os.makedirs(bindir, exist_ok=True)
        state = os.path.join(self.tmp, "missing")
        log = os.path.join(self.tmp, "ran")
        if not os.path.exists(state):
            with open(state, "w") as f:
                f.write(missing)

        def put(name, body):
            path = os.path.join(bindir, name)
            with open(path, "w") as f:
                f.write("#!/bin/sh\n" + body)
            os.chmod(path, 0o755)
            return path

        probe = put("probe", f'cat "{state}"\n')
        for pm in ("apt-get", "dnf", "pacman"):
            put(pm, f'echo "{pm} $*" >> "{log}"\n: > "{state}"\n')
        fake_sudo = put("sudo", f'echo "sudo $*" >> "{log}"\n'
                        + ('[ "$1" = -n ] && shift\nexec "$@"\n' if sudo == "works" else 'exit 1\n'))
        env = {"PATH": bindir + os.pathsep + os.environ["PATH"], "HOLON_PRESENCE_PROBE": probe,
               "HOLON_HOST_ROOT": root, "HOLON_HOST_DISTRO": distro,
               "HOLON_SUDO": fake_sudo if sudo != "absent" else os.path.join(self.tmp, "no-sudo")}
        r = subprocess.run([BASH, os.path.join(CLASS, "desktop-deps.sh"), *args], capture_output=True,
                           text=True, env=env, stdin=subprocess.DEVNULL, timeout=30)
        ran = []
        if os.path.exists(log):
            with open(log) as f:
                ran = f.read().splitlines()
        return r.returncode, r.stdout + r.stderr, ran

    def test_desktops_packages_include_accessibility_mail_and_x11_tools(self):
        for distro,expected in [('ubuntu','gir1.2-atspi-2.0 at-spi2-core python3-gi libnotify-bin'),
                                ('fedora','at-spi2-core python3-gobject libnotify'),
                                ('arch','at-spi2-core python-gobject libnotify')]:
            code,out,ran=self.deps('--command',distro=distro,missing='atspi notify xdg xdotool scrot xclip')
            self.assertEqual(code,0,out)
            self.assertIn(expected+' xdg-utils xdotool scrot xclip',out)
            self.assertEqual(ran,[])

    def test_the_desktops_packages_are_installed_through_sudo_and_then_looked_for_again(self):
        code, out, ran = self.deps()
        self.assertEqual(code, 1, out)
        self.assertIn("not installed: the working indicator", out)
        self.assertIn("install:  sudo apt-get install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 wmctrl", out)
        self.assertEqual(ran, [])                                       # asking installs nothing
        code, out, ran = self.deps("--install")
        self.assertEqual(code, 0, out)
        self.assertEqual(ran[-2:], ["sudo -n apt-get install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 wmctrl",
                                    "apt-get install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 wmctrl"])
        code, out, ran = self.deps()
        self.assertEqual(code, 0, out)
        self.assertIn("have what they need", out)

    def test_root_needs_no_sudo_for_the_desktops_packages(self):
        code, out, ran = self.deps("--install", root="1", distro="fedora", missing="return")
        self.assertEqual(code, 0, out)
        self.assertEqual(ran, ["dnf install -y wmctrl"])

    def test_a_password_is_never_asked_for_where_nobody_can_type_one(self):
        # No terminal here (stdin is /dev/null), and sudo wants a password.
        for args in (("--install",), ("--install", "--no-prompt")):
            code, out, ran = self.deps(*args, sudo="needs a password")
            self.assertEqual(code, 1, out)
            self.assertIn("Run it yourself:  sudo apt-get install -y", out)
            self.assertEqual(set(ran), {"sudo -n true"})                # asked whether it could, and no more
        code, out, ran = self.deps("--install", sudo="absent")
        self.assertEqual(code, 1, out)
        self.assertIn("sudo is not here", out)

    def test_a_distribution_it_does_not_know_is_told_what_is_needed(self):
        code, out, ran = self.deps("--install", distro="void")
        self.assertEqual(code, 1, out)
        self.assertIn("wmctrl or xdotool", out)
        self.assertIn("package manager", out)
        self.assertEqual(ran, [])
        code, out, ran = self.deps("--command", distro="void")
        self.assertEqual((code, out), (1, ""))

    def test_under_wsl_the_helper_belongs_on_the_windows_side(self):
        code, plan, out = self.plan("--desktop", env={**LINUX_PC, "HOLON_HOST_OS": "WSL", **self.fake_node()})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["os"], "wsl")
        self.assertEqual(plan["desktop"], "windows")
        self.assertIn("on the Windows side", out)

    def test_ollama_model_is_found(self):
        # Ollama's /api/tags has "name", not "id" — the old probe never got one.
        e = self.engine(models=("qwen3:4b",))
        code, plan, out = self.plan("--engine", "ollama", ports={"ollama": e.port})
        self.assertEqual(plan.get("model"), "qwen3:4b", out)

    def test_without_a_terminal_the_first_detected_engine_is_used(self):
        # An agent or a CI job has no TTY; the old installer then wired nothing.
        e = self.engine(models=("solo",))
        code, plan, out = self.plan(ports={"llamacpp": e.port})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "llamacpp")
        self.assertEqual(plan["model"], "solo")
        self.assertIn("detected: llama.cpp server", out)

    def test_the_model_belongs_to_the_engine_that_was_picked(self):
        first = self.engine(models=("ollama-model",))
        second = self.engine(models=("lmstudio-model",))
        code, plan, out = self.plan("--engine", "ollama",
                                    ports={"ollama": first.port, "lmstudio": second.port})
        self.assertEqual(plan["model"], "ollama-model", out)

    def test_a_named_engine_that_is_down_is_an_error_not_a_placeholder(self):
        code, plan, out = self.plan("--engine", "ollama")
        self.assertNotEqual(code, 0)
        self.assertEqual(plan, {})
        self.assertIn("Ollama is not answering", out)

    def test_an_engine_with_no_models_says_so(self):
        e = self.engine(models=())
        code, _, out = self.plan("--engine", "ollama", ports={"ollama": e.port})
        self.assertNotEqual(code, 0)
        self.assertIn("serves no models yet", out)

    def test_endpoint_on_loopback_is_rewritten_for_the_container(self):
        e = self.engine(models=("remote-mind",))
        code, plan, out = self.plan("--endpoint", f"http://127.0.0.1:{e.port}")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "endpoint")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        self.assertEqual(plan["model"], "remote-mind")

    def test_endpoint_accepts_a_v1_suffix_and_a_bare_host(self):
        e = self.engine(models=("m",))
        for typed in (f"http://localhost:{e.port}/v1", f"127.0.0.1:{e.port}/"):
            code, plan, out = self.plan("--endpoint", typed)
            self.assertEqual(plan.get("url"), f"http://host.docker.internal:{e.port}/v1", out)

    def test_a_lan_endpoint_passes_through_untouched(self):
        code, plan, out = self.plan("--endpoint", "http://10.255.255.1:8080", "--model", "big",
                                    env={"HOLON_PROBE_TIMEOUT": "1"})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["url"], "http://10.255.255.1:8080/v1")
        self.assertEqual(plan["model"], "big")
        self.assertIn("not answering right now", out)

    def test_a_dead_endpoint_without_a_model_is_refused(self):
        code, plan, out = self.plan("--endpoint", f"http://127.0.0.1:{DEAD_PORT}")
        self.assertNotEqual(code, 0)
        self.assertIn("pass --model", out)

    def test_explicit_model_wins(self):
        e = self.engine(models=("a", "b"))
        code, plan, out = self.plan("--engine", "lmstudio", "--model", "b", ports={"lmstudio": e.port})
        self.assertEqual(plan["model"], "b", out)

    def test_nothing_found_brings_up_a_harness_without_a_mind(self):
        code, plan, out = self.plan()
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "none")
        self.assertEqual(plan["url"], "")
        self.assertIn("no inference engine detected", out)

    def test_loopback_is_the_default_binding_and_lan_is_loud(self):
        code, plan, out = self.plan("--engine", "none")
        self.assertEqual(plan["bind"], "127.0.0.1")
        self.assertNotIn("does not authenticate", out)
        code, plan, out = self.plan("--engine", "none", "--lan")
        self.assertEqual(plan["bind"], "0.0.0.0")
        self.assertIn("does not authenticate network clients", out)
        code, plan, out = self.plan("--engine", "none", "--bind", "10.0.0.2")
        self.assertEqual(plan["bind"], "10.0.0.2")
        self.assertIn("does not authenticate network clients", out)

    def test_one_more_address_is_added_beside_loopback_never_instead_of_it(self):
        # --bind used to move the harness off loopback, where the deck's own
        # dashboard and client look for it.
        code, plan, out = self.plan("--engine", "none", "--bind", "10.0.0.2")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["compose"], "compose.yaml:compose.bind.yaml")
        self.assertIn("127.0.0.1:7749 and 10.0.0.2:7749", out)
        code, plan, out = self.plan("--engine", "none", "--bind", "127.0.0.1")
        self.assertEqual((plan["bind"], plan["compose"]), ("127.0.0.1", "compose.yaml"))

    def test_on_the_host_network_one_more_address_is_refused_with_the_ways_out(self):
        # There PRE listens on a single address: moving it would cut the deck
        # off from itself, and widening it silently is not this script's call.
        e = self.engine(models=("m",))
        code, plan, out = self.plan("--bind", "10.0.0.2", ports={"ollama": e.port}, env=LINUX_PC)
        self.assertNotEqual(code, 0)
        self.assertIn("does not fit the host network", out)
        self.assertIn("--lan", out)
        self.assertIn("ssh -L 7749:127.0.0.1:7749", out)
        code, plan, out = self.plan("--lan", ports={"ollama": e.port}, env=LINUX_PC)
        self.assertEqual((code, plan["net"], plan["bind"]), (0, "host", "0.0.0.0"), out)

    def test_containerized_mind_finds_the_one_model_in_the_models_dir(self):
        os.makedirs(os.path.join(self.tmp, "models"))
        open(os.path.join(self.tmp, "models", "tiny.gguf"), "w").close()
        code, plan, out = self.plan("--mind")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "container")
        self.assertEqual(plan["url"], "http://mind:8080/v1")
        self.assertEqual(plan["model"], "tiny.gguf")
        self.assertEqual(plan["profiles"], "ambient,voice,mind")

    def test_containerized_mind_without_a_model_is_refused(self):
        code, _, out = self.plan("--profile", "mind")
        self.assertNotEqual(code, 0)
        self.assertIn("needs a model", out)

    def test_two_sources_for_the_mind_is_a_contradiction(self):
        code, _, out = self.plan("--mind", "--endpoint", "http://10.0.0.5:8080")
        self.assertNotEqual(code, 0)
        self.assertIn("choose one", out)

    def test_unknown_arguments_are_refused(self):
        code, _, out = self.plan("--frobnicate")
        self.assertNotEqual(code, 0)
        self.assertIn("unknown argument", out)

    # ── the body decides how the deck is built ──

    def model_in_models_dir(self, name="tiny.gguf"):
        os.makedirs(os.path.join(self.tmp, "models"), exist_ok=True)
        with open(os.path.join(self.tmp, "models", name), "w") as f:
            f.write("gguf")

    def test_a_mac_reaches_its_engine_over_a_bridge(self):
        e = self.engine(models=("m",))
        code, plan, out = self.plan(ports={"ollama": e.port}, env=MAC)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "bridge")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        self.assertEqual(plan["compose"], "compose.yaml")

    def test_linux_with_an_engine_on_loopback_shares_the_host_network(self):
        # A bridged container cannot see a Linux host's 127.0.0.1, which is
        # where every local engine listens by default.
        e = self.engine(models=("m",))
        code, plan, out = self.plan(ports={"ollama": e.port}, env=LINUX_PC)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "host")
        self.assertEqual(plan["url"], f"http://127.0.0.1:{e.port}/v1")
        self.assertEqual(plan["compose"], "compose.yaml:compose.host.yaml")
        self.assertEqual(plan["voice_url"], "http://127.0.0.1:7751/inference")

    def test_linux_with_a_mind_over_the_wire_stays_on_a_bridge(self):
        e = self.engine(models=("m",))
        with unittest.mock.patch.dict(os.environ, {}):
            code, plan, out = self.plan("--endpoint", f"http://127.0.0.1:{e.port}", "--net", "bridge", env=LINUX_PC)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "bridge")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        code, plan, out = self.plan("--endpoint", "http://10.9.9.9:8080", "--model", "far", env=LINUX_PC)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "bridge")                 # nothing on loopback to reach
        self.assertEqual(plan["url"], "http://10.9.9.9:8080/v1")
        self.assertEqual(plan["voice_url"], "http://voice:8080/inference")

    def test_docker_desktop_on_linux_keeps_the_bridge(self):
        e = self.engine(models=("m",))
        code, plan, out = self.plan(ports={"ollama": e.port}, env={**LINUX_PC, "HOLON_DOCKER_KIND": "desktop"})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "bridge")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")

    def test_an_old_compose_falls_back_to_a_bridge_and_says_so(self):
        e = self.engine(models=("m",))
        old = {**LINUX_PC, "HOLON_COMPOSE_VERSION": "2.20.3"}
        code, plan, out = self.plan(ports={"ollama": e.port}, env=old)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["net"], "bridge")
        self.assertIn("too old to share the host's network", out)
        code, _, out = self.plan("--net", "host", ports={"ollama": e.port}, env=old)
        self.assertNotEqual(code, 0)
        self.assertIn("needs docker compose 2.24", out)

    def test_host_networking_is_refused_on_a_mac(self):
        code, _, out = self.plan("--net", "host", env=MAC)
        self.assertNotEqual(code, 0)
        self.assertIn("not this Mac's", out)

    def test_the_class_follows_the_memory_and_can_be_overridden(self):
        for ram, want in (("8", "thin"), ("23", "thin"), ("24", "mid"), ("64", "mid"), ("96", "full"), ("128", "full")):
            _, plan, out = self.plan(env={**LINUX_PC, "HOLON_HOST_RAM_GB": ram})
            self.assertEqual(plan["class"], want, f"{ram} GB\n{out}")
        _, plan, _ = self.plan("--class", "full", env=PI)
        self.assertEqual(plan["class"], "full")
        _, plan, _ = self.plan("--class", "deck-thin", env=MAC)     # the docs' spelling
        self.assertEqual(plan["class"], "thin")
        code, _, out = self.plan("--class", "enormous")
        self.assertNotEqual(code, 0)

    def test_a_thin_body_gets_a_small_model_and_a_small_context(self):
        _, plan, out = self.plan(env=PI)
        self.assertEqual((plan["arch"], plan["class"]), ("arm64", "thin"), out)
        self.assertEqual(plan["voice"], "tiny.en")
        # Small, but never smaller than a conversation needs: the harness's
        # own prompt measured about 7,400 tokens, and 8192 left no room to talk.
        self.assertEqual(plan["mind_ctx"], "16384")
        _, plan, _ = self.plan(env=MAC)
        self.assertEqual(plan["voice"], "base.en")
        self.assertEqual(plan["mind_ctx"], "32768")
        _, plan, _ = self.plan(env={**MAC, "MIND_CTX": "4096"})    # what you set is what you get
        self.assertEqual(plan["mind_ctx"], "4096")

    def test_a_context_too_small_for_the_harness_prompt_is_said_out_loud(self):
        self.model_in_models_dir()
        code, plan, out = self.plan("--mind", env={**PI, "MIND_CTX": "8192"})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["mind_ctx"], "8192")
        self.assertIn("leaves almost no room", out)
        _, _, out = self.plan("--mind", env=PI)
        self.assertNotIn("leaves almost no room", out)
        code, _, out = self.plan("--mind", env={**PI, "MIND_CTX": "lots"})
        self.assertNotEqual(code, 0)
        self.assertIn("MIND_CTX must be a number", out)

    def test_an_nvidia_gpu_docker_can_use_gives_the_mind_tier_cuda(self):
        self.model_in_models_dir()
        gpu = {**LINUX_PC, "HOLON_HOST_GPU": "nvidia", "HOLON_NVIDIA_RUNTIME": "1"}
        code, plan, out = self.plan("--mind", env=gpu)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["accel"], "cuda")
        self.assertEqual(plan["mind_image"], "ghcr.io/ggml-org/llama.cpp:server-cuda")
        self.assertEqual(plan["compose"], "compose.yaml:compose.cuda.yaml")
        self.assertEqual(plan["url"], "http://mind:8080/v1")

    def test_an_nvidia_gpu_docker_cannot_use_yet_is_explained_not_assumed(self):
        self.model_in_models_dir()
        gpu = {**LINUX_PC, "HOLON_HOST_GPU": "nvidia", "HOLON_NVIDIA_RUNTIME": "0"}
        code, plan, out = self.plan("--mind", env=gpu)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["accel"], "cpu")
        self.assertEqual(plan["mind_image"], "ghcr.io/ggml-org/llama.cpp:server")
        self.assertIn("NVIDIA Container Toolkit", out)

    def test_vulkan_is_opt_in_and_labelled_untested(self):
        self.model_in_models_dir()
        amd = {**LINUX_PC, "HOLON_HOST_GPU": "dri"}
        _, plan, out = self.plan("--mind", env=amd)
        self.assertEqual(plan["accel"], "cpu")
        self.assertIn("--accel vulkan", out)
        code, plan, out = self.plan("--mind", "--accel", "vulkan", env=amd)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["mind_image"], "ghcr.io/ggml-org/llama.cpp:server-vulkan")
        self.assertEqual(plan["compose"], "compose.yaml:compose.vulkan.yaml")
        self.assertIn("untested", out)

    def test_a_gpu_is_refused_on_a_mac_with_the_way_that_works(self):
        self.model_in_models_dir()
        code, _, out = self.plan("--mind", "--accel", "cuda", env=MAC)
        self.assertNotEqual(code, 0)
        self.assertIn("cannot give a container a GPU", out)

    def test_an_image_you_name_is_kept(self):
        self.model_in_models_dir()
        _, plan, _ = self.plan("--mind", env={**LINUX_PC, "MIND_IMAGE": "example.org/mine:tag"})
        self.assertEqual(plan["mind_image"], "example.org/mine:tag")

    def test_the_mind_tier_on_the_host_network_is_reached_on_loopback(self):
        self.model_in_models_dir()
        code, plan, out = self.plan("--mind", "--net", "host", env=LINUX_PC)
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["url"], "http://127.0.0.1:7752/v1")

    def test_a_32_bit_arm_userland_is_named_as_untried(self):
        _, plan, out = self.plan(env={**PI, "HOLON_HOST_ARCH": "armv7l"})
        self.assertEqual(plan["arch"], "arm32")
        self.assertIn("32-bit ARM", out)

    # ── ears ──

    def test_ears_are_on_by_default_and_can_be_declined(self):
        _, plan, _ = self.plan()
        self.assertEqual(plan["voice"], "base.en")
        self.assertEqual(plan["profiles"], "ambient,voice")
        self.assertEqual(plan["voice_url"], "http://voice:8080/inference")
        code, plan, out = self.plan("--no-voice")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["voice"], "off")
        self.assertEqual(plan["profiles"], "ambient")
        self.assertEqual(plan["voice_url"], "")

    # ── mouth ──

    def test_a_mouth_is_asked_for_and_names_its_voice(self):
        code, plan, out = self.plan()
        self.assertEqual((code, plan["mouth"], plan["mouth_url"]), (0, "no", ""), out)
        self.assertNotIn("mouth", plan["profiles"])                   # nothing is built or fetched unasked
        code, plan, out = self.plan("--mouth")
        self.assertEqual((code, plan["mouth"]), (0, "en_US-lessac-medium"), out)
        self.assertEqual(plan["mouth_url"], "http://mouth:8871/speak")
        self.assertEqual(plan["profiles"], "ambient,voice,mouth")
        self.assertIn("mouth:     Piper · en_US-lessac-medium", out)
        code, plan, out = self.plan("--mouth-voice", "en_GB-alba-medium", "--no-voice")
        self.assertEqual((code, plan["mouth"], plan["profiles"]), (0, "en_GB-alba-medium", "ambient,mouth"), out)
        code, plan, out = self.plan("--mouth", "--net", "host", env=LINUX_PC)
        self.assertEqual((code, plan["mouth_url"]), (0, "http://127.0.0.1:7753/speak"), out)
        self.assertIn("compose.host.yaml", plan["compose"])
        for bad in ("lessac", "en_US-lessac-medium; rm -rf /", "en_US-x/low-medium", "EN_us-lessac-medium"):
            code, _, out = self.plan("--mouth-voice", bad)
            self.assertEqual(code, 1, bad)
            self.assertIn("unknown --mouth-voice", out, bad)
        code, _, out = self.plan("--mouth", "--no-mouth")
        self.assertEqual(code, 1)
        self.assertIn("choose one", out)

    def test_the_mouth_is_staged_built_before_the_deck_and_written_down(self):
        with open(os.path.join(CLASS, "Dockerfile")) as f:
            stages = [line.split()[-1] for line in f if line.startswith("FROM ")]
        self.assertIn("mouth", stages)
        self.assertEqual(stages[-1], "deck")                          # a build with no target is still the deck
        with open(os.path.join(CLASS, "install.sh")) as f:
            script = f.read()
        self.assertIn('cp -R "$HERE/mouth" "$BUILD/mouth"', script)
        for line in ("MOUTH_VOICE=$MOUTH_VOICE", "MOUTH_URL=$MOUTH_URL", 'MOUTH_NAME="$MOUTH_NAME"'):
            self.assertIn("\n" + line + "\n", script)
        for name in ("server.py", "requirements.txt"):
            self.assertTrue(os.path.isfile(os.path.join(CLASS, "mouth", name)), name)

    def test_a_voice_model_can_be_chosen_and_an_unknown_one_is_refused(self):
        _, plan, _ = self.plan("--voice-model", "small")
        self.assertEqual(plan["voice"], "small")
        code, _, out = self.plan("--voice-model", "enormous-v9", env={"VOICE_DIR": os.path.join(self.tmp, "voice")})
        self.assertNotEqual(code, 0)
        self.assertIn("unknown --voice-model", out)

    def test_a_deck_can_be_installed_wearing_a_look(self):
        code, plan, out = self.plan("--engine", "none")
        self.assertEqual((code, plan["theme"]), (0, "yako"), out)         # the look the deck ships, unless asked
        self.assertIn("look:      yako", out)
        code, plan, out = self.plan("--engine", "none", "--theme", "plain")
        self.assertEqual((code, plan["theme"]), (0, "plain"), out)        # the page with nothing on is still a choice
        self.assertIn("look:      plain", out)
        code, plan, out = self.plan("--engine", "none", env={"HOLON_THEME": "plain"})
        self.assertEqual((code, plan["theme"]), (0, "plain"), out)
        code, plan, out = self.plan("--engine", "none", "--theme", "yako", env={"HOLON_THEME": "plain"})
        self.assertEqual((code, plan["theme"]), (0, "yako"), out)         # the flag over the environment
        for bad in ("neon", "../yako", "Yako", "yako.css", ""):
            code, _, out = self.plan("--engine", "none", "--theme", bad)
            self.assertEqual(code, 1, bad)
            self.assertIn("this deck has: plain, yako", out, bad)         # the refusal says what there is
        # What the installer writes down is what the dashboard is started with.
        with open(os.path.join(CLASS, "compose.yaml")) as f:
            self.assertIn('HOLON_THEME: "${HOLON_THEME:-yako}"', f.read())
        with open(os.path.join(CLASS, "install.sh")) as f:
            self.assertIn("\nHOLON_THEME=$THEME\n", f.read())

    def test_your_own_voice_model_file_is_accepted(self):
        vdir = os.path.join(self.tmp, "voice")
        os.makedirs(vdir)
        with open(os.path.join(vdir, "ggml-mine.bin"), "w") as f:
            f.write("x")
        code, plan, out = self.plan("--voice-model", "mine", env={"VOICE_DIR": vdir})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["voice"], "mine")

    def test_ears_elsewhere_on_the_network(self):
        _, plan, out = self.plan("--voice-endpoint", "10.0.0.5:9000")
        self.assertEqual(plan["voice"], "endpoint", out)
        self.assertEqual(plan["voice_url"], "http://10.0.0.5:9000/v1/audio/transcriptions")
        self.assertEqual(plan["profiles"], "ambient")                # no local voice service
        _, plan, _ = self.plan("--voice-endpoint", "http://10.0.0.5:8080/inference")
        self.assertEqual(plan["voice_url"], "http://10.0.0.5:8080/inference")   # a path is taken as given
        _, plan, _ = self.plan("--voice-endpoint", "http://localhost:9000/inference")
        self.assertEqual(plan["voice_url"], "http://host.docker.internal:9000/inference")
        _, plan, _ = self.plan("--voice-endpoint", "http://localhost:9000/inference", "--net", "host", env=LINUX_PC)
        self.assertEqual(plan["voice_url"], "http://localhost:9000/inference")
        code, _, out = self.plan("--no-voice", "--voice-endpoint", "10.0.0.5:9000")
        self.assertNotEqual(code, 0)
        self.assertIn("choose one", out)


@unittest.skipUnless(shutil.which("docker") and subprocess.run(
    ["docker", "compose", "version"], capture_output=True).returncode == 0, "needs docker compose")
class DesktopInstall(unittest.TestCase):
    """--desktop for real, on stand-ins: the installer itself runs to the end
    in a copy of the class directory, with a docker that agrees to everything,
    a harness that only answers the health check, and a node that writes down
    what it was asked — PRE's host bridge has tests of its own, in PRE."""

    def setUp(self):
        import http.server
        self.tmp = tempfile.mkdtemp(prefix="holon-desktop-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        # A repo of our own: the class directory, and the one file it takes from outside it.
        self.cls = os.path.join(self.tmp, "repo", "image", "classes", "deck-container")
        shutil.copytree(CLASS, self.cls, ignore=shutil.ignore_patterns(".build", "data", "models", "__pycache__"))
        os.makedirs(os.path.join(self.tmp, "repo", "deck"))
        shutil.copy(os.path.join(ROOT, "deck", "holon_deck.py"), os.path.join(self.tmp, "repo", "deck"))
        # A PRE checkout with just enough in it to be staged.
        web = os.path.join(self.tmp, "pre", "web")
        os.makedirs(web)
        for name in ("server.js", "pre-host-bridge.js", "package.json"):
            with open(os.path.join(web, name), "w") as f:
                f.write("// stand-in\n")
        self.bin = os.path.join(self.tmp, "bin")
        os.makedirs(self.bin)
        with open(os.path.join(self.bin, "docker"), "w") as f:
            f.write("#!/bin/sh\nexit 0\n")
        os.chmod(os.path.join(self.bin, "docker"), 0o755)
        # node: one line per call in node.asked; what it answers is set per test.
        self.asked = os.path.join(self.tmp, "node.asked")
        self.node = os.path.join(self.bin, "node")
        with open(self.node, "w") as f:
            f.write(f'''#!/bin/sh
case "$1" in -e) exit 0 ;; --version) echo v20.11.0; exit 0 ;; esac
echo "$*" >> "{self.asked}"
case "$2" in
  --install) echo "Starts at login: /somewhere/com.pre.host-bridge.plist"; echo "Started." ;;
  --status)  if [ "$3" = "--json" ]; then
               if [ "${{FAKE_ATTACHED:-1}}" = "1" ]; then echo '{{"connected":true,"desktop":{{"where":"host","label":"macOS 15.5","computer":"elements"}}}}'; exit 0; fi
               echo '{{"connected":false,"desktop":null}}'; exit 1
             fi
             echo "  Helper:           not running"; exit 1 ;;
  --check)   if [ "${{FAKE_READY:-1}}" = "1" ]; then echo "Ready: a PRE server with this bridge's token can see and operate this desktop."; exit 0; fi
             echo "  Accessibility:      NOT allowed"; echo "To do:"; echo "  - Accessibility — System Settings → Privacy & Security → Accessibility"; exit 1 ;;
esac
exit 0
''')
        os.chmod(self.node, 0o755)

        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/api/health" else 404)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"ok")

            def log_message(self, *a):
                pass

        self.harness = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Health)
        self.port = self.harness.server_address[1]
        threading.Thread(target=self.harness.serve_forever, daemon=True).start()
        self.addCleanup(self.harness.server_close)
        self.addCleanup(self.harness.shutdown)
        self.token = os.path.join(self.cls, "data", "pre", "host-bridge-token")
        self.helper = os.path.join(self.cls, ".build", "web", "pre-host-bridge.js")

    def install(self, *args, **env):
        full = {
            "PATH": self.bin + os.pathsep + os.environ["PATH"], "HOME": self.tmp,
            "PRE_SRC": os.path.join(self.tmp, "pre"), "MODEL_DIR": os.path.join(self.tmp, "models"),
            "PRE_WEB_PORT": str(self.port), "AMBIENT_PORT": "1", "HOLON_PROBE_TIMEOUT": "1",
            "HOLON_OLLAMA_PORT": DEAD_PORT, "HOLON_LMSTUDIO_PORT": DEAD_PORT, "HOLON_LLAMACPP_PORT": DEAD_PORT,
            "HOLON_HOST_NODE": self.node, "HOLON_DESKTOP_WAIT": "1", **MAC, **env,
        }
        r = subprocess.run([BASH, os.path.join(self.cls, "install.sh"), "--no-voice", *args],
                           capture_output=True, text=True, env=full, stdin=subprocess.DEVNULL, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def asked_of_node(self):
        try:
            with open(self.asked) as f:
                return f.read().splitlines()
        except FileNotFoundError:
            return []

    def env_file(self):
        with open(os.path.join(self.cls, ".build", ".env")) as f:
            return f.read()

    def test_default_pre_is_pinned_even_beside_a_private_checkout(self):
        from pathlib import Path
        # Redirect Git in this process only. The sibling ~/pre is intentionally
        # present, but only PRE_SRC should select it.
        remote = Path(self.tmp) / "official PRE"
        web = remote / "web"
        web.mkdir(parents=True)
        (web / "server.js").write_text("// public")
        (web / "package.json").write_text("{}")
        (web / "node_modules").mkdir()
        (web / "node_modules/private").write_text("must stay out")
        def git(*args):
            return subprocess.check_output(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                                            "-c", "commit.gpgsign=false", *args], cwd=remote, text=True).strip()
        git("init", "-q")
        git("add", ".")
        git("commit", "-qm", "tested")
        revision = git("rev-parse", "HEAD")
        (Path(self.cls) / "PRE_REVISION").write_text(revision + "\n")
        (web / "server.js").write_text("// untested future commit")
        git("commit", "-qam", "newer")
        url = "https://github.com/sunkencity999/pre.git"
        options = dict(PRE_SRC="", GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0=f"url.{remote.as_uri()}.insteadOf",
                       GIT_CONFIG_VALUE_0=url, GIT_TERMINAL_PROMPT="0")
        build = Path(self.cls) / ".build"
        (build / "web").mkdir(parents=True)
        (build / "web/server.js").write_text("working engine")
        code, out = self.install("--engine", "none", **options)
        self.assertNotEqual(code, 0, out)
        self.assertIn("Incompatible PRE revision", out)
        self.assertEqual((build / "web/server.js").read_text(), "working engine")
        self.assertFalse(list(build.glob("pre-stage.*")))
        self.assertFalse(list(build.glob("pre-src.*")))
        # The fixture above is deliberately too small for the real protocol.
        # Stand in for successful integration to exercise fetch and pinning.
        (Path(self.cls) / "integrate.py").write_text("import sys\nassert len(sys.argv) == 2\n")
        code, out = self.install("--engine", "none", **options)
        self.assertEqual(code, 0, out)
        build = Path(self.cls) / ".build"
        stamp = json.loads((build / "holon-build.json").read_text())
        self.assertEqual((stamp["pre_source"], stamp["pre_rev"]), ("git:" + url, revision))
        self.assertEqual((build / "web/server.js").read_text(), "// public")
        self.assertFalse((build / "web/node_modules").exists())
        self.assertFalse(list(build.glob("pre-src.*")))
        self.assertEqual((Path(self.tmp) / "pre/web/server.js").read_text(), "// stand-in\n")
        code, out = self.install("--engine", "none", PRE_REF="bad-ref", **options)
        self.assertNotEqual(code, 0)
        self.assertIn("Could not fetch PRE", out)
        self.assertEqual((build / "web/server.js").read_text(), "// public")
        self.assertFalse(list(build.glob("pre-src.*")))

    def test_desktop_makes_a_token_starts_the_helper_and_says_what_the_deck_now_has(self):
        code, out = self.install("--desktop")
        self.assertEqual(code, 0, out)
        # One token, in the folder the container sees as ~/.pre, for its owner's eyes only.
        with open(self.token) as f:
            token = f.read()
        self.assertRegex(token, r"^[0-9a-f]{64}$")
        self.assertEqual(os.stat(self.token).st_mode & 0o777, 0o600)
        # It is never printed and never an argument: the helper is told where it is.
        asked = self.asked_of_node()
        self.assertNotIn(token, out)
        self.assertNotIn(token, "\n".join(asked))
        self.assertNotIn(token, self.env_file())
        self.assertIn(f"{self.helper} --install --url http://127.0.0.1:{self.port} --token-file {self.token}", asked)
        self.assertIn("HOLON_DESKTOP=on", self.env_file())
        self.assertIn("│ desktop:  this computer's (macOS 15.5)", out)
        self.assertIn("✓ the agent can see it and operate it", out)
        self.assertIn("holon desktop", out)
        self.assertNotIn("one more step", out)

    def test_a_reinstall_keeps_the_desktop_and_its_token_and_restarts_the_helper_on_the_new_code(self):
        self.assertEqual(self.install("--desktop")[0], 0)
        with open(self.token) as f:
            token = f.read()
        os.remove(self.asked)
        code, out = self.install()                       # no flag: as the last install left it
        self.assertEqual(code, 0, out)
        with open(self.token) as f:
            self.assertEqual(f.read(), token)
        asked = self.asked_of_node()
        # Asked to leave before its files are replaced; started again after.
        self.assertEqual(asked[0], f"{self.helper} --stop")
        self.assertTrue(any(" --install " in line for line in asked[1:]), asked)
        self.assertIn("HOLON_DESKTOP=on", self.env_file())

    def test_no_desktop_takes_it_back(self):
        self.assertEqual(self.install("--desktop")[0], 0)
        os.remove(self.asked)
        code, out = self.install("--no-desktop")
        self.assertEqual(code, 0, out)
        self.assertFalse(os.path.exists(self.token))
        self.assertIn(f"{self.helper} --uninstall", self.asked_of_node())
        self.assertFalse(any(" --install " in line for line in self.asked_of_node()))
        self.assertIn("HOLON_DESKTOP=off", self.env_file())
        self.assertIn("│ desktop:  not shared", out)

    # ── the icon ──

    def app_installer(self, code=0, says=""):
        """A stand-in for app/install-app.sh in this repo of our own: writes
        down what it was asked, and with what."""
        log = os.path.join(self.tmp, "app.asked")
        path = os.path.join(self.tmp, "repo", "app", "install-app.sh")
        os.makedirs(os.path.dirname(path))
        with open(path, "w") as f:
            f.write(f'#!/bin/sh\necho "$* :: class=$HOLON_CLASS_DIR port=$AMBIENT_PORT" >> "{log}"\n'
                    f'[ -z "{says}" ] || echo "{says}" >&2\nexit {code}\n')
        os.chmod(path, 0o755)
        return log

    def test_the_icon_is_put_among_this_machines_apps_once_the_deck_is_up(self):
        log = self.app_installer()
        code, out = self.install()
        self.assertEqual(code, 0, out)
        with open(log) as f:
            self.assertEqual(f.read().splitlines(), [f"--quiet :: class={self.cls} port=1"])
        self.assertIn("│           or its icon: Holon, among this machine's apps", out)
        # Refused: the one that is there is taken away, and nothing is said of an icon.
        code, out = self.install("--no-app")
        self.assertEqual(code, 0, out)
        with open(log) as f:
            self.assertEqual(f.read().splitlines()[-1].split(" :: ")[0], "--remove --quiet")
        self.assertNotIn("its icon", out)

    def test_an_icon_that_cannot_be_placed_is_said_and_is_not_the_decks_failure(self):
        self.app_installer(code=1, says="[holon] app: cannot create /somewhere/Applications")
        code, out = self.install()
        self.assertEqual(code, 0, out)
        self.assertIn("✗ its icon could not be put among this machine's apps", out)
        self.assertIn("cannot create /somewhere/Applications", out)   # its own words
        self.assertIn("holon app", out)                               # and how to try again

    def test_a_copy_of_holon_without_the_app_folder_installs_as_before(self):
        code, out = self.install()                                    # this repo of our own has no app/
        self.assertEqual(code, 0, out)
        self.assertNotIn("icon", out)

    def test_without_the_option_nothing_of_the_desktop_is_touched(self):
        code, out = self.install()
        self.assertEqual(code, 0, out)
        self.assertFalse(os.path.exists(self.token))
        self.assertEqual(self.asked_of_node(), [])
        self.assertIn("HOLON_DESKTOP=off", self.env_file())
        self.assertIn("re-run with --desktop", out)

    def test_a_helper_that_does_not_attach_is_reported_with_its_own_words_and_the_deck_still_stands(self):
        code, out = self.install("--desktop", FAKE_ATTACHED="0", FAKE_READY="0")
        self.assertEqual(code, 0, out)
        self.assertIn("│ desktop:  ✗ the helper on this machine is not attached yet", out)
        self.assertIn("the deck does not see it yet", out)
        self.assertIn("Helper:           not running", out)          # the helper's --status
        self.assertIn("host-bridge.log", out)
        self.assertIn("holon desktop", out)

    def test_a_shared_desktop_this_machine_still_holds_back_says_what_is_left_to_do(self):
        # A Mac that has not yet allowed the helper: attached, and not ready.
        code, out = self.install("--desktop", FAKE_READY="0")
        self.assertEqual(code, 0, out)
        self.assertIn("│ desktop:  this computer's (macOS 15.5)", out)
        self.assertIn("✗ shared, but this machine still holds part of it back", out)
        self.assertIn("one more step is needed on this machine", out)
        self.assertIn("Privacy & Security → Accessibility", out)     # the helper's --check

    def test_without_node_the_deck_comes_up_and_says_how_to_get_the_desktop(self):
        code, out = self.install("--desktop", HOLON_HOST_NODE="")
        self.assertEqual(code, 0, out)
        self.assertFalse(os.path.exists(self.token))
        self.assertIn("│ desktop:  not shared — Node.js is not on this machine", out)
        self.assertIn("brew install node", out)
        self.assertIn("holon install --desktop", out)
        self.assertIn("HOLON_DESKTOP=blocked", self.env_file())

    def test_under_wsl_the_token_is_made_and_the_windows_side_steps_are_printed(self):
        code, out = self.install("--desktop", **{**LINUX_PC, "HOLON_HOST_OS": "WSL"})
        self.assertEqual(code, 0, out)
        self.assertTrue(os.path.exists(self.token))
        self.assertEqual(self.asked_of_node(), [])                   # nothing is started inside WSL
        self.assertIn("on the Windows side", out)
        self.assertIn("--install --url http://127.0.0.1:%d --token-file" % self.port, out)
        self.assertIn("has not been tried on a real Windows machine", out)


class Compose(unittest.TestCase):
    """The compose files as the installer combines them: each combination must
    parse, and each must mean what the installer thinks it means."""

    def render(self, files, profiles="ambient,voice,mouth,mind", env=None):
        full = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/"),
                "COMPOSE_FILE": ":".join(os.path.join(CLASS, f) for f in files),
                "COMPOSE_PROFILES": profiles}
        full.update(env or {})
        tmp = tempfile.mkdtemp(prefix="holon-compose-")
        try:
            r = subprocess.run(["docker", "compose", "--project-directory", tmp, "config", "--format", "json"],
                               capture_output=True, text=True, env=full, timeout=60)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)["services"]

    def test_the_default_deck_publishes_only_on_loopback(self):
        svc = self.render(["compose.yaml"])
        for name in ("harness", "ambient"):
            for port in svc[name]["ports"]:
                self.assertEqual(port["host_ip"], "127.0.0.1", name)
        self.assertNotIn("ports", svc["voice"])        # the ears are reachable only from the deck
        self.assertNotIn("ports", svc["mind"])
        self.assertEqual(svc["harness"]["build"]["target"], "deck")
        self.assertEqual(svc["harness"]["image"], svc["ambient"]["image"])
        self.assertNotIn("build", svc["ambient"])
        self.assertEqual(svc["voice"]["build"]["target"], "ears")
        self.assertEqual(svc["ambient"]["environment"]["HOLON_STT_URL"], "")   # no ears unless installed
        self.assertNotIn("ports", svc["mouth"])        # the mouth is reachable only from the deck
        self.assertEqual(svc["mouth"]["build"]["target"], "mouth")
        self.assertEqual(svc["ambient"]["environment"]["HOLON_TTS_URL"], "")   # no mouth unless installed
        self.assertNotIn("HOLON_TTS_URL", svc["harness"]["environment"])
        self.assertEqual(svc["ambient"]["environment"]["HOLON_INTERNAL_HOST"], "ambient")
        self.assertNotIn("HOLON_STT_URL", svc["harness"]["environment"])

    def test_on_the_host_network_nothing_listens_beyond_loopback(self):
        svc = self.render(["compose.yaml", "compose.host.yaml"])
        custom = self.render(["compose.yaml", "compose.host.yaml"], env={"AMBIENT_PORT": "17750"})
        self.assertEqual(custom["harness"]["environment"]["AMBIENT_PORT"], "17750")
        for name in ("harness", "ambient"):
            self.assertEqual(svc[name]["network_mode"], "host")
            self.assertFalse(svc[name].get("ports"), name)       # a port mapping here is an error
        self.assertEqual(svc["harness"]["environment"]["PRE_BIND"], "127.0.0.1")
        self.assertEqual(svc["ambient"]["environment"]["AMBIENT_BIND"], "127.0.0.1")
        self.assertEqual(svc["ambient"]["environment"]["AMBIENT_HARNESS"], "http://127.0.0.1:7749")
        for name in ("voice", "mind"):
            self.assertEqual([p["host_ip"] for p in svc[name]["ports"]], ["127.0.0.1"], name)

    def test_one_more_address_keeps_loopback_published(self):
        svc = self.render(["compose.yaml", "compose.bind.yaml"], env={"HOLON_BIND_ALSO": "10.0.0.2"})
        self.assertEqual(sorted(p["host_ip"] for p in svc["harness"]["ports"]), ["10.0.0.2", "127.0.0.1"])
        self.assertEqual([p["host_ip"] for p in svc["ambient"]["ports"]], ["127.0.0.1"])    # the dashboard never

    def test_lan_on_the_host_network_binds_the_harness_only(self):
        svc = self.render(["compose.yaml", "compose.host.yaml"], env={"HOLON_BIND": "0.0.0.0"})
        self.assertEqual(svc["harness"]["environment"]["PRE_BIND"], "0.0.0.0")
        self.assertEqual(svc["ambient"]["environment"]["AMBIENT_BIND"], "127.0.0.1")   # the dashboard never

    def test_the_mind_tier_keeps_its_whole_context_for_one_conversation(self):
        # Left to itself llama-server opens four slots and gives each a
        # quarter of -c: a deck that asked for 16384 measured 4096.
        cmd = self.render(["compose.yaml"], env={"MIND_CTX": "16384"})["mind"]["command"]
        self.assertEqual(cmd[cmd.index("-c") + 1], "16384")
        self.assertEqual(cmd[cmd.index("--parallel") + 1], "1")

    def test_gpu_files_touch_only_the_mind_tier(self):
        base = self.render(["compose.yaml"])
        cuda = self.render(["compose.yaml", "compose.cuda.yaml"])
        dev = cuda["mind"]["deploy"]["resources"]["reservations"]["devices"][0]
        self.assertEqual((dev["driver"], dev["capabilities"]), ("nvidia", ["gpu"]))
        vulkan = self.render(["compose.yaml", "compose.host.yaml", "compose.vulkan.yaml"])
        self.assertTrue(any("/dev/dri" in str(d) for d in vulkan["mind"]["devices"]))
        for other in (cuda, vulkan):
            self.assertEqual(other["voice"].get("deploy"), base["voice"].get("deploy"))
            self.assertNotIn("devices", other["harness"])


class Scripts(unittest.TestCase):
    SCRIPTS = [os.path.join(CLASS, "install.sh"), os.path.join(CLASS, "entrypoint.sh"),
               os.path.join(CLASS, "desktop-deps.sh"),
               os.path.join(ROOT, "image", "build.sh")]

    def test_scripts_parse_under_the_oldest_bash_we_support(self):
        for script in self.SCRIPTS:
            r = subprocess.run([BASH, "-n", script], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{script}: {r.stderr}")

    def test_no_bash_4_only_syntax_in_the_installer(self):
        # ${var,,} and friends abort bash 3.2 with "bad substitution".
        with open(os.path.join(CLASS, "install.sh")) as f:
            src = f.read()
        for needle in (",,}", "^^}", "declare -A", "mapfile", "readarray", "&>>"):
            self.assertNotIn(needle, src)

    @unittest.skipUnless(shutil.which("shellcheck"), "shellcheck not installed")
    def test_shellcheck_is_clean(self):
        r = subprocess.run(["shellcheck", "-S", "warning", *self.SCRIPTS], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout)


class MindProbe(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="holon-probe-")
        self.engine = None
        self.pre = None

    def tearDown(self):
        if self.engine:
            self.engine.stop()
        if self.pre:
            self.pre.stop()
        shutil.rmtree(self.home, ignore_errors=True)

    def run_probe(self, action, **env):
        full = {"PATH": os.environ["PATH"], "HOME": self.home, "MIND_WAIT": "0"}
        full.update(env)
        r = subprocess.run([sys.executable, os.path.join(CLASS, "mind_probe.py"), action],
                           capture_output=True, text=True, env=full, timeout=60)
        try:
            with open(os.path.join(self.home, ".pre", "holon-deck.json")) as f:
                identity = json.load(f)
        except OSError:
            identity = None
        return r, identity

    def context(self):
        try:
            with open(os.path.join(self.home, ".pre", "context")) as f:
                return f.read().strip()
        except OSError:
            return None

    def test_a_served_model_is_recognised_and_its_real_context_recorded(self):
        self.engine = FakeEngine(models=("the-mind", "other"), quirk_200=True, loaded={"the-mind": 163328})
        r, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1",
                                     MODEL_NAME="the-mind", ENGINE_NAME="lmstudio")
        mind = identity["mind"]
        self.assertTrue(mind["reachable"] and mind["served"])
        self.assertEqual(mind["context"], 163328)
        self.assertEqual(self.context(), "163328")   # what PRE will budget against
        self.assertIn("this deck carries the-mind", r.stdout)

    def test_large_loaded_window_survives_boot(self):
        self.engine = FakeEngine(models=("local",), loaded={"local": 301251})
        _, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="local")
        self.assertEqual(identity["mind"]["context"], 301251)
        self.assertEqual(self.context(), "301251")

    def test_v1_probe_reads_the_instance_and_ignores_the_training_maximum(self):
        import runpy
        probe = runpy.run_path(os.path.join(CLASS, "mind_probe.py"))["loaded_models"]
        def reply(url, timeout):
            if "/api/v0/" in url:
                raise OSError()
            return {"models": [{"key": "local", "max_context_length": 1048576,
                                "loaded_instances": [{"id": "custom", "config": {"context_length": 301251}}]}]}
        probe.__globals__["get_json"] = reply
        self.assertEqual(probe("http://localhost/v1"), {"local": 301251, "custom": 301251})

    def test_a_placeholder_model_id_is_caught_at_boot(self):
        self.engine = FakeEngine(models=("the-mind",), quirk_200=True)
        r, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="holon")
        self.assertTrue(identity["mind"]["reachable"])
        self.assertFalse(identity["mind"]["served"])
        self.assertIn('serves no model called "holon"', r.stderr)
        self.assertIsNone(self.context())

    def test_an_unreachable_mind_is_recorded_as_such(self):
        r, identity = self.run_probe("probe", MIND_URL=f"http://127.0.0.1:{DEAD_PORT}/v1", MODEL_NAME="x")
        self.assertFalse(identity["mind"]["reachable"])
        self.assertIn("not reachable from inside this container", r.stderr)

    def router(self):
        try:
            with open(os.path.join(self.home, ".pre", "router.json")) as f:
                return json.load(f)
        except OSError:
            return None

    def test_every_turn_is_kept_on_the_wired_mind(self):
        # PRE's router sends short messages to a fast tier that always calls
        # one fixed Ollama model. A deck wired to anything else answered a
        # new session's "hello" with nothing at all.
        self.engine = FakeEngine(models=("the-mind",), quirk_200=True)
        _, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="the-mind")
        self.assertIs(self.router()["enabled"], False)
        self.assertIn("holon", self.router())
        self.assertEqual(identity["mind"]["router"], "off")

    def test_a_router_file_that_is_already_there_is_the_persons_own(self):
        self.engine = FakeEngine(models=("the-mind",), quirk_200=True)
        os.makedirs(os.path.join(self.home, ".pre"))
        theirs = {"enabled": True, "fast_model": "my-small-model"}
        with open(os.path.join(self.home, ".pre", "router.json"), "w") as f:
            json.dump(theirs, f)
        r, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="the-mind")
        self.assertEqual(self.router(), theirs)
        self.assertEqual(identity["mind"]["router"], "on")
        self.assertIn("PRE's router is on", r.stderr)

    def test_a_deck_with_no_mind_wired_keeps_pres_defaults(self):
        self.run_probe("probe")
        self.assertIsNone(self.router())

    def test_auto_floats_with_whatever_the_engine_has_loaded(self):
        self.engine = FakeEngine(models=("cold", "warm"), loaded={"warm": 8192})
        _, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="auto")
        self.assertEqual(identity["mind"]["model"], "warm")
        self.assertTrue(identity["mind"]["served"])

    def test_the_body_the_installer_measured_is_part_of_the_identity(self):
        _, identity = self.run_probe("probe", HOLON_BODY="os=linux,arch=arm64,ram_gb=8,cores=4,class=thin,net=host")
        self.assertEqual(identity["body"], {"os": "linux", "arch": "arm64", "ram_gb": 8, "cores": 4,
                                            "class": "thin", "net": "host"})
        _, identity = self.run_probe("probe")
        self.assertIsNone(identity["body"])

    def test_no_mind_configured_is_a_valid_identity(self):
        _, identity = self.run_probe("probe")
        self.assertIsNone(identity["mind"])
        self.assertEqual(identity["deck"]["class"], "deck-container")

    def test_wire_points_the_harness_at_the_mind_and_records_it(self):
        self.engine = FakeEngine(models=("the-mind",))
        self.pre = FakePRE()
        env = dict(MIND_URL=self.engine.url + "/v1", MODEL_NAME="the-mind", PRE_WEB_PORT=str(self.pre.port))
        self.run_probe("probe", **env)
        r, identity = self.run_probe("wire", **env)
        self.assertEqual(self.pre.posted, [{"base_url": self.engine.url + "/v1", "model": "the-mind",
                                            "api_key": "local"}])
        self.assertTrue(identity["mind"]["wired"])
        with open(os.path.join(self.home, ".pre", "holon-deck.json")) as f:
            raw = f.read()
        for needle in ('"reachable": true', '"served": true', '"wired": true'):
            self.assertIn(needle, raw)   # install.sh greps for exactly these


class Dashboard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="holon-ambient-")
        cls.pre = FakePRE(model="dash-mind")
        with open(os.path.join(cls.tmp, "token"), "w") as f:
            f.write("tok123\n")
        with open(os.path.join(cls.tmp, "identity.json"), "w") as f:
            json.dump({"deck": {"class": "deck-container"},
                       "mind": {"model": "boot-mind", "reachable": True}}, f)
        os.environ.update(AMBIENT_PRE_PORT=str(cls.pre.port),
                          AMBIENT_HARNESS=f"http://127.0.0.1:{cls.pre.port}",
                          HOLON_TOKEN_FILE=os.path.join(cls.tmp, "token"),
                          HOLON_IDENTITY_FILE=os.path.join(cls.tmp, "identity.json"))
        sys.path.insert(0, os.path.join(CLASS, "ambient"))
        import server
        cls.httpd = server.serve(0, "127.0.0.1")
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.pre.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path, host=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                                     headers={"Host": host} if host else {})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers), resp.read().decode()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, dict(e.headers), e.read().decode()

    def test_interactive_view_is_bound_to_one_html_snapshot_and_isolated(self):
        import server
        base = f"http://127.0.0.1:{self.port}"
        def ticket(name, origin=base):
            req = urllib.request.Request(base + "/interactive", data=json.dumps(name).encode(),
                                         headers={"Origin": origin, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                return json.load(resp)["src"]
        with tempfile.TemporaryDirectory() as tmp, unittest.mock.patch.object(server, "ARTIFACTS", Path(tmp).resolve()):
            page = Path(tmp) / "kit.html"
            page.write_text("<button>Sort</button>")
            src = ticket("/artifacts/kit.html")
            status, headers, body = self.get(src)
            self.assertEqual((status,body), (200,page.read_text()))
            self.assertIn("sandbox allow-scripts", headers["Content-Security-Policy"])
            self.assertNotIn("allow-same-origin", headers["Content-Security-Policy"])
            self.assertIn("connect-src 'none'", headers["Content-Security-Policy"])
            self.assertIn("microphone=()", headers["Permissions-Policy"])
            self.assertEqual(self.get(src.replace("kit.html","else.html"))[0],404)
            with self.assertRaises(urllib.error.HTTPError) as exc:
                ticket("/artifacts/kit.html","https://foreign.example")
            self.assertEqual(exc.exception.code,403)
            page.write_text("changed")
            self.assertEqual(self.get(src)[0],404)
            page.write_bytes(b"x" * (server._VIEW_LIMIT+1))
            for bad in ["/artifacts/kit.html","/artifacts/../kit.html","/artifacts/token","/artifacts/a.svg",{}]:
                with self.assertRaises(urllib.error.HTTPError) as exc:
                    ticket(bad)
                self.assertEqual(exc.exception.code,404)

    def test_gallery_is_data_and_only_verified_media_can_be_loaded(self):
        import server
        base = f"http://127.0.0.1:{self.port}"
        def manifest(names, origin=base):
            req = urllib.request.Request(base + "/media", data=json.dumps(names).encode(),
                                         headers={"Origin": origin, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                return json.load(resp)
        with tempfile.TemporaryDirectory() as tmp, unittest.mock.patch.object(server, "ARTIFACTS", Path(tmp).resolve()):
            path = Path(tmp)
            path.joinpath("show.html").write_text(
                '<script>throw 1</script><iframe src="https://untrusted.example/a.mp4"></iframe>'
                '<iframe src="https://www.youtube-nocookie.com/embed/abcD123_4-z"></iframe>'
                '<img alt="Octopus" src="/artifacts/photo.jpg"><img src="/artifacts/error.jpg">'
                '<img src="/artifacts/missing.jpg"><img src="/artifacts/linked.jpg">')
            photo = path / "photo.jpg"
            photo.write_bytes(b"\xff\xd8\xffphoto")
            (path / "error.jpg").write_text("<html>rate limited</html>")
            (path / "linked.jpg").symlink_to(photo)
            items = manifest(["/artifacts/show.html", "/artifacts/../photo.jpg", "/etc/passwd"])
            self.assertEqual(len(items), 2)
            self.assertIn("youtube-nocookie", items[0]["url"])
            ticket = items[1]["local"]
            self.assertEqual(items[1]["title"], "Octopus")
            self.assertEqual(self.get(ticket.replace("photo", "error"))[0], 404)
            self.assertEqual(self.get(server._media_ticket("/artifacts/show.html"))[0], 404)
            req = urllib.request.Request(base + ticket, headers={"Range": "bytes=3-6"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual((resp.status, resp.headers["Content-Type"], resp.read()), (206, "image/jpeg", b"phot"))
            with self.assertRaises(urllib.error.HTTPError) as denied:
                manifest(["/artifacts/show.html"], "https://foreign.example")
            self.assertEqual(denied.exception.code, 403)
            denied.exception.close()
            photo.write_text("<script>alert(1)</script>")
            self.assertEqual(self.get(ticket)[0], 404)

    def test_page_carries_its_connection_and_a_strict_policy(self):
        status, headers, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn(f'"ws": "ws://127.0.0.1:{self.pre.port}/?token=tok123"', body)
        # the way to the harness's own page; the token in the fragment, which no server is sent
        self.assertIn(f'"pre": {{"page": "http://127.0.0.1:{self.pre.port}/#token=tok123", '
                      f'"connections": "http://127.0.0.1:{self.pre.port}/?open=connections&holonLook=yako#token=tok123"}}', body)
        self.assertNotIn("HOLON_CONFIG", body)
        self.assertNotIn("__NONCE__", body)
        csp = headers["Content-Security-Policy"]
        self.assertIn("frame-ancestors 'none'", csp)      # approve buttons cannot be framed
        self.assertIn("default-src 'none'", csp)          # the page fetches nothing a model names
        self.assertIn("script-src 'nonce-", csp)
        self.assertNotIn("unsafe-inline'; style", csp.split("script-src")[1].split(";")[0])

    def test_a_foreign_host_header_is_refused(self):
        # DNS rebinding: evil.example resolves to 127.0.0.1 and asks for the page.
        status, _, body = self.get("/", host="evil.example:7750")
        self.assertEqual(status, 403)
        self.assertNotIn("tok123", body)
        status, _, _ = self.get("/identity", host="evil.example")
        self.assertEqual(status, 403)

    def test_localhost_is_answered(self):
        self.assertEqual(self.get("/", host=f"localhost:{self.port}")[0], 200)

    def test_service_name_only_exposes_boolean_voice_status_in_compose(self):
        import server
        host = "ambient:7750"
        with unittest.mock.patch.dict(os.environ, HOLON_INTERNAL_HOST=""):
            self.assertEqual(self.get("/voice", host=host)[0], 403)
        with unittest.mock.patch.dict(os.environ, HOLON_INTERNAL_HOST="ambient"):
            for path in ("/", "/settings", "/desktop", "/identity", "/voice?extra"):
                self.assertEqual(self.get(path, host=host)[0], 403)
            self.assertEqual(self.call("POST", "/transcribe", b"", {"Host":host})[0], 403)
            self.assertEqual(self.call("PUT", "/settings", b"{}", {"Host":host})[0], 403)
            with unittest.mock.patch.object(server, "STT_URL", ""):
                self.assertEqual(json.loads(self.get("/voice", host=host)[2]),
                                 {"available": False, "configured": False})
            with unittest.mock.patch.object(server, "STT_URL", "http://voice:8080/inference"), \
                 unittest.mock.patch.object(server, "voice_status", return_value={"available": True, "name": "private"}):
                self.assertEqual(json.loads(self.get("/voice", host=host)[2]),
                                 {"available": True, "configured": True})

    def test_identity_reports_what_the_harness_is_wired_to_now(self):
        status, _, body = self.get("/identity")
        data = json.loads(body)
        self.assertEqual(data["live"]["model"], "dash-mind")     # live, from the harness
        self.assertEqual(data["mind"]["model"], "boot-mind")     # measured at boot
        self.assertEqual(data["deck"]["class"], "deck-container")

    def test_unknown_paths_are_not_the_page(self):
        self.assertEqual(self.get("/favicon.ico")[0], 404)

    # The deck's icon, for the browser tab and for the window a Chromium-family
    # browser gives the deck: served by the page's own server, and nothing else is.
    def test_the_page_carries_the_decks_icon(self):
        status, headers, body = self.get("/")
        self.assertIn('<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">', body)
        self.assertIn('<link rel="icon" type="image/png" sizes="256x256" href="/icon-256.png">', body)
        self.assertIn("img-src 'self'", headers["Content-Security-Policy"])
        for size in (32, 256):
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/icon-{size}.png", timeout=5) as resp:
                self.assertEqual((resp.status, resp.headers["Content-Type"]), (200, "image/png"))
                self.assertIn("max-age", resp.headers["Cache-Control"])
                got = resp.read()
            with open(os.path.join(ROOT, "app", "icons", f"holon-{size}.png"), "rb") as f:
                self.assertEqual(got, f.read(), f"the page's {size} px icon is not the app's")
        for path in ("/icon-64.png", "/icons/holon-32.png", "/icon-32.png/../server.py", "/icons/../server.py", "/server.py"):
            self.assertEqual(self.get(path)[0], 404, path)

    # ── the talk key's settings ──

    def call(self, method, path, body=None, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=body, method=method,
                                     headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode() or "null")
        except urllib.error.HTTPError as e:
            with e:
                raw = e.read().decode()
                try:
                    return e.code, json.loads(raw)
                except ValueError:
                    return e.code, raw

    def put_settings(self, obj, **headers):
        body = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        return self.call("PUT", "/settings", body, {"Content-Type": "application/json", **headers})

    def fresh_settings(self):
        import server
        server.SETTINGS_PATH = os.path.join(tempfile.mkdtemp(prefix="set-", dir=self.tmp), "deck", "settings.json")
        return server

    def test_the_talk_key_defaults_to_ctrl_space_and_ships_on_release(self):
        self.fresh_settings()
        status, s = self.call("GET", "/settings")
        self.assertEqual(status, 200)
        self.assertEqual(s["ptt"], {"code": "Space", "ctrl": True, "alt": False, "shift": False, "meta": False})
        self.assertEqual(s["ptt_release"], "send")
        self.assertIs(s["ptt_chosen"], False)                                      # nobody chose it: it is the deck's
        self.assertIn('"settings": {"ptt": {"code": "Space"', self.get("/")[2])   # the page is born knowing
        self.assertIn('"ptt_chosen": false', self.get("/")[2])

    def test_a_chosen_key_is_kept_by_the_deck_not_the_browser(self):
        server = self.fresh_settings()
        for binding in ({"code": "F13"},                                             # a hardware button's key
                        {"code": "KeyT", "ctrl": True, "shift": True},               # a combination
                        {"code": "AltRight"}):                                       # a modifier on its own
            status, saved = self.put_settings({"ptt": binding})
            self.assertEqual(status, 200, saved)
            self.assertEqual(saved["ptt"]["code"], binding["code"])
            self.assertEqual(self.call("GET", "/settings")[1]["ptt"], saved["ptt"])
        with open(server.SETTINGS_PATH) as f:
            self.assertEqual(json.load(f)["ptt"]["code"], "AltRight")

    # macOS keeps Ctrl+Space for itself, so the page on a Mac holds another key
    # while the deck's is nobody's choice. The deck has to know which it is.
    def test_the_deck_knows_whether_anybody_chose_the_talk_key(self):
        server = self.fresh_settings()
        def stored():
            with open(server.SETTINGS_PATH) as f:
                return json.load(f)
        usual = {"code": "Space", "ctrl": True, "alt": False, "shift": False, "meta": False}
        # a change to something else writes no key down
        self.assertIs(self.put_settings({"ptt_release": "fill"})[1]["ptt_chosen"], False)
        self.assertNotIn("ptt", stored())
        self.assertNotIn("ptt_chosen", stored())
        # choosing one does, and says it was chosen — even when it is the usual key
        status, saved = self.put_settings({"ptt": usual})
        self.assertEqual((status, saved["ptt"], saved["ptt_chosen"]), (200, usual, True))
        self.assertEqual((stored()["ptt"], stored()["ptt_chosen"]), (usual, True))
        self.assertIs(self.call("GET", "/settings")[1]["ptt_chosen"], True)
        self.assertIs(self.put_settings({"ptt_release": "send"})[1]["ptt_chosen"], True)   # another change leaves it
        # the choice can be given back
        status, saved = self.put_settings({"ptt": None})
        self.assertEqual((status, saved["ptt"], saved["ptt_chosen"]), (200, usual, False))
        self.assertNotIn("ptt", stored())
        # and it is never taken on a page's word alone
        self.assertIs(self.put_settings({"ptt_chosen": True})[1]["ptt_chosen"], False)
        self.assertIs(self.put_settings({"ptt": {"code": "F9"}, "ptt_chosen": False})[1]["ptt_chosen"], True)

    def test_a_deck_from_before_reads_ctrl_space_as_nobodys_choice(self):
        server = self.fresh_settings()
        os.makedirs(os.path.dirname(server.SETTINGS_PATH))
        # Decks used to write the default down with every other change.
        with open(server.SETTINGS_PATH, "w") as f:
            json.dump({"ptt": {"code": "Space", "ctrl": True, "alt": False, "shift": False, "meta": False},
                       "ptt_release": "fill", "theme": "plain"}, f)
        got = self.call("GET", "/settings")[1]
        self.assertEqual((got["ptt"]["code"], got["ptt_chosen"], got["ptt_release"]), ("Space", False, "fill"))
        with open(server.SETTINGS_PATH, "w") as f:
            json.dump({"ptt": {"code": "F9", "ctrl": False, "alt": False, "shift": False, "meta": False}}, f)
        got = self.call("GET", "/settings")[1]
        self.assertEqual((got["ptt"]["code"], got["ptt_chosen"]), ("F9", True))               # any other key was chosen

    def test_one_setting_changes_without_disturbing_the_other(self):
        self.fresh_settings()
        self.put_settings({"ptt": {"code": "F9"}})
        status, saved = self.put_settings({"ptt_release": "fill"})
        self.assertEqual((status, saved["ptt"]["code"], saved["ptt_release"]), (200, "F9", "fill"))

    def test_keys_the_page_needs_and_nonsense_are_refused(self):
        self.fresh_settings()
        for bad in ({"ptt": {"code": "Enter"}},                      # bare Enter sends a message
                    {"ptt": {"code": "Tab"}},
                    {"ptt": {"code": "<script>"}},
                    {"ptt": {"code": "x" * 80}},
                    {"ptt": {"code": "F13", "ctrl": "yes"}},
                    {"ptt": "F13"},
                    {"ptt_release": "broadcast"},
                    ["not", "an", "object"]):
            status, err = self.put_settings(bad)
            self.assertEqual(status, 400, bad)
            self.assertIn("error", err)
        self.assertEqual(self.put_settings({"ptt": {"code": "Enter", "ctrl": True}})[0], 200)   # with a modifier it is free
        self.assertEqual(self.put_settings(b"{not json")[0], 400)
        self.assertEqual(self.call("PUT", "/settings", b"{}", {"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.call("GET", "/settings")[1]["ptt"]["code"], "Enter")     # the refusals changed nothing

    def test_a_new_conversation_is_the_harnesss_to_start_and_the_deck_remembers_it(self):
        server = self.fresh_settings()
        self.assertEqual(self.call("GET", "/settings")[1]["session"], "web:general")
        status, s = self.put_settings({"session": "new"})
        self.assertEqual(status, 200, s)
        made = s["session"]
        self.assertRegex(made, r"^web:general-")       # named by the harness, as the button on its own page names one
        self.assertIn(made, self.pre.sessions)
        self.assertEqual(self.call("GET", "/settings")[1]["session"], made)
        with open(server.SETTINGS_PATH) as f:
            self.assertEqual(json.load(f)["session"], made)
        self.assertIn(f'"session": "{made}"', self.get("/")[2])     # the page is served into it
        # A name returns to that conversation; null to the deck's first, which is not written down.
        self.assertEqual(self.put_settings({"session": "web:general"})[1]["session"], "web:general")
        self.assertEqual(self.put_settings({"session": made})[1]["session"], made)
        status, s = self.put_settings({"session": None})
        self.assertEqual((status, s["session"]), (200, "web:general"))
        with open(server.SETTINGS_PATH) as f:
            self.assertNotIn("session", json.load(f))

    def test_a_harness_that_says_no_leaves_the_deck_in_its_conversation(self):
        server = self.fresh_settings()
        self.put_settings({"ptt_release": "fill"})

        class Busy(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers.get("Content-Length") or 0))
                self.send_response(503)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        busy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Busy)
        threading.Thread(target=busy.serve_forever, daemon=True).start()
        harness = server.HARNESS
        try:
            server.HARNESS = f"http://127.0.0.1:{busy.server_address[1]}"
            status, err = self.put_settings({"session": "new"})
            self.assertEqual(status, 502)
            self.assertIn("refused to start a conversation (HTTP 503)", err["error"])
            self.assertIn("this conversation goes on", err["error"])
            busy.shutdown()
            busy.server_close()
            status, err = self.put_settings({"session": "new"})    # and now nothing is there at all
            self.assertEqual(status, 502)
            self.assertIn("the harness did not answer", err["error"])
        finally:
            server.HARNESS = harness
        s = self.call("GET", "/settings")[1]
        self.assertEqual((s["session"], s["ptt_release"]), ("web:general", "fill"))

    def test_a_name_that_is_not_a_conversations_is_refused(self):
        self.fresh_settings()
        for bad in ("../../etc/passwd", "web:", ":general", "web general", "web:" + "x" * 80, "<script>:x", 7, ["web:general"]):
            status, err = self.put_settings({"session": bad})
            self.assertEqual(status, 400, bad)
            self.assertIn("not the name of a conversation", err["error"])
        self.assertEqual(self.call("GET", "/settings")[1]["session"], "web:general")

    def test_another_site_cannot_change_the_talk_key(self):
        self.fresh_settings()
        status, _ = self.put_settings({"ptt": {"code": "F1"}}, Origin="https://evil.example")
        self.assertEqual(status, 403)
        status, _ = self.put_settings({"ptt": {"code": "F1"}}, **{"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        status, _ = self.put_settings({"ptt": {"code": "F1"}}, Host="evil.example")
        self.assertEqual(status, 403)
        self.assertEqual(self.call("GET", "/settings")[1]["ptt"]["code"], "Space")
        ours = {"Origin": f"http://127.0.0.1:{self.port}", "Sec-Fetch-Site": "same-origin"}
        self.assertEqual(self.put_settings({"ptt": {"code": "F1"}}, **ours)[0], 200)

    def test_a_damaged_settings_file_is_not_a_broken_deck(self):
        server = self.fresh_settings()
        os.makedirs(os.path.dirname(server.SETTINGS_PATH))
        with open(server.SETTINGS_PATH, "w") as f:
            f.write('{"ptt": {"code": "<<<"}')
        self.assertEqual(self.call("GET", "/settings")[1]["ptt"]["code"], "Space")
        self.assertEqual(self.get("/")[0], 200)

    # ── looks ──

    def installed_wearing(self, look):
        """As if the installer had started this deck in a look."""
        self.addCleanup(os.environ.pop, "HOLON_THEME", None)
        os.environ["HOLON_THEME"] = look

    def test_a_deck_starts_in_the_look_it_ships(self):
        server = self.fresh_settings()
        os.environ.pop("HOLON_THEME", None)                               # nobody said anything
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "yako")
        status, _, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn('"theme": "yako"', body)
        self.assertIn('body[data-theme="yako"]', body)                    # dressed when it is served
        self.assertFalse(os.path.exists(server.SETTINGS_PATH))            # and nothing was written down for it
        # The page with nothing on can be tried from there, and chosen.
        self.assertIn('"theme": "plain"', self.get("/?theme=plain")[2])
        self.assertIn('"theme": "yako"', self.get("/")[2])
        self.assertEqual(self.put_settings({"theme": "plain"})[1]["theme"], "plain")
        self.assertIn('"theme": "plain"', self.get("/")[2])
        # A deck that does not carry that look starts plain: plain is always here.
        self.addCleanup(setattr, server, "THEME_DIR", server.THEME_DIR)
        os.unlink(server.SETTINGS_PATH)
        server.THEME_DIR = os.path.join(self.tmp, "no-looks-here")
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "plain")
        self.assertIn('"theme": "plain"', self.get("/")[2])

    def test_the_deck_has_a_plain_look_and_names_the_others(self):
        server = self.fresh_settings()
        self.installed_wearing("plain")
        self.assertEqual(list(server.themes())[0], "plain")
        self.assertEqual(server.themes()["yako"], "夜光 yakō")           # read from the stylesheet's first line
        status, headers, body = self.get("/")
        self.assertIn('"theme": "plain"', body)
        self.assertIn('{"name": "yako", "label": "\\u591c\\u5149 yak\\u014d"}', body)
        self.assertIn('<style id="theme"></style>', body)                # plain wears nothing
        self.assertNotIn("data-theme", body)
        self.assertNotIn("HOLON_THEME", body)

    def test_a_look_can_be_tried_without_being_kept(self):
        server = self.fresh_settings()
        self.installed_wearing("plain")
        status, headers, body = self.get("/?theme=yako")
        self.assertEqual(status, 200)
        self.assertIn('"theme": "yako"', body)
        self.assertIn('body[data-theme="yako"]', body)                    # the stylesheet, written into the page
        self.assertIn('document.body.dataset.theme = "yako"', body)       # and the script
        # The policy is the plain page's: one nonce, and the theme's script
        # runs under it; nothing is loaded by address.
        csp = headers["Content-Security-Policy"]
        nonce = csp.split("script-src 'nonce-")[1].split("'")[0]
        plain = self.get("/")[1]["Content-Security-Policy"]
        self.assertEqual(csp.replace(nonce, "N"), plain.replace(plain.split("script-src 'nonce-")[1].split("'")[0], "N"))
        self.assertEqual(body.count(f'<script nonce="{nonce}">'), 2)
        self.assertEqual(body.count("<script"), 2)
        self.assertNotIn("src=", body.split("<body")[0])
        self.assertNotIn("__NONCE__", body)
        # Trying is not choosing.
        self.assertIn('"theme": "plain"', self.get("/")[2])
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "plain")
        self.assertFalse(os.path.exists(server.SETTINGS_PATH))
        for junk in ("nonsense", "../../etc/passwd", "YAKO", "yako.css", ""):
            status, _, body = self.get("/?theme=" + urllib.parse.quote(junk))
            self.assertEqual(status, 200, junk)
            self.assertIn('"theme": "plain"', body, junk)
            self.assertNotIn("root:", body)

    def test_a_chosen_look_is_kept_by_the_deck(self):
        server = self.fresh_settings()
        status, saved = self.put_settings({"theme": "yako"})
        self.assertEqual((status, saved["theme"]), (200, "yako"))
        self.assertIn('"theme": "yako"', self.get("/")[2])
        with open(server.SETTINGS_PATH) as f:
            self.assertEqual(json.load(f)["theme"], "yako")
        self.assertEqual(self.put_settings({"ptt": {"code": "F9"}})[1]["theme"], "yako")   # another change leaves it
        for bad in ("nope", "../yako", "", 5, None, ["yako"]):
            status, err = self.put_settings({"theme": bad})
            self.assertEqual(status, 400, bad)
            self.assertIn("plain, yako", err["error"])                    # the refusal says what there is
        self.assertEqual(self.put_settings({"theme": "yako"}, Origin="https://evil.example")[0], 403)
        self.assertEqual(self.put_settings({"theme": "plain"})[1]["theme"], "plain")
        self.assertIn('"theme": "plain"', self.get("/")[2])

    def test_the_installers_look_stands_until_someone_chooses(self):
        server = self.fresh_settings()
        self.addCleanup(os.environ.pop, "HOLON_THEME", None)
        os.environ["HOLON_THEME"] = "yako"
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "yako")
        self.assertIn('"theme": "yako"', self.get("/")[2])
        self.put_settings({"ptt_release": "fill"})                        # a change to something else
        with open(server.SETTINGS_PATH) as f:
            self.assertNotIn("theme", json.load(f))                       # does not write the look down
        os.environ["HOLON_THEME"] = "plain"
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "plain")   # so the installer still decides
        os.environ["HOLON_THEME"] = "yako"
        self.put_settings({"theme": "plain"})                             # until somebody chooses
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "plain")
        self.assertIn('"theme": "plain"', self.get("/")[2])
        os.environ["HOLON_THEME"] = "no-such-look"                        # a look this deck does not have
        os.unlink(server.SETTINGS_PATH)
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "yako")    # the one it ships, then
        self.assertEqual(self.get("/")[0], 200)

    def test_a_look_that_is_gone_or_unsafe_is_not_worn(self):
        server = self.fresh_settings()
        looks = tempfile.mkdtemp(prefix="looks-", dir=self.tmp)
        self.addCleanup(setattr, server, "THEME_DIR", server.THEME_DIR)
        server.THEME_DIR = looks
        files = {
            "fine.css": "/* label: Fine </b> */\nbody[data-theme=fine] { color: red }",
            "fine.js": "document.body.dataset.theme = 'fine';",
            "shut.css": "body { color: red } </STYLE><script>alert(1)</script>",       # closes its tag
            "bare.css": "body { color: blue }",
            "bare.js": "var a = '</script><script>alert(2)//';",                       # so does this
            "note.css": "body { color: green } <!-- hidden",
            "marks.css": "/* __NONCE__ /*HOLON_CONFIG*/null /*HOLON_THEME_JS*/ */",    # the page's own marks
            "Bad Name.css": "body {}", "plain.css": "body { display: none }", "UP.css": "body {}",
            "lone.js": "alert(3)", "notes.txt": "nothing",
        }
        for name, text in files.items():
            with open(os.path.join(looks, name), "w") as f:
                f.write(text)
        self.assertEqual(server.themes(), {"plain": "plain", "bare": "bare", "fine": "Fine </b>", "marks": "marks",
                                           "note": "note", "shut": "shut"})
        plain = self.get("/")[2]
        for name in ("shut", "bare", "note"):
            status, headers, body = self.get("/?theme=" + name)
            self.assertEqual(status, 200, name)
            self.assertIn('"theme": "plain"', body, name)                 # the page says it is plain, and is
            self.assertNotIn("alert(", body, name)
            self.assertEqual(body.count("<script"), 2, name)
        status, _, body = self.get("/?theme=fine")
        self.assertIn('"theme": "fine"', body)
        self.assertIn("body[data-theme=fine] { color: red }", body)
        self.assertIn("document.body.dataset.theme = 'fine';", body)
        self.assertIn('"label": "Fine <\\/b>"', body)                  # a label is data: it cannot close the script it rides in
        # What a theme is written into the page with is not read again for marks.
        status, headers, body = self.get("/?theme=marks")
        self.assertIn("/* __NONCE__ /*HOLON_CONFIG*/null /*HOLON_THEME_JS*/ */", body)
        self.assertEqual(body.count("tok123"), plain.count("tok123"))
        # A look that was chosen and then removed: the deck goes back to plain.
        self.assertEqual(self.put_settings({"theme": "fine"})[0], 200)
        os.unlink(os.path.join(looks, "fine.css"))
        self.assertEqual(self.call("GET", "/settings")[1]["theme"], "plain")
        self.assertIn('"theme": "plain"', self.get("/")[2])
        self.assertEqual(self.put_settings({"ptt_release": "fill"})[0], 200)
        server.THEME_DIR = os.path.join(looks, "missing")                 # no themes directory at all
        self.assertEqual(server.themes(), {"plain": "plain"})
        self.assertEqual(self.get("/?theme=fine")[0], 200)

    def test_the_look_this_deck_ships_can_be_worn(self):
        import server
        css, script = server.theme_parts("yako")
        self.assertTrue(css and script)
        # Every rule is under the mark the script sets last, so a script that
        # fails half-way leaves the plain page, not a half-dressed one.
        rules = [line for line in css.splitlines() if line.rstrip().endswith("{") and not line.startswith(("@", " "))]
        self.assertTrue(rules)
        for line in rules:
            self.assertTrue(line.startswith('body[data-theme="yako"]'), line)
        self.assertLess(script.index("root.append(top"), script.index('document.body.dataset.theme = "yako"'))
        for text in (css, script):
            self.assertNotRegex(text, r"https?://|url\(|@import|\bfetch\(|XMLHttpRequest|localStorage|\beval\(")

    # ── ears ──

    def wav(self, seconds=0.25):
        import io
        import wave
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(b"\x01\x00" * int(16000 * seconds))
        return buf.getvalue()

    def with_ears(self, **kw):
        import server
        ears = FakeEars(**kw)
        self.addCleanup(ears.stop)
        self.addCleanup(setattr, server, "STT_URL", server.STT_URL)
        self.addCleanup(setattr, server, "STT_NAME", server.STT_NAME)
        server.STT_URL, server.STT_NAME = ears.url, "whisper.cpp · test"
        return ears

    def test_changes_that_arrive_together_do_not_damage_the_settings(self):
        # Found on the live deck: two saves a few milliseconds apart wrote
        # through the same temporary file; what was left was not JSON, and the
        # deck quietly went back to its defaults.
        server = self.fresh_settings()
        json_h = {"Content-Type": "application/json"}
        keys = [f"F{n}" for n in range(1, 13)]
        barrier = threading.Barrier(24)
        failed = []

        def put(body):
            barrier.wait()
            status, _ = self.call("PUT", "/settings", json.dumps(body).encode(), json_h)
            if status != 200:
                failed.append((status, body))

        threads = [threading.Thread(target=put, args=({"ptt": {"code": k, "ctrl": True}},)) for k in keys]
        threads += [threading.Thread(target=put, args=({"ptt_release": "fill"},)) for _ in keys]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(failed, [])
        with open(server.SETTINGS_PATH) as f:
            stored = json.load(f)                         # still JSON
        answered = self.call("GET", "/settings")[1]
        self.assertEqual(answered.pop("theme"), "yako")
        self.assertEqual(answered.pop("session"), "web:general")
        self.assertEqual(stored, answered)                # a look nobody chose is not written down, nor a conversation
        self.assertIn(stored["ptt"]["code"], keys)        # one of the keys that was asked for
        self.assertEqual(stored["ptt_release"], "fill")   # and the other change was not lost

    # ── mouth ──

    def with_mouth(self, **kw):
        import server
        mouth = FakeMouth(**kw)
        self.addCleanup(mouth.stop)
        self.addCleanup(setattr, server, "TTS_URL", server.TTS_URL)
        self.addCleanup(setattr, server, "TTS_NAME", server.TTS_NAME)
        server.TTS_URL, server.TTS_NAME = mouth.url, ""
        return mouth

    def speak(self, body, origin=None, kind="application/json"):
        base = f"http://127.0.0.1:{self.port}"
        req = urllib.request.Request(base + "/speak", data=body if isinstance(body, bytes) else json.dumps(body).encode(),
                                     headers={"Origin": origin or base, "Content-Type": kind})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, resp.headers.get_content_type(), resp.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.headers.get_content_type(), e.read()

    def test_a_deck_without_a_mouth_says_so(self):
        status, v = self.call("GET", "/mouth")
        self.assertEqual((status, v["available"]), (200, False))
        self.assertIn("no voice installed", v["reason"])
        self.assertEqual(self.speak({"text": "Hello."})[0], 503)
        self.assertIn('"mouth": false', self.get("/")[2])

    def test_a_reply_is_spoken_by_the_decks_own_mouth(self):
        mouth = self.with_mouth()
        self.assertEqual(self.call("GET", "/mouth"), (200, {"available": True, "name": "fake-voice"}))
        self.assertIn('"mouth": true', self.get("/")[2])
        status, kind, audio = self.speak({"text": "The disk is nearly full."})
        self.assertEqual((status, kind, audio), (200, "audio/wav", mouth.body))
        self.assertEqual(mouth.said, ["The disk is nearly full."])
        # Only this page may ask, only as JSON, and only for something to say.
        self.assertEqual(self.speak({"text": "Hello."}, origin="https://elsewhere.example")[0], 403)
        self.assertEqual(self.speak(b"text=Hello.", kind="application/x-www-form-urlencoded")[0], 403)
        for bad in ({"text": ""}, {"text": "  "}, {"text": 7}, {}, [], {"text": "a" * 1201}, b"{"):
            self.assertEqual(self.speak(bad)[0], 400, bad)
        self.assertEqual(mouth.said, ["The disk is nearly full."])

    def test_a_mouth_that_is_loading_unwell_or_elsewhere_is_not_used(self):
        import server
        mouth = self.with_mouth(ready=False)
        v = self.call("GET", "/mouth")[1]
        self.assertEqual((v["available"], v["reason"]), (False, "the deck's voice is still loading"))
        mouth.ready, mouth.status = True, 500
        self.assertEqual(self.speak({"text": "Hello."})[0], 502)
        mouth.status, mouth.body = 200, b"<html>not a recording</html>" * 4
        self.assertEqual(self.speak({"text": "Hello."})[0], 400)
        # The words of a reply go to this machine or the service beside the dashboard, nowhere else.
        for url in ("https://127.0.0.1:1/speak", "http://tts.example.com/speak", "http://127.0.0.1:1/other",
                    "http://user:pw@127.0.0.1:1/speak", "http://127.0.0.1:1/speak?to=x", "nonsense"):
            server.TTS_URL = url
            self.assertEqual(server.mouth_url(), "", url)
            self.assertEqual(self.call("GET", "/mouth")[1]["available"], False)
        server.TTS_URL = "http://mouth:8871/speak"
        self.assertEqual(server.mouth_url(), "http://mouth:8871/speak")

    def test_a_deck_without_ears_says_so(self):
        status, v = self.call("GET", "/voice")
        self.assertEqual((status, v["available"]), (200, False))
        self.assertIn("no voice model", v["reason"])
        status, err = self.call("POST", "/transcribe", self.wav(), {"Content-Type": "audio/wav"})
        self.assertEqual(status, 503)

    def test_short_local_commands_keep_the_entire_recording(self):
        import server
        import wave

        def recording(seconds, rate=16000):
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                w.setparams((1, 2, rate, 0, "NONE", "PCM"))
                w.writeframes(bytes(2 * rate * seconds))
            return buf.getvalue()

        self.with_ears(text="open")
        server.STT_URL = "http://voice:8080/inference"
        with unittest.mock.patch.dict(os.environ, HOLON_STT_FAST="1"):
            self.assertEqual(server.whisper_options(recording(1))["audio_ctx"], "192")
            self.assertEqual(server.whisper_options(recording(8))["audio_ctx"], "464")
            for audio in (recording(30), recording(1, 8000), b"RIFF"):
                self.assertEqual(server.whisper_options(audio), {})
            server.STT_URL = "https://example.org/inference"
            self.assertEqual(server.whisper_options(recording(1)), {})
            server.STT_URL = "http://voice:8080/inference"
            os.environ["HOLON_STT_FAST"] = "0"
            self.assertEqual(server.whisper_options(recording(1)), {})

    def test_recheck_empty_or_repeating_local_speech_once(self):
        import server
        self.with_ears()
        audio = self.wav().replace(b"\x01\x00" * 4000, b"\x00\x04" * 4000)
        with unittest.mock.patch.dict(os.environ, HOLON_STT_FAST="1"):
            for first in ("", "Cancel that Cancel that", "Open the window. " * 20):
                with unittest.mock.patch.object(server, "ask_ears", side_effect=[{"text": first}, {"text":"Open the window"}]) as ask:
                    self.assertEqual(server.transcribe(audio), "Open the window")
                    self.assertEqual(len(ask.call_args_list), 2)
                    self.assertIn("audio_ctx", ask.call_args_list[0].args[2])
                    self.assertEqual(ask.call_args_list[1].args, (audio, "verbose_json"))
            with unittest.mock.patch.object(server, "ask_ears", return_value={"text":""}) as ask:
                self.assertEqual(server.transcribe(audio, tentative=True), "")
                self.assertEqual(server.transcribe(self.wav()), "")
                self.assertEqual(ask.call_count, 2)

    def test_speech_is_carried_to_the_ears_and_comes_back_as_words(self):
        ears = self.with_ears(text=" What is using the disk?\n")
        self.assertEqual(self.call("GET", "/voice")[1], {"available": True, "name": "whisper.cpp · test"})
        audio = self.wav()
        status, out = self.call("POST", "/transcribe", audio, {"Content-Type": "audio/wav"})
        self.assertEqual((status, out), (200, {"text": "What is using the disk?"}))
        sent = ears.requests[-1]
        self.assertEqual(sent["fields"]["file"], audio)             # the recording, byte for byte
        self.assertEqual(sent["fields"]["response_format"], b"verbose_json")

    def test_words_a_speech_model_puts_to_silence_are_not_sent_as_speech(self):
        # Measured on the live deck: whisper base.en turns a held key and a
        # closed mouth into " you", and release-to-send would have shipped it.
        # The model rated that segment 0.94 likely to be no speech at all;
        # real speech, even 20 dB quieter than normal, rated 0.002.
        wav = {"Content-Type": "audio/wav"}
        self.with_ears(segments=[(" you", 0.937)])
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), wav)[1], {"text": ""})
        self.with_ears(segments=[(" What is using the disk?", 0.002), (" Thank you.", 0.81)])
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), wav)[1], {"text": "What is using the disk?"})
        self.with_ears(segments=[(" (machine whirring)", 0.2)])      # low doubt, still not words
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), wav)[1], {"text": ""})

    def test_ears_that_only_speak_the_plain_form_are_asked_again_plainly(self):
        ears = self.with_ears(text=" plain words\n", plain_only=True)
        status, out = self.call("POST", "/transcribe", self.wav(), {"Content-Type": "audio/wav"})
        self.assertEqual((status, out), (200, {"text": "plain words"}))
        self.assertEqual([r["fields"]["response_format"] for r in ears.requests], [b"verbose_json", b"json"])

    def test_what_a_speech_model_says_about_silence_is_not_speech(self):
        import server
        for raw, want in ((" [BLANK_AUDIO]\n", ""), ("(silence)", ""), (" [MUSIC] hello  there (laughs)\n", "hello there"),
                          ("  two\n lines ", "two lines"), (None, "")):
            self.assertEqual(server.clean_transcript(raw), want, raw)
        self.with_ears(text=" [BLANK_AUDIO]\n")
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), {"Content-Type": "audio/wav"})[1], {"text": ""})

    def test_only_a_recording_from_this_page_is_carried(self):
        ears = self.with_ears()
        wav = {"Content-Type": "audio/wav"}
        self.assertEqual(self.call("POST", "/transcribe", b"not audio at all" * 8, wav)[0], 400)
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), {**wav, "Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), {**wav, "Host": "evil.example"})[0], 403)
        self.assertEqual(self.call("POST", "/transcribe", b"RIFF" + b"\0" * (5 * 1024 * 1024), wav)[0], 413)
        self.assertEqual(self.call("PUT", "/settings", b"{" + b" " * 6000 + b"}",
                                   {"Content-Type": "application/json"})[0], 413)
        self.assertEqual(ears.requests, [])                           # none of that reached the ears

    def test_ears_that_fail_are_reported_not_hidden(self):
        import server
        self.with_ears(status=500)
        status, err = self.call("POST", "/transcribe", self.wav(), {"Content-Type": "audio/wav"})
        self.assertEqual(status, 502)
        self.assertIn("HTTP 500", err["error"])
        quiet = io.StringIO()
        with contextlib.redirect_stdout(quiet), contextlib.redirect_stderr(quiet):
            self.assertEqual(server.check_ears(), 1)
            ears = self.with_ears()
            self.assertEqual(server.check_ears(), 0)                  # what the installer runs
        ears.stop()
        self.assertEqual(self.call("GET", "/voice")[1]["available"], False)
        self.assertEqual(self.call("POST", "/transcribe", self.wav(), {"Content-Type": "audio/wav"})[0], 502)

    def test_a_deep_link_can_fill_the_box_but_the_page_never_sends_it(self):
        with open(os.path.join(CLASS, "ambient", "index.html"), encoding="utf-8") as f:
            page = f.read()
        prefill = page[page.index("(function prefill()"):page.index("paint();\nhearCheck();\nconnect();")]
        self.assertIn("box.value = decodeURIComponent", prefill)
        self.assertNotIn("submit", prefill)
        self.assertNotIn("ws.send", prefill)
        # HTML stays inside a sandbox. Other file formats may link out.
        self.assertIn("View at: (\\/artifacts\\/", page)
        self.assertIn("open in PRE's page", page)



def _first(*paths):
    for p in paths:
        if p and os.path.exists(os.path.expanduser(p)):
            return os.path.expanduser(p)
    return None


PUPPETEER = _first(os.environ.get("HOLON_PUPPETEER"), "~/pre/web/node_modules/puppeteer-core")
CHROME = _first(os.environ.get("HOLON_CHROME"),
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Chromium.app/Contents/MacOS/Chromium",
                shutil.which("chromium") or "", shutil.which("chromium-browser") or "",
                shutil.which("google-chrome") or "")


@unittest.skipUnless(shutil.which("node") and PUPPETEER and CHROME,
                     "needs node, puppeteer-core (HOLON_PUPPETEER) and Chrome (HOLON_CHROME)")
class DashboardInBrowser(unittest.TestCase):
    """The page itself, in a real browser: what a link, a model, and a stray
    keypress can and cannot make it do."""

    def drive(self, **more):
        env = dict(os.environ, HOLON_PUPPETEER=PUPPETEER, HOLON_CHROME=CHROME, HOLON_PYTHON=sys.executable, **more)
        env.pop("HOLON_THEME", None)                      # the deck under test decides its own look
        if "HOLON_DASH_THEME" not in more:
            env.pop("HOLON_DASH_THEME", None)
        r = subprocess.run(["node", os.path.join(HERE, "browser", "dashboard.js")],
                           capture_output=True, text=True, timeout=180, env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("checks passed", r.stdout)
        return r.stdout

    def test_dashboard_behaves_in_a_real_browser(self):
        # A deck as it starts: nobody chose a look, so it wears the one it ships.
        out = self.drive()
        self.assertIn("the deck starts in its look", out)
        self.assertNotIn("the plain page wears nothing", out)

    def test_and_behaves_the_same_on_the_plain_page(self):
        # Every check again, with nothing on: a look may move the page's
        # parts, never change what they do.
        out = self.drive(HOLON_DASH_THEME="plain")
        self.assertIn("the plain page wears nothing", out)


if __name__ == "__main__":
    unittest.main()
