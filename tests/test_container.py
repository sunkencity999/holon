"""The container class without Docker: the installer's decisions (--dry-run),
the boot-time mind probe, and the dashboard server."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.dont_write_bytecode = True  # tests must not leave __pycache__ in what gets staged
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
CLASS = os.path.join(ROOT, "image", "classes", "deck-container")
sys.path.insert(0, HERE)

from fakes import FakeEngine, FakePRE  # noqa: E402

DEAD_PORT = "9"
# macOS ships bash 3.2 at /bin/bash; the installer has to run there.
BASH = "/bin/bash" if os.path.exists("/bin/bash") else shutil.which("bash")


class Installer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="holon-install-")
        self.engines = []

    def tearDown(self):
        for e in self.engines:
            e.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def engine(self, **kw):
        e = FakeEngine(**kw)
        self.engines.append(e)
        return e

    def plan(self, *args, ports=None, env=None):
        """Run install.sh --dry-run; return (exit code, PLAN fields, all output)."""
        full = {
            "PATH": os.environ["PATH"], "HOME": self.tmp,      # no ~/pre checkout
            "MODEL_DIR": os.path.join(self.tmp, "models"),
            "HOLON_PROBE_TIMEOUT": "2",
            # Never probe the real engines on this machine.
            "HOLON_OLLAMA_PORT": DEAD_PORT, "HOLON_LMSTUDIO_PORT": DEAD_PORT,
            "HOLON_LLAMACPP_PORT": DEAD_PORT,
        }
        for name, port in (ports or {}).items():
            full[f"HOLON_{name.upper()}_PORT"] = str(port)
        full.update(env or {})
        r = subprocess.run([BASH, os.path.join(CLASS, "install.sh"), "--dry-run", *args],
                           capture_output=True, text=True, env=full, stdin=subprocess.DEVNULL, timeout=60)
        out = r.stdout + r.stderr
        fields = {}
        for line in r.stdout.splitlines():
            if line.startswith("PLAN "):
                fields = dict(kv.split("=", 1) for kv in line[5:].split(" "))
        return r.returncode, fields, out

    def test_engine_flag_wires_a_real_model_id(self):
        # The bug that left the live deck unable to think: the probe hit
        # "//v1/models", LM Studio answered 200 with an error body, and the
        # model id silently fell back to the placeholder "holon".
        e = self.engine(models=("qwen-big", "other"), quirk_200=True)
        code, plan, out = self.plan("--engine", "lmstudio", ports={"lmstudio": e.port})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "lmstudio")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        self.assertEqual(plan["model"], "qwen-big")
        self.assertNotIn("//v1", " ".join(e.paths))

    def test_a_model_already_in_memory_is_preferred(self):
        e = self.engine(models=("on-disk", "in-memory"), loaded={"in-memory": 8192})
        code, plan, out = self.plan("--engine", "lmstudio", ports={"lmstudio": e.port})
        self.assertEqual(plan.get("model"), "in-memory", out)

    def test_ollama_model_is_found(self):
        # Ollama's /api/tags has "name", not "id" — the old probe never got one.
        e = self.engine(models=("qwen3:4b",))
        code, plan, out = self.plan("--engine", "ollama", ports={"ollama": e.port})
        self.assertEqual(plan.get("model"), "qwen3:4b", out)

    def test_without_a_terminal_the_first_detected_engine_is_used(self):
        # An agent or a CI job has no TTY; the old installer then wired nothing.
        e = self.engine(models=("solo",))
        code, plan, out = self.plan(ports={"llamacpp": e.port})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "llamacpp")
        self.assertEqual(plan["model"], "solo")
        self.assertIn("detected: llama.cpp server", out)

    def test_the_model_belongs_to_the_engine_that_was_picked(self):
        first = self.engine(models=("ollama-model",))
        second = self.engine(models=("lmstudio-model",))
        code, plan, out = self.plan("--engine", "ollama",
                                    ports={"ollama": first.port, "lmstudio": second.port})
        self.assertEqual(plan["model"], "ollama-model", out)

    def test_a_named_engine_that_is_down_is_an_error_not_a_placeholder(self):
        code, plan, out = self.plan("--engine", "ollama")
        self.assertNotEqual(code, 0)
        self.assertEqual(plan, {})
        self.assertIn("Ollama is not answering", out)

    def test_an_engine_with_no_models_says_so(self):
        e = self.engine(models=())
        code, _, out = self.plan("--engine", "ollama", ports={"ollama": e.port})
        self.assertNotEqual(code, 0)
        self.assertIn("serves no models yet", out)

    def test_endpoint_on_loopback_is_rewritten_for_the_container(self):
        e = self.engine(models=("remote-mind",))
        code, plan, out = self.plan("--endpoint", f"http://127.0.0.1:{e.port}")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "endpoint")
        self.assertEqual(plan["url"], f"http://host.docker.internal:{e.port}/v1")
        self.assertEqual(plan["model"], "remote-mind")

    def test_endpoint_accepts_a_v1_suffix_and_a_bare_host(self):
        e = self.engine(models=("m",))
        for typed in (f"http://localhost:{e.port}/v1", f"127.0.0.1:{e.port}/"):
            code, plan, out = self.plan("--endpoint", typed)
            self.assertEqual(plan.get("url"), f"http://host.docker.internal:{e.port}/v1", out)

    def test_a_lan_endpoint_passes_through_untouched(self):
        code, plan, out = self.plan("--endpoint", "http://10.255.255.1:8080", "--model", "big",
                                    env={"HOLON_PROBE_TIMEOUT": "1"})
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["url"], "http://10.255.255.1:8080/v1")
        self.assertEqual(plan["model"], "big")
        self.assertIn("not answering right now", out)

    def test_a_dead_endpoint_without_a_model_is_refused(self):
        code, plan, out = self.plan("--endpoint", f"http://127.0.0.1:{DEAD_PORT}")
        self.assertNotEqual(code, 0)
        self.assertIn("pass --model", out)

    def test_explicit_model_wins(self):
        e = self.engine(models=("a", "b"))
        code, plan, out = self.plan("--engine", "lmstudio", "--model", "b", ports={"lmstudio": e.port})
        self.assertEqual(plan["model"], "b", out)

    def test_nothing_found_brings_up_a_harness_without_a_mind(self):
        code, plan, out = self.plan()
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "none")
        self.assertEqual(plan["url"], "")
        self.assertIn("no inference engine detected", out)

    def test_loopback_is_the_default_binding_and_lan_is_loud(self):
        code, plan, out = self.plan("--engine", "none")
        self.assertEqual(plan["bind"], "127.0.0.1")
        self.assertNotIn("does not authenticate", out)
        code, plan, out = self.plan("--engine", "none", "--lan")
        self.assertEqual(plan["bind"], "0.0.0.0")
        self.assertIn("does not authenticate network clients", out)
        code, plan, out = self.plan("--engine", "none", "--bind", "10.0.0.2")
        self.assertEqual(plan["bind"], "10.0.0.2")

    def test_containerized_mind_finds_the_one_model_in_the_models_dir(self):
        os.makedirs(os.path.join(self.tmp, "models"))
        open(os.path.join(self.tmp, "models", "tiny.gguf"), "w").close()
        code, plan, out = self.plan("--mind")
        self.assertEqual(code, 0, out)
        self.assertEqual(plan["engine"], "container")
        self.assertEqual(plan["url"], "http://mind:8080/v1")
        self.assertEqual(plan["model"], "tiny.gguf")
        self.assertEqual(plan["profiles"], "ambient,mind")

    def test_containerized_mind_without_a_model_is_refused(self):
        code, _, out = self.plan("--profile", "mind")
        self.assertNotEqual(code, 0)
        self.assertIn("needs a model", out)

    def test_two_sources_for_the_mind_is_a_contradiction(self):
        code, _, out = self.plan("--mind", "--endpoint", "http://10.0.0.5:8080")
        self.assertNotEqual(code, 0)
        self.assertIn("choose one", out)

    def test_unknown_arguments_are_refused(self):
        code, _, out = self.plan("--frobnicate")
        self.assertNotEqual(code, 0)
        self.assertIn("unknown argument", out)


class Scripts(unittest.TestCase):
    SCRIPTS = [os.path.join(CLASS, "install.sh"), os.path.join(CLASS, "entrypoint.sh"),
               os.path.join(ROOT, "image", "build.sh")]

    def test_scripts_parse_under_the_oldest_bash_we_support(self):
        for script in self.SCRIPTS:
            r = subprocess.run([BASH, "-n", script], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{script}: {r.stderr}")

    def test_no_bash_4_only_syntax_in_the_installer(self):
        # ${var,,} and friends abort bash 3.2 with "bad substitution".
        with open(os.path.join(CLASS, "install.sh")) as f:
            src = f.read()
        for needle in (",,}", "^^}", "declare -A", "mapfile", "readarray", "&>>"):
            self.assertNotIn(needle, src)

    @unittest.skipUnless(shutil.which("shellcheck"), "shellcheck not installed")
    def test_shellcheck_is_clean(self):
        r = subprocess.run(["shellcheck", "-S", "warning", *self.SCRIPTS], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout)


class MindProbe(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="holon-probe-")
        self.engine = None
        self.pre = None

    def tearDown(self):
        if self.engine:
            self.engine.stop()
        if self.pre:
            self.pre.stop()
        shutil.rmtree(self.home, ignore_errors=True)

    def run_probe(self, action, **env):
        full = {"PATH": os.environ["PATH"], "HOME": self.home, "MIND_WAIT": "0"}
        full.update(env)
        r = subprocess.run([sys.executable, os.path.join(CLASS, "mind_probe.py"), action],
                           capture_output=True, text=True, env=full, timeout=60)
        try:
            with open(os.path.join(self.home, ".pre", "holon-deck.json")) as f:
                identity = json.load(f)
        except OSError:
            identity = None
        return r, identity

    def context(self):
        try:
            with open(os.path.join(self.home, ".pre", "context")) as f:
                return f.read().strip()
        except OSError:
            return None

    def test_a_served_model_is_recognised_and_its_real_context_recorded(self):
        self.engine = FakeEngine(models=("the-mind", "other"), quirk_200=True, loaded={"the-mind": 163328})
        r, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1",
                                     MODEL_NAME="the-mind", ENGINE_NAME="lmstudio")
        mind = identity["mind"]
        self.assertTrue(mind["reachable"] and mind["served"])
        self.assertEqual(mind["context"], 163328)
        self.assertEqual(self.context(), "163328")   # what PRE will budget against
        self.assertIn("this deck carries the-mind", r.stdout)

    def test_a_placeholder_model_id_is_caught_at_boot(self):
        self.engine = FakeEngine(models=("the-mind",), quirk_200=True)
        r, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="holon")
        self.assertTrue(identity["mind"]["reachable"])
        self.assertFalse(identity["mind"]["served"])
        self.assertIn('serves no model called "holon"', r.stderr)
        self.assertIsNone(self.context())

    def test_an_unreachable_mind_is_recorded_as_such(self):
        r, identity = self.run_probe("probe", MIND_URL=f"http://127.0.0.1:{DEAD_PORT}/v1", MODEL_NAME="x")
        self.assertFalse(identity["mind"]["reachable"])
        self.assertIn("not reachable from inside this container", r.stderr)

    def test_auto_floats_with_whatever_the_engine_has_loaded(self):
        self.engine = FakeEngine(models=("cold", "warm"), loaded={"warm": 8192})
        _, identity = self.run_probe("probe", MIND_URL=self.engine.url + "/v1", MODEL_NAME="auto")
        self.assertEqual(identity["mind"]["model"], "warm")
        self.assertTrue(identity["mind"]["served"])

    def test_no_mind_configured_is_a_valid_identity(self):
        _, identity = self.run_probe("probe")
        self.assertIsNone(identity["mind"])
        self.assertEqual(identity["deck"]["class"], "deck-container")

    def test_wire_points_the_harness_at_the_mind_and_records_it(self):
        self.engine = FakeEngine(models=("the-mind",))
        self.pre = FakePRE()
        env = dict(MIND_URL=self.engine.url + "/v1", MODEL_NAME="the-mind", PRE_WEB_PORT=str(self.pre.port))
        self.run_probe("probe", **env)
        r, identity = self.run_probe("wire", **env)
        self.assertEqual(self.pre.posted, [{"base_url": self.engine.url + "/v1", "model": "the-mind",
                                            "api_key": "local"}])
        self.assertTrue(identity["mind"]["wired"])
        with open(os.path.join(self.home, ".pre", "holon-deck.json")) as f:
            raw = f.read()
        for needle in ('"reachable": true', '"served": true', '"wired": true'):
            self.assertIn(needle, raw)   # install.sh greps for exactly these


class Dashboard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="holon-ambient-")
        cls.pre = FakePRE(model="dash-mind")
        with open(os.path.join(cls.tmp, "token"), "w") as f:
            f.write("tok123\n")
        with open(os.path.join(cls.tmp, "identity.json"), "w") as f:
            json.dump({"deck": {"class": "deck-container"},
                       "mind": {"model": "boot-mind", "reachable": True}}, f)
        os.environ.update(AMBIENT_PRE_PORT=str(cls.pre.port),
                          AMBIENT_HARNESS=f"http://127.0.0.1:{cls.pre.port}",
                          HOLON_TOKEN_FILE=os.path.join(cls.tmp, "token"),
                          HOLON_IDENTITY_FILE=os.path.join(cls.tmp, "identity.json"))
        sys.path.insert(0, os.path.join(CLASS, "ambient"))
        import server
        cls.httpd = server.serve(0, "127.0.0.1")
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.pre.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path, host=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                                     headers={"Host": host} if host else {})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers), resp.read().decode()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, dict(e.headers), e.read().decode()

    def test_page_carries_its_connection_and_a_strict_policy(self):
        status, headers, body = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn(f'"ws": "ws://127.0.0.1:{self.pre.port}/?token=tok123"', body)
        self.assertNotIn("HOLON_CONFIG", body)
        self.assertNotIn("__NONCE__", body)
        csp = headers["Content-Security-Policy"]
        self.assertIn("frame-ancestors 'none'", csp)      # approve buttons cannot be framed
        self.assertIn("default-src 'none'", csp)          # the page fetches nothing a model names
        self.assertIn("script-src 'nonce-", csp)
        self.assertNotIn("unsafe-inline'; style", csp.split("script-src")[1].split(";")[0])

    def test_a_foreign_host_header_is_refused(self):
        # DNS rebinding: evil.example resolves to 127.0.0.1 and asks for the page.
        status, _, body = self.get("/", host="evil.example:7750")
        self.assertEqual(status, 403)
        self.assertNotIn("tok123", body)
        status, _, _ = self.get("/identity", host="evil.example")
        self.assertEqual(status, 403)

    def test_localhost_is_answered(self):
        self.assertEqual(self.get("/", host=f"localhost:{self.port}")[0], 200)

    def test_identity_reports_what_the_harness_is_wired_to_now(self):
        status, _, body = self.get("/identity")
        data = json.loads(body)
        self.assertEqual(data["live"]["model"], "dash-mind")     # live, from the harness
        self.assertEqual(data["mind"]["model"], "boot-mind")     # measured at boot
        self.assertEqual(data["deck"]["class"], "deck-container")

    def test_unknown_paths_are_not_the_page(self):
        self.assertEqual(self.get("/favicon.ico")[0], 404)

    def test_a_deep_link_can_fill_the_box_but_the_page_never_sends_it(self):
        with open(os.path.join(CLASS, "ambient", "index.html")) as f:
            page = f.read()
        prefill = page[page.index("(function prefill()"):page.index("paint();\nconnect();")]
        self.assertIn("box.value = decodeURIComponent", prefill)
        self.assertNotIn("submit", prefill)
        self.assertNotIn("ws.send", prefill)



def _first(*paths):
    for p in paths:
        if p and os.path.exists(os.path.expanduser(p)):
            return os.path.expanduser(p)
    return None


PUPPETEER = _first(os.environ.get("HOLON_PUPPETEER"), "~/pre/web/node_modules/puppeteer-core")
CHROME = _first(os.environ.get("HOLON_CHROME"),
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Chromium.app/Contents/MacOS/Chromium",
                shutil.which("chromium") or "", shutil.which("chromium-browser") or "",
                shutil.which("google-chrome") or "")


@unittest.skipUnless(shutil.which("node") and PUPPETEER and CHROME,
                     "needs node, puppeteer-core (HOLON_PUPPETEER) and Chrome (HOLON_CHROME)")
class DashboardInBrowser(unittest.TestCase):
    """The page itself, in a real browser: what a link, a model, and a stray
    keypress can and cannot make it do."""

    def test_dashboard_behaves_in_a_real_browser(self):
        env = dict(os.environ, HOLON_PUPPETEER=PUPPETEER, HOLON_CHROME=CHROME, HOLON_PYTHON=sys.executable)
        r = subprocess.run(["node", os.path.join(HERE, "browser", "dashboard.js")],
                           capture_output=True, text=True, timeout=180, env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("checks passed", r.stdout)


if __name__ == "__main__":
    unittest.main()
