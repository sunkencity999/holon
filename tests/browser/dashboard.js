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
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail))); };

(async () => {
  const env = spawn(process.env.HOLON_PYTHON || "python3", [path.join(__dirname, "dashboard_env.py")], { stdio: ["ignore", "pipe", "inherit"] });
  const ports = await new Promise((res) => env.stdout.once("data", (d) => res(JSON.parse(d.toString()))));
  const base = `http://127.0.0.1:${ports.ambient}`, spy = `http://127.0.0.1:${ports.spy}`;
  const browser = await puppeteer.launch({ executablePath: process.env.HOLON_CHROME, headless: true, args: ["--no-first-run"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 800 });
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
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

    // 5. typing while the mind works steers; an empty send stops
    await say("!slow " + Array.from({ length: 60 }, (_, i) => "w" + i).join(" "));
    await until("speaking");
    await say("be brief");
    check("a second line mid-turn is a steer", (await sent("steer")).some((m) => m.content === "be brief"));
    check("button offers stop while busy", await page.$eval("#go", (b) => b.textContent) === "stop");
    await page.click("#go");
    await until("listening");
    const last = await page.$$eval("#log .turn:not(.you)", (n) => n[n.length - 1].innerText.trim());
    const tail = (await page.$eval("#log", (n) => n.innerText)).slice(-60);
    check("stop cancels the turn", (await sent("cancel")).length === 1 && tail.includes("cancelled") && !last.includes("w59"), { cancels: (await sent("cancel")).length, last: last.slice(-80), tail });
    check("only real utterances became messages", (await sent("message")).length === 4, (await sent("message")).map((m) => m.content));

    check("no page or CSP errors", errors.length === 0, errors);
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
