"""Two disposable Git remotes and an isolated Compose stand-in. Never use the live deck."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CLASS = Path("image/classes/deck-container")


def git(repo, *args):
    return subprocess.check_output(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                                    "-c", "commit.gpgsign=false", *args], cwd=repo, text=True).strip()


DOCKER = '''#!/usr/bin/env python3
import json, sys, tarfile, os
from pathlib import Path
d = Path(os.environ["DECK_TEST"])
a = sys.argv[1:]
with (d/"calls").open("a") as f:
    print(*a, file=f)
if "config" in a:
    def mount(name, target):
        return dict(type="bind", source=str(d/name), target=target)
    print(json.dumps(dict(name="test", services={
      "harness":dict(image="deck:local", build={"target":"deck"}, volumes=[mount("pre","/root/.pre")]),
      "ambient":dict(image="deck:local", volumes=[mount("holon","/var/lib/holon")])})))
if "ps" in a:
    print("harness", "ambient", sep=chr(10))
if "run" in a:
    src=a[a.index("--mount")+1].split(",")[1][4:]
    with tarfile.open(mode="w|", fileobj=sys.stdout.buffer) as tar:
        tar.add(src, arcname=".")
if "--wait" in a and (d/"fail").exists():
    sys.exit(1)
'''


class StackChanUpgrade(unittest.TestCase):
    def test_optional_bridge_refresh(self):
        from deck.update import refresh_stackchan
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, HOLON_STACKCHAN="auto"):
            root = Path(tmp)
            (root / "install").mkdir()
            (root / "install/body.sh").write_text('echo "$1" > invoked')
            (root / "web").mkdir()
            (root / "web/holon-buddy.cjs").touch()
            for mode in ("off", "windows", "on"):
                (root / ".env").write_text("HOLON_DESKTOP=" + mode)
                refresh_stackchan(root, root)
                marker = root / "invoked"
                self.assertEqual(marker.exists(), mode != "off")
                if marker.exists():
                    self.assertEqual(marker.read_text().strip(), "--auto")
                    marker.unlink()
            with patch.dict(os.environ, HOLON_STACKCHAN="off"):
                refresh_stackchan(root, root)
                self.assertFalse(marker.exists())


class Upgrade(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="holon upgrade ")
        self.addCleanup(temp.cleanup)
        self.d = Path(temp.name)
        self.src = src = self.d / "upstream"
        self.root = root = self.d / "checkout"
        self.pre = pre = self.d / "upstream PRE"
        (src / CLASS / "ambient").mkdir(parents=True)
        (src / "deck").mkdir()
        for item in ["update.sh", "deck/update.py", "deck/holon_deck.py"]:
            shutil.copy2(ROOT / item, src / item)
        for name in ["Dockerfile", ".dockerignore", "entrypoint.sh", "compose.yaml", "mind_probe.py"]:
            shutil.copy2(ROOT / CLASS / name, src / CLASS / name)
        (src / CLASS / "ambient/index.html").write_text("old")
        (src / ".gitignore").write_text(".build/\ndata/\n")
        (pre / "web").mkdir(parents=True)
        (pre / "web/server.js").write_text("new PRE")
        for repo in (src, pre):
            git(repo, "init", "-q")
            git(repo, "add", ".")
            git(repo, "commit", "-qm", "one")
        git(self.d, "clone", "-q", str(src), str(root))
        (src / CLASS / "ambient/index.html").write_text("new")
        git(src, "commit", "-qam", "two")
        self.build = build = root / CLASS / ".build"
        (build / "web").mkdir(parents=True)
        (build / "web/server.js").write_text("old PRE")
        (build / ".env").write_bytes(b'COMPOSE_FILE=compose.yaml\nMODEL_NAME="my current model"\n')
        (build / "holon-build.json").write_text(json.dumps({"pre_source": "git:" + str(pre)}))
        for name in ["pre", "holon"]:
            (self.d / name).mkdir()
            (self.d / name / "state").write_bytes(b"history, settings and memory")
        docker = self.d / "docker"
        docker.write_text(DOCKER)
        docker.chmod(0o755)

    def update(self, *args, success=True):
        result = subprocess.run([str(self.root / "update.sh"), *args], cwd=self.root, text=True,
                                capture_output=True, env=dict(os.environ, DECK_TEST=str(self.d),
                                PATH=str(self.d) + os.pathsep + os.environ["PATH"]))
        self.assertEqual(result.returncode == 0, success, result.stderr + result.stdout)
        return result

    def test_upgrade(self):
        skill = {"id": "1"*32, "rev": 2, "name": "Example", "runs": [{"status": "confirmed"}]}
        keep = {
            ("holon", "studio-v1.json"): {"version": 1, "rev": 4, "spaces": {"web:general": {"skills": [skill]}}},
            ("pre", "holon-heartbeat-v1.json"): {"version": 1, "enabled": True, "day": "2026-12-01",
                                               "workflows": [{"session": "web:general"}]},
        }
        for (volume, filename), saved in keep.items():
            (self.d / volume / filename).write_bytes(json.dumps(saved).encode())
        before = (self.build / ".env").read_bytes()
        self.update("--dry-run")
        self.assertFalse((self.d / "calls").exists())
        self.update()
        calls = (self.d / "calls").read_text().splitlines()
        self.assertIn("compose stop harness ambient", calls)
        self.assertTrue(any(c.startswith("compose up ") and c.endswith(" harness ambient") for c in calls))
        self.assertEqual(git(self.root, "rev-parse", "HEAD"), git(self.src, "rev-parse", "HEAD"))
        self.assertEqual((self.build / "web/server.js").read_text(), "new PRE")
        self.assertEqual((self.build / ".env").read_bytes(), before)
        self.assertTrue(json.loads((self.build / "holon-build.json").read_text())["preserve_config"])
        backup, = (self.root / CLASS / "data/upgrades").iterdir()
        for name in ("pre", "holon"):
            with tarfile.open(backup / (name + ".tar")) as archive:
                self.assertEqual(archive.extractfile("./state").read(), (self.d / name / "state").read_bytes())
                for (volume, filename), saved in keep.items():
                    if volume == name:
                        expected = json.dumps(saved).encode()
                        self.assertEqual((self.d / volume / filename).read_bytes(), expected)
                        self.assertEqual(archive.extractfile("./"+filename).read(), expected)

    def test_rollback(self):
        (self.d / "fail").touch()
        rev = git(self.root, "rev-parse", "HEAD")
        self.update(success=False)
        self.assertEqual(git(self.root, "rev-parse", "HEAD"), rev)
        self.assertEqual((self.build / "web/server.js").read_text(), "old PRE")
        self.assertIn("recovery.yaml", (self.d / "calls").read_text())

    def test_dirty_checkout_is_untouched(self):
        (self.root / "note").write_text("unpublished")
        self.update(success=False)
        self.assertFalse((self.d / "calls").exists())
        self.assertEqual((self.root / "note").read_text(), "unpublished")

class Boot(unittest.TestCase):
    def test_upgrade_boot_leaves_provider_and_context_alone(self):
        self.check_boot(preserve=True)

    def test_smart_pull_survives_a_fresh_install_restart(self):
        self.check_boot(preserve=False)

    def check_boot(self, preserve):
        import importlib.util
        from unittest.mock import patch
        spec = importlib.util.spec_from_file_location("probe", ROOT / CLASS / "mind_probe.py")
        probe = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(probe)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            probe.BUILD_STAMP = root / "build.json"
            probe.BUILD_STAMP.write_text(json.dumps({"preserve_config": preserve}))
            local = "http://host.docker.internal:11434/v1"
            if not preserve:
                (root / "connections.json").write_text(json.dumps({"_provider": {
                    "active": "holon_local", "holon_local": {"base_url": local, "model": "tested"}
                }}))
            probe.CONTEXT_FILE = root / "context"
            probe.CONTEXT_FILE.write_text("7777")
            probe.IDENTITY = str(root / "identity")
            probe.PRE_DIR = root
            probe.ROUTER_FILE = root / "router"
            with patch.dict(os.environ, MIND_URL="http://127.0.0.1:1234/v1"), \
                 patch.object(probe, "measure", return_value={"context": 65536, "url": "test", "engine": "test",
                      "reachable": True, "served": True, "model": "test"}), \
                 patch.object(probe.urllib.request, "urlopen", side_effect=AssertionError("provider rewired")):
                self.assertEqual(probe.probe(), 0)
                self.assertEqual(probe.wire(), 0)
                if not preserve:
                    self.assertEqual(probe.measure.call_args.args[:2], (local, "tested"))
                    self.assertEqual(probe.read_json(probe.IDENTITY)["mind"]["engine"], "Ollama")
            self.assertEqual(probe.CONTEXT_FILE.read_text(), "7777")
            self.assertFalse(probe.ROUTER_FILE.exists())

@unittest.skipUnless(shutil.which("pwsh") and os.name == "posix", "requires PowerShell Core")
class WindowsUpdate(unittest.TestCase):
    def test_distribution_and_checkout_with_spaces(self):
        with tempfile.TemporaryDirectory(prefix="windows launcher ") as temp:
            stub = Path(temp) / "wsl.exe"
            stub.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
            stub.chmod(0o755)
            result = subprocess.run(["pwsh", "-NoProfile", "-File", ROOT / "update.ps1",
                                     "-Distro", "My Ubuntu", "-HolonPath", "/home/me/holon dev",
                                     "-DryRun", "-PreRef", "main"], text=True, check=True,
                                    capture_output=True, env=dict(os.environ, PATH=temp + os.pathsep + os.environ["PATH"]))
            self.assertEqual(result.stdout.splitlines(), ["--distribution", "My Ubuntu", "--exec", "bash",
                             "/home/me/holon dev/update.sh", "--dry-run", "--pre-ref", "main"])
