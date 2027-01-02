// Android only. This script is injected by Deck.page after the optional theme.
(function () {
  const api = window.holon, panel = el("section"), review = el("div");
  const bar = el("div"), line = el("div");
  bar.id = "mobile-tools"; line.id = "mobile-status"; review.id = "review";
  line.setAttribute("role","status");
  const form = $("f");
  form.parentNode.insertBefore(line,form);
  form.parentNode.insertBefore(bar,form);
  panel.id = "mobile-work"; panel.hidden = true;
  panel.setAttribute("role","dialog"); panel.setAttribute("aria-label","Work");
  panel.innerHTML = '<div><div class="mHead"><h2>Work</h2><button id="mClose">Back</button></div><div id="mBody"></div></div>';
  document.body.append(review,panel);
  const body = $("mBody");
  let origin = null, policies = [], mode = "pre", measured = null;
  const status = text => { line.textContent = text; };
  const native = (action,extra) => {
    if (!WINDOW) { status("Open in Holon for Android to use device features."); return; }
    WINDOW.postMessage(Object.assign({do:action},extra || {}));
  };
  const button = (parent,label,action,cls) => {
    const b = el("button",cls || "",label); b.type = "button"; b.onclick = action; parent.appendChild(b); return b;
  };

  // Both Yako layouts put the mic above chat on phones. Fold the ring around
  // the same push-to-talk button, without replacing a live recording target.
  if (document.body.dataset.theme === "yako") {
    const deck = $("yk"), layout = matchMedia("(max-width:62rem) and (min-height:30.01rem)");
    const toggle = button(deck.querySelector(".yk-comm .yk-head"), "Expand", () => resize(!reading()));
    toggle.id = "yk-reading";
    toggle.setAttribute("aria-controls","log");
    toggle.setAttribute("aria-label","Expand chat");
    toggle.setAttribute("aria-pressed","false");
    const reading = () => deck.classList.contains("yk-reading");
    const visible = () => layout.matches && log.clientHeight && !document.body.classList.contains("typing");
    function resize(on) {
      if (on === reading() || V.held || V.state === "recording" || V.state === "arming") return false;
      const top = log.scrollTop, y = log.getBoundingClientRect().top;
      const latest = log.scrollHeight - log.clientHeight - top <= 2;
      deck.classList.toggle("yk-reading",on);
      toggle.textContent = on ? "Full mic" : "Expand";
      toggle.setAttribute("aria-label",on ? "Restore full microphone" : "Expand chat");
      toggle.setAttribute("aria-pressed",String(on));
      // Keep the same line under the reader's finger, or stay at the latest reply.
      log.scrollTop = latest ? log.scrollHeight : top > 0 ? top + log.getBoundingClientRect().top - y : 0;
      return true;
    }
    // Make room for a requested inline player on short screens. Preserve a
    // reading layout chosen by the person when the player closes.
    api.fitPlayer = () => {
      if (visible() && log.clientHeight < 370 && resize(true)) return () => resize(false);
    };
    // Only deliberate vertical gestures count. Appending turns, restoring a
    // session and horizontal pans inside code blocks also produce scroll events.
    let start = null;
    const canRead = () => !reading() && visible() && !S.asks.size && log.scrollHeight > log.clientHeight + 2;
    log.addEventListener("touchstart",e => {
      start = e.touches.length === 1 && canRead() ? e.touches[0] : null;
    },{passive:true});
    log.addEventListener("touchmove",e => {
      if (!start || e.touches.length !== 1) { start = null; return; }
      const dx = e.touches[0].clientX - start.clientX, dy = e.touches[0].clientY - start.clientY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
      start = null;
      if (Math.abs(dy) > Math.abs(dx) && canRead()) resize(true);
    },{passive:true});
    log.addEventListener("wheel",e => {
      if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && canRead()) resize(true);
    },{passive:true});
    api.closers.push(() => reading() && visible() && resize(false));
    document.addEventListener("holon:session",() => resize(false));
  }

  const heading = title => body.appendChild(el("h3","",title));
  const text = words => body.appendChild(el("p","",words));
  const group = () => body.appendChild(el("div","mActions"));
  const field = (label,initial,type) => {
    const wrap = body.appendChild(el("label","",label)), input = wrap.appendChild(el("input"));
    input.type = type || "text"; input.value = initial || ""; input.autocomplete = "off"; return input;
  };
  const request = async (path,values) => {
    const result = await fetch(path,values ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(values)} : {});
    const data = await result.json();
    if (!result.ok) throw Error(data.error || "Request declined.");
    return data;
  };
  api.openSystemSettings = async () => {
    if (S.busy || S.self || S.asks.size) throw Error("Finish the current turn before opening system access.");
    await request("/api/permission",{name:"write_settings"});
  };
  function open(title) {
    if (panel.hidden) origin = document.activeElement;
    panel.hidden = false; panel.querySelector("h2").textContent = title;
    body.textContent = ""; body.scrollTop = 0;
    $("mClose").focus();
  }
  function close() {
    if (panel.hidden) return false;
    panel.hidden = true; body.textContent = "";
    if (origin && origin !== box && origin.isConnected) origin.focus();
    return true;
  }
  $("mClose").onclick = close;
  api.closers.unshift(close);
  panel.onclick = e => { if (e.target === panel) close(); };
  function share(value) {
    discardSpeech();
    if (!box.value && !S.busy) { box.value = value; box.dispatchEvent(new Event("input")); status("Shared draft · review before sending"); return; }
    if (S.asks.size) { status("Review pending. Share again after this decision."); return; }
    open("Shared text"); text(value);
    button(group(),"Insert into draft",() => { box.value += (box.value ? "\n":"") + value; close(); box.dispatchEvent(new Event("input")); },"primary");
  }
  window.holonShare = share;
  const storage = {
    read(key) { try { return localStorage.getItem("deck."+key) || ""; } catch (_) {return "";} },
    save(key,v) { try { if(v) localStorage.setItem("deck."+key,v); else localStorage.removeItem("deck."+key); } catch (_) { status("Device storage unavailable."); } }
  };
  let current = talkingIn;
  const draft = () => { if (!api.privateGuide) storage.save("draft."+current,box.value); };
  function restore() {
    const saved = storage.read("draft."+current), shared = box.value;
    if (saved) { box.value = saved; grow(); if (shared && shared !== saved) share(shared); }
    else if (shared) draft();
  }
  box.addEventListener("input",draft);
  document.addEventListener("holon:session",() => {
    draft(); api.privateGuide=false; current = talkingIn; box.value = ""; restore(); grow();
  });
  document.addEventListener("holon:sent",draft);
  window.addEventListener("pagehide",() => { draft(); discardSpeech(); });
  api.newJob = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => ("0"+n.toString(16)).slice(-2)).join("");
  api.canSubmit = () => {
    if (S.voiceLoop) { status("Stop voice before sending. Draft kept."); return false; }
    if (S.busy && (S.mode === "guide" || !S.job)) {status("Stop first to revise guidance.");return false;}
    if (!S.busy && policies.indexOf(mode)<0) {status("Waiting for the selected mode. Draft kept.");return false;}
    S.mode = mode; return true;
  };
  const tabs = [["pre","Ask"],["guide","Show me"],["step","Step"]].map(pair => button(bar,pair[1],() => {
    if (S.busy) return;
    if (api.privateGuide) {api.privateGuide=false;box.value="";restore();grow();}
    S.mode = mode = pair[0]; refresh();
    status(mode==="guide"?"Only this question · no tools or history":mode==="step"?"Review every step · one target window":"Phone tools · your approval settings");
  }));
  api.restrictMode = next => {
    if (!S.busy && !api.privateGuide && (mode === "pre" || next === "guide")) { mode = next; S.mode = next; refresh(); }
  };
  const work = button(bar,"Work",() => home());
  const stop = button(bar,"Stop",() => {close();stopTurn();if(!S.voiceLoop) native("stop");status("Stopped · check any effect already handed off.");});
  stop.id = "mobile-stop";
  function refresh() {
    tabs.forEach((b,i) => { b.disabled = S.busy || !!S.voiceLoop; b.setAttribute("aria-pressed",String(["pre","guide","step"][i]===mode)); });
    bar.classList.toggle("active", !!S.voiceLoop || S.busy || V.state !== "idle");
    work.disabled = S.busy || !!S.voiceLoop; stop.hidden = !S.voiceLoop && !S.busy && V.state === "idle";
    if (presence()==="listening") $("state").textContent = S.unwired ? "set up":"ready · mic off";
    if (S.asks.size) close();
  }
  document.addEventListener("holon:paint",refresh);
  document.addEventListener("holon:disconnect",() => { policies=[]; });
  document.addEventListener("holon:event",e => {
    const m=e.detail;
    if (m.type==="token" || m.type==="thinking") return; // paint follows changes in presence
    if (m.type==="holon_capabilities" && Array.isArray(m.policies)) {
      policies=m.policies;
      if (!S.link && policies.length) {
        S.link=true;
        tell("linked",{});
        paint();
      }
    }
    if (m.type==="holon_receipt" && m.effect) status(m.effect+" · "+(m.state==="dispatching"?"in progress":m.outcome));
    if (m.type==="error" && m.message) status(m.message);
    if (m.type==="done" && m.aborted) status("Stopped · check previous actions");
    if (m.type==="confirm_request") close();
    if (m.type==="turn_state" && m.mode) { mode=m.mode; S.mode=mode; }
    refresh();
  });
  setInterval(() => { if (S.busy && S.job && S.link) ws.send(JSON.stringify({type:"holon_heartbeat",job:S.job})); },4000);
  document.addEventListener("holon:transcript",e => {
    const t = e.detail.released;
    const route=V.ears.how==="device"?(V.ears.name || "System"):"Whisper";
    requestAnimationFrame(() => {
      if (t) {
        measured = Math.round(performance.now()-t);
        const key="latency."+route;
        const samples=storage.read(key).split(",").filter(Boolean).map(Number).slice(-99);
        samples.push(measured);storage.save(key,samples.join(","));
        status("Release to words · "+measured+" ms");
      }
      draft();
    });
  });
  function dictate() {
    close(); if (V.state !== "idle") return;
    V.held="latch"; talkStart();
  }
  const finish = button(bar,"Finish",() => { if (V.held==="latch") letGo(false); });
  finish.hidden=true;
  document.addEventListener("holon:paint",()=>{finish.hidden=V.held!=="latch";});

  // Remember a line of text after scrolling settles. A pixel offset alone
  // points at a different sentence when a folding display changes width.
  const latest = button(bar,"↓",() => {
    log.scrollTop = log.scrollHeight;
    follow = true; mark = null; latest.hidden = true;
  });
  latest.id = "mobile-latest";
  latest.hidden = true;
  latest.setAttribute("aria-label","Jump to latest message");
  latest.setAttribute("aria-controls","log");
  let follow = true, mark = null, settled = 0, width = 0;
  function showLatest() {
    latest.hidden = follow || !!S.asks.size || V.state !== "idle" || !!S.voiceLoop;
  }
  document.addEventListener("holon:paint",showLatest);
  function rememberLine() {
    if (!log.clientHeight || document.hidden) return;
    follow = nearBottom();
    showLatest();
    mark = null;
    if (follow || log.scrollTop < 1 || !document.caretRangeFromPoint) return;
    const rect = log.getBoundingClientRect();
    const range = document.caretRangeFromPoint(rect.left + rect.width / 2, rect.top + 24);
    if (range && range.startContainer.nodeType === 3 && log.contains(range.startContainer)) {
      mark = {range, y:range.getBoundingClientRect().top - rect.top};
    }
  }
  function rememberSoon() {
    clearTimeout(settled);
    settled = setTimeout(rememberLine,100);
  }
  log.addEventListener("scroll",() => {
    // A fold can arrive before the end of a swipe. Never snap someone who
    // just scrolled up back to the bottom while the text anchor is pending.
    if (log.clientWidth === width && log.clientHeight) follow = nearBottom();
    rememberSoon();
  },{passive:true});
  document.addEventListener("holon:session",() => {
    clearTimeout(settled);
    mark = null; follow = true; latest.hidden = true;
  });
  function reflow() {
    if (!log.clientHeight) { latest.hidden = true; return; }
    if (width && width !== log.clientWidth) {
      if (follow) log.scrollTop = log.scrollHeight;
      else if (mark && mark.range.startContainer.nodeType === 3 && log.contains(mark.range.startContainer)) {
        log.scrollTop += mark.range.getBoundingClientRect().top - log.getBoundingClientRect().top - mark.y;
      }
    }
    width = log.clientWidth;
    rememberSoon();
  }
  if (window.ResizeObserver) new ResizeObserver(reflow).observe(log);
  else window.addEventListener("resize",reflow);
  let sample=null;
  window.holonReport=status;
  window.holonLoop=(phase,message)=>{
    S.voiceLoop=phase;
    status(message);
    paint();
  };
  if (WINDOW) native("voiceState");
  let readJob = "", answerText = "";
  const clearReader=()=>{readJob=""; answerText="";};
  document.addEventListener("holon:spoken",e=>{
    if (storage.read("readback")==="yes") { readJob=e.detail.job; answerText=""; }
  });
  document.addEventListener("holon:disconnect",clearReader);
  document.addEventListener("holon:stop",()=>{clearReader(); if(S.voiceLoop) native("stop");});
  document.addEventListener("holon:event",e=>{
    const m=e.detail;
    if (!readJob || readJob!==m.job) return;
    if (m.type==="token" && answerText.length<3800) answerText+=(m.content || "");
    if (m.type==="tool_call") answerText="";
    if (m.type==="error") clearReader();
    if (m.type==="done") {
      const reply=answerText.trim().replace(/```[\s\S]*?```/g," Code is in the chat. ").replace(/[*_`#]/g,"");
      clearReader();
      if (!document.hidden && !m.aborted && reply) native("readback",{text:reply.slice(0,3800)});
    }
  });
  async function voiceOptions() {
    open("Voice loop");
    heading("Push to talk");
    text("Use the ring or hold controller L1. In Send mode Holon can speak the final reply while you’re here. Your usual tools and approvals apply.");
    const reader=button(group(),"",()=>{
      storage.save("readback",storage.read("readback")==="yes"?"":"yes");
      paintReader();
    });
    function paintReader() {
      const on=storage.read("readback")==="yes";
      reader.textContent=on?"Spoken replies · on":"Spoken replies · off";
      reader.setAttribute("aria-pressed",String(on));
      reader.className=on?"primary":"";
    }
    paintReader();
    heading("Hands-free conversation");
    const description=text("Checking speech services…");
    try {
      const d=await request("/api/state?view=work");
      if(!description.isConnected) return;
      const local=d.ears.offline;
      description.textContent="Start here, then you can turn off the screen. Holon listens, thinks, speaks and listens again. Say “stop listening” or tap Stop in notifications. Sessions end after silence or 10 minutes.";
      text("New conversation held in memory only. No access to tools, saved chats or notes. Anyone nearby can speak or hear answers. Questions go to your selected model. Android recognition and speech playback may use the network.");
      if(!d.mind.configured) {
        text("Choose a model to start.");
        button(group(),"Connections",()=>{location.href="/connections";});
        return;
      }
      text("Model · "+d.mind.model+"\nRecognition · "+(local?"on device only":"Android system service"));
      const start=choice=>{
        if(S.busy || S.voiceLoop || V.state!=="idle") return;
        close(); status("Starting voice…"); native("loop",{mode:choice});
      };
      if(d.ears.device && !d.ears.device.unavailable) button(group(),"Start conversation",()=>start("open"),"primary");
      else text(d.ears.device && d.ears.device.unavailable || "Open Holon for Android to start voice.");
      heading("Wake phrase");
      text("Say “Hey Holon” before each question. Only matching requests reach the model.");
      if (d.ears.onDevice) {
        text("Use on-device recognition with an installed language.");
        button(group(),"Start with Hey Holon",()=>start("wake"));
      }
      if (!local && d.ears.device && !d.ears.device.unavailable) {
        text("Android’s system recognizer may send audio online even before the wake phrase. Requires confirmation each session.");
        button(group(),"Hey Holon with Android speech",()=>start("system-wake"));
      } else if (!d.ears.onDevice) text("On-device recognition is unavailable.");
    } catch(err) { description.textContent=err.message; }
  }
  window.holonVoice=(id,kind,value)=>{
    if (!speech || speech.id!==id || !V.held) return;
    if(kind==="phrase"&&speech.live)tell("phrase",{});
    if(kind==="partial"){status("Tentative · "+value);tell("partial",{text:value});}
    if(kind==="ready") status("Ready · "+value);
    if(kind==="level") {
      const bars=Math.max(0,Math.min(12,Number(value)||0));
      tell("level",bars/12);
      status("Mic · "+"▮".repeat(bars)+"·".repeat(12-bars));
    }
  };
  window.holonKey=key=>{
    if(key==="stop") stop.click();
    else if(key==="cancel") discardSpeech();
    else if(key==="talk" && V.state==="idle" && !S.asks.size) { close(); V.held="controller"; talkStart(); }
    else if(key==="finish" && V.held==="controller") letGo(false);
  };
  function practice(step) {
    open("Practice");
    heading("Offline · sample only");
    text(step===2?"Verified · "+sample.count+" rows. Original unchanged.":step===1?"Copy 18 rows and add Pack 07 · 78%.":"Try a field log without a model, permissions or a network.");
    button(group(),["Preview change","Apply once","Undo copy"][step],async e => {
      if(step===1) {
        const b=e.currentTarget; b.disabled=true;
        try {
          const value=await request("/api/practice",{});
          if(!b.isConnected) return;
          if(!value.verified) throw Error("Verification failed");
          sample=value;
        }catch(err){text(err.message);return;}
      } else sample=null;
      practice((step+1)%3);
      if(step===2) text("Undone · 18 original rows.");
    },"primary").id="practiceAction";
  }
  let homeID=0;
  async function home() {
    const ticket=++homeID;
    open("Work");
    heading("On this phone");
    const row=group();
    button(row,"Practice",()=>practice(0),"primary");
    button(row,"Log a reading",()=>native("work",{sheet:"field"}));
    button(row,"Dictate",dictate);
    button(row,"Voice loop",voiceOptions);
    button(row,"Local work",()=>native("work"));
    button(row,"Paired PRE",()=>window.holonPair(""));
    button(row,"Saved notes",()=>lookup(false));
    button(row,"Private guidance",()=>{
      draft(); close(); mode="guide"; api.privateGuide=true; box.value=""; grow(); refresh();
      status("Private guidance · no local transcript or tools. Provider may retain text. Tap a mode to leave.");
    });
    button(row,"Connections",()=>{ location.href="/connections"; });
    text("Camera · Ask a vision model to look around. Preview and send one photo per request.");
    const info=text("Checking capabilities…");
    text("Ask · phone tools under your approval settings\nShow me · text only\nStep · review every action");
    try {
      const d=await request("/api/state?view=work");
      if (!info.isConnected || ticket!==homeID) return;
      const local=d.mind.type==="local";
      info.textContent = (local ? (!d.local || !d.local.model?"Local model missing":d.local.running?"Local model running":"Local model asleep") :
        !d.mind.configured?"Choose a model in Connections":(d.status.served?"Model available · ":"Model untested · ")+d.mind.model)+
        "\nAudio · "+(d.ears.offline?"On device":d.ears.url?"Whisper · "+new URL(d.ears.url).host:d.ears.now.name||"Unavailable")+
        "\n"+d.permissions.filter(p=>["hands","microphone","notification_access","write_settings"].includes(p.name)).map(p=>p.label+" · "+(p.granted?"allowed":"off")).join("\n");
      if(measured!==null) text("Last release to words · "+measured+" ms");
      extras(d);
      heading("Action receipts");
      (d.receipts || []).slice(0,6).forEach(r=>text(new Date(r.at).toLocaleTimeString()+" · "+r.state+(r.effect?" · "+r.effect+" "+r.outcome:"")));
    } catch (err) { info.textContent = err.message; }
  }
  function lookup(reflex) {
    open(reflex?"Offline answer":"Saved notes");
    text(reflex?"One local question · no tools, history or change of provider.":"Search private notes on this phone.");
    const q=field(reflex?"Question":"Search",reflex?box.value:"");
    button(group(),reflex?"Ask local model":"Search",async e=>{
      const b=e.currentTarget; b.disabled=true;
      const out=text("Working locally…");
      try {
        const r=await request(reflex?"/api/reflex":"/api/recall",{query:q.value});
        out.textContent=reflex?r.reply+"\nFirst token · "+r.ms+" ms":r.notes.join("\n\n")||"No matching notes";
      } catch(err){out.textContent=err.message;}
      b.disabled=false;
    },"primary");
  }
  function extras(d) {
    const actions=group();
    if(d.local && d.local.model) button(actions,"Offline answer",()=>lookup(true));
    button(actions,"Draft a reply",()=>native("work",{sheet:"reply"}));
    button(actions,"Recovery",()=>native("work",{sheet:"restore"}));
    button(actions,"Point at a control",()=>{
      open("Local guide");
      text("Use Accessibility to mark one exact, visible label for up to 15 seconds. Switch to the selected app after starting. No pixels leave the device.");
      const pkg=field("App package"), label=field("Label");
      button(group(),"Start guide",()=>{ close(); native("guide",{pkg:pkg.value.trim(),label:label.value.trim()}); status("Switch to the selected app · 15 s"); });
    });
    heading("Speech");
    text(d.ears.onDevice?"Dedicated recognizer present. Test the language with Dictate.":"Dedicated recognizer unavailable. Type or install a speech service.");
    if (!d.ears.now.available) text(d.ears.now.reason);
    const route=d.ears.now.how==="device"?d.ears.now.name:"Whisper";
    const timings=storage.read("latency."+route).split(",").filter(Boolean).map(Number).sort((a,b)=>a-b);
    if(timings.length) {
      text(route+" · "+timings.length+" successful clips, cold and warm · p95 "+timings[Math.ceil(.95*timings.length)-1]+" ms");
      button(group(),"Reset speech timings",()=>{storage.save("latency."+route,"");measured=null;home();});
    }
    if (d.ears.url && !d.ears.offline && /^http:/.test(d.ears.url)) text("This speech route uses unencrypted HTTP.");
    button(group(),d.ears.offline?"Allow configured service · network possible":"On device only",async()=>{
      discardSpeech();
      try { await request("/api/speech",{route:d.ears.offline?"configured":"local"}); hearCheck(); home(); } catch(err){text(err.message);}
    });
    heading("Access");
    d.permissions.filter(p=>!p.granted && ["microphone","hands","notification_access"].includes(p.name)).forEach(p=>{
      text(p.why); button(group(),p.label,async()=>{try{await request("/api/permission",{name:p.name});}catch(err){text(err.message);}});
    });
    heading("Review later");
    text("Keep a question locally. It can only return as a draft.");
    const queue=group();
    button(queue,"Keep question",()=>{if(!box.value.trim())return;storage.save("question",box.value);home();});
    const held=storage.read("question");
    if(held) {
      text(held);
      button(queue,"Review",()=>{close();share(held);});
      button(queue,"Forget",()=>{storage.save("question","");home();});
    }
    heading("Controller");
    text("X or F9 · new field preview\nY or F10 · Stop\nHold L1 · talk");
  }
  const peer = (action,values) => request("/api/peer",Object.assign({action},values||{}));
  window.holonPair=async selected=>{
    if(S.busy || S.asks.size) return;
    open("Paired PRE");
    const intro=text("Text guidance only · no control over this phone. The paired deck keeps the question and answer in its history and uses its configured provider.");
    try {
      const d=await peer("info");
      if(!intro.isConnected) return;
      if(!d.host) {
        const host=field("Private HTTPS origin","https://","url"), code=field("One-time invitation","","password");
        const info=text("Run the phone bridge on your desktop. Confirm the invitation there.");
        button(group(),"Pair this phone",async e=>{
          const b=e.currentTarget; b.disabled=true;
          info.textContent="Confirm on your desktop within one minute.";
          try {await peer("pair",{host:host.value,code:code.value});if(b.isConnected)window.holonPair(selected);}
          catch(err){info.textContent=err.message;b.disabled=false;}
          code.value="";
        },"primary");
        return;
      }
      heading(d.host);
      const q=field("Selected summary or question",selected);
      q.maxLength=4000;
      const row=group(), result=text("");
      let active=storage.read("receipt."+d.host);
      const show=data=>{
        result.textContent="PRE · "+data.state+"\n"+(data.text || "");
        if(data.state==="done" && result.isConnected && !body.querySelector("#saveSummary")) {
          button(group(),"Save summary routine",()=>native("summary",{receipt:active})).id="saveSummary";
        }
      };
      const check=async action=>{
        if(!active)return;
        try { show(await peer(action,{id:active})); }catch(err){ result.textContent=err.message; }
      };
      button(row,"Review",()=>{
        const value=q.value.trim();
        if(!value) return;
        open("Review handoff");
        heading("Text only · "+d.host);text(value);
        text("Sent once to PRE for guidance. No attachments or phone tools.");
        const approve=button(group(),"Send once",async()=>{
          approve.disabled=true;
          active=api.newJob();
          storage.save("receipt."+d.host,active);
          const out=text("Sending once…");
          button(group(),"Stop remote job",async()=>{try{const r=await peer("stop",{id:active});out.textContent=r.state;}catch(err){out.textContent=err.message;}});
          try {
            let data=await peer("start",{text:value,id:active});
            while(out.isConnected && data.state==="running") {
              out.textContent="PRE is working · check the last receipt if you leave";
              await new Promise(resolve=>setTimeout(resolve,1800));
              if(!out.isConnected)return;
              data=await peer("status",{id:active});
            }
            out.textContent="PRE · "+data.state+"\n"+(data.text || "");
            if(data.state==="done" && out.isConnected) button(group(),"Save summary routine",()=>native("summary",{receipt:active}));
          } catch(err){out.textContent=err.message;}
        },"primary");
        button(group(),"Edit",()=>window.holonPair(value));
      },"primary");
      if(active) {
        button(row,"Last receipt",()=>check("status"));
        button(row,"Stop remote job",()=>check("stop"));
      }
      button(group(),"Revoke pairing",async()=>{
        try{await peer("revoke");close();status("Pairing revoked.");}
        catch(err){
          result.textContent=err.message+" Revoke on desktop if you forget the phone locally.";
          button(group(),"Forget locally",async()=>{await peer("forget");close();});
        }
      },"danger");
    } catch(err){intro.textContent=err.message;}
  };
  restore(); refresh();
})();
