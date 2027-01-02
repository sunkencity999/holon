#!/usr/bin/env python3
"""Install or remove the current user's StackChan listener. Never opens a port or flashes."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

LABEL = "org.holon.stackchan"
MAC = sys.platform == "darwin"
WIN = os.name == "nt"
# The user's local app data is private already. Since Python 3.12.4, 0o700 on
# Windows admits only the owner, and an elevated shell makes that Administrators:
# the listener started at the next login could then not read its own files.
PRIVATE = 0o777 if WIN else 0o700
HERE = Path(__file__).resolve().parent
KIT = HERE / "stackchan-kit"
DEPENDENCIES = (
    "pyserial==3.5",
    "websockets>=15,<18",
    "bleak>=0.22,<4",
    "esptool>=5,<6",
    "cryptography>=43",
)


def state():
    if MAC:
        return Path.home() / "Library/Application Support/Holon/StackChan"
    if WIN:
        return Path(os.environ["LOCALAPPDATA"]) / "Holon/StackChan"
    return (
        Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state"))
        / "holon/StackChan"
    )


def save(path, data):
    path.parent.mkdir(mode=PRIVATE, parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == data:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    Path(f.name).replace(path)


def verified(kit):
    manifest = json.loads((kit / "manifest.json").read_bytes())
    if manifest["protocol"] != 2 or manifest["board"] != "CoreS3":
        raise ValueError("Incompatible StackChan kit")
    for name in ("bridge.pyz", "firmware.zip"):
        if (
            hashlib.sha256((kit / name).read_bytes()).hexdigest()
            != manifest["sha256"][name]
        ):
            raise ValueError("Invalid StackChan kit checksum")
    return manifest


def configure(file, kit, token, args):
    old = json.loads(file.read_bytes()) if file.exists() else {}
    c = dict(
        robot="",
        peer="",
        voice=False,
        remote=False,
        ambient=True,
        id=1,
        channel=1,
        devices={},
    )
    c.update(old)
    if (args.voice or args.controller) and not c["robot"]:
        raise SystemExit(
            "Choose a robot in Home > StackChan before changing its settings."
        )
    if args.controller:
        mac = args.controller.lower().replace(":", "")
        if not re.fullmatch("[a-f0-9]{12}", mac):
            raise SystemExit("Invalid controller address.")
        c.update(peer=mac, remote=True)
    if args.voice:
        c["voice"] = True
    c.update(
        token=str(token),
        harness=args.harness or old.get("harness", 7749),
        dashboard=args.dashboard or old.get("dashboard", 7750),
        bundle=str(kit / "firmware.zip"),
        sha256=verified(kit)["sha256"]["firmware.zip"],
        backups=str(file.parent / "Backups"),
    )
    save(file, (json.dumps(c, indent=2) + "\n").encode())


def candidate():
    # A descriptor can wake the listener. It cannot authorize a serial write.
    if WIN:
        import winreg

        try:
            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"SYSTEM\CurrentControlSet\Enum\USB\VID_303A&PID_1001",
            ):
                return True
        except OSError:
            return False
    if MAC:
        return any(Path("/dev").glob("cu.usbmodem*"))
    for device in Path("/sys/bus/usb/devices").glob("*/idVendor"):
        try:
            if (
                device.read_text().strip() == "303a"
                and device.with_name("idProduct").read_text().strip() == "1001"
            ):
                return True
        except OSError:
            continue
    return False


def runtime(folder):
    root = folder / "runtime"
    py = root / ("Scripts/python.exe" if WIN else "bin/python")
    marker = root / "installed"
    tag = " ".join(DEPENDENCIES)
    if py.exists() and marker.is_file() and marker.read_text() == tag:
        return py
    uv = shutil.which("uv")
    if uv:
        subprocess.run(
            [uv, "venv", "--allow-existing", "--python", sys.executable, str(root)],
            check=True,
        )
        cmd = [uv, "pip", "install", "--python", str(py)]
    else:
        subprocess.run([sys.executable, "-I", "-m", "venv", str(root)], check=True)
        cmd = [str(py), "-I", "-m", "pip", "install", "--disable-pip-version-check"]
    subprocess.run([*cmd, *DEPENDENCIES], check=True, timeout=480)
    subprocess.run(
        [str(py), "-I", "-c", "import serial,websockets,bleak,cryptography,esptool"],
        check=True,
    )
    save(marker, tag.encode())
    return py


def listener(folder):
    # The bridge exits when its supervisor is replaced, including on Windows.
    file = folder / "link.json"
    kit = folder / "stackchan-kit"
    lock = (folder / "listener.lock").open("a+b")
    try:
        lock.seek(0)
        if WIN:
            import msvcrt

            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return
    changed = folder / "generation"
    while changed.exists():
        generation = changed.read_bytes()
        if (
            not (folder / "manual").exists()
            and not json.loads(file.read_bytes()).get("robot")
            and not candidate()
        ):
            time.sleep(4)
            continue
        verified(kit)
        try:
            with (folder / "setup.log").open("ab") as log:
                py = runtime(folder)
                if not changed.exists() or changed.read_bytes() != generation:
                    continue
                child = subprocess.Popen(
                    [str(py), "-I", str(kit / "bridge.pyz"), "--config", str(file)],
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=log,
                )
                try:
                    while (
                        child.poll() is None
                        and changed.exists()
                        and changed.read_bytes() == generation
                    ):
                        time.sleep(2)
                finally:
                    if child.poll() is None:
                        child.terminate()
                        child.wait(timeout=10)
        except (OSError, subprocess.SubprocessError) as exc:
            print(
                "StackChan runtime unavailable:",
                type(exc).__name__,
                file=sys.stderr,
                flush=True,
            )
            time.sleep(60)
        time.sleep(2)


def register(folder, remove):
    python = Path(sys.executable)
    if WIN:
        python = python.with_name("pythonw.exe")
    cmd = [str(python), "-I", str(folder / "listener.py"), "--listen"]
    if MAC:
        path = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
        domain = f"gui/{os.getuid()}"
        if path.exists():
            subprocess.run(
                ["launchctl", "bootout", domain, str(path)],
                check=False,
                stderr=subprocess.DEVNULL,
            )
        if remove:
            path.unlink(missing_ok=True)
            return
        save(
            path,
            plistlib.dumps(
                dict(
                    Label=LABEL,
                    ProgramArguments=cmd,
                    KeepAlive=True,
                    RunAtLoad=True,
                    ProcessType="Background",
                    ThrottleInterval=15,
                    StandardErrorPath=str(folder / "bridge.log"),
                )
            ),
        )
        subprocess.run(["launchctl", "bootstrap", domain, str(path)], check=True)
        return
    if WIN:
        import winreg

        with winreg.CreateKey(
            winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run"
        ) as key:
            if remove:
                try:
                    winreg.DeleteValue(key, LABEL)
                except FileNotFoundError:
                    pass
                return
            winreg.SetValueEx(
                key, LABEL, 0, winreg.REG_SZ, subprocess.list2cmdline(cmd)
            )
    else:
        file = (
            Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
            / "autostart"
            / (LABEL + ".desktop")
        )
        if remove:
            file.unlink(missing_ok=True)
            return

        def quote(value):
            return (
                '"'
                + re.sub(r'(["$\\\x60])', r"\\\1", value)
                .replace("%", "%%")
                .replace("\\", "\\\\")
                + '"'
            )

        save(
            file,
            (
                "[Desktop Entry]\nType=Application\nName=Holon StackChan\nExec="
                + " ".join(map(quote, cmd))
                + "\n"
            ).encode(),
        )
    with (folder / "bridge.log").open("ab") as log:
        subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=log,
            creationflags=0x08000000 if WIN else 0,
            start_new_session=not WIN,
        )


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    for flag in ("auto", "remove", "listen", "voice"):
        p.add_argument("--" + flag, action="store_true")
    p.add_argument("--token-file", type=Path)
    p.add_argument("--controller")
    p.add_argument("--harness", type=int)
    p.add_argument("--dashboard", type=int)
    args = p.parse_args()
    folder = state()
    if args.listen:
        return listener(folder)
    folder.mkdir(mode=PRIVATE, parents=True, exist_ok=True)
    disabled = folder / "disabled"
    generation = folder / "generation"
    if args.remove:
        save(disabled, b"off")
        generation.unlink(missing_ok=True)
        return register(folder, True)
    if args.auto and disabled.exists():
        return
    token = (
        args.token_file
        or HERE.parent / "image/classes/deck-container/data/pre/auth-token"
    )
    if not token.is_file():
        raise SystemExit("Start the local Holon deck first.")
    if sys.version_info < (3, 10):
        raise SystemExit("StackChan needs Python 3.10 or newer.")
    verified(KIT)
    local = folder / "stackchan-kit"
    for name in ("firmware.zip", "bridge.pyz", "manifest.json"):
        save(local / name, (KIT / name).read_bytes())
    save(folder / "listener.py", Path(__file__).read_bytes())
    (folder / "Backups").mkdir(mode=PRIVATE, exist_ok=True)
    configure(folder / "link.json", local, token.absolute(), args)
    if not args.auto:
        save(folder / "manual", b"enabled")
    disabled.unlink(missing_ok=True)
    save(generation, os.urandom(16))
    register(folder, False)
    # ASCII: a redirected Windows console cannot print an arrow.
    print("StackChan listener installed. Open Home > StackChan.")


if __name__ == "__main__":
    main()
