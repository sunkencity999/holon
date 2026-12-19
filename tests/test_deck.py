"""The deck's behavior: rendering, approvals, and what happens to the
conversation when the mind underneath it changes."""

import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest

sys.dont_write_bytecode = True  # tests must not leave __pycache__ in what gets staged
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "deck"))

import holon_deck  # noqa: E402
from fakes import FakeEngine, FakePRE, wait_for  # noqa: E402
from holon_deck import (EXIT_ERROR, EXIT_FULL, EXIT_NO_MIND, EXIT_SHALLOW, Deck, MiniWS, Out,  # noqa: E402
                        Reflex, doctor, engine_models, harness_turn, one_shot)

DEAD_PORT = 9  # discard: nothing listens here


class DeckCase(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="holon-test-")
        self.pre = None
        self.engine = None
        self.deck = None
        self.buf = None

    def tearDown(self):
        if self.deck:
            self.deck.stop()
        if self.pre:
            self.pre.stop()
        if self.engine:
            self.engine.stop()
        shutil.rmtree(self.home, ignore_errors=True)

    def make(self, harness=True, reflex=True, port=None, **kw):
        """A deck wired to fakes. Never touches a real harness or engine."""
        if harness and self.pre is None and port is None:
            self.pre = FakePRE(**kw.pop("pre", {}))
        if reflex and self.engine is None:
            self.engine = FakeEngine(**kw.pop("engine", {}))
        port = port or (self.pre.port if self.pre else DEAD_PORT)
        self.buf = io.StringIO()
        connect = None
        if harness:
            connect = lambda: MiniWS(f"ws://127.0.0.1:{port}/", ping_every=0.1,
                                     dead_after=0.6, connect_timeout=2.0)
        self.deck = Deck(
            connect=connect,
            reflex=Reflex(self.engine.url) if reflex else None,
            out=Out(self.buf, color=False),
            target=f"ws://127.0.0.1:{port}/",
            http_base=f"http://127.0.0.1:{port}" if self.pre else "",
            home=self.home, interactive=False, **kw)
        return self.deck

    def up(self, **kw):
        deck = self.make(**kw)
        deck.start()
        self.assertTrue(deck.ready.wait(5))
        return deck

    def settle(self, timeout=5.0):
        self.assertTrue(self.deck.settled.wait(timeout), "turn did not end:\n" + self.text)

    @property
    def text(self):
        return self.buf.getvalue()


class Conversation(DeckCase):
    def test_reply_is_rendered_as_conversation_not_protocol(self):
        deck = self.up()
        deck.handle_line("hello there\n")
        self.settle()
        self.assertIn("echo: hello there", self.text)
        self.assertNotIn('"type"', self.text)
        self.assertIn("3 tokens", self.text)
        self.assertIn("42.0 tok/s", self.text)
        self.assertEqual(deck.result, "full")

    def test_the_deck_names_the_mind_the_harness_is_wired_to(self):
        deck = self.up(pre={"model": "qwen-test"})
        self.assertEqual(deck.mind, "qwen-test")
        self.assertIn("(qwen-test)", self.text)
        self.assertEqual(deck.presence()["mind"], "qwen-test")

    def test_tool_activity_and_thinking_are_visible(self):
        deck = self.up()
        deck.handle_line("!think, then use a !tool")
        self.settle()
        self.assertIn("… thinking", self.text)
        self.assertNotIn("let me think", self.text)  # reasoning hidden by default
        self.assertIn("⚙ bash  ls -la", self.text)
        self.assertIn("↳ done: total 0", self.text)

    def test_a_step_that_failed_is_not_shown_as_done(self):
        deck = self.up()
        deck.handle_line("take a picture !fail")
        self.settle()
        self.assertIn("⚙ screenshot", self.text)
        self.assertIn("↳ failed: Error: screenshot is not possible here", self.text)
        self.assertNotIn("↳ done: Error", self.text)

    def test_reasoning_stream_can_be_shown(self):
        deck = self.up(show_thinking=True)
        deck.handle_line("!think about it")
        self.settle()
        self.assertIn("let me think", self.text)

    def test_a_line_typed_mid_turn_steers_instead_of_starting_a_second_turn(self):
        deck = self.up()
        deck.handle_line("!slow reply please")
        wait_for(lambda: self.pre.messages("message"))
        deck.handle_line("actually, be brief")
        self.settle()
        self.assertEqual(len(self.pre.messages("message")), 1)
        self.assertEqual(self.pre.messages("steer")[0]["content"], "actually, be brief")

    def test_cancel_ends_the_turn(self):
        deck = self.up()
        deck.handle_line("!slow reply with many words to cancel")
        wait_for(lambda: "echo:" in self.text)
        deck.handle_line("/cancel")
        self.settle()
        self.assertIn("cancelled", self.text)
        self.assertIsNone(deck.turn)

    def test_a_harness_error_ends_the_turn(self):
        deck = self.up()
        deck.handle_line("!boom")
        self.settle()
        self.assertIn("provider exploded", self.text)
        self.assertIsNone(deck.turn)
        self.assertEqual(deck.result, "error")
        deck.handle_line("still works")
        self.settle()
        self.assertIn("echo: still works", self.text)

    def test_tier_command(self):
        deck = self.up()
        deck.handle_line("/tier fast")
        self.assertTrue(wait_for(lambda: "pinned to fast" in self.text))
        self.assertEqual(self.pre.messages("tier")[0]["tier"], "fast")


