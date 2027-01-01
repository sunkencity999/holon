#!/usr/bin/env python3
"""Forward one scalar from an ESP32 or Home Assistant to one Living Deck key."""
import argparse
import getpass
import http.client
import json
import math
import os
import re
import sys
import time
from urllib.parse import urlsplit

if __package__:
    from .holon_deck import MiniWS
else:
    from holon_deck import MiniWS

UNITS = {"temperature": "°C", "humidity": "%", "light": "lx", "pressure": "hPa", "presence": None}


def scalar(metric, state):
    unit = state.get("a", {}).get("unit_of_measurement")
    value = state.get("s")
    if metric == "presence":
        if state.get("a", {}).get("device_class") != "occupancy":
            return None
        return {"on": 1, "off": 0}.get(value)
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    if not math.isfinite(number):
        return None
    if metric == "temperature" and unit == "°F":
        return (number - 32) * 5 / 9
    if metric == "pressure" and unit == "Pa":
        return number / 100
    return number if unit == UNITS[metric] else None


def update(state, event, entity):
    """Apply one HA compressed state change. Never forward metadata."""
    if entity in event.get("r", []):
        state.clear()
    added = event.get("a", {}).get(entity)
    if added:
        state.clear()
        state.update(added)
    patch = event.get("c", {}).get(entity, {})
    changes = patch.get("+", {})
    attrs = state.setdefault("a", {})
    attrs.update(changes.get("a", {}))
    for name in patch.get("-", {}).get("a", []):
        attrs.pop(name, None)
    if "s" in changes:
        state["s"] = changes["s"]
    return bool(added or "s" in changes or "lu" in changes)


def home(url, entity, metric, access):
    if os.environ.get("HOLON_INSECURE") == "1":
        raise PermissionError("Strict certificate validation required")
    ws = MiniWS(url)
    ws.connect()
    try:
        if ws.recv().get("type") != "auth_required":
            raise ConnectionError("Missing Home Assistant handshake")
        ws.send({"type": "auth", "access_token": access})
        if ws.recv().get("type") != "auth_ok":
            raise PermissionError("Home Assistant rejected authorization")
        ws.send({"id": 1, "type": "subscribe_entities", "entity_ids": [entity]})
        state = {}
        while True:
            msg = ws.recv()
            if msg.get("id") != 1:
                continue
            if msg.get("success") is False:
                raise PermissionError("Entity subscription refused")
            if msg.get("type") == "event" and update(state, msg["event"], entity):
                yield scalar(metric, state)
    finally:
        ws.close()


def serial_lines(lines, metric):
    for line in lines:
        if len(line) > 512:
            continue
        try:
            record = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if isinstance(record, dict):
            value = record.get(metric)
            if type(value) in (int, float) and math.isfinite(value):
                yield value


def send(port, key, value):
    # Never follow redirects, consult browser credentials or use a proxy.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("POST", "/holon-event", json.dumps({"value": value}, allow_nan=False),
                     {"Content-Type": "application/json", "Authorization": "Bearer " + key})
        if conn.getresponse().status != 202:
            raise PermissionError("Observation refused. Check key, cadence, range and Heartbeat.")
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("metric", choices=UNITS)
    parser.add_argument("--port", type=int, default=7749)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--usb", help="Serial device at 115200 baud, or - for JSON lines on stdin")
    source.add_argument("--home", help="wss://host/api/websocket")
    parser.add_argument("--entity")
    args = parser.parse_args()
    if not 0 < args.port <= 65535:
        parser.error("Invalid loopback port")
    key = os.environ.get("HOLON_SENSOR_KEY") or getpass.getpass("Living Deck sensor key: ")
    if not re.fullmatch("[0-9a-f]{64}", key):
        parser.error("Expected a sensor key")
    if args.home:
        u = urlsplit(args.home)
        if not (u.hostname and not u.username and not u.password and not u.query and not u.fragment
                and u.path == "/api/websocket" and (u.scheme == "wss" or
                (u.scheme == "ws" and u.hostname in ("127.0.0.1", "::1")))):
            parser.error("Use wss://host/api/websocket or a loopback WebSocket")
        if not re.fullmatch(r"(binary_sensor|sensor)\.[a-z0-9_]+", args.entity or ""):
            parser.error("Select exactly one sensor entity")
        access = os.environ.get("HA_TOKEN") or getpass.getpass("Home Assistant access token: ")
        stream = home(args.home, args.entity, args.metric, access)
    elif args.usb == "-":
        stream = serial_lines(sys.stdin.buffer, args.metric)
    else:
        try:
            import serial
        except ImportError:
            parser.error("Install pyserial for direct USB or pipe JSON to --usb -")
        device = serial.Serial(args.usb, 115200, timeout=3)
        stream = serial_lines(iter(lambda: device.readline(513), None), args.metric)
    last = -math.inf
    for value in stream:
        if value is not None and time.monotonic() - last >= 60:
            send(args.port, key, value)
            last = time.monotonic()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, http.client.HTTPException):
        sys.exit("Sensor link unavailable or refused. Check the source, key, cadence and Heartbeat.")
