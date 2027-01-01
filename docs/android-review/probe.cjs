// Android engine + actual shared page. Only local synthetic prompts, files and speech.
// This records observations on the baseline. Use --gate to enforce the phase 0 outcomes.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const puppeteer = require(process.env.HOLON_PUPPETEER || "puppeteer-core");
const { fakeMind } = require("../../tests/browser/fake-mind");
const executable = process.env.HOLON_ENGINE || path.resolve(__dirname,
  "../../android/engine/build/install/holon-engine/bin/holon-engine");
const chrome = process.env.HOLON_CHROME || (process.platform === "darwin"
  ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const phone = (height) => ({ width: 360, height, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

async function measure(browser, theme) {
  const gate = randomUUID();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "holon-review-"));
  const mind = await fakeMind();
  const requests = [];
  mind.on("request", (request) => {
    if (!request.url.endsWith("/chat/completions")) return;
    let data = "";
    request.on("data", chunk => data += chunk);
    request.on("end", () => requests.push(JSON.parse(data).messages.at(-1).content));
  });
  let engine, p;
  try {
    p = await browser.newPage();
    engine = spawn(executable, ["--port", "0", "--data", dir, "--ears", "late speech"],
      { env: { ...process.env, HOLON_ENGINE_GATE: gate }, stdio: ["ignore","pipe","inherit"] });
    const lines = createInterface({ input: engine.stdout });
    const [line] = await Promise.race([once(lines, "line"), once(engine, "exit").then(() => {
      throw Error("Build :engine:installDist first and check JAVA_HOME");
    }), once(engine, "error").then(([err]) => { throw err; })]);
    const url = "http://127.0.0.1:" + JSON.parse(line).port;
    const put = async (resource, body) => {
      const r = await fetch(url + resource, { method: "PUT", body: JSON.stringify(body),
        headers: { Cookie: "holon_key=" + gate, "Content-Type": "application/json" } });
      if (!r.ok) throw Error(resource + ": " + await r.text());
      await r.text();
    };
    await put("/api/mind", { type: "openai", model: "fake-mind", base_url: "http://127.0.0.1:" + mind.address().port + "/v1" });
    await put("/settings", { theme, ptt_release: "send" });
    await p.setViewport(phone(740));
    await p.setUserAgent("Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36");
    await p.setCookie({ url, name: "holon_key", value: gate, httpOnly: true, sameSite: "Strict" });
    p.setDefaultTimeout(6000);
    // Hold the actual response to /hear stop until cancellation has been acknowledged.
    await p.evaluateOnNewDocument(() => {
      const original = window.fetch;
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (args[0] === "/hear" && JSON.parse(args[1].body).do === "stop") {
          await new Promise(resolve => { window.deliver = resolve; });
        }
        return response;
      };
      window.events = [];
      document.addEventListener("holon:event", e => window.events.push(e.detail.type + (e.detail.aborted ? ":aborted" : "")));
    });
    await p.goto(url);
    await p.waitForFunction(() => window.holon.state().link && window.holon.state().ears.available);
    const send = async text => {
      await p.$eval("#box", (box, value) => {
        box.value = value;
        box.dispatchEvent(new Event("input", { bubbles: true }));
      }, text);
      await p.focus("#box");
      await p.keyboard.press("Enter");
    };
    const idle = () => p.waitForFunction(() => !window.holon.state().busy);
    const reset = async () => {
      await idle();
      await p.evaluate(() => { window.events.length = 0; });
      requests.length = 0;
    };
    const choices = () => p.evaluate(() => [...document.querySelectorAll(".ask:not(.closed) button")].map(b => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      return { button: b.textContent, y: Math.round(r.y), reachable: b === hit || b.contains(hit) };
    }));
    const stop = async () => {
      await p.keyboard.press("Escape");
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => window.events.includes("done:aborted"));
    };
    const report = { theme };
    if (process.argv.includes("--gate")) {
      await p.type("#box","existing private draft");
      await p.reload();
      await p.waitForFunction(()=>window.holon.state().link && document.getElementById("box").value==="existing private draft");
      await p.evaluate(()=>window.holonShare("another source"));
      await p.waitForFunction(()=>document.getElementById("mBody").textContent.includes("another source"));
      if(await p.$eval("#box",b=>b.value)!=="existing private draft") throw Error("Draft overwritten");
      await p.click("#mClose");
      await p.$eval("#box",b=>{b.value="";b.dispatchEvent(new Event("input"));});
      await p.evaluate(()=>[...document.querySelectorAll("#mobile-tools button")].find(b=>b.textContent==="Work").click());
      await p.waitForFunction(()=>document.getElementById("mBody").textContent.includes("Action receipts"));
      await p.evaluate(()=>[...document.querySelectorAll("#mBody button")].find(b=>b.textContent==="Practice").click());
      await p.click("#practiceAction");
      await p.click("#practiceAction");
      await p.waitForFunction(()=>document.getElementById("mBody").textContent.includes("19 rows"));
      await p.click("#practiceAction");
      await p.waitForFunction(()=>document.getElementById("mBody").textContent.includes("Undone"));
      await p.click("#mClose");
      report.practiceAndDraft=true;
      // Permute the actual phone page's callbacks around Stop, without opening a microphone.
      if(theme==="yako") {
        report.cancelTrials=await p.evaluate(async()=>{
          const original=window.fetch, nativeNow=performance.now.bind(performance);
          let armed,finish,offset=0;
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          const response=value=>({ok:true,json:async()=>value});
          window.fetch=(path,init)=>{
            if(path!=="/hear") return original(path,init);
            const action=JSON.parse(init.body).do;
            if(action==="start") return new Promise(resolve=>{armed=()=>resolve(response({hearing:true}));});
            if(action==="stop") return new Promise(resolve=>{finish=()=>resolve(response({text:"late words"}));});
            return Promise.resolve(response({hearing:false}));
          };
          performance.now=()=>nativeNow()+offset;
          const box=document.getElementById("box");
          try {
            for(let i=0;i<100;i++) {
              const jitter=()=>wait(Math.floor(Math.random()*6));
              armed=null;finish=null;
              window.holonKey("talk");
              if(!armed)throw Error("Microphone did not arm");
              await jitter();
              window.holonKey("stop");
              const lateStart=armed;
              window.holonKey("talk");
              if(i%2)lateStart();
              armed();
              await jitter();
              if(!(i%2))lateStart();
              offset+=750;
              window.holonKey("finish");
              await jitter();
              if(!finish)throw Error("Expected delayed recognition");
              window.holonKey("stop");
              await jitter();
              finish();
              await jitter();
              if(box.value || window.holon.state().busy) throw Error("Stopped recording became a prompt");
            }
            return 200;
          } finally {window.fetch=original;delete performance.now;}
        });
        if(requests.length)throw Error("Unwanted speech submission");
      }

    }
    await reset();
    await send("!confirm");
    await p.waitForSelector(".ask:not(.closed) .yes");
    await wait(350);
    report.before = await choices();
    await p.setViewport(phone(380));
    await wait(350);
    report.resized = await choices();
    await p.type("#box", "draft");
    report.controlsWithDraft = await p.evaluate(() => [...document.querySelectorAll("button")]
      .filter(b => b.getClientRects().length && /^(stop|send|steer)$/i.test(b.textContent.trim()))
      .map(b => b.textContent.trim().toLowerCase()));
    await p.$eval("#box", b => { b.value = ""; b.dispatchEvent(new Event("input")); });
    await p.setViewport(phone(740));
    await stop();
    await reset();

    await send("!confirm");
    await p.waitForSelector(".ask:not(.closed) .yes");
    const rect = await p.$eval("#mic", b => { const r = b.getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]; });
    await p.touchscreen.touchStart(...rect);
    await p.waitForFunction(() => window.holon.state().talk === "recording");
    await wait(500);
    await p.touchscreen.touchEnd();
    await p.waitForFunction(() => !!window.deliver);
    await stop();
    await p.evaluate(() => window.deliver());
    await wait(900);
    report.voiceRequests = requests.slice();
    await reset();

    // Steering now interrupts inference immediately. Test both orderings
    // explicitly instead of racing two keyboard round trips against the JVM.
    // A correction accepted before Stop should replan and wait for approval.
    await send("original " + "word ".repeat(150));
    await p.waitForFunction(() => window.events.includes("token"));
    await send("!confirm applied correction");
    await p.waitForFunction(() => window.events.includes("steer_applied"));
    await p.waitForSelector(".ask:not(.closed) .yes");
    await stop();
    await wait(900);
    if (requests.length !== 2 || requests[1] !== "!confirm applied correction")
      throw Error("Expected the correction before Stop and no further requests");
    await reset();

    // A correction still in flight when Stop wins must not start a new
    // turn. Hold only that frame, then deliver it to the real engine.
    await p.evaluate(() => {
      const original = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === "string" && JSON.parse(data).type === "steer") {
          WebSocket.prototype.send = original;
          window.deliverSteer = () => original.call(this, data);
          return;
        }
        return original.call(this, data);
      };
    });
    await send("original " + "word ".repeat(150));
    await p.waitForFunction(() => window.events.includes("token"));
    await send("queued correction");
    await stop();
    await p.evaluate(() => window.deliverSteer());
    await wait(900);
    report.steeringRequests = requests.map(s => s.slice(0, 18));
    report.pass = [report.before,report.resized].every(a => a.length === 2 && a.every(b => b.reachable))
      && report.controlsWithDraft.includes("stop") && report.voiceRequests.length === 1
      && report.steeringRequests.length === 1;
    if (theme === "yako") {
      await reset();
      await put("/settings", { ptt_release: "fill" });
      await p.goto(url + "/basic");
      await p.waitForSelector("#state.ready");
      await p.waitForSelector("#talk", { visible: true });
      const action = async (name) => {
        const response = p.waitForResponse(r => r.url() === url + "/hear");
        await p.$eval("#talk", (b, event) => b.dispatchEvent(new Event(event, { cancelable: true })), name);
        if (!(await response).ok()) throw Error("No synthetic speech response");
      };
      await action("touchstart");
      await wait(500);
      await action("touchcancel");
      await wait(800);
      report.basicCancelRequests = requests.slice();
      report.pass = report.pass && !requests.length;
    }
    console.log(JSON.stringify(report));
    return report.pass;
  } finally {
    if (p) await p.close().catch(() => {});
    mind.close();
    if (engine?.pid && engine.exitCode === null && !engine.signalCode) {
      const ended = once(engine, "exit");
      engine.kill();
      await ended;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args:(process.env.HOLON_CHROME_ARGS||"").split(/\s+/).filter(Boolean) });
  try {
    for (const theme of ["yako", "plain"]) {
      if (!await measure(browser, theme) && process.argv.includes("--gate")) process.exitCode = 1;
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 2; });
