// The deck's Android app on an old Android: an emulator of Android 5, 6 or 8,
// whose web view is years behind and has never been updated — which is what a
// phone from a drawer, reset to how it left the factory, is.
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core node tests/android/old.js [the.apk]
//
// The page is reached through the app's own debugging door, as in device.js, but
// spoken to in the door's oldest words (one page, one expression at a time): a
// web view from 2014 knows nothing of what a driver like puppeteer asks first.
// Whatever is said to the page is said in the script of that year too.
//
// What is checked is what an old phone has to get right: the app starts, the
// page it is given is the one its web view can show (the small page below
// version 84, the whole deck from there), a mind can be wired and spoken to, a
// step that needs a yes is asked about, the keys the deck keeps survive being
// closed, dates and times work, the keyboard does not cover the box, and the
// back key does what it does on a new phone.
//
// With HOLON_ANDROID_ONLINE=1 it also fetches one page from the open internet, over
// https, from a site whose certificate an old Android cannot check by itself.
//
// It needs a debug build. The app's data on the device is CLEARED: it runs on
// an emulator only. HOLON_ADB, HOLON_ANDROID_SERIAL and HOLON_PICTURES are as in
// device.js; only puppeteer's own WebSocket library is used from HOLON_PUPPETEER
// (reach.js holds what this check shares with hands.js).
const { PKG, sleep, tally, emulator, open: reach } = require("./reach");
const { fakeMind } = require("../browser/fake-mind");

const APK = process.argv[2] || "";
const FULL_FROM = 84;                 // Deck.FULL_FROM: the first web view the whole deck's page is given to

const { check, end } = tally();
const dev = emulator();
const { SDK, adb, quiet, picture, front, pidOf } = dev;

