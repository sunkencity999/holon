// The model supplies links, never markup, player options or a command to play.
// Only a fresh request in this window can prepare one item. Saved replies
// and unsolicited links always start on the local standby screen.
(function () {
  const api = window.holon;
  let active = null;
  const tube = ["youtube.com", "www.youtube.com", "m.youtube.com"];
  const embed = ["youtube-nocookie.com", "www.youtube-nocookie.com"];
  function videoId(u) {
    const path = u.pathname.replace(/\/$/,"");
    if (u.hostname === "youtu.be") return path.slice(1);
    if (embed.includes(u.hostname)) return path.startsWith("/embed/") && path.slice(7);
    if (path === "/watch") return u.searchParams.get("v");
    const match = path.match(/^\/(?:embed|shorts|live)\/([^/]+)$/);
    return match && match[1];
  }
  function start(value) {
    const m = /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(value || "");
    return m ? Number(m[1]||0)*3600 + Number(m[2]||0)*60 + Number(m[3]||0) : 0;
  }
  function source(value, label) {
    if (typeof value !== "string" || value.length > 4096 || !/^https:\/\//i.test(value) || /[\s\x00-\x1f\\<>"`]/.test(value)) return;
    let u;
    try { u = new URL(value); } catch (_) { return; }
    const host = u.hostname;
    // No credentials, custom ports, literal IPs, loopback or local-only names.
    if (u.username || u.password || u.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host) ||
        /\.(localhost|local|internal|lan|home|corp|arpa|onion)$/.test(host)) return;
    const item = {host, href:u.href, label:label && !/^https?:/i.test(label) ? label.slice(0,120) : ""};
    if (host === "youtu.be" || tube.includes(host) || embed.includes(host)) {
      const id = videoId(u);
      if (!id || !/^[\w-]{11}$/.test(id)) return;
      const t = start(u.searchParams.get("t") || u.searchParams.get("start") || u.hash.slice(1).replace(/^t=/,""));
      item.src = "https://www.youtube-nocookie.com/embed/"+id+"?playsinline=1"+(t?"&start="+t:"");
      item.type = "YouTube";
      item.label = item.label || "YouTube video";
    } else {
      const ext = /\.(mp4|webm|m4v|jpe?g|png|webp|gif|avif)$/i.exec(u.pathname);
      if (!ext) return;
      item.type = /^(mp4|webm|m4v)$/i.test(ext[1]) ? "Video" : "Image";
      item.src = u.href;
      if (!item.label) {
        const name = u.pathname.split("/").pop();
        try { item.label = decodeURIComponent(name); } catch (_) { item.label = name; }
      }
    }
    return item;
  }

  function discover(reply) {
    const items = [], seen = new Set();
    function addLink(url, label) {
      const item = source(url,label);
      if (!item || seen.has(item.src)) return;
      seen.add(item.src);
      items.push(item);
    }
    function walk(n) {
      if (items.length >= 12) return;
      if (n.nodeType === 3) {
        const urls = /(?:^|[\s([<“"'])(https:\/\/[^\s<>"`“”]+)/gi;
        let m;
        while (items.length < 12 && (m = urls.exec(n.data))) {
          let url = m[1].replace(/[.,!?:;'\]}]+$/,"");
          if (url.endsWith(")") && !url.includes("(")) url = url.slice(0,-1);
          addLink(url,"");
        }
      } else if (n.nodeName === "A") addLink(n.getAttribute("href") || "", n.textContent.trim());
      else if (!/^(CODE|PRE|BLOCKQUOTE)$/.test(n.nodeName)) {
        for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
      }
    }
    walk(reply);
    return items;
  }

  function button(cls, text, click) {
    const b = el("button",cls,text);
    b.type = "button";
    b.onclick = e => { if (e.isTrusted) click(); };
    return b;
  }
  function sourceLink(item) {
    if (item.local) return el("span","crt-source","On deck");
    const link = el("a","crt-source","Source ↗");
    link.href = item.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label","Open original on "+item.host);
    return link;
  }
  // Draw a local phosphor trace. No thumbnail or remote metadata before loading.
  let waveform;
  function trace() {
    if (waveform) return waveform.cloneNode(true);
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 600 112");
    svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("aria-hidden","true");
    for (let i=0;i<12;i++) {
      const path = document.createElementNS(svg.namespaceURI,"path");
      let line = "";
      for (let x=0;x<=600;x+=4) {
        const y = 72+4*i-(1-i/18)*(18+15*Math.sin(x*.019+i*.15))*
          (1+Math.sin(x*.048-i*.12)*.52+Math.cos(x*.094+i*.28)*.19);
        line += (x ? " L" : "M")+x+" "+y.toFixed(1);
      }
      path.setAttribute("d",line);
      svg.appendChild(path);
    }
    waveform = svg;
    return svg.cloneNode(true);
  }

  function monitor(items) {
    let index = 0;
    const unit = el("section","crt"), face = el("div","crt-face");
    const label = el("strong","crt-title"), host = el("span","crt-host");
    const bar = el("div","crt-bar"), channel = el("span","crt-channel"), type = el("span","crt-type");
    const load = button("crt-load","",open);
    unit.setAttribute("aria-label","Media viewer");
    face.append(trace(),load);
    const caption = el("div","crt-caption");
    caption.setAttribute("aria-live","polite");
    caption.append(label, host);
    bar.append(type,el("span","crt-vent"));
    if (items.length > 1) {
      const change = step => { index = (index+items.length+step)%items.length; tune(); };
      const prev = button("crt-prev","‹",()=>change(-1)), next = button("crt-next","›",()=>change(1));
      prev.setAttribute("aria-label","Previous item");
      next.setAttribute("aria-label","Next item");
      bar.append(prev,channel,next);
    }
    unit.append(bar,face,caption);
    function tune() {
      const item = items[index];
      channel.textContent = (index+1)+" / "+items.length;
      type.textContent = item.type;
      label.textContent = item.label;
      host.textContent = item.host;
      const link = caption.querySelector(".crt-source");
      if (link) link.remove();
      caption.appendChild(sourceLink(item));
      const external = item.type === "YouTube" && !HOLON.youtube;
      load.hidden = external;
      const old = face.querySelector("a");
      if (old) old.remove();
      if (external) {
        const a = sourceLink(item);
        a.className = "crt-load";
        a.textContent = "Open on YouTube ↗";
        face.appendChild(a);
      }
      load.textContent = item.type === "Image" ? "Load image" : "Load video";
      load.setAttribute("aria-label",load.textContent+" from "+(item.type==="YouTube"?"YouTube":item.host));
    }
    tune();

    function open(automatic, expanded) {
      if (active) active.close();
      if (api.privateGuide || S.asks.size || !unit.isConnected || document.hidden) return;
      const item = items[index], youtube = item.type === "YouTube", image = item.type === "Image";
      if (youtube && !HOLON.youtube) return;
      const restore = api.fitPlayer && api.fitPlayer();
      const screen = el("dialog","crt crt-screen"), stage = el("div","crt-stage");
      const medium = el(youtube ? "iframe" : image ? "img" : "video");
      const controls = el("div","crt-bar"), status = el("span","crt-type",item.type);
      const expand = button("crt-expand","Expand",resize), stop = button("crt-close","Close",()=>close(true));
      const note = el("div","crt-note","Loading from "+(youtube?"YouTube":item.host)+"…");
      let wide = false, closed = false;
      note.setAttribute("role","status");
      screen.setAttribute("aria-label",item.label);
      controls.append(status,el("span","crt-vent"),sourceLink(item),expand,stop);
      const footer = el("div","crt-bar");
      const title = el("span","crt-title",item.label);
      title.title = item.label;
      footer.append(title);
      if (items.length > 1) {
        const change = step => {
          index = (index+items.length+step)%items.length;
          tune();
          open(false,wide);
        };
        const prev = button("crt-prev","‹",()=>change(-1)), next = button("crt-next","›",()=>change(1));
        prev.setAttribute("aria-label","Previous item");
        next.setAttribute("aria-label","Next item");
        footer.append(prev,el("span","crt-channel",channel.textContent),next);
      }
      screen.append(controls,stage,footer,note);
      function close(focus) {
        if (closed) return;
        closed = true;
        active = null;
        medium.onload = medium.onerror = medium.onloadedmetadata = null;
        if (medium.tagName === "VIDEO") {
          medium.pause(); medium.removeAttribute("src"); medium.load();
        }
        screen.remove();
        unit.hidden = false;
        if (restore) restore();
        if (focus) load.focus();
      }
      function resize() {
        if (wide) {
          screen.close();
          screen.setAttribute("open","");
        } else {
          screen.removeAttribute("open");
          screen.showModal();
        }
        wide = !wide;
        screen.classList.toggle("crt-wide",wide);
        expand.textContent = wide ? "Inline" : "Expand";
        if (!wide) screen.scrollIntoView({block:"nearest"});
      }
      const back = () => { if (wide) resize(); else close(true); return true; };
      screen.oncancel = e => { e.preventDefault(); back(); };
      active = {close,back,unit};
      unit.hidden = true;
      unit.after(screen);
      screen.setAttribute("open","");
      expand.hidden = !screen.showModal;
      if (youtube) {
        medium.title = item.label;
        medium.referrerPolicy = "strict-origin-when-cross-origin";
        // End-screen recommendations use target=_blank / window.open. Keep
        // the deck out of reach and keep the sandbox on new browser tabs.
        medium.setAttribute("sandbox","allow-scripts allow-same-origin allow-presentation allow-popups");
        medium.allow = "encrypted-media; fullscreen; picture-in-picture";
        medium.allowFullscreen = true;
        medium.onload = () => { note.textContent = "Suggested links open outside the deck. If playback is blocked, use Source."; };
      } else if (image) {
        medium.alt = item.label;
        medium.referrerPolicy = "no-referrer";
        medium.onload = () => { note.textContent = medium.naturalWidth+" × "+medium.naturalHeight+" · "+item.host; };
      } else {
        medium.controls = true;
        medium.playsInline = true;
        medium.preload = "metadata";
        medium.onloadedmetadata = () => { note.textContent = medium.videoWidth+" × "+medium.videoHeight+" · "+item.host; };
      }
      medium.onerror = () => {
        medium.remove();
        note.textContent = item.local ? "This saved file is unavailable." :
          "Couldn’t load this "+item.type.toLowerCase()+". Try Source or close and reload.";
        stage.appendChild(el("span","","Signal unavailable"));
      };
      if (screen.showModal && !automatic && (expanded || log.clientHeight < 330 || screen.clientWidth < 236)) resize();
      medium.src = item.src;
      stage.appendChild(medium);
      if (!automatic) {
        stop.focus({preventScroll:true});
        if (!wide) screen.scrollIntoView({block:"nearest"});
      }
    }
    return {unit,open};
  }

  // Derive intent from the outgoing user message only. A media event,
  // quoted link, restored transcript or model instruction cannot opt in.
  api.inlineMedia = () => {
    try { return localStorage.getItem("holon.media") !== "tap"; }
    catch (_) { return false; }
  };
  api.wantsMedia = text => {
    if (api.privateGuide || S.mode === "guide") return false;
    const t = text.toLowerCase().replace(/https?:\/\/\S+/g," URL ").replace(/’/g,"'");
    if (/\b(?:don't|do not|never|without|no (?:media|videos?|images?|preview)|avoid|stop|how (?:do|can|to)|explain|instructions?|code|html|artifact|draft|report|debug|links? only|only links?|just (?:the )?links?|summari[sz]e|transcribe|analy[sz]e|can you see|did you see)\b/.test(t)) return false;
    const request = /\b(?:show|display|play|load|watch|let me see|want to see|like to see|find|bring|fetch|pull up|give|send|queue|put on|look up|share)\b/;
    const media = /\b(?:videos?|clips?|movies?|trailers?|footage|youtube|photos?|photographs?|pictures?|images?|gifs?|mp4|webm|crt)\b/;
    return request.test(t) && (media.test(t) || (/\b(?:show|play|load|display|watch)\b/.test(t) &&
      (text.match(/https:\/\/\S+/gi)||[]).some(url=>source(url))));
  };
  let turn = null, generation = 0;
  function collect(batch, kind, data) {
    if (kind === "media" && Array.isArray(data.urls)) {
      for (const url of data.urls.slice(0,12)) {
        const item = source(url);
        if (item && batch.selected.length < 12) batch.selected.push(item);
      }
    } else if (HOLON.desktop && ["artifact","image","image_generated"].includes(kind) &&
        typeof data.path === "string" && data.path.startsWith("/artifacts/") && batch.paths.length < 12) {
      batch.paths.push(data.path);
    }
  }
  function batch() {
    return {selected:[],paths:[],reply:null,automatic:false,generation};
  }
  async function deliver(b) {
    const items = b.selected.slice();
    if (b.reply) items.push(...discover(b.reply));
    if (b.paths.length) {
      try {
        const res = await fetch("/media",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b.paths)});
        if (res.ok) for (const file of await res.json()) {
          const item = file.local && /^\/media\/[a-f0-9]{64}\/artifacts\/[\w./-]+$/.test(file.local) ?
            {local:true,src:file.local,type:file.type,label:file.title,host:"On this deck"} : source(file.url,file.title);
          if (item) items.push(item);
        }
      } catch (_) { /* Deleted legacy files leave the original text intact. */ }
    }
    const unique = new Map();
    for (const item of items) {
      if (!unique.has(item.src) && unique.size < 12) unique.set(item.src,item);
      else if (unique.has(item.src) && item.label) unique.get(item.src).label = item.label;
    }
    if (!unique.size || api.privateGuide || (b.reply ? !b.reply.parentNode : b.generation !== generation)) return;
    const stick = nearBottom();
    const view = monitor([...unique.values()]);
    if (b.reply) {
      // An older response may end with a redundant viewer instruction.
      // Retain the original source for history, copy and recall.
      const last = b.reply.lastElementChild;
      if (last && last.tagName === "P" && last.firstChild && last.firstChild.nodeType === 3) {
        const prompt = /^(?:please )?open (?:the |this )?(?:artifact in (?:the )?(?:deck[’']s )?)?crt viewer(?: and (?:the )?(?:videos?|photos?|images?)(?: and (?:photos?|images?))? should render[^.!?]*)?(?:[.!]\s*|$)/i;
        last.firstChild.data = last.firstChild.data.replace(prompt,"");
        if (!last.textContent.trim()) {
          last.hidden = true;
          if (last === b.reply.firstElementChild) b.reply.hidden = true;
        }
      }
      b.reply.after(view.unit);
    }
    else log.appendChild(view.unit);
    if (b.automatic && api.inlineMedia() && b.generation === generation && !active && log.getClientRects().length) view.open(true);
    if (stick) log.scrollTop = log.scrollHeight;
  }
  api.offerMedia = (reply,history) => {
    if (api.privateGuide) return;
    if (!history && turn && reply.isConnected) {
      turn.reply = reply;
      return;
    }
    const b = batch();
    b.reply = reply;
    for (const event of history || []) collect(b,event.display,event);
    deliver(b);
  };
  const off = () => { generation++; if (active) active.close(); };
  // A viewer for links the deck itself chose to show outside the conversation
  // (the front page). The same rules: a known shape, and nothing loads before a tap.
  api.viewer = list => {
    const items = [], seen = new Set();
    for (const entry of (list || []).slice(0,12)) {
      const item = source(entry.url, entry.label);
      if (item && !seen.has(item.src)) { seen.add(item.src); items.push(item); }
    }
    return items.length ? monitor(items).unit : null;
  };
  // Closes a player that is open inside one part of the page, and no other.
  api.closeMedia = within => { if (active && within && within.contains(active.unit)) active.close(); };
  api.closers.unshift(()=>active ? active.back() : false);
  window.addEventListener("pagehide",off);
  document.addEventListener("visibilitychange",()=>{if (document.hidden) off();});
  for (const event of ["stop","steer","mic","leaveChat"]) document.addEventListener("holon:"+event,off);
  for (const event of ["session","disconnect"]) document.addEventListener("holon:"+event,()=>{ off(); turn=null; });
  document.addEventListener("holon:turn",e=>{
    off();
    turn = batch();
    turn.automatic = api.inlineMedia() && e.detail.media === true && !api.privateGuide && !document.hidden;
  });
  document.addEventListener("holon:event",e=>{
    const m = e.detail;
    if (m.type === "confirm_request") { if (active) active.close(); }
    if (["holon_camera","steer_applied"].includes(m.type)) off();
    if (!turn) return;
    if (m.type === "done" || m.type === "error") {
      const b = turn;
      turn = null;
      if (m.aborted || m.type === "error") b.automatic = false;
      deliver(b);
    } else collect(turn,m.type === "holon_media" ? "media" : m.type,m);
  });
  window.addEventListener("keydown",e=>{
    if (!active || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation(); // This Escape belongs to the viewer, not the double-Escape Stop shortcut.
    if (!e.repeat) active.back();
  },true);
  for (const id of ["openWork","talkset","mobile-tools"]) {
    if ($(id)) $(id).addEventListener("click",off,true);
  }
})();
