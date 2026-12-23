// The deck in the window the icon opens: a real browser window in app mode,
// on a real screen (Linux, Windows) — not the headless one dashboard.js
// drives. What only such a window can show is checked here: that the page
// knows it is in a window of its own, that PRE's connections open in a small
// window beside it, that a new conversation starts, and that the look's
// full-screen control does what it says in each state the window can be in.
//
//   node tests/browser/appwindow.js <debugging port> <dashboard port> <spy port>
//
// The window is opened by the launcher itself (holon --window, or
// app/windows/holon-app.ps1 -Mode window) with HOLON_BROWSER_ARGS naming the
// debugging port; the deck behind it is tests/browser/dashboard_env.py.
// Needs puppeteer-core (HOLON_PUPPETEER). Exit: the number of failed checks.
const http = require("http");
const puppeteer = require(process.env.HOLON_PUPPETEER);
const get = (url) => new Promise((res, rej) => http.get(url, (r) => { let b = ""; r.on("data", (c) => b += c); r.on("end", () => res(JSON.parse(b))); }).on("error", rej));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push(!!ok); console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail))); };
const note = (text) => console.log("       " + text);
// The machine this runs on is the machine the window is on.
const SYSTEM = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : "linux";
const KEY = SYSTEM === "mac" ? "⌃⌘F" : "F11";

