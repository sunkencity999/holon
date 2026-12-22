// What the checks that drive the deck's Android app on an emulator have in
// common: adb, the one emulator they may use, and the app's page through its
// debugging door.
//
// The page is spoken to in the door's oldest words (one page, one expression at
// a time, answered by value), so a web view of any age answers: one from 2014
// knows nothing of what a driver like puppeteer asks first. Whatever is said to
// the page is said in the script of that year too.
//
//   HOLON_PUPPETEER        where puppeteer-core is (only its WebSocket library is used)
//   HOLON_ADB              adb, when it is not on the PATH
//   HOLON_ANDROID_SERIAL   which emulator, when more than one is attached
//   HOLON_PICTURES         a folder to keep a picture of each screen in
const fs = require("fs");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const WebSocket = require(require.resolve("ws", { paths: [process.env.HOLON_PUPPETEER || process.cwd()] }));

const ADB = process.env.HOLON_ADB || "adb";
const PKG = "org.holon.deck";
const PICTURES = process.env.HOLON_PICTURES || "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// (Room for what Android's longer reports say: one cut short would read as "not there".)
const bare = (args, opts) => execFileSync(ADB, args, { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], ...(opts || {}) });

/**
 * What adb said when it put a build on a device, or an error with Android's reason. An old Android's
 * installer says "Failure [...]" and adb still ends with 0, so it is the words that are read: a check
 * that went on from there would be looking at whichever build was on the device before.
 */
function installed(said) {
  if (!/^Success/m.test(String(said))) throw new Error("the build was not installed: " + (String(said).trim().split("\n").pop() || "adb said nothing"));
  return said;
}

/** What held and what did not. */
function tally() {
  const results = [];
  const check = (name, ok, detail) => {
    results.push(!!ok);
    console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || detail === undefined ? "" : "  → " + JSON.stringify(detail)));
  };
  const end = (about) => {
    const failed = results.filter((r) => !r).length;
    console.log("\n  " + (results.length - failed) + " of " + results.length + " held" + (failed ? "; " + failed + " did not" : "") + (about ? " (" + about + ")" : ""));
    process.exit(failed ? 1 : 0);
  };
  return { check, end, results };
}

/**
 * The one emulator a check may use. These checks clear the deck's data and
 * change Android's settings, so a real device is never taken: the process ends
 * (2) when there is no emulator, more than one device, or a real one.
 */
function emulator() {
  let serial = process.env.HOLON_ANDROID_SERIAL || "";
  if (!serial) {
    const attached = bare(["devices"]).split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((l) => l[1] === "device").map((l) => l[0]);
    if (attached.length !== 1) { console.log("  " + (attached.length ? "more than one device is attached: name one with HOLON_ANDROID_SERIAL" : "no device or emulator is attached")); process.exit(2); }
    serial = attached[0];
  }
  const adb = (...args) => bare(["-s", serial, ...args]);
  const sh = (cmd) => adb("shell", cmd).trim();
  const quiet = (cmd) => { try { return sh(cmd); } catch { return ""; } };
  if (quiet("getprop ro.kernel.qemu") !== "1") { console.log("  " + serial + " is a real device. This check clears the deck's data and changes settings: it runs on an emulator only."); process.exit(2); }
  const SDK = parseInt(quiet("getprop ro.build.version.sdk"), 10) || 0;

  const picture = (name) => {
    if (!PICTURES) return;
    fs.mkdirSync(PICTURES, { recursive: true });
    const png = execFileSync(ADB, ["-s", serial, "exec-out", "screencap", "-p"], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(path.join(PICTURES, "android" + SDK + "-" + name.replace(/[^a-z0-9-]+/gi, "_") + ".png"), png);
  };
  /** The app whose window is in front. */
  const front = () => {
    const said = quiet("dumpsys activity activities");
    const m = /mResumedActivity[^\n]*? ([\w.]+)\/[\w.$]+/.exec(said) || /topResumedActivity[^\n]*? ([\w.]+)\/[\w.$]+/.exec(said) || /mFocusedActivity[^\n]*? ([\w.]+)\/[\w.$]+/.exec(said);
    return m ? m[1] : "";
  };
  const pidOf = () => {
    const direct = quiet("pidof " + PKG);
    if (/^\d+$/.test(direct)) return direct;
    // An Android too old to have pidof: the process list names it.
    const line = quiet("ps").split("\n").find((l) => l.trim().endsWith(PKG));
    return line ? line.trim().split(/\s+/)[1] : "";
  };
  /** The device's own time, to read its log from later. (Clearing the log is refused by some Androids.) */
  const now = () => quiet("date '+%m-%d %H:%M:%S.000'");
  const log = (since) => {
    try { return bare(["-s", serial, "logcat", "-d", "-v", "brief", "-t", since]); }
    catch { return bare(["-s", serial, "logcat", "-d", "-v", "brief"]); }
  };
  /** What went wrong without the page saying so: the app's crashes, and errors its page's script threw. */
  const wrong = (since) => {
    const lines = log(since).split("\n");
    return {
      crashes: lines.filter((l) => /FATAL EXCEPTION|AndroidRuntime.*org\.holon\.deck/.test(l)),
      thrown: lines.filter((l) => /CONSOLE/.test(l) && /Uncaught|SyntaxError|ReferenceError|TypeError/.test(l)),
    };
  };
  const install = (apk, ...flags) => installed(adb("install", ...flags, apk));
  return { serial, SDK, release: quiet("getprop ro.build.version.release"), adb, sh, quiet, install, picture, front, pidOf, now, log, wrong };
}

const getJson = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ""; r.on("data", (d) => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on("error", rej);
});

