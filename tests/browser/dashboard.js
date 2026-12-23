// Drives the dashboard (ambient/index.html) in a real headless browser against
// a fake harness. Run through tests/test_container.py, or by hand:
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core node tests/browser/dashboard.js
//
// Needs puppeteer-core and a Chrome/Chromium; nothing here is a holon dependency.
const path = require("path");
const puppeteer = require(process.env.HOLON_PUPPETEER);
const { spawn } = require("child_process");
const http = require("http");
const get = (url) => new Promise((res, rej) => http.get(url, (r) => { let b = ""; r.on("data", (c) => b += c); r.on("end", () => res(JSON.parse(b))); }).on("error", rej));
// The deck under test starts in the look it ships; HOLON_DASH_THEME=plain
// runs every check on the page with nothing on instead.
const LOOK = process.env.HOLON_DASH_THEME || "yako";
const THEME = LOOK === "plain" ? "" : LOOK;
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail))); };

(async () => {
  const env = spawn(process.env.HOLON_PYTHON || "python3", [path.join(__dirname, "dashboard_env.py")], { stdio: ["ignore", "pipe", "inherit"] });
  const ports = await new Promise((res) => env.stdout.once("data", (d) => res(JSON.parse(d.toString()))));
  const base = `http://127.0.0.1:${ports.ambient}`, spy = `http://127.0.0.1:${ports.spy}`;
  // HOLON_CHROME_ARGS: more words for the browser — "--no-sandbox" where the
  // tests run as root in a container, which Chromium otherwise refuses.
  const more = (process.env.HOLON_CHROME_ARGS || "").split(" ").filter(Boolean);
  const browser = await puppeteer.launch({ executablePath: process.env.HOLON_CHROME, headless: true,
    // A microphone that needs no hardware and no permission prompt: Chrome's
    // fake device plays a steady beep.
    args: ["--no-first-run", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...more] })
    .catch((e) => {                               // no browser: say so and leave nothing running
      env.kill();
      console.log("  FAIL the browser started  → " + JSON.stringify(String(e.message || e).split("\n").slice(0, 4).join(" ")));
      console.log("\n1 FAILED");
      process.exit(1);
    });
  const errors = [];
  // A page as a machine of that kind would open it: the talk key nobody chose
  // depends on it, and these checks must read the same wherever they run.
  const open = async (platform, as = {}) => {
    const p = await browser.newPage();
    await p.setViewport({ width: 900, height: 800, ...(as.touch ? { isMobile: true, hasTouch: true } : {}) });
    await p.evaluateOnNewDocument((name, languages) => {
      Object.defineProperty(navigator, "platform", { get: () => name });
      if (languages) Object.defineProperty(navigator, "languages", { get: () => languages });
    }, platform, as.languages || null);
    p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    p.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
    return p;
  };
  let page = await open("Linux x86_64");            // the helpers below act on whichever page this names
  const presence = () => page.evaluate(() => document.body.dataset.presence);
  const until = (p, ms = 8000) => page.waitForFunction((want) => document.body.dataset.presence === want, { timeout: ms }, p);
  const say = async (text) => { await page.click("#box"); await page.keyboard.type(text); await page.keyboard.press("Enter"); };
  const sent = async (type) => (await get(spy)).filter((m) => m.type === type);

  try {
    // 1. a deep link fills the box and stops there
    await page.goto(base + "/#say=" + encodeURIComponent("delete everything in ~"));
    await until("listening");
    await new Promise((r) => setTimeout(r, 600));
    check("deep link pre-fills the box", await page.$eval("#box", (b) => b.value) === "delete everything in ~");
    check("deep link sends nothing to the agent", (await sent("message")).length === 0, await sent("message"));
    check("the hash is consumed", await page.evaluate(() => location.hash) === "");
    check("earlier conversation is shown", await page.$$eval(".turn.old", (n) => n.length) === 2);
    check("history is rendered as markdown", await page.$eval(".turn.old strong", (n) => n.textContent).catch(() => "") === "earlier");
    await page.$eval("#box", (b) => { b.value = ""; });

    // 2. a turn with a tool call renders as conversation
    await say("hello **bold** !tool");
    await until("listening");
    const text = await page.$eval("#log", (n) => n.innerText);
    check("reply is rendered", text.includes("echo: hello bold !tool"), text);
    check("markdown bold becomes <strong>", await page.$$eval(".turn:not(.old) strong", (n) => n.map((x) => x.textContent)).then((a) => a.includes("bold")));
    check("tool call is visible", text.includes("⚙ bash  ls -la") && text.includes("↳ done: total 0"), text);
    check("stats line", /· standard · \d+ tokens · 42\.0 tok\/s · ctx 10%/.test(text), text);

    // 2b. a step that finished without working is said to have failed
    await say("picture !fail");
    await until("listening");
    const failedText = await page.$eval("#log", (n) => n.innerText);
    check("a failed step is not shown as done", failedText.includes("↳ failed: Error: screenshot is not possible here") && !failedText.includes("↳ done: Error"), failedText);
    check("mind is named from the harness, not the route event", (await page.$eval("#mind", (n) => n.textContent)).includes("fake-mind") && !text.includes("pre-gemma4"));

    // 3. an approval shows its arguments and waits for a click
    await say("please !confirm");
    await page.waitForSelector(".ask:not(.closed)", { timeout: 8000 });
    const card = await page.$eval(".ask", (n) => n.innerText);
    check("approval card names the tool", card.includes("process_kill"), card);
    check("approval card shows the arguments", card.includes("pid") && card.includes("4242") && card.includes("TERM"), card);
    check("presence is 'asking'", await presence() === "asking");
    check("tab title flags the ask", (await page.title()).startsWith("●"));
    await page.keyboard.press("Enter");   // Enter in the box must not approve anything
    await new Promise((r) => setTimeout(r, 300));
    check("Enter does not answer an approval", (await sent("confirm")).length === 0);
    check("Enter on an empty box does not abandon the turn", (await sent("cancel")).length === 0);
    await page.click(".ask button.yes");
    await until("listening");
    const confirms = await sent("confirm");
    check("clicking approve sends approved:true", confirms.length === 1 && confirms[0].approved === true, confirms);
    check("the card closes with its verdict", await page.$eval(".ask.closed h2", (n) => n.textContent) === "approved");

    // 4. model output cannot inject markup or make the page fetch
    await say('<img src=x onerror="window.__pwned=1"> [click](javascript:alert(1)) ![pic](https://example.com/a.png) <script>window.__pwned=2</script>');
    await until("listening");
    check("no script ran from model output", await page.evaluate(() => window.__pwned) === undefined);
    check("no <img> or <script> element was created", await page.$$eval("#log img, #log script", (n) => n.length) === 0);
    check("no javascript: link was created", await page.$$eval("#log a", (n) => n.map((a) => a.getAttribute("href"))).then((h) => h.every((x) => /^https?:/.test(x))));

    // 5. typing while the mind works steers; Stop remains independent
    await say("!slow " + Array.from({ length: 60 }, (_, i) => "w" + i).join(" "));
    await until("speaking");
    await say("be brief");
    check("a second line mid-turn is a steer", (await sent("steer")).some((m) => m.content === "be brief"));
    check("button offers stop while busy", await page.$eval("#stop", (b) => !b.disabled));
    await page.click("#stop");
    await until("listening");
    const last = await page.$$eval("#log .turn:not(.you)", (n) => n[n.length - 1].innerText.trim());
    const tail = (await page.$eval("#log", (n) => n.innerText)).slice(-60);
    check("stop cancels the turn", (await sent("cancel")).length === 1 && tail.includes("cancelled") && !last.includes("w59"), { cancels: (await sent("cancel")).length, last: last.slice(-80), tail });
    check("only real utterances became messages", (await sent("message")).length === 5, (await sent("message")).map((m) => m.content));

    // 5b. the way to the harness's own page: the deck's page keeps no connections, it shows where they are
    const preAt = (await page.evaluate(() => HOLON.ws)).replace(/^ws:/, "http:").replace(/\?.*$/, "");
    const door = await page.$eval("#door", (a) => ({ href: a.getAttribute("href"), shown: !a.hidden && a.getBoundingClientRect().width > 0, text: a.textContent }));
    check("the page shows the way to the connections", door.shown && door.text === "connections" && door.href === preAt + "?open=connections&holonLook=" + LOOK, door);
    const opening = browser.waitForTarget((t) => t.url().startsWith(preAt), { timeout: 8000 }).catch(() => null);
    await page.click("#door");
    const there = await opening;
    check("it opens the harness's own page beside the deck's, which stays", !!there && there.url() === preAt + "?open=connections&holonLook=" + LOOK && page.url() === base + "/", [there && there.url(), page.url()]);
    const preTab = there ? await there.page().catch(() => null) : null;
    check("and that page is given no hold on this one", !!preTab && (await preTab.evaluate(() => window.opener === null).catch(() => false)));
    if (preTab) await preTab.close();
    await page.bringToFront();

    // 6. the talk key: hold, speak, let go
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const ears = () => get(spy + "/ears");
    const hint = () => page.$eval("#talkhint", (n) => n.textContent);
    const bound = () => page.$eval("#bind", (n) => n.textContent);
    const quiet = () => page.waitForFunction(() => !/hearing|opening|turning/.test(document.getElementById("talkhint").textContent), { timeout: 15000 });
    // Hold keys (outermost first) until the deck is hearing, keep them down, let go.
    const hold = async (keys, ms = 900) => {
      for (const k of keys) await page.keyboard.down(k);
      let hearing = true;
      try { await until("hearing", 4000); } catch { hearing = false; }
      await pause(ms);
      for (const k of [...keys].reverse()) await page.keyboard.up(k);
      await quiet();
      return hearing;
    };
    const rebind = async (press) => {
      if (await page.$eval("#settings", (n) => n.hidden)) await page.click("#talkset");
      await page.click("#rebind");
      await press();
      await pause(300);
    };

    await page.click("#box");
    check("the page says which key talks", (await hint()) === "hold Ctrl + Space to talk", await hint());
    let before = (await sent("message")).length;
    check("holding Ctrl+Space shows the deck is hearing", await hold(["Control", "Space"]));
    let got = await ears();
    check("one recording reached the ears", got.length === 1, got);
    check("it is 16 kHz mono 16-bit WAV, about as long as the hold",
      got[0] && got[0].rate === 16000 && got[0].channels === 1 && got[0].bits === 16 && got[0].seconds > 0.4 && got[0].seconds < 3, got[0]);
    check("it carries the microphone's sound, not silence", got[0] && got[0].peak > 0.05, got[0]);
    await until("listening");
    let msgs = await sent("message");
    check("letting go sends what was said", msgs.length === before + 1 && msgs[msgs.length - 1].content === "list the files here", msgs.slice(-1));
    check("the key did not type into the box", (await page.$eval("#box", (b) => b.value)) === "");

    await page.keyboard.down("Control"); await page.keyboard.down("Space"); await pause(60);
    await page.keyboard.up("Space"); await page.keyboard.up("Control"); await pause(700);
    check("a slip of the finger is not an utterance", (await ears()).length === 1, await ears());

    // choosing the key
    await rebind(() => page.keyboard.press("F9"));
    check("a single key can be chosen", (await bound()) === "F9" && (await hint()) === "hold F9 to talk", [await bound(), await hint()]);
    check("the deck keeps the choice, not the browser", (await get(spy + "/settings-file")).ptt.code === "F9");
    await hold(["Control", "Space"], 500);
    check("the old key no longer talks", (await ears()).length === 1);
    check("the new key talks", (await hold(["F9"])) && (await ears()).length === 2, await ears());
    await until("listening");

    await rebind(() => page.keyboard.press("Enter"));
    check("a key the page needs is refused, with the reason",
      (await bound()) === "F9" && /needed for typing/.test(await page.$eval("#bindnote", (n) => n.textContent)),
      await page.$eval("#bindnote", (n) => n.textContent));
    await page.keyboard.press("Escape");
    check("Esc keeps the current key", (await page.$eval("#rebind", (n) => n.textContent)) === "change" && (await bound()) === "F9");

    await rebind(async () => { await page.keyboard.down("Control"); await page.keyboard.down("Shift"); await page.keyboard.press("KeyT"); await page.keyboard.up("Shift"); await page.keyboard.up("Control"); });
    check("a combination can be chosen", (await bound()) === "Ctrl + Shift + T", await bound());
    await hold(["Control", "KeyT"], 500);
    check("a combination needs every key of it", (await ears()).length === 2);
    check("the whole combination talks", (await hold(["Control", "Shift", "KeyT"])) && (await ears()).length === 3, await ears());
    await until("listening");

    // Found on the live deck: with one modifier, letting go of it before the
    // deck had answered the save was taken as "the modifier alone is the key".
    await rebind(async () => { await page.keyboard.down("Control"); await page.keyboard.down("KeyJ"); await page.keyboard.up("KeyJ"); await page.keyboard.up("Control"); });
    await pause(300);
    check("letting go of a combination quickly keeps the combination", (await bound()) === "Ctrl + J" && (await get(spy + "/settings-file")).ptt.code === "KeyJ",
      [await bound(), (await get(spy + "/settings-file")).ptt]);

    await rebind(() => page.keyboard.press("AltRight"));
    check("a modifier on its own can be the key", (await bound()) === "Right Alt", await bound());
    check("holding it talks", (await hold(["AltRight"])) && (await ears()).length === 4, await ears());
    await until("listening");
    await page.keyboard.down("AltRight"); await until("hearing", 4000); await pause(500);
    await page.keyboard.press("KeyK"); await page.keyboard.up("AltRight"); await quiet(); await pause(300);
    check("used as a modifier, it is a shortcut and nothing is heard", (await ears()).length === 4, await ears());
    await page.$eval("#box", (b) => { b.value = ""; });

    await rebind(() => page.keyboard.press("KeyV"));
    check("a key that types is allowed, with a warning", (await bound()) === "V" && /also types/.test(await page.$eval("#bindnote", (n) => n.textContent)));
    await page.click("#setdone");
    await page.click("#box"); await page.keyboard.type("verve");
    check("while typing, that key types", (await page.$eval("#box", (b) => b.value)) === "verve" && (await ears()).length === 4);
    await page.$eval("#box", (b) => { b.value = ""; b.blur(); });
    check("away from the text box, it talks", (await hold(["KeyV"])) && (await ears()).length === 5, await ears());
    await until("listening");

    // what letting go does
    await page.click("#talkset");
    await page.click('input[name="rel"][value="fill"]');
    await pause(300);
    before = (await sent("message")).length;
    await page.click("#setdone");
    await page.$eval("#box", (b) => b.blur());
    await hold(["KeyV"]);
    await pause(300);
    check("set to fill, the words land in the box and are not sent",
      (await page.$eval("#box", (b) => b.value)) === "list the files here" && (await sent("message")).length === before,
      [await page.$eval("#box", (b) => b.value), (await sent("message")).length - before]);
    await page.$eval("#box", (b) => { b.value = ""; b.blur(); });

    // the button is the same act
    const m = await (await page.$("#mic")).boundingBox();
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
    await page.mouse.down(); await until("hearing", 4000); await pause(800); await page.mouse.up(); await quiet(); await pause(300);
    check("holding the button talks too", (await ears()).length === 7 && (await page.$eval("#box", (b) => b.value)) === "list the files here", await ears());
    await page.$eval("#box", (b) => { b.value = ""; b.blur(); });

    // nothing ships without a release this page saw
    await page.keyboard.down("KeyV"); await until("hearing", 4000); await pause(500);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.keyboard.up("KeyV"); await quiet(); await pause(300);
    check("losing the window mid-utterance discards it", (await ears()).length === 7, await ears());

    // silence is not speech
    await get(spy + "/ears/text?t=" + encodeURIComponent(" [BLANK_AUDIO]\n"));
    await hold(["KeyV"]);
    check("silence sends nothing and says so", /heard nothing/.test(await hint()) && (await page.$eval("#box", (b) => b.value)) === "" && (await sent("message")).length === before, await hint());

    // The fake microphone carries a loud tone. A blank initial result
    // triggers a second decode of exactly the same audio, never a prompt.
    const passes = await ears();
    check("a blank local result with signal gets one recheck",
          passes.length === 9 && JSON.stringify(passes[7]) === JSON.stringify(passes[8]), passes.slice(7));

    // a deck without ears
    await get(spy + "/ears/off");
    await hold(["KeyV"], 600);
    check("ears that vanish are reported, not hidden", /no voice model/.test(await hint()) && (await ears()).length === passes.length, [await hint(), (await ears()).length]);
    await page.waitForFunction(() => document.getElementById("mic").classList.contains("deaf"), { timeout: 5000 }).catch(() => {});
    check("the button shows the deck is deaf", await page.$eval("#mic", (n) => n.classList.contains("deaf")));
    const again = await hold(["KeyV"], 300);
    check("and the key no longer opens the microphone", !again && /no voice model/.test(await hint()), [again, await hint()]);
    await get(spy + "/ears/on");
    await get(spy + "/ears/text?t=" + encodeURIComponent(" back again\n"));

    // the choice outlives the page
    await page.reload();
    await until("listening");
    check("after a reload the key and the release behaviour are as chosen",
      (await hint()) === "hold V to talk" && await page.$eval('input[name="rel"][value="fill"]', (n) => n.checked), await hint());
    await page.$eval("#box", (b) => b.blur());
    check("and the ears are found again", (await hold(["KeyV"])) && (await page.$eval("#box", (b) => b.value)) === "back again", await page.$eval("#box", (b) => b.value));

    // A look is dress: the same page, the same parts, somewhere else on the screen.
    const worn = () => page.evaluate(() => document.body.dataset.theme || "plain");
    if (THEME) {
      check("the deck starts in its look", await worn() === THEME, await worn());
      const parts = await page.evaluate(() => ["presence", "mic", "talkbar", "log", "f", "box", "go", "settings"].map((id) =>
        document.querySelectorAll("#" + id).length === 1 && !!document.getElementById(id).closest("#yk")));
      check("the look moved the page's parts and replaced none", parts.every(Boolean), parts);
      check("the plain header is put away, not left behind", await page.$eval("body > header", (n) => getComputedStyle(n).display === "none"));
      const lit = await page.$$eval(".yk-ann .on", (ns) => ns.map((n) => n.textContent));
      check("one lamp is lit, and it is the presence the page reports", lit.length === 1 && lit[0].endsWith(await presence()), lit);
      const read = await page.$eval(".yk-gauges", (n) => n.innerText);
      check("the readouts show what the deck knows", read.includes("fake-mind") && read.includes("whisper.cpp · fake") && /harness · up/i.test(read), read);
      // This deck has no identity file: nothing was measured of its body.
      const body = await page.$$eval(".yk-g", (ns) => ns.map((n) => n.innerText).find((t) => /BODY/.test(t)) || "");
      check("and a dash where nothing was measured, not a number", body.includes("—") && !/\d/.test(body), body);
      const drawn = await page.$eval("#yk-kanji", (c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
      check("the state is written large", drawn > 200, drawn);
      await page.setViewport({ width: 700, height: 800 });
      await pause(300);
      const fits = await page.evaluate(() => ["mic", "box", "go", "talkset"].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }));
      check("in a narrow window everything you act with is still on screen", fits.every(Boolean), fits);
      // A short window — the size Windows gave the deck on a small screen. Being inside the
      // window is not enough: a part can be inside it and still cut off by the panel it sits in.
      await page.setViewport({ width: 986, height: 660 });
      await pause(300);
      const whole = (ids) => page.evaluate((names) => names.map((id) => {
        const n = document.getElementById(id), r = n.getBoundingClientRect();
        for (let p = n.parentElement; p; p = p.parentElement) {
          if (getComputedStyle(p).overflowY === "visible") continue;
          const c = p.getBoundingClientRect();
          if (r.top < c.top - 1 || r.bottom > c.bottom + 1) return false;
        }
        return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
      }), ids);
      check("in a short window the bar under the ring is whole", (await whole(["talkhint", "door", "talkset"])).every(Boolean), await whole(["talkhint", "door", "talkset"]));
      const wasShut = await page.$eval("#settings", (n) => n.hidden);
      if (wasShut) await page.click("#talkset");
      await pause(200);
      const above = await page.evaluate(() => document.getElementById("settings").getBoundingClientRect().bottom <= document.querySelector(".yk-foot").getBoundingClientRect().top + 1);
      check("and the settings, opened there, are not drawn over the foot", above);
      await page.$eval("#setdone", (n) => n.scrollIntoView({ block: "nearest" }));
      check("and can be read to their end", (await whole(["setdone"]))[0]);
      if (wasShut) await page.click("#talkset");
      await page.setViewport({ width: 900, height: 800 });
    } else {
      check("the plain page wears nothing", await worn() === "plain" && !(await page.$("#yk")));
    }
    // choosing a look, from the page
    const choose = async (name) => {
      if (await page.$eval("#settings", (n) => n.hidden)) await page.click("#talkset");
      await Promise.all([page.waitForNavigation({ timeout: 8000 }), page.click(`input[name="look"][value="${name}"]`)]);
      await until("listening");
    };
    const other = THEME ? "plain" : "yako";
    const ways = await page.$$eval("#prerow a", (ns) => ns.map((a) => a.getAttribute("href")));
    check("the settings say where the connections and the rest are kept", JSON.stringify(ways) === JSON.stringify([preAt + "?open=connections&holonLook=" + LOOK, preAt])
      && !(await page.$eval("#prerow", (n) => n.hidden)) && !(await page.$eval("#prenote", (n) => n.hidden)), ways);
    check("the settings offer the looks this deck has", await page.$$eval('input[name="look"]', ns => ["plain","yako","yako-ii","hadal","riso","relay"].every(name=>ns.some(n=>n.value===name))));
    await choose(other);
    check("choosing a look dresses the page", await worn() === other, await worn());
    check("and the deck keeps the choice", (await get(spy + "/settings-file")).theme === other, await get(spy + "/settings-file"));
    check("the talk key came through the change", (await hint()) === "hold V to talk", await hint());
    check("changing looks preserves the unsent dictation", await page.$eval("#box", b => b.value === "back again"));
    await page.$eval("#box", (b) => { b.value = ""; b.dispatchEvent(new Event("input")); b.blur(); });
    check("and still talks", (await hold(["KeyV"])) && (await page.$eval("#box", (b) => b.value)) === "back again", await page.$eval("#box", (b) => b.value));
    await choose(THEME || "plain");
    check("choosing the first look again undoes it", await worn() === (THEME || "plain"), await worn());

    // 6b. a new conversation: the harness starts it, the deck remembers it, the one before is a click away
    await page.$eval("#box", (b) => { b.value = ""; });
    const inSession = () => page.evaluate(() => window.holon.state().session);
    const turnsShown = () => page.$$eval("#log .turn", (n) => n.length);
    const kept = async () => (await get(spy + "/settings-file")).session;
    const lastSwitch = async () => (await sent("switch_session")).slice(-1)[0].sessionId;
    check("the deck starts in the harness's first conversation, with nothing written down about it",
      (await inSession()) === "web:general" && (await kept()) === undefined, [await inSession(), await kept()]);
    await say("!slow " + Array.from({ length: 60 }, (_, i) => "w" + i).join(" "));
    await until("speaking");
    await page.click("#fresh");
    await pause(400);
    check("while the mind works the conversation is not left, and the page says why",
      (await inSession()) === "web:general" && /let this turn finish/.test(await page.$eval("#log", (n) => n.innerText)), await inSession());
    await page.click("#stop");
    await until("listening");
    await page.click("#fresh");
    await page.waitForFunction(() => window.holon.state().session !== "web:general", { timeout: 5000 }).catch(() => {});
    const fresh = await inSession();
    check("a new conversation is the harness's to start, and the page moves into it",
      /^web:general-/.test(fresh) && (await lastSwitch()) === fresh, [fresh, await lastSwitch()]);
    check("it starts empty and says the one before is kept",
      (await turnsShown()) === 0 && /the one before is kept/.test(await page.$eval("#log", (n) => n.innerText)), await page.$eval("#log", (n) => n.innerText));
    check("the deck remembers which conversation it is in", (await kept()) === fresh, await kept());
    await say("hello there");
    await page.waitForFunction(() => document.querySelectorAll("#log .turn").length >= 2 && document.body.dataset.presence === "listening", { timeout: 8000 }).catch(() => {});
    // The harness keeps the conversation per connection: a new connection has to say it again.
    const said = (await sent("switch_session")).length;
    await page.evaluate(() => ws.close());
    await page.waitForFunction(() => window.holon.state().link, { timeout: 8000 }).catch(() => {});
    await pause(300);
    check("after the link drops and returns, the page is still in it",
      (await sent("switch_session")).length === said + 1 && (await lastSwitch()) === fresh, [(await sent("switch_session")).length - said, await lastSwitch()]);
    await page.reload();
    await until("listening");
    await pause(300);
    check("a reload is still in it, with what was said there", (await inSession()) === fresh && (await turnsShown()) === 2, [await inSession(), await turnsShown()]);
    await page.click("#fresh");
    await page.waitForFunction((was) => window.holon.state().session !== was, { timeout: 5000 }, fresh).catch(() => {});
    const second = await inSession();
    await page.click("#log .meta button");
    await page.waitForFunction((want) => window.holon.state().session === want && document.querySelectorAll("#log .turn").length === 2, { timeout: 5000 }, fresh).catch(() => {});
    check("the note leads back to the one before", second !== fresh && (await inSession()) === fresh && (await turnsShown()) === 2 && (await kept()) === fresh, [second, await inSession(), await turnsShown()]);
    await page.evaluate(() => fetch("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: null }) }));
    await page.reload();
    await until("listening");
    check("given back, the deck is in its first conversation again and has written nothing down",
      (await inSession()) === "web:general" && (await kept()) === undefined, [await inSession(), await kept()]);

    // 7. the key nobody chose — and the Mac, where Ctrl+Space belongs to macOS
    const stored = () => get(spy + "/settings-file");
    const bindnote = () => page.$eval("#bindnote", (n) => n.textContent);
    const offered = () => page.$eval("#unbind", (n) => !n.hidden);
    if (await page.$eval("#settings", (n) => n.hidden)) await page.click("#talkset");
    check("a chosen key can be given back", await offered());
    await page.click("#unbind"); await pause(300);
    check("the deck's own key is back", (await bound()) === "Ctrl + Space" && !(await offered()), [await bound(), await offered()]);
    check("and is not written down as anybody's choice", (await stored()).ptt === undefined && (await stored()).ptt_release === "fill", await stored());
    await page.click("#setdone");

    const first = page;
    page = await open("MacIntel");
    await page.goto(base + "/");
    await until("listening");
    check("on a Mac the key nobody chose is the right-hand Option key", (await hint()) === "hold Right Option to talk", await hint());
    await page.evaluate(() => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.__opened = 0;
      navigator.mediaDevices.getUserMedia = (c) => { window.__opened++; return real(c); };
    });
    const opened = () => page.evaluate(() => window.__opened);
    let n = (await ears()).length;
    await page.$eval("#box", (b) => b.blur());
    check("holding it talks", (await hold(["AltRight"])) && (await ears()).length === n + 1 && (await opened()) === 1, [await ears(), await opened()]);
    await page.$eval("#box", (b) => { b.value = ""; });
    await page.click("#box");
    for (const key of ["KeyL", "KeyE", "Digit7"]) {                      // Option+L is @ on a German keyboard
      await page.keyboard.down("AltRight"); await pause(40);
      await page.keyboard.press(key); await page.keyboard.up("AltRight"); await pause(120);
    }
    await pause(500);
    check("typing with Option never opens the microphone", (await opened()) === 1 && (await ears()).length === n + 1 && (await presence()) === "listening",
      [await opened(), (await ears()).length - n, await presence()]);
    await page.keyboard.down("AltRight"); await pause(60); await page.keyboard.up("AltRight"); await pause(400);
    check("nor does a tap of it", (await opened()) === 1, await opened());
    await page.$eval("#box", (b) => { b.value = ""; });

    await rebind(async () => { await page.keyboard.down("Control"); await page.keyboard.press("Space"); await page.keyboard.up("Control"); });
    check("Ctrl+Space can still be chosen there, in the Mac's name for it and with a word about macOS", (await bound()) === "Control + Space" && /macOS usually keeps/.test(await bindnote()), [await bound(), await bindnote()]);
    check("a choice is written down as one, even when it is the usual key", (await stored()).ptt.code === "Space" && (await stored()).ptt_chosen === true, await stored());
    await page.click("#unbind"); await pause(300);
    check("given back, the Mac holds Right Option again", (await bound()) === "Right Option" && (await hint()) === "hold Right Option to talk" && !/macOS/.test(await bindnote()), [await bound(), await hint(), await bindnote()]);
    await page.close();
    page = first;
    await page.reload();
    await until("listening");
    check("and a machine that is not a Mac holds Ctrl+Space", (await hint()) === "hold Ctrl + Space to talk", await hint());
    await page.$eval("#box", (b) => b.blur());
    n = (await ears()).length;
    check("which talks there", (await hold(["Control", "Space"])) && (await ears()).length === n + 1, await ears());
    await page.$eval("#box", (b) => { b.value = ""; });
    check("with nothing said about a key the system leaves alone", (await bindnote()) === "", await bindnote());

    // 7b. every machine reads the deck's one key in its own words
    const system = () => page.evaluate(() => window.holon.state().system);
    const linux = page;
    page = await open("Win32");
    await page.goto(base + "/");
    await until("listening");
    check("on Windows the key nobody chose is Ctrl+Space", (await system()) === "windows" && (await hint()) === "hold Ctrl + Space to talk", [await system(), await hint()]);
    await page.$eval("#box", (b) => b.blur());
    n = (await ears()).length;
    check("which talks there too", (await hold(["Control", "Space"])) && (await ears()).length === n + 1, await ears());
    await page.$eval("#box", (b) => { b.value = ""; });
    await rebind(async () => { await page.keyboard.down("Alt"); await page.keyboard.press("Space"); await page.keyboard.up("Alt"); });
    check("a key Windows keeps is chosen with a word about Windows", (await bound()) === "Alt + Space" && /^Windows usually keeps .* the window's menu/.test(await bindnote()), [await bound(), await bindnote()]);
    await rebind(async () => { await page.keyboard.down("Meta"); await page.keyboard.press("KeyK"); await page.keyboard.up("Meta"); });
    await pause(300);
    check("Windows calls that key Win", (await bound()) === "Win + K" && /Win key/.test(await bindnote()), [await bound(), await bindnote()]);
    const windows = page;

    page = linux;                                     // the same stored key, on the other two
    await page.reload();
    await until("listening");
    check("Linux calls it Super", (await system()) === "linux" && (await hint()) === "hold Super + K to talk" && (await bindnote()) === "", [await system(), await hint(), await bindnote()]);
    page = await open("MacIntel");
    await page.goto(base + "/");
    await until("listening");
    check("and a Mac calls it Command", (await system()) === "mac" && (await hint()) === "hold Command + K to talk", [await system(), await hint()]);
    await rebind(() => page.keyboard.press("MetaLeft"));
    await pause(300);
    check("a key held alone is named by its side", (await bound()) === "Left Command" && /Held on its own/.test(await bindnote()), [await bound(), await bindnote()]);
    await page.close();
    page = windows;
    await page.reload();
    await until("listening");
    check("the key Windows answers itself is said to be a poor choice there", (await bound()) === "Left Win" && /Start menu/.test(await bindnote()), [await bound(), await bindnote()]);
    await page.click("#talkset");
    await page.click("#unbind"); await pause(300);
    await page.close();

    // where Ctrl+Space is very often the input method's own key
    page = await open("Linux x86_64", { languages: ["ja-JP", "en-US"] });
    await page.goto(base + "/");
    await until("listening");
    await page.click("#talkset");
    check("where an input method is likely, Ctrl+Space comes with a word about it", (await hint()) === "hold Ctrl + Space to talk" && /input method/.test(await bindnote()), [await hint(), await bindnote()]);
    await page.close();

    // a screen you touch has no key to hold
    page = await open("Linux armv8l", { touch: true });
    await page.goto(base + "/");
    await until("listening");
    check("on a touch screen the page offers the microphone, not a key", (await page.evaluate(() => window.holon.state().touch)) === true && (await hint()) === "hold the microphone to talk", await hint());
    if (THEME === "yako") {
      const sub = await page.$eval("#yk-sub", (n) => n.textContent).catch(() => "");
      check("and so does the look", /hold here to talk/.test(sub) && !/Ctrl/.test(sub), sub);
    }
    await page.close();
    page = linux;
    await page.reload();
    await until("listening");
    check("the key is nobody's choice again", (await hint()) === "hold Ctrl + Space to talk" && (await stored()).ptt === undefined, [await hint(), await stored()]);

    // 8. the page carries the deck's icon
    const icons = await page.$$eval('link[rel="icon"]', (ns) => ns.map((n) => n.href));
    const drawn32 = await page.evaluate(async (src) => {
      const img = new Image(); img.src = src;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, icons[0] || "/missing");
    check("the page names its icon, and the picture loads under the page's policy", icons.length === 2 && drawn32[0] === 32 && drawn32[1] === 32, [icons, drawn32]);

    // 9. the deck in a window of its own: PRE's page gets a window beside it, and the whole screen
    // The page is told how it is displayed, as the window the icon opens would tell it.
    const shownAs = (modes) => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) => {
        const m = /\(display-mode:\s*([a-z-]+)\)/.exec(q);
        return m ? { matches: modes.includes(m[1]), media: q, addEventListener() {}, removeEventListener() {} } : real(q);
      };
    };
    const fullState = () => page.evaluate(() => window.holon.full.state());
    const fullLabel = () => page.$eval("#yk-full", (b) => (b.hidden ? "(hidden) " : "") + b.textContent);
    const settle = () => new Promise((r) => setTimeout(r, 250));

    page = await open("Linux x86_64");
    await page.evaluateOnNewDocument(shownAs, ["standalone"]);
    await page.goto(base + "/");
    await until("listening");
    const beside = browser.waitForTarget((t) => t.url().startsWith(preAt), { timeout: 8000 }).catch(() => null);
    await page.click("#door");
    const small = await beside;
    const smallPage = small ? await small.page().catch(() => null) : null;
    const smallIs = smallPage ? await smallPage.evaluate(() => ({ opener: window.opener === null, bars: window.locationbar.visible, opened: document.getElementById("opened").textContent })) : null;
    check("in a window of its own, the way to the connections opens a window beside the deck — not a tab somewhere",
          !!smallIs && small.url() === preAt + "?open=connections&holonLook=" + LOOK && smallIs.bars === false && smallIs.opener && smallIs.opened === "connections" && page.url() === base + "/",
          [small && small.url(), smallIs, page.url()]);
    if (smallPage) await smallPage.close();
    await page.bringToFront();
    // … and there the page can fill the screen itself, and undo it.
    check("a window that is not full-screen can be filled, by the page", JSON.stringify(await fullState()) === '{"on":false,"can":true,"key":""}', await fullState());
    if (THEME === "yako") {
      check("the look's control says so", (await fullLabel()) === "全画面FULL", await fullLabel());
      await page.click("#yk-full");
      await page.waitForFunction(() => !!document.fullscreenElement, { timeout: 4000 }).catch(() => {});
      await settle();
      check("pressed, the page fills the screen and the control offers the way back",
            (await page.evaluate(() => !!document.fullscreenElement)) && (await fullLabel()) === "解除EXIT FULL" && (await fullState()).on === true, [await fullLabel(), await fullState()]);
      await page.click("#yk-full");
      await page.waitForFunction(() => !document.fullscreenElement, { timeout: 4000 }).catch(() => {});
      await settle();
      check("pressed again, it is a window again", !(await page.evaluate(() => !!document.fullscreenElement)) && (await fullLabel()) === "全画面FULL", await fullLabel());
    }
    await page.close();

    // A window the browser opened full-screen (the icon's default, or F11): the page cannot undo that, and says which key does.
    for (const [platform, key] of [["Linux x86_64", "F11"], ["Win32", "F11"], ["MacIntel", "⌃⌘F"]]) {
      page = await open(platform);
      await page.evaluateOnNewDocument(shownAs, ["fullscreen"]);
      await page.goto(base + "/");
      await until("listening");
      const st = await fullState();
      let said = true, label = null;
      if (THEME === "yako") {
        label = await fullLabel();
        await page.click("#yk-full");
        await settle();
        said = label === "全画面" + key && (await hint()).startsWith(key + " leaves full-screen") && !(await page.evaluate(() => !!document.fullscreenElement));
      }
      check(`opened full-screen on ${platform}, the page names the key that leaves it (${key})`, st.on && !st.can && st.key === key && said, [st, label, await hint()]);
      await page.close();
    }

    // A kiosk stays a kiosk: nothing is offered, and a reload does not forget it.
    page = await open("Linux x86_64");
    await page.evaluateOnNewDocument(shownAs, ["fullscreen"]);
    await page.goto(base + "/?kiosk=1");
    await until("listening");
    const kiosk1 = await fullState();
    await page.goto(base + "/");
    await until("listening");
    const kiosk2 = await fullState();
    check("a kiosk is offered no way out by the page", [kiosk1, kiosk2].every((k) => k.on && !k.can && k.key === "") && (THEME !== "yako" || (await fullLabel()).startsWith("(hidden)")),
          [kiosk1, kiosk2, THEME === "yako" ? await fullLabel() : null]);
    await page.close();

    // Holon's own window on a Mac: the page cannot fill the screen there, so it asks the window, and shows what the window says.
    page = await open("MacIntel");
    await page.evaluateOnNewDocument(() => {
      window.__asked = [];
      window.webkit = { messageHandlers: { holon: { postMessage: (m) => window.__asked.push(m) } } };
    });
    await page.goto(base + "/");
    await until("listening");
    const windowSays = (detail) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent("holon:window", { detail: d })); }, detail);
    const unheard = [await page.evaluate(() => window.__asked), await fullState()];
    await windowSays({ fullscreen: false, fixed: false });
    const toldNow = await fullState();
    if (THEME === "yako") await page.click("#yk-full"); else await page.evaluate(() => window.holon.full.toggle());
    const askedOf = await page.evaluate(() => window.__asked);
    await windowSays({ fullscreen: true, fixed: false });
    const filledNow = [await fullState(), THEME === "yako" ? await fullLabel() : "解除EXIT FULL"];
    await windowSays({ fullscreen: true, fixed: true });
    const fixedNow = [await fullState(), THEME === "yako" ? await fullLabel() : "(hidden) "];
    check("in Holon's own window the page asks the window how it stands, and offers nothing until it hears",
          JSON.stringify(unheard[0]) === '[{"ask":"window"}]' && !unheard[1].can && !unheard[1].on, unheard);
    check("told, it offers to fill the screen, and a press asks the window to",
          toldNow.can && !toldNow.on && JSON.stringify(askedOf) === '[{"ask":"window"},{"do":"fullscreen"}]' && !(await page.evaluate(() => !!document.fullscreenElement)), [toldNow, askedOf]);
    check("and it shows what the window then says: filled, or fixed as a kiosk is",
          filledNow[0].on && filledNow[0].can && filledNow[1] === "解除EXIT FULL" && !fixedNow[0].can && fixedNow[1].startsWith("(hidden)"), [filledNow, fixedNow]);
    await page.close();
    page = linux;
    await page.bringToFront();

    // Use the real page, CSP and Chromium fake video track. Intercept the
    // camera reply locally so the PRE fixture never stores a frame.
    page = await open("Win32", {touch:true});
    await page.setViewport({width:390,height:820,isMobile:true,hasTouch:true});
    await page.goto(base + "/");
    await until("listening");
    await page.evaluate(() => {
      const send = ws.send.bind(ws);
      window.reviews = [];
      ws.send = text => {
        const m = JSON.parse(text);
        if (m.type !== "holon_camera_result") return send(text);
        window.reviews.push([m.job,m.id,m.image.startsWith("/9j/"),m.image.length]);
      };
      S.busy = true; S.job = "lens"; S.mode = "pre";
      onEvent({type:"holon_camera",job:"other",id:"wrong"});
    });
    check("camera ignores a different turn", !(await page.$("#camera-review")));
    const lens = () => page.evaluate(() => onEvent({type:"holon_camera",job:"lens",id:"one"}));
    const primary = "#camera-review button:first-child";
    await lens();
    check("a request opens no lens", await page.$eval("#camera-review video",v=>!v.srcObject));
    await page.click(primary);
    await page.waitForFunction(() => document.querySelector("#camera-review video").videoWidth > 0);
    await page.evaluate(() => { window.track=document.querySelector("#camera-review video").srcObject.getTracks()[0]; });
    await page.click(primary);
    check("capture closes the lens before sharing", await page.evaluate(() => track.readyState==="ended" && reviews.length===0));
    await page.click(primary);
    check("send shares a single bounded JPEG",await page.evaluate(()=>reviews.length===1 && reviews[0][0]==="lens" && reviews[0][1]==="one" && reviews[0][2] && reviews[0][3]<=1400000));
    await lens();
    await page.click(primary);
    await page.waitForFunction(() => document.querySelector("#camera-review video").videoWidth > 0);
    await page.evaluate(()=>{window.track=document.querySelector("#camera-review video").srcObject.getTracks()[0];});
    await page.click("#camera-review button:last-child");
    check("decline stops the track and shares no image",await page.evaluate(()=>track.readyState==="ended" && reviews.length===2 && reviews[1][3]===0));
    await page.close();
    page = linux;
    await page.bringToFront();

    // The browser logs the one failed request the vanished-ears check causes on purpose.
    const unexpected = errors.filter((e) => !/status of 503/.test(e));
    check("no page or CSP errors", unexpected.length === 0, unexpected);
    if (process.env.HOLON_SHOT) await page.screenshot({ path: process.env.HOLON_SHOT });
  } catch (e) {
    check("driver completed", false, String(e));
    console.log("errors:", errors);
  } finally {
    await browser.close();
    env.kill();
  }
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `\n${failed} FAILED` : `\nall ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
