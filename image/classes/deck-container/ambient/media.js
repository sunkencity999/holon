// The model supplies links, never markup, player options or a command to play.
// Discover them in rendered assistant prose. Only a local gesture creates a remote element.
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
    if (value.length > 4096 || !/^https:\/\//i.test(value) || /[\s\x00-\x1f\\<>"`]/.test(value)) return;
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
      const link = caption.querySelector("a");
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

    function open() {
      if (active) active.close();
      if (api.privateGuide || S.asks.size || !unit.isConnected || document.hidden) return;
      const item = items[index], youtube = item.type === "YouTube", image = item.type === "Image";
      if (youtube && !HOLON.youtube) return;
      const screen = el("dialog","crt crt-screen"), stage = el("div","crt-stage");
      const medium = el(youtube ? "iframe" : image ? "img" : "video");
      const controls = el("div","crt-bar"), status = el("span","crt-type",item.type);
      const expand = button("crt-expand","Expand",resize), stop = button("crt-close","Close",()=>close(true));
      const note = el("div","crt-note","Loading from "+(youtube?"YouTube":item.host)+"…");
      let wide = false, closed = false;
      note.setAttribute("role","status");
      screen.setAttribute("aria-label",item.label);
      controls.append(status,el("span","crt-vent"),sourceLink(item),expand,stop);
      screen.append(controls,stage,note);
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
      active = {close,back};
      unit.hidden = true;
      unit.after(screen);
      screen.setAttribute("open","");
      expand.hidden = !screen.showModal;
      if (youtube) {
        medium.title = item.label;
        medium.referrerPolicy = "strict-origin-when-cross-origin";
        medium.setAttribute("sandbox","allow-scripts allow-same-origin allow-presentation");
        medium.allow = "encrypted-media; fullscreen; picture-in-picture";
        medium.allowFullscreen = true;
        medium.onload = () => { note.textContent = "If playback is blocked, open Source."; };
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
        note.textContent = "Couldn’t load this "+item.type.toLowerCase()+". Try Source or close and reload.";
        stage.appendChild(el("span","","Signal unavailable"));
      };
      if (screen.showModal && (log.clientHeight < 330 || screen.clientWidth < 236)) resize();
      medium.src = item.src;
      stage.appendChild(medium);
      stop.focus({preventScroll:true});
      if (!wide) screen.scrollIntoView({block:"nearest"});
    }
    return unit;
  }
  api.offerMedia = reply => {
    if (api.privateGuide) return;
    const items = discover(reply);
    if (items.length) reply.after(monitor(items));
  };
  const off = () => { if (active) active.close(); };
  api.closers.unshift(()=>active ? active.back() : false);
  window.addEventListener("pagehide",off);
  document.addEventListener("visibilitychange",()=>{if (document.hidden) off();});
  for (const event of ["session","stop","turn","mic","leaveChat"]) document.addEventListener("holon:"+event,off);
  document.addEventListener("holon:event",e=>{
    if (["confirm_request","holon_camera"].includes(e.detail.type)) off();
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