(async () => {
  let mind = null, p = null;
  const undo = [];
  const done = async () => {
    if (p) p.close();
    for (const u of undo.reverse()) { try { u(); } catch { /* the device has gone */ } }
    if (mind) mind.close();
  };
  try {
    if (APK) dev.install(APK, "-r");
    if (!quiet("pm path " + PKG)) { console.log("  the app is not installed on " + dev.serial + ": name the .apk to install"); process.exit(2); }
    adb("shell", "am", "force-stop", PKG);
    adb("shell", "pm", "clear", PKG);
    if (SDK >= 23) for (const perm of ["READ_CALENDAR", "READ_CONTACTS"]) quiet("pm grant " + PKG + " android.permission." + perm);
    const hinted = quiet("settings get secure immersive_mode_confirmations");
    quiet("settings put secure immersive_mode_confirmations confirmed");
    undo.push(() => quiet(hinted && hinted !== "null" ? "settings put secure immersive_mode_confirmations " + hinted : "settings delete secure immersive_mode_confirmations"));
    const keys = quiet("settings get secure show_ime_with_hard_keyboard");
    quiet("settings put secure show_ime_with_hard_keyboard 1");
    undo.push(() => quiet("settings put secure show_ime_with_hard_keyboard " + (keys === "1" ? "1" : "0")));

    mind = await fakeMind();
    const port = mind.address().port;
    adb("reverse", "tcp:" + port, "tcp:" + port);
    undo.push(() => adb("reverse", "--remove", "tcp:" + port));
    // What the device logs from here on is what is read at the end. (Clearing its log is refused by some Androids; the time is noted instead.)
    const since = dev.now();

    // Start the app and reach its page. Done twice in this check: the second time is after the app was closed.
    const open = () => reach(dev, undo);

    p = await open();
    check("the app starts on Android " + quiet("getprop ro.build.version.release") + " (API " + SDK + ")", !!p && front() === PKG, front());
    if (!p) throw new Error("no page");

    const agent = await p.ev("navigator.userAgent");
    const webview = parseInt((/Chrome\/(\d+)\./.exec(agent) || [])[1], 10) || 0;
    await p.wait("document.readyState === 'complete' && !!document.getElementById('box')", 20000);      // the page is there before it is asked which page it is
    const small = await p.ev("!!document.getElementById('statetext')");
    console.log("  this device's web view is version " + webview + "; the page it was given: " + (small ? "the small one" : "the whole deck"));
    check("the page is the one this web view can show", webview > 0 && small === (webview < FULL_FROM), [webview, small]);
    // What the two pages call their parts.
    const GO = small ? "send" : "go";
    const READY = small ? "document.getElementById('state').className === 'ready'" : "document.body.dataset.presence === 'listening'";
    const said = (words) => "document.body.textContent.indexOf(" + JSON.stringify(words) + ") >= 0";

    await p.wait(small ? "!!window.holon" : "!!document.body.dataset.presence && !!window.holon", 20000);
    picture("first-start");
    check("a fresh install says that no mind is wired", small ? await p.wait("/no mind yet/.test(document.getElementById('statetext').textContent)", 8000)
      : await p.wait("document.body.hasAttribute('data-unwired')", 8000));

    // ── the look, and the room ──
    const look = await p.ev("(function(){var cs=getComputedStyle(document.body);return {bg:cs.backgroundColor,w:window.innerWidth,h:window.innerHeight,dpr:window.devicePixelRatio," +
      "side:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-window.innerWidth}})()");
    check("the page is the night glow's colour, not a white sheet", /rgb\(5, 6, 12\)/.test(look.bg), look.bg);
    check("nothing runs off the side", look.side <= 0, look);
    const rect = (id) => p.ev("(function(){var n=document.getElementById(" + JSON.stringify(id) + ");if(!n)return null;var r=n.getBoundingClientRect();" +
      "return {x:r.left,y:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height}})()");
    const inside = (r, v) => !!r && r.w > 0 && r.h > 0 && r.x >= -0.5 && r.r <= v.w + 0.5 && r.y >= -0.5 && r.b <= v.h + 0.5;
    const box = await rect("box"), go = await rect(GO);
    check("the box and the send button are on the screen, side by side", inside(box, look) && inside(go, look) && box.r <= go.x + 0.5 && box.w >= 120, [box, go, look]);
    check("what is pressed is large enough for a finger", go.h >= 39.5 && (await rect("door")).h >= 39.5, [go.h]);

    // ── a mind is wired, by the page's own form where the page is the small one ──
    if (small) {
      await p.ev("document.getElementById('door').click()");
      check("the links open", await p.wait("!document.getElementById('panel').hidden", 5000));
      await p.wait("document.getElementById('m-type').options.length > 0", 8000);
      await p.ev("(function(){document.getElementById('m-type').value='openai';document.getElementById('m-url').value='http://127.0.0.1:" + port + "/v1';" +
        "document.getElementById('m-model').value='fake-mind';document.getElementById('m-key').value='sk-an-old-phone';document.getElementById('m-save').click();return true})()");
      check("a mind can be wired from the page", await p.wait("/answers/i.test(document.getElementById('m-said').textContent)", 15000),
        await p.ev("document.getElementById('m-said').textContent"));
      picture("links");
      const perms = await p.ev("document.getElementById('perms').textContent");
      check("the links list what this device can let the deck do, the deck's hands among them", /hands/i.test(perms) && /microphone/i.test(perms), perms.slice(0, 300));
      // Android's back key closes the panel, and nothing else.
      adb("shell", "input", "keyevent", "4");
      check("Android's back key closes the links, and the deck stays in front", await p.wait("document.getElementById('panel').hidden", 5000) && front() === PKG, front());
    } else {
      const put = await p.ev("(function(){var x=new XMLHttpRequest();x.open('PUT','/api/mind',false);x.setRequestHeader('Content-Type','application/json');" +
        "x.send(JSON.stringify({type:'openai',base_url:'http://127.0.0.1:" + port + "/v1',model:'fake-mind',key:'sk-an-old-phone'}));return x.status})()");
      check("a mind can be wired", put === 200, put);
      await p.ev("(location.reload(), true)");
      await sleep(1500);
      await p.wait("!!document.body.dataset.presence && !!window.holon", 20000);
    }
    check("the deck is ready once it has a mind", await p.wait(READY, 20000));

    // ── a turn ──
    const say = async (text) => {
      await p.ev("(function(){var b=document.getElementById('box');b.value=" + JSON.stringify(text) + ";var e=document.createEvent('Event');e.initEvent('input',true,true);b.dispatchEvent(e);" +
        "document.getElementById('" + GO + "').click();return true})()");
    };
    await say("hello from an old phone");
    check("what is said is answered", await p.wait(said("echo: hello from an old phone"), 20000));
    check("the key the person gave goes with the request, and nowhere on the page", mind.auth === "Bearer sk-an-old-phone" && !(await p.ev(said("sk-an-old-phone"))), mind.auth ? "a key was sent" : "no key was sent");
    await p.wait(READY, 15000);
    picture("a-turn");

    // One step with a tool, as the stand-in mind is told to take it; what the tool really answered comes back.
    const step = async (name, args, approve) => {
      const had = mind.results.length;
      await say("!tool " + name + " " + JSON.stringify(args || {}));
      if (approve) {
        if (!(await p.wait("!!document.querySelector('.ask:not(.closed) button.yes')", 15000))) return "(nothing was asked)";
        await p.ev("(document.querySelector('.ask:not(.closed) button.yes').click(), true)");
      }
      for (const began = Date.now(); mind.results.length <= had; await sleep(100)) if (Date.now() - began > 45000) return "(no result came)";
      await p.wait(READY, 20000);
      return mind.results[mind.results.length - 1];
    };

    // ── a step that needs a yes ──
    const had = mind.results.length;
    await say("!confirm");
    const asked = await p.wait("!!document.querySelector('.ask:not(.closed) button.yes')", 15000);
    check("a step that removes something is asked about first", asked && mind.results.length === had);
    picture("asked");
    await p.ev("(document.querySelector('.ask:not(.closed) button.no').click(), true)");
    for (const began = Date.now(); mind.results.length <= had && Date.now() - began < 20000; await sleep(100)) { /* the mind is told */ }
    check("a no is a no: the step is not taken, and the mind is told so", /not approved|denied|declined|did not approve|skipped/i.test(mind.results[mind.results.length - 1] || ""), mind.results[mind.results.length - 1]);
    await p.wait(READY, 15000);

    // ── what an old Android must not trip on: dates, the keystore, its own tools ──
    const time = await step("get_time");
    check("the deck knows the date and time (and the zone)", /\b20\d\d\b/.test(time) && /\d\d:\d\d/.test(time), time);
    const status = await step("device_status");
    check("it can tell the state of the device it is on", /Android \d/.test(status) && /Battery: /.test(status) && /Network: /.test(status), status);
    const days = await step("calendar_events", { days: 3 });
    check("it reads the calendar, in dates an old Android has no words of its own for", /calendar/i.test(days) && !/^Error/.test(days), days);
    const kept = await step("memory_save", { name: "old-phone", description: "a thing kept on an old phone", content: "The drawer phone works.", type: "note" });
    check("it keeps something in its memory", !/^Error/.test(kept), kept);
    // The deck looking at itself: an old Android carries the same source, and reads it the same way.
    const about = await step("deck", { action: "about" });
    check("it can say what it is: its version, this Android, the mind it has, and never the key",
          /^Holon, a holon deck/.test(about) && /Version \d+\.\d+/.test(about) && /Android \d/.test(about) && /fake-mind/.test(about) && about.indexOf("sk-an-old-phone") < 0, about.slice(0, 500));
    const own = await step("deck", { action: "source_read", path: "engine/Self.kt" });
    check("and it reads the source it was built from, carried inside the app", /^\[Your own source\] engine\/Self\.kt, lines 1 to \d+/.test(own) && /package holon\.engine/.test(own), own.slice(0, 200));
    // Only when asked to (it needs the open internet): an address whose certificate comes from Let's Encrypt, an authority
    // no Android before 7.1 has heard of. The app carries its two roots for exactly this.
    if (process.env.HOLON_ANDROID_ONLINE === "1") {
      const far = await step("web_fetch", { url: "https://letsencrypt.org/" });
      check("it reaches an https address vouched for by an authority this Android never heard of (Let's Encrypt)", !/^Error/.test(far) && far.length > 80, far.slice(0, 300));
    }
    const hands = await step("screen", { action: "see" });
    check("its hands are not on the device until the person gives them: it says where that is done", /^Error/.test(hands) && /hands/.test(hands) && /connections/.test(hands), hands);
    // A text message: on a device with a telephone it is shown first, number and words, and here refused; on one without, it is not on offer.
    const sofar = mind.results.length;
    await say("!tool send_message " + JSON.stringify({ to: "+15550100", text: "not to be sent" }));
    let came = "";
    for (const began = Date.now(); !came && Date.now() - began < 25000; await sleep(150)) {
      if (mind.results.length > sofar) came = "answered";
      else if (await p.ev("!!document.querySelector('.ask:not(.closed) button.no')")) came = "asked";
    }
    if (came === "asked") {
      // The card the question is on: the nearest thing around its "no" that is one.
      const shown = await p.ev("(function(){var n=document.querySelector('.ask:not(.closed) button.no');while(n&&!/(^| )ask( |$)/.test(n.className||''))n=n.parentNode;return n?n.textContent:''})()");
      check("a text is never sent unasked: the number and the words are shown first", /\+15550100/.test(shown) && /not to be sent/.test(shown), shown);
      await p.ev("(document.querySelector('.ask:not(.closed) button.no').click(), true)");
      for (const began = Date.now(); mind.results.length <= sofar && Date.now() - began < 20000; await sleep(100)) { /* the mind is told */ }
    } else check("a device with no telephone is not offered texts", /sends no text messages/.test(mind.results[mind.results.length - 1] || ""), mind.results[mind.results.length - 1]);
    await p.wait(READY, 15000);

    // ── the keyboard ──
    const before = await p.ev("window.innerHeight");
    const b = await rect("box");
    // The page sits between the status bar and the navigation bar: its top is the status bar's height (24 or 25 dp) down the screen.
    const bar = Math.round((SDK >= 23 ? 24 : 25) * look.dpr);
    adb("shell", "input", "tap", String(Math.round((b.x + b.w / 2) * look.dpr)), String(Math.round(bar + (b.y + b.h / 2) * look.dpr)));
    const up = await p.wait("window.innerHeight < " + Math.round(before * 0.8), 8000);
    const boxNow = await rect("box"), roomNow = await p.ev("({w:window.innerWidth,h:window.innerHeight})");
    check("the keyboard comes up under the box, not over it", up && inside(boxNow, roomNow), [before, roomNow, boxNow]);
    picture("keyboard");
    adb("shell", "input", "text", "typed");
    await sleep(600);
    check("what is typed on Android's keyboard lands in the box", await p.wait("document.getElementById('box').value.indexOf('typed') >= 0", 5000), await p.ev("document.getElementById('box').value"));
    await p.ev("(document.getElementById('box').value = '', true)");
    for (let i = 0; i < 3 && (await p.ev("window.innerHeight")) < before * 0.85; i++) { adb("shell", "input", "keyevent", "4"); await sleep(700); }
    check("the back key puts the keyboard away, and the deck stays in front", (await p.ev("window.innerHeight")) >= before * 0.85 && front() === PKG, front());

    // ── closed, and opened again: what was kept is still there ──
    p.close(); p = null;
    adb("shell", "am", "force-stop", PKG);
    await sleep(800);
    mind.auth = "";
    p = await open();
    check("the app starts again after being closed", !!p && front() === PKG, front());
    await p.wait(small ? "!!window.holon" : "!!document.body.dataset.presence && !!window.holon", 20000);
    check("the mind it was wired to is remembered", await p.wait(READY, 20000));
    await say("are you still there");
    check("and so is the conversation's way to it", await p.wait(said("echo: are you still there"), 20000));
    check("the key was kept sealed and is still the key (Android " + (SDK < 23 ? "5's keystore holds a pair, which wraps it" : "'s keystore holds it") + ")", mind.auth === "Bearer sk-an-old-phone", mind.auth ? "another key was sent" : "no key was sent");
    await p.wait(READY, 15000);

    // ── the way out ──
    adb("shell", "input", "keyevent", "4");
    await sleep(1200);
    check("from the deck itself, the back key leaves the app (which is left as it is, not closed)", front() !== PKG && !!pidOf(), front());

    // ── nothing went wrong that the page did not say ──
    const wrong = dev.wrong(since);
    check("the app did not crash", wrong.crashes.length === 0, wrong.crashes.slice(0, 3));
    check("the page's script ran without an error", wrong.thrown.length === 0, wrong.thrown.slice(0, 3));
  } catch (e) {
    check("the check ran to its end", false, String(e && e.message || e));
  } finally {
    await done();
  }
  end("Android API " + SDK);
})();
