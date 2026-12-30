// Installed only by the desktop server, after either theme has arranged the page.
;(() => {
  const node = (tag, id, text) => Object.assign(el(tag, "", text), {id});
  function button(id, text, fn) {
    return Object.assign(node("button", id, text), {type:"button", onclick:fn});
  }
  const desk = node("div", "desk"), review = node("aside", "review");
  review.setAttribute("aria-live", "polite");
  const host = node("span", "hostState"), work = node("dialog", "work");
  const stop = button("stop", "Stop", stopTurn);
  stop.title = "Discard speech and request cancellation · Esc twice";
  const open = button("openWork", "Work", () => { refresh(); work.showModal(); });
  const capabilities = node("p", "capabilities"), routes = node("p", "routes");
  work.setAttribute("aria-labelledby", "workTitle");
  work.addEventListener("close", () => { work.scrollTop = 0; });
  const toolbar = node("div","workBar");
  toolbar.append(node("h2","workTitle","Desktop"), button("dismiss","Close",() => work.close()));
  const routing = node("div","routing");
  routing.append(capabilities,routes);
  work.append(toolbar,routing);
  document.body.appendChild(work);
  desk.append(open, host, stop);
  $("f").before(review, desk);
  let status = {}, poll = 0;
  function render() {
    stop.disabled = !(S.busy || S.asks.size || V.held || V.state !== "idle");
    if (S.asks.size && work.open) work.close();
    const d = status, missing = [], p = d.permissions || {};
    if (p.accessibility === false) missing.push("Accessibility for app control");
    if (p.screenRecording === false) missing.push("Screen Recording");
    const label = !S.link || !d.where ? "Desktop unknown" :
      d.where === "none" || d.bridge?.connected === false && d.where === "host" ?
        d.bridge?.configured ? "Host helper disconnected" : "Container only" :
      (d.label || d.os || d.where) + " · " + (missing.length ? "needs " + missing.join(" and ") :
        d.computer === "elements" ? "element tools" : d.computer === "pixels" ? "pixel tools" : "no control reported");
    window.holon.desktopReady=!!(S.link && (d.computer==="elements"||d.computer==="pixels") &&
      d.where!=="none" && !(d.bridge && d.bridge.connected===false && d.where==="host") && p.accessibility!==false);
    host.textContent = host.title = label;
    capabilities.textContent = label + (S.link && d.reason ? " · " + d.reason : "");
    const id = window.holon.identity || {}, mind = id.live || id.mind || {};
    let dest = mind.provider || "destination unknown";
    try { dest = new URL(mind.url).origin; } catch {}
    routes.textContent = "Text → PRE → " + dest + " · Audio → " + HOLON.audio;
  }
  async function refresh() {
    const seq = ++poll;
    let next = {};
    try { next = await (await fetch("/desktop")).json(); } catch {}
    if (seq === poll) { status = next; render(); }
  }
  let online = false;
  document.addEventListener("holon:paint", () => {
    if (online !== S.link) {
      online = S.link; status = {}; ++poll;
      if (online) refresh();
    }
    render();
  });
  document.addEventListener("holon:event", ({detail:m}) => {
    if (m.type === "desktop_status") { ++poll; status = m; render(); }
  });
  setInterval(() => { if (S.link && !document.hidden) refresh(); }, 30000);
  render();

  const panelStop = button("panic", "Stop", stopTurn);
  toolbar.append(panelStop);
  function section(title, expanded = false) {
    const block = el("details");
    block.open = expanded;
    block.append(el("summary", "", title));
    work.appendChild(block);
    return block;
  }
  function option(parent, id, text, change) {
    const wrap = el("label"), check = node("input", id);
    check.type = "checkbox";
    check.onchange = () => change(check.checked);
    wrap.append(check, " " + text);
    parent.append(wrap);
    return check;
  }
  let start = 0, marks = [], observed = 0, version = 0, last = "", tools = new Map();
  const view = section("Last observation", true), caption = node("p", "observed"), frame = node("canvas", "evidence");
  const trace = node("div", "timings");
  trace.className = "trace";
  const enabled = option(view, "showEvidence", "Show PRE images while this page is open", clearFrame);
  view.append(caption, frame);
  const metrics = section("Response times · this device");
  metrics.append(trace);
  function mark(label, since) {
    if (!since) return;
    marks.push(label + "  " + Math.round(performance.now() - since) + " ms");
    trace.textContent = (marks = marks.slice(-12)).join("\n");
  }
  function clearFrame() {
    ++version;
    open.textContent = "Work";
    frame.width = frame.height = observed = 0;
    frame.hidden = true;
    caption.textContent = enabled.checked ? "Waiting for a PRE image. Viewing here does not request capture." : "";
  }
  function age() {
    if (!observed) return;
    const s = Math.floor((performance.now() - observed) / 1000);
    caption.textContent = last + " · received " + s + "s ago" + (s >= 10 ? " · stale" : "");
  }
  clearFrame();
  setInterval(age, 1000);
  function raster(value) {
    if (typeof value !== "string" || value.length > 8 * 1024 * 1024) throw Error();
    const data = Uint8Array.from(atob(value.replace(/^data:image\/(?:jpeg|png);base64,/, "")), c => c.charCodeAt(0));
    const b = new DataView(data.buffer);
    let w, h, type;
    if (b.getUint32(0) === 0x89504e47 && b.getUint32(4) === 0x0d0a1a0a && b.getUint32(12) === 0x49484452) {
      type = "image/png"; w = b.getUint32(16); h = b.getUint32(20);
    } else if (b.getUint16(0) === 0xffd8) {
      type = "image/jpeg";
      for (let i = 2; i < b.byteLength && b.getUint8(i) === 255;) {
        const tag = b.getUint8(i+1), len = b.getUint16(i+2);
        if (len < 2 || tag === 218) break;
        if ([192,193,194].includes(tag)) { h = b.getUint16(i+5); w = b.getUint16(i+7); break; }
        i += len + 2;
      }
    }
    if (!w || !h || Math.max(w,h) > 8192 || w*h > 12000000) throw Error();
    return new Blob([data], {type});
  }
  async function observe(m) {
    if (document.hidden || !enabled.checked || !S.busy || !["browser","computer","screenshot"].includes(m.tool)) return;
    clearFrame();
    const seq = version, t = performance.now();
    try {
      const image = await createImageBitmap(raster(m.screenshot));
      if (seq !== version) { image.close(); return; }
      frame.width = image.width; frame.height = image.height;
      const c = frame.getContext("2d");
      c.drawImage(image, 0, 0); image.close();
      const region = m.highlight, point = m.point;
      c.strokeStyle = "#ff365a"; c.lineWidth = Math.max(3,frame.width/300);
      if (Array.isArray(region) && region.length === 4 && region.every(Number.isFinite)) c.strokeRect(...region);
      else if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)) {
        c.beginPath(); c.arc(...point, c.lineWidth*4, 0, Math.PI*2); c.stroke();
      }
      const location = m.tool === "browser" ? "PRE browser" : status.where === "host" ? "Host" : "PRE desktop";
      last = [location, m.app, m.action, m.id, m.forModel === true ? "model image" : m.forModel === false ? "preview" : "routing unknown"].filter(Boolean).join(" · ");
      frame.setAttribute("aria-label", last);
      frame.hidden = false; open.textContent = "View"; observed = t; age(); mark("Decode", t);
    } catch { if (seq === version) caption.textContent = "Unsupported image · see tool text in the conversation."; }
  }
  let first = false, released = 0;
  document.addEventListener("holon:turn", () => {
    clearFrame(); start = performance.now(); first = true; marks = []; tools.clear(); trace.textContent = "";
  });
  document.addEventListener("holon:mic", ({detail}) => {
    released = detail.stream ? 0 : performance.now();
  });
  document.addEventListener("holon:transcript", () => mark("Release to final", released));
  document.addEventListener("holon:event", ({detail:m}) => {
    if (m.type === "browser_screenshot") observe(m);
    if (m.type === "image_generated") meta("PRE saved an image · " + clip(m.prompt || "artifact", 120));
    if (first && ["token","tool_call"].includes(m.type)) { first = false; mark("First response", start); }
    if (m.type === "tool_call") tools.set(m.id, {name:m.name, time:performance.now()});
    if (m.type === "tool_result" && tools.has(m.id)) {
      const entry = tools.get(m.id);
      mark(entry.name, entry.time); tools.delete(m.id);
    }
    if (["done","error"].includes(m.type)) { mark("Turn", start); clearFrame(); }
  });
  for (const name of ["stop","session","disconnect"]) document.addEventListener("holon:" + name, clearFrame);

  // Local fixture. The model never sees this data or controls the buttons.
  const practice = section("Practice · battery use per trip");
  const graph = node("canvas", "practice"), hint = node("p", "helpStep"), type = node("select", "demoType");
  const trips = Object.freeze([8,5,9,4,7,5,6,8]);
  graph.width = 480; graph.height = 142;
  type.setAttribute("aria-label", "Chart type");
  for (const name of ["Line", "Column"]) type.add(new Option(name, name));
  let chart = "Line", before = null, proposal = null;
  function draw(kind) {
    const c = graph.getContext("2d");
    c.fillStyle = "#12192a"; c.fillRect(0,0,480,142);
    c.beginPath(); c.strokeStyle = c.fillStyle = "#5aedd1"; c.lineWidth = 3; c.font = "14px system-ui";
    trips.forEach((v,i) => {
      const x = 30 + i*60, y = 120-v*10;
      if (kind === "Column") c.fillRect(x-14,y,28,v*10);
      else c.lineTo(x,y);
      c.fillText(v,x-4,y-9);
    });
    c.stroke();
    graph.setAttribute("aria-label", kind + " chart · " + trips.join(", ") + " Wh");
  }
  function resetDemo(message) {
    proposal = null; apply.disabled = true; undo.disabled = !before;
    type.classList.remove("marked"); hint.textContent = message; draw(chart);
  }
  const preview = button("demoPreview", "Preview", () => {
    if (type.value === chart) return resetDemo("Choose a different chart type.");
    proposal = type.value; apply.disabled = false;
    hint.textContent = "Simulation · " + chart + " → " + proposal + " · 8 values unchanged";
    draw(proposal);
  });
  const apply = button("demoApply", "Apply once", () => {
    if (!proposal || proposal !== type.value) return;
    before = chart; chart = proposal;
    resetDemo("Verified · " + chart + " · 8 values unchanged");
  });
  const undo = button("demoUndo", "Restore", () => {
    if (!before) return;
    type.value = chart = before; before = null; resetDemo("Restored " + chart);
  });
  type.onchange = () => resetDemo("Preview the new chart before applying.");
  practice.append(el("p","","Local simulation · Change Line to Column. Values are in Wh."), graph, hint,
    button("demoShow","Show me", () => {
      resetDemo("Chart type → Column → Preview"); type.classList.add("marked"); type.focus();
    }), type, preview, apply, undo);
  resetDemo("No files will change.");
  document.addEventListener("holon:stop", () => resetDemo("Stopped · preview discarded"));

  // Protocol negotiation is explicit. A restricted job must never be sent
  // through the older unrestricted message handler after a reconnect.
  let supported = false, interrupted = "";
  const mode = node("select", "jobMode"), protocol = node("p", "protocol");
  mode.setAttribute("aria-label", "Tool policy");
  mode.add(new Option("PRE · normal tools", "pre"));
  mode.add(new Option("Show me · text only", "guide"));
  mode.add(new Option("Step · review each PRE tool", "step"));
  const controls = node("div","controls");
  controls.append(mode,protocol);
  controls.append(el("p","","Camera · Ask a vision model to look around. You can open a live preview, retake a photo or decline. Only Send photo shares a still with the model."));
  work.insertBefore(controls,view);
  const boundary = section("Data and permissions");
  boundary.append(el("p","","PRE can retain history and screenshots. Its tools can reach external services. Some approvals cover a category for the turn. The image switch controls this view. Explicit screenshots may still go to the model."));
  const policy = node("span", "policy");
  desk.insertBefore(policy, host);
  function policies() {
    mode.disabled = S.busy;
    S.mode = mode.value;
    policy.textContent = {guide:"Guide", step:"Step", pre:"PRE"}[S.mode];
    protocol.textContent = !supported ? "Original PRE chat only. Restricted modes require the Holon protocol." :
      S.mode === "guide" ? "One text question, no tools or prior messages. PRE logs the exchange." :
      S.mode === "step" ? "Review each top-level tool. A command or workflow can have multiple effects." :
      "Uses PRE permissions. Controls can affect your entire desktop.";
  }
  mode.onchange = policies;
  policies();
  window.holon.canSubmit = text => {
    if (!S.link) { note("Link down · Work offers local drafts", "warn"); return false; }
    if (!supported && S.mode !== "pre") { meta("Restricted mode unavailable · draft kept", "warn"); return false; }
    if (S.busy && S.mode === "guide") { meta("Stop the current question before revising it."); return false; }
    return true;
  };
  document.addEventListener("holon:turn", () => {
    S.preview = enabled.checked;
    S.job = supported ? Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("") : undefined;
    policies();
  });
  document.addEventListener("holon:disconnect", () => {
    if (S.job) interrupted = S.job;
    S.job = undefined; supported = false; policies();
  });
  document.addEventListener("holon:event", ({detail:m}) => {
    if (m.type === "holon_capabilities" && m.version === 1) {
      supported = true; policies();
      if (interrupted) ws.send(JSON.stringify({type:"holon_status",id:interrupted}));
    }
    if (m.type === "holon_receipt" && m.id === interrupted) {
      meta("Interrupted job · " + m.state + " · inspect effects before retrying.", "warn");
      interrupted = "";
    } else if (m.type === "holon_receipt" && m.state === "revoked") meta("PRE revoked · in-flight effects unknown");
    if (m.type === "holon_note") meta(m.text);
    if (m.type === "done" || m.type === "error") { S.job = undefined; policies(); }
  });
  setInterval(() => {
    if (S.link && S.job && ws.readyState === 1) ws.send(JSON.stringify({type:"holon_heartbeat",job:S.job}));
  }, 4000);

  // A second capture path produces tentative text only. Keep at most six
  // seconds of mono PCM, one request in flight and no audio after release.
  const voice = section("Voice · push to talk");
  const message = node("div","voiceStatus");
  message.setAttribute("role","status");
  message.hidden = true;
  desk.before(message);
  // Only the local Mac app offers this handler. No second microphone opens
  // for previews. A take owns its replies even when release beats permission.
  const mac = window.webkit?.messageHandlers?.holonMicrophone;
  let browserMic;
  if (mac) {
    browserMic = option(voice, "browserMic", "Use the browser recorder instead of the Mac microphone", checked => {
      try { localStorage.setItem("holon.browserMic", checked ? "1" : "0"); } catch {}
      recorderOptions();
    });
    try { browserMic.checked = localStorage.getItem("holon.browserMic") === "1"; } catch {}
    voice.append(el("p", "", "Holon uses the input selected in System Settings → Sound → Input. Tentative words use a local recognizer."));
    const meter = node("meter", "macLevel");
    meter.setAttribute("aria-label", "Mac microphone level");
    const post = (take, op) => mac.postMessage({op, id:take.macID});
    let active, poll;
    function hideLevel() {
      clearTimeout(poll);
      if (meter.isConnected) report();
    }
    async function preview(take) {
      const start=performance.now();
      if(active!==take || rolling.disabled || (!rolling.checked&&!take.live) || take.previewing || start<(take.nextPreview||V.t0+1250))return;
      take.previewing=new AbortController();
      try{
        const encoded=await post(take,"preview");
        if(active!==take||!encoded)return;
        const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
        const pcm=Float32Array.from(new Int16Array(bytes.buffer),v=>v/32768);
        const res=await fetch("/transcribe",{method:"POST",signal:take.previewing.signal,
          headers:{"Content-Type":"audio/wav","X-Holon-Preview":"1"},body:pcmWav(pcm,16000)});
        const data=await res.json();
        if(active!==take||!data.text)return;
        const prefix=data.text.trim().split(/\s+/).slice(0,-1).join(" ");
        if(prefix){partial.textContent="Tentative · "+prefix+" …";tell("partial",{text:prefix});}
      }catch(e){take.nextPreview=Infinity;}
      finally{take.previewing=null;take.nextPreview=take.nextPreview===Infinity?Infinity:start+Math.max(2000,(performance.now()-start)*3);}
    }
    async function level(take) {
      try {
        const peak = await post(take, "level");
        if (active !== take) return;
        meter.value = Math.min(1, Math.sqrt(peak * 2));
        tell("level", meter.value);
        preview(take);
        if (!meter.isConnected) {
          report("Mac microphone ");
          message.append(meter);
        }
        poll = setTimeout(() => level(take), 100);
      } catch (err) {
        if (active === take) { discardSpeech(); micWarning(err.message); }
      }
    }
    window.holon.systemMic = {
      enabled: () => !browserMic.checked,
      async start(take) {
        active = take;
        take.macID = crypto.getRandomValues(new Uint32Array(4)).join("-");
        V.state = "arming"; paint();
        try {
          await post(take, "start");
          if (active !== take || speech !== take) return;
          V.t0 = performance.now(); V.state = "recording";
          V.cap = setTimeout(() => letGo(false), TALK_MAX);
          note(""); paint(); level(take);
        } catch (err) {
          if (active !== take) return;
          active = null;
          discardSpeech();
          micWarning(err.message || "Mac microphone unavailable. Check Sound → Input.");
        }
      },
      stop(discard) {
        if (!active) return false;
        const take = active;
        active = null;
        if(take.previewing)take.previewing.abort();partial.textContent="";
        hideLevel();
        const opened = V.state === "recording";
        if (discard || !opened || performance.now() - V.t0 < TALK_MIN) {
          post(take, "cancel").catch(() => {});
          V.state = "idle";
          if (!discard) micWarning(opened ? "Hold the microphone while speaking, then release to finish."
            : "Microphone still opening. After granting access, hold again until you see “hearing”.");
          paint();
          return true;
        }
        V.state = "transcribing"; paint();
        tell("mic", {stream:null});
        finishSpeech(take, async () => {
          const encoded = await post(take, "stop");
          if (speech !== take) return;
          const data = atob(encoded), bytes = new Uint8Array(data.length);
          for (let i=0; i<data.length; i++) bytes[i] = data.charCodeAt(i);
          const pcm = Float32Array.from(new Int16Array(bytes.buffer), v => v / 32768);
          return speechWav(pcm, 16000, "No signal from the Mac microphone. Check the input level in System Settings → Sound → Input.");
        });
        return true;
      }
    };
  }
  const raw = option(voice, "rawMic", "Use unprocessed microphone input on this device", () => {
    try { localStorage.setItem("holon.rawMic",raw.checked ? "1" : "0"); } catch {}
  });
  try { raw.checked = localStorage.getItem("holon.rawMic") === "1"; } catch {}
  const rawHelp = el("p","", "If recordings sound muted, enable unprocessed input and try again. Use headphones to avoid echoes.");
  voice.append(rawHelp);
  let pendingVoice = false;
  function report(text = "") {
    message.textContent = text;
    message.hidden = !text;
  }
  document.addEventListener("holon:voiceStatus", ({detail}) => {
    pendingVoice = !!detail.sending;
    report(detail.text);
  });
  document.addEventListener("holon:event", ({detail:m}) => {
    if (!pendingVoice) return;
    if (m.type === "holon_receipt" && m.state === "running") report("Voice prompt received · waiting for the agent");
    if (["token","tool_call","done","error"].includes(m.type)) {
      if (m.type === "done" && !m.aborted) report("The agent finished without a reply. Check the model in Connections.");
      else report();
      pendingVoice = false;
    }
  });
  document.addEventListener("holon:disconnect", () => {
    if (pendingVoice) report("Connection lost · check the conversation before trying again.");
    pendingVoice = false;
  });
  for (const name of ["session","stop","turn"]) document.addEventListener("holon:"+name,() => { pendingVoice = false; report(); });
  box.addEventListener("input",() => { if (!pendingVoice) report(); });
  const partial = node("output","partial");
  partial.setAttribute("aria-live","polite");
  desk.before(partial);
  const rolling = option(voice, "partials", "Tentative words while held · local recognizer only", () => {});
  function recorderOptions() {
    const native = !!mac && !browserMic.checked;
    raw.disabled = rawHelp.hidden = native;
    rolling.disabled = !["voice","localhost","127.0.0.1"].includes(HOLON.audio) || (!native && !window.AudioContext);
  }
  recorderOptions();
  const latch = button("latch", "Start dictation · draft only", () => {
    if (V.held || V.state !== "idle") return;
    work.close(); V.held = "latch"; talkStart();
  });
  const finish = button("finish", "Finish", () => letGo(false));
  desk.insertBefore(finish, stop); finish.hidden = true;
  voice.append(latch);
  document.addEventListener("holon:paint", () => { finish.hidden = V.held !== "latch"; });
  const read = button("readLocal", "Read last reply locally", () => {
    const synth = window.speechSynthesis;
    const local = synth?.getVoices().find(v => v.localService && v.lang.startsWith(navigator.language.slice(0,2)));
    const reply = [...log.querySelectorAll(".turn:not(.you)")].pop();
    // The deck's own voice when it has one; this system's otherwise.
    if (reply && window.holon.say && window.holon.say(replySource.get(reply) || reply.innerText)) { work.close(); return; }
    if (!local || !reply) { read.textContent = "Local voice or reply unavailable"; return; }
    const line = new SpeechSynthesisUtterance(reply.innerText.slice(0,1200));
    line.voice = local;
    synth.cancel(); synth.speak(line);
  });
  voice.append(read);
  document.addEventListener("holon:stop", () => window.speechSynthesis?.cancel());
  let closePartial;
  document.addEventListener("holon:mic", ({detail:{stream}}) => {
    if (closePartial) closePartial();
    if (!stream || (!rolling.checked && !(speech&&speech.live)) || rolling.disabled) return;
    const ac = new AudioContext({sampleRate:16000});
    const source = ac.createMediaStreamSource(stream), sink = ac.createScriptProcessor(4096,1,1);
    let buffer = [], busy = false, last = performance.now(), interval = 1200;
    const controller = new AbortController();
    closePartial = () => {
      closePartial = null; controller.abort(); sink.onaudioprocess = null;
      source.disconnect(); sink.disconnect(); ac.close(); buffer = []; partial.textContent = "";
    };
    sink.onaudioprocess = async e => {
      buffer.push(e.inputBuffer.getChannelData(0).slice());
      if (buffer.length > 23) buffer.shift();
      if (busy || performance.now() - last < interval) return;
      last = performance.now(); busy = true;
      const data = new Float32Array(buffer.length * 4096);
      buffer.forEach((part,i) => data.set(part,i*4096));
      try {
        const res = await fetch("/transcribe", {method:"POST", signal:controller.signal,
          headers:{"Content-Type":"audio/wav","X-Holon-Preview":"1"},body:pcmWav(data,ac.sampleRate)});
        const d = await res.json();
        if (!controller.signal.aborted && d.text) {
          // The end of a window often cuts a word in half. Only expose
          // words with a following token. The final pass has the full audio.
          const prefix = d.text.trim().split(/\s+/).slice(0,-1).join(" ");
          partial.textContent = "Tentative · " + (prefix ? prefix + " " : "") + "…";
          if(prefix) tell("partial",{text:prefix});
          mark("Partial",last);
        }
        // Back off aggressively when the recognizer needs longer than
        // the first audio segment. Keep the final request out of its queue.
        interval = Math.max(2400, (performance.now()-last)*3);
      } catch { interval = 6000; }
      busy = false;
    };
    source.connect(sink); sink.connect(ac.destination);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { discardSpeech(); clearFrame(); window.speechSynthesis?.cancel(); }
  });
  window.addEventListener("pagehide", () => { discardSpeech(); clearFrame(); });

  const offline = section("Local drafts and reflex");
  const drafts = node("div","drafts"), reply = node("p","reflexReply"), summary = node("textarea","catchup");
  reply.setAttribute("role","status");
  summary.placeholder = "Select a saved draft to edit before returning it to the composer.";
  summary.setAttribute("aria-label","Review draft");
  const key = () => "holon.drafts." + talkingIn;
  let request;
  function saved() {
    try {
      const items = JSON.parse(localStorage.getItem(key()) || "[]");
      return Array.isArray(items) ? items.filter(v => typeof v === "string") : [];
    } catch { return []; }
  }
  function keep(items) {
    try { localStorage.setItem(key(),JSON.stringify(items)); showDrafts(); return true; }
    catch { reply.textContent = "Storage unavailable. Copy the text before closing."; return false; }
  }
  function showDrafts() {
    drafts.replaceChildren();
    saved().forEach((text,i) => {
      const row = el("div");
      row.append(button("draft"+i, clip(text,48), () => { summary.value = text; }),
        button("remove"+i,"Delete", () => keep(saved().filter((_,j) => j !== i))));
      drafts.append(row);
    });
  }
  const askLocal = button("askReflex","Ask reflex", async () => {
    const text = box.value.trim();
    if (!text) { reply.textContent = "Type in the composer first."; return; }
    request?.abort();
    const current = request = new AbortController();
    reply.textContent = "Asking the local model…";
    try {
      const response = await fetch("/reflex",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({text}),signal:current.signal});
      const d = await response.json();
      if (!current.signal.aborted) reply.textContent = d.error || "Reflex · "+d.model+" · "+d.text;
    } catch { if (!current.signal.aborted) reply.textContent = "Reflex unavailable. Draft unchanged."; }
  });
  askLocal.disabled = !HOLON.reflex;
  offline.append(el("p","",HOLON.reflex ? "Only composer text → "+HOLON.reflex+" · no tools." : "No local reflex configured."),
    askLocal,button("defer","Save composer on this device", () => {
      const text = box.value.trim(), items = saved();
      if (!text || items.includes(text)) return;
      if (items.length >= 40) { reply.textContent = "Delete an old draft first."; return; }
      if (keep([...items,text])) reply.textContent = "Saved here. Reconnecting will send nothing.";
    }), reply, drafts, summary, button("restoreDraft","Put in empty composer", () => {
      if (box.value.trim()) { reply.textContent = "Keep or clear your current draft first."; return; }
      discardSpeech(); box.value = summary.value; grow(); work.close(); box.focus();
    }));
  function closeReflex() { request?.abort(); reply.textContent = ""; }
  document.addEventListener("holon:stop",closeReflex);
  document.addEventListener("holon:session", () => { closeReflex(); summary.value = ""; showDrafts(); });
  window.addEventListener("storage",showDrafts);
  showDrafts();
})();
