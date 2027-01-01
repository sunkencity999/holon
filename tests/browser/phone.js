// Drives the deck's page at the sizes of phones, tablets and the windows between,
// in a real headless browser: does everything fit, can everything be pressed, and
// does the deck still do what it does.
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core HOLON_CHROME=… node tests/browser/phone.js python
//   HOLON_ENGINE=android/engine/build/install/holon-engine/bin/holon-engine … node tests/browser/phone.js engine
//
// "python" is the deck a computer runs (ambient/server.py behind a fake harness);
// "engine" is the deck the Android app carries (android/engine, run here on a
// desk JVM against a fake model server). The page is the same file in both.
//
// HOLON_PICTURES=<folder> keeps a picture of each size. Run through
// tests/test_android.py, or by hand as above.
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");
const puppeteer = require(process.env.HOLON_PUPPETEER);
const { fakeMind } = require("./fake-mind");

const DECK = process.argv[2] === "engine" ? "engine" : "python";
const LOOK = process.env.HOLON_DASH_THEME || "yako";
const YAKO = LOOK === "yako";
const PICTURES = process.env.HOLON_PICTURES || "";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const GATE = "phone-check-" + Math.random().toString(36).slice(2);

// The sizes, in CSS pixels, as a WebView or a browser reports them.
const VIEWS = [
  { name: "small phone", w: 320, h: 568, touch: true },
  { name: "phone", w: 360, h: 740, touch: true },
  { name: "large phone", w: 412, h: 915, touch: true },
  { name: "phone on its side", w: 844, h: 390, touch: true },
  { name: "half a split screen", w: 412, h: 420, touch: true },
  { name: "foldable, open", w: 673, h: 841, touch: true },
  { name: "tablet upright", w: 800, h: 1280, touch: true },
  { name: "tablet on its side", w: 1280, h: 800, touch: true },
  { name: "narrow desktop window", w: 480, h: 700, touch: false },
];

