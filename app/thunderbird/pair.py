"""Register just the per-user local Thunderbird host and build the extension."""
import argparse
import json
import os
import pathlib
import shlex
import shutil
import sys
import zipfile

here = pathlib.Path(__file__).resolve().parent
home = pathlib.Path.home()
deck = home / ".holon" / "mail"
name = "org.holon.mail"
root = (home / "Library/Application Support/Mozilla/NativeMessagingHosts" if sys.platform == "darwin"
        else deck if sys.platform == "win32" else home / ".mozilla/native-messaging-hosts")
manifest = root / (name + ".json")
windows = sys.platform == "win32"
launcher = deck / ("bridge.cmd" if windows else "bridge")
source = here.parents[1] / "image/classes/deck-container/holon-thunderbird.cjs"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--remove", action="store_true")
args = parser.parse_args()
if windows:
    import winreg
    key = "Software\\Mozilla\\NativeMessagingHosts\\" + name
if args.remove:
    if manifest.exists() and json.loads(manifest.read_text())["path"] == str(launcher):
        manifest.unlink()
        launcher.unlink(missing_ok=True)
        if windows:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as reg:
                ours = winreg.QueryValue(reg, "") == str(manifest)
            if ours:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key)
    sys.exit()
node = shutil.which("node")
if not node:
    sys.exit("Install Node.js before registering the mail host.")
if manifest.exists() and json.loads(manifest.read_text())["path"] != str(launcher):
    sys.exit("An existing registration belongs to another installation.")
os.umask(0o077)
deck.mkdir(exist_ok=True, parents=True)
root.mkdir(exist_ok=True, parents=True)
launcher.write_text((f'@echo off\n"{node}" "{source}"\n' if windows else
                     f'#!/bin/sh\nexec {shlex.quote(node)} {shlex.quote(str(source))}\n'))
launcher.chmod(0o700)
manifest.write_text(json.dumps(dict(name=name, path=str(launcher), type="stdio",
    description="Holon Mail", allowed_extensions=["mail@holon.deck"])))
if windows:
    winreg.SetValue(winreg.HKEY_CURRENT_USER, key, winreg.REG_SZ, str(manifest))
with zipfile.ZipFile(deck / "holon-mail.xpi", "w") as archive:
    for filename in ("manifest.json", "background.js"):
        archive.write(here / filename, filename)
print("Install in one Thunderbird profile and restart Thunderbird:", deck / "holon-mail.xpi")
