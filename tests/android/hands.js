// The deck's hands on a device: what it does once the person has switched on,
// in Android's settings, its seeing and operating of the other apps, and its
// reading of the notifications. Run on an emulator; every step is a real one,
// taken in Android's own apps (Settings, the dialler, the messages app).
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core node tests/android/hands.js [the.apk]
//
// The two switches are flipped here the way a person's finger flips them, but
// through adb (`settings put secure enabled_accessibility_services …`), which
// is something only a computer attached with USB debugging can do. Nothing in
// the app can switch them on.
//
// What is checked: without the switches the deck says so and shows the way;
// with them it sees a screen as an outline, opens an app, presses, types,
// scrolls, swipes and uses the device's own buttons; on its own window it works
// only its settings and its Home panels, by name, after the person's yes for
// that turn, and never the conversation, the box or the way to the connections;
// a strip says it is working and stops it when tapped; the person's own
// touch takes its hands off; a step that sends, removes or lets something in
// is asked about over whatever app is in front (and, with the pause chosen,
// shown for five seconds first); with the hands off, the question comes as a
// notification; notifications are read and cleared; a text is sent, texts are
// read, a call is placed and the call history read, each only after a yes.
//
// It needs a debug build. The app's data is CLEARED and Android's settings are
// changed: it runs on an emulator only (reach.js sees to that).
const { PKG, sleep, tally, emulator, open: reach } = require("./reach");
const { fakeMind } = require("../browser/fake-mind");

const APK = process.argv[2] || "";
const HANDS = PKG + "/" + PKG + ".DeckHands";
const NOTICES = PKG + "/" + PKG + ".DeckNotices";
const OVERLAYS = 22;       // Android 5.1: the first where the deck may draw over other apps
const GESTURES = 24;       // Android 7.0: the first where its finger can touch a point

const { check, end } = tally();
const dev = emulator();
const { SDK, adb, sh, quiet, picture, front } = dev;

const within = async (fn, ms, every) => { for (const began = Date.now(); Date.now() - began < (ms || 10000); await sleep(every || 250)) { const v = await fn(); if (v) return v; } return null; };

// A window the deck draws over other apps (its strip, its ring, its question), by the name Android's own list of windows has for it: where it is, or null.
const overlay = (title) => {
  const all = quiet("dumpsys window windows");
  const at = all.indexOf(" " + title + "}");
  if (at < 0) return null;
  const next = all.indexOf("Window #", at);
  const block = all.slice(at, next < 0 ? at + 8000 : next);
  const m = /(?:\bframe|\bmFrame)=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(block);
  return m ? { left: +m[1], top: +m[2], right: +m[3], bottom: +m[4] } : { left: 0, top: 0, right: 0, bottom: 0 };
};
const gone = (title, ms) => within(() => !overlay(title), ms || 6000);
// WindowManager can list a window before it has a frame. Require actual bounds
// before measuring or tapping, but still wait for removal in gone().
const visibleOverlay = (title) => {
  const w = overlay(title);
  return w && w.right > w.left && w.bottom > w.top ? w : null;
};
const density = (parseInt((/(\d+)\s*$/.exec(quiet("wm density")) || [])[1], 10) || 420) / 160;
const size = (() => { const m = /(\d+)x(\d+)\s*$/.exec(quiet("wm size")) || [0, "1080", "1920"]; return { w: +m[1], h: +m[2] }; })();
const finger = (x, y) => adb("shell", "input", "tap", String(Math.round(x)), String(Math.round(y)));

// Where one of the two answers on the deck's question is: worked out from where the card is (its answers are its last row, "no" on the left).
// Android's own inspector is not asked while the deck's hands are on: it takes every such service off the device for as long as it looks.
const answerAt = (yes) => {
  const w = visibleOverlay("holon-ask");
  if (!w) return null;
  const pad = 14 * density, row = 42 * density, mid = (w.left + w.right) / 2;
  return [yes ? (mid + w.right - pad) / 2 : (w.left + pad + mid) / 2, w.bottom - pad - row / 2];
};
// A button on Android's own screen (a notification's, say), by what it says. Only with the deck's hands off (see above).
const buttonAt = (says) => {
  const dump = quiet("uiautomator dump /sdcard/holon-check-ui.xml >/dev/null 2>&1; cat /sdcard/holon-check-ui.xml");
  const m = new RegExp('(?:text|content-desc)="' + says + '"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"', "i").exec(dump);
  return m ? [(+m[1] + +m[3]) / 2, (+m[2] + +m[4]) / 2] : null;
};

// One of a notification's own buttons, in the shade. Android shows them only on a notification that is opened out, so it is opened out first when need be.
const noticeButton = async (says, under) => {
  for (let tries = 0; tries < 4; tries++) {
    const at = buttonAt(says);
    if (at) return at;
    const dump = quiet("cat /sdcard/holon-check-ui.xml");
    const title = new RegExp('text="' + under + '"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"').exec(dump);
    if (title) {
      const y = (+title[2] + +title[4]) / 2;
      const opens = []; const re = /content-desc="Expand"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g; let m;
      while ((m = re.exec(dump))) opens.push([(+m[1] + +m[3]) / 2, (+m[2] + +m[4]) / 2]);
      opens.sort((a, b) => Math.abs(a[1] - y) - Math.abs(b[1] - y));
      if (opens.length && Math.abs(opens[0][1] - y) < 260) finger(opens[0][0], opens[0][1]);
    }
    await sleep(1200);
  }
  return null;
};