class Approvals(DeckCase):
    def ask(self, **kw):
        deck = self.up(**kw)
        deck.handle_line("please !confirm this")
        self.assertTrue(wait_for(lambda: deck.pending), self.text)
        return deck

    def test_the_request_shows_what_is_being_approved(self):
        self.ask()
        self.assertIn("APPROVAL REQUESTED", self.text)
        self.assertIn("process_kill", self.text)
        self.assertIn("4242", self.text)  # the arguments, not just the tool name
        self.assertEqual(self.deck.presence()["state"], "asking")

    def test_y_approves(self):
        deck = self.ask()
        deck.handle_line("y")
        self.settle()
        self.assertTrue(self.pre.messages("confirm")[0]["approved"])
        self.assertIn("approved — process_kill", self.text)
        self.assertEqual(deck.pending, {})

    def test_n_and_a_bare_enter_deny(self):
        deck = self.ask()
        deck.handle_line("\n")
        self.settle()
        self.assertFalse(self.pre.messages("confirm")[0]["approved"])
        self.assertIn("denied — process_kill", self.text)

    def test_anything_else_is_neither_an_answer_nor_a_message(self):
        deck = self.ask()
        deck.handle_line("wait, what does that do?")
        self.assertEqual(self.pre.messages("confirm"), [])
        self.assertEqual(len(self.pre.messages("message")), 1)
        self.assertTrue(deck.pending)
        self.assertIn("answer y or n", self.text)
        deck.handle_line("n")
        self.settle()
        self.assertFalse(self.pre.messages("confirm")[0]["approved"])

    def test_an_expired_request_does_not_swallow_the_next_thing_said(self):
        # The harness auto-denies after its window; the original client kept
        # the request pending forever and ate the next line as a "DENIED".
        saved = holon_deck.CONFIRM_TTL
        holon_deck.CONFIRM_TTL = 0.2
        try:
            deck = self.ask(pre={"confirm_wait": 0.4})
            self.settle()
            self.assertTrue(wait_for(lambda: not deck.pending))
            self.assertIn("approval window closed", self.text)
            deck.handle_line("carry on")
            self.settle()
            self.assertEqual(self.pre.messages("confirm"), [])
            self.assertEqual(self.pre.messages("message")[-1]["content"], "carry on")
        finally:
            holon_deck.CONFIRM_TTL = saved

    def test_a_request_resolved_elsewhere_is_cleared(self):
        deck = self.ask(pre={"confirm_wait": 0.3})  # e.g. answered from the dashboard
        self.settle()
        self.assertEqual(deck.pending, {})
        self.assertIn("↳ skipped", self.text)


