"""Run in a private dbus-run-session and Xvfb, never against user windows."""
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib
import json
import os
import subprocess
import sys
import threading
import time

def fixture(title):
    win = Gtk.Window(title=title)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    win.add(box)
    name = Gtk.Entry()
    name.get_accessible().set_name("Display name")
    secret = Gtk.Entry()
    secret.set_visibility(False)
    secret.get_accessible().set_name("Private")
    check = Gtk.CheckButton(label="Enabled")
    button = Gtk.Button(label="Test")
    for child in (name, secret, check, button):
        box.add(child)
    win.show_all()
    return win, name, check, button


first = fixture("Holon fixture A")
second = fixture("Holon fixture B")
pressed = []
first[3].connect("clicked", lambda *_: pressed.append(True))
result = 1


def check():
    global result
    try:
        time.sleep(.6)
        for operation in ("replace", "toggle", "press", "stale"):
            with subprocess.Popen([sys.executable, "-I", sys.argv[1], "0"], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True) as helper:
                def request(op, **args):
                    print(json.dumps(dict(op=op, **args)), file=helper.stdin, flush=True)
                    return json.loads(helper.stdout.readline())
                rows = request("list")["windows"]
                index = next(i for i, row in enumerate(rows) if row["label"].endswith("Holon fixture A"))
                controls = request("select", index=index)["controls"]
                assert {row["label"] for row in controls} == {"Display name", "Enabled", "Test"}, controls
                action = operation if operation != "stale" else "replace"
                idx = next(i for i, row in enumerate(controls) if row["action"] == action)
                if operation == "stale":
                    GLib.idle_add(first[1].set_text, "user edit")
                    time.sleep(.3)
                reply = request("apply", index=idx, text="test", expires=time.time()*1000+2000)
                time.sleep(.35)
                if operation == "stale":
                    assert reply == {"error": "stale"} and first[1].get_text() == "user edit", reply
                elif operation == "press":
                    assert len(pressed) == 1 and not reply["verified"]
                else:
                    assert reply["verified"], reply
                assert not second[1].get_text() and not second[2].get_active()
                print(operation, "OK")
        result = 0
    finally:
        GLib.idle_add(Gtk.main_quit)


threading.Thread(target=check, daemon=True).start()
Gtk.main()
sys.exit(result)
