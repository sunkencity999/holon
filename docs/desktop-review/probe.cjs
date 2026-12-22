// Desktop review observations. Run with Node 18+, Chrome, puppeteer-core and Python.
// Only the disposable dashboard fixture sees these inputs. No real mic, PRE or model.
const { spawn } = require("node:child_process");
const path = require("node:path");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { createInterface } = require("node:readline");
const puppeteer = require(process.env.HOLON_PUPPETEER ||
  path.join(require("node:os").homedir(), "pre/web/node_modules/puppeteer-core"));

async function observe(browser, theme, ports) {
  const base = "http://127.0.0.1:" + ports.ambient;
  const spy = "http://127.0.0.1:" + ports.spy;
  const events = async () => (await fetch(spy)).json();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const size = (width, height) => page.setViewport({ width, height });
  const send = async text => {
    await page.click("#box");
    await page.keyboard.sendCharacter(text);
    await page.keyboard.press("Enter");
  };
  await size(1366, 768);
  await page.goto(base + "/?theme=" + theme);
  await page.waitForFunction(() => window.holon?.state().link && window.holon.state().ears.available);
  await send("Show me what to check. !confirm");
  await page.waitForSelector(".ask:not(.closed)");
  const controls = [];
  for (const [w, h] of [[1366, 768], [1024, 600], [800, 480], [640, 480]]) {
    await size(w, h);
    await wait(250);
    controls.push(await page.evaluate(() => {
      const visible = selector => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      };
      return { width: innerWidth, height: innerHeight, approve: visible(".ask .yes"),
        deny: visible(".ask .no"), submit: visible("#go"), stop: visible("#stop") };
    }));
  }
  await size(1366, 768);
  await page.click(".ask .no");
  await page.waitForFunction(() => !window.holon.state().busy);

  // Delay the transcription until a running task has acknowledged cancellation.
  // The fixture returns the same benign phrase for every recording.
  let held;
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (request.url() === base + "/transcribe") held = request;
    else if (request.isInterceptResolutionHandled() === false) request.continue().catch(() => {});
  });
  const start = (await events()).length;
  await send("!slow " + "still working ".repeat(40));
  await page.waitForFunction(() => window.holon.state().busy);
  const label = () => page.$eval("#stop", el => el.disabled ? "disabled" : el.textContent);
  const empty = await label();
  await page.type("#box", "Blue");
  const drafting = await label();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await page.hover("#mic");
  await page.mouse.down();
  await page.waitForFunction(() => window.holon.state().talk === "recording");
  await wait(620);
  await page.mouse.up();
  for (let i = 0; i < 100 && !held; i++) await wait(25);
  if (!held) throw Error("The fixture received no transcription request");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.holon.state().busy, { timeout: 2500 });
  const before = (await events()).slice(start);
  if (!before.some(e => e.type === "cancel")) throw Error("Cancel did not reach the fixture");
  if (!held.isInterceptResolutionHandled()) await held.continue().catch(() => {});
  await page.waitForFunction(() => window.holon.state().talk === "idle");
  await wait(300);
  const sequence = (await events()).slice(start).map(e => e.type);
  assert.ok(controls.every(c => c.approve && c.deny && c.submit && c.stop), JSON.stringify(controls));
  assert.equal(empty, "Stop"); assert.equal(drafting, "Stop");
  assert.deepEqual(sequence, ["message","cancel"]);
  await page.setRequestInterception(false);
  await page.evaluate(() => {
    document.getElementById("openWork").click();
    document.getElementById("showEvidence").click();
    document.getElementById("demoShow").click();
    const type = document.getElementById("demoType");
    type.value = "Column"; type.onchange();
    document.getElementById("demoPreview").click();
    document.getElementById("demoApply").click();
  });
  assert.match(await page.$eval("#helpStep", n => n.textContent), /Verified/);
  await page.evaluate(() => { document.getElementById("demoUndo").click(); document.getElementById("dismiss").click(); });
  assert.match(await page.$eval("#helpStep", n => n.textContent), /Restored Line/);
  await send("!slow " + "evidence ".repeat(50));
  await page.waitForFunction(() => window.holon.state().busy);
  await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 80; c.height = 45;
    onEvent({type:"browser_screenshot",id:"demo",tool:"browser",screenshot:c.toDataURL(),highlight:[3,3,10,10]});
  });
  await page.waitForFunction(() => document.getElementById("evidence").width === 80);
  await page.click("#stop");
  await page.waitForFunction(() => !window.holon.state().busy && document.getElementById("evidence").hidden);
  await page.type("#box","private draft");
  await page.evaluate(() => {
    document.getElementById("defer").click();
    document.getElementById("jobMode").value = "guide"; document.getElementById("jobMode").onchange();
  });
  await page.keyboard.press("Enter");
  assert.equal(await page.$eval("#box",n=>n.value),"private draft");
  await page.reload();
  await page.waitForSelector("#draft0");
  assert.equal(await page.$eval("#draft0",n=>n.textContent),"private draft");
  await page.evaluate(() => document.getElementById("remove0").click());
  // The first permission dialog can outlast a hold. A late stream must
  // close without starting another recording or leaving the button stuck.
  await page.waitForFunction(() => window.holon.state().ears.available);
  await page.evaluate(() => {
    window.actualMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      window.openLate = async () => { window.lateStream = await window.actualMedia({audio:true}); resolve(window.lateStream); };
    });
  });
  await page.hover("#mic"); await page.mouse.down();
  await page.waitForFunction(() => !!window.openLate);
  await page.mouse.up();
  assert.match(await page.$eval("#voiceStatus",n => n.textContent),/Released before/);
  await page.evaluate(async () => {
    await window.openLate();
    navigator.mediaDevices.getUserMedia = window.actualMedia;
  });
  await page.waitForFunction(() => window.lateStream.getTracks().every(t => t.readyState === "ended"));
  assert.equal(await page.evaluate(() => window.holon.state().talk),"idle");
  await page.evaluate(() => {
    document.getElementById("rawMic").click();
    navigator.mediaDevices.getUserMedia = opts => { window.captureOptions = opts.audio; return window.actualMedia(opts); };
  });
  await page.hover("#mic"); await page.mouse.down();
  await page.waitForFunction(() => window.holon.state().talk==="recording");
  await page.mouse.up();
  assert.match(await page.$eval("#voiceStatus",n=>n.textContent),/Hold the microphone/);
  assert.equal(await page.evaluate(() => captureOptions.noiseSuppression),false);
  await page.evaluate(() => {
    document.getElementById("rawMic").click();
    navigator.mediaDevices.getUserMedia = window.actualMedia;
  });
  // Tentative words must never enter a turn, even with release-to-send.
  await page.waitForFunction(() => window.holon.state().ears.available);
  const count = (await events()).filter(e => e.type === "message").length;
  await page.evaluate(() => document.getElementById("partials").click());
  await page.hover("#mic"); await page.mouse.down();
  await page.waitForFunction(() => document.getElementById("partial").textContent.includes("list the files"));
  assert.equal(await page.$eval("#box", n => n.value), "");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await page.mouse.up();
  await page.waitForFunction(() => window.holon.state().talk === "idle" && !document.getElementById("partial").textContent);
  assert.equal((await events()).filter(e => e.type === "message").length, count);
  console.log(theme, "passed · approval sizes",controls.map(c=>c.width), "·", sequence);
  await page.close();
}

async function main() {
  const fixture = spawn(process.env.HOLON_PYTHON || "python3",
    [path.resolve(__dirname, "../../tests/browser/dashboard_env.py")],
    { stdio: ["ignore", "pipe", "inherit"] });
  let browser;
  try {
    const lines = createInterface({ input: fixture.stdout });
    const [line] = await Promise.race([once(lines, "line"),
      once(fixture, "exit").then(() => { throw Error("Fixture did not start"); })]);
    const ports = JSON.parse(line);
    browser = await puppeteer.launch({
      executablePath: process.env.HOLON_CHROME || (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium"),
      headless: true,
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
        ...(process.env.HOLON_CHROME_ARGS || "").split(/\s+/).filter(Boolean)]
    });
    for (const theme of ["yako", "plain"]) await observe(browser, theme, ports);
  } finally {
    fixture.kill();
    if (browser) await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
