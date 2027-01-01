// Only an idle workspace and a human gesture can open a grant. All
// observation and receipt text goes through textContent.
function livingDeck(ui){
  "use strict";
  const {page,call,begin,show,here,space,btn,row,heading,noteLine,panel,label,stamp,field,choice,checked,notice,api}=ui;
  const names={temperature:"Room temperature",humidity:"Humidity",light:"Illuminance",pressure:"Air pressure",
    presence:"Occupancy sensor",cpu:"CPU busy",memory:"Memory available",battery:"Battery",thermal:"Device thermal status"};
  const routes=["Overview","Senses","Dreams","Judgment","Standing Orders"];
  const hours=Array.from({length:24},(_,i)=>[String(i),("0"+i).slice(-2)+":00"]);
  function curve(l){
    const points=l.points,last=points[points.length-1],unit=l.unit;
    const values=points.map(x=>x[1]),min=Math.min.apply(null,values),max=Math.max.apply(null,values);
    const card=panel(names[l.metric]||l.metric),canvas=el("canvas","life-curve");
    card.append(label(l.source+" · "+(l.stale?"last known":"current")),el("strong","life-number",last[1]+" "+unit));
    canvas.width=720;canvas.height=158;
    const g=canvas.getContext("2d"),style=getComputedStyle(page);
    const accent=style.getPropertyValue("--accent").trim(),line=style.getPropertyValue("--line").trim();
    const start=last[0]-Math.max(3600000,last[0]-points[0][0]);
    g.strokeStyle=line;g.lineWidth=1.5;
    for(let i=0;i<4;i++){g.beginPath();g.moveTo(0,16+42*i);g.lineTo(720,16+42*i);g.stroke();}
    g.strokeStyle=g.fillStyle=accent;g.lineWidth=4;
    let prev=null;
    for(const sample of points){
      const x=8+704*(sample[0]-start)/(last[0]-start),y=max===min?79:142-126*(sample[1]-min)/(max-min);
      g.beginPath();
      if(prev&&sample[0]-prev.at<=360000){g.moveTo(prev.x,prev.y);g.lineTo(x,y);g.stroke();}
      else{g.arc(x,y,4,0,Math.PI*2);g.fill();}
      prev={x,y,at:sample[0]};
    }
    g.beginPath();g.arc(prev.x,prev.y,7,0,Math.PI*2);g.fill();
    canvas.setAttribute("aria-label",points.length+" observations. Range "+min+" to "+max+" "+unit);
    card.append(canvas,noteLine(stamp(start)+" – "+stamp(last[0])+" · "+min+" – "+max+" "+unit),
      noteLine(l.stale?"Reading unavailable or stale.":l.baseline==null?"Building a baseline.":"Recent median "+l.baseline+" · change "+l.delta+" "+unit));
    return card;
  }
  async function render(token,section){
    if(!routes.includes(section))section="Overview";
    const session=talkingIn;
    const valid=()=>here(token)&&session===talkingIn&&!S.busy&&!S.self&&!document.hidden;
    const jump=t=>show("Life",t);
    let pending=false;
    function action(title,fn,main){
      const b=el("button",main?"primary":"",title);b.type="button";
      b.onclick=async event=>{
        if(!event.isTrusted||!valid()||pending)return;
        pending=true;b.disabled=true;
        try{await fn();}
        catch(err){if(valid())notice(err.message||"Check the latest state and try again.",true);}
        finally{b.disabled=false;pending=false;}
      };
      return b;
    }
    function confirm(title,why,go){
      const b=action(title,()=>b.replaceWith(noteLine(why),action("Confirm "+title.toLowerCase(),go,true)));
      return b;
    }
    begin("Living Deck","Private to this workspace on this device");
    const nav=row();nav.classList.add("life-tabs");
    for(const name of routes){
      const b=btn(name,()=>jump(name));b.setAttribute("aria-pressed",String(section===name));nav.append(b);
    }
    page.append(nav);
    let data;
    try{data=(await call("life",{op:"status"})).life;}
    catch(err){if(valid())notice(err.message,true);return;}
    if(!valid()||!data)return;
    const p=data.prefs;
    const save=async (op,args,view)=>{
      const result=(await call("life",Object.assign({op,rev:data.rev},args||{}))).life;
      if(!valid())return;
      if(result.key){
        page.textContent="";
        begin("One-time event key","Store this key in the sending adapter. Anyone with it can submit this one kind of observation until revoked. This is the only time the key is shown.");
        const secret=field(page,"Bearer key",result.key,2,64);secret.readOnly=true;secret.autocomplete="off";secret.spellcheck=false;
        page.append(noteLine("POST http://127.0.0.1:"+result.port+"/holon-event · use the Authorization header. Keep the service on loopback."),action("Close and hide key",()=>jump(section)));
        return;
      }
      jump(view||section);
    };
    const banner=el("div","life-banner");
    const sigil=el("div","life-orbit",section==="Dreams"?"夢":section==="Senses"?"感":section==="Standing Orders"?"令":"息");
    sigil.setAttribute("aria-hidden","true");
    if(data.enabled&&!data.paused)sigil.classList.add("life-on");
    const copy=el("div");
    copy.append(label(!data.enabled?"Heartbeat off":data.paused?"Paused":p.mirror?"Companion · silent":"Heartbeat on"));
    if(section==="Overview")copy.append(noteLine(data.enabled?"Only the sources and procedures you enable can run.":"Enable Heartbeat to run these features. Your choices stay here while paused."));
    banner.append(sigil,copy,row(!data.enabled?btn("Open Heartbeat",()=>show("Heartbeat")):action(data.paused?"Resume here":"Pause here",()=>save(data.paused?"resume":"pause")),
        btn("Refresh",()=>jump(section))));
    page.append(banner);
    if(section==="Overview"){
      const recent=data.events.filter(x=>x.level==="brief"||x.level==="interrupt").slice(0,5);
      page.append(heading("What matters now"));
      if(!recent.length)page.append(noteLine("Nothing has crossed your threshold."));
      for(const x of recent)page.append(panel(x.text,x.why+"\n"+stamp(x.at)+" · "+x.level));
      if(recent.length)page.append(row(action("Mark reviewed",()=>save("read")),action("Read brief aloud",()=>{
        const text=recent.map(x=>x.text).join(". ");
        if(MOBILE&&WINDOW)WINDOW.postMessage({do:"readback",text});
        else if(!api.say||!api.say(text))throw Error("Local voice unavailable.");
      }),btn("Stop voice",()=>{if(api.hush)api.hush();if(MOBILE&&WINDOW)WINDOW.postMessage({do:"stop"});})));
      page.append(heading("What this deck can do"));
      const grid=el("div","life-grid");
      for(const c of data.caps){
        const card=panel(c.name);
        card.append(label(c.available?"Available":c.configured?"Unavailable":"Off"),noteLine(c.reason));
        if(c.last)card.append(noteLine("Last success · "+stamp(c.last)));
        grid.append(card);
      }
      page.append(grid,confirm("Clear observations","Permanently remove local curves, derived notes and event history. Source memories, grants and order receipts stay intact.",
        ()=>save("clear",{confirm:"delete local observations"})),
        confirm("Forget Living Deck here","Remove all Living Deck settings, derived records and grants here permanently. Your original memories, chat and Learned Skills stay intact.",
          ()=>save("forget",{confirm:"forget this profile"})));
    }
    if(section==="Senses"){
      page.append(heading("Last 24 hours"),noteLine("Breaks indicate missed readings. Device heat and room temperature are separate measurements. No microphone or camera access."));
      const grid=el("div","life-grid");
      for(const line of data.series)grid.append(curve(line));
      if(data.series.length)page.append(grid);
      else page.append(noteLine("No observations yet."));
      const card=panel("Local sources");
      const room=data.android?checked(card,"Sample available light, pressure, temperature and humidity sensors while Holon is visible",p.ambient):null;
      if(room)card.append(noteLine(data.caps.find(c=>c.name==="Room sensors").reason));
      const body=checked(card,"Sample device load, memory and battery where available",p.body);
      const threshold=field(card,"Room warning after 15 continuous minutes above this temperature in °C",String(p.threshold),0,5);
      card.append(action("Save sensing",()=>save("save",{prefs:Object.assign({},p,{ambient:!!room&&room.checked,body:body.checked,threshold:Number(threshold.value)})}),true));
      page.append(card);
      const external=panel("External sensors","Give a USB bridge or Home Assistant adapter a separate key for each measurement. One numeric reading per minute. Generating another key replaces the previous one.");
      for(const id of data.hooks)external.append(row(label(id),action("Disconnect "+id,()=>save("unhook",{id}))));
      const device=choice(external,"Adapter",[["usb","ESP32 · USB"],["home","Home Assistant"]],"usb");
      const sensor=choice(external,"Measurement",["temperature","humidity","pressure","light","presence"].map(k=>[k,names[k]]),"temperature");
      external.append(action("Create sensor key",()=>save("hook",{id:device.value,metric:sensor.value})));
      page.append(external);
    }
    if(section==="Dreams"){
      const card=panel("Overnight review","Once per local day from 03:00, when idle. Compare recent user statements here with local memories. Original messages and memories stay intact. Contradictions wait for verification.");
      const dreams=checked(card,"Review this workspace locally",p.dreams);
      card.append(row(action("Save Dreams",()=>save("save",{prefs:Object.assign({},p,{dreams:dreams.checked})}),true),
        p.dreams&&!data.paused&&data.enabled&&!data.reviewed&&action(data.requested?"Check progress":"Review now",()=>data.requested?jump(section):save("review")),
        btn("Open Reflection",()=>show("Reflection"))));
      page.append(card);
      const d=data.dream;
      if(d)page.append(panel("Morning brief · "+stamp(d.at),d.added+" new · "+d.linked+" links · "+d.disputed+" to check · "+d.archived+" archived · "+d.follow+" follow-ups · "+d.practice+" Reflection patterns"+(d.full?"\nDerived memory is full. Review before clearing observations.":"")));
      if(d)for(const l of d.lessons||[])page.append(noteLine(l.kind+" · "+l.stage+" · revision "+l.rev+" · "+l.wins+" of "+l.total+" verified"+(l.review?" · needs review":"")));
      for(const n of data.notes){
        const item=panel(n.text);
        item.append(label((n.archived?"Archived":n.confidence)+" · "+n.kind),
          noteLine(n.evidence.length+" sources · "+(n.verified?"Confirmed "+stamp(n.verified):"No human verification")));
        const proof=el("details");
        proof.append(el("summary","","Evidence and links"));
        for(const source of n.evidence)proof.append(noteLine("User · "+(source.at?stamp(source.at):source.turn)+" · reviewed "+stamp(source.reviewed)));
        for(const edge of n.edges)proof.append(noteLine(edge.type+" · "+edge.target));
        item.append(proof,row(action(n.archived?"Restore":"Archive",()=>save(n.archived?"restore":"archive",{id:n.id})),
          !n.archived&&confirm("Verify claim","Confirm this is accurate today. This updates only the derived note.",()=>save("verify",{id:n.id}))));
        page.append(item);
      }
    }
    if(section==="Judgment"){
      const card=panel("When to speak","Repeated signals stay quiet. Sustained room warnings can interrupt. On Android, when all active reviewers are quiet, the general Heartbeat notification stays silent too. Other useful changes wait for the brief. Equal start and end hours disable quiet hours.");
      const judge=checked(card,"Review new Curiosity findings and device issues from Heartbeat",p.judge);
      const interests=field(card,"Standing interests · one per line, up to 12",p.interests.join("\n"),4,684);
      const quiet=choice(card,"Quiet from",hours,String(p.quiet)),wake=choice(card,"Brief from",hours,String(p.wake));
      const mirror=checked(card,"Companion deck · keep Living Deck alerts silent here",p.mirror);
      const share=checked(card,"Let the configured chat model use supported or confirmed Dreams and inspect fresh sensor readings",p.share);
      card.append(noteLine("Temporary interests expire in seven days. They can help link a finding, never interrupt."+(data.inferred.length?"\n"+data.inferred.map(x=>x.name+" · until "+stamp(x.until)).join("\n"):"")));
      card.append(row(action("Save judgment",()=>save("save",{prefs:Object.assign({},p,{judge:judge.checked,interests:interests.value.split("\n").map(s=>s.trim()).filter(Boolean),
        quiet:Number(quiet.value),wake:Number(wake.value),mirror:mirror.checked,share:share.checked})}),true),btn("Device sync",()=>show("Continuity"))));
      page.append(card,heading("Decision history"));
      for(const event of data.events.slice(0,30))page.append(panel(event.level+" · "+stamp(event.at),event.text+"\n"+event.why));
    }
    if(section==="Standing Orders"){
      page.append(heading("Run history"));
      if(!data.orders.length)page.append(noteLine("No grants in this workspace."));
      for(const o of data.orders){
        const closed=o.revoked||o.until<=Date.now();
        const card=panel(o.title,o.trigger+" · "+o.resource+(o.ext?" · ."+o.ext:"")+(o.trigger==="daily"?" · "+o.hour+":00":"")+" → "+o.method);
        card.append(label((closed?"Ended":o.paused?"Paused":o.running?"Running":o.pending?"Queued":"Armed")+" · "+stamp(o.until)));
        for(const receipt of o.log){
          card.append(noteLine(stamp(receipt.at)+" · "+receipt.status+"\n"+receipt.text));
          for(const link of receipt.links||[]){
            const n=data.notes.find(x=>x.id===link.id);
            if(n&&!n.archived)card.append(noteLine(link.relation+" · "+n.text));
          }
        }
        card.append(closed?confirm("Remove receipt","Delete the history for this ended order.",()=>save("clearOrder",{id:o.id})):
          row(action(o.paused?"Resume":"Pause",()=>save(o.paused?"restart":"hold",{id:o.id})),action("Revoke",()=>save("revoke",{id:o.id}))));
        page.append(card);
      }
      const v=data.proposal||{};
      const card=panel(data.proposal?"Proposed by Holon":"Create an order","A grant stays on this device. No sending, editing, opening apps or arbitrary tools. Anything beyond the procedure waits for a new decision.");
      if(data.proposal)card.append(action("Dismiss proposal",()=>save("dismiss")));
      const title=field(card,"Name",v.title||"",0,80);
      const triggers=[["file","New or changed file"],["daily","Daily device report"],["hook","Incoming webhook"],["warm","Sustained room warning"]];
      if(data.android)triggers.push(["notice","Notification from one app"]);
      const when=choice(card,"When",triggers,v.trigger||"file");
      const resource=field(card,"Exact folder, webhook label or Android package",v.resource||"",0,80);
      const ext=choice(card,"Only this file type",[["txt","Text"],["md","Markdown"],["pdf","PDF"]],v.ext||"txt");
      const source=choice(card,"Temperature source",[["usb","USB"],["home","Home Assistant"]].concat(data.android?[["device","Phone sensor"]]:[]),v.resource||"usb");
      const hour=choice(card,"Local hour",hours,String(v.hour==null?8:v.hour));
      const method=choice(card,"Allowed procedure",[["review","Queue for review"],["record","Record silently"],["summarize","Summarize an excerpt with my model"]],v.method||"review");
      const options=(space().skills||[]).map((x,i)=>[String(i),x.name]);
      const skill=choice(card,"Optional Learned Skill · copy review criteria only",[["","None"]].concat(options),"");
      const guide=field(card,"Review criteria for the summary",v.guide||"",3,480);
      const compare=checked(card,"Compare the excerpt locally with Dreams. Flag possible contradictions here.",!!v.compare);
      skill.onchange=()=>{guide.value=skill.value===""?"":(space().skills[Number(skill.value)].steps||"").slice(0,480);};
      const days=field(card,"Expires in days · 1 to 90",String(v.days||7),0,2);
      const explain=noteLine(""),review=el("div");
      function setup(){
        const file=when.value==="file",read=file&&(data.pdf||ext.value!=="pdf");
        method.options[2].disabled=!read;
        if(!read&&method.value==="summarize")method.value="review";
        resource.parentNode.hidden=["daily","warm"].includes(when.value);ext.parentNode.hidden=!file;
        source.parentNode.hidden=when.value!=="warm";hour.parentNode.hidden=when.value!=="daily";
        compare.parentNode.hidden=skill.parentNode.hidden=guide.parentNode.hidden=method.value!=="summarize";
        explain.textContent=file?"One existing folder directly inside "+(data.android?"the deck workspace":"~/Holon")+". First scan ignores existing files. Up to 64 matching files. Two stable scans before handling a change.":
          when.value==="hook"?"A single-purpose key accepts event IDs only. Pausing invalidates the key.":
          when.value==="notice"?"Enable Android notification access first. Only app identity is used.":
          when.value==="daily"?"Record the latest Heartbeat time and issue count once a day.":"Requires 15 minutes above your room threshold with fresh readings.";
        review.textContent="";
      }
      when.onchange=ext.onchange=method.onchange=setup;setup();
      card.addEventListener("input",()=>{review.textContent="";});
      card.append(explain,action("Review grant",()=>{
        const order={title:title.value.trim(),trigger:when.value,resource:when.value==="warm"?source.value:resource.value.trim(),
          ext:ext.value,method:method.value,days:Number(days.value),compare:compare.checked,hour:Number(hour.value),guide:guide.value.trim()};
        if(!order.title||!Number.isInteger(order.days)||order.days<1||order.days>90)throw Error("Give the order a name and a duration of 1 to 90 days.");
        const target=order.trigger==="daily"?order.hour+":00":order.resource+(order.trigger==="file"?" · ."+order.ext:"");
        if(order.trigger==="file"&&!/^[a-zA-Z0-9_ -]{1,45}$/.test(order.resource))throw Error("Use one folder name without a path.");
        review.textContent="";
        const final=panel(order.title,order.trigger+" · "+target+" → "+order.method+" for "+order.days+" days");
        final.append(noteLine(order.method==="summarize"?"Sends up to 6,000 characters per new file and these criteria to the configured model. A copy of the summary stays here. Up to 12 model calls per day across this workspace. "+(order.compare?"Also compare locally with Dreams when enabled.":"")+"\n"+order.guide:"Local receipt only. No model call."));
        final.append(action("Grant on this device",()=>save("grant",{order}),true));
        review.append(final);
      }),review);
      page.append(card);
    }
  }
  return {render};
}
