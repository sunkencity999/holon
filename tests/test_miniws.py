"""The WebSocket client, against a server that does the awkward-but-legal
things real ones do: speak first, fragment, ping with a payload, go silent."""

import os
import sys
import threading
import time
import unittest

sys.dont_write_bytecode = True  # tests must not leave __pycache__ in what gets staged
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "deck"))

from fakes import FakePRE, wait_for  # noqa: E402
from holon_deck import MiniWS, UpgradeRefused  # noqa: E402


def connect(pre, **kw):
    kw.setdefault("ping_every", 0.2)
    kw.setdefault("dead_after", 1.0)
    kw.setdefault("connect_timeout", 2.0)
    ws = MiniWS(f"ws://127.0.0.1:{pre.port}/", **kw)
    ws.connect()
    return ws


def read_turn(ws):
    """Collect one reply: (joined token text, the done event)."""
    text = []
    while True:
        msg = ws.recv()
        if msg["type"] == "token":
            text.append(msg["content"])
        elif msg["type"] == "done":
            return "".join(text), msg


class MiniWSTest(unittest.TestCase):
    def setUp(self):
        self.pre = None
        self.ws = None

    def tearDown(self):
        if self.ws:
            self.ws.close()
        if self.pre:
            self.pre.stop()

    def test_frame_sent_in_the_same_packet_as_the_handshake_is_kept(self):
        self.pre = FakePRE(greet_with_handshake=True)
        self.ws = connect(self.pre)
        self.assertEqual(self.ws.recv()["type"], "buddy_daemon_status")

    def test_reply_round_trip_and_client_frames_are_masked(self):
        self.pre = FakePRE()
        self.ws = connect(self.pre)
        self.ws.send({"type": "message", "content": "hello there"})
        text, done = read_turn(self.ws)
        self.assertEqual(text, "echo: hello there")
        self.assertEqual(done["stats"]["eval_count"], 3)
        self.assertEqual(self.pre.unmasked, 0)

    def test_fragmented_messages_are_reassembled_around_an_interleaved_ping(self):
        self.pre = FakePRE(fragment=True)
        self.ws = connect(self.pre)
        self.ws.send({"type": "message", "content": "split me up"})
        text, _ = read_turn(self.ws)
        self.assertEqual(text, "echo: split me up")
        self.assertTrue(wait_for(lambda: b"mid" in self.pre.pongs))

    def test_ping_payload_is_echoed_in_the_pong(self):
        self.pre = FakePRE(ping=b"heartbeat")
        self.ws = connect(self.pre)
        self.ws.send({"type": "message", "content": "hi"})
        read_turn(self.ws)
        self.assertTrue(wait_for(lambda: b"heartbeat" in self.pre.pongs))
        # ...and the stream is still in step afterwards.
        self.ws.send({"type": "message", "content": "again"})
        self.assertEqual(read_turn(self.ws)[0], "echo: again")

    def test_an_idle_link_stays_up(self):
        # The original client inherited its 15s connect timeout and died after
        # 15 idle seconds. Idle well past dead_after here, then talk.
        self.pre = FakePRE()
        self.ws = connect(self.pre, ping_every=0.1, dead_after=0.5)
        got = []
        reader = threading.Thread(target=lambda: got.append(read_turn(self.ws)), daemon=True)
        reader.start()
        time.sleep(1.2)
        self.assertTrue(reader.is_alive(), "reader died while idle")
        self.assertGreater(self.pre.pings, 3)
        self.ws.send({"type": "message", "content": "still here"})
        reader.join(3)
        self.assertEqual(got[0][0], "echo: still here")

    def test_a_silent_link_is_declared_dead(self):
        self.pre = FakePRE()
        self.ws = connect(self.pre, ping_every=0.1, dead_after=0.5)
        self.ws.recv()
        self.pre.frozen = True  # socket stays open; nothing answers, not even pings
        t0 = time.monotonic()
        with self.assertRaises(ConnectionError) as ctx:
            self.ws.recv()
        self.assertIn("silent", str(ctx.exception))
        self.assertLess(time.monotonic() - t0, 3.0)

    def test_large_messages_survive_both_directions(self):
        self.pre = FakePRE()
        self.ws = connect(self.pre)
        big = "x" * 200_000  # past the 16-bit length field, both ways
        self.ws.send({"type": "message", "content": big})
        text, _ = read_turn(self.ws)
        self.assertEqual(text, "echo: " + big)

    def test_a_refused_upgrade_carries_its_status(self):
        self.pre = FakePRE(refuse=401)
        with self.assertRaises(UpgradeRefused) as ctx:
            connect(self.pre)
        self.assertEqual(ctx.exception.status, 401)

    def test_a_server_that_is_not_a_websocket_is_rejected(self):
        self.pre = FakePRE(bad_accept=True)
        with self.assertRaises(ConnectionError):
            connect(self.pre)

    def test_token_travels_as_a_bearer_header_not_in_the_url(self):
        self.pre = FakePRE()
        self.ws = connect(self.pre, token="s3cret")
        self.ws.recv()
        self.assertEqual(self.pre.headers.get("authorization"), "Bearer s3cret")
        self.assertNotIn("origin", self.pre.headers)

    def test_server_close_is_reported(self):
        self.pre = FakePRE()
        self.ws = connect(self.pre)
        self.ws.recv()
        self.pre.drop_all()
        with self.assertRaises(ConnectionError):
            self.ws.recv()


if __name__ == "__main__":
    unittest.main()
