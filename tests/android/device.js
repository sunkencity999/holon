// Drives the deck's Android app where it really runs: on an emulator (or, when
// told to, a device) attached over adb. The page is reached through the app's
// own debugging door, so what is checked is the page in the app's window, at
// the size Android gives it, with Android's back key, keyboard and dialogs.
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core node tests/android/device.js [the.apk]
//
// It needs a debug build of the app (a release build has no debugging door).
// With an .apk named, that is installed first. The app's data on the device is
// CLEARED, and a stand-in mind is saved in it: so it runs on an emulator only,
// unless HOLON_ANDROID_ANY_DEVICE=1 says a real device may be used this way.
//
//   HOLON_ADB              adb, when it is not on the PATH
//   HOLON_ANDROID_SERIAL   which device, when more than one is attached
//   HOLON_PICTURES         a folder to keep a picture of each screen in
//   HOLON_ANDROID_SIZES=0  leave the screen the size it is (the other sizes are tried on an emulator only)
//   HOLON_ANDROID_MODEL_URL  the https address of a small .gguf: also fetch it on the device, run it there and ask it something
//
// The mind is a stand-in on this computer (tests/browser/fake-mind.js), reached
// from the device through adb's reverse door. Every step the deck takes with a
// device tool is a real one, on that device.
const fs = require("fs");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const puppeteer = require(process.env.HOLON_PUPPETEER);
const { fakeMind } = require("../browser/fake-mind");

const ADB = process.env.HOLON_ADB || "adb";
const PKG = "org.holon.deck";
const PICTURES = process.env.HOLON_PICTURES || "";
const APK = process.argv[2] || "";

