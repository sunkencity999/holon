"""Desktop release launchers, exercised without touching a real installation."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "install"))
from package import package


class Downloads(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="Holon downloads ")
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)
        self.out = self.tmp / "Downloads"
        self.revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        package(self.out, self.revision)

    def test_packages(self):
        source = (self.out / "Holon-Linux.sh").read_bytes()
        self.assertIn(self.revision.encode("ascii"), source)
        self.assertNotIn(b'/runtime.sh"', source)
        self.assertIn(b'holon_web_runtime()', source)
        with ZipFile(self.out / "Holon-macOS.zip") as mac:
            self.assertEqual(mac.read("Install Holon.command"), source)
            self.assertTrue(mac.getinfo("Install Holon.command").external_attr >> 16 & 0o111)
        with ZipFile(self.out / "Holon-Windows.zip") as windows:
            self.assertEqual(windows.read("install.sh"), source)
            self.assertIn(b"@echo off\r\n", windows.read("Install-Holon.cmd"))
        self.assertNotIn(b"\r", (self.out / "SHA256SUMS").read_bytes())
        for line in (self.out / "SHA256SUMS").read_text().splitlines():
            digest, filename = line.split()
            self.assertEqual(digest, hashlib.sha256((self.out / filename).read_bytes()).hexdigest())

    @unittest.skipIf(os.name == "nt", "Windows invokes Bash inside WSL")
    def test_bootstrap(self):
        home = self.tmp / "Home"
        home.mkdir()
        bindir = self.tmp / "bin"
        bindir.mkdir()
        (bindir / "docker").write_text('#!/bin/sh\nexit 0\n')
        (bindir / "docker").chmod(0o755)
        repo = self.tmp / "source"
        repo.mkdir()
        stub = repo / "holon"
        stub.write_text('#!/bin/bash\nprintf "%s\\n" "$@" > "$HOME/args"\n')
        stub.chmod(0o755)
        def git(*args):
            return subprocess.check_output(["git", "-c", "user.name=test", "-c", "user.email=test@example.com",
                                            "-c", "commit.gpgsign=false", *args], cwd=repo, text=True).strip()
        git("init", "-q")
        git("add", "holon")
        git("commit", "-qm", "approved")
        package(self.out, git("rev-parse", "HEAD"))
        stub.write_text("#!/bin/bash\nexit 99\n")
        git("commit", "-qam", "newer")
        env = dict(HOME=str(home), PATH=str(bindir) + os.pathsep + os.environ["PATH"],
                   GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0=f"url.{repo.as_uri()}.insteadOf",
                   GIT_CONFIG_VALUE_0="https://github.com/sunkencity999/holon.git", GIT_TERMINAL_PROMPT="0")
        def run(*args):
            return subprocess.run(["/bin/bash", self.out / "Holon-Linux.sh", *args], env=env,
                                  capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30)
        r = run("--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((home / "holon").exists())
        self.assertEqual((home / "args").read_text(), "install\n--dry-run\n")
        if os.geteuid() == 0:
            self.assertNotEqual(run().returncode, 0)
            return
        (bindir / "node").write_text('#!/bin/sh\nexit 1\n')
        (bindir / "node").chmod(0o755)
        self.assertEqual(run("--check").returncode, 0)
        self.assertNotEqual(run("--check", "--desktop").returncode, 0)
        self.assertNotEqual(run("--with-web").returncode, 0)
        self.assertFalse((home / "holon").exists())
        (bindir / "node").write_text('#!/bin/sh\nexit 0\n')
        r = run("--desktop", "--no-voice")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((home / "args").read_text(), "install\n--desktop\n--no-voice\n")
        self.assertNotEqual(run().returncode, 0)
        marker = home / "holon/image/classes/deck-container/.build/.env"
        marker.parent.mkdir(parents=True)
        marker.write_text("existing settings")
        result = run()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("holon update", result.stderr)
        self.assertEqual(marker.read_text(), "existing settings")

    @unittest.skipIf(os.name == "nt", "Windows invokes Bash inside WSL")
    def test_windows_preflight_checks_the_windows_runtime_in_wsl(self):
        with ZipFile(self.out / "Holon-Windows.zip") as package_zip:
            package_zip.extractall(self.tmp)
        tools = self.tmp / "bin"
        tools.mkdir()
        for tool in ("docker", "npm.cmd", "powershell.exe", "wslpath", "uname", "node", "node.exe"):
            script = tools / tool
            script.write_text("#!/bin/sh\n" + {
                "uname": "echo Linux", "node": "echo v24.0.0",
                "node.exe": 'echo "$TEST_NODE"',
            }.get(tool, "exit 0") + "\n")
            script.chmod(0o755)
        def check(version):
            return subprocess.run(["/bin/bash", self.tmp / "install.sh", "--check", "--desktop", "--with-web"],
                                  cwd=self.tmp, env=dict(HOME=str(self.tmp), WSL_DISTRO_NAME="Ubuntu",
                                      PATH=str(tools) + os.pathsep + os.environ["PATH"], TEST_NODE=version),
                                  text=True, capture_output=True, timeout=15)
        self.assertNotEqual(check("v20.20.2").returncode, 0)
        result = check("v22.12.0")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("ready (WSL)", result.stdout)
        self.assertFalse((self.tmp / "holon").exists())

    @unittest.skipUnless(os.name == "nt", "requires cmd.exe")
    def test_windows_wrapper_passes_the_extracted_directory_to_wsl(self):
        # Simulate wsl.exe without touching the runner's distributions.
        with ZipFile(self.out / "Holon-Windows.zip") as windows:
            windows.extractall(self.tmp)
        script = self.tmp / "Install-Holon.cmd"
        standin = self.tmp / "fake-wsl.cmd"
        standin.write_text('@echo off\necho %*\nexit /b 7\n', encoding="ascii")
        command = script.read_text(encoding="ascii").replace(
            r'"%SystemRoot%\System32\wsl.exe" --cd', 'call "%~dp0fake-wsl.cmd" --cd'
        ).replace(r'if not exist "%SystemRoot%\System32\wsl.exe"', 'if not exist "%~dp0fake-wsl.cmd"')
        script.write_text(command, encoding="ascii")
        p = subprocess.run(["cmd.exe", "/d", "/c", script.name], cwd=self.tmp,
                           text=True, input="\n", capture_output=True, timeout=15)
        self.assertEqual(p.returncode, 7, p.stdout + p.stderr)
        self.assertIn(f'--cd "{self.tmp}\\." --exec /bin/bash ./install.sh', p.stdout)
