// The form belongs to the user. Live receipts update telemetry without
// overwriting an edit or writing default values to a newly connected robot.
function stackChan(ui,token){
  "use strict";
  const {page,call,begin,here,btn,primary,row,checked,choice,notice,label,noteLine,heading}=ui;
  const valid=()=>here(token)&&!S.self;
  const controls={},actions=[];
  let online=false,waiting=false,current=null,generation=0;
  begin("StackChan");
  const head=el("div","buddy-head"),face=el("div","buddy-face"),status=el("div");
  face.setAttribute("aria-hidden","true");
  face.append(el("i"),el("i"));
  const link=label("PRE Buddy · USB"),title=el("strong","","Checking the robot…"),activity=noteLine("");
  status.append(link,title,activity);head.append(face,status);
  const form=el("div","buddy-controls"),signal=noteLine(""),tools=row();
  const idle=noteLine("Connect StackChan with a USB data cable. Select it below to check its identity. Reconnecting a paired body never installs firmware.");
  const captions={ready:"Ready",listening:"Listening",transcribing:"Transcribing",thinking:"Thinking",speaking:"Speaking",error:"Voice unavailable · try again"};
  page.append(head,idle,tools,form);
  function toggle(){
    actions.forEach(b=>b.disabled=!online||waiting);
    Object.values(controls).forEach(c=>c.disabled=!online||waiting);
  }
  function action(container,text,run,main){
    const b=(main?primary:btn)(text,run);actions.push(b);container.append(b);return b;
  }
  const mute=action(tools,"Mute wake word",()=>send("save",{voice:!current.voice}),true);
  action(tools,"Look up",()=>send("look"));
  action(tools,"Center",()=>send("rest"));
  action(tools,"Test speaker",()=>send("speak"));
  const tabs=["Character & light","Voice & movement","Wireless controller"].map(text=>{
    const card=el("div","studio-card");card.append(heading(text));form.append(card);return card;
  });
  function select(parent,k,name,values){
    controls[k]=choice(parent,name,values.map(v=>[v,v[0].toUpperCase()+v.slice(1)]),values[0]);
  }
  function range(parent,k,name,max){
    const tag=el("label"),text=el("span"),slider=el("input");
    slider.type="range";slider.min="0";slider.max=max;
    slider.setAttribute("aria-label",name);
    slider.oninput=()=>{text.textContent=name+" · "+slider.value;};
    tag.append(text,slider);parent.append(tag);controls[k]=slider;
  }
  select(tabs[0],"character","Character",["sage","sprout","sentinel"]);
  select(tabs[0],"led_color","LED ring",["auto","purple","cyan","blue","green","yellow","amber","red","white","off"]);
  range(tabs[0],"led_brightness","Brightness",255);
  controls.inverted=checked(tabs[0],"Rotate the face 180°",false);
  tabs[1].append(noteLine("Say “Hi, ESP” and pause for the listening face. Holon sends the question to your configured model. Voice keeps four exchanges in memory. It can check local time and robot status. It cannot use private apps or approve actions."));
  const voiceWeb=choice(tabs[1],"Public web answers",[
    ["off","Off"],["ask","Only when asked to search"],["auto","When current facts are needed"]],"auto");
  voiceWeb.onchange=()=>send("options",{voiceWeb:voiceWeb.value});
  tabs[1].append(noteLine("Anyone nearby can ask. A lookup shares terms from this question with Brave or DuckDuckGo. If blocked, Holon can try Google News or Wikipedia. Earlier turns stay out of searches."));
  const voiceContext=checked(tabs[1],"Read chats and memory aloud",false);
  voiceContext.onchange=()=>send("options",{voiceContext:voiceContext.checked});
  tabs[1].append(noteLine("Anyone within earshot could hear personal details. Holon sends recent messages and relevant excerpts from all chats and memory to your configured model. Voice cannot edit them."));
  range(tabs[1],"volume","Volume",100);
  for(const [k,t] of [["ambient","React to chat and tool activity"],["idle_anim","Look around when idle"],
    ["thinking_anim","Move while thinking"],["boot_chime","Play startup chime"]])controls[k]=checked(tabs[1],t,false);
  tabs[2].append(signal,noteLine("Press A on the M5 remote for joystick mode. Match the channel and receiver ID, or use broadcast ID 0. Move the stick to check reception."));
  controls.remote=checked(tabs[2],"Accept paired remote",false);
  controls.channel=choice(tabs[2],"Channel",Array.from({length:13},(_,i)=>[i+1,i+1]),1);
  const target=el("label","","Receiver ID"),id=el("input");
  id.type="number";id.min="1";id.max="255";target.append(id);tabs[2].append(target);controls.id=id;
  const bottom=row();
  action(bottom,"Apply changes",()=>{
    const patch={};
    for(const [k,c] of Object.entries(controls)){
      const v=c.type==="checkbox"?c.checked:typeof current[k]==="number"?Number(c.value):c.value;
      if(v!==current[k])patch[k]=v;
    }
    return Object.keys(patch).length?send("save",patch):notice("Already up to date.");
  },true);
  bottom.append(btn("Reload from robot",()=>send("status",null,true)));
  bottom.classList.add("buddy-actions");page.append(bottom);
  const {field,mobile}=ui;
  // Save this separately from the hardware controls. The bridge echoes
  // accepted settings. A poll must never reset a form during editing.
  const speech=el("details","buddy-speech"),source=noteLine("");
  speech.append(el("summary","","Speaking voice"),source);
  tabs[1].append(speech);
  const style=choice(speech,"Voice engine",[
    ["system","System · offline"],["natural",mobile?"Natural · best installed offline":"Natural · local Piper"],
    ["premium",mobile?"Premium · high quality offline":"Premium · high quality Piper"],
    ["remote","Remote · enrolled HTTPS server"]],"system");
  const warning=noteLine("Remote shares spoken text, including private replies, with the server in voice.json. Only choose it for a server you trust.");
  speech.append(warning);
  const personality=choice(speech,"Cadence",[["neutral","Neutral"],["character","Follow character"],["sage","Sage · measured"],["sprout","Sprout · lively"],["sentinel","Sentinel · deliberate"]],"neutral");
  const name=!mobile&&/Mac/.test(navigator.platform)&&choice(speech,"macOS system voice",["default","Samantha","Daniel","Karen","Moira"].map(v=>[v,v]),"default");
  const controlsVoice={engine:style,profile:personality};
  if(name)controlsVoice.voice=name;
  for(const [k,t,min,max,unit] of [["rate","Speed",80,120,"%"],["pitch","Pitch",90,110,"%"],["pause","Sentence pause",0,500," ms"]]){
    const wrap=el("label"),caption=el("span"),input=el("input");
    input.type="range";input.min=min;input.max=max;input.step=k==="pause"?10:1;
    input.setAttribute("aria-label",t);
    input.oninput=()=>caption.textContent=t+" · "+input.value+unit;
    controlsVoice[k]=input;wrap.append(caption,input);speech.append(wrap);
  }
  controlsVoice.clear=checked(speech,"Level speech for the small speaker",false);
  controlsVoice.sync=checked(speech,"Match local deck speech to this cadence",false);
  controlsVoice.words=field(speech,"Pronunciations · one per line","","3",400);
  controlsVoice.words.placeholder="Holon=Hoh lon";
  speech.append(noteLine("Up to 12 pronunciations. Unavailable voices fall back to local speech."+(mobile?"":" Local Piper requires the optional deck voice.")));
  let speakerId,modified=false,expected=null,prior="";
  function reflectVoice(){
    warning.hidden=style.value!=="remote";
    if(name)name.disabled=style.value!=="system";
  }
  speech.addEventListener("input",()=>{modified=true;reflectVoice();});
  speech.addEventListener("change",()=>{modified=true;reflectVoice();});
  action(speech,"Save voice",()=>{
    const value={voice:"default"};
    for(const [k,c] of Object.entries(controlsVoice))value[k]=c.type==="checkbox"?c.checked:c.type==="range"?Number(c.value):c.value;
    if(value.words.split(/\r?\n/).length>12||value.words.split(/\r?\n/).some(l=>l.trim()&&!/^[^=]{1,32}=.{1,48}$/.test(l)))return notice("Use up to 12 lines of word=pronunciation.",true);
    expected=value;modified=false;
    return send("options",{speech:value});
  },true);
  action(speech,"Preview saved voice",()=>send("speak"));
  action(speech,"Stop voice",()=>send("rest"));
  function profile(s){
    const options=s.options||{},p=options.speech;
    speech.hidden=!p;
    if(!p)return;
    const id=(s.inventory||{}).selected||"";
    if(id!==speakerId){speakerId=id;modified=false;expected=null;prior="";}
    if(expected&&Object.keys(expected).every(k=>expected[k]===p[k])){
      expected=null;notice("Voice confirmed by the bridge.");
    }
    source.textContent=expected?"Waiting for voice confirmation…":options.speaker==="fallback"?"Last reply used a local fallback. Check the selected voice.":"Last voice · "+(options.speaker||"idle");
    if(!modified&&!expected&&JSON.stringify(p)!==prior){
      prior=JSON.stringify(p);
      for(const [k,c] of Object.entries(controlsVoice)){
        if(c.type==="checkbox")c.checked=!!p[k];else c.value=p[k];
        if(c.type==="range")c.oninput();
      }
      reflectVoice();
    }
    if(!mobile&&!expected){
      try{
        if(!p.sync)localStorage.removeItem("holon.voice.pace");
        else{
          const who=p.profile==="character"?(s.settings||{}).character:p.profile;
          const [pace,pitch]=({sage:[93,98],sprout:[105,105],sentinel:[90,94]})[who]||[100,100];
          localStorage.setItem("holon.voice.pace",JSON.stringify({rate:Math.round(p.rate*pace/100),pitch:Math.round(p.pitch*pitch/100),pause:p.pause,voice:p.voice}));
        }
      }catch(ignored){}
    }
  }
  const device=el("div","studio-card buddy-setup"),message=noteLine(""),units=row();
  const line=noteLine(""),live=el("div","studio-card buddy-live"),prefs={};
  const extra=el("details","studio-card buddy-network");
  extra.append(el("summary","","Pairing & firmware"));
  device.append(heading("Bodies"),message,units);
  page.insertBefore(device,form);page.insertBefore(live,form);page.insertBefore(extra,bottom);
  let previous="",chosen="";
  const manage=(action,params={})=>send("manage",Object.assign({action},params));
  const reactions=row();
  for(const gesture of ["nod","shake","wave"])reactions.append(btn(gesture[0].toUpperCase()+gesture.slice(1),()=>send("motion",{gesture})));
  live.append(heading("Senses & behavior"),line,reactions);
  for(const [key,t] of [["sensors","Read light, proximity and movement"],["night","Quiet hours · 10 pm to 7 am"],["announce","Allow requested announcements aloud"]]){
    const c=checked(live,t,false);prefs[key]=c;
    c.onchange=()=>send("options",{[key]:c.checked});
  }
  const colors=choice(live,"Eye color",[[0,"Character default"],[0x5fdf,"Yako · cyan"],[0x47ba,"Hadal · sea glass"],[0xd61f,"Ghost · violet"],[0xfe46,"Amber"]],0);
  const match=btn("Match this theme",()=>{
    const chip=el("i");
    chip.style.color="var(--accent)";page.append(chip);
    const rgb=getComputedStyle(chip).color.match(/[0-9]+/g);
    chip.remove();
    if(!rgb||rgb.length<3)return notice("Choose a color from the list.");
    const value=(rgb[0]>>3)<<11|(rgb[1]>>2)<<5|rgb[2]>>3;
    return send("options",{tint:value});
  });
  live.append(match);
  colors.onchange=()=>send("options",{tint:Number(colors.value)});
  live.append(noteLine("A red camera indicator requests one photo. Tap the face within 10 seconds, then review in Chat. Hold to mute. Double-tap for voice."));
  const download=btn("Install offline English voice · 39 MB",()=>manage("voiceModel"));
  device.append(download);
  const radio=row(btn("Find nearby robots",()=>manage("scan")));
  if(!mobile)radio.append(btn("Detect USB remote",()=>manage("pairRemote")));
  if(!mobile)extra.append(noteLine("Connect only the M5 controller alongside StackChan. Click Detect USB remote and restart the controller within six seconds."));
  extra.append(radio);
  {
    const mac=field(extra,"Remote station address","",0,17);
    extra.append(btn("Pair remote",()=>{const peer=mac.value.toLowerCase().replace(/:/g,"");if(!/^[0-9a-f]{12}$/.test(peer))return notice("Enter the controller’s station address.",true);if(mobile)send("options",{peer});else manage("pairRemote",{peer});mac.value="";}));
  }
  const enroll=el("div","buddy-enroll");
  enroll.append(heading("Enroll over USB"),noteLine("Use a private 2.4 GHz network. Enrolling restarts the robot and replaces its wireless key. Match the controller to the network channel."));
  const ssid=field(enroll,"Network name","",0,32),pw=field(enroll,"Wi-Fi password","",0,63);
  pw.type="password";pw.autocomplete="new-password";ssid.autocomplete="off";
  const approve=checked(enroll,"Allow this change to Wi-Fi and restart StackChan",false);
  const wifi=params=>{
    if(!approve.checked)return notice("Confirm the Wi-Fi change before restarting.",true);
    approve.checked=false;pw.value="";ssid.value="";manage("wifi",params);
  };
  const join=btn("Enroll and restart",()=>{
    if(!ssid.value||pw.value.length<8)return notice("Check the network name and password.",true);
    wifi({ssid:ssid.value,password:pw.value});
  });
  enroll.append(row(join,btn("Forget Wi-Fi",()=>wifi({ssid:"",password:""}))));
  extra.append(enroll);
  const route=el("div","");
  const host=field(route,"Robot IP address","",0,15);
  route.append(row(btn("Connect by Wi-Fi",()=>manage("transport",{transport:"wifi",host:host.value.trim()})),
    btn("Use USB",()=>manage("transport",{transport:"usb"}))));
  extra.append(route);
  const update=el("div","buddy-maintenance"),desc=noteLine("");
  update.append(heading("Firmware"),desc);
  const confirmation=field(update,"Confirm the target by typing its full ID","",0,12);
  const install=row();update.append(install);extra.append(update);
  let mode="";
  function details(s){
    link.textContent="PRE Buddy · "+(s.inventory&&s.inventory.transport==="wifi"?"Wi-Fi":"USB");
    const inv=s.inventory||{},isNew=s.protocol===2;
    const connected=!!s.connected;
    const ids=Array.from(new Set([...(inv.attached||[]),...(inv.known||[])]));
    if(!ids.includes(chosen))chosen=inv.selected||ids[0]||"";
    const signature=JSON.stringify([ids,inv.selected,connected,inv.paused,inv.known,inv.busy]);
    if(previous!==signature){
      previous=signature;units.textContent="";
      for(const serial of ids){
        const found=(inv.known||[]).includes(serial);
        const active=serial===inv.selected&&connected;
        const b=btn((active?"Release ":found?"Connect ":"Check USB ")+serial,()=>{
          chosen=serial;
          if(active)manage("release");else if(connected)notice("Release the current body before switching.",true);
          else manage("select",{serial});
        });
        b.disabled=!!inv.busy;units.append(b);
      }
    }
    message.textContent=inv.message||(inv.paused?"Released · choose a body to reconnect":connected?"Active · "+(inv.transport==="wifi"?"Encrypted Wi-Fi":"USB"):(inv.attached||[]).length?"Check the selected USB device. No firmware will be written.":s.inventory?"Waiting for a robot.":"Waiting for the local bridge. If setup was skipped, run holon body.");
    download.hidden=!mobile||inv.voiceModel!==false;download.disabled=!!inv.busy;
    device.hidden=!s.inventory&&connected;
    profile(s);
    voiceContext.disabled=!isNew||waiting;voiceContext.checked=!!(s.options||{}).voiceContext;
    voiceWeb.disabled=!isNew||waiting;voiceWeb.value=(s.options||{}).voiceWeb||"auto";
    live.hidden=!isNew;extra.hidden=!s.inventory;
    route.hidden=!inv.wireless||(mobile&&connected);enroll.hidden=!isNew||inv.transport==="wifi";
    if(s.ip&&!host.value)host.value=s.ip;
    const metrics=[s.firmware,s.ip&&"Wi-Fi "+s.ip,s.wifiChannel?"Channel "+s.wifiChannel:"",s.battery>=0?"Battery "+s.battery+"%":""];
    if((s.options||{}).sensors){
      for(const [key,name] of [["light","Light"],["proximity","Proximity"],["moved","Movement"]])
        metrics.push(name+" "+(s[key]>=0?s[key]:"unavailable"));
    }
    line.textContent=metrics.filter(Boolean).join(" · ");
    for(const [key,c] of Object.entries(prefs))c.checked=!!(s.options||{})[key];
    const tint=(s.options||{}).tint||0;
    if(colors.options.length>5&&colors.options[5].value!==String(tint))colors.remove(5);
    if(!Array.from(colors.options).some(o=>o.value===String(tint)))colors.add(new Option("Matched theme",tint));
    colors.value=tint;
    const unit=connected?inv.selected:chosen;
    update.hidden=!inv.package||!unit||!!inv.busy||(mobile&&!s.ota);
    const next=JSON.stringify([unit,s.ota,inv.transport,connected,inv.known]);
    if(mode!==next){
      mode=next;confirmation.value="";install.textContent="";
      desc.textContent="Target "+unit+". Installation restarts the robot. "+(s.ota?
        "The active image stays in place while the inactive slot is written.":
        "USB setup verifies a full private backup. Migration updates the bootloader and adds recovery slots.")+" Keep power connected.";
      const add=(op,title)=>install.append(btn(title,()=>{
        if(!unit||confirmation.value.trim()!==unit)return notice("Type the selected ID to confirm.",true);
        confirmation.value="";manage(op,{serial:unit,confirm:unit});
      }));
      if(s.ota)add("ota","Update inactive slot");
      else if(!mobile&&inv.transport!=="wifi"){
        if(!(inv.known||[]).includes(unit))add("factory","Prepare factory StackChan");
        add("application","Update existing PRE Buddy");
        add("migrate","Migrate to recovery slots");
      }
    }
  }

  function paint(s,reset){
    details(s);
    bottom.hidden=!s.connected;
    online=!!s.connected;idle.hidden=online;form.hidden=tools.hidden=!online;
    toggle();
    if(!online){
      if(current){approve.checked=false;pw.value="";ssid.value="";}
      current=null;title.textContent="Waiting for StackChan";activity.textContent="";
      face.dataset.state="offline";return;
    }
    face.dataset.state=s.quiet?"quiet":s.phase;
    face.dataset.character=s.settings.character;
    face.dataset.color=s.settings.led_color;
    face.dataset.dir=s.age>=0&&s.age<3500&&Math.abs(s.yaw)>160?(s.yaw>0?"right":"left"):"center";
    title.textContent=(s.quiet?"Quiet hours":captions[s.phase])+" · "+(s.settings.voice?"Wake word on":"Wake word muted");
    activity.textContent=s.turns+(s.turns===1?" question":" questions")+" · "+s.plays+
      (s.plays===1?" playback":" playbacks")+" · "+(s.radio?"Receiver ready":"Receiver off");
    mute.textContent=s.settings.voice?"Mute wake word":"Enable “Hi, ESP”";
    const age=Math.floor(s.age/1000);
    signal.textContent=!s.settings.remote?"Remote disabled":!s.radio?"Receiver unavailable":
      s.age<0?"Receiver ready · no input since startup":s.count+" packets · "+(age<3?"just now":age+"s ago")+
      " · yaw "+Math.round(s.yaw/10)+"° · pitch "+Math.round(s.pitch/10)+"°"+(s.button?" · B on":"");
    for(const [k,c] of Object.entries(controls)){
      if(!reset&&current&&String(c.type==="checkbox"?c.checked:c.value)!==String(current[k]))continue;
      if(c.type==="checkbox")c.checked=s.settings[k];
      else c.value=s.settings[k];
      if(c.type==="range")c.oninput();
    }
    current=s.settings;
  }
  async function send(op,settings,reset){
    if(waiting||!valid())return;
    const ticket=++generation;
    const passive=op==="status"&&!reset;
    if(!passive){waiting=true;toggle();}
    try{
      const r=await call("buddy",{op,settings:settings||{}});
      if(!valid()||ticket!==generation)return;
      if(op!=="manage"&&op!=="options")paint(r.buddy,reset);
      if(op==="manage"&&settings.action==="select")host.value="";
      if(r.buddy.message)notice(r.buddy.message);else if(op!=="status" && op!=="manage"&&op!=="options")notice(op==="save"?"Settings confirmed by StackChan.":"Request received.");
    }catch(e){
      if(settings&&settings.speech){expected=null;modified=true;}
      if(valid()&&ticket===generation){if(op==="status")paint({connected:false});notice(e.message,true);}
    }finally{if(ticket===generation){waiting=false;if(valid())toggle();}}
  }
  paint({connected:false});
  (async function poll(){
    if(!valid())return;
    if(!document.hidden)await send("status");
    if(valid())setTimeout(poll,online?1500:4000);
  })();
}