class LayeredCognition(DeckCase):
    def test_link_drop_mid_turn_goes_shallow_and_loses_nothing(self):
        deck = self.up()
        deck.handle_line("!drop the link now")
        self.assertTrue(wait_for(lambda: deck.result == "reflex"), self.text)
        self.assertIn("link down", self.text)
        self.assertIn("going shallow", self.text)
        self.assertIn("reflex says: !drop the link now", self.text)  # answered anyway
        self.assertEqual(deck.deferred, ["!drop the link now"])       # and kept for the full mind
        self.assertIn("reflex layer · tiny-reflex", self.text)

    def test_the_reflex_layer_is_told_what_was_being_discussed(self):
        deck = self.up()
        deck.handle_line("the password is swordfish")
        self.settle()
        self.pre.pause()
        self.assertTrue(wait_for(lambda: deck.depth == "reflex"), self.text)
        deck.handle_line("what did I just tell you?")
        system = self.engine.requests[-1]["messages"][0]["content"]
        self.assertIn("the password is swordfish", system)
        self.assertIn("echo: the password is swordfish", system)

    def test_the_full_mind_is_caught_up_when_the_link_returns(self):
        deck = self.up()
        deck.handle_line("hello")
        self.settle()
        self.pre.pause()
        self.assertTrue(wait_for(lambda: deck.depth == "reflex"), self.text)
        self.assertEqual(deck.presence()["state"], "shallow")
        deck.handle_line("what is two plus two")   # answered shallow
        deck.handle_line("check the disk")         # reflex defers it
        self.assertEqual(deck.deferred, ["check the disk"])
        self.pre.resume()
        self.assertTrue(wait_for(lambda: deck.depth == "full", timeout=8), self.text)
        self.assertIn("link restored", self.text)
        self.assertIn("1 deferred request(s) waiting", self.text)
        before = len(self.pre.messages("message"))
        deck.handle_line("/flush")
        self.settle()
        sent = self.pre.messages("message")[before]["content"]
        self.assertIn("deck note", sent)
        self.assertIn("me: what is two plus two", sent)            # what it missed
        self.assertIn("reflex: reflex says: what is two plus two", sent)
        self.assertIn("1. check the disk", sent)                   # what was queued
        self.assertEqual(deck.deferred, [])
        self.assertEqual(deck.missed, [])
        # The note rides exactly once.
        deck.handle_line("thanks")
        self.settle()
        self.assertEqual(self.pre.messages("message")[-1]["content"], "thanks")

    def test_a_dead_but_open_link_is_noticed(self):
        deck = self.up()
        deck.handle_line("!freeze")
        self.assertTrue(wait_for(lambda: deck.result == "reflex", timeout=6), self.text)
        self.assertIn("silent", self.text)
        self.assertEqual(deck.deferred, ["!freeze"])

    def test_no_harness_at_start_begins_shallow(self):
        deck = self.up(port=DEAD_PORT)
        self.assertEqual(deck.depth, "reflex")
        self.assertIn("no harness at", self.text)
        deck.handle_line("anyone home?")
        self.assertIn("reflex says: anyone home?", self.text)
        self.assertEqual(deck.result, "reflex")

    def test_nothing_reachable_queues_and_the_queue_survives_a_restart(self):
        deck = self.up(port=DEAD_PORT, reflex=False)
        self.assertEqual(deck.presence()["state"], "offline")
        deck.handle_line("remember to rotate the keys")
        self.assertIn("queued for the full mind (1 waiting)", self.text)
        deck.stop()
        again = Deck(connect=None, reflex=None, out=Out(io.StringIO(), color=False), home=self.home)
        self.assertEqual(again.deferred, ["remember to rotate the keys"])
        mode = os.stat(os.path.join(self.home, "deferred.json")).st_mode & 0o777
        self.assertEqual(mode, 0o600)

    def test_reflex_only_deck(self):
        deck = self.up(harness=False)
        self.assertEqual(deck.depth, "reflex")
        for i in range(15):
            deck.handle_line(f"line {i}")
        self.assertIn("reflex says: line 14", self.text)
        # The original never trimmed its history (it deleted from a copy).
        self.assertLessEqual(len(self.engine.requests[-1]["messages"]), 22)
        self.assertEqual(deck.deferred, [])

    def test_reflex_model_prefers_one_that_is_already_loaded(self):
        self.engine = FakeEngine(models=("big-unloaded", "small-loaded"), loaded={"small-loaded": 8192})
        deck = self.up(harness=False)
        self.assertEqual(deck.reflex.model, "small-loaded")

    def test_an_unauthorized_deck_is_told_why(self):
        deck = self.up(pre={"refuse": 401}, reflex=False)
        self.assertIn("enforces a token", self.text)
        self.assertTrue(deck.fatal)

    def test_presence_file_follows_the_deck(self):
        path = os.path.join(self.home, "presence.json")
        deck = self.up(state_file=path)
        def read():
            with open(path) as f:
                return json.load(f)
        self.assertEqual(read()["state"], "listening")
        self.assertEqual(read()["depth"], "full")
        deck.handle_line("please !confirm")
        self.assertTrue(wait_for(lambda: read()["state"] == "asking"))
        deck.handle_line("n")
        self.settle()
        self.assertTrue(wait_for(lambda: read()["state"] == "listening"))
        self.pre.pause()
        self.assertTrue(wait_for(lambda: read()["state"] == "shallow"))
        self.assertEqual(read()["mind"], "tiny-reflex")


