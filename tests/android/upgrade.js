// A newer build of the deck's Android app put over an older one, the way a
// person updates it: what they saved has to be there afterwards.
//
//   HOLON_PUPPETEER=~/pre/web/node_modules/puppeteer-core node tests/android/upgrade.js <older.apk> <newer.apk>
//
// The older build is installed fresh on an emulator and used: a mind is wired
// with a key, something is said, a memory and a file are kept, the settings are
// changed and a permission is given. Then the newer build is installed over it
// (adb install -r, as android/install-apk.sh does it; nothing is removed
// first), and each of those is looked for again, with the newer build's own
// eyes: the key is the one that goes out with the next request.
//
// Both builds have to be signed with the same key, or Android refuses the
// second. The page is reached through the app's debugging door (reach.js): a
// debug build has one anywhere, a release build on an emulator whose Android is
// a "userdebug" one. The app is REMOVED from the device first: it runs on an
// emulator only. HOLON_ADB, HOLON_ANDROID_SERIAL and HOLON_PICTURES are as in
// device.js.
const { PKG, sleep, tally, emulator, open: reach } = require("./reach");
const { fakeMind } = require("../browser/fake-mind");

const OLDER = process.argv[2] || "", NEWER = process.argv[3] || "";
if (!OLDER || !NEWER) { console.log("  name two builds: the older one, then the newer one"); process.exit(2); }

const { check, end } = tally();
const dev = emulator();
const { SDK, adb, quiet, picture, front } = dev;

const KEY = "sk-kept-across-an-update";
const SAID = "the blue door is the way in";

