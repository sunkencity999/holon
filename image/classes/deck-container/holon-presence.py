#!/usr/bin/env python3
"""holon-presence.py - "Holon is working" on a Linux screen.

Started by holon-presence.cjs while PRE operates this desktop. It draws a thin
border on every monitor and a small badge at the top of the main one, and
reads one file to know what to show:

  {"state":"working","at":<ms>}   the border and HOLON . WORKING
  {"state":"done","at":<ms>}      HOLON . DONE for a moment, Holon's window is
                                  brought to the front, and this leaves
  anything else, or a "working" that is ten seconds old: this leaves

The windows are never given the keyboard, and their input shape is empty: a
click goes to what is under them, so the agent's own clicks land where it
aimed. Linux has no way to leave a window out of a screen capture, so the model
can see the border in its pictures; it is four pixels at the edges.

It needs python3-gi with GTK 3 (the same packages the companion's window
control needs) and an X display; a Wayland session is reached through
XWayland. Without them there is no indicator, and Holon is still brought
forward when the turn is done.

  holon-presence.py <file> [--no-return]
  holon-presence.py --selftest      draw it, say as JSON what was drawn, leave
"""
import json
import os
import shutil
import subprocess
import sys
import time

WORKING, FINISHED, GROUND = "#b48cff", "#5dff9e", "#12141f"
WM_CLASS = "holon-deck"          # the class the deck's window carries (see ./holon)
EDGE = 4


def read(path):
    """(state, age in ms), or None when the file is caught between two writes."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return str(data.get("state", "")), time.time() * 1000 - float(data.get("at", 0))
    except (OSError, ValueError, TypeError, AttributeError):
        return None


def show_holon():
    """Bring the deck's window to the front, where this desktop gives a way to."""
    if not os.environ.get("DISPLAY"):
        return False                 # a Wayland session keeps windows from each other
    try:
        if shutil.which("wmctrl"):
            return subprocess.run(["wmctrl", "-x", "-a", WM_CLASS], timeout=5,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
        if shutil.which("xdotool"):
            found = subprocess.run(["xdotool", "search", "--class", WM_CLASS], timeout=5,
                                   capture_output=True, text=True).stdout.split()
            if found:
                return subprocess.run(["xdotool", "windowactivate", found[-1]], timeout=5,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.SubprocessError):
        pass
    return False


def toolkit():
    """GTK 3, on X. None when this machine has no such thing."""
    if not os.environ.get("DISPLAY"):
        return None
    os.environ.setdefault("GDK_BACKEND", "x11")      # windows that may place themselves
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        gi.require_version("Gdk", "3.0")
        from gi.repository import Gdk, GLib, Gtk
        import cairo
    except (ImportError, ValueError):
        return None
    if not Gtk.init_check(sys.argv)[0]:
        return None
    return Gtk, Gdk, GLib, cairo


class Indicator:
    def __init__(self, kit):
        self.Gtk, self.Gdk, self.GLib, self.cairo = kit
        self.strips, self.label, self.badge = [], None, None
        display = self.Gdk.Display.get_default()
        monitors = [display.get_monitor(i) for i in range(display.get_n_monitors())]
        for monitor in monitors:
            g = monitor.get_geometry()
            for x, y, w, h in ((g.x, g.y, g.width, EDGE), (g.x, g.y + g.height - EDGE, g.width, EDGE),
                               (g.x, g.y, EDGE, g.height), (g.x + g.width - EDGE, g.y, EDGE, g.height)):
                self.strips.append(self.window(x, y, w, h, WORKING))
        main = (display.get_primary_monitor() or monitors[0]).get_geometry() if monitors else None
        if main:
            w, h = 230, 28
            self.badge = self.window(main.x + (main.width - w) // 2, main.y + EDGE, w, h, GROUND)
            self.label = self.Gtk.Label()
            self.badge.add(self.label)
            self.say("WORKING", WORKING)
            self.badge.show_all()
        self.screens = len(monitors)

    def colour(self, text):
        c = self.Gdk.RGBA()
        c.parse(text)
        return c

    def window(self, x, y, w, h, colour):
        # A popup: the window manager neither decorates it nor gives it the keyboard.
        win = self.Gtk.Window(type=self.Gtk.WindowType.POPUP)
        win.set_accept_focus(False)
        win.set_keep_above(True)
        win.set_default_size(w, h)
        win.move(x, y)
        win.override_background_color(self.Gtk.StateFlags.NORMAL, self.colour(colour))
        win.show_all()
        win.resize(w, h)
        # No part of it takes the mouse.
        win.input_shape_combine_region(self.cairo.Region())
        return win

    def say(self, word, colour):
        self.label.set_markup('<span foreground="%s" font_desc="Sans Bold 9">HOLON  \u00b7  %s</span>' % (colour, word))

    def tint(self, colour):
        for strip in self.strips:
            strip.override_background_color(self.Gtk.StateFlags.NORMAL, self.colour(colour))

    def close(self):
        for win in self.strips + ([self.badge] if self.badge else []):
            win.destroy()


def selftest():
    kit = toolkit()
    if not kit:
        print(json.dumps({"windows": 0, "toolkit": False}))
        return 0
    it = Indicator(kit)
    while kit[0].events_pending():
        kit[0].main_iteration()
    wins = it.strips + [it.badge]
    print(json.dumps({"windows": len(wins), "visible": sum(1 for w in wins if w.get_visible()),
                      "screens": it.screens, "toolkit": True, "text": it.label.get_text().replace("\u00b7", "."),
                      "took_focus": any(w.is_active() for w in wins)}))
    it.close()
    return 0


def main(argv):
    if "--selftest" in argv:
        return selftest()
    paths = [a for a in argv if not a.startswith("--")]
    if not paths:
        print(__doc__.strip().splitlines()[0], file=sys.stderr)
        return 2
    path, back = paths[0], "--no-return" not in argv
    kit = toolkit()
    it = Indicator(kit) if kit else None
    done_at = [None]

    def step():
        """False when it is time to leave."""
        seen = read(path)
        if seen is None:
            return True
        state, age = seen
        if state == "working" and age < 10000:
            if done_at[0] is not None:           # another turn began while this was saying goodbye
                done_at[0] = None
                if it:
                    it.tint(WORKING)
                    it.say("WORKING", WORKING)
            return True
        if state == "done":
            if done_at[0] is None:
                done_at[0] = time.time()
                if it:
                    it.tint(FINISHED)
                    it.say("DONE", FINISHED)
                if back:
                    show_holon()
                return True
            return time.time() - done_at[0] < 2.5
        return False

    if it:
        def tick():
            if step():
                return True
            it.close()
            kit[0].main_quit()
            return False
        kit[2].timeout_add(250, tick)
        kit[0].main()
    else:
        while step():
            time.sleep(0.25)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