/** The page behind a debugging door: one expression at a time, answered by value. */
async function page(door) {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await getJson("http://127.0.0.1:" + door + "/json")).find((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url || "")) || null; } catch { /* not up yet */ }
    if (!target) await sleep(500);
  }
  if (!target) return null;
  const ws = new WebSocket(target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]*/, "ws://127.0.0.1:" + door));
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  let next = 1;
  const waiting = new Map();
  ws.on("message", (data) => { const m = JSON.parse(String(data)); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params) => new Promise((res, rej) => {
    const id = next++;
    const timer = setTimeout(() => { waiting.delete(id); rej(new Error("the page did not answer: " + method)); }, 30000);
    waiting.set(id, (m) => { clearTimeout(timer); res(m); });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  // The expression is wrapped so that what comes back is always a string of JSON: the oldest doors return little else by value.
  const ev = async (expr) => {
    const m = await send("Runtime.evaluate", { expression: "(function(){try{return JSON.stringify({v:(" + expr + ")})}catch(e){return JSON.stringify({e:String(e)})}})()", returnByValue: true });
    const got = m.result && m.result.result;
    if (!got || typeof got.value !== "string") throw new Error("the page gave no value for: " + expr.slice(0, 80));
    const out = JSON.parse(got.value);
    if (out.e) throw new Error(out.e + " in: " + expr.slice(0, 120));
    return out.v;
  };
  const wait = async (expr, ms) => {
    for (const began = Date.now(); Date.now() - began < (ms || 10000); await sleep(150)) {
      try { if (await ev(expr)) return true; } catch { /* the page is between two of itself */ }
    }
    return false;
  };
  /** One request to the deck, made by the page (which carries the app's key). */
  const ask = (method, where, body) => ev("(function(){var x=new XMLHttpRequest();x.open(" + JSON.stringify(method) + "," + JSON.stringify(where) + ",false);" +
    "x.setRequestHeader('Content-Type','application/json');x.send(" + (body === undefined ? "null" : JSON.stringify(JSON.stringify(body))) + ");" +
    "var b=null;try{b=JSON.parse(x.responseText)}catch(e){b=x.responseText}return {status:x.status,body:b}})()");
  return { ev, wait, ask, close: () => ws.close() };
}

/** Start the app (or bring it to the front) and reach its page. */
async function open(dev, undo) {
  dev.adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity");
  let pid = "";
  for (let i = 0; i < 40 && !pid; i++) { pid = dev.pidOf(); if (!pid) await sleep(250); }
  if (!pid) return null;
  const door = dev.adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid).trim();
  undo.push(() => dev.adb("forward", "--remove", "tcp:" + door));
  return page(door);
}

module.exports = { ADB, PKG, sleep, bare, tally, installed, emulator, page, open };