/** What Android says of the app that is installed. */
const installed = () => {
  const said = quiet("dumpsys package " + PKG);
  const one = (re) => (re.exec(said) || [])[1] || "";
  return { name: one(/versionName=(\S+)/), code: parseInt(one(/versionCode=(\d+)/), 10) || 0, first: one(/firstInstallTime=([^\n]+)/).trim(), last: one(/lastUpdateTime=([^\n]+)/).trim() };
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
    // ── the older build, fresh ──
    quiet("am force-stop " + PKG);
    try { adb("uninstall", PKG); } catch { /* it was not there */ }
    dev.install(OLDER);
    const was = installed();
    check("the older build is on the device", !!was.name && was.code > 0, was);
    if (SDK >= 23) quiet("pm grant " + PKG + " android.permission.RECORD_AUDIO");
    const hinted = quiet("settings get secure immersive_mode_confirmations");
    quiet("settings put secure immersive_mode_confirmations confirmed");
    undo.push(() => quiet(hinted && hinted !== "null" ? "settings put secure immersive_mode_confirmations " + hinted : "settings delete secure immersive_mode_confirmations"));

    mind = await fakeMind();
    const port = mind.address().port;
    adb("reverse", "tcp:" + port, "tcp:" + port);
    undo.push(() => adb("reverse", "--remove", "tcp:" + port));
    const since = dev.now();

    // The two pages (the whole deck, and the small one an old web view is given) call their parts differently.
    let small = false;
    const names = () => ({ GO: small ? "send" : "go",
      READY: small ? "document.getElementById('state').className === 'ready'" : "document.body.dataset.presence === 'listening'" });
    const said = (words) => "document.body.textContent.indexOf(" + JSON.stringify(words) + ") >= 0";
    const open = async () => {
      const page = await reach(dev, undo);
      if (!page) return null;
      await page.wait("document.readyState === 'complete' && !!document.getElementById('box')", 30000);
      small = await page.ev("!!document.getElementById('statetext')");
      await page.wait(small ? "!!window.holon" : "!!document.body.dataset.presence && !!window.holon", 20000);
      return page;
    };
    const say = (text) => p.ev("(function(){var b=document.getElementById('box');b.value=" + JSON.stringify(text) + ";var e=document.createEvent('Event');e.initEvent('input',true,true);b.dispatchEvent(e);" +
      "document.getElementById('" + names().GO + "').click();return true})()");
    /** One step with a tool, as the stand-in mind is told to take it; what the tool really answered comes back. */
    const step = async (name, args) => {
      const had = mind.results.length;
      await say("!tool " + name + " " + JSON.stringify(args || {}));
      for (const began = Date.now(); mind.results.length <= had; await sleep(100)) if (Date.now() - began > 45000) return "(no result came)";
      await p.wait(names().READY, 20000);
      return mind.results[mind.results.length - 1];
    };
    /** What the deck holds, in the words both builds use for it. */
    const held = async () => {
      const s = (await p.ask("GET", "/api/state")).body || {};
      const set = (await p.ask("GET", "/settings")).body || {};
      return {
        version: s.version, name: s.name, confirm: s.confirm,
        mind: s.mind ? { type: s.mind.type, base_url: s.mind.base_url, model: s.mind.model, has_key: s.mind.has_key } : null,
        session: s.session === undefined ? null : s.session,
        sessions: (s.sessions || []).map((c) => ({ id: c.id, title: c.title, messages: c.messages })),
        memory: (s.memory || []).map((m) => ({ name: m.name, about: m.about, type: m.type })),
        microphone: ((s.permissions || []).find((x) => x.name === "microphone") || {}).granted,
        release: set.ptt_release, theme: set.theme,
      };
    };

    p = await open();
    check("the older build (" + was.name + ") starts on Android " + dev.release, !!p && front() === PKG, front());
    if (!p) throw new Error("no page: a release build has a debugging door only on an emulator whose Android is a userdebug one");

    // ── it is used ──
    const wired = await p.ask("PUT", "/api/mind", { type: "openai", base_url: "http://127.0.0.1:" + port + "/v1", model: "fake-mind", key: KEY });
    check("a mind is wired, with a key", wired.status === 200 && wired.body.mind.has_key === true, wired.status);
    await p.ev("(location.reload(), true)");
    await sleep(1500);
    await p.wait(small ? "!!window.holon" : "!!document.body.dataset.presence && !!window.holon", 20000);
    check("the deck is ready", await p.wait(names().READY, 20000));

    await say(SAID);
    check("something is said, and answered", await p.wait(said("echo: " + SAID), 20000));
    await p.wait(names().READY, 15000);
    const memo = await step("memory_save", { name: "blue-door", description: "which door is the way in", content: "The blue door is the way in.", type: "note" });
    check("a memory is kept", /^Saved as/.test(memo), memo);
    const wrote = await step("file_write", { path: "notes/kept.txt", content: "kept through an update" });
    check("a file is kept in the deck's folder", /^Wrote notes\/kept\.txt/.test(wrote), wrote);

    const prefs = await p.ask("PUT", "/api/prefs", { name: "Kept", confirm: "always" });
    const set = await p.ask("PUT", "/settings", { ptt_release: "fill" });
    check("the settings are changed", prefs.status === 200 && set.status === 200, [prefs.status, set.status]);

    // Starting with 1.12, an update must also keep the entire procedure
    // (including prior outcomes) and unrelated or unknown workspace keys.
    let savedSpace;
    if (was.code >= 30) {
      const d = (await p.ask("GET", "/studio")).body;
      const current = (await held()).session;
      const skill = {id:"a".repeat(32),rev:2,name:"Check the door",goal:"Find the blue door",
        steps:"Read the note",ask:"Ask before editing",proof:"Compare the words",route:"tools",test:"review",
        runs:[{id:"b".repeat(32),rev:1,count:1,route:"tools",status:"confirmed",at:100}],at:101};
      d.spaces[current] = {...d.spaces[current],name:"Kept workspace",skills:[skill],extra:{keep:true}};
      check("a learned skill is saved in the original deck", (await p.ask("PUT","/studio",d)).status === 200);
      savedSpace = (await p.ask("GET","/studio")).body.spaces[current];
      check("the old deck can read the saved procedure",savedSpace.skills[0].runs[0].status==="confirmed");
    }
    const before = await held();
    check("there is something of every kind to lose", before.mind && before.mind.has_key && before.name === "Kept" && before.confirm === "always" && before.release === "fill" &&
      before.sessions.length >= 1 && before.sessions[0].messages >= 2 && before.memory.length === 1 && before.microphone === true, before);
    picture("before-the-update");
    p.close(); p = null;

    // ── the newer build goes over it ──
    let refused = "";
    try { dev.install(NEWER, "-r"); } catch (e) { refused = String((e.stdout || "") + (e.stderr || "") || e.message).trim().split("\n").pop(); }
    const now = installed();
    check("the newer build goes over the older one, with nothing removed first", !refused && now.code > was.code && now.name !== was.name, refused || [was.name, now.name]);
    check("Android counts it as an update of the same app, not a new one", !!now.first && now.first === was.first && now.last !== was.last, [was, now]);
    if (refused) throw new Error("the newer build was refused");

    p = await open();
    check("the newer build (" + now.name + ") starts", !!p && front() === PKG, front());
    if (!p) throw new Error("no page after the update");
    const after = await held();
    check("the deck says it is the newer build", after.version === now.name && before.version === was.name, [before.version, after.version]);

    // ── what was saved ──
    check("the mind is still wired, and still has its key", JSON.stringify(after.mind) === JSON.stringify(before.mind), [before.mind, after.mind]);
    check("the deck's name and what it asks first are as they were set", after.name === before.name && after.confirm === before.confirm, [after.name, after.confirm]);
    check("the page's own settings are as they were set", after.release === before.release && after.theme === before.theme, [after.release, after.theme]);
    check("every conversation is still there, with every message", JSON.stringify(after.sessions) === JSON.stringify(before.sessions) && after.session === before.session, [before.sessions, after.sessions]);
    if(savedSpace)check("the workspace, Learned Skill and its outcomes survived unchanged",
      JSON.stringify((await p.ask("GET","/studio")).body.spaces[before.session])===JSON.stringify(savedSpace));
    check("every memory is still there", JSON.stringify(after.memory) === JSON.stringify(before.memory), [before.memory, after.memory]);
    check("a permission that was given is still given", after.microphone === true, after.microphone);

    check("the deck is ready without being wired again", await p.wait(names().READY, 20000));
    check("the conversation is on the page, as it was left", await p.wait(said("echo: " + SAID), 15000));
    picture("after-the-update");

    // The key itself: it was sealed by the older build, and the newer one has to be able to open it.
    mind.auth = "";
    const test = await p.ask("POST", "/api/mind/test");
    check("the key the older build sealed is the one the newer build sends", test.status === 200 && test.body.ok === true && mind.auth === "Bearer " + KEY,
      mind.auth ? (mind.auth === "Bearer " + KEY ? test.body : "another key was sent") : "no key was sent");

    const read = await step("file_read", { path: "notes/kept.txt" });
    check("the file is still in the deck's folder", /kept through an update/.test(read), read);
    const found = await step("memory_search", { query: "door" });
    check("the memory can be found, in full", /The blue door is the way in\./.test(found), found);
    // A build that can look at itself says which build it is, and reads its own source: a signed release carries that too.
    if (mind.tools.indexOf("deck") >= 0) {
      const about = await step("deck", { action: "about" });
      check("asked what it is, the newer build names itself, counts what was kept, and shows no key",
            about.indexOf("Version " + now.name) >= 0 && /\b1 memory\b/.test(about) && /\b1 file in your folder/.test(about) && about.indexOf(KEY) < 0, about.slice(0, 400));
      const own = await step("deck", { action: "source_read", path: "engine/Self.kt" });
      check("and it reads the source it was built from", /^\[Your own source\] engine\/Self\.kt, lines 1 to \d+/.test(own) && /package holon\.engine/.test(own), own.slice(0, 200));
    }

    await say("and after the update");
    check("the conversation goes on where it stopped", await p.wait(said("echo: and after the update"), 20000));
    await p.wait(names().READY, 15000);
    const later = await held();
    check("and it is the same conversation, longer", later.sessions.length === before.sessions.length && later.sessions[0].id === before.sessions[0].id && later.sessions[0].messages > before.sessions[0].messages,
      [before.sessions, later.sessions]);

    const wrong = dev.wrong(since);
    check("the app did not crash, before or after", wrong.crashes.length === 0, wrong.crashes.slice(0, 4));
    check("the page's script threw nothing", wrong.thrown.length === 0, wrong.thrown.slice(0, 4));
  } catch (e) {
    check("the check ran to its end", false, String(e && e.message || e));
  } finally {
    await done();
  }
  end("Android " + dev.release + ", API " + SDK);
})();
