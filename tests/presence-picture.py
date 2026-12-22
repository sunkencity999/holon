#!/usr/bin/env python3
"""Pictures of the Linux indicator, for a person to look at.

The tests ask the helper what it drew; this takes the screen's own word for
it. Run under an X server (CI: Xvfb), it starts holon-presence.py, walks it
through working, paused and done, and saves the whole screen each time:

  presence-picture.py <folder>
"""
import json
import os
import subprocess
import sys
import tempfile
import time

import gi
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk  # noqa: E402

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "image", "classes",
                      "deck-container", "holon-presence.py")


def main(out):
    os.makedirs(out, exist_ok=True)
    Gdk.init([])
    tmp = tempfile.mkdtemp(prefix="holon-picture-")
    state, gate = os.path.join(tmp, "presence.json"), os.path.join(tmp, "desktop-gate.json")

    def write(word):
        with open(state + ".tmp", "w") as f:
            json.dump({"state": word, "at": time.time() * 1000}, f)
        os.replace(state + ".tmp", state)

    def shot(name):
        root = Gdk.get_default_root_window()
        picture = Gdk.pixbuf_get_from_window(root, 0, 0, root.get_width(), root.get_height())
        picture.savev(os.path.join(out, name), "png", [], [])
        print("saved", name, picture.get_width(), "x", picture.get_height())

    write("working")
    helper = subprocess.Popen([sys.executable, HELPER, state, "--no-return"])
    time.sleep(3)
    shot("linux-working.png")
    with open(gate, "w") as f:
        json.dump({"paused": True, "epoch": "picture"}, f)
    write("working")
    time.sleep(1)
    shot("linux-paused.png")
    os.remove(gate)
    write("done")
    time.sleep(1)
    shot("linux-done.png")
    return helper.wait(timeout=20)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
