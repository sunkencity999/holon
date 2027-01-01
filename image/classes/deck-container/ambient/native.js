// Shared deck controls. Everything displayed here is inert text. The agent
// can offer a review in conversation but cannot press its own approval.
function nativeWorkspace(ui) {
  "use strict";
  const {show,begin,page,btn,primary,row,field,choice,checked,panel,heading,noteLine,stamp,here,call,notice,fillDraft}=ui;
  const names={default:"System mail app",preview:"Local preview",apple:"Apple Mail",outlook:"Classic Outlook",
    graph:"Microsoft Graph · read only",thunderbird:"Thunderbird",mutt:"Mutt",neomutt:"NeoMutt",notmuch:"Local notmuch index"};
  const fmt=x=>Array.isArray(x)?x.join(", "):x||"";
  const accounts=["apple","outlook","graph","thunderbird","notmuch"];
  function letter(parent,d,from){
    const card=panel(d.subject||"Untitled message");
    card.classList.add("native-letter");
    card.append(noteLine("From · "+(from||"Choose in the mail app")));
    for(const key of ["to","cc","bcc"])if(fmt(d[key]))card.append(noteLine(key.toUpperCase()+" · "+fmt(d[key])));
    card.append(el("p","",d.body||""),noteLine("No attachments · Add files in the mail app after handoff."));
    parent.append(card);
  }
  function offer(item){
    if(!item||!["compose","save","send","search","setup"].includes(item.action))return;
    const card=el("section","native-review");
    card.append(el("strong","",item.action==="setup"?"Review account setup":item.action==="search"?"Review mailbox search":"Review email draft"));
    if(item.draft)letter(card,item.draft,item.sender);
    else if(item.action==="search")card.append(el("p","",item.query||"Recent headers"));
    const open=btn("Review in Mail",()=>{if(!S.busy&&!S.self){card.remove();show("Native",item);}else card.lastChild.textContent="Wait for the turn to finish.";});
    card.append(open,btn("Dismiss",()=>card.remove()),noteLine("Private preview · Nothing sent."));
    add(card);
  }
  function history(rows){
    if(!rows.length)return panel("No baseline yet","Turn on scheduled readings and Heartbeat to compare observations. One-time checks stay out of history.");
    const card=panel("Storage · "+rows.length+" scheduled readings",stamp(rows[0].at)+" – "+stamp(rows[rows.length-1].at));
    const bars=el("div","native-bars");
    bars.setAttribute("aria-hidden","true");
    rows.slice(-48).forEach(s=>{
      const mark=el("i");
      mark.style.height=Math.max(2,Math.min(100,s.disk||0))+"%";
      mark.title=stamp(s.at)+" · "+s.disk+"% used";
      bars.append(mark);
    });
    const list=el("details");
    list.append(el("summary","","Recent measurements"));
    rows.slice(-12).reverse().forEach(r=>list.append(noteLine(stamp(r.at)+" · "+(r.disk==null?"Unknown":r.disk+"% used")+" · "+(r.freeGiB==null?"—":r.freeGiB+" GiB free"))));
    card.append(bars,list);
    return card;
  }
  function reading(r){
    if(!r.now)return panel("Unknown",r.reason);
    const n=r.now,t=r.trend;
    const card=panel(n.source+" · "+stamp(n.at),"Measured on this device. Remote server health is unknown.");
    const items=el("div","native-values");
    for(const [key,label,suffix] of [["freeGiB","System disk"," GiB free"],["available","Memory headroom","%"],["inodes","File slots used","%"],["cpu","CPU busy","%"],["battery","Battery","%"],["backupHours","Time Machine"," h ago"],["audioService","Audio service",""],["thermal","Thermal status",""]]){
      if(n[key]==null)continue;
      const metric=el("div");
      const val=key==="thermal"?["Normal","Light","Moderate","Severe","Critical","Emergency","Shutdown"][n.thermal]:n[key];
      metric.append(noteLine(label),el("strong","",val+suffix));items.append(metric);
    }
    card.append(items);
    if(r.comparison&&r.comparison.freeDeltaGiB!=null)card.append(el("p","","Free space since "+stamp(r.comparison.since)+" · "+r.comparison.freeDeltaGiB+" GiB"));
    if(t)card.append(el("p","",t.confidence+" confidence · "+t.growth+" percentage points per day over "+t.days+" days"+(t.eta==null?"":" · "+t.eta+" days to 95%")));
    card.append(noteLine(r.reason));
    if((r.missing||[]).length)card.append(noteLine("Unavailable · "+r.missing.join(", ")));
    for(const issue of r.issues||[])card.append(el("p","",issue));
    return card;
  }
  let owner=null;
  function close(){
    if(owner&&(owner.inFlight||owner.review))call("native",{op:"cancel",rev:owner.rev}).catch(()=>{});
    if(owner)page.removeAttribute("aria-busy");
    owner=null;
  }
  async function render(token,item){
    begin("Mail & Body","Device-only access · This workspace");
    const panelToken=owner={};
    page.setAttribute("aria-busy","false");
    let s,list=[],clientList=[],editor=item&&item.draft,reply,queryText=item&&item.query;
    const alive=()=>owner===panelToken&&here(token)&&!S.busy&&!S.self;
    function human(text,fn,main){
      const b=el("button",main?"primary":"",text);b.type="button";
      b.onclick=async e=>{
        if(!e.isTrusted||!alive()||panelToken.inFlight||document.hidden||b.disabled)return;
        b.disabled=true;
        try{await fn();}catch(err){if(alive())notice(err.message||"Unavailable.");}
        finally{b.disabled=false;}
      };
      return b;
    }
    async function request(op,data){
      if(!alive())return;
      panelToken.inFlight=true;
      page.setAttribute("aria-busy","true");
      notice("Checking…");
      try{
        const result=(await call("native",Object.assign({op,rev:s&&s.rev},data))).native;
        if(!alive())return;
        if(!result||result.version!==1)throw Error("Update the deck and the helper together.");
        if(reply&&(!result.chosen||result.chosen.ref!==s.chosen.ref||result.rev!==s.rev||result.message||result.summary)){
          editor=null;reply=null;
        }
        s=result;panelToken.rev=s.rev;panelToken.review=!!s.plan;
        if(s.list)list=s.list;
        if(s.clients)clientList=s.clients;
        notice("");draw();
      }finally{panelToken.inFlight=false;if(owner===panelToken)page.setAttribute("aria-busy","false");}
    }
    const act=(text,op,values,main)=>human(text,()=>request(op,values),main);
    function review(p){
      const setup=p.action==="setup",repair=p.action==="repair",storage=p.action==="storage",send=p.action==="send";
      if(repair)page.append(panel(p.paused?"Pause scheduled page refresh?":"Resume scheduled page refresh?",
        "Affects every workspace on this device. "+(p.paused?"Reduce periodic page loads and network work. ":"Restore the normal schedule. ")+"Checks, manual refresh and saved pages remain available. Reverse this change here. Failed verification restores the prior policy."));
      else if(setup)page.append(panel("Open account settings?","Manage accounts in the operating system. Enter credentials there only. Some mail apps manage their own accounts."));
      else if(storage)page.append(panel("Open system settings?","Inspect storage on this device. Holon will not remove any files."));
      else {
        if(p.reply)page.append(noteLine(s.client==="thunderbird"?"Reply to sender · original conversation":"To the sender · opens as a new message"));
        letter(page,p.draft,s.chosen&&s.chosen.label);
      }
      page.append(noteLine("One use · Review expires at "+stamp(p.expires)),
        row(act(repair?"Apply and verify":storage||setup?"Open settings":send?"Send this exact message":p.action==="save"?"Save in Drafts":"Open composer","apply",{id:p.id},true),
          act("Cancel","cancel")));
    }
    let unsaved;
    function access(){
      const prefs=unsaved||s;
      unsaved=null;
      const group=el("details","native-access");group.open=!s.body&&!s.mail||!!s.clients||!!item&&!s.mail;
      group.append(el("summary","","Access & clients"));
      const mail=checked(group,"Allow mail previews in this workspace",prefs.mail);
      const options=Array.from(new Set(["preview",s.client,prefs.client].concat(clientList)));
      const client=choice(group,"Mail client",options.map(k=>[k,names[k]||k]),prefs.client);
      const detect=human("Detect clients",async()=>{
        unsaved=values();
        try{await request("discover");}finally{unsaved=null;}
      });
      group.append(detect,noteLine("Detection checks installed clients. Choose an adapter and save before listing accounts."));
      const ids=checked(group,"Allow listing accounts",prefs.accounts);
      const read=checked(group,"Allow selected inbox search and plain text",prefs.read);
      const share=checked(group,"Allow reviewed excerpts to the configured model",prefs.share);
      const send=checked(group,"Allow individually reviewed sends via Thunderbird",prefs.send);
      const body=checked(group,"Enable Wrench observations",prefs.body);
      group.append(noteLine("Wrench measures locally. Holon uses your Chat model to explain readings when you ask."));
      const monitor=checked(group,"Keep hourly device readings with Heartbeat · 7 days",prefs.monitor);
      function values(){
        return {mail:mail.checked,client:client.value,accounts:ids.checked,read:read.checked,
          share:share.checked,send:send.checked,body:body.checked,monitor:monitor.checked};
      }
      function locks(){
        const scoped=accounts.includes(client.value);
        client.disabled=!mail.checked;
        ids.parentNode.hidden=read.parentNode.hidden=!scoped;
        ids.disabled=!mail.checked;read.disabled=!ids.checked||ids.disabled;
        share.parentNode.hidden=!MOBILE&&!scoped;
        share.disabled=!mail.checked||(scoped&&(!read.checked||read.disabled));
        send.parentNode.hidden=client.value!=="thunderbird";send.disabled=ids.disabled||!ids.checked;
        monitor.disabled=!body.checked;
      }
      client.onchange=()=>{ids.checked=read.checked=send.checked=share.checked=false;locks();};
      for(const n of [mail,ids,read,body])n.onchange=locks;
      locks();
      group.append(noteLine("Save before using changed controls. History stays on this device and is excluded from workspace copies."),
        human("Save access",async()=>{
          list=[];
          await request("configure",values());
          if(alive())notice("Access saved.");
        },true));
      page.append(group);
    }
    function inbox(){
      if(s.scopes&&s.accounts){
        page.append(row(act("List accounts","accounts"),noteLine(s.chosen?"Using "+s.chosen.label:"Choose a single account. Access expires after 14 minutes.")));
        for(const a of list)page.append(act("Use "+a.label,"accounts",{account:a.ref}));
      }
      if(s.scopes&&!s.chosen)page.append(noteLine("Allow account listing and select an identity before using this client."));
      if(s.chosen&&s.read){
        const query=field(page,s.client==="notmuch"?"Search your selected local index":"Search sender or subject · up to 75 headers",queryText,0,100);
        query.oninput=()=>{queryText=query.value;};
        page.append(human("Search inbox",()=>request("search",{query:query.value})),
          noteLine("Local review only. Opening a message can affect read status in some clients."));
        if(s.rows&&!s.rows.length)page.append(noteLine("No matches in the checked messages."));
        for(const m of s.rows||[])page.append(act(m.from+" · "+m.subject,"read",{ref:m.ref}));
      }
      if(s.message){
        const m=s.message,match=m.from.match(/<([^<>]+)>/);
        const card=panel(m.subject,m.from);
        card.append(el("p","",m.body),noteLine("Untrusted message · Up to 4,000 characters. No attachments or remote images."));
        if(s.operations.includes("compose"))card.append(human("Draft reply to sender",()=>{
          reply=s.token;editor={to:match?match[1]:m.from,subject:"Re: "+m.subject};s.message=null;draw();
        }));
        if(s.share)card.append(act("Share this text with my model for a summary","summarize",{token:s.token}));
        page.append(card);
      }
      if(MOBILE&&s.share){
        const shared=field(page,"Review shared or pasted plain text",box.value.slice(0,4000),4,4000);
        page.append(human("Send this excerpt to my model for a summary",()=>request("summarize",{text:shared.value})));
      }
      if(s.summary)page.append(panel("Private summary",s.summary));
    }
    function composer(){
      const group=el("details","native-access");
      group.open=!!editor;
      group.append(el("summary","","Compose · "+names[s.client]));
      const d=editor||{};
      const inputs={};
      for(const [key,name] of [["to","To"],["cc","Cc"],["bcc","Bcc"],["subject","Subject"],["body","Body"]]){
        inputs[key]=field(group,name,fmt(d[key]),key==="body"?6:0,key==="body"?8000:key==="subject"?240:1800);
        inputs[key].oninput=()=>{editor=read();};
      }
      function read(){const result={};for(const key of Object.keys(inputs))result[key]=inputs[key].value;return result;}
      const prepare=(sendNow,save)=>()=>{editor=read();return request("prepare",{draft:editor,sendNow,save,reply});};
      if(reply)group.append(noteLine("Reply to sender only. The selected message must still be available."),
        human("Start a new message",()=>{reply=null;editor={};draw();}));
      group.append(noteLine("Separate addresses with commas. Verify the account and recipients in the mail app."),
        row(human("Preview draft",prepare(false),true),s.operations.includes("save")&&human("Review saving a draft",prepare(false,true)),s.operations.includes("send")&&human("Review direct send",prepare(true))));
      if(s.preview)letter(group,s.preview);
      page.append(group);
    }
    function draw(){
      page.textContent="";
      begin("Mail & Body",(names[s.client]||"Mail")+" · "+s.where+" · "+stamp(s.checked));
      if(s.plan){
        review(s.plan);
        const title=page.querySelector("h2");
        title.tabIndex=-1;title.focus();title.scrollIntoView({block:"nearest"});
        return;
      }
      if(s.result){
        editor=null;reply=null;
        const receipt=panel("Receipt",s.result);
        receipt.setAttribute("role","status");
        page.append(receipt);receipt.scrollIntoView({block:"nearest"});
      }
      if(!s.available)page.append(panel("Host unavailable","Connect the updated helper. No automatic fallback to another account or computer."));
      access();
      if(s.unresolved)page.append(panel("Previous send unverified","Check the message in Thunderbird before another attempt."),
        act("I checked the Sent folder","acknowledge"));
      else if(s.sendBlocked)page.append(noteLine("Sending paused. Check the Sent folder in the workspace with the unverified send."));
      if(s.mail){
        page.append(heading("Mail"));
        if(s.operations.includes("setup"))page.append(act("Review account setup","setup"));
        inbox();
        if(s.operations.includes("compose"))composer();
      }
      if(s.body||s.paused){
        page.append(heading("Body · Wrench"));
        if(s.body){
          page.append(noteLine(s.chatModel?"Holon · Chat model · "+s.chatModel:"Choose your Chat model in Connections."),
            row(act("Measure now","observe",{},true),btn("Heartbeat",()=>show("Heartbeat")),btn("Mind",()=>show("Mind"))));
          if(!s.wrench)page.append(noteLine("Trend component unavailable. Current readings still work."));
          if(s.report)page.append(reading(s.report));
          if(s.chatModel)page.append(human("Ask Holon about this device",()=>fillDraft(
            "Use deck_health to check this device with Wrench. Explain any issues and trends, flag missing readings and suggest what to check next. Do not make changes.")),
            noteLine("Prepares a draft. Sending it lets Holon share a fresh report with the active Chat model."));
          page.append(history(s.history),noteLine("Only Heartbeat adds trend samples. Turning off observations stops collection for this workspace."));
        }
        page.append(row(act(s.paused?"Review resuming page refresh":"Review pausing page refresh","repair"),s.body&&act("Review storage settings","storage")));
        for(const a of s.audit||[])page.append(noteLine(stamp(a.at)+" · "+a.outcome));
      }
      page.append(btn("Back to Home",()=>show("Home")));
    }
    try{await request("status");}
    catch(err){if(alive())notice(err.message||"Could not read device access.");}
  }
  return {render,offer,close};
}
