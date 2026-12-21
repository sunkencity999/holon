"""A one-window AT-SPI session. The process exits after one write attempt."""
import json
import sys
import time

try:
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
except (ImportError, ValueError):
    input()
    print('{"error":"missing"}', flush=True)
    sys.exit()

R, S = Atspi.Role, Atspi.StateType
owner = int(sys.argv[1])
Atspi.init()
Atspi.set_timeout(600, 1200)


def children(node, limit):
    for index in range(min(node.get_child_count(), limit)):
        child = node.get_child_at_index(index)
        if child is not None:
            yield child


def windows():
    for app in children(Atspi.get_desktop(0), 256):
        try:
            pid = app.get_process_id()
            if not pid or pid == owner:
                continue
            for win in children(app, 128):
                win.clear_cache()
                if win.get_role() not in (R.FRAME, R.DIALOG, R.WINDOW):
                    continue
                title = win.get_name()
                if title and win.get_state_set().contains(S.SHOWING):
                    yield (win, pid, f"{app.get_name()} ({pid}) · {title}")
        except Exception:
            continue


def snapshot(target):
    if target not in windows():
        raise ValueError()
    stack = [target[0]]
    rows = []
    for _ in range(900):
        if not stack or len(rows) >= 120:
            break
        node = stack.pop()
        node.clear_cache()
        role = node.get_role()
        states = node.get_state_set()
        if role == R.PASSWORD_TEXT or states.contains(S.DEFUNCT):
            continue
        if node != target[0] and role in (R.DIALOG, R.FRAME, R.WINDOW):
            continue
        stack.extend(reversed(list(children(node, 128))))
        if not all(states.contains(s) for s in (S.SHOWING, S.ENABLED, S.SENSITIVE)):
            continue
        name = node.get_name()
        if not name or not name.strip() or len(name) > 256 or node.get_process_id() != target[1]:
            continue
        if role in (R.TEXT, R.ENTRY) and states.contains(S.EDITABLE) and node.get_editable_text_iface():
            ti = node.get_text_iface()
            if ti and 0 <= Atspi.Text.get_character_count(ti) <= 4096:
                rows.append((node, name, "replace", Atspi.Text.get_text(ti, 0, -1)))
        elif role in (R.PUSH_BUTTON, R.CHECK_BOX, R.TOGGLE_BUTTON, R.RADIO_BUTTON, R.LINK, R.PAGE_TAB):
            action = node.get_action_iface()
            if action and Atspi.Action.get_n_actions(action) > 0:
                op = "toggle" if role in (R.CHECK_BOX, R.TOGGLE_BUTTON) else "press"
                rows.append((node, name, op, states.contains(S.CHECKED)))
    return rows


def dispatch(row, text, expires):
    node, _, op, old = row
    iface = node.get_editable_text_iface() if op == "replace" else node.get_action_iface()
    if time.time()*1000 >= expires:
        raise ValueError()
    if op == "replace":
        sent = Atspi.EditableText.set_text_contents(iface, text)
    else:
        sent = Atspi.Action.do_action(iface, 0)
    if sent and op != "press":
        for _ in range(6):
            time.sleep(.05)
            node.clear_cache()
            if op == "replace":
                if Atspi.Text.get_text(node.get_text_iface(), 0, -1) == text:
                    return True
            elif node.get_state_set().contains(S.CHECKED) != old:
                return True
    return False


def respond(**data):
    print(json.dumps(data), flush=True)


try:
    for line in sys.stdin:
        req = json.loads(line)
        if req["op"] == "list":
            choices = list(windows())[:120]
            respond(windows=[dict(label=x[2]) for x in choices])
        elif req["op"] == "select":
            selected = choices[req["index"]]
            controls = snapshot(selected)
            respond(controls=[dict(label=x[1], action=x[2]) for x in controls])
        elif req["op"] == "apply":
            if controls != snapshot(selected):
                raise ValueError()
            try:
                respond(verified=bool(dispatch(controls[req["index"]], req["text"], req["expires"])))
            except Exception:
                respond(verified=False)
            break
except Exception:
    respond(error="stale")
