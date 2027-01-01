// 夜光 yakō — the layout and the drawing; the look itself is yako.css.
//
// This script moves the plain page's own parts into a cockpit layout and
// draws around them. It adds no behaviour: the box, the talk button, the
// approvals and the settings are the page's, handlers and all, only somewhere
// else on the screen. It learns what to show from the page's holon:* events.
//
// Every figure it shows is one the deck measured or the harness reported.
// Where there is nothing to show it shows a dash, never a made-up number.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const JP = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", "Yu Gothic", "Meiryo", sans-serif';
  // Resolve one palette per page, never per animation frame. The same
  // semantic colours drive the CSS instruments, the lamps and both canvases.
  const body = document.body;
  body.dataset.holonLook = HOLON.theme;
  const palette = getComputedStyle(body);
  const colour = name => palette.getPropertyValue("--" + name).trim();
  const HUE = { offline: colour("dim"), listening: colour("accent"), hearing: colour("signal"),
    thinking: colour("notice"), speaking: colour("positive"), acting: colour("act"), asking: colour("ask") };
  const background = colour("bg"), face = colour("panel"), edge = colour("line"), ink = colour("ink");
  const paper = palette.colorScheme === "light" || colour("paper") === "1";
  body.classList.toggle("yk-light", paper);
  document.querySelector('meta[name="theme-color"]').content = background;
  const WORD = { offline: "回線断", listening: "待機中", hearing: "聴取中", thinking: "思考中",
                 speaking: "応答中", acting: "実行中", asking: "承認待ち" };
  const FAINT = edge;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const channels = new Map();
  function rgb(hex) {
    if (!channels.has(hex)) channels.set(hex, [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
    return channels.get(hex);
  }
  for (const key of ["accent","signal","ask","notice","panel","bg","line"])
    body.style.setProperty("--yk-"+key+"-rgb",rgb(colour(key)).join(","));
  const rgba = (hex, a) => { const [r, g, b] = rgb(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; };
  const num = (n) => (typeof n === "number" && isFinite(n) ? n.toLocaleString("en-US") : "—");
  const dash = (v) => (v == null || v === "" ? "—" : String(v));

  // ── the layout ──────────────────────────────────────────────────────
  const log = $("log"), form = $("f"), mic = $("mic"), go = $("go"), box = $("box");
  const root = make("div"); root.id = "yk";

  const top = make("div", "yk-top"), brand = make("div", "yk-brand"), right = make("div", "yk-topright");
  const logo = make("canvas", "yk-logo"), serial = make("span", "yk-serial");
  logo.setAttribute("aria-hidden", "true");
  const date = make("span", "yk-date"), clock = make("span", "yk-clock");
  const full = make("button"); full.id = "yk-full"; full.type = "button";
  full.append(make("b", "", "全画面"), "FULL");
  brand.append(logo, make("span", "yk-word", "HOLON"), serial);
  if (HOLON.theme !== "yako") {
    const edition = make("span","yk-edition",HOLON.theme === "yako-ii" ? "II" : HOLON.theme);
    brand.insertBefore(edition,serial);
  }
  right.append($("presence"), date, clock, full);
  top.append(brand, right);

  const heading = (jp, enName) => {
    const h = make("div", "yk-head"), note = make("i");
    h.append(make("b", "", jp), enName, note);
    return [h, note];
  };
  const [coreHead, coreNote] = heading("存在", "PRESENCE");
  const [sideHead, sideNote] = heading("機体状況", "DECK STATUS");
  const [commHead, commNote] = heading("交信記録", "COMM LOG");
  // A new conversation is started where the conversation is. Taken now, while the
  // bar it comes from is still in the page: once moved, the page cannot find it by name.
  if (HOLON.desktop) {
    // Keep the original text nodes, microphone and approvals mounted. Resizing
    // the panel must not discard a draft or jump to a different reply.
    const expand = make("button", "", "Expand");
    expand.id = "yk-expand"; expand.type = "button";
    expand.setAttribute("aria-controls", "log");
    expand.setAttribute("aria-pressed", "false");
    expand.setAttribute("aria-label", "Expand chat");
    expand.onclick = () => {
      const bottom = log.scrollHeight - log.clientHeight - log.scrollTop <= 6;
      const open = root.classList.toggle("yk-wide");
      expand.textContent = open ? "Restore" : "Expand";
      expand.setAttribute("aria-pressed", String(open));
      expand.setAttribute("aria-label", open ? "Restore cockpit" : "Expand chat");
      if (bottom) log.scrollTop = log.scrollHeight;
    };
    commHead.append(expand);
  }
  if ($("fresh")) commHead.append($("fresh"));

  const core = make("div", "yk-core"), stage = make("div", "yk-stage");
  const ring = make("canvas"); ring.id = "yk-ring"; ring.setAttribute("aria-hidden", "true");
  const readout = make("div", "yk-readout");
  const kanji = make("canvas"); kanji.id = "yk-kanji"; kanji.setAttribute("aria-hidden", "true");
  const en = make("div"); en.id = "yk-en";
  const sub = make("div"); sub.id = "yk-sub";
  readout.append(kanji, en, sub);
  const plate = make("canvas", "yk-plate");
  plate.setAttribute("aria-hidden", "true");
  stage.append(plate, ring, readout, mic);

  function gauge(jp, enName) {
    const g = make("section", "yk-g"), inner = make("div"), h = make("h3"), tag = make("i");
    const big = make("div", "yk-big"), dl = make("dl"), bar = make("div", "yk-bar"), fill = make("i");
    h.append(make("b", "", jp), enName, tag);
    bar.append(fill);
    inner.append(h, big, dl, bar);
    g.append(inner);
    return {
      el: g, bar, fill,
      set(bigText, rows, ok, tagText) {
        big.textContent = bigText; big.hidden = !bigText;
        tag.textContent = tagText || "";
        g.dataset.ok = ok || "yes";
        dl.textContent = "";
        for (const [k, v] of rows) dl.append(make("dt", "", k), make("dd", "", dash(v)));
      },
    };
  }
  const G = { body: gauge("機体", "BODY"), mind: gauge("頭脳", "MIND"), ears: gauge("聴覚", "EARS"), link: gauge("回線", "LINK") };
  G.mind.el.tabIndex=0;
  G.mind.el.setAttribute("role","button");
  G.mind.el.setAttribute("aria-label","Open Mind settings and performance");
  G.mind.el.title="Open Mind";
  G.mind.el.onclick=()=>{
    if(window.holon.openMind){sheet(false);window.holon.openMind();}
  };
  G.mind.el.onkeydown=e=>{
    if(e.key==="Enter"||e.key===" "){e.preventDefault();G.mind.el.click();}
  };
  G.body.bar.hidden = G.link.bar.hidden = true;
  // What else the engine serves, as the deck found it when it started.
  const minds = make("section", "yk-g yk-minds"), mindsIn = make("div"), mindsH = make("h3"), mindsN = make("i"), mindsL = make("ul");
  mindsH.append(make("b", "", "搭載"), "ON THIS ENGINE", mindsN);
  mindsIn.append(mindsH, mindsL); minds.append(mindsIn);
  const side = make("div", "yk-side"), gauges = make("div", "yk-gauges");
  gauges.append(G.mind.el, G.link.el, G.ears.el, G.body.el, minds);
  side.append(sideHead, gauges);

  // The annunciator: every presence the deck has, and the one it is in, lit.
  const ann = make("div", "yk-ann"), lamps = {};
  ann.setAttribute("aria-hidden", "true");      // #state says it, politely, to a screen reader
  for (const p of ["listening", "hearing", "thinking", "speaking", "acting", "asking", "offline"]) {
    const lamp = make("span");
    lamp.style.setProperty("--c", HUE[p]);
    lamp.append(make("b", "", WORD[p]), p);
    ann.append(lamp); lamps[p] = lamp;
  }
  core.append(coreHead, stage, ann, $("talkbar"));

  const comm = make("div", "yk-comm");
  comm.append(commHead, log, form, $("settings"));

  const foot = make("div", "yk-foot"), well = make("span"), last = make("span");
  well.id = "yk-well"; last.id = "yk-last";
  // Where the readouts are put away (a phone, a low window) the foot brings them back
  // as a sheet over the page. These three are drawn only there (yako.css).
  const stat = make("span"), shade = make("div", "yk-shade"), shut = make("button");
  stat.id = "yk-stat"; stat.setAttribute("aria-hidden", "true"); stat.append(make("b", "", "機体状況"), "STATUS ▴");
  shut.id = "yk-shut"; shut.type = "button"; shut.append(make("b", "", "閉"), "close");
  sideHead.append(shut);
  foot.append(well, last, stat);

  root.append(top, side, core, comm, foot, shade);
  document.body.insertBefore(root, document.body.firstChild);
  document.body.dataset.theme = "yako";       // from here on yako.css applies
  // A screen you touch is not given the box unasked: that is a keyboard over half of it.
  if (!window.holon.state().touch && document.activeElement === document.body) box.focus();

  const away = window.matchMedia("(max-width: 62rem), (max-width: 84rem) and (max-height: 30rem)");
  function sheet(open) {
    open = !!open && away.matches;
    root.classList.toggle("yk-sheet", open);
    if (away.matches) foot.setAttribute("aria-expanded", String(open));
    stat.lastChild.textContent = open ? "STATUS ▾" : "STATUS ▴";
    if (open) shut.focus({ preventScroll: true });
  }
  function footRole() {
    if (away.matches) {
      foot.setAttribute("role", "button"); foot.tabIndex = 0; foot.title = "the deck's readouts";
      foot.setAttribute("aria-expanded", String(root.classList.contains("yk-sheet")));
    } else {
      sheet(false);
      for (const a of ["role", "tabindex", "title", "aria-expanded"]) foot.removeAttribute(a);
    }
  }
  const toggleSheet = () => { if (away.matches) sheet(!root.classList.contains("yk-sheet")); };
  foot.addEventListener("click", toggleSheet);
  foot.addEventListener("keydown", (e) => { if (e.target === foot && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleSheet(); } });
  shut.addEventListener("click", () => sheet(false));
  shade.addEventListener("click", () => sheet(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && root.classList.contains("yk-sheet")) sheet(false); });
  away.addEventListener("change", footRole);
  footRole();
  // The way back (a phone's back gesture) closes the sheet before anything else.
  if (Array.isArray(window.holon.closers)) {
    window.holon.closers.unshift(() => { if (!root.classList.contains("yk-sheet")) return false; sheet(false); return true; });
  }

  // ── dot-matrix type ─────────────────────────────────────────────────
  // Text as a display of the period would show it: drawn small, every dot
  // made fully on or fully off, and scaled up without smoothing. The glyphs
  // are the machine's own; no font is shipped or fetched.
  const pad = document.createElement("canvas");
  // A missing font can render every ideograph as the same empty box.
  function sample(letter) {
    const ctx = pad.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, 48, 48);
    ctx.font = "32px " + JP;
    ctx.fillText(letter, 0, 36);
    return ctx.getImageData(0, 0, 48, 48).data.join();
  }
  const fallback = HOLON.desktop && sample("待") === sample("光");
  if (fallback) document.body.classList.add("latin");
  // Too small for dots to make a character, the text is drawn as it is.
  function plain(canvas, text, px, hex) {
    const r = Math.min(window.devicePixelRatio || 1, 2), c = canvas.getContext("2d"), font = `700 ${px * r}px ${JP}`;
    c.font = font;
    const w = Math.ceil(c.measureText(text).width) + 2, h = Math.ceil(px * r * 1.25);
    canvas.width = w; canvas.height = h;
    canvas.style.width = w / r + "px"; canvas.style.height = h / r + "px";
    c.font = font; c.textBaseline = "middle"; c.fillStyle = hex;
    c.fillText(text, 1, h / 2 + px * r * 0.04);
  }
  function dots(canvas, text, px, cell, colour, weight) {
    const o = pad.getContext("2d", { willReadFrequently: true });
    const font = `${weight || 500} ${px}px ${JP}`;
    o.font = font;
    const w = Math.max(1, Math.ceil(o.measureText(text).width) + 2), h = Math.ceil(px * 1.25);
    pad.width = w; pad.height = h;
    o.font = font; o.textBaseline = "middle"; o.fillStyle = "#fff";
    o.fillText(text, 1, h / 2 + px * 0.04);
    const lit = o.getImageData(0, 0, w, h).data;
    const r = Math.min(window.devicePixelRatio || 1, 2), step = Math.round(cell * r);
    const dot = step < 3 ? step : step - Math.max(1, Math.round(step / 3.2));     // too fine for a gap: solid
    canvas.width = w * step; canvas.height = h * step;
    canvas.style.width = (w * step) / r + "px"; canvas.style.height = (h * step) / r + "px";
    const c = canvas.getContext("2d");
    for (let y = 0; y < h; y++) {
      const [cr, cg, cb] = colour(y / (h - 1 || 1));
      c.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
      for (let x = 0; x < w; x++) if (lit[(y * w + x) * 4 + 3] > 104) c.fillRect(x * step, y * step, dot, dot);
    }
  }
  const flat = (hex) => { const c = rgb(hex); return () => c; };
  // The name, in the colours of a title card: the voice and thought colours. On a
  // narrow screen it is made of smaller dots, not fewer.
  const slim = window.matchMedia("(max-width: 34rem)");
  const title = () => dots(logo, "ホロン", 13, slim.matches ? 2 : 3,
    (t) => { const a = rgb(HUE.hearing), b = rgb(HUE.thinking); return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }, 800);
  title();
  slim.addEventListener("change", title);

  // ── what is known ───────────────────────────────────────────────────
  const K = {
    st: window.holon.state(), id: window.holon.identity,
    tier: "", rate: "", tokens: null, secs: null, ctx: null, turns: 0, t0: 0,
    level: 0, ripples: [], drawn: "",
  };

  function wordSize() {
    const d = Math.min(stage.clientWidth, stage.clientHeight);
    const glyph = Math.max(22, Math.floor(0.86 * 0.52 * d / 4));     // four characters across the inner ring
    if (glyph < 48) return [glyph, 0];                                // no room for a character made of dots
    const cell = Math.floor(glyph / 24);                              // a 24-dot character, as kanji ROMs had
    return [Math.round(glyph / cell), cell];
  }
  const dreamPulse=()=>K.st.presence==="listening"&&body.classList.contains("life-dreaming");
  function paintWord(force) {
    const p = K.st.presence, [px, cell] = wordSize(), key = [p, dreamPulse(), px, cell, window.devicePixelRatio].join();
    if (!force && key === K.drawn) return;
    K.drawn = key;
    const word = dreamPulse() ? (fallback?"DREAM":"夢見") : fallback ? (p === "listening" ? "READY" : p.toUpperCase()) : WORD[p] || p;
    if (cell) dots(kanji, word, px, cell, flat(HUE[p] || HUE.offline));
    else plain(kanji, word, px, HUE[p] || HUE.offline);
  }

  // The dial can be short even on a wide screen. Fit the actual font, including
  // Windows font substitution and text scaling, to the space inside the ring.
  let caption = "";
  function fitCaption() {
    const diameter = Math.min(stage.clientWidth, stage.clientHeight);
    readout.classList.remove("yk-snug", "yk-stacked");
    en.textContent = caption;
    if (diameter < 170) return;
    const room = Math.floor(diameter * 0.41);
    if (en.offsetWidth > room) readout.classList.add("yk-snug");
    if (caption === "ready · mic closed" && en.offsetWidth > room) {
      en.textContent = "ready\nmic closed";
      readout.classList.add("yk-stacked");
    }
  }

  // A screen with no keyboard in front of it has no talk key to name (the page marks its settings so).
  const keyless = () => $("settings").classList.contains("nokeys");
  function paint() {
    const st = K.st, p = st.presence, id = K.id || {};
    document.body.style.setProperty("--yk-p", HUE[p] || HUE.offline);
    paintWord(false);
    const cognitive={reflex:"reflex",focus:"focused",plan:"planning",deep:"deep thought",reconsider:"rechecking",verify:"verifying",reflect:"reflecting"};
    const label = dreamPulse()?"Dreams · reviewed":p==="thinking" && cognitive[st.cognition] ? cognitive[st.cognition] : (HOLON.desktop || HOLON.android) && p === "listening"
      ? (HOLON.android && document.body.hasAttribute("data-unwired") ? "set up" : fallback ? "mic closed" : "ready · mic closed") : p;
    if (label !== caption) { caption = label; fitCaption(); }
    for (const name in lamps) lamps[name].classList.toggle("on", name === p);
    const key = $("bind").textContent;
    sub.textContent = st.grabbing ? "キー選択 · press the key to talk with"
      : st.voiceLoop ? (st.voiceLoop === "hearing" ? "聴取中 · voice loop" : "音声 · voice")
      : st.talk === "arming" ? "マイク起動中 · opening the microphone"
      : st.talk === "recording" ? "聴取中 · let go when you are done"
      : st.talk === "transcribing" ? "文字起こし中 · turning that into words"
      : !st.link ? "再接続中 · reconnecting"
      : p === "asking" ? "承認か拒否か · approve or deny"
      : !st.ears.available ? "入力のみ · type to talk"
      : p === "listening" ? (st.touch ? "押して話す · hold here to talk" : "押して話す · hold " + key + ", or hold here") : "";
    go.dataset.jp = go.textContent === "stop" ? "中止" : "送信";

    // 機体 — the machine underneath, as the installer measured it.
    const b = id.body || {};
    G.body.set(b.os ? b.os + " / " + dash(b.arch) : "", [["MEM", b.ram_gb ? b.ram_gb + " GB · " + dash(b.cores) + " cores" : ""],
                    ["CLASS", b.class], ["NET", b.docker ? b.docker + " · " + dash(b.net) : b.net]],
               "yes", b.accel ? String(b.accel).toUpperCase() : "");

    // 頭脳 — the mind, as measured at boot and as the harness is wired now.
    const m = id.mind, live = id.live || {};
    const wired = !!m && m.reachable && m.served && m.wired !== false;
    const mindTag = !K.id ? "" : !m ? "NO MIND" : !m.reachable ? "UNREACHABLE" : !m.served ? "NO SUCH MODEL" : m.wired === false ? "NOT WIRED" : "WIRED";
    const c = K.ctx || {};
    G.mind.set(st.mind || (m && m.model) || (K.id ? "no mind wired" : ""),
               [["ENGINE", (m && m.engine) || live.provider], ["CONTEXT", m && m.context ? num(m.context) + " tok" : ""],
                ["IN USE", c.used != null ? num(c.used) + (c.pct != null ? " · " + c.pct + "%" : "") : ""]],
               !K.id || wired ? "yes" : "no", mindTag);
    G.mind.fill.style.width = (c.pct != null ? Math.max(0, Math.min(100, c.pct)) : 0) + "%";
    G.mind.bar.classList.toggle("full", c.pct != null && c.pct >= 80);

    // 聴覚 — the ears, and the microphone while it is open.
    const e = st.ears || {};
    G.ears.set(e.available ? (e.name || "ready") : (e.reason || "no ears"),
               [["STATE", !e.available ? "none" : st.talk === "arming" ? "opening" : st.talk === "recording" ? "hearing"
                          : st.talk === "transcribing" ? "transcribing" : "ready"],
                ...(keyless() ? [] : [["KEY", key]]), ["RELEASE", st.settings.ptt_release === "fill" ? "to the box" : "send"]],
               e.available ? "yes" : "warn", e.available ? (st.talk === "recording" ? "MIC OPEN" : "MIC CLOSED") : "NONE");
    G.ears.bar.classList.add("hot");

    // 回線 — the link to the harness, and how the last turn went.
    G.link.set(st.link ? "harness · up" : "harness · down", [["RATE", K.rate ? K.rate + " tok/s" : ""],
                    ["LAST", K.secs != null ? K.secs.toFixed(1) + " s" + (K.tokens != null ? " · " + num(K.tokens) + " tok" : "") : ""],
                    ["TURNS", K.turns]],
               st.link ? "yes" : "no", (K.tier || (st.busy ? st.tier : "") || "").toUpperCase());

    const served = (m && Array.isArray(m.models) ? m.models : []).map(String), shown = served.slice(0, 8);
    minds.hidden = !served.length;
    mindsN.textContent = served.length ? served.length + " served" : "";
    mindsL.textContent = "";
    for (const name of shown) mindsL.append(make("li", name === (m && m.model) ? "on" : "", name));
    if (served.length > shown.length) mindsL.append(make("li", "more", "+ " + (served.length - shown.length) + " more"));

    commNote.textContent = st.busy ? "turn in progress" : "";
    if (!st.busy) coreNote.textContent = "";
    const d = id.deck || {};
    serial.textContent = [String(d.class || "deck-container").toUpperCase(), d.holon_rev ? "HOLON " + d.holon_rev : "", d.pre_rev && d.pre_rev !== "unknown" ? "PRE " + d.pre_rev : "",
                          d.built_at ? "BUILT " + String(d.built_at).slice(0, 10) : ""].filter(Boolean).join(" · ");

    // Is everything well? Only what was measured is claimed.
    let ok = "yes", jp = "全系統正常", say = "all systems nominal";
    if (!st.link) { ok = "no"; jp = "回線断"; say = "link down — reconnecting"; }
    else if (K.id && !wired) { ok = "no"; jp = "頭脳応答なし"; say = m ? "the mind did not answer when the deck started" : "no mind is wired"; }
    else if (!K.id) { ok = "warn"; jp = "確認中"; say = "reading the deck"; }
    else if (!e.available) { ok = "warn"; jp = "聴覚なし"; say = "no ears — typing only"; }
    well.dataset.ok = ok;
    well.textContent = ""; well.append(make("b", "", jp), make("span", "", say.toUpperCase()));
    last.textContent = K.secs == null ? "" : "前回 LAST TURN  " + [K.tier, K.tokens != null ? num(K.tokens) + " tok" : "", K.rate ? K.rate + " tok/s" : "",
      K.secs.toFixed(1) + " s", c.pct != null ? "ctx " + c.pct + "%" : ""].filter(Boolean).join(" · ");
    syncDial(false);
  }

  document.addEventListener("holon:paint", (ev) => {
    const was = K.st.busy;
    if (K.st.presence === "hearing" && ev.detail.presence !== "hearing") setLevel(0);
    K.st = ev.detail;
    if (K.st.busy && !was) K.t0 = performance.now();
    paint();
  });
  document.addEventListener("holon:identity", (ev) => { K.id = ev.detail; paint(); });
  document.addEventListener("holon:event", (ev) => {
    const m = ev.detail || {};
    if (m.type === "route" && K.st.busy) K.tier = m.tier || "";
    else if (m.type === "token" && visible() && !still.matches) {
      const now = performance.now();
      if (!K.ripples.length || now - K.ripples[K.ripples.length - 1] > 140) K.ripples.push(now);
    } else if (m.type === "done") {
      const s = m.stats || {};
      K.turns += 1;
      K.secs = K.t0 ? (performance.now() - K.t0) / 1000 : null;
      K.tokens = s.eval_count != null ? s.eval_count : null;
      K.rate = s.tok_s ? String(s.tok_s) : "";
      if (m.context && typeof m.context === "object") K.ctx = m.context;
      paint();
    }
  });

  // The microphone's level, while the page has it open — and only then.
  let audio = null, scope = null, wave = null;
  function setLevel(level) {
    K.level = Math.max(0, Math.min(1, level));
    G.ears.fill.style.width = Math.round(K.level * 100) + "%";
  }
  document.addEventListener("holon:level", ev => {
    if (K.st.presence === "hearing" && Number.isFinite(ev.detail)) setLevel(ev.detail);
  });
  document.addEventListener("holon:mic", (ev) => {
    const stream = ev.detail && ev.detail.stream;
    if (audio) { audio.close().catch(() => {}); audio = scope = wave = null; }
    setLevel(0);
    if (!stream) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audio = new AC();
      scope = audio.createAnalyser(); scope.fftSize = 256;
      audio.createMediaStreamSource(stream).connect(scope);
      wave = new Uint8Array(scope.fftSize);
    } catch (ignored) { audio = scope = wave = null; }     // no meter; the recording is the page's and goes on
  });

  // ── the clock ───────────────────────────────────────────────────────
  const two = (n) => String(n).padStart(2, "0");
  function tick() {
    if (document.hidden || document.body.classList.contains("idle")) return;
    const n = new Date();
    clock.textContent = two(n.getHours()) + ":" + two(n.getMinutes()) + ":" + two(n.getSeconds());
    date.textContent = "";
    date.append(n.getFullYear() + "." + two(n.getMonth() + 1) + "." + two(n.getDate()) + " ", make("b", "", "日月火水木金土"[n.getDay()] + "曜"));
    sideNote.textContent = clock.textContent.slice(0, 5);       // the sheet carries the time the narrow bar has no room for
  }
  tick(); setInterval(tick, 1000);
  setInterval(() => { if (K.st.busy && K.t0 && visible()) coreNote.textContent = "T+ " + ((performance.now() - K.t0) / 1000).toFixed(1) + " s"; }, 100);

  // ── the whole screen ────────────────────────────────────────────────
  // The control is this look's; what fills the screen is the page's business
  // (holon.full), because it depends on the window the page is in. The label
  // says what a press will do — or, where only the keyboard can undo it, the key.
  const fullJP = full.firstChild, fullEN = full.lastChild;
  function paintFull() {
    const s = window.holon.full ? window.holon.full.state() : { on: false, can: false, key: "" };
    full.hidden = !(s.can || (s.on && s.key));           // a kiosk, or a screen that cannot: nothing to offer
    full.classList.toggle("on", s.on);
    full.setAttribute("aria-pressed", String(s.on));
    fullJP.textContent = s.on && s.can ? "解除" : "全画面";
    fullEN.textContent = !s.on ? "FULL" : s.can ? "EXIT FULL" : s.key;
    full.title = !s.on ? "fill the screen" : s.can ? "back to a window" : "full-screen — " + s.key + " leaves it";
  }
  full.addEventListener("click", () => { if (window.holon.full) window.holon.full.toggle(); });
  document.addEventListener("holon:full", paintFull);
  paintFull();

  // ── the ring ────────────────────────────────────────────────────────
  // One instrument for every state: it turns slowly while the deck waits,
  // follows your voice while it hears, sweeps while the mind works, sends a
  // ring outward for what the mind says, steps while it acts, and stands
  // still behind gently lit stripes while an approval waits.
  const g2 = ring.getContext("2d");
  let W = 1, H = 1, dpr = 1, rotA = 0, rotB = 0, rotC = 0, then = 0;
  const SPIN = { offline: [0, 0, 0], listening: [0.1, -0.16, 0.05], hearing: [0.22, -0.3, 0.1], thinking: [1.3, -2.1, 0.7],
                 speaking: [0.45, -0.6, 0.2], acting: [0, -0.9, 0.3], asking: [0, 0, 0] };

  let dialState = "", dialPhase="", timer = 0, frame = 0, changedAt = -Infinity;
  function animate(p) {
    return !still.matches && p !== "offline";
  }
  function fit() {
    // Expanded phone Chat replaces the full ring with a CSS indicator.
    // Its stage still has a size, but the covered canvases need no frames.
    const w = Math.max(1, ring.clientWidth), h = Math.max(1, ring.clientHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2000000 / (w * h)));
    if (w === W && h === H && scale === dpr) return;
    W = w; H = h; dpr = scale;
    plate.width = ring.width = Math.round(W * dpr);
    plate.height = ring.height = Math.round(H * dpr);
    document.body.style.setProperty("--yk-hit", Math.round(Math.min(W, H) * 0.6) + "px");
    readout.classList.toggle("yk-small", Math.min(W, H) < 440);
    readout.classList.toggle("yk-short", Math.min(W, H) < 205);
    readout.classList.toggle("yk-tiny", Math.min(W, H) < 170);      // a ring this small holds the word and the microphone, no more
    readout.style.maxWidth = Math.round(Math.min(W, H) * 0.45) + "px";
    paintWord(false);
    fitCaption();
    syncDial(true);
  }
  function stroke(r, a0, a1, width, colour, glow) {
    g2.beginPath(); g2.arc(W / 2, H / 2, r, a0, a1);
    g2.lineWidth = width; g2.strokeStyle = colour;
    g2.shadowColor = colour; g2.shadowBlur = paper ? 0 : glow || 0;
    g2.stroke(); g2.shadowBlur = 0;
  }
  // Each palette has a different movement between the glass and the three
  // status arcs. Use the existing dial clock and keep the centre clear.
  const turn = 2 * Math.PI;
  function innerDial(R, hue, phase) {
    const {sin, cos} = Math;
    const c = g2, fine = Math.max(.005, .9 / R), small = R < 110;
    const accent = HUE.listening, signal = HUE.hearing;
    c.save();
    c.translate(W / 2, H / 2);
    c.scale(R, R);
    c.lineJoin = "round";
    function line(width, colour, alpha) {
      c.strokeStyle = colour;
      c.lineWidth = width;
      c.globalAlpha = alpha;
      c.stroke();
    }
    function arc(r, a, span, width, alpha) {
      c.beginPath(); c.arc(0, 0, r, a, a + span);
      line(width, hue, alpha);
    }
    function dot(x, y, r, colour, alpha) {
      c.beginPath(); c.arc(x, y, r, 0, turn);
      c.fillStyle = colour; c.globalAlpha = alpha; c.fill();
    }
    switch (HOLON.theme) {
      case "yako-ii": {  // Two light trails weave over and under one another.
        for (let side = -1; side <= 1; side += 2) {
          c.beginPath();
          const n = small ? 64 : 144;
          for (let i = 0; i <= n; i++) {
            const a = i * turn / n, r = .64 + side * .047 * sin(4 * a - 2 * phase);
            c.lineTo(r * cos(a), r * sin(a));
          }
          const colour = side < 0 ? signal : hue;
          line(.037, colour, .15); line(.012, colour, .93);
          const a = phase * .5 + side * Math.PI / 2;
          dot(.64 * cos(a), .64 * sin(a), .023, ink, 1);
        }
        break;
      }
      case "hadal": {  // A sonar arm illuminates returns as it passes.
        for (const r of [.59, .645, .70]) arc(r, 0, turn, fine, .36);
        for (let i = 0; i < 7; i++) {
          const a = i * 2.4, r = .59 + (i % 3) * .055;
          const echo = 1 - ((phase - a) % turn + turn) % turn / turn;
          dot(r * cos(a), r * sin(a), .019 + .026 * echo, hue, .18 * echo);
          dot(r * cos(a), r * sin(a), .012 + .011 * echo, hue, .36 + .64 * echo);
        }
        c.rotate(phase);
        arc(.644, -.50, .50, .14, .12);
        arc(.644, -.19, .19, .14, .18);
        c.beginPath(); c.moveTo(.563, 0); c.lineTo(.72, 0); line(.015, hue, 1);
        break;
      }
      case "orrery": {  // Inclined orbits. Size and light follow depth.
        for (let i = 0; i < 3; i++) {
          c.rotate(turn / 3);
          const a = phase * (.45 + i * .23) + i * 1.7;
          const x = .696 * cos(a), y = .59 * sin(a), z = .5 + .5 * sin(a), r = .018 + z * .023;
          c.beginPath(); c.ellipse(0, 0, .696, .59, 0, 0, turn);
          line(fine, hue, .48);
          dot(x, y, r * 1.55, hue, .13);
          dot(x, y, r, face, 1);
          dot(x, y, r, i === 1 ? signal : hue, .56 + .44 * z);
          dot(x - .32 * r, y - .3 * r, r * .31, ink, .94);
        }
        break;
      }
      case "canopy": {  // Alternating leaves unfurl along a fixed stem.
        arc(.64, 0, turn, fine, .62);
        const n = small ? 18 : 30;
        for (let i = 0; i < n; i++) {
          c.rotate(turn / n);
          const side = i % 2 ? 1 : -1, growth = .5 + .5 * sin(3 * i * turn / n - phase * 2);
          const tip = .64 + side * (.035 + .046 * growth);
          c.beginPath(); c.moveTo(.64, 0);
          c.quadraticCurveTo(tip, .015, tip, .10);
          c.quadraticCurveTo(.64, .072, .64, 0);
          c.fillStyle = side > 0 ? hue : accent; c.globalAlpha = .45 + .55 * growth; c.fill();
        }
        break;
      }
      case "kintsugi": {  // Light passes through a branching gold seam.
        const n = small ? 24 : 48;
        c.beginPath();
        for (let i = 0; i < n; i++) {
          const a = turn * i / n, r = .64 + .042 * sin(2.4 * i) + .018 * cos(1.3 * i);
          c.lineTo(r * cos(a), r * sin(a));
        }
        c.closePath(); line(.012, accent, .72);
        c.setLineDash([.38, 1.69]); c.lineDashOffset = -phase * .55;
        line(.019, hue, 1); c.setLineDash([]);
        for (let i = 0; i < n; i += 4) {
          const a = turn * i / n, tip = i % 8 ? .57 : .716;
          const r = .64 + .042 * sin(2.4 * i) + .018 * cos(1.3 * i);
          c.beginPath(); c.moveTo(r * cos(a), r * sin(a));
          c.lineTo(tip * cos(a + .08), tip * sin(a + .08));
          c.lineTo(tip * cos(a + .155), tip * sin(a + .155));
          line(fine, accent, .6 + .35 * cos(phase - a));
        }
        break;
      }
      case "strata": {  // Contour lines crest at different times.
        const n = small ? 64 : 128, bands = small ? 3 : 5;
        for (let j = 0; j < bands; j++) {
          c.beginPath();
          for (let i = 0; i <= n; i++) {
            const a = i * turn / n;
            const r = .595 + .09 * j / (bands - 1) + .022 * sin(4 * a + phase + j * .35) + .011 * cos(7 * a - phase);
            c.lineTo(r * cos(a), r * sin(a));
          }
          line(fine, j % 2 ? accent : hue, .45 + .5 * j / bands);
        }
        break;
      }
      case "monolith": {  // Machined vanes with a polished leading edge.
        const n = small ? 12 : 20;
        c.rotate(-phase * .24);
        for (let i = 0; i < n; i++) {
          const r = .585 + .047 * (.5 + .5 * cos(3 * i * turn / n + phase));
          c.rotate(turn / n);
          c.beginPath(); c.moveTo(r, -.067); c.lineTo(.70, -.022);
          c.lineTo(.693, .111); c.lineTo(r, .048); c.closePath();
          c.fillStyle = hue; c.globalAlpha = .27 + .21 * cos(i * turn / n + phase); c.fill();
          c.beginPath(); c.moveTo(r, -.067); c.lineTo(.70, -.022); line(fine, ink, .87);
        }
        break;
      }
      case "relay": {  // Packets travel between contacts on alternating rails.
        for (let i = 0; i < 8; i++) {
          c.rotate(turn / 8);
          const r = i % 2 ? .595 : .688, end = 1.283 - r;
          c.beginPath(); c.arc(0, 0, r, 0, .51);
          c.arc(0, 0, end, .64, turn / 8);
          line(fine, hue, .6);
          const on = .5 + .5 * cos(phase * 2 - i * turn / 4);
          dot(r, 0, .017 + .013 * on, hue, .42 + .58 * on);
          dot(r, 0, .010, face, 1);
          c.setLineDash([.12, 1.2]); c.lineDashOffset = .12 - .71 * on;
          line(.021, accent, .95); c.setLineDash([]);
        }
        break;
      }
      case "riso": {  // Two passes of offset ink.
        const n = small ? 30 : 54;
        for (let i = 0; i < n; i++) {
          const a = i * turn / n - phase * .18;
          const r = .018 + .013 * sin(3 * a + phase * 2);
          dot(.665 * cos(a) + .012, .665 * sin(a), r + .007, signal, .77);
          dot(.632 * cos(a), .632 * sin(a), r + .007, hue, .9);
        }
        break;
      }
      case "ghost": {  // A fine ink hand with a trailing stroke.
        arc(.645, 0, turn, fine, .38);
        phase *= 1.5;
        arc(.645, phase - .7, .7, .011, .99);
        dot(.645 * cos(phase), .645 * sin(phase), .026, hue, 1);
        break;
      }
      default: {  // Original Yako counter-rotating dial.
        c.setLineDash([.018, .034]); c.lineDashOffset = -rotB * .69;
        arc(.69, 0, turn, 1.5 / R, .55);
        c.setLineDash([]);
        for (let i = 0; i < 4; i++) arc(.61, rotC + i * turn / 4, Math.PI / 5, .014, .8);
      }
    }
    c.restore();
  }

  function draw(now) {
    const t = now / 1000, dt = then ? Math.min(0.1, t - then) : 0; then = t;
    const p = K.st.presence, hue = HUE[p] || HUE.offline, moving = animate(p);
    const spin = moving ? dreamPulse() ? [.28,.33,-.32] : SPIN[p] || SPIN.offline : SPIN.offline;
    const stage=p==="thinking"?K.st.cognition:"";
    const direction=stage==="reconsider"?-1:1;
    rotA += dt * spin[0]*direction;
    rotB += dt * spin[1]; rotC += dt * spin[2];
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, R = Math.max(40, Math.min(W, H) / 2 - 8);
    g2.lineCap = "butt";

    // The mind's sweep.
    if (p === "thinking" && moving && g2.createConicGradient) {
      const sweep = g2.createConicGradient(HOLON.theme === "hadal" ? -rotB : rotA * 1.6, cx, cy);
      sweep.addColorStop(0, rgba(hue, 0)); sweep.addColorStop(0.78, rgba(hue, 0)); sweep.addColorStop(1, rgba(hue, 0.3));
      g2.beginPath(); g2.arc(cx, cy, R * 0.88, 0, Math.PI * 2); g2.arc(cx, cy, R * 0.54, 0, Math.PI * 2, true);
      g2.fillStyle = sweep; g2.fill();
    }

    // Reasoning cues share the existing frame clock and respect still mode.
    if(stage){
      const a=moving?rotA:0;
      const pulse=moving? .5+.5*Math.sin(a*2.6):.6;
      g2.save();
      g2.translate(cx,cy);
      const tracks=stage==="deep"?4:stage==="plan"?3:stage==="reflect"?2:1;
      for(let i=0;i<tracks;i++){
        const path=a*(i%2?-1:1)+i*turn/tracks;
        const r=R*(stage==="reflect"? .55+.03*pulse+i*.045:stage==="reflex"? .56+.11*pulse:.565+i*.045);
        g2.beginPath();
        g2.arc(0,0,r,path,path+(stage==="focus"||stage==="reflect"?turn:stage==="verify"? .36:2.1));
        g2.strokeStyle=rgba(hue,stage==="reflect"? .3+pulse*.45:.78);
        g2.lineWidth=Math.max(1,R*(stage==="reflex"? .019:.007));g2.stroke();
        g2.beginPath();
        g2.arc(r*Math.cos(path),r*Math.sin(path),Math.max(2,R*.014),0,turn);
        g2.fillStyle=hue;g2.fill();
      }
      if(stage==="verify"){
        g2.rotate(a*1.8);
        g2.fillStyle=rgba(hue,.12);g2.fillRect(R*.54,-R*.016,R*.34,R*.032);
        g2.fillStyle=hue;g2.fillRect(R*.54,0,R*.34,Math.max(1,R*.005));
      }
      g2.restore();
    }
    // What the mind is saying, as rings going outward.
    K.ripples = K.ripples.filter((born) => now - born < 1100);
    if (moving) {
      for (const born of K.ripples) {
        const age = (now - born) / 1100;
        stroke(R * (0.54 + 0.42 * age), 0, turn, 1.5, rgba(HUE.speaking, 0.55 * (1 - age)));
      }
      // Read-aloud can keep speaking after the last text token.
      if (p === "speaking" && !K.ripples.length) {
        const age = (-rotB / .9) % 1;
        stroke(R * (.54 + .35 * age), 0, turn, 2, rgba(hue, .5 * Math.sin(Math.PI * age)));
      }
      // One short outward trace on a state change. Never restart it on
      // stream fragments, resize, tab restore or a change of motion settings.
      const progress = (now - changedAt) / 540;
      if (progress >= 0 && progress < 1)
        stroke(R * (.545 + .44 * progress * (2 - progress)), 0, turn, Math.max(1.5, R * .012), rgba(hue, .76 * (1 - progress)));
    }

    // The outer ring: three arcs — or blocks, or hazard stripes.
    const breathe = !moving ? 1 : 0.78 + 0.22 * Math.sin(t * 2.2);
    const thick = R * 0.045 * (p === "hearing" ? 1 + K.level * 2.2 : 1);
    if (p === "asking") {
      const lit = moving ? .82 + .18 * Math.sin(t * 2) : 1;
      for (let i = 0; i < 18; i++) {
        const a = i * turn / 18;
        stroke(R * .8, a, a + turn / 36, R * .07, rgba(i % 2 ? HUE.thinking : hue, lit));
      }
    } else if (p === "acting") {
      // Direction of the current step travels outward to the device rim.
      const progress=moving?(t*1.55)%1:.65;
      for(let i=0;i<3;i++){
        const angle=rotA+i*turn/3;
        stroke(R*(.59+.35*progress),angle,angle+.13,Math.max(2,R*.025),rgba(hue,1-.65*progress));
      }
      const head = moving ? Math.floor(t * 7) % 12 : 0;
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 - Math.PI / 2, behind = (head - i + 12) % 12;
        stroke(R * 0.8, a + 0.05, a + Math.PI / 6 - 0.05, R * 0.05, rgba(hue, behind < 5 ? 1 - behind * 0.19 : 0.14), behind === 0 ? 16 : 0);
      }
    } else {
      if (p === "offline") g2.setLineDash([R * 0.03, R * 0.03]);
      for (let i = 0; i < 3; i++) {
        const a = rotA + (i * Math.PI * 2) / 3;
        stroke(R * 0.8, a, a + Math.PI * 0.56, thick, rgba(hue, p === "offline" ? 0.5 : breathe), p === "offline" ? 0 : 9);
        if (p !== "offline") stroke(R * .8 - thick * .38, a, a + Math.PI * .56, thick * .13, "rgba(232,255,255,.60)");
      }
      g2.setLineDash([]);
    }

    innerDial(R, hue, -rotB);
    stroke(R * 0.53, 0, Math.PI * 2, 1, rgba(hue, 0.3));

    // Your voice, while the talk key is down: the microphone's own signal.
    if (scope && wave) {
      scope.getByteTimeDomainData(wave);
      let sum = 0;
      g2.beginPath();
      for (let i = 0; i <= wave.length; i++) {
        const v = (wave[i % wave.length] - 128) / 128, a = (i / wave.length) * Math.PI * 2 - Math.PI / 2;
        const r = R * (0.565 + v * 0.16);
        sum += v * v;
        if (i) g2.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); else g2.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g2.lineWidth = 2; g2.strokeStyle = HUE.hearing; g2.shadowColor = HUE.hearing; g2.shadowBlur = 12; g2.stroke(); g2.shadowBlur = 0;
      const level = Math.min(1, Math.sqrt(sum / wave.length) * 3.2);
      setLevel(level > K.level ? level : K.level * 0.9 + level * 0.1);
    }

    // Four marks at the compass points.
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 - Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a), r1 = R * 0.975, r2 = R * 0.9, w = 5;
      g2.beginPath();
      g2.moveTo(cx + ca * r2, cy + sa * r2);
      g2.lineTo(cx + ca * r1 - sa * w, cy + sa * r1 + ca * w);
      g2.lineTo(cx + ca * r1 + sa * w, cy + sa * r1 - ca * w);
      g2.closePath(); g2.fillStyle = hue; g2.fill();
    }
  }
  // Keep the optical assembly on a separate, static plane. Only the
  // illuminated segments and the live waveform need animation.
  function bezel(hue) {
    const cx = W / 2, cy = H / 2, R = Math.max(40, Math.min(W, H) / 2 - 8);
    const dial = plate.getContext("2d");
    dial.setTransform(dpr, 0, 0, dpr, 0, 0);
    dial.clearRect(0, 0, W, H);
    // The frame: brackets at the corners of the stage.
    dial.strokeStyle = FAINT; dial.lineWidth = 1; dial.beginPath();
    const k = 14;
    for (const [x, y, sx, sy] of [[1, 1, 1, 1], [W - 1, 1, -1, 1], [1, H - 1, 1, -1], [W - 1, H - 1, -1, -1]]) {
      dial.moveTo(x + sx * k, y); dial.lineTo(x, y); dial.lineTo(x, y + sy * k);
    }
    dial.stroke();

    dial.save();
    dial.translate(cx, cy);
    dial.scale(R, R);
    const tau = Math.PI * 2;
    function disc(r, fill) {
      dial.beginPath(); dial.arc(0, 0, r, 0, tau); dial.fillStyle = fill; dial.fill();
    }
    function rail(r, width, colour) {
      dial.beginPath(); dial.arc(0, 0, r, 0, tau);
      dial.lineWidth = width; dial.strokeStyle = colour; dial.stroke();
    }
    function shade(gradient, stops) {
      stops.forEach(pair => gradient.addColorStop(pair[0], pair[1]));
      return gradient;
    }
    const metal = shade(dial.createLinearGradient(-.53, -.86, .53, .86),
      [[0, HUE.offline], [.13, edge], [.39, face], [.51, HUE.offline], [.74, face], [1, edge]]);
    const glass = shade(dial.createRadialGradient(-.18, -.29, 0, 0, 0, .54),
      [[0, rgba(hue, .13)], [.48, rgba(hue, .02)], [.86, rgba(background, .42)], [1, rgba(hue, .15)]]);
    disc(1, metal); disc(.991, face); disc(.887, metal); disc(.875, background);
    disc(.86, shade(dial.createRadialGradient(0, 0, .53, 0, 0, .86),
      [[0, background], [.53, face], [.77, background], [1, rgba(hue, .11)]]));
    rail(.858, .004, rgba(hue, .38)); rail(.80, .066, background); rail(.80, .046, rgba(hue, .13));
    rail(.745, .009, metal); rail(.728, .003, rgba(hue, .27));
    rail(.553, .014, metal); disc(.535, face); disc(.535, glass);
    dial.beginPath(); dial.arc(0, 0, .526, Math.PI * 1.07, Math.PI * 1.80);
    dial.quadraticCurveTo(-.16, -.6, -.513, -.115);
    dial.fillStyle = rgba(ink, .07); dial.fill();
    for (let band = 0; band < 3; band++) {
      const r0 = [.955, .935, .90][band];
      dial.beginPath();
      for (let i = 0; i < 120; i++) {
        if ((i % 10 === 0 ? 2 : i % 5 === 0 ? 1 : 0) !== band) continue;
        const a = i * Math.PI / 60, x = Math.cos(a), y = Math.sin(a);
        const start = band === 2 && R > 150 && i % 30 ? .945 : r0;
        dial.moveTo(x * start, y * start); dial.lineTo(x * .975, y * .975);
      }
      dial.lineWidth = (band === 2 ? 1.7 : 1) / R;
      dial.strokeStyle = band === 2 ? hue : band === 1 ? rgba(hue, .6) : edge;
      dial.stroke();
    }
    if (R > 150) {
      dial.font = "bold " + Math.max(.031, 8 / R) + "px monospace";
      dial.textAlign = "center"; dial.textBaseline = "middle"; dial.fillStyle = HUE.offline;
      for (let i = 0; i < 12; i++) {
        dial.rotate(Math.PI / 6);
        if (i % 3 !== 2) dial.fillText(String((i + 1) * 30).padStart(3, "0"), 0, -.91);
      }
    }
    dial.restore();
  }
  function visible() {
    return W > 1 && H > 1 && !document.hidden && !document.body.classList.contains("idle");
  }
  function syncDial(force) {
    const p = K.st.presence;
    if (!force && dialState === p && dialPhase===K.st.cognition) return;
    dialPhase=K.st.cognition;
    clearTimeout(timer); cancelAnimationFrame(frame);
    const now = performance.now();
    changedAt = !force && dialState && dialState !== "offline" ? now : -Infinity;
    if (!animate(p) || p !== "speaking") K.ripples.length = 0;
    dialState = "";
    if (!visible()) return;
    dialState = p;
    then = 0;
    bezel(HUE[p] || HUE.offline);
    draw(now);
    if (!animate(p)) return;
    const delay = p === "listening" ? 66 : p === "asking" ? 100 : 24;
    function advance(now) {
      if (!visible()) return;
      draw(now);
      timer = setTimeout(() => { frame = requestAnimationFrame(advance); }, delay);
    }
    timer = setTimeout(() => { frame = requestAnimationFrame(advance); }, delay);
  }
  if (window.ResizeObserver) new ResizeObserver(fit).observe(ring); else window.addEventListener("resize", fit);
  if (document.fonts) document.fonts.ready.then(fitCaption);
  const resumeDial = () => syncDial(true);
  document.addEventListener("visibilitychange", resumeDial);
  document.addEventListener("holon:idle", resumeDial);
  still.addEventListener("change", resumeDial);
  fit(); paint();
  identify();                   // show the identity even when the link is down
})();