const results = [];
const check = (name, ok, detail) => {
  results.push(!!ok);
  console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail)));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bare = (args, opts) => execFileSync(ADB, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"], ...(opts || {}) });

let SERIAL = process.env.HOLON_ANDROID_SERIAL || "";
if (!SERIAL) {
  const attached = bare(["devices"]).split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((l) => l[1] === "device").map((l) => l[0]);
  if (attached.length !== 1) { console.log("  " + (attached.length ? "more than one device is attached: name one with HOLON_ANDROID_SERIAL" : "no device or emulator is attached")); process.exit(2); }
  SERIAL = attached[0];
}
const adb = (...args) => bare(["-s", SERIAL, ...args]);
const sh = (cmd) => adb("shell", cmd).trim();
const quiet = (cmd) => { try { return sh(cmd); } catch { return ""; } };

const EMULATOR = quiet("getprop ro.kernel.qemu") === "1";
if (!EMULATOR && process.env.HOLON_ANDROID_ANY_DEVICE !== "1") {
  console.log("  " + SERIAL + " is a real device. This check clears the deck's data on it; set HOLON_ANDROID_ANY_DEVICE=1 to let it.");
  process.exit(2);
}

const picture = (name) => {
  if (!PICTURES) return;
  fs.mkdirSync(PICTURES, { recursive: true });
  const png = execFileSync(ADB, ["-s", SERIAL, "exec-out", "screencap", "-p"], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(PICTURES, "android-" + name.replace(/[^a-z0-9-]+/gi, "_") + ".png"), png);
};
const front = () => { const m = /mResumedActivity[^\n]*? ([\w.]+)\/[\w.$]+/.exec(quiet("dumpsys activity activities")) || /topResumedActivity[^\n]*? ([\w.]+)\/[\w.$]+/.exec(quiet("dumpsys activity activities")); return m ? m[1] : ""; };
const focus = () => (/mCurrentFocus=[^\n]*/.exec(quiet("dumpsys window")) || [""])[0];
const toFront = () => { adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity"); };
const get = (url) => new Promise((res) => { http.get(url, (r) => { r.resume(); res(r.statusCode); }).on("error", () => res(0)); });

(async () => {
  let mind = null, browser = null, keys = null;
  const undo = [];
  const done = async () => {
    for (const u of undo.reverse()) { try { u(); } catch { /* the device has gone: nothing to put back */ } }
    if (browser) await Promise.resolve().then(() => browser.disconnect()).catch(() => {});     // an older driver hands back nothing to wait on
    if (mind) mind.close();
  };
  try {
    // ── the app, fresh, with a stand-in mind within its reach ──
    if (APK) require("./reach").installed(adb("install", "-r", APK));
    if (!quiet("pm path " + PKG)) { console.log("  the app is not installed on " + SERIAL + ": name the .apk to install"); process.exit(2); }
    adb("shell", "am", "force-stop", PKG);
    adb("shell", "pm", "clear", PKG);
    for (const perm of ["POST_NOTIFICATIONS", "READ_CALENDAR", "READ_CONTACTS", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"]) quiet("pm grant " + PKG + " android.permission." + perm);
    keys = quiet("settings get secure show_ime_with_hard_keyboard");
    quiet("settings put secure show_ime_with_hard_keyboard 1");
    undo.push(() => quiet("settings put secure show_ime_with_hard_keyboard " + (keys === "1" ? "1" : "0")));
    // The first time any app fills the screen, Android puts its own note over it ("swipe down to leave"),
    // and that note takes the back key. A person presses "Got it" once; here it is taken as read.
    const hinted = quiet("settings get secure immersive_mode_confirmations");
    quiet("settings put secure immersive_mode_confirmations confirmed");
    undo.push(() => quiet(hinted && hinted !== "null" ? "settings put secure immersive_mode_confirmations " + hinted : "settings delete secure immersive_mode_confirmations"));

    mind = await fakeMind();
    const port = mind.address().port;
    adb("reverse", "tcp:" + port, "tcp:" + port);
    undo.push(() => adb("reverse", "--remove", "tcp:" + port));

    toFront();
    let pid = "";
    for (let i = 0; i < 40 && !pid; i++) { pid = quiet("pidof " + PKG); if (!pid) await sleep(250); }
    check("the app starts", !!pid && front() === PKG, [pid, front()]);
    const door = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid).trim();
    undo.push(() => adb("forward", "--remove", "tcp:" + door));
    undo.push(() => quiet("rm -f /sdcard/holon-check-ui.xml"));
    // Cold boot can replace a WebView between target discovery and first
    // evaluation. Do not hold on to an obsolete debugger connection. Only
    // retry attachment, before the test has submitted any user action.
    const errors = [];
    let p = null, last = "no target";
    const started = Date.now();
    const ready = () => !!document.body && !!document.body.dataset.presence && !!window.holon && !!window.holon.state;
    while (!p && Date.now() - started < 60000) {
      try {
        if (!browser || !browser.connected) {
          browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:" + door, defaultViewport: null, protocolTimeout: 60000 });
        }
        const pages = await browser.pages();
        const candidate = pages.find(x => !x.isClosed() && /^http:\/\/127\.0\.0\.1:\d+\//.test(x.url()));
        if (candidate) {
          candidate.on("pageerror", e => errors.push(String(e.message || e)));
          await candidate.waitForFunction(ready, {timeout:10000, polling:150});
          await candidate.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
          if (await candidate.evaluate(ready)) p = candidate;
        } else last = "no deck target among " + pages.length + " pages";
      } catch (e) {
        last = String(e.message || e).split("\n")[0].slice(0,180);
      }
      if (!p) {
        if (browser) await Promise.resolve().then(() => browser.disconnect()).catch(() => {});
        browser = null;
        await sleep(500);
      }
    }
    if (!p) {
      check("the app's window shows the deck's page", false, {last, sameProcess: quiet("pidof " + PKG) === pid, inFront: front() === PKG});
      throw new Error("no ready page");
    }
    const base = new URL(p.url()).origin;

    const where = (sel) => p.evaluate((s) => {
      const n = document.querySelector(s);
      if (!n) return null;
      const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
      return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height,
               shown: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0 && !n.closest("[hidden]") };
    }, sel);
    const reach = (sel) => p.evaluate((s) => {
      const n = document.querySelector(s);
      if (!n) return false;
      const r = n.getBoundingClientRect(), x = r.left + r.width / 2;
      return [0.15, 0.5, 0.85].every((f) => { const hit = document.elementFromPoint(x, r.top + r.height * f); return !!hit && (hit === n || n.contains(hit)); });
    }, sel);
    const size = () => p.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    const inside = (r, v) => !!r && r.shown && r.x >= -0.5 && r.r <= v.w + 0.5 && r.y >= -0.5 && r.b <= v.h + 0.5;
    const apart = (a, b) => !a || !b || !a.shown || !b.shown || a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5;
    const sideways = () => p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    const wait = (fn, ms, ...args) => p.waitForFunction(fn, { timeout: ms || 10000, polling: 150 }, ...args);
    const until = (want, ms) => wait((w) => document.body.dataset.presence === w, ms || 15000, want);
    // A tap. Over the debugging door where the web view takes a touch from it. An older one (91, for one) accepts
    // the touch and does nothing with it: there the tap is a real touch through Android, at the same place.
    let doorTouches = null;                 // not known until the first tap
    const windowAt = () => new Promise((done, fail) => {
      http.get("http://127.0.0.1:" + door + "/json", (res) => {
        let body = ""; res.on("data", (d) => { body += d; }); res.on("end", () => {
          try {
            const mine = JSON.parse(body).filter((t) => t.type === "page" && t.url.indexOf(base) === 0)
              .map((t) => { try { return JSON.parse(t.description); } catch { return null; } }).filter((d) => d && d.attached && d.width > 0);
            if (!mine.length) throw new Error("the web view does not say where its window is");
            done({ x: mine[0].screenX, y: mine[0].screenY, w: mine[0].width, h: mine[0].height });
          } catch (e) { fail(e); }
        });
      }).on("error", fail);
    });
    const watch = () => p.evaluate(() => {
      window.__touched = false;
      if (!window.__touchWatch) { window.__touchWatch = true; window.addEventListener("touchstart", () => { window.__touched = true; }, true); }
    });
    // Did the page feel it? (A page that has since been left for another felt it: that is why it was left.)
    const landed = () => p.evaluate(() => (window.__touchWatch ? window.__touched === true : true)).catch(() => true);
    const tap = async (sel) => {
      if (doorTouches !== false) {
        const n = await p.$(sel);
        if (doorTouches === null) await watch();
        await n.tap();
        if (doorTouches === null) { await sleep(200); doorTouches = await landed(); }
      }
      if (doorTouches === false) {
        // A real touch can be refused: Android drops one that falls under another app's toast. Tried again until it lands.
        for (let i = 0; i < 4; i++) {
          await watch();
          const at = await p.evaluate((s) => {
            const n = document.querySelector(s);
            if (n.scrollIntoViewIfNeeded) n.scrollIntoViewIfNeeded(true);
            const r = n.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, by: window.devicePixelRatio };
          }, sel);
          const w = await windowAt();
          adb("shell", "input", "tap", String(Math.round(w.x + at.x * at.by)), String(Math.round(w.y + at.y * at.by)));
          await sleep(300);
          if (await landed()) break;
          await sleep(1200);
        }
      }
      await sleep(150);
    };
    const key = (code) => { adb("shell", "input", "keyevent", String(code)); };
    const BACK = 4, HOME = 3;
    // The keyboard is up while the page is much shorter than it was; the back key puts it away (and does nothing else then).
    const keyboardAway = async (tall) => { for (let i = 0; i < 3 && (await size()).h < tall * 0.85; i++) { key(BACK); await sleep(700); } };
    const say = async (text) => {
      await p.evaluate((t) => { const b = document.getElementById("box"); b.value = t; b.dispatchEvent(new Event("input", { bubbles: true })); }, text);
      await tap("#go");
    };
    // Another app that was just opened may still be arriving, and take the front again a moment after the deck
    // was brought back: the deck is in front only once it has stayed there.
    const backToDeck = async () => {
      // am start -W can wait indefinitely for an already running task to
      // report a fresh launch while the previous app is still drawing.
      // Ask for the existing activity, then verify the actual foreground.
      let held = 0, nextStart = 0, current = "";
      for (const deadline = Date.now() + 20000; Date.now() < deadline;) {
        current = front();
        if (current === PKG) {
          if (++held === 3) return;
        } else {
          held = 0;
          if (Date.now() >= nextStart) {
            adb("shell", "am", "start", "-n", PKG + "/.MainActivity");
            nextStart = Date.now() + 2000;
          }
        }
        await sleep(350);
      }
      throw new Error("Deck did not stay in front after returning from another app. Last activity package: " + current);
    };
    // What another app shows on the screen, as words (the emulator's own view of it).
    const onScreen = async (words, ms) => {
      for (const began = Date.now(); Date.now() - began < (ms || 8000); await sleep(600)) {
        quiet("uiautomator dump /sdcard/holon-check-ui.xml");
        if (quiet("cat /sdcard/holon-check-ui.xml").includes(words)) return true;
      }
      return false;
    };
    // One step with a tool, as the stand-in mind is told to take it; what the tool really answered comes back.
    const step = async (name, args, opts) => {
      const o = opts || {}, had = mind.results.length;
      // After an app handoff, Android can report Holon in front before
      // the renderer sees the resume or completes the previous turn.
      await wait(() => !document.hidden && window.holon.state().link && !window.holon.state().busy, 20000);
      await say("!tool " + name + " " + JSON.stringify(args || {}));
      if (o.approve) {
        await p.waitForSelector(".ask:not(.closed) button.yes", { timeout: 15000 });
        await p.evaluate(() => document.querySelector(".ask:not(.closed)").scrollIntoView({ block: "end" }));
        await sleep(200);
        await tap(".ask:not(.closed) button.yes");
      }
      const began = Date.now();
      while (mind.results.length <= had) { if (Date.now() - began > (o.ms || 45000)) return "(no result came)"; await sleep(100); }
      if (o.away) {
        // The other app takes a moment to come up, and a long one on a slow device. (A step that failed opens nothing.)
        const failed = /^Error/.test(String(mind.results[mind.results.length - 1]));
        await sleep(700);
        for (let i = 0; i < 24 && !failed && front() === PKG; i++) await sleep(250);
        await o.away(); await backToDeck();
      }
      await until("listening", 20000).catch(() => {});
      return mind.results[mind.results.length - 1];
    };

    await wait(ready, 20000);

    // ── what it is, and who may speak to it ──
    const id = await p.evaluate(async () => (await fetch("/identity")).json());
    check("the deck says it is one on Android, and what it runs on", id.deck.class === "deck-android" && /^Android \d/.test(id.body.os) && id.body.cores >= 1, id);
    const st = await p.evaluate(() => window.holon.state());
    check("the page knows it is on Android, on a screen you touch", st.system === "android" && st.touch === true, [st.system, st.touch]);
    check("the look is the same one a computer's deck has (yako)", await p.evaluate(() => !!document.getElementById("yk") && !!document.querySelector(".yk-logo")));
    check("the box is not given the keyboard unasked", await p.evaluate(() => document.activeElement !== document.getElementById("box")));
    // A fresh install has nothing to think with: the page says so, and shows the way.
    await wait(() => !!window.holon.identity, 10000).catch(() => {});
    const first = await p.evaluate(() => {
      const door = document.getElementById("door"), style = getComputedStyle(door);
      const settings = getComputedStyle(document.getElementById("talkset"));
      return {
        mark: document.body.hasAttribute("data-unwired"), hint: document.getElementById("talkhint").textContent,
        visible: door.getBoundingClientRect().width > 0 && style.visibility === "visible",
        highlighted: style.color !== settings.color && style.borderTopColor !== settings.borderTopColor,
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, animation: style.animationName
      };
    });
    // Android's animation scale can request reduced motion. The highlight must survive either way.
    check("a fresh install says that no mind is wired, and marks the way to the connections",
      first.mark && /no mind is wired yet/.test(first.hint) && first.visible && first.highlighted &&
      (first.reduced ? first.animation === "none" : first.animation === "yk-blink"), first);
    picture("phone-first-start");
    const outside = adb("forward", "tcp:0", "tcp:" + new URL(base).port).trim();
    undo.push(() => adb("forward", "--remove", "tcp:" + outside));
    check("the deck answers nothing that does not carry the app's key", (await get("http://127.0.0.1:" + outside + "/")) === 403, await get("http://127.0.0.1:" + outside + "/"));
    check("the key is not something a page's script can read", !(await p.evaluate(() => document.cookie)).includes("holon_key"));

    // ── the page at the size Android gives it ──
    const layout = async (tag) => {
      const v = await size();
      const narrow = v.w <= 62 * 16, low = v.h <= 30 * 16;
      check(tag + "nothing runs off the side", await sideways() <= 0, await sideways());
      const box = await where("#box"), go = await where("#go");
      check(tag + "the box and the send button are on the screen, side by side", inside(box, v) && inside(go, v) && apart(box, go) && box.w >= 120, [box, go, v]);
      const cut = [];
      for (const sel of ["#yk-full", "#door", "#talkset", "#fresh", "#go", "#box", ".yk-foot", "#mic"]) {
        const r = await where(sel);
        if (!r || !r.shown) continue;
        if (!(await reach(sel))) cut.push(sel);
      }
      check(tag + "nothing that is pressed is cut off or covered", cut.length === 0, cut);
      const thin = [];
      for (const sel of ["#yk-full", "#door", "#talkset", "#fresh", "#go", ".yk-foot"]) { const r = await where(sel); if (r && r.shown && r.h < 39.5) thin.push([sel, r.h]); }
      check(tag + "what is pressed is large enough for a finger", thin.length === 0, thin);
      check(tag + "the settings and a new conversation can be reached", inside(await where("#talkset"), v) && inside(await where("#fresh"), v));
      check(tag + "the foot is on the screen", inside(await where(".yk-foot"), v), await where(".yk-foot"));
      const side = await where(".yk-side");
      if (narrow || (low && v.w <= 84 * 16)) {
        check(tag + "the readouts are put away, behind the foot", !side.shown && (await p.$eval(".yk-foot", (n) => n.getAttribute("role"))) === "button");
        await tap(".yk-foot");
        await wait(() => document.getElementById("yk").classList.contains("yk-sheet"), 4000).catch(() => {});
        await sleep(250);
        const sheet = await where(".yk-side");
        check(tag + "the foot opens them as a sheet that fits the screen", inside(sheet, v) && inside(await where("#yk-shut"), v), [sheet, v]);
        picture(tag.replace(/[: ]+$/, "") + "-sheet");
        key(BACK);
        await sleep(500);
        check(tag + "Android's back key closes the sheet, and the deck stays in front", !(await where(".yk-side")).shown && front() === PKG, front());
      } else {
        check(tag + "the readouts are on the screen", side.shown);
      }
      picture(tag.replace(/[: ]+$/, ""));
      return v;
    };
    const native = await layout("phone: ");

    // ── the window: settings, the whole screen, the way back ──
    await tap("#talkset");
    await wait(() => !document.getElementById("settings").hidden, 4000).catch(() => {});
    await p.evaluate(() => document.getElementById("setdone").scrollIntoView({ block: "nearest" }));
    check("the settings open, with no talk key offered where there are no keys", (await where("#settings")).shown && !(await where("#keyrow")).shown);
    key(BACK); await sleep(500);
    check("the back key closes the settings", !(await where("#settings")).shown && front() === PKG);

    const fullBtn = await where("#yk-full");
    check("FULL is offered", !!fullBtn && fullBtn.shown);
    await tap("#yk-full");
    await wait(() => window.holon.full.state().on === true, 6000).catch(() => {});
    await sleep(700);
    const filled = await size();
    check("FULL puts Android's bars away, and the page is told", (await p.evaluate(() => window.holon.full.state().on)) === true && filled.h > native.h, [native, filled]);
    check("FULL: nothing runs off the side or is covered", await sideways() <= 0 && await reach("#go") && await reach("#yk-full"));
    picture("phone-full");
    key(BACK);
    await wait(() => window.holon.full.state().on === false, 6000).catch(() => {});
    await sleep(700);
    check("the back key leaves FULL, and the bars are back", (await p.evaluate(() => window.holon.full.state().on)) === false && (await size()).h === native.h && front() === PKG, [await size(), front()]);

    // ── the connections: a page of the app's own ──
    await Promise.all([p.waitForNavigation({ timeout: 10000 }), tap("#door")]);
    check("the connections open in the app's own window", /\/connections$/.test(p.url()) && await sideways() <= 0, p.url());
    const kinds = await p.$$eval("#m-kinds button", (all) => all.map((b) => b.dataset.kind));
    const carried = quiet("ls " + quiet("pm path " + PKG).replace(/^package:/, "").replace(/\/base\.apk$/, "") + "/lib/arm64").includes("libllama-server.so");
    check("a model on this device is offered exactly when the app carries the runner for it", kinds.includes("local") === carried, [kinds, carried]);
    if (carried) {
      await p.evaluate(() => document.getElementById("local").scrollIntoView({ block: "start" }));
      const offers = await p.$$eval("#l-presets button", (all) => all.map((b) => b.textContent));
      // A device with little memory (2 GB, say) is offered none, and the page says so with the figure.
      const none = await p.$eval("#l-none", (n) => n.hidden ? "" : n.textContent);
      check("it names models that fit this device's memory, or says that none does, and has fetched none",
            (offers.length >= 1 ? none === "" : /None of the models .* fits this device's memory [(][0-9]/.test(none)) && (await p.$$("#l-models li.wide")).length === 0, [offers, none]);
      picture("connections-local");
      await p.evaluate(() => window.scrollTo(0, 0));
    }
    const perms = await p.evaluate(async () => (await (await fetch("/api/state")).json()).permissions);
    check("it says what Android has let the deck reach", Array.isArray(perms) && perms.some((x) => x.name === "microphone" && x.granted === false) && perms.some((x) => x.name === "calendar" && x.granted === true), perms);
    const tall = (await size()).h;
    await tap('#m-kinds button[data-kind="openai"]');
    await p.type("#m-url", "127.0.0.1:" + port);
    await p.type("#m-model", "fake-mind");
    await p.type("#m-key", "sk-device-check");
    await sleep(500);
    await keyboardAway(tall);
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.evaluate(() => document.getElementById("m-save").scrollIntoView({ block: "center" }));
    await tap("#m-save");
    await wait(() => /kept/.test(document.getElementById("m-note").textContent), 15000);
    check("a mind is saved, its address made whole, its key kept and not shown",
          (await p.$eval("#m-url", (n) => n.value)) === "http://127.0.0.1:" + port + "/v1" && (await p.$eval("#m-key", (n) => n.value)) === "" && !(await p.content()).includes("sk-device-check"),
          await p.$eval("#m-url", (n) => n.value));
    const sealed = quiet("run-as " + PKG + " cat files/keys.json");
    check("on the device the key is kept sealed, not as it was typed", sealed.length > 20 && !sealed.includes("sk-device-check"), sealed.length);
    await tap("#m-test");
    await wait(() => /answered|did not answer/.test(document.getElementById("m-note").textContent), 20000);
    check("a test request is answered by the mind", /it answered/.test(await p.$eval("#m-note", (n) => n.textContent)), await p.$eval("#m-note", (n) => n.textContent));
    picture("connections-wired");
    await keyboardAway(tall);
    key(BACK);
    await wait(() => location.pathname === "/" && !!document.body.dataset.presence, 10000).catch(() => {});
    check("the back key leads from the connections to the deck", new URL(p.url()).pathname === "/" && front() === PKG, [p.url(), front()]);
    await wait(() => !!window.holon.identity, 10000).catch(() => {});
    check("with a mind wired, the first-start words are gone", await p.evaluate(() => !document.body.hasAttribute("data-unwired") && !/no mind is wired/.test(document.getElementById("talkhint").textContent)));
    await until("listening");

    // ── a turn, an approval, the keyboard ──
    await say("hello from a phone");
    await wait(() => /echo: hello from a phone/.test(document.getElementById("log").textContent), 15000);
    await until("listening");
    check("a turn is answered", true);
    // Intercept the subframe before the first tap. The synthetic player reports
    // whether the native bridge was injected into its own origin.
    if (await p.evaluate(() => HOLON.youtube)) {
      const requested = [];
      const mock = r => {
        if (!r.url().startsWith("https://")) return r.continue();
        requested.push(r.url());
        return r.respond({ contentType:"text/html", body:
          '<!doctype html><script>parent.postMessage(typeof window.holonWindow, "*")</script>' });
      };
      await p.setRequestInterception(true);
      p.on("request",mock);
      try {
        await p.evaluate(() => {
          window.addEventListener("message", e => {
            if (e.origin === "https://www.youtube-nocookie.com") window.playerBridge = e.data;
          }, {once:true});
          speak("https://youtu.be/abcD123_4-z?t=45"); settle();
        });
        check("a link leaves the player offline", requested.length === 0 && !(await p.$(".crt iframe")));
        await tap(".crt-load");
        await wait(() => window.playerBridge !== undefined);
        check("only the main page has a native bridge", await p.evaluate(() =>
          typeof window.holonWindow.postMessage === "function" && window.playerBridge === "undefined"));
        check("only the video ID and timestamp reach the player", requested.length === 1 &&
          requested[0] === "https://www.youtube-nocookie.com/embed/abcD123_4-z?playsinline=1&start=45");
        check("suggestions can open a new window but cannot replace the deck", await p.$eval(".crt iframe", f =>
          f.sandbox.contains("allow-popups") && ![...f.sandbox].some(s => s.startsWith("allow-top-navigation"))));
        await tap(".crt-close");
        await wait(() => !document.querySelector(".crt-screen"));
        await p.evaluate(() => { const card = document.querySelector(".crt"); card.previousElementSibling.remove(); card.remove(); });
      } finally {
        p.off("request",mock);
        await p.setRequestInterception(false);
      }
    }
    await say("!confirm please");
    await p.waitForSelector(".ask:not(.closed) button.yes", { timeout: 15000 });
    await p.evaluate(() => document.querySelector(".ask:not(.closed)").scrollIntoView({ block: "end" }));
    await sleep(200);
    const v0 = await size(), yes = await where(".ask:not(.closed) button.yes"), no = await where(".ask:not(.closed) button.no");
    check("a step that deletes is asked about first, with both answers apart and large enough", yes.shown && no.shown && apart(yes, no) && yes.h >= 40 && no.h >= 40 && yes.r <= v0.w && no.r <= v0.w, [yes, no]);
    picture("phone-approval");
    const had = mind.results.length;
    await tap(".ask:not(.closed) button.yes");
    for (let i = 0; i < 100 && mind.results.length <= had; i++) await sleep(100);
    await until("listening");
    check("allowed, the step is taken, and its failure is told as one (there was no such file)", /^Error/.test(mind.results[mind.results.length - 1] || ""), mind.results[mind.results.length - 1]);

    await tap("#box");
    let short = null;
    for (let i = 0; i < 40; i++) { const s = await size(); if (s.h < native.h * 0.8) { short = s; break; } await sleep(200); }
    check("touching the box brings Android's keyboard up, and the page is given what is left", !!short, [native, await size()]);
    if (short) {
      await sleep(400);
      short = await size();
      check("with the keyboard up: the page says so, and the box and the send button stay above it",
            await p.evaluate(() => document.body.classList.contains("typing")) && inside(await where("#box"), short) && inside(await where("#go"), short), [await where("#box"), short]);
      check("with the keyboard up: what is left is the conversation's", !(await where(".yk-core")).shown && (await where("#log")).h >= 80, await where("#log"));
      picture("phone-typing");
      await p.keyboard.type("typed on the phone");
      await tap("#go");
      await wait(() => /echo: typed on the phone/.test(document.getElementById("log").textContent), 15000);
      await until("listening");
      check("a message typed that way is sent", true);
      await keyboardAway(native.h);                       // the back key, with the keyboard up, puts the keyboard away and nothing else
      for (let i = 0; i < 30 && (await size()).h < native.h; i++) await sleep(200);
      await p.evaluate(() => document.getElementById("box").blur());
      check("with the keyboard away the page is as it was, and the deck is still in front", (await size()).h === native.h && front() === PKG && !(await p.evaluate(() => document.body.classList.contains("typing"))), [await size(), front()]);
    }

    // ── what the deck can do on the device: every step a real one ──
    check("the mind is offered the device's tools, and none the device cannot do",
          ["device_status", "display_status", "set_brightness", "set_screen_timeout", "set_system_toggle", "open_app", "set_timer", "calendar_events", "contacts_find", "notify", "web_fetch"].every((t) => mind.tools.includes(t)), mind.tools);
    let r = await step("device_status");
    check("device_status tells the battery, the network and the storage", /Battery: /.test(r) && /Network: /.test(r) && /Free storage: /.test(r), r);
    r = await step("list_apps", { query: "sett" });
    check("list_apps finds the apps on the device", /Settings/.test(r), r);
    r = await step("clipboard_write", { text: "copied by the deck" });
    check("clipboard_write copies", /^Copied/.test(r), r);
    r = await step("clipboard_read", {}, { approve: true });
    check("clipboard_read is asked about first, and then reads what was copied", r === "copied by the deck", r);
    const display = JSON.parse(await step("display_status"));
    check("display_status distinguishes a stored value from permission to write",
      display.action === "display_status" && typeof display.canWriteSettings === "boolean" &&
      typeof display.toggles === "object" && display.brightnessSetting === Number(quiet("settings get system screen_brightness")), display);
    if (EMULATOR && !display.canWriteSettings) {
      r = await step("set_brightness", { percent: 45 });
      check("missing special access gives instructions without launching Settings or touching brightness",
        /Android did not allow.*Modify system settings/.test(r) && front() === PKG &&
        Number(quiet("settings get system screen_brightness")) === display.brightnessSetting, r);
    }
    // On GitHub's disposable debug emulator exercise the OS write path too. Never grant
    // special access on a phone or in the installer, and reset the test fixture on exit.
    const fixture = EMULATOR && process.env.GITHUB_ACTIONS === "true" && /^emulator-\d+$/.test(SERIAL) &&
      Number(quiet("getprop ro.build.version.sdk")) >= 23 && !display.canWriteSettings;
    if (EMULATOR && (fixture || display.canWriteSettings) && Number.isInteger(display.brightnessSetting) &&
        typeof display.toggles.adaptive_brightness === "boolean") {
      const percent = display.brightnessSetting === 115 ? 55 : 45;
      try {
        if (fixture) sh("appops set " + PKG + " WRITE_SETTINGS allow");
        r = await step("set_brightness", { percent }, { approve: true });
        const level = JSON.parse(r);
        check("reviewed brightness matches the emulator and disables adaptive mode",
          level.state === "verified" && level.value === Math.round(255 * percent / 100) &&
          level.value === Number(quiet("settings get system screen_brightness")) &&
          quiet("settings get system screen_brightness_mode").trim() === "0", r);
      } finally {
        if (fixture) sh("appops set " + PKG + " WRITE_SETTINGS default");
        sh("settings put system screen_brightness " + display.brightnessSetting);
        sh("settings put system screen_brightness_mode " + Number(display.toggles.adaptive_brightness));
      }
    }
    // Volume changes now require one approval. Check the verified hardware
    // step, since an Android stream may not have an exact 40 percent level.
    r = await step("set_volume", { percent: 40 }, { approve: true });
    let volume;
    try { volume = JSON.parse(r); } catch { volume = null; }
    check("set_volume verifies the approved media volume against Android's scale",
      volume?.action === "set_volume" && volume.state === "verified" && volume.stream === "media" &&
      Number.isInteger(volume.max) && volume.max > 0 && volume.step === Math.round(.4 * volume.max) &&
      volume.value === Math.round(100 * volume.step / volume.max) && volume.units === "percent", r);
    r = await step("notify", { title: "From the check", text: "a note from the device check" });
    // Android can enqueue the notification before it appears in dumpsys.
    // Poll the receipt, never send the notification a second time.
    let posted = false;
    for (let i = 0; r === "Shown." && i < 12; i++) {
      if (quiet("dumpsys notification --noredact").includes("a note from the device check")) { posted = true; break; }
      await sleep(250);
    }
    check("notify shows a notification", posted, r);
    r = await step("calendar_events", { days: 3 });
    check("calendar_events reads the calendar Android has let it reach", /^(Nothing is on the calendar|On the calendar)/.test(r), r);
    r = await step("contacts_find", { name: "zzqx" });
    check("contacts_find looks a name up", /^No contact matches/.test(r), r);
    if (EMULATOR) {
      quiet("cmd location set-location-enabled true");
      try { adb("emu", "geo", "fix", "-122.084", "37.422"); } catch { /* an emulator without a console */ }
      await sleep(1500);
      r = await step("location", {}, { ms: 40000 });
      check("location tells where the device is", /^Latitude 37\.4\d+, longitude -122\.0\d+/.test(r) || /^Error: /.test(r), r);
      console.log("       location said: " + r.split("\n")[0]);
    }
    const lit = mind.tools.includes("torch");
    r = await step("torch", { to: "on" });
    check("torch: offered only where there is a light; without one, said so", lit ? /The light is on/.test(r) : /^Error/.test(r), [lit, r]);
    if (lit) await step("torch", { to: "off" });
    r = await step("speak", { text: "hello" }, { ms: 30000 });
    check("speak says it aloud, or says plainly that this device has no voice", /^Said aloud/.test(r) || /^Error: /.test(r), r);
    console.log("       speak said: " + r);

    // ── the deck looking at itself: what it is here, its settings, and the source the app carries ──
    const versionName = (/versionName=(\S+)/.exec(quiet("dumpsys package " + PKG)) || [])[1] || "";
    check("the mind is told that it can look at itself, and is given the way",
          mind.tools.includes("deck") && mind.system.includes("YOURSELF: you are the Holon deck app, version " + versionName), mind.system.slice(-500));
    r = await step("deck", { action: "about" });
    check("about itself: the version it is, the device it is on, the mind it was wired to, and never the key",
          !!versionName && r.includes("Version " + versionName) && /Android \d/.test(r) && r.includes("openai: fake-mind at http://127.0.0.1:" + port + "/v1 (answering)")
          && r.includes("its key: saved, sealed on this device; you cannot read it") && !r.includes("sk-device-check"), r.slice(0, 900));
    console.log("       " + r.split("\n")[0]);
    r = await step("deck", { action: "tools" });
    check("it knows each of its tools, the device's among them", /- device_status: /.test(r) && /- screen: /.test(r) && /- deck: /.test(r), r.slice(0, 600));
    r = await step("deck", { action: "source_list" });
    const sources = (r.match(/^  \S+  \(\d+ bytes\)$/gm) || []).length;
    check("the app carries the source it was built from (" + sources + " files), and says when it was built",
          sources >= 40 && r.includes("engine/Engine.kt") && r.includes("app/DeckHands.kt") && r.includes("page/index.html") && /built 20\d\d-\d\d-\d\d/.test(r), r.slice(0, 400));
    r = await step("deck", { action: "source_read", path: "app/AndroidManifest.xml" });
    check("it reads a file of its own, from inside the app", /^\[Your own source\] app\/AndroidManifest\.xml, lines 1 to \d+/.test(r) && r.includes("<manifest") && r.includes("DeckHands"), r.slice(0, 300));
    r = await step("deck", { action: "source_search", query: "fun selfTool" });
    check("and finds a word in it", /engine\/Self\.kt:\d+: fun selfTool/.test(r), r.slice(0, 300));
    r = await step("deck", { action: "set", name: "confirm", value: "never" });
    check("it cannot make itself less careful, and the person is not troubled with the question", /^Error: that would make the deck less careful/.test(r), r);
    r = await step("deck", { action: "settings" });
    const pace = (/^- pace: (\w+)/m.exec(r) || [])[1] || "";
    const other = pace === "slow" ? "normal" : "slow";
    r = await step("deck", { action: "set", name: "pace", value: other }, { approve: true });
    check("a setting of its own is changed once the person has said yes", r === "Set: pace is now " + other + " (it was " + pace + ").", r);
    r = await step("deck", { action: "set", name: "pace", value: pace }, { approve: true });
    check("and put back the same way", r === "Set: pace is now " + pace + " (it was " + other + ").", r);

    r = await step("web_fetch", { url: "http://127.0.0.1:" + port + "/plain" });
    check("web_fetch reads a page", /These words were in the page as it was sent/.test(r), r.slice(0, 200));
    r = await step("web_fetch", { url: "http://127.0.0.1:" + port + "/built" }, { ms: 60000 });
    check("web_fetch reads a page a script builds, in the device's own browser", /written by a script: 42/.test(r) && /read in a browser/.test(r), r.slice(0, 300));
    const late = "http://127.0.0.1:" + port + "/late";
    r = await step("web_fetch", { url: late }, { ms: 60000 });
    check("a long loading screen yields to the shorter article and its link",
      r.includes("Reef update") && r.includes(":" + port + "/reef") && !/Please wait|Other stories|hidden/i.test(r), r.slice(0, 180));
    r = await step("web_fetch", { url: late, selector: "#news a", full: true }, { ms: 60000 });
    check("a visible section can arrive late and never expands to the whole page",
      r.includes("Reef update") && !/Other stories|hidden/i.test(r), r.slice(0, 180));
    r = await step("web_fetch", { url: base + "/identity" });
    check("web_fetch never reads the deck itself", /^Error/.test(r) && /deck itself/.test(r), r.slice(0, 200));
    r = await step("web_fetch", { url: "http://127.0.0.1:" + port + "/built", render: "always" }, { ms: 60000 });
    check("asked to, it reads in the browser from the start", /written by a script: 42/.test(r), r.slice(0, 300));

    let opened = "";
    r = await step("open_app", { name: "Settings" }, { away: () => { opened = front(); } });
    check("open_app opens another app, and the deck is still there to come back to", /^Opened Settings/.test(r) && /settings/i.test(opened) && front() === PKG
          && /echo: hello from a phone/.test(await p.$eval("#log", (n) => n.textContent)), [r, opened, front()]);
    r = await step("dial", { number: "555-0100" }, { away: () => { opened = front(); } });
    check("dial opens the dialler with the number, and places no call", /No call is placed/.test(r) && opened !== PKG && !/mCallState=2/.test(quiet("dumpsys telephony.registry")), [r, opened]);
    r = await step("set_timer", { seconds: 600, label: "the check" }, { approve: true, away: () => { opened = front(); } });
    check("set_timer is asked about first, and then asks the clock", /clock app was asked to start a timer for 10 minutes/.test(r) || /^Error: no app/.test(r), r);
    // That timer is a real one. On an emulator the clock is emptied again, so that nothing rings ten minutes on.
    const clock = (/^([\w.]+)\//m.exec(quiet("cmd package resolve-activity --brief -a android.intent.action.SET_TIMER").split("\n").pop() || "") || [])[1];
    if (EMULATOR && clock && clock !== "android") quiet("pm clear " + clock);
    r = await step("set_alarm", { time: "07:30", label: "the check" }, { approve: true, away: () => { opened = front(); } });
    check("set_alarm is asked about first, and then asks the clock", /clock app was asked to set an alarm for 07:30/.test(r) || /^Error: no app/.test(r), r);
    if (EMULATOR && clock && clock !== "android") quiet("pm clear " + clock);
    // Things that would go to someone else are only ever written, in the person's own app, for them to send or save.
    const written = (res, where) => (/It is not (sent|saved)/.test(res) && where !== PKG) || /^Error: (no app on this device|\w+ is not possible here)/.test(res);
    let drafted = null;
    r = await step("compose_message", { to: "555-0100", text: "written by the check, never sent" },
      { away: async () => { opened = front(); if (EMULATOR && /messag/i.test(opened)) drafted = await onScreen("written by the check, never sent"); } });
    check("compose_message opens the messages app with the words written, and sends nothing", written(r, opened) && drafted !== false, [r, opened, drafted]);
    await require("./native.cjs")({p,check,tap,step,front,backToDeck,sleep,PKG});
    r = await step("calendar_add", { title: "the check", start: "2031-01-15T15:00", place: "nowhere" }, { away: () => { opened = front(); } });
    check("calendar_add opens the calendar with the event filled in, and saves nothing", written(r, opened) && (/^Error/.test(r) || /"the check" on .* at /.test(r)), [r, opened]);
    r = await step("calendar_add", { title: "backwards", start: "2031-01-15T15:00", end: "2031-01-15T14:00" });
    check("calendar_add refuses an event that ends before it begins", /^Error: the event ends before it begins/.test(r), r);
    r = await step("open_map", { place: "coffee near me" }, { away: () => { opened = front(); } });
    check("open_map shows the place in the maps app", (/^Opened the maps app at "coffee near me"/.test(r) && opened !== PKG) || /^Error: no app on this device/.test(r), [r, opened]);
    r = await step("share", { text: "words offered by the check" }, { away: () => { opened = front(); key(BACK); } });
    check("share opens Android's share sheet, and nothing goes anywhere by itself", /^The share sheet is open/.test(r), [r, opened]);
    r = await step("media_key", { do: "pause" });
    check("media_key is passed to whatever is playing", /^Sent/.test(r), r);
    r = await step("media_key", { do: "explode" });
    check("media_key refuses a key it does not have", /^Error: do is play, pause/.test(r), r);
    r = await step("open_url", { url: "https://example.com/" }, { approve: true, away: () => { opened = front(); } });
    check("open_url is asked about first, and then opens the browser", /^Opened in the browser/.test(r) && opened !== PKG, [r, opened]);
    if (front() !== PKG) { toFront(); await sleep(500); }

    // ── words from another app ──
    adb("shell", "am", "start", "-a", "android.intent.action.SEND", "-t", "text/plain", "--es", "android.intent.extra.TEXT", "words\\ from\\ another\\ app", "-n", PKG + "/.MainActivity");
    await wait(() => document.getElementById("box").value === "words from another app", 8000).catch(() => {});
    check("words shared from another app fill the box, and are not sent by themselves",
          (await p.$eval("#box", (n) => n.value)) === "words from another app" && !/words from another app/.test(await p.$eval("#log", (n) => n.textContent)), await p.$eval("#box", (n) => n.value));
    await p.evaluate(() => { const b = document.getElementById("box"); b.value = ""; b.dispatchEvent(new Event("input", { bubbles: true })); });

    // ── ears ──
    const ears = await p.evaluate(async () => (await fetch("/voice")).json());
    console.log("       the device's ears: " + JSON.stringify(ears));
    check("the deck says whether this device can hear, and how", ears.available ? ears.how === "device" : typeof ears.reason === "string" && ears.reason.length > 0, ears);
    if (ears.available && ears.how === "device") {
      const heard = await p.evaluate(async () => { const x = await fetch("/hear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "start" }) }); return { status: x.status, said: await x.text() }; });
      await sleep(1200);
      const asking = focus();
      check("holding the ring without the microphone allowed: Android asks, and the deck says why it is not listening",
            heard.status === 503 && /microphone/.test(heard.said) && /permission/i.test(asking), [heard, asking]);
      picture("phone-microphone-asked");
      key(BACK); await sleep(500);
      if (front() !== PKG) toFront();
    }

    // ── kept going, and let go ──
    check("while the deck is in front, Android is told it is running (one quiet notification)", /DeckService/.test(quiet("dumpsys activity services " + PKG)));
    key(HOME);
    let gone = false;
    for (let i = 0; i < 45 && !gone; i++) { await sleep(1000); gone = !/DeckService/.test(quiet("dumpsys activity services " + PKG)); }
    check("left alone with nothing to do, it stops keeping itself going", gone);
    toFront(); await sleep(800);
    check("opened again, the conversation is where it was", front() === PKG && /echo: hello from a phone/.test(await p.$eval("#log", (n) => n.textContent)));

    // ── other screens: a small phone, a phone on its side, half a screen, a foldable, a tablet ──
    if (EMULATOR && process.env.HOLON_ANDROID_SIZES !== "0") {
      undo.push(() => { quiet("wm size reset"); quiet("wm density reset"); });
      const screens = [
        ["small phone", 720, 1280, 360], ["phone on its side", 2400, 1080, 420], ["half a screen", 1080, 1100, 420],
        ["foldable", 1768, 2208, 420], ["tablet", 1600, 2560, 320], ["tablet on its side", 2560, 1600, 320],
      ];
      for (const [name, w, h, d] of screens) {
        sh("wm size " + w + "x" + h); sh("wm density " + d);
        // What Android gives the app's window is the screen less what it keeps for itself at the sides: nothing on a
        // phone steered by gestures, a strip for the three buttons and for the camera's hole on an older one held sideways.
        const whole = Math.round(w / (d / 160));
        let want = whole, got = await size();
        for (let i = 0; i < 40; i++) {
          await sleep(250);
          got = await size();
          try { want = Math.round((await windowAt()).w / (d / 160)); } catch { want = whole; }
          if (Math.abs(got.w - want) <= 3 && want >= whole * 0.75) break;
        }
        // Android can revise the system bar insets after the requested
        // width has settled. Wait for *both* dimensions to stabilize before
        // comparing the footer and fixed sheet against the same viewport.
        let stable = 0;
        for (let i = 0; i < 32 && stable < 6; i++) {
          await sleep(250);
          const next = await size();
          stable = next.w === got.w && next.h === got.h ? stable + 1 : 0;
          got = next;
        }
        if (stable < 6) throw new Error(name + ": Android did not settle after resizing");
        if (front() !== PKG) { toFront(); await sleep(800); }
        check(name + ": Android gives the page " + want + " wide (of a screen " + whole + " wide), and the page takes it",
              Math.abs(got.w - want) <= 3 && want >= whole * 0.75, [got, want, whole]);
        await layout(name + ": ");
        check(name + ": the conversation is still there", /echo: hello from a phone/.test(await p.$eval("#log", (n) => n.textContent)));
      }
      quiet("wm size reset"); quiet("wm density reset");
      await sleep(1500);
    }

    // ── a mind on the device itself (only when asked: it fetches a model file) ──
    const MODEL = process.env.HOLON_ANDROID_MODEL_URL || "";
    if (MODEL && carried) {
      const state = () => p.evaluate(async () => (await fetch("/api/state")).json());
      await Promise.all([p.waitForNavigation({ timeout: 10000 }), tap("#door")]);
      await p.evaluate(() => document.getElementById("local").scrollIntoView({ block: "start" }));
      await p.evaluate((u) => { const f = document.getElementById("l-url"); f.value = u; f.dispatchEvent(new Event("input", { bubbles: true })); }, MODEL);
      await p.evaluate(() => document.getElementById("l-fetch").scrollIntoView({ block: "center" }));
      await tap("#l-fetch");
      await sleep(800);
      if (/metered/.test(await p.$eval("#l-note", (n) => n.textContent))) await tap("#l-fetch");
      const began = Date.now();
      let st2 = await state(), shown = false;
      while (Date.now() - began < 20 * 60000) {
        st2 = await state();
        const d = st2.local.download;
        if (d && d.active && !shown && d.total > 0 && d.done > d.total * 0.2) { shown = true; picture("connections-fetching"); }
        if (d && !d.active) break;
        await sleep(2000);
      }
      const file = decodeURIComponent(new URL(MODEL).pathname.split("/").pop());
      check("a model is fetched to the device, and is then the one it runs", st2.local.models.some((m) => m.name === file) && st2.local.model === file && !(st2.local.download || {}).error,
            [st2.local.models, st2.local.download]);
      console.log("       fetched " + file + " in " + Math.round((Date.now() - began) / 1000) + " s");
      check("while it was fetched, the deck was kept going", /DeckService/.test(quiet("dumpsys activity services " + PKG)));
      await p.evaluate(() => window.scrollTo(0, 0));
      await tap('#m-kinds button[data-kind="local"]');
      await p.evaluate(() => document.getElementById("m-save").scrollIntoView({ block: "center" }));
      await tap("#m-save");
      await wait(() => /kept/.test(document.getElementById("m-note").textContent), 15000).catch(() => {});
      await tap("#m-test");
      await wait(() => /answered|did not answer|could not/.test(document.getElementById("m-note").textContent), 300000);
      const told = await p.$eval("#m-note", (n) => n.textContent);
      check("the model on the device is started, and answers a test request", /it answered/.test(told), told);
      console.log("       the test said: " + told.slice(0, 200));
      const runner = quiet("ps -A -o NAME,RSS | grep llama");
      check("it is llama.cpp's server, running inside the app", /libllama-server/.test(runner), runner);
      console.log("       the runner: " + runner.replace(/\s+/g, " "));
      const lst = await state();
      const there = adb("forward", "tcp:0", "tcp:" + lst.local.port).trim();
      undo.push(() => adb("forward", "--remove", "tcp:" + there));
      const unkeyed = await new Promise((res) => { http.get("http://127.0.0.1:" + there + "/v1/models", (x) => { x.resume(); res(x.statusCode); }).on("error", () => res(0)); });
      check("the model's server answers nobody who lacks its key (another app on the device, say)", unkeyed === 401, unkeyed);
      picture("connections-local-running");
      key(BACK);
      await wait(() => location.pathname === "/" && !!document.body.dataset.presence, 10000).catch(() => {});
      await until("listening", 20000);
      const before = (await p.$eval("#log", (n) => n.textContent)).length;
      const asked = Date.now();
      await say("Answer in one short sentence: what is two plus two?");
      await sleep(1500);
      await until("listening", 300000);
      const answer = (await p.$eval("#log", (n) => n.textContent)).slice(before);
      check("a turn is answered by the model on the device", /4|four/i.test(answer), answer.slice(0, 300));
      console.log("       it said, in " + Math.round((Date.now() - asked) / 1000) + " s: " + answer.replace(/\s+/g, " ").slice(0, 260));
      picture("phone-local-answer");
    }

    check("the page raised no errors of its own", errors.length === 0, errors.slice(0, 3));
  } catch (e) {
    check("the check ran to its end", false, String(e && e.message || e).split("\n")[0]);
  } finally {
    await done();
  }
  const failed = results.filter((ok) => !ok).length;
  console.log("\n" + (failed ? failed + " FAILED of " + results.length : "all " + results.length + " passed"));
  process.exit(failed ? 1 : 0);
})();