const results = [];
const check = (name, ok, detail) => {
  results.push(!!ok);
  console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const firstLine = (stream) => new Promise((res, rej) => {
  let buf = "";
  stream.on("data", (d) => { buf += d; const i = buf.indexOf("\n"); if (i >= 0) res(buf.slice(0, i)); });
  stream.on("end", () => rej(new Error("it ended before it said where it listens: " + buf)));
});

(async () => {
  const kids = [];
  let base, spy = null, mind = null, scratch = null;
  if (DECK === "engine") {
    mind = await fakeMind();
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "holon-phone-"));
    const engine = spawn(process.env.HOLON_ENGINE, ["--port", "0", "--data", scratch, "--ears", "what the device heard"],
      { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, HOLON_ENGINE_GATE: GATE } });
    kids.push(engine);
    base = "http://127.0.0.1:" + JSON.parse(await firstLine(engine.stdout)).port;
    // The engine starts in the look it ships. The plain page is chosen the way a person chooses it: in the settings.
    if (!YAKO) {
      await new Promise((res, rej) => {
        const body = JSON.stringify({ theme: LOOK });
        const r = http.request(base + "/settings", { method: "PUT", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Cookie: "holon_key=" + GATE } },
          (got) => { got.resume(); got.on("end", () => (got.statusCode === 200 ? res() : rej(new Error("the engine would not wear " + LOOK + ": HTTP " + got.statusCode)))); });
        r.on("error", rej); r.end(body);
      });
    }
  } else {
    const env = spawn(process.env.HOLON_PYTHON || "python3", [path.join(__dirname, "dashboard_env.py")], { stdio: ["ignore", "pipe", "inherit"] });
    kids.push(env);
    const ports = JSON.parse(await firstLine(env.stdout));
    base = "http://127.0.0.1:" + ports.ambient; spy = "http://127.0.0.1:" + ports.spy;
  }
  const done = () => { for (const k of kids) k.kill(); if (mind) mind.close(); if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); };

  const more = (process.env.HOLON_CHROME_ARGS || "").split(" ").filter(Boolean);
  // Use the child process pipe so startup does not depend on Chrome printing a WebSocket URL.
  const browser = await puppeteer.launch({ executablePath: process.env.HOLON_CHROME, headless: true, pipe: true,
    args: ["--no-first-run", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...more] })
    .catch((e) => {
      done();
      console.log("  FAIL the browser started  → " + JSON.stringify(String(e.message || e).split("\n").slice(0, 4).join(" ")));
      console.log("\n1 FAILED");
      process.exit(1);
    });
  const errors = [];
  const open = async (view) => {
    const p = await browser.newPage();
    await p.setViewport({ width: view.w, height: view.h, deviceScaleFactor: view.touch ? 2 : 1, ...(view.touch ? { isMobile: true, hasTouch: true } : {}) });
    if (view.touch) await p.setUserAgent(ANDROID);
    if (DECK === "engine") await p.setCookie({ name: "holon_key", value: GATE, url: base, httpOnly: true, sameSite: "Strict" });
    p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push("console: " + m.text()); });
    return p;
  };
  // Where a thing is, and whether it shows.
  const where = (p, sel) => p.evaluate((s) => {
    const n = document.querySelector(s);
    if (!n) return null;
    const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
    return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height,
             shown: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0 && !n.closest("[hidden]") };
  }, sel);
  // Can it be pressed where it is drawn: nothing over it, and not cut off by what holds it.
  const reach = (p, sel) => p.evaluate((s) => {
    const n = document.querySelector(s);
    if (!n) return false;
    const r = n.getBoundingClientRect(), x = r.left + r.width / 2;
    return [0.15, 0.5, 0.85].every((f) => { const hit = document.elementFromPoint(x, r.top + r.height * f); return !!hit && (hit === n || n.contains(hit)); });
  }, sel);
  const inside = (r, view) => !!r && r.shown && r.x >= -0.5 && r.r <= view.w + 0.5 && r.y >= -0.5 && r.b <= view.h + 0.5;
  const across = (r, view) => !!r && r.shown && r.x >= -0.5 && r.r <= view.w + 0.5;
  const apart = (a, b) => !a || !b || !a.shown || !b.shown || a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5;
  const sideways = (p) => p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
  const presence = (p) => p.evaluate(() => document.body.dataset.presence);
  const until = (p, want, ms = 10000) => p.waitForFunction((w) => document.body.dataset.presence === w, { timeout: ms }, want);
  const say = async (p, text) => { await p.focus("#box"); await p.keyboard.type(text); await p.keyboard.press("Enter"); };
  const picture = async (p, name) => {
    if (!PICTURES) return;
    fs.mkdirSync(PICTURES, { recursive: true });
    await p.screenshot({ path: path.join(PICTURES, [DECK, LOOK, name].join("-").replace(/[^a-z0-9-]+/gi, "_") + ".png") });
  };

  try {
    // ── the deck the app carries: its gate, and its connections page on a phone ──
    if (DECK === "engine") {
      const phone = VIEWS[1];
      const stranger = await browser.newPage();
      const refused = await stranger.goto(base + "/");
      check("a page without the app's key is turned away", refused.status() === 403, refused.status());
      await stranger.close();

      const p = await open(phone);
      await p.goto(base + "/connections");
      check("connections: nothing runs off the side of a phone", await sideways(p) <= 0, await sideways(p));
      check("connections: with nothing set up it says there is no mind", /no mind/i.test(await p.$eval("#chipword", (n) => n.textContent)));
      const kinds = await p.$$eval("#m-kinds button", (all) => all.map((b) => b.dataset.kind));
      check("connections: the kinds of mind a desk has are offered, and not a model on this device",
            kinds.join() === "openai,azure,anthropic,ollama", kinds);
      const small = await p.$$eval("button, a.btn, summary", (all) => all.filter((n) => n.offsetParent !== null && n.getBoundingClientRect().height < 38).map((n) => n.textContent.trim().slice(0, 30)));
      check("connections: everything that is pressed is large enough for a finger", small.length === 0, small);
      await picture(p, "connections-empty");

      await p.click('#m-kinds button[data-kind="anthropic"]');
      check("connections: Anthropic names its newest models to choose from",
            (await p.$$eval("#m-pick button", (all) => all.map((b) => b.textContent))).includes("claude-opus-5-5"));
      await p.click('#m-kinds button[data-kind="openai"]');
      await p.type("#m-url", "127.0.0.1:" + mind.address().port);          // typed the way people type it: no http://, no /v1
      await p.type("#m-model", "fake-mind");
      await p.type("#m-key", "sk-phone-check");
      await p.click("#m-save");
      await p.waitForFunction(() => /kept/.test(document.getElementById("m-note").textContent), { timeout: 10000 });
      check("connections: a mind is saved, and the deck says the server answers and serves it",
            /answers and serves/.test(await p.$eval("#m-note", (n) => n.textContent)), await p.$eval("#m-note", (n) => n.textContent));
      check("connections: the address is made whole", (await p.$eval("#m-url", (n) => n.value)) === "http://127.0.0.1:" + mind.address().port + "/v1",
            await p.$eval("#m-url", (n) => n.value));
      check("connections: the key is kept and not shown", (await p.$eval("#m-key", (n) => n.value)) === "" && /one is kept/.test(await p.$eval("#m-keyhas", (n) => n.textContent))
            && !(await p.content()).includes("sk-phone-check"));
      check("connections: the bar says the mind is wired", /fake-mind · wired/i.test(await p.$eval("#chipword", (n) => n.textContent)), await p.$eval("#chipword", (n) => n.textContent));
      check("connections: the models the server serves are offered", (await p.$$eval("#m-pick button", (all) => all.map((b) => b.textContent))).join() === "fake-mind,another-mind");
      // Test saves edits first. An accidental insertion must leave the working address in place.
      const working = await p.$eval("#m-url", (n) => n.value);
      await p.$eval("#m-url", (n) => n.setSelectionRange(10, 10));
      await p.type("#m-url", " stray words ");
      await p.click("#m-test");
      await p.waitForSelector("#m-note.bad", { timeout: 5000 });
      check("connections: Test explains an invalid address and keeps the edit for repair",
            /spaces/.test(await p.$eval("#m-note", (n) => n.textContent)) && (await p.$eval("#m-url", (n) => n.value)).includes("stray words"));
      await p.reload();
      check("connections: reopening still shows the working address", (await p.$eval("#m-url", (n) => n.value)) === working);
      await p.click("#m-test");
      await p.waitForFunction(() => /answered|did not answer/.test(document.getElementById("m-note").textContent), { timeout: 15000 });
      check("connections: a test request is answered by the mind", /it answered “echo: Reply with one word: ready/.test(await p.$eval("#m-note", (n) => n.textContent)),
            await p.$eval("#m-note", (n) => n.textContent));

      const toolsOn = () => p.$eval("#c-tag", (n) => n.textContent);
      const before = await toolsOn();
      await p.click('#c-tools button[data-tool="file_write"]');
      await p.waitForFunction((b) => document.getElementById("c-tag").textContent !== b, { timeout: 5000 }, before);
      check("connections: a tool is switched off", parseInt(await toolsOn(), 10) === parseInt(before, 10) - 1, [before, await toolsOn()]);
      await p.click('#c-tools button[data-tool="file_write"]');
      await p.waitForFunction((b) => document.getElementById("c-tag").textContent === b, { timeout: 5000 }, before);
      check("connections: and on again", (await toolsOn()) === before);
      await p.click('#c-confirm button[data-care="always"]');
      await p.waitForFunction(() => document.querySelector('#c-confirm button[data-care="always"]').getAttribute("aria-pressed") === "true", { timeout: 5000 });
      await p.click('#c-confirm button[data-care="risky"]');
      await p.waitForFunction(() => document.querySelector('#c-confirm button[data-care="risky"]').getAttribute("aria-pressed") === "true", { timeout: 5000 });
      check("connections: how careful the deck is can be changed and changed back", true);
      check("connections: still nothing off the side, with everything filled in", await sideways(p) <= 0, await sideways(p));
      await picture(p, "connections-wired");
      await p.click("#back");
      await p.waitForFunction(() => location.pathname === "/", { timeout: 5000 });
      check("connections: the way back is the deck", true);
      await p.close();
    }

    if (YAKO) {
      // Reuse one window: the label must also expand again after a resize.
      const p = await open(VIEWS[2]);
      await p.goto(base + "/");
      await until(p, "listening");
      for (const [width, height, deviceScaleFactor] of [[412,915,3],[673,841,2],[1152,768,2.5],[1440,960,2],[1024,620,1.5],[1512,982,2]]) {
        await p.setViewport({width, height, deviceScaleFactor, isMobile: true, hasTouch: true});
        await p.evaluate(async () => {
          // Exercise the wider type used when the condensed fonts aren't installed.
          document.body.style.setProperty("--yk-tech", "Arial, sans-serif");
          window.dispatchEvent(new Event("resize"));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const readout = await p.evaluate(() => {
          const box = selector => document.querySelector(selector).getBoundingClientRect();
          const stage = box(".yk-stage"), label = box("#yk-en"), icon = box("#mic svg");
          const d = Math.min(stage.width, stage.height);
          return { d, text: document.querySelector("#yk-en").innerText, width: label.width,
            centered: Math.abs((label.left + label.right) - (stage.left + stage.right)) < 3,
            gap: icon.top - label.bottom };
        });
        check("mic status stays centered and clear of the icon at " + width + "×" + height,
          readout.d >= 170 && /^(READY( · |\n))?MIC CLOSED$/.test(readout.text) &&
          readout.centered && readout.width <= readout.d * 0.45 + 1 && readout.gap >= 2, readout);
      }
      await p.close();
    }

    // ── the deck's page, at every size ──
    for (const view of VIEWS) {
      const tag = view.name + " " + view.w + "×" + view.h + ": ";
      const p = await open(view);
      await p.goto(base + "/");
      await until(p, "listening");
      await sleep(350);
      const narrow = view.w <= 992, low = view.h <= 480;
      const away = narrow || (view.w <= 1344 && low);                 // the readouts are put away
      const ringless = YAKO && view.w < 576 && low;                    // half a split screen: the ring gives way

      check(tag + "nothing runs off the side", await sideways(p) <= 0, await sideways(p));
      const st = await p.evaluate(() => window.holon.state());
      if (view.touch) check(tag + "the page knows it is on Android, on a screen you touch", st.system === "android" && st.touch === true, [st.system, st.touch]);
      if (view.touch) check(tag + "the box is not given the keyboard unasked", await p.evaluate(() => document.activeElement !== document.getElementById("box")));

      const box = await where(p, "#box"), go = await where(p, "#go"), mic = await where(p, "#mic");
      check(tag + "the box and the send button are on the screen, side by side", inside(box, view) && inside(go, view) && apart(box, go) && box.w >= 120, [box, go]);
      if (!ringless) check(tag + "the talk button is on the screen and large enough to hold", inside(mic, view) && mic.w >= 44 && mic.h >= 44, mic);
      if (YAKO) {
        const parts = {};
        for (const sel of [".yk-logo", "#presence", "#state", ".yk-clock", "#yk-full", ".yk-top", ".yk-foot", ".yk-stage", "#talkbar", "#door", "#talkset", "#fresh", ".yk-comm .yk-head"]) parts[sel] = await where(p, sel);
        const bar = [".yk-logo", "#presence", ".yk-clock", "#yk-full"].filter((s) => parts[s] && parts[s].shown);
        const clash = [];
        for (let i = 0; i < bar.length; i++) for (let j = i + 1; j < bar.length; j++) if (!apart(parts[bar[i]], parts[bar[j]])) clash.push([bar[i], bar[j]]);
        check(tag + "nothing in the top bar lies over anything else", clash.length === 0 && bar.every((s) => inside(parts[s], view)), clash.length ? clash : bar.map((s) => [s, parts[s]]));
        check(tag + "the presence word is whole", inside(parts["#state"], view) && parts["#state"].r <= parts["#presence"].r + 0.5, [parts["#state"], parts["#presence"]]);
        check(tag + "the foot is on the screen", inside(parts[".yk-foot"], view), parts[".yk-foot"]);
        if (!ringless) check(tag + "the ring has room", inside(parts[".yk-stage"], view) && Math.min(parts[".yk-stage"].w, parts[".yk-stage"].h) >= 76, parts[".yk-stage"]);
        const doors = ["#door", "#talkset"].filter((s) => parts[s] && parts[s].shown);
        check(tag + "the settings and the connections can be reached", doors.includes("#talkset") && doors.every((s) => inside(parts[s], view)) && apart(parts["#door"], parts["#talkset"]),
              doors.map((s) => [s, parts[s]]));
        check(tag + "a new conversation can be started", inside(parts["#fresh"], view) && parts["#fresh"].r <= parts[".yk-comm .yk-head"].r + 0.5, parts["#fresh"]);
        const cut = [];
        for (const sel of ["#yk-full", "#door", "#talkset", "#fresh", "#go", "#box", ".yk-foot", ...(ringless ? [] : ["#mic"])]) {
          if (parts[sel] !== undefined && !(parts[sel] && parts[sel].shown)) continue;
          if (!(await reach(p, sel))) cut.push(sel);
        }
        check(tag + "nothing that is pressed is cut off or covered", cut.length === 0, cut);
        if (view.touch) {
          const thin = ["#yk-full", "#door", "#talkset", "#fresh", "#go", ".yk-foot"].filter((s) => { const r = s === "#go" ? go : parts[s]; return r && r.shown && r.h < 39.5; });
          check(tag + "what is pressed is large enough for a finger", thin.length === 0, thin.map((s) => [s, s === "#go" ? go.h : parts[s].h]));
        }

        // The readouts: beside the core where there is room, a sheet from the foot where there is not.
        const side = await where(p, ".yk-side");
        if (away) {
          check(tag + "the readouts are put away", !side.shown && (await p.$eval(".yk-foot", (n) => n.getAttribute("role"))) === "button");
          await p.click(".yk-foot");
          await sleep(120);
          const sheet = await where(p, ".yk-side"), gauges = await p.$$eval(".yk-side .yk-g", (all) => all.filter((g) => g.getBoundingClientRect().height > 0 && !g.hidden).length);
          const rows = await p.$$eval(".yk-side .yk-g dl", (all) => all.filter((d) => getComputedStyle(d).display !== "none").length);
          check(tag + "the foot opens them as a sheet, with every readout in it", inside(sheet, view) && gauges >= 4 && rows >= 4, [sheet, gauges, rows]);
          check(tag + "the sheet says which mind the deck has", /fake-mind/.test(await p.$eval(".yk-side", (n) => n.textContent)));
          check(tag + "the sheet has a way to close it, on the screen", inside(await where(p, "#yk-shut"), view));
          await picture(p, view.name + "-sheet");
          check(tag + "the way back closes the sheet", (await p.evaluate(() => window.holon.back())) === true && !(await where(p, ".yk-side")).shown);
          check(tag + "and then has nothing left to close", (await p.evaluate(() => window.holon.back())) === false);
          await p.click(".yk-foot"); await sleep(80);
          await p.click("#yk-shut"); await sleep(80);
          check(tag + "its own button closes it too", !(await where(p, ".yk-side")).shown);
        } else {
          check(tag + "the readouts are on the screen, and the foot is not a button", side.shown && (await p.$eval(".yk-foot", (n) => n.getAttribute("role"))) === null);
        }
      }
      await picture(p, view.name);

      // The settings: reachable, closable, and without a talk key where there is no keyboard.
      await p.click("#talkset");
      await sleep(120);
      await p.evaluate(() => document.getElementById("setdone").scrollIntoView({ block: "nearest" }));
      await sleep(60);
      const panel = await where(p, "#settings"), doneBtn = await where(p, "#setdone");
      check(tag + "the settings open and their way out is on the screen", panel.shown && inside(doneBtn, view) && await sideways(p) <= 0, [panel, doneBtn]);
      check(tag + (view.touch ? "no talk key is offered where there are no keys" : "the talk key is offered"), (await where(p, "#keyrow")).shown === !view.touch);
      check(tag + "the way back closes the settings", (await p.evaluate(() => window.holon.back())) === true && !(await where(p, "#settings")).shown);

      // A turn, and an answer with things in it that do not wrap.
      await say(p, "hello there !long");
      await p.waitForFunction(() => /The end\.|echo: hello there/.test(document.getElementById("log").textContent), { timeout: 10000 });
      await until(p, "listening");
      const spill = await p.evaluate(() => { const log = document.getElementById("log"); return log.scrollWidth - log.clientWidth; });
      check(tag + "a turn is answered, and the answer stays inside the screen", spill <= 1 && await sideways(p) <= 0, [spill, await sideways(p)]);
      if (view.touch) {       // those words came from keys: a keyboard is in front of this screen after all
        await p.click("#talkset"); await sleep(100);
        check(tag + "once a keyboard has been seen, the talk key is offered", (await where(p, "#keyrow")).shown);
        await p.evaluate(() => window.holon.back());
      }

      // An approval: the one thing that must not be missed, or be hard to press.
      await say(p, "!confirm please");
      await p.waitForSelector(".ask:not(.closed) button.yes", { timeout: 10000 });
      await p.evaluate(() => document.querySelector(".ask:not(.closed)").scrollIntoView({ block: "end" }));
      await sleep(80);
      const ask = await where(p, ".ask:not(.closed)"), yes = await where(p, ".ask:not(.closed) button.yes"), no = await where(p, ".ask:not(.closed) button.no");
      check(tag + "an approval fits across the screen, with both answers apart and large enough",
            across(ask, view) && across(yes, view) && across(no, view) && apart(yes, no) && (!view.touch || (yes.h >= 40 && no.h >= 40)), [ask, yes, no]);
      await picture(p, view.name + "-approval");
      await p.click(".ask:not(.closed) button.no");
      await until(p, "listening");
      check(tag + "the answer is taken", (await p.$$(".ask:not(.closed)")).length === 0);

      // The keyboard on the screen: the window gets shorter while the box has the focus.
      if (view.touch) {
        await p.focus("#box");
        await p.setViewport({ width: view.w, height: Math.round(view.h * 0.55), deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await sleep(250);
        const short = { w: view.w, h: Math.round(view.h * 0.55) };
        const typing = await p.evaluate(() => document.body.classList.contains("typing"));
        const b2 = await where(p, "#box"), g2 = await where(p, "#go"), log = await where(p, "#log");
        check(tag + "with the keyboard up, the page says so", typing);
        check(tag + "with the keyboard up, the box and the send button stay on the screen", inside(b2, short) && inside(g2, short), [b2, g2]);
        if (YAKO && narrow) {
          check(tag + "with the keyboard up, what is left is the conversation's", !(await where(p, ".yk-core")).shown && log.h >= Math.min(90, short.h * 0.3), [log, short]);
        }
        check(tag + "with the keyboard up, nothing runs off the side", await sideways(p) <= 0);
        await picture(p, view.name + "-typing");
        await p.keyboard.type("typed with the keyboard up");
        await p.keyboard.press("Enter");
        await p.waitForFunction(() => /echo: typed with the keyboard up/.test(document.getElementById("log").textContent), { timeout: 10000 });
        check(tag + "a message typed that way is sent, and the box keeps the focus", await p.evaluate(() => document.activeElement === document.getElementById("box")));
        await until(p, "listening");
        await p.setViewport({ width: view.w, height: view.h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await p.evaluate(() => document.getElementById("box").blur());
        await sleep(250);
        check(tag + "with the keyboard away, the page is as it was", !(await p.evaluate(() => document.body.classList.contains("typing"))) && inside(await where(p, YAKO ? ".yk-foot" : "#talkbar"), view));
      }

      // The connections: a page of the deck's own where the deck carries its harness.
      if (DECK === "engine") {
        const door = await p.$eval("#door", (a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target"), hidden: a.hidden }));
        check(tag + "the connections are a page of this deck, opened in this window", !door.hidden && /\/connections$/.test(door.href) && door.target === null, door);
        await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click("#door")]);
        check(tag + "it opens, and nothing runs off its side", /\/connections$/.test(p.url()) && await sideways(p) <= 0, [p.url(), await sideways(p)]);
        check(tag + "it lists the conversation that was just had", (await p.$$("#t-list li.wide")).length >= 1);
        if (view === VIEWS[1]) await picture(p, "connections-after");
      } else {
        const door = await p.$eval("#door", (a) => ({ target: a.getAttribute("target"), hidden: a.hidden }));
        check(tag + "the connections still open PRE's own page, outside", door.hidden || door.target === "_blank", door);
      }
      await p.close();
    }

    // ── the device's own ears, a new conversation, and the list of them ──
    if (DECK === "engine") {
      const view = VIEWS[1], p = await open(view);
      await p.goto(base + "/");
      await until(p, "listening");
      await sleep(300);
      check("ears: the deck says the device itself hears", (await p.evaluate(() => window.holon.state().ears)).how === "device");
      const mic = await where(p, "#mic");
      await p.touchscreen.touchStart(mic.x + mic.w / 2, mic.y + mic.h / 2);
      await until(p, "hearing", 5000).catch(() => {});
      check("ears: holding the ring opens the device's ears", (await presence(p)) === "hearing", await presence(p));
      await sleep(500);
      await p.touchscreen.touchEnd();
      await p.waitForFunction(() => /what the device heard/.test(document.getElementById("log").textContent), { timeout: 8000 }).catch(() => {});
      check("ears: letting go sends what the device heard", /what the device heard/.test(await p.$eval("#log", (n) => n.textContent)));
      await until(p, "listening");

      await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click("#door")]);
      const rows = await p.$$eval("#t-list li.wide", (all) => all.length);
      await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click("#t-new")]);
      await until(p, "listening");
      await sleep(200);
      check("conversations: a new one starts empty", /\/$/.test(p.url()) && (await p.$$eval("#log .turn", (all) => all.length)) === 0);
      await say(p, "the second conversation");
      await p.waitForFunction(() => /echo: the second conversation/.test(document.getElementById("log").textContent), { timeout: 10000 });
      await until(p, "listening");
      await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click("#door")]);
      const now = await p.$$eval("#t-list li.wide", (all) => all.map((li) => ({ title: li.querySelector(".name").textContent, on: li.querySelector(".name").classList.contains("on") })));
      check("conversations: both are listed, and the one in use is marked", now.length === rows + 1 && now.filter((t) => t.on).length === 1 && /the second conversation/.test(now.find((t) => t.on).title), now);
      const older = await p.$eval("#t-list li.wide .name:not(.on)", (n) => n.closest("li").querySelector("[data-open]").dataset.open);
      await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click(`#t-list [data-open="${older}"]`)]);
      await until(p, "listening");
      await sleep(250);
      check("conversations: an earlier one is opened again, with what was said in it", /hello there/.test(await p.$eval("#log", (n) => n.textContent)));
      await Promise.all([p.waitForNavigation({ timeout: 8000 }), p.click("#door")]);
      const second = await p.$eval("#t-list li.wide .name:not(.on)", (n) => n.closest("li").querySelector("[data-delete]").dataset.delete);
      await p.click(`#t-list [data-delete="${second}"]`);
      check("conversations: one press does not delete", (await p.$$eval("#t-list li.wide", (all) => all.length)) === rows + 1
            && /really/.test(await p.$eval(`#t-list [data-delete="${second}"]`, (n) => n.textContent)));
      await p.click(`#t-list [data-delete="${second}"]`);
      await p.waitForFunction((n) => document.querySelectorAll("#t-list li.wide").length === n, { timeout: 5000 }, rows);
      check("conversations: the second press does", true);
      await p.close();
    }

    check("no errors on any page", errors.length === 0, errors.slice(0, 6));
  } catch (e) {
    check("the run finished", false, String(e && e.stack || e).split("\n").slice(0, 6));
  }
  await browser.close();
  done();
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `\n${failed} FAILED of ${results.length}` : `\nall ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
