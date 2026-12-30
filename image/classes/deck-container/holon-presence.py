#!/usr/bin/env python3
"""holon-presence.py - "Holon is working" on a Linux screen.

Started by holon-presence.cjs while PRE operates this desktop. It draws a thin
border on every monitor and a small badge at the top of the main one, and
reads one file to know what to show:

  {"state":"working","at":<ms>}   the border and HOLON . WORKING
  {"state":"paused","at":<ms>}    amber, HOLON . PAUSED: the Stop latch is set
                                  (also shown while working, once it is set)
  {"state":"done","at":<ms>}      HOLON . DONE for a moment, Holon's window is
                                  brought to the front, and this leaves
  anything else, or a state that is ten seconds old: this leaves

  "hide":"<id>" beside working    Linux has no way to leave a window out of a
                                  screen capture, so the indicator is taken
                                  down while a desktop call runs; the id is
                                  written to <file>.hidden once it is down

The windows are never given the keyboard, and their input shape is empty: a
click goes to what is under them, so the agent's own clicks land where it
aimed. One key is watched, on X: Esc held for a second sets the Stop latch
(desktop-gate.json beside the file), as the companion's Stop does.

When Holon's window cannot be brought forward (a Wayland session, a deck open
as a tab), a desktop notification says the turn is done instead.

It needs python3-gi with GTK 3 (the same packages the companion's window
control needs) and an X display; a Wayland session is reached through
XWayland. Without them there is no indicator, and Holon is still brought
forward when the turn is done.

  holon-presence.py <file> [--no-return]
  holon-presence.py --selftest      draw it, say as JSON what was drawn, leave

For the tests: HOLON_PRESENCE_LOG names a file that is told what happens,
HOLON_PRESENCE_DECK the window class to look for in place of the deck's.
"""
import json
import os
import shutil
import subprocess
import sys
import time
import uuid

WORKING, FINISHED, HELD, GROUND = "#b48cff", "#5dff9e", "#ffb454", "#12141f"
WM_CLASS = os.environ.get("HOLON_PRESENCE_DECK") or "holon-deck"   # the class the deck's window carries (see ./holon)
EDGE = 4
HOLD = 1.0                       # seconds of Esc that mean Stop


def log(word):
    path = os.environ.get("HOLON_PRESENCE_LOG")
    if path:
        try:
            with open(path, "a", encoding="utf-8") as f:
                f.write(word + "\n")
        except OSError:
            pass