class OneShot(DeckCase):
    def shot(self, text, **kw):
        out, err = io.StringIO(), io.StringIO()
        deck = self.make(oneshot=True, **kw)
        deck.out = Out(out, err, color=False)
        code = one_shot(deck, text, timeout=5)
        return code, out.getvalue(), err.getvalue()

    def test_full_mind_reply_is_all_that_reaches_stdout(self):
        code, out, err = self.shot("ping with a !tool")
        self.assertEqual(code, EXIT_FULL)
        self.assertEqual(out, "echo: ping with a !tool\n")
        self.assertIn("⚙ bash", err)

    def test_shallow_answers_are_flagged_by_exit_code(self):
        code, out, err = self.shot("ping", port=DEAD_PORT)
        self.assertEqual(code, EXIT_SHALLOW)
        self.assertEqual(out, "reflex says: ping\n")
        self.assertIn("reflex layer", err)

    def test_no_mind_is_an_error_and_nothing_is_queued(self):
        code, out, _ = self.shot("ping", port=DEAD_PORT, reflex=False)
        self.assertEqual(code, EXIT_NO_MIND)
        self.assertEqual(out, "")
        self.assertFalse(os.path.exists(os.path.join(self.home, "deferred.json")))

    def test_a_turn_closed_without_a_word_is_not_an_answer(self):
        self.pre = FakePRE()
        self.pre.router["enabled"] = True     # PRE's default: a new session's short message → fast tier
        code, out, err = self.shot("hello")
        self.assertEqual(code, EXIT_ERROR)
        self.assertEqual(out, "")
        self.assertIn("without saying anything", err)

    def test_nobody_is_at_the_key_so_approvals_are_denied(self):
        code, out, err = self.shot("please !confirm")
        self.assertEqual(code, EXIT_FULL)
        self.assertFalse(self.pre.messages("confirm")[0]["approved"])
        self.assertIn("nobody is at the key", err)
        self.assertEqual(out, "denied\n")


