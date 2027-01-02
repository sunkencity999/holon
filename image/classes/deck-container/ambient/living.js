// Living Presence. Each arm belongs to one window and workspace. Persist
// measurements only when requested, never prompts, frames, URLs or tool args.
function livingPresence(ui) {
  "use strict";
  const {page,show,begin,btn,primary,row,heading,noteLine,panel,stamp,checked,choice,field,notice,chat,here}=ui;
  const api=window.holon, now=()=>performance.now(), watch=(event,f)=>document.addEventListener("holon:"+event,e=>f(e.detail||{}));
  const routes=["native","file","browser","accessibility","visual"];
  const goals=["files","reminder","web","edit","recovery","general"];
  function kind(text) {
    return /retry|recover|dialog/i.test(text)?"recovery":/edit|replace|change|chart|slide/i.test(text)?"edit":
      /download|document|file|pdf|folder/i.test(text)?"files":/remind|calendar|alarm/i.test(text)?"reminder":
      /site|web|research|https:|search/i.test(text)?"web":"general";
  }
  function route(m) {
    const a=m.args||{}, n=m.name||"";
    if(/^(screen|computer|screenshot)$/.test(n))
      return n==="screenshot" || a.action==="screenshot" || a.x!=null ? "visual":"accessibility";
    if(/^(browser|web_|inspect_image)/.test(n))return "browser";
    if(/file|document|directory|_dir$|spreadsheet/.test(n))return "file";
    if(/^(native_action|device_status|display_status|set_volume|set_brightness|set_screen_timeout|set_system_toggle|media_key|set_timer|torch|mail|body_|buddy_control|get_time|deck_health|gdrive|calendar|contacts|open_app|notifications|read_messages|location|set_alarm)/.test(n))return "native";
    return "";
  }
  const key=()=> "holon.living.v1."+talkingIn;
  const read=()=>{try{const a=JSON.parse(localStorage.getItem(key()));if(a&&Array.isArray(a.runs))return a;}catch(e){}return {runs:[]};};
  function save(data) {
    try{localStorage.setItem(key(),JSON.stringify(data));return true;}
    catch(e){meta("Living Presence · local storage unavailable","warn");return false;}
  }
  let trial=null, activeJob="", transcript=null, task="", stopAt=null, first=true;
  const requestTools=new Map();
  function preference(data,goal) {
    // Only reviewed local outcomes inform advice. No model ever grants itself
    // a better score by printing a success message.
    const candidates=routes.map(name=>{
      const sample=data.runs.filter(x=>x.goal===goal&&(x.route===name||x.review==="failed"&&x.lastFailure===name)&&["verified","failed"].includes(x.review)).slice(-12);
      const wins=sample.filter(x=>x.review==="verified").length;
      return {name,wins,score:(wins+1)/(sample.length+2)};
    }).filter(x=>x.wins>=2&&x.score>=.65);
    candidates.sort((a,b)=>b.score-a.score);
    return candidates.length ? candidates[0].name : "";
  }
  function beforeSend(text) {
    task=kind(text);
    if(S.busy){transcript=null;if(trial)trial.record.steers++;}
  }
  function prepare(start) {
    const d=read();
    activeJob=start.id;
    const category=d.on&&goals.includes(d.scenario)?d.scenario:task;
    try{if(localStorage.getItem("holon.directFirst.v1."+talkingIn)==="off")start.directFirst=false;}catch(ignored){}
    if(start.private){release();transcript=null;activeJob="";return;}
    if(MOBILE&&start.mode!=="pre"&&armed)release();
    if(start.mode!=="guide"){
      if(d.adapt)start.route=preference(d,category);
      if(armed){
        start.observe=MOBILE?"controls":"window";
        signalText.textContent=MOBILE?"Waiting for an app read":"Sharing one window";
      }
      if(d.cues!==false)start.cues=true;
    }
    if(start.mode==="guide")release();
    if(d.on){
      const record={at:Date.now(),goal:category,cold:first,mode:start.mode,steps:0,failed:0,approvals:0,steers:0,
        route:"",review:"pending",source:MOBILE?"android":"desktop"};
      if(transcript!=null)record.speech=transcript;
      trial={record,t0:now(),job:start.id,space:talkingIn,battery:battery&&battery.level};
      first=false;
    }
    transcript=null;
    requestTools.clear();stopAt=null;

    cue("thinking");
  }
  const ms=t=>Math.max(0,Math.round(now()-t));
  function finish(result,m) {
    if(trial && trial.space===talkingIn && read().on){
      const d=read(), r=trial.record;
      r.elapsed=ms(trial.t0);r.result=result;
      if(stopAt!=null)r.stopAck=ms(stopAt);
      if(m && m.stats && Number.isFinite(m.stats.eval_count))r.outputTokens=m.stats.eval_count;
      if(m && m.context && Number.isFinite(m.context.used))r.context=m.context.used;
      if(performance.memory)r.pageHeapMiB=Math.round(performance.memory.usedJSHeapSize/1048576);
      if(battery && trial.battery!=null)r.batteryDelta=Math.round((trial.battery-battery.level)*100);
      d.runs=d.runs.slice(-89).concat(r);save(d);
    }
    trial=null;activeJob="";stopAt=null;requestTools.clear();
    release();cue(result==="answered"?"complete":"paused");
  }
  let battery;
  function batteryMeter(){if(navigator.getBattery)navigator.getBattery().then(b=>{battery=b;}).catch(()=>{});}
  watch("transcript",m=>{if(Number.isFinite(m.released))transcript=ms(m.released);});
  watch("event",m=>{
    if(!activeJob || (m.job && m.job!==activeJob))return;
    const r=trial && trial.record;
    if(r){
      if(m.type==="confirm_request")r.approvals++;
      if(m.type==="tool_call"){
        const how=route(m);
        r.steps++;requestTools.set(m.id,how);
        if(r.firstAction==null)r.firstAction=ms(trial.t0);
      }
      if(m.type==="tool_result"){
        if(m.failed || ["blocked","error","skipped"].includes(m.status)){
          r.failed++;r.lastFailure=requestTools.get(m.id)||"";
        }else if(requestTools.get(m.id)){
          r.route=requestTools.get(m.id);
          if(r.firstUseful==null)r.firstUseful=ms(trial.t0);
        }
      }
      if((m.type==="token"||m.type==="tool_call")&&r.firstResponse==null)r.firstResponse=ms(trial.t0);

      if(m.type==="holon_target"&&r.firstMarker==null)r.firstMarker=ms(trial.t0);
      if(["holon_target","holon_marker","browser_screenshot","holon_observed"].includes(m.type)&&r.firstVisual==null)r.firstVisual=ms(trial.t0);
    }
    if(m.type==="holon_marker")mark(m);
    if(m.type==="holon_observed"&&armed)cue("observing");
    if(m.type==="holon_unobserved"){release();meta("Shared view ended.");}
    if(m.type==="holon_observed"&&armed)signalText.textContent="Change "+m.sequence+" · "+(MOBILE?"controls":"window");
    if(m.type==="holon_replan"){cue("locating");requestTools.clear();if(r)r.route="";}
    if(m.type==="done"||m.type==="error"){
      const ok=m.type==="done"&&!m.aborted&&stopAt==null;
      finish(ok?"answered":m.type==="error"?"error":"stopped",m);
      if(ok)resumeVoice();else endVoice();
    }
  });
  watch("stop",()=>{if(stopAt==null)stopAt=now();release();endVoice();cue("paused");});
  function reset() {
    if(activeJob)finish("interrupted");
    release();endVoice();clearMarker();transcript=null;
  }
  for(const e of ["disconnect","session"])watch(e,reset);
  window.addEventListener("pagehide",reset);
  function lab(d){
    page.append(heading("Performance lab"));
    const enabled=checked(page,"Keep the last 90 runs in this workspace on this device",!!d.on);
    enabled.onchange=()=>{save(Object.assign(read(),{on:enabled.checked}));if(enabled.checked)batteryMeter();show("Living");};
    const adapt=checked(page,"Suggest routes from my verified outcomes",!!d.adapt);
    adapt.onchange=()=>save(Object.assign(read(),{adapt:adapt.checked}));
    page.append(noteLine("Records timings, route, counts and outcome. No prompt or screen content. After two verified successes, a reliable route can be suggested for similar tasks. Permissions stay local."));
    if(d.on){
      const type=choice(page,"Benchmark task",[["auto","Detect from request"],["files","Find or download a document"],["reminder","Set a reminder"],["web","Research"],["edit","Edit a slide or document"],["recovery","Unexpected dialog"],["general","Other"]],d.scenario||"auto");
      type.onchange=()=>{save(Object.assign(read(),{scenario:type.value}));show("Living");};
      if(type.value!=="auto")page.append(noteLine("Suggested route · "+(preference(d,type.value)||"collecting evidence")));
    }
    if(!d.runs.length)return;
    const runs=d.runs.filter(x=>!d.scenario||d.scenario==="auto"||x.goal===d.scenario);
    const verified=runs.filter(x=>x.review==="verified").length, rejected=runs.filter(x=>x.review==="failed").length;
    const card=panel("Median / p95",runs.length+" runs · "+verified+" verified · "+rejected+" rejected");
    if(verified+rejected)card.append(noteLine("Success among rated runs · "+Math.round(100*verified/(verified+rejected))+"%"));
    const intervention=runs.reduce((n,x)=>n+x.steers+x.approvals,0);
    card.append(noteLine(intervention+" corrections and review requests · "+runs.filter(x=>x.cold).length+" first turns after page load"));
    for(const [k,title] of [["speech","Release to transcript"],["firstResponse","First response"],["firstVisual","First visual signal"],["firstAction","First tool request"],["firstUseful","First successful tool"],["firstMarker","First confirmed target"],["elapsed","Total turn"],["stopAck","Stop to acknowledgement"]]){
      const a=runs.filter(r=>k!=="firstMarker"||r.target===true).map(r=>r[k]).filter(Number.isFinite).sort((a,b)=>a-b);
      if(a.length)card.append(noteLine(title+" · "+a[Math.ceil(.5*a.length)-1]+" / "+a[Math.ceil(.95*a.length)-1]+" ms · n="+a.length));
    }
    page.append(card);
    for(const r of runs.slice(-6).reverse()){
      const c=panel(stamp(r.at)+" · "+r.goal+" · "+r.result,r.elapsed+" ms · "+(r.route||"no successful route")+" · "+r.steps+" calls · "+r.failed+" failed · "+r.approvals+" reviews · "+r.steers+" corrections");
      const detail=[];
      if(r.outputTokens!=null)detail.push(r.outputTokens+" tokens out");
      if(r.context!=null)detail.push(r.context+" context tokens");
      if(r.pageHeapMiB!=null)detail.push(r.pageHeapMiB+" MiB page heap");
      if(r.batteryDelta!=null)detail.push("Battery change "+(-r.batteryDelta)+" pp");
      if(detail.length)c.append(noteLine(detail.join(" · ")));
      function rate(v){
        const latest=read(),match=latest.runs.find(x=>x.at===r.at);
        if(match){match.review=v;save(latest);show("Living");}
      }
      if(r.firstMarker!=null)c.append(row(btn(r.target===true?"✓ Target correct":"Target correct",()=>{
        const data=read(),match=data.runs.find(x=>x.at===r.at);
        if(match){match.target=true;save(data);show("Living");}
      }),btn(r.target===false?"✓ Wrong target":"Wrong target",()=>{
        const data=read(),match=data.runs.find(x=>x.at===r.at);
        if(match){match.target=false;save(data);show("Living");}
      })));
      c.append(row(btn(r.review==="verified"?"✓ Verified":"I verified it",()=>rate("verified")),btn(r.review==="failed"?"✓ Failed":"Failed",()=>rate("failed")),btn("Reset rating",()=>rate("pending"))));page.append(c);
    }
    page.append(row(btn("Export measurements",()=>{const f=field(page,"Local measurements · JSON",JSON.stringify(runs),6,64000);f.readOnly=true;f.select();}),
      btn("Clear measurements",()=>{save(Object.assign(read(),{runs:[]}));show("Living");})));
  }

  // The browser picker owns the stream. Only a window is eligible. The first
  // frame is full, later frames are bounded to the changed rectangle. No
  // audio track, disk cache, model polling or capture on a restored page.
  const bar=el("div","living-bar"), signalText=el("span","",""), orb=el("i","living-orb");
  bar.hidden=true;bar.setAttribute("role","status");
  const end=el("button","","End");end.type="button";
  end.onclick=()=>{
    if(S.busy||voice)stopTurn();
    if(api.hush)api.hush();
    if(!S.busy)reset();
  };
  bar.append(orb,signalText,end);
  const marker=el("div","living-marker"), screen=el("canvas"),target=el("i"),caption=el("span");
  const picture=el("div","living-picture");picture.append(screen,target);
  marker.append(picture,caption);marker.hidden=true;
  document.body.append(bar,marker);
  let armed=false, video, stream, captureTimer, previous, limit, sequence=0, epoch=0, markerTimer, nativeWindow;
  const native=window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.holonWindowShare;
  function release(){
    if(armed&&activeJob&&ws&&ws.readyState===1){
      try{ws.send(JSON.stringify({type:"holon_unobserve",job:activeJob}));}catch(e){/* already disconnected */}
    }
    ++epoch;armed=false;sequence=0;previous=null;
    clearTimeout(captureTimer);clearTimeout(limit);
    if(stream)stream.getTracks().forEach(t=>t.stop());
    if(nativeWindow)native.postMessage({op:"close",id:nativeWindow}).catch(()=>{});
    nativeWindow=null;stream=null;
    if(video){video.srcObject=null;video=null;}
    screen.width=screen.height=0;
    clearMarker();bar.hidden=!voice;
  }
  async function arm(token){
    if(S.mode==="guide"||!S.link||S.busy)throw Error("Use a connected tool mode first.");
    if(MOBILE && (S.mode||"pre")!=="pre")throw Error("Choose Ask before observing a phone app.");
    release();const own=epoch;
    if(!MOBILE){
      try{
        if(native){
          const id=await native.postMessage({op:"select"});
          if(!id||own!==epoch||!here(token)){
            if(id)native.postMessage({op:"close",id});
            return;
          }
          nativeWindow=id;
        }else{
          if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia)throw Error("Use a desktop browser with a window picker.");
          const feed=await navigator.mediaDevices.getDisplayMedia({audio:false,video:{displaySurface:"window",frameRate:{ideal:2,max:4}},monitorTypeSurfaces:"exclude",selfBrowserSurface:"exclude"});
          const track=feed.getVideoTracks()[0];
          if(own!==epoch||!here(token)||!track||!track.getSettings||track.getSettings().displaySurface!=="window"){
            feed.getTracks().forEach(t=>t.stop());throw Error("Choose one window. Whole monitors and browser tabs are excluded.");
          }
          stream=feed;
          track.onended=()=>{if(epoch===own)release();};
          video=el("video");video.muted=true;video.playsInline=true;video.srcObject=feed;
          await video.play();
        }
      }catch(e){if(own===epoch)release();throw e;}
    }
    if(own!==epoch||!here(token)||document.hidden){if(own===epoch)release();return;}
    armed=true;limit=setTimeout(release,120000);
    chat();bar.hidden=false;end.hidden=false;signalText.textContent="Next turn · "+(MOBILE?"app controls":"shared window");
  }
  async function sample(){
    const own=epoch, job=activeJob;
    if(!armed||!job||MOBILE)return;
    if(document.hidden||!S.busy)return release();
    if(S.asks.size){captureTimer=setTimeout(sample,450);return;}
    try{
      let frame=video;
      if(nativeWindow) {
        const bytes=await native.postMessage({op:"frame",id:nativeWindow});
        frame=new Image();
        const buffer=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));
        const url=URL.createObjectURL(new Blob([buffer],{type:"image/jpeg"}));
        try{await new Promise((ok,no)=>{frame.onload=ok;frame.onerror=no;frame.src=url;});}
        finally{URL.revokeObjectURL(url);}
      }
      if(own!==epoch||job!==activeJob)return;
      if(document.hidden||!ws||ws.readyState!==1||!S.busy||!frame)return release();
      if(S.asks.size){captureTimer=setTimeout(sample,450);return;}
      const w=frame.videoWidth||frame.width,h=frame.videoHeight||frame.height;
      if(!w||!h)return release();
      const scale=Math.min(1,1024/Math.max(w,h)), W=Math.max(1,Math.round(w*scale)),H=Math.max(1,Math.round(h*scale));
      if(W!==screen.width||H!==screen.height){screen.width=W;screen.height=H;previous=null;}
      const c=screen.getContext("2d",{willReadFrequently:true});
      c.drawImage(frame,0,0,W,H);
      const current=c.getImageData(0,0,W,H).data;
      const crop=livingDelta(previous,current,W,H);
      if(crop&&ws.bufferedAmount<300000){
        const canvas=el("canvas");
        canvas.width=crop.w;canvas.height=crop.h;
        canvas.getContext("2d").drawImage(screen,-crop.x,-crop.y);
        const image=canvas.toDataURL("image/jpeg",.78).split(",")[1];
        if(image && image.length<=700000){
          clearMarker();
          ws.send(JSON.stringify({type:"holon_observation",job,sequence:++sequence,width:W,height:H,crop,image}));
          previous=current;
        }else throw Error("Window frame too large");
      }
      if(sequence>=60){meta("Shared window reached its change limit.");return release();}
      captureTimer=setTimeout(sample,900);
    }catch(e){
      if(own===epoch){release();meta("Window sharing ended. Choose the window again to retry.","warn");}
    }
  }
  function clearMarker(){clearTimeout(markerTimer);marker.hidden=true;}
  function mark(m){
    if(!armed || !screen.width || read().cues===false || m.sequence!==sequence || !Number.isFinite(m.x)||!Number.isFinite(m.y))return;
    if(trial&&trial.record.firstMarker==null)trial.record.firstMarker=ms(trial.t0);
    const prior=target.getBoundingClientRect();
    const animate=!marker.hidden&&target.animate&&!matchMedia("(prefers-reduced-motion: reduce)").matches;
    marker.style.width="min(72vw,600px,"+Math.max(14,48*screen.width/screen.height)+"vh)";
    target.style.left=Math.min(100,Math.max(0,m.x*100))+"%";
    target.style.top=Math.min(100,Math.max(0,m.y*100))+"%";
    caption.textContent=String(m.label||"Look here").slice(0,90);
    marker.hidden=false;
    if(animate){
      const next=target.getBoundingClientRect();
      target.animate([{transform:"translate(-50%,-50%) translate("+(prior.left-next.left)+"px,"+(prior.top-next.top)+"px)"},
        {transform:"translate(-50%,-50%)"}],{duration:320,easing:"ease-out"});
    }
    clearTimeout(markerTimer);markerTimer=setTimeout(clearMarker,4800);
  }
  marker.onclick=clearMarker;
  let cueTimer;
  function cue(p){
    if(!armed&&!voice&&read().cues===false)return;
    bar.dataset.motion=p;clearTimeout(cueTimer);
    if(!armed&&!voice){
      bar.hidden=false;end.hidden=true;
      signalText.textContent=({complete:"Turn finished",paused:"Paused",thinking:"Thinking",acting:"Acting",locating:"Locating",asking:"Review",speaking:"Speaking",hearing:"Listening",observing:"Observing",teaching:"Look here",uncertain:"Checking"})[p]||p;
      cueTimer=setTimeout(()=>{if(!armed&&!voice)bar.hidden=true;},p==="complete"?1300:2100);
    }else{bar.hidden=false;end.hidden=false;}
  }
  let lastCue="";
  watch("paint",state=>{
    const p=state.cognition==="verify"?"uncertain":state.cognition==="reconsider"?"locating":state.presence;
    if(lastCue===p)return;
    lastCue=p;if(activeJob&&!["listening","offline"].includes(p))cue(p);
  });
  watch("event",m=>{
    if(!activeJob)return;
    if(m.type==="tool_call"){
      const action=(m.args||{}).action;
      cue(/^(see|read|screenshot)$/.test(action)||m.name==="window_view"?"observing":
        /^(point|move|locate)$/.test(action)||m.name==="point_window"?"locating":"acting");
    }
    if(m.type==="tool_result"&&(m.failed||m.status==="skipped"||m.status==="blocked"))cue("uncertain");
    if(m.type==="holon_marker")cue("teaching");
    if(m.type==="holon_target")cue(m.teaching?"teaching":"acting");
  });

  let voice=null, loopTimer, silenceCheck, expiry, audioCtx, lastSound=0;
  function endVoice(){
    const held=voice && speech && speech.live;
    voice=null;clearInterval(silenceCheck);clearTimeout(loopTimer);clearTimeout(expiry);
    if(audioCtx){audioCtx.close().catch(()=>{});audioCtx=null;}
    if(V.held==="hands-free")V.held=false;
    if(held&&api.hush&&S.saying)api.hush();
    if(held && V.state!=="idle")discardSpeech();
    if(!armed)bar.hidden=true;
  }
  function sound(level){
    if(voice && V.state==="recording" && level>.12)lastSound=now();
  }
  watch("level",sound);
  watch("phrase",()=>{
    if(voice&&speech&&speech.live&&V.state==="recording")lastSound=now()-1100;
  });
  watch("partial",m=>{
    if(!voice||!speech||!speech.live||V.state!=="recording")return;
    if(m.text&&voice.partial!==m.text){lastSound=now();voice.partial=m.text;}signalText.textContent="Hearing · "+String(m.text||"").slice(-55);
  });
  watch("mic",m=>{
    if(!voice)return;
    if(audioCtx){audioCtx.close().catch(()=>{});audioCtx=null;}
    if(!m.stream)return;
    try{
      audioCtx=new (window.AudioContext||window.webkitAudioContext)();
      const node=audioCtx.createAnalyser();node.fftSize=512;
      audioCtx.createMediaStreamSource(m.stream).connect(node);
      const bytes=new Uint8Array(node.fftSize);
      voice.read=()=>{
        node.getByteTimeDomainData(bytes);
        let peak=0;for(const b of bytes)peak=Math.max(peak,Math.abs(b-128));
        sound(peak/80);
      };
    }catch(e){endVoice();}
  });
  function resumeVoice(){
    if(!voice)return;
    clearTimeout(loopTimer);
    loopTimer=setTimeout(()=>{
      if(!voice)return;
      if(S.saying||S.voiceLoop==="speaking"){resumeVoice();return;}
      if(!canListen()){endVoice();return;}
      listen();
    },850);
  }
  function canListen(){
    return !document.hidden && document.hasFocus() && !S.busy && !S.saying && !S.asks.size && S.link &&
      V.state==="idle"&&!V.held&&!box.value.trim()&&!S.voiceLoop&&V.set.ptt_release==="send"&&
      (S.mode==="guide"||S.mode==="step")&&(!voice||voice.mode===S.mode);
  }
  function listen(){
    lastSound=0;voice.read=null;voice.partial="";V.held="hands-free";bar.hidden=false;end.hidden=false;
    signalText.textContent="Listening · speak then pause";
    const t=now();talkStart();if(speech)speech.live=true;
    clearInterval(silenceCheck);
    silenceCheck=setInterval(()=>{
      if(!voice||!speech||!speech.live||box.value||!S.link||voice.mode!==S.mode||S.asks.size||S.voiceLoop||S.saying){endVoice();return;}
      if(voice.read)voice.read();
      if(V.state==="recording" && lastSound && now()-lastSound>1150){
        clearInterval(silenceCheck);signalText.textContent="Finishing speech";
        V.held=false;talkStop(false);
        loopTimer=setTimeout(()=>{if(!S.busy)endVoice();},18000);
      }else if(now()-t>30000 || (!lastSound&&now()-t>10000) || V.state==="idle")endVoice();
    },100);
  }
  function beginVoice(){
    if(!canListen()||!V.ears.available||api.privateGuide)throw Error("Choose Show me or Step, set release to Send and check the mic. Start with an empty composer.");
    release();chat();voice={mode:S.mode};expiry=setTimeout(endVoice,300000);listen();
  }
  watch("turn",()=>{if(voice){clearTimeout(loopTimer);signalText.textContent="Working · mic closed";}});
  watch("leaveChat",()=>{endVoice();if(armed)release();});
  window.addEventListener("blur",()=>{if(voice)endVoice();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){endVoice();if(!MOBILE)release();}});
  function accept(take,text){
    if(!take||!take.live)return true;
    if(!voice||document.hidden||!document.hasFocus()||voice.mode!==S.mode||S.asks.size||box.value||S.busy||S.saying||S.voiceLoop||!S.link||api.privateGuide||V.set.ptt_release!=="send" ||
      !text.trim()||/^(?:stop|cancel|stop listening|end session)[.?!]*$/i.test(text.trim())){endVoice();return false;}
    return true;
  }
  function render(token){
    begin("Living Presence","Share one view, steer while Holon works and check the result.");
    const d=read();
    const banner=panel("One turn · up to two minutes",MOBILE?
      "In Ask, follow the first ordinary app window read by the screen tool. Changes to control labels can go to your model. Editing, protected apps, switching windows or takeover end observation.":
      "Choose one window. Your configured model can receive the initial image and changed areas during your next turn. Private information may be visible. Close sensitive windows first.");
    banner.classList.add("living-banner");
    banner.append(row(primary(MOBILE?"Follow app changes":"Choose a window",()=>arm(token)),btn("Device sync",()=>show("Continuity"))));
    page.append(banner);
    const visuals=checked(page,"Show animated guidance and activity cues",d.cues!==false);
    visuals.onchange=()=>{save(Object.assign(read(),{cues:visuals.checked}));if(!visuals.checked){clearMarker();bar.hidden=true;}};
    page.append(heading("Hands-free · foreground only"),noteLine("Choose Show me for conversation or Step for reviewed tools. Set mic release to Send. Each pause sends a question. Turn on spoken replies for voice output. Stop, switching away, silence or five minutes ends listening. Speech never approves a step."),
      row(btn("Start hands-free",beginVoice)));
    lab(d);
  }
  if(read().on)batteryMeter();
  function suggest(text){
    const data=read();
    if(!data.adapt||api.privateGuide)return "";
    return preference(data,kind(text));
  }
  return {render,suggest,prepare,beforeSend,accept,started:start=>{if(armed&&!MOBILE&&activeJob===start.id)sample();},sync:token=>continuity(ui,token)};
}

// Sampling at four-pixel intervals ignores tiny codec noise. Keep some context
// around edits so a small text or toggle change remains interpretable.
function livingDelta(before,after,w,h) {
  if(!before)return {x:0,y:0,w,h};
  let x0=w,x1=0,y0=h,y1=0,count=0;
  for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4){
    const k=(y*w+x)*4;
    if(Math.abs(before[k]-after[k])+Math.abs(before[k+1]-after[k+1])+Math.abs(before[k+2]-after[k+2])<72)continue;
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);count++;
  }
  if(count<4)return null;
  const x=Math.max(0,x0-48),y=Math.max(0,y0-48);
  return {x,y,w:Math.min(w,x1+52)-x,h:Math.min(h,y1+52)-y};
}