def read(path):
    """(state, age in ms, hide id, cue), or None when the file is caught between two writes."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return str(data.get("state", "")), time.time() * 1000 - float(data.get("at", 0)), str(data.get("hide") or ""), str(data.get("cue") or "")
    except (OSError, ValueError, TypeError, AttributeError):
        return None


def gate_of(path):
    return os.path.join(os.path.dirname(os.path.abspath(path)), "desktop-gate.json")


def latched(gate):
    """Whether the Stop latch is set. No file: armed. A file that cannot be read: not."""
    try:
        with open(gate, encoding="utf-8") as f:
            data = json.load(f)
        return not (isinstance(data.get("epoch"), str) and data.get("paused") is False)
    except FileNotFoundError:
        return False
    except (OSError, ValueError, TypeError, AttributeError):
        return True


def latch(gate):
    """Set the Stop latch, the way the companion does: a new epoch, in one move."""
    epoch = str(uuid.uuid4())
    tmp = gate + "." + epoch
    try:
        os.makedirs(os.path.dirname(gate), mode=0o700, exist_ok=True)
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"epoch": epoch, "paused": True, "reason": "key"}, f)
        os.replace(tmp, gate)
        return True
    except OSError:
        return False


class Esc:
    """Whether Esc is down, asked of the X server. Nothing is grabbed: the key
    still goes to whatever has the keyboard."""

    def __init__(self):
        self.ok = False
        if os.environ.get("WAYLAND_DISPLAY") or os.environ.get("XDG_SESSION_TYPE") == "wayland":
            return               # XWayland only knows the keys pressed in its own windows
        if not os.environ.get("DISPLAY"):
            return
        try:
            import ctypes
            import ctypes.util
            x = ctypes.CDLL(ctypes.util.find_library("X11") or "libX11.so.6")
            x.XOpenDisplay.restype = ctypes.c_void_p
            x.XOpenDisplay.argtypes = [ctypes.c_char_p]
            x.XKeysymToKeycode.restype = ctypes.c_ubyte
            x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
            x.XQueryKeymap.argtypes = [ctypes.c_void_p, ctypes.c_char * 32]
            self.x, self.keys = x, (ctypes.c_char * 32)()
            self.display = x.XOpenDisplay(None)
            if not self.display:
                return
            self.code = int(x.XKeysymToKeycode(self.display, 0xFF1B))
            self.ok = self.code > 0
        except (OSError, AttributeError):
            self.ok = False

    def down(self):
        if not self.ok:
            return False
        self.x.XQueryKeymap(self.display, self.keys)
        return bool(self.keys.raw[self.code >> 3] & (1 << (self.code & 7)))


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


def notify(title, body):
    """A desktop notification: over the session bus, or with notify-send."""
    try:
        import gi
        from gi.repository import Gio, GLib
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        bus.call_sync("org.freedesktop.Notifications", "/org/freedesktop/Notifications",
                      "org.freedesktop.Notifications", "Notify",
                      GLib.Variant("(susssasa{sv}i)", ("Holon", 0, "", title, body, [], {}, 8000)),
                      None, Gio.DBusCallFlags.NONE, 3000, None)
        return True
    except Exception:            # no gi, no session bus, nobody serving notifications
        pass
    try:
        if shutil.which("notify-send"):
            return subprocess.run(["notify-send", "-a", "Holon", title, body], timeout=5,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.SubprocessError):
        pass
    return False


def come_back():
    """The turn is done: Holon to the front, or word that it is done."""
    if show_holon():
        log("raised")
        return
    log("not raised")
    log("notified" if notify("Holon is done", "The answer is waiting in Holon.") else "not notified")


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
    """The windows are made out of sight, and put on the screen by show()."""

    def __init__(self, kit, hint=False):
        self.Gtk, self.Gdk, self.GLib, self.cairo = kit
        self.strips, self.label, self.badge = [], None, None
        self.hint = "  \u00b7  hold Esc to stop" if hint else ""
        self.shown, self.word = False, ""
        self.display = self.Gdk.Display.get_default()
        monitors = [self.display.get_monitor(i) for i in range(self.display.get_n_monitors())]
        for monitor in monitors:
            g = monitor.get_geometry()
            for x, y, w, h in ((g.x, g.y, g.width, EDGE), (g.x, g.y + g.height - EDGE, g.width, EDGE),
                               (g.x, g.y, EDGE, g.height), (g.x + g.width - EDGE, g.y, EDGE, g.height)):
                self.strips.append(self.window(x, y, w, h, WORKING))
        main = (self.display.get_primary_monitor() or monitors[0]).get_geometry() if monitors else None
        if main:
            w, h = 360, 28
            self.badge = self.window(main.x + (main.width - w) // 2, main.y + EDGE, w, h, GROUND)
            self.label = self.Gtk.Label()
            self.badge.add(self.label)
            self.label.show()
            self.say("WORKING", WORKING)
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
        win.resize(w, h)
        win.override_background_color(self.Gtk.StateFlags.NORMAL, self.colour(colour))
        win.realize()
        # No part of it takes the mouse.
        win.input_shape_combine_region(self.cairo.Region())
        return win

    def windows(self):
        return self.strips + ([self.badge] if self.badge else [])

    def show(self, on):
        if on == self.shown:
            return
        self.shown = on
        for win in self.windows():
            if on:
                win.show()
            else:
                win.hide()
        self.display.sync()          # on (or off) the screen before anyone is told so

    def say(self, word, colour, more=None):
        if word == self.word:
            return
        self.word = word
        tail = self.hint if more is None else more
        self.label.set_markup('<span foreground="%s" font_desc="Sans Bold 9">HOLON  \u00b7  %s%s</span>' % (colour, word, tail))
        for strip in self.strips:
            strip.override_background_color(self.Gtk.StateFlags.NORMAL, self.colour(colour))

    def close(self):
        for win in self.windows():
            win.destroy()


def selftest():
    kit = toolkit()
    esc = Esc()
    if not kit:
        print(json.dumps({"windows": 0, "toolkit": False, "stop_key": esc.ok}))
        return 0
    it = Indicator(kit, esc.ok)
    it.show(True)
    while kit[0].events_pending():
        kit[0].main_iteration()
    wins = it.windows()
    made = {"windows": len(wins), "visible": sum(1 for w in wins if w.get_visible()),
            "screens": it.screens, "toolkit": True, "text": it.label.get_text().replace("\u00b7", "."),
            "took_focus": any(w.is_active() for w in wins), "stop_key": esc.ok}
    it.show(False)
    made["hides"] = not any(w.get_visible() for w in wins)
    print(json.dumps(made))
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
    gate = gate_of(path)
    kit = toolkit()
    esc = Esc()
    it = Indicator(kit, esc.ok) if kit else None
    seen_state = {"done_at": None, "held": None, "ack": "", "was": ""}

    def told(word):
        if seen_state["was"] != word:
            seen_state["was"] = word
            log(word)

    def step():
        """False when it is time to leave."""
        seen = read(path)
        if seen is None:
            return True
        state, age, hide, cue = seen
        if state in ("working", "paused") and age < 10000:
            seen_state["done_at"] = None
            stopped = state == "paused" or latched(gate)
            if not stopped and esc.down():
                seen_state["held"] = seen_state["held"] or time.time()
                if time.time() - seen_state["held"] >= HOLD:
                    stopped = latch(gate)
                    seen_state["held"] = None
                    if stopped:
                        log("stopped")
            else:
                seen_state["held"] = None
            if it:
                if stopped:
                    it.say("PAUSED", HELD, "  \u00b7  holon resume")
                else:
                    it.say(cue if cue in ("LOOKING", "LOCATING", "ACTING") else "WORKING", WORKING)
                it.show(stopped or not hide)
            told("paused" if stopped else "hidden" if hide else "working")
            if hide and not stopped and hide != seen_state["ack"]:
                try:
                    with open(path + ".hidden", "w", encoding="utf-8") as f:
                        f.write(hide)
                    seen_state["ack"] = hide
                except OSError:
                    pass
            return True
        if state == "done":
            if seen_state["done_at"] is None:
                seen_state["done_at"] = time.time()
                if it:
                    it.say("DONE", FINISHED, "")
                    it.show(True)
                told("done")
                if back:
                    come_back()
                return True
            return time.time() - seen_state["done_at"] < 2.5
        return False

    if it:
        def tick():
            if step():
                return True
            it.close()
            kit[0].main_quit()
            return False
        tick()
        kit[2].timeout_add(60, tick)
        kit[0].main()
    else:
        while step():
            time.sleep(0.06)
    try:
        os.remove(path + ".hidden")
    except OSError:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