class Doctor(DeckCase):
    def run_doctor(self, model, engine_models_=("real-model",)):
        self.engine = FakeEngine(models=engine_models_, quirk_200=True, loaded={"real-model": 8192})
        self.pre = FakePRE(model=model, engine_url=self.engine.url + "/v1")
        lines = []
        code = doctor(f"http://127.0.0.1:{self.pre.port}", say=lines.append)
        return code, "\n".join(lines)

    def test_a_wired_model_the_engine_does_not_serve_is_caught(self):
        # The live deck was wired to the placeholder id "holon"; LM Studio
        # refuses it, so every request failed while the installer said ✓.
        code, report = self.run_doctor("holon")
        self.assertEqual(code, 1)
        self.assertIn('"holon" is not served', report)
        self.assertIn("real-model", report)

    def test_a_healthy_deck_passes_and_is_measured(self):
        code, report = self.run_doctor("real-model")
        self.assertEqual(code, 0, report)
        self.assertIn("carries real-model", report)
        self.assertIn("first token", report)

    def test_a_context_budget_larger_than_the_loaded_model_is_flagged(self):
        code, report = self.run_doctor("real-model")
        self.assertIn("budgets 131072 tokens but the engine loaded 8192", report)

    def test_a_full_class_deck_on_a_lean_model_gets_an_advisory(self):
        # "Within budget" is not "enough": a full-class deck whose engine holds
        # only 8192 tokens will meet the ceiling in a working session. The
        # doctor advises; it does not fail the deck for a deliberate choice.
        old_home = os.environ.get("HOME")
        os.environ["HOME"] = self.home
        try:
            os.makedirs(os.path.join(self.home, ".pre"))
            with open(os.path.join(self.home, ".pre", "holon-deck.json"), "w") as f:
                json.dump({"body": {"class": "full"}}, f)
            code, report = self.run_doctor("real-model")
        finally:
            if old_home is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = old_home
        self.assertIn("deserves at least 32768", report)
        self.assertEqual(code, 0, "the advisory does not fail an answering deck")

    def run_turn(self, timeout=20.0, **pre):
        """The doctor as `--doctor` runs it: with a way to send a real message."""
        self.engine = FakeEngine(models=("real-model",), quirk_200=True, loaded={"real-model": 8192})
        self.pre = FakePRE(model="real-model", engine_url=self.engine.url + "/v1", **pre)
        return self.turn_again(timeout)

    def turn_again(self, timeout=20.0):
        lines = []
        code = doctor(f"http://127.0.0.1:{self.pre.port}", say=lines.append, turn_timeout=timeout,
                      connect=lambda: MiniWS(f"ws://127.0.0.1:{self.pre.port}/"))
        return code, "\n".join(lines)

    def test_a_real_turn_goes_through_the_harness_and_leaves_nothing_behind(self):
        code, report = self.run_turn()
        self.assertEqual(code, 0, report)
        self.assertIn("a message through the harness came back", report)
        self.assertIn("standard tier", report)
        # It ran in a session of its own — not the person's conversation —
        # and that session is gone again.
        used = self.pre.messages("switch_session")[0]["sessionId"]
        self.assertTrue(used.startswith("holon:doctor"), used)
        self.assertEqual(self.pre.deleted, [used])
        self.assertEqual(self.pre.sessions, {})
        # It was named before the turn, so the harness spent no model calls
        # inventing a title for a session that was about to be deleted.
        self.assertEqual(self.pre.titled, [])

    def test_a_turn_that_comes_back_empty_fails_the_deck(self):
        # Found on a new Linux deck: the engine answered, the installer said
        # ready, and the first "hello" printed nothing. PRE's router had sent
        # it to a fast tier that calls a fixed Ollama model the deck never had.
        self.engine = FakeEngine(models=("real-model",), quirk_200=True, loaded={"real-model": 8192})
        self.pre = FakePRE(model="real-model", engine_url=self.engine.url + "/v1")
        self.pre.router["enabled"] = True
        code, report = self.turn_again()
        self.assertEqual(code, 1, report)
        self.assertIn("came back empty (fast tier)", report)
        self.assertIn('"pre-gemma4-fast"', report)
        self.assertIn("the engine answers, but short messages never reach the mind", report)
        self.assertNotIn("and it answers", report)
        self.assertEqual(len(self.pre.deleted), 1)

    def test_a_mind_beside_the_harness_is_checked_by_asking_the_harness(self):
        # holon's own mind tier is reachable only on the deck's network, by a
        # compose service name. From outside, the one real check is a turn.
        self.pre = FakePRE(model="in-a-box", engine_url="http://mind:8080/v1")
        code, report = self.turn_again()
        self.assertEqual(code, 0, report)
        self.assertIn("a message through the harness came back", report)
        self.assertIn("carries in-a-box — and it answers", report)
        self.pre.router["enabled"] = True
        code, report = self.turn_again()
        self.assertEqual(code, 1, report)
        self.assertIn("the wiring looks right, but short messages never reach the mind", report)

    def test_a_turn_that_never_finishes_is_cancelled_and_reported(self):
        self.engine = FakeEngine(models=("real-model",), quirk_200=True, loaded={"real-model": 8192})
        self.pre = FakePRE(model="real-model", engine_url=self.engine.url + "/v1")
        t0 = time.monotonic()
        turn = harness_turn(lambda: MiniWS(f"ws://127.0.0.1:{self.pre.port}/"),
                            f"http://127.0.0.1:{self.pre.port}", text="please !freeze", timeout=0.6)
        self.assertLess(time.monotonic() - t0, 5)
        self.assertEqual(turn["error"], "no reply within 0.6s")
        self.assertEqual(turn["reply"], "")

    def test_a_turn_that_runs_past_its_time_is_not_left_running(self):
        self.pre = FakePRE()
        turn = harness_turn(lambda: MiniWS(f"ws://127.0.0.1:{self.pre.port}/"),
                            text="!slow " + "word " * 60, timeout=0.5)
        self.assertEqual(turn["error"], "no reply within 0.5s")
        self.assertTrue(wait_for(lambda: self.pre.messages("cancel")))

    def test_an_error_from_the_harness_is_the_reason_given(self):
        self.engine = FakeEngine(models=("real-model",), quirk_200=True, loaded={"real-model": 8192})
        self.pre = FakePRE(model="real-model", engine_url=self.engine.url + "/v1")
        turn = harness_turn(lambda: MiniWS(f"ws://127.0.0.1:{self.pre.port}/"), text="!boom")
        self.assertEqual(turn["error"], "provider exploded")

    def test_no_harness(self):
        lines = []
        self.assertEqual(doctor(f"http://127.0.0.1:{DEAD_PORT}", say=lines.append), 1)
        self.assertIn("no harness", "\n".join(lines))

    def test_a_200_with_an_error_body_is_not_an_engine(self):
        # LM Studio answers 200 to any path, including the "//v1/models" the
        # installer used to probe — which is how the model id came back empty.
        self.engine = FakeEngine(quirk_200=True)
        self.assertEqual(engine_models(self.engine.url + "/v1"), ["tiny-reflex"])
        self.assertIsNone(engine_models(self.engine.url + "/v1/"))   # -> /v1//models
        self.assertIsNone(engine_models(self.engine.url + "/nope"))


if __name__ == "__main__":
    unittest.main()