// Is the deck's question up as a notification? (An old Android's report leaves a notification's words out; its two buttons are still named.)
const asksInANotification = () => /Holon asks first|"Allow" -> PendingIntent/.test(quiet("dumpsys notification --noredact") || quiet("dumpsys notification"));

const listed = (setting) => quiet("settings get secure " + setting).replace(/^null$/, "").split(":").filter(Boolean);
const handsOn = (on) => {
  const all = listed("enabled_accessibility_services").filter((s) => s !== HANDS).concat(on ? [HANDS] : []);
  if (all.length) sh("settings put secure enabled_accessibility_services " + all.join(":")); else quiet("settings delete secure enabled_accessibility_services");
  if (on) sh("settings put secure accessibility_enabled 1");
};
const noticesOn = (on) => {
  if (SDK >= 27) return quiet("cmd notification " + (on ? "allow_listener " : "disallow_listener ") + NOTICES);
  const all = listed("enabled_notification_listeners").filter((s) => s !== NOTICES).concat(on ? [NOTICES] : []);
  if (all.length) sh("settings put secure enabled_notification_listeners " + all.join(":")); else quiet("settings delete secure enabled_notification_listeners");
};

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
    const phone = /true/.test(quiet("pm has-feature android.hardware.telephony")) || /feature:android\.hardware\.telephony\b/.test(quiet("pm list features"));
    if (SDK >= 23) for (const perm of ["POST_NOTIFICATIONS", "READ_CONTACTS", "SEND_SMS", "READ_SMS", "READ_PHONE_STATE", "CALL_PHONE", "READ_CALL_LOG"]) quiet("pm grant " + PKG + " android.permission." + perm);
    const hinted = quiet("settings get secure immersive_mode_confirmations");
    quiet("settings put secure immersive_mode_confirmations confirmed");
    undo.push(() => quiet(hinted && hinted !== "null" ? "settings put secure immersive_mode_confirmations " + hinted : "settings delete secure immersive_mode_confirmations"));
    quiet("am force-stop com.android.settings");                       // Android's settings open at their first page
    // A device as it comes: neither switch is on. It is left that way afterwards, too.
    handsOn(false); noticesOn(false);
    undo.push(() => { handsOn(false); noticesOn(false); });
    undo.push(() => quiet("rm -f /sdcard/holon-check-ui.xml"));
    // No call is left up. (The key that ends a call puts a phone with no call to sleep, so it is pressed only while there is one.)
    const inCall = () => /mCallState=[12]/.test(quiet("dumpsys telephony.registry"));
    const hangUp = () => { if (inCall()) quiet("input keyevent 6"); };
    undo.push(hangUp);
    quiet("input keyevent 224");                                      // the screen is on, and not locked
    quiet("wm dismiss-keyguard");
    undo.push(() => quiet("cmd statusbar collapse"));

    mind = await fakeMind();
    const port = mind.address().port;
    adb("reverse", "tcp:" + port, "tcp:" + port);
    undo.push(() => adb("reverse", "--remove", "tcp:" + port));
    const since = dev.now();

    p = await reach(dev, undo);
    check("the app starts on Android " + dev.release + " (API " + SDK + ")", !!p && front() === PKG, front());
    if (!p) throw new Error("no page");
    await p.wait("document.readyState === 'complete' && !!document.getElementById('box')", 20000);      // the page is there before it is asked which page it is
    const small = await p.ev("!!document.getElementById('statetext')");
    const GO = small ? "send" : "go";
    const READY = small ? "document.getElementById('state').className === 'ready'" : "document.body.dataset.presence === 'listening'";
    const UP = small ? "!!window.holon" : "!!document.body.dataset.presence && !!window.holon";
    const said = (words) => "document.body.textContent.indexOf(" + JSON.stringify(words) + ") >= 0";
    await p.wait(UP, 20000);
    const wired = await p.ask("PUT", "/api/mind", { type: "openai", base_url: "http://127.0.0.1:" + port + "/v1", model: "fake-mind", key: "sk-hands" });
    await p.ev("(location.reload(), true)");
    await sleep(1500);
    await p.wait(UP, 20000);
    check("a mind is wired", wired.status === 200 && await p.wait(READY, 20000), wired);

    const state = async () => (await p.ask("GET", "/api/state")).body || {};
    const perm = (st, name) => (st.permissions || []).find((x) => x.name === name) || null;
    // (Not waited for with am's own -W: asked to start what is already in front, an older Android never answers.)
    const toFront = async () => { adb("shell", "am", "start", "-n", PKG + "/.MainActivity"); await within(() => front() === PKG, 8000); await sleep(400); };
    const settings = async () => { adb("shell", "am", "start", "-a", "android.settings.SETTINGS"); await within(() => /settings/i.test(front()), 8000); await sleep(800); };
    const say = (text) => p.ev("(function(){var b=document.getElementById('box');b.value=" + JSON.stringify(text) + ";var e=document.createEvent('Event');e.initEvent('input',true,true);b.dispatchEvent(e);" +
      "document.getElementById('" + GO + "').click();return true})()");
    // One step with a tool, as the stand-in mind is told to take it; what the tool really answered comes back.
    const step = async (name, args, o) => {
      const had = mind.results.length;
      await say("!tool " + name + " " + JSON.stringify(args || {}));
      if (o && o.during) await o.during();
      for (const began = Date.now(); mind.results.length <= had; await sleep(100)) if (Date.now() - began > ((o && o.ms) || 60000)) return "(no result came)";
      await p.wait(READY, 20000);
      return mind.results[mind.results.length - 1];
    };
    const screen = (args, o) => step("screen", args, o);
    // Settings fills search results and App info asynchronously. Wait for
    // two matching observations before acting. Never retry a stale press.
    const settledScreen = async (name, expected) => {
      let previous = "";
      const ready = await within(async () => {
        const current = await screen({ action: "see" });
        const stable = current === previous && expected(current);
        previous = current;
        return stable && current;
      }, 20000, 500);
      if (!ready) throw new Error(name + " did not settle: " + previous.slice(0, 600));
      return ready;
    };
    // What the question on the deck's page says: the card around its "no".
    const asking = () => p.ev("(function(){var n=document.querySelector('.ask:not(.closed) button.no');while(n&&!/(^| )ask( |$)/.test(n.className||''))n=n.parentNode;return n?n.textContent:''})()");
    // The question, answered on the deck's page …
    const onPage = (yes, seen) => async () => {
      const which = "'.ask:not(.closed) button." + (yes ? "yes" : "no") + "'";
      if (!(await p.wait("!!document.querySelector(" + which + ")", 15000))) return;
      if (seen) seen(await asking());
      await p.ev("(document.querySelector(" + which + ").click(), true)");
    };
    // … or on the card the deck puts over whatever app is in front, by a finger on the glass. yes === null: it is left alone.
    const onCard = (yes, seen) => async () => {
      const card = await within(() => visibleOverlay("holon-ask"), 15000);
      if (seen) await seen(card);
      if (!card || yes === null) return;
      await sleep(500);
      const at = answerAt(yes);
      if (at) finger(at[0], at[1]);
    };
    // The things an outline says can be pressed: number → what it is called.
    const pressables = (outline) => { const out = []; const re = /\[(\d+)\] (\w+) "([^"\n]*)"/g; let m; while ((m = re.exec(outline))) out.push({ n: +m[1], role: m[2], label: m[3] }); return out; };

    // ── before the person has given it anything ──
    let st = await state();
    const hp = perm(st, "hands"), np = perm(st, "notification_access");
    check("the deck lists its hands and the notifications among what a person can give it: both off, both given in Android's settings, with the way there",
          !!hp && hp.granted === false && hp.how === "settings" && !!hp.steps && !!np && np.granted === false && np.how === "settings", [hp, np]);
    await say("hello");
    await p.wait(said("echo: hello"), 20000);
    await p.wait(READY, 15000);
    check("without them the mind is not offered the screen or the notifications, and is told that it cannot see other apps",
          !mind.tools.includes("screen") && !mind.tools.includes("notifications") && /OTHER APPS: you cannot see or operate/.test(mind.system) && /NOTIFICATIONS: you cannot read/.test(mind.system),
          [mind.tools.length, mind.system.slice(-500)]);
    let r = await screen({ action: "see" });
    check("asked to look anyway, it says its hands are not on the device, and where they are given", /^Error: screen is not possible here/.test(r) && /connections/.test(r), r);
    const sent = await p.ask("POST", "/api/permission", { name: "hands" });
    await within(() => /settings/i.test(front()), 12000);        // a first start of Settings passes through a moment with no window in front
    check("asking for its hands opens Android's own settings: the switch is the person's to flip", sent.status === 200 && /settings/i.test(front()), [sent.status, front()]);
    picture("hands-android-settings");
    await toFront();

    // ── the two switches, flipped ──
    handsOn(true); noticesOn(true);
    const on = await within(async () => { st = await state(); return (perm(st, "hands") || {}).granted && (perm(st, "notification_access") || {}).granted; }, 20000, 500);
    check("switched on in Android's settings, the deck has its hands and the notifications", !!on, [perm(st, "hands"), perm(st, "notification_access")]);
    if (!on) throw new Error("the hands did not come on");

    // ── its own window ──
    r = await screen({ action: "see" });
    check("it sees the screen in front, and knows that screen as its own", /^Screen: /.test(r) && /deck's own window/.test(r), r.slice(0, 300));
    check("now the mind is offered the screen and the notifications", mind.tools.includes("screen") && mind.tools.includes("notifications") && !/OTHER APPS: you cannot/.test(mind.system));
    check("and is told what of its own page its hands may work", /YOUR OWN PAGE/.test(mind.system), mind.system.slice(-700));
    if (small) {
      r = await screen({ action: "tap", x: Math.round(size.w / 2), y: Math.round(size.h / 2) }, { ms: 20000 });
      check("on the small page an old web view is given, the deck's hands press nothing of its own", /^Error: .*by its name or number/.test(r) && !(await asking()), r);
    } else {
      const mine = pressables(r);
      const named = (role, re) => (mine.find((x) => x.role === role && re.test(x.label)) || {}).label || "";
      const panel = () => p.ev("!document.getElementById('settings').hidden");
      const home = () => p.ev("!document.getElementById('studio').hidden");
      const release = () => p.ev("window.holon.state().settings.ptt_release");
      // What is the person's there is refused outright: nobody is asked.
      let asked = "";
      r = await screen({ action: "tap", x: Math.round(size.w / 2), y: Math.round(size.h / 2) }, { ms: 20000 });
      asked += await asking();
      check("on its own page the deck presses nothing by a point", /^Error: .*by its name or number/.test(r), r);
      r = await screen({ action: "tap", on: named("button", /connections/i) }, { ms: 20000 });
      asked += await asking();
      check("the way to the connections is the person's: it is not pressed", /^Error: .*leads to the connections/.test(r), r);
      r = await screen({ action: "type", on: named("field", /./), text: "yes, go ahead" }, { ms: 20000 });
      asked += await asking();
      check("where the person speaks is not typed into", /^Error: .*where the person speaks/.test(r) && (await p.ev("document.getElementById('box').value")) === "", r);
      check("and none of the three was asked about", asked === "", asked);
      // Its settings: asked about once for the turn, and a no leaves them shut.
      // (Named with its kind: with the panel open an older web view also tells a list called "settings".)
      const opener = "button: " + named("button", /settings/i);
      r = await screen({ action: "tap", on: opener }, { during: onPage(false, (t) => { asked = t; }) });
      check("the first step on its own page is asked about, in the conversation", /this lets the deck work its own page/.test(asked), asked);
      check("a no leaves the page as it was, and the mind is told not to find another way", /^Error: .*did not let the deck work its own page/.test(r) && !(await panel()), r);
      const was = await release();
      const other = was === "fill" ? "send" : "fill";
      const radio = { send: "send what I said", fill: "put it in the box" };
      r = await screen({ action: "run", steps: [{ action: "tap", on: opener }, { action: "tap", on: radio[other] }] }, { during: onPage(true) });
      check("a yes lets its hands open its settings and change one", /Tapped \[\d+\] radio/.test(r) && (await panel()) && (await release()) === other, [r.slice(0, 400), await release()]);
      check("when the turn is over the leave is over with it", (await p.ev("window.holon.state().self")) === false);
      // Home, which a turn keeps shut, opens to its hands; what leads from it to the connections stays the person's.
      // (The panel is closed with the button that opened it: how far a scroll brings its own "done" depends on the screen.)
      r = await screen({ action: "run", steps: [{ action: "scroll", direction: "down" }, { action: "tap", on: opener }, { action: "tap", on: "button: Home" }, { action: "tap", on: "Recall" },
                                               { action: "see" }, { action: "tap", on: "Manage memory" }] }, { during: onPage(true) });
      check("the settings are scrolled and closed, Home is opened during the turn, and one of its views is read",
            /1\. Scrolled down/.test(r) && /2\. Tapped \[\d+\] button/.test(r) && /3\. Tapped \[\d+\] button "Home"/.test(r) && /button "Search locally"/.test(r) && !(await panel()) && (await home()), r.slice(0, 900));
      check("Home's way to memory leads to the connections, and is left to the person",
            /Error in step 6 of 6 \(tap\): that leads to the connections/.test(r) && (await p.ev("location.pathname")) === "/", r.slice(0, 300));
      // A look is saved at once and worn when the turn ends: wearing it loads the page again, which would end the turn.
      const look0 = await p.ev("HOLON.theme");
      r = await screen({ action: "run", steps: [{ action: "tap", on: opener }, { action: "tap", on: radio[was] }, { action: "tap", on: "Hadal" }] }, { during: onPage(true) });
      // (The page's own note of it, "worn when the turn ends", is not asserted: whether it is in view depends on the screen.)
      const kept = ((await p.ask("GET", "/settings")).body || {}).theme;
      check("a look chosen by its hands during the turn is saved", /Tapped \[\d+\] radio "Hadal"/.test(r) && kept === "hadal", [r.slice(0, 600), kept]);
      const WORN = (look) => "typeof HOLON === 'object' && HOLON.theme === " + JSON.stringify(look) + " && " + READY;
      const worn = await p.wait(WORN("hadal"), 20000);
      check("the turn over, the page wears the new look, and the other setting is back as it was", !!worn && look0 !== "hadal" && (await release()) === was, [await p.ev("HOLON.theme"), await release()]);
      // Back to the look the rest of this is written for, as a person would choose it.
      await p.ev("(document.getElementById('talkset').click(), true)");
      await p.wait("document.querySelectorAll('#looks input').length > 1", 10000);
      await p.ev("(function(){var all=document.querySelectorAll('#looks input');for(var i=0;i<all.length;i++)if(all[i].value===" + JSON.stringify(look0) + ")all[i].click();return true})()");
      const back = await p.wait(WORN(look0), 20000);
      check("the look is put back for the rest of this", !!back && !(await panel()) && !(await home()), await p.ev("HOLON.theme"));
      // Real WebView accessibility trees change as the person approves. The
      // named Home button and its Heartbeat tile must remain operable.
      const mode = name => p.ev("Array.from(document.querySelectorAll('#mobile-tools button')).find(b=>b.textContent==='" + name + "').click(),true");
      await mode("Step");
      const reviewed = async () => {
        for (let i=0;i<3;i++) await onPage(true)();
      };
      r = await screen({action:"run",steps:[{action:"see"},{action:"tap",on:"button: Home"},
        {action:"tap",on:"button: Heartbeat"},{action:"see"}]}, {during:reviewed});
      check("in Step, the deck can open its own Heartbeat panel through the review overlay",
        !/^Error/.test(r) && await p.ev("document.querySelector('#studio h2').textContent==='Heartbeat'"), r.slice(0,300));
      if(await home())await p.ev("(document.getElementById('studioToggle').click(),true)");
      r = await screen({action:"run",steps:[{action:"see"},{action:"tap",on:opener},
        {action:"tap",on:radio[other]}]}, {during:reviewed});
      check("Step can change a setting after review", !/^Error/.test(r) && (await release())===other,r.slice(0,300));
      await p.ev("(document.querySelector('input[name=rel][value=" + was + "]').click(),document.getElementById('setdone').click(),true)");
      await mode("Ask");
    }

    if (quiet("pm path org.holon.fixture")) {
      // A previous test may have left the fixture's counter in a background activity.
      adb("shell","am","force-stop","org.holon.fixture");
      adb("shell","am","start","-W","-n","org.holon.fixture/.Fixture");
      await sleep(700);
      r=await screen({action:"see"});
      check("the fixture exposes two named controls and a reading but no canvas text", (r.match(/Details/g)||[]).length>=2 && r.includes("78") && !r.includes("Canvas only"),r.slice(0,480));
      r=await screen({action:"tap",on:"Details"});
      check("the duplicate label is refused",/Several targets/.test(r),r.slice(0,220));
      r=await screen({action:"see"});
      check("the controlled app recorded no effect",r.includes("Effects 0"));
      // Android sends the strip an ACTION_OUTSIDE for an accessibility click too.
      // A single click at the end of a turn cannot catch a false handoff.
      const details = pressables(r).filter(x => x.label === "Details");
      if (details.length !== 2) throw new Error("missing fixture buttons: " + r.slice(0, 320));
      const clicks = details.map(x => ({ action: "tap", on: "[" + x.n + "]" }));
      r = await screen({ action: "run", steps: [{ action: "see" }, ...clicks, { action: "see" }] });
      check("two accessibility clicks in one turn reach both controls without handing off",
        !/^Error/.test(r) && r.includes("Effects 2") && /3\. Tapped/.test(r), r.slice(0, 520));
      r = await screen({ action: "run", steps: [
        { action: "see" }, { ...clicks[0], action: "long_press" }, clicks[1], { action: "see" }
      ] });
      check("a long click also allows the next named action",
        !/^Error/.test(r) && r.includes("Effects 4") && /3\. Tapped/.test(r), r.slice(0, 520));
      if (SDK >= OVERLAYS) {
        let interrupted = false;
        r = await screen({ action: "run", steps: [
          { action: "see" }, clicks[0], { action: "wait", seconds: 4 }, clicks[1]
        ] }, { during: async () => {
          if (await within(() => overlay("holon-strip"), 8000)) {
            await sleep(1800);
            finger(4, size.h * 0.78);
            interrupted = true;
          }
        } });
        const afterTouch = await screen({ action: "see" });
        check("a separate finger after a named click prevents the next click",
          interrupted && /^Error in step 4 of 4 \(tap\): the person touched/.test(r) && afterTouch.includes("Effects 5"),
          [r.slice(0, 260), afterTouch.slice(0, 100)]);
        check("a turn started away from Holon leaves that app in front", front() === "org.holon.fixture", front());
        await toFront();
        const start = [{ action: "open", app: "Holon fixture" }, { action: "wait", seconds: 1 },
          { action: "tap", on: "Confirm reading" }];
        const previousTime = await p.ev("performance.timeOrigin || performance.timing.navigationStart");
        r = await screen({ action: "run", steps: [...start, { action: "wait", seconds: 1 }, start[2], { action: "see" }] });
        const returned = await within(() => front() === PKG, 5000);
        check("Holon returns to the existing conversation after the final action",
          returned && /3\. Tapped/.test(r) && /5\. Tapped/.test(r) && /6\. Screen: Holon fixture/.test(r) &&
          previousTime === await p.ev("performance.timeOrigin || performance.timing.navigationStart") && await gone("holon-strip"),
          [r.slice(0, 530), front()]);
        if (!returned) await toFront();
        let touched = false;
        r = await screen({ action: "run", steps: [...start, { action: "wait", seconds: 4 }] }, {
          during: async () => {
            if (await within(() => overlay("holon-glass"), 14000, 100)) {
              await sleep(1100);
              finger(4, size.h * 0.78);
              touched = true;
            }
          }
        });
        await sleep(700);
        check("taking over during the final wait keeps the other app in front",
          touched && /3\. Tapped/.test(r) && front() === "org.holon.fixture" && await gone("holon-strip"),
          [r.slice(0, 300), front()]);
      }
      await toFront();
    }

    // ── another app: opened, seen, pressed, typed into ──
    let strip = null;
    r = await screen({ action: "run", steps: [{ action: "open", app: "Settings" }, { action: "wait", seconds: 2 }, { action: "see" }] },
      { during: async () => { strip = await within(() => visibleOverlay("holon-strip"), 8000); if (strip) picture("hands-working-strip"); } });
    check("it opens an app by its name and looks at it: an outline, with a number on each thing that can be pressed",
          /1\. Opened Settings\./.test(r) && /3\. Screen: Settings/.test(r) && pressables(r).length >= 3 && /settings/i.test(front()), [r.slice(0, 500), front()]);
    if (SDK >= OVERLAYS) {
      check("while its hands are on the device, a strip on the screen says so", !!strip && strip.bottom > strip.top && strip.top < size.h / 4, strip);
      check("when the turn is over, nothing of the deck's is left on the screen", await gone("holon-strip") && await gone("holon-glass") && !overlay("holon-ask"));
    }
    const home = pressables(r);
    const row = ["Network & internet", "Display", "Apps", "Battery", "Storage", "Sound"].map((w) => home.find((i) => i.label.toLowerCase().startsWith(w.toLowerCase()))).find(Boolean) || home.find((i) => i.role === "button" && i.label.length > 3);
    check("the outline names what Android's settings show", !!row, home.slice(0, 12));
    r = await screen({ action: "tap", on: "[" + row.n + "]" });
    check("it presses a thing by its number, and says what the screen shows after", new RegExp("^Tapped \\[" + row.n + "\\] ").test(r) && !/Nothing on the screen changed/.test(r) && /\n/.test(r), r.slice(0, 400));
    r = await screen({ action: "read" });
    check("it reads the words on a screen", /^Screen: /.test(r) && r.split("\n").length >= 3, r.slice(0, 300));
    r = await screen({ action: "press", key: "back" });
    const back = await screen({ action: "see" });
    check("it presses the device's own back button, and is where it was", /^Pressed back\./.test(r) && back.indexOf('"' + row.label + '"') >= 0, [r.slice(0, 200), back.slice(0, 300)]);
    r = await screen({ action: "scroll", direction: "down" });
    check("it scrolls a list", /^Scrolled down\./.test(r) && !/Nothing on the screen changed/.test(r), r.slice(0, 300));
    // Back up to where the row is. One page up is not always the way back: Android 12's settings fold their
    // heading away as they scroll, and the first row stays under it until the list is scrolled up again.
    const toRow = async () => {
      let seen = [];
      for (let i = 0; i < 4; i++) {
        await screen({ action: "scroll", direction: "up" });
        seen = pressables(await screen({ action: "see" }));
        if (seen.find((x) => x.label === row.label)) break;
      }
      return seen;
    };
    const again = await toRow();
    check("a thing keeps its number from one look to the next", (again.find((i) => i.label === row.label) || {}).n === row.n, [row, again.slice(0, 8)]);
    if (SDK >= GESTURES) {
      r = await screen({ action: "swipe", x: Math.round(size.w / 2), y: Math.round(size.h * 0.7), x2: Math.round(size.w / 2), y2: Math.round(size.h * 0.35) });
      check("it draws a stroke across the glass", /^Swiped from /.test(r), r.slice(0, 200));
      await toRow();
    }
    // Something pointed out to the person: a ring and words, and nothing pressed.
    let ring = null;
    r = await screen({ action: "run", steps: [{ action: "see" }, { action: "point", on: "[" + row.n + "]", text: "This is where it is." }] },
      { during: async () => { if (SDK < OVERLAYS) return; ring = await within(() => overlay("holon-glass"), 8000); if (ring) { await sleep(300); picture("hands-pointing"); } } });
    check("it points something out to the person without pressing it", /Shown to the person: a ring around/.test(r) && /Nothing was pressed/.test(r) && /settings/i.test(front()), r.slice(0, 300));
    if (SDK >= OVERLAYS) {
      check("the ring it points with is drawn over the app, and stays after the turn for the person to read", !!ring && !!overlay("holon-glass"), ring);
      check("and goes by itself when its time is up", await gone("holon-glass", 12000));
    }
    // Typing: the search of Android's settings.
    const search = again.find((i) => /^search/i.test(i.label));
    if (search) {
      r = await screen({ action: "tap", on: "[" + search.n + "]" });
      if (!/^Tapped /.test(r)) throw new Error("Could not open Settings search: " + r.slice(0, 400));
      // Settings can hand search to a separate activity. Observe the focused
      // field in the new window before typing, just as an agent must do.
      await settledScreen("Settings search focus", current => /field [^\n]*has the keyboard/.test(current));
      r = await screen({ action: "type", text: "battery" });
      if (!/^Typed into /.test(r)) throw new Error("Could not type into Settings search: " + r.slice(0, 400));
      const typed = await settledScreen("Settings search", current => /holds "battery"/.test(current));
      check("it types into a field", /^Typed into /.test(r) && /holds "battery"/.test(typed), [r.slice(0, 200), typed.slice(0, 300)]);
      picture("hands-typed");
      r = await screen({ action: "run", steps: [{ action: "press", key: "back" }, { action: "press", key: "back" }, { action: "see" }] });
      check("it takes several steps in a row", /1\. Pressed back\./.test(r) && /2\. Pressed back\./.test(r) && /3\. Screen: /.test(r), r.slice(0, 300));
    } else console.log("       (no search on this Android's settings: typing was not tried)");

    // ── whose hands they are ──
    await settings();
    if (SDK >= GESTURES) {
      // The deck's own finger is not the person's: after it touches the glass, the next step is still taken.
      r = await screen({ action: "run", steps: [{ action: "see" }, { action: "tap", x: Math.round(size.w / 2), y: 12 }, { action: "press", key: "recents" }, { action: "press", key: "back" }] });
      check("the deck's own finger on the glass is not taken for the person's", /2\. Tapped the point/.test(r) && /3\. Pressed recents\./.test(r) && !/person touched/.test(r), r.slice(0, 400));
      await settings();
    }
    if (SDK >= OVERLAYS) {
      r = await screen({ action: "run", steps: [{ action: "see" }, { action: "wait", seconds: 4 }, { action: "press", key: "home" }] },
        { during: async () => { if (await within(() => overlay("holon-strip"), 8000)) { await sleep(900); finger(size.w / 2, size.h * 0.45); } } });
      check("the person's own touch wins: once they touch the screen, the deck's hands are off it for the rest of the turn",
            /^Error in step 3 of 3 \(press\): the person touched the screen/.test(r) && !/launcher/i.test(front()), [r.slice(0, 300), front()]);
      await settings();
      r = await screen({ action: "press", key: "home" });
      check("and they are the deck's again when the person next speaks", /^Pressed home\./.test(r) && front() !== "com.android.settings", [r.slice(0, 200), front()]);

      // The strip is also the way to stop it.
      const had = mind.results.length, began = Date.now();
      await say("!tool screen " + JSON.stringify({ action: "wait", text: "words that never come", seconds: 20 }));
      const there = await within(() => visibleOverlay("holon-strip"), 8000);
      if (there) { await sleep(600); finger((there.left + there.right) / 2, (there.top + there.bottom) / 2); }
      const stopped = await p.wait(READY, 12000);
      check("a tap on the strip stops the deck", !!there && stopped && Date.now() - began < 15000 && await gone("holon-strip"), [there, Date.now() - began, mind.results.length - had]);
    }

    // ── a step that removes something: asked about over the app in front ──
    // Android's page about the deck itself has a button that would uninstall it.
    const aboutDeck = async () => {
      adb("shell", "am", "start", "-a", "android.settings.APPLICATION_DETAILS_SETTINGS", "-d", "package:" + PKG);
      await within(() => /settings/i.test(front()), 8000);
      await settledScreen("App info", current => pressables(current).some(i => /^uninstall$/i.test(i.label)));
    };
    await aboutDeck();
    if (SDK >= OVERLAYS) {
      let card = null, onpage = false;
      r = await screen({ action: "tap", on: "Uninstall" }, { during: onCard(false, async (c) => { card = c; onpage = await p.ev("!!document.querySelector('.ask:not(.closed) button.no')"); await sleep(400); picture("hands-asked-over-an-app"); }) });
      check("a press that would remove something is asked about first, on a card over the app the person is looking at", !!card && card.bottom > size.h / 2 && card.right - card.left > size.w * 0.8, card);
      check("a no is a no: nothing is pressed, and the mind is told not to try another way", /^Error: the person did not approve pressing "Uninstall"/i.test(r) && /another way/.test(r), r);
      check("the card goes once it is answered, and the question on the deck's own page closes with it", await gone("holon-ask") && onpage && !(await p.ev("!!document.querySelector('.ask:not(.closed) button.no')")), onpage);
      r = await screen({ action: "tap", on: "Uninstall" }, { during: onCard(true) });
      check("a yes lets it go ahead: the button is pressed, and Android asks its own question", /^Tapped \[\d+\] button "Uninstall"/i.test(r) && /uninstall/i.test(r.split("\n").slice(1).join(" ")), r.slice(0, 500));
      const ok = pressables(r).find((i) => /^ok$/i.test(i.label)), cancel = pressables(r).find((i) => /^cancel$/i.test(i.label));
      if (ok && cancel) {
        let why = "";
        r = await screen({ action: "tap", on: "[" + ok.n + "]" }, { during: onCard(false, async () => { why = await asking(); }) });
        check("\"OK\" under a question about removing is itself asked about, with the question it sits under", /did not approve/.test(r) && /under/i.test(why) && /uninstall/i.test(why), [r.slice(0, 200), why.slice(0, 300)]);
        r = await screen({ action: "tap", on: "[" + cancel.n + "]" });
        check("\"Cancel\" is pressed without asking", /^Tapped \[\d+\] button "Cancel"/i.test(r), r.slice(0, 200));
      } else { quiet("input keyevent 4"); console.log("       (Android's own question had no OK and Cancel to press: " + JSON.stringify(pressables(r).slice(0, 6)) + ")"); }
      check("the app is still installed", !!quiet("pm path " + PKG));

      // The hands taken away while a question is up: the question is not lost with its card. It goes on as a notification.
      await aboutDeck();
      const pending = mind.results.length;
      await say("!tool screen " + JSON.stringify({ action: "tap", on: "Uninstall" }));
      const up = await within(() => overlay("holon-ask"), 15000);
      handsOn(false);
      const moved = await within(() => asksInANotification(), 10000, 500);
      check("a question that is up when the hands are switched off moves to a notification", !!up && !!moved && !overlay("holon-ask") && mind.results.length === pending, [!!up, !!moved]);
      if (moved && SDK >= 24) {
        quiet("cmd statusbar expand-notifications");
        await sleep(1200);
        const dont = await noticeButton("Don[^\"]{1,8}t", "Holon asks first");
        if (dont) finger(dont[0], dont[1]);
        await within(() => mind.results.length > pending, 12000, 200);
        quiet("cmd statusbar collapse");
        check("and is answered there", mind.results.length > pending && /did not approve/.test(mind.results[mind.results.length - 1] || ""), [dont, mind.results[mind.results.length - 1]]);
      }
      await within(() => mind.results.length > pending, 70000, 500);
      await p.wait(READY, 20000);
      handsOn(true);
      await within(async () => (perm(await state(), "hands") || {}).granted, 20000, 500);

      // Consequential actions must still wait for explicit approval in pause mode.
      const paused = await p.ask("PUT", "/api/prefs", { confirm: "pause" });
      await aboutDeck();
      let shown = false;
      r = await screen({ action: "tap", on: "Uninstall" }, { during: onCard(false, async () => {
        await sleep(5700);
        shown = !!overlay("holon-ask");
      }) });
      check("Uninstall cannot time out to approval", paused.status === 200 && shown, r);
      check("sensitive presses are denied on refusal even in pause mode", /did not approve/.test(r), r);
      await p.ask("PUT", "/api/prefs", { confirm: "risky" });
    }
    await toFront();

    // ── notifications ──
    if (SDK >= 29) {
      quiet("cmd notification post -S bigtext -t 'From the check' holoncheck 'words in a notification'");
      await sleep(1200);
      r = await step("notifications", { action: "list" });
      const line = /(\d+)\. [^\n]*From the check[^\n]*words in a notification/.exec(r);
      check("it reads the notifications on the device, from any app", /^Showing now:/.test(r) && !!line, r.slice(0, 500));
      if (line) {
        r = await step("notifications", { action: "dismiss", n: +line[1] });
        await sleep(800);
        check("it clears one", /^Cleared\./.test(r) && !quiet("dumpsys notification --noredact").includes("words in a notification"), r);
        r = await step("notifications", { action: "recent" });
        check("and can still say what came and went", /From the check/.test(r), r.slice(0, 400));
      }
      let asked = "";
      r = await step("notifications", { action: "dismiss", all: true }, { during: onPage(false, (t) => { asked = t; }) });
      check("clearing all of them is asked about first", /every notification/.test(asked) && /not approved|did not approve|denied|declined/i.test(r), [asked.slice(0, 200), r]);
    } else console.log("       (this Android has no way to post a notification from adb: reading them was not tried)");

    // ── texts and calls: each only after a yes ──
    if (phone && mind.tools.includes("send_message")) {
      let asked = "";
      r = await step("send_message", { to: "5550100", text: "sent by the check" }, { during: onPage(true, (t) => { asked = t; }), ms: 90000 });
      check("a text is shown first, number and words, and sent on a yes", /5550100/.test(asked) && /sent by the check/.test(asked) && /^(Sent to 5550100|The message to 5550100 was handed to the phone)/.test(r), [asked.slice(0, 200), r]);
      console.log("       send_message said: " + r);
      try { adb("emu", "sms", "send", "5550123", "hello from the check"); } catch { /* an emulator without a console */ }
      await sleep(3500);
      r = await step("read_messages", { count: 10 });
      check("it reads the texts kept on the device", /hello from the check/.test(r) || /^Error: /.test(r), r.slice(0, 500));
      console.log("       read_messages said: " + r.split("\n").slice(0, 3).join(" | ").slice(0, 300));
      asked = "";
      r = await step("place_call", { number: "5550100" }, { during: onPage(true, (t) => { asked = t; }), ms: 90000 });
      await sleep(2500);
      const calling = inCall();
      check("a call is shown first, and placed on a yes", /5550100/.test(asked) && !/^Error/.test(r) && calling, [asked.slice(0, 200), r, calling]);
      hangUp();
      await sleep(2500);
      await toFront();
      await p.wait(READY, 15000);
      r = await step("call_history", { count: 5 });
      check("it reads the call history", /5550100/.test(r) || /^Error: /.test(r), r.slice(0, 400));
      console.log("       call_history said: " + r.split("\n").slice(0, 2).join(" | ").slice(0, 300));
    } else console.log("       (no telephone in this device: texts and calls were not tried)");

    // ── with the hands off: a question follows the person out of the deck, as a notification ──
    handsOn(false);
    await within(async () => !(perm(await state(), "hands") || {}).granted, 10000, 500);
    await toFront();
    const had = mind.results.length;
    await say("!confirm");
    const onpage = await p.wait("!!document.querySelector('.ask:not(.closed) button.yes')", 15000);
    const quietly = !asksInANotification();
    check("with the deck in front, a step that needs a yes is asked about on its page, and nowhere else", onpage && quietly, [onpage, quietly]);
    quiet("input keyevent 3");
    await within(() => front() !== PKG, 6000);
    const told = await within(() => asksInANotification(), 15000, 500);
    check("when the person leaves the deck with the question unanswered, it follows them as a notification", !!told && mind.results.length === had, [!!told, mind.results.length - had, front()]);
    if (told && SDK >= 24) {
      quiet("cmd statusbar expand-notifications");
      await sleep(1500);
      picture("hands-asked-in-a-notification");
      const allow = await noticeButton("Allow", "Holon asks first");
      if (allow) finger(allow[0], allow[1]);
      await within(() => mind.results.length > had, 15000, 200);
      check("and Allow on the notification lets the step go ahead", mind.results.length > had && /^Error/.test(mind.results[mind.results.length - 1] || "") && !/not approved|did not approve/.test(mind.results[mind.results.length - 1] || ""), [allow, mind.results[mind.results.length - 1]]);
      quiet("cmd statusbar collapse");
      check("the notification is gone once it is answered", !asksInANotification());
    }
    await within(() => mind.results.length > had, 70000, 500);
    await p.wait(READY, 15000);

    // ── nothing went wrong that was not said ──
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