(async () => {
  const [debug, amb, spyPort] = process.argv.slice(2);
  const base = `http://127.0.0.1:${amb}`, spy = `http://127.0.0.1:${spyPort}`;
  let browser = null;
  for (let i = 0; i < 40 && !browser; i++) {      // the window may still be opening
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debug}`, defaultViewport: null }).catch(() => null);
    if (!browser) await pause(500);
  }
  check("the window the launcher opened can be reached", !!browser, `nothing answers on port ${debug}`);
  if (!browser) return;
  try {
    let page = null;
    for (let i = 0; i < 40 && !page; i++) {
      page = (await browser.pages()).find((p) => p.url().startsWith(base)) || null;
      if (!page) await pause(500);
    }
    check("it shows the deck's page", !!page, (await browser.pages()).map((p) => p.url()));
    if (!page) return;
    const errors = [];
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
    await page.waitForFunction(() => document.body.dataset.presence === "listening", { timeout: 20000 }).catch(() => {});
    const cdp = await page.target().createCDPSession();
    const windowOf = async (session) => (await session.send("Browser.getWindowForTarget"));
    const hint = () => page.$eval("#talkhint", (n) => n.textContent);
    const fullState = () => page.evaluate(() => window.holon.full.state());
    const fullLabel = () => page.$eval("#yk-full", (b) => (b.hidden ? "(hidden) " : "") + b.textContent).catch(() => null);
    const shownAs = () => page.evaluate(() => ["browser", "standalone", "minimal-ui", "fullscreen"].filter((m) => matchMedia(`(display-mode: ${m})`).matches));

    const seen = await page.evaluate(() => ({ presence: document.body.dataset.presence, look: document.body.dataset.theme || "plain", system: window.holon.state().system,
                                              session: window.holon.state().session, size: [innerWidth, innerHeight], screen: [screen.width, screen.height] }));
    check(`the page reached its harness, and names keys for this machine (${SYSTEM})`, seen.presence === "listening" && seen.system === SYSTEM, seen);
    const yako = seen.look === "yako";
    const first = await windowOf(cdp);
    check("the window is the deck's alone: no tabs, and the page knows it", JSON.stringify(await shownAs()) === '["standalone"]' && first.bounds.windowState === "normal",
          [await shownAs(), first.bounds]);

    // ── PRE's connections, in a small window beside the deck ──
    const door = await page.$eval("#door", (a) => ({ href: a.href, shown: !a.hidden && a.getBoundingClientRect().width > 0 }));
    const pre = door.href.split("/?")[0] + "/";
    check("the page shows the way to PRE's connections", door.shown && door.href === pre + "?open=connections&holonLook=" + seen.look, door);
    const before = (await browser.targets()).filter((t) => t.type() === "page").length;
    const opening = browser.waitForTarget((t) => t.url().startsWith(pre), { timeout: 10000 }).catch(() => null);
    await page.click("#door");                               // a real pointer click, at the link's place in the window
    const there = await opening;
    await pause(1200);
    const small = there ? await there.page().catch(() => null) : null;
    const smallIs = small ? await small.evaluate(() => ({ bars: window.locationbar.visible, opener: window.opener === null, width: innerWidth, height: innerHeight,
                                                         opened: (document.getElementById("opened") || {}).textContent || "" })).catch((e) => ({ error: String(e) })) : null;
    const smallWindow = small ? await windowOf(await there.createCDPSession()).catch(() => null) : null;
    check("clicked, it opens PRE's page in a window of its own beside the deck — not a tab, and not over the deck's page",
          !!smallIs && there.url() === pre + "?open=connections&holonLook=" + seen.look && smallIs.bars === false && !!smallWindow && smallWindow.windowId !== first.windowId
          && page.url() === base + "/" && (await page.evaluate(() => document.body.dataset.presence)) === "listening",
          [there && there.url(), smallIs, smallWindow, page.url()]);
    check("  narrow enough that PRE's page shows the settings alone, and on the address that asks for the connections",
          !!smallIs && smallIs.width <= 768 && smallIs.width >= 400 && smallIs.opened === "connections", smallIs);
    check("  and that page is given no hold on the deck's", !!smallIs && smallIs.opener === true, smallIs);
    if (smallWindow) note(`the small window: ${JSON.stringify(smallWindow.bounds)}; the deck's: ${JSON.stringify(first.bounds)}`);
    if (small) await small.close();
    await pause(600);
    check("closed, the deck's window is the one that is left", (await browser.targets()).filter((t) => t.type() === "page").length === before, (await browser.targets()).map((t) => t.type() + " " + t.url()));
    await page.bringToFront();

    // ── a new conversation ──
    const fresh = await page.$eval("#fresh", (b) => ({ shown: !b.hidden && b.getBoundingClientRect().width > 0, off: b.disabled, where: b.parentElement.className || b.parentElement.id }));
    check("the page has a control that starts a new conversation", fresh.shown && !fresh.off && seen.session === "web:general", [fresh, seen.session]);
    await page.click("#fresh");
    await page.waitForFunction(() => window.holon.state().session !== "web:general", { timeout: 8000 }).catch(() => {});
    const started = await page.evaluate(() => window.holon.state().session);
    const kept = (await get(spy + "/settings-file").catch(() => null) || {}).session;
    check("pressed, the harness starts one, the page is in it with an empty log, and the deck remembers it",
          /^web:general-/.test(started) && kept === started && (await page.$$eval("#log .turn", (ns) => ns.length)) === 0
          && /the one before is kept/.test(await page.$eval("#log", (n) => n.innerText)), [started, kept, await page.$eval("#log", (n) => n.innerText.trim())]);
    await page.click("#box"); await page.keyboard.type("hello from " + SYSTEM); await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("#log .turn").length >= 2 && document.body.dataset.presence === "listening", { timeout: 15000 }).catch(() => {});
    await page.reload();
    await page.waitForFunction(() => document.body.dataset.presence === "listening", { timeout: 15000 }).catch(() => {});
    await pause(500);
    const after = await page.evaluate(() => ({ session: window.holon.state().session, turns: document.querySelectorAll("#log .turn").length }));
    check("what is said there stays there: the window opened again is in the same conversation", after.session === started && after.turns === 2, after);
    await page.click("#fresh");
    await page.waitForFunction((was) => window.holon.state().session !== was, { timeout: 8000 }, started).catch(() => {});
    await page.click("#log .meta button");
    await page.waitForFunction((want) => window.holon.state().session === want, { timeout: 8000 }, started).catch(() => {});
    await pause(500);
    const back = await page.evaluate(() => ({ session: window.holon.state().session, turns: document.querySelectorAll("#log .turn").length }));
    check("and the conversation before is one press away", back.session === started && back.turns === 2, back);

    // ── the whole screen ──
    const state0 = await fullState();
    check("in a window, the page can fill the screen itself", state0.on === false && state0.can === true && state0.key === "", state0);
    if (yako) {
      check("  and the look's control offers it", (await fullLabel()) === "全画面FULL", await fullLabel());
      await page.click("#yk-full");
      await page.waitForFunction(() => !!document.fullscreenElement, { timeout: 6000 }).catch(() => {});
      await pause(1200);
      const filled = { label: await fullLabel(), state: await fullState(), window: (await windowOf(cdp)).bounds.windowState,
                       size: await page.evaluate(() => [innerWidth, innerHeight, screen.width, screen.height]) };
      // As wide as the screen, and taller than it was. (Not "as tall as the screen": a browser
      // run as root in a container keeps its warning about the sandbox above the page.)
      check("pressed, the window fills the screen and the control offers the way back",
            filled.window === "fullscreen" && filled.label === "解除EXIT FULL" && filled.state.on && filled.state.can
            && filled.size[0] === filled.size[2] && filled.size[1] > seen.size[1], [filled, seen.size]);
      await page.click("#yk-full");
      await page.waitForFunction(() => !document.fullscreenElement, { timeout: 6000 }).catch(() => {});
      await pause(1200);
      const unfilled = { label: await fullLabel(), state: await fullState(), window: (await windowOf(cdp)).bounds.windowState };
      check("pressed again, it is a window again", unfilled.window === "normal" && unfilled.label === "全画面FULL" && !unfilled.state.on, unfilled);
    }
    // Full-screen as the browser does it — what the icon's default (--start-fullscreen) and F11 do. The page cannot undo that.
    await cdp.send("Browser.setWindowBounds", { windowId: first.windowId, bounds: { windowState: "fullscreen" } });
    await page.waitForFunction(() => matchMedia("(display-mode: fullscreen)").matches, { timeout: 6000 }).catch(() => {});
    await pause(800);
    const held = { shownAs: await shownAs(), state: await fullState(), label: yako ? await fullLabel() : "全画面" + KEY, window: (await windowOf(cdp)).bounds.windowState };
    check(`put full-screen by the browser, the page sees it, and names the key that leaves it (${KEY}) instead of a control that cannot`,
          held.window === "fullscreen" && held.state.on && !held.state.can && held.state.key === KEY && held.label === "全画面" + KEY, held);
    if (yako) {
      await page.click("#yk-full");
      await pause(400);
      const said = { hint: await hint(), window: (await windowOf(cdp)).bounds.windowState, mine: await page.evaluate(() => !!document.fullscreenElement) };
      check("  pressed there, it says so, and changes nothing", said.hint.startsWith(KEY + " leaves full-screen") && said.window === "fullscreen" && !said.mine, said);
    }
    await cdp.send("Browser.setWindowBounds", { windowId: first.windowId, bounds: { windowState: "normal" } });
    await page.waitForFunction(() => !matchMedia("(display-mode: fullscreen)").matches, { timeout: 6000 }).catch(() => {});
    await pause(800);
    const released = { state: await fullState(), label: yako ? await fullLabel() : "全画面FULL", window: (await windowOf(cdp)).bounds.windowState };
    check("out of it again, the control is the page's again", released.window === "normal" && !released.state.on && released.state.can && released.label === "全画面FULL", released);

    check("no page or CSP errors in the window", errors.length === 0, errors);
  } catch (e) {
    check("the run completed", false, String((e && e.message) || e).split("\n")[0]);
  } finally {
    await browser.disconnect();
  }
})().then(() => {
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `\n${failed} FAILED` : `\nall ${results.length} checks passed`);
  process.exit(failed);
});
