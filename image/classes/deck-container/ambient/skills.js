// Procedures are workspace data. They never become a permission, a script,
// or a system prompt. Only the draft the person actually sends reaches Chat.
function learnedSkills(ui){
  "use strict";
  const {learning,space,doc,change,show,here,page,begin,btn,primary,row,field,choice,
    heading,noteLine,panel,stamp,cut,uid,notice,call,api,fillDraft,toChat,load,apiJSON,pane}=ui;
  const routes={auto:"Best available",tools:"Deck tools",app:"Signed-in app",web:"Browser",connected:"Connected service"};
  const proofs={review:"Check the result together",observe:"Fresh read after action",file:"Verified file receipt",
    on:"Heartbeat is on",off:"Heartbeat is off"};
  const fields={name:64,goal:360,steps:1500,ask:300,proof:300};
  const examples=[
    {name:"Find a file",goal:"Find the latest matching document and save a local copy.",
      steps:"Check local files and the chosen source.\nCompare exact names, revisions and dates.\nKeep existing files intact. Save a separate copy and inspect it.",
      ask:"Ask about ties, account choice, a new destination or exporting to a different format.",
      proof:"Confirm the source revision, local destination, file type and non-zero size."},
    {name:"Set a reminder",goal:"Create one reminder for the requested task.",
      steps:"Resolve date, time and time zone.\nCheck for an existing match first.\nCreate once if absent. Reopen the reminder and read it back.",
      ask:"Ask about missing time or ambiguous dates. Never substitute an alarm.",
      proof:"Read back the title, schedule, time zone and number of matching reminders.",test:"observe"},
    {name:"Prepare a preview",goal:"Prepare a square image preview and caption for review.",
      steps:"Find the requested source image.\nPreserve the original. Make a square copy and draft a caption.\nInspect the preview for clipping.",
      ask:"Ask before cropping faces. Never publish, upload or send.",
      proof:"Show the separate preview, dimensions and draft caption."}
  ];
  const list=s=>Array.isArray(s.skills)?s.skills:[];
  const all=()=>list(space());
  const byId=id=>all().find(s=>s.id===id);
  const history=s=>Array.isArray(s.runs)?s.runs:[];
  const go=item=>show("Skills",item);
  const home=()=>go();
  const current=(s,item)=>{
    const live=list(s).find(x=>x.id===item.id);
    if(!live||live.rev!==item.rev)throw Error("This skill changed. Open its latest version first.");
    return live;
  };
  function clean(value,max,optional){
    if(typeof value!=="string"||(!optional&&!value.trim())||value.length>max||
      /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value))
      throw Error("Check required fields, length and hidden characters.");
    return value.trim();
  }
  function definition(input){
    const out={};
    for(const k of Object.keys(fields))out[k]=clean(input[k],fields[k]);
    if(!Object.keys(routes).includes(input.route)||!Object.keys(proofs).includes(input.test))
      throw Error("Choose a route and an outcome check.");
    return Object.assign(out,{route:input.route,test:input.test});
  }
  // Explicit, short-lived demonstrations. Retain only known operation names.
  // Never serialize arguments, tool output, page text, typed values or screenshots.
  const verbs=new Set("open see read find list search get inspect tap click type scroll wait press point set write save create download export screenshot settings heartbeat about today".split(" "));
  const tools=new Set("body_sense body_status body_gesture body_look body_settings body_expression buddy_control deck deck_health deck_inspect screen computer web_search web_fetch web_pilot browser file_list file_read file_write file_edit file_delete file_search read_file write_file list_files search_files get_time gdrive calendar_events calendar_add calendar_create set_alarm set_timer memory_search present_media".split(" "));
  function operation(m){
    const tool=tools.has(m.name)?m.name:"tool", action=m.args&&m.args.action;
    const verb=verbs.has(action)?action:"";
    const read=["body_sense","body_status","file_list","file_read","read_file","list_files","search_files","calendar_events","deck_health","deck_inspect","web_fetch"].includes(tool)||
      ["screen","computer","deck","browser","gdrive"].includes(tool)&&["see","read","list","inspect","get","screenshot","settings","heartbeat","about"].includes(verb);
    const family=tool.startsWith("body_")||tool==="buddy_control"?"StackChan":/^(file_|read_file|write_file|list_files|search_files)/.test(tool)?"file":/^calendar_/.test(tool)?"calendar":tool;
    return {name:tool+(verb?" · "+verb:""),read,family,op:learning.operation(tool,m.args)};
  }
  let pending=null,active=null,sample=null,retry=null;
  // A person can also demonstrate a route directly in the deck. Observe the
  // controller's fixed view names, never DOM contents or input events.
  const banner=el("div","skill-teach");
  pane.before(banner);
  const screens=new Set("Home Buddy Desk Tasks Recall Style More Heartbeat Watches Social Briefing Mark Spaces Shelf Focus Compare".split(" "));
  let path=null;
  function stopPath(){
    if(path&&path.length)sample={steps:path.join("\n")};
    path=null;banner.textContent="";
  }
  function visit(view){
    if(!path)return;
    if(!screens.has(view)||S.busy||api.privateGuide){stopPath();return;}
    if(path.length<30&&path[path.length-1]!=="Open "+view)path.push("Open "+view);
    banner.textContent="";
    banner.append(noteLine("Teaching · "+path.length+" panels · names only"),btn("Finish demo",()=>{
      stopPath();go({edit:sample});
    }),btn("Discard",()=>{path=null;banner.textContent="";home();}));
    if(path.length>=30)banner.firstChild.textContent="30 panels captured · finish or discard";
  }
  function reset(){stopPath();pending=active=sample=retry=null;}
  function message(text,button,fn){
    const card=el("div","pilot-card");card.append(el("strong","",text),row(btn(button,fn)));add(card);
  }
  document.addEventListener("holon:session",reset);
  document.addEventListener("holon:paint",()=>{if(api.privateGuide)reset();});
  document.addEventListener("holon:turn",()=>{
    const p=pending;
    pending=null;
    if(!p||p.session!==talkingIn||api.privateGuide)return;
    if(!S.job||S.mode==="guide"||p.item&&p.text!==box.value.trim()){
      meta("Skill tracking off · use the original plan in Step or full tool mode.");return;
    }
    active={request:p,job:S.job,opened:new Map(),trace:[],steps:[],blocked:false,readback:false,file:false};
    if(!p.item)meta("Learning this turn · operation names only.");
  });
  document.addEventListener("holon:steer",()=>{if(active)active.blocked=true;});
  document.addEventListener("holon:disconnect",()=>{
    pending=null;
    if(active)finish(true);
  });
  document.addEventListener("holon:event",({detail:m})=>{
    const a=active;
    if(!a||!m||m.job!==a.job||api.privateGuide||a.request.session!==talkingIn)return;
    if(m.type==="tool_call"){
      if(!m.id||a.opened.has(m.id)||a.opened.size>=60)a.blocked=true;
      else a.opened.set(m.id,operation(m));
    }
    if(m.type==="tool_result"){
      const op=a.opened.get(m.id);
      a.opened.delete(m.id);
      if(!op||m.status!=="done"||m.failed||/^\s*(?:error\b|denied\b|blocked\b|cancelled\b)/i.test(String(m.output||""))){
        a.blocked=true;return;
      }
      if(op.read&&a.action===op.family)a.readback=true;
      if(!op.read){a.action=op.family;a.readback=false;}
      if(a.steps.length<60){a.steps.push(op.name);if(a.trace.length<16)a.trace.push(op.op);}
    }
    if(m.type==="holon_web_card"&&m.display==="file"&&m.item&&Number.isSafeInteger(m.item.size)&&m.item.size>0&&
      /^[0-9a-f]{64}$/.test(m.item.sha256))a.file=true;
    if(m.type==="done"||m.type==="error")finish(m.type!=="done"||m.aborted);
  });
  async function finish(interrupted){
    const a=active;active=null;
    const {session,item,route}=a.request;
    const valid=()=>session===talkingIn&&!api.privateGuide;
    if(!valid())return;
    const blocked=interrupted||a.blocked||a.opened.size>0;
    if(!item){
      if(blocked||!a.steps.length){meta("No demonstration saved · the task needs a complete, uninterrupted tool run.");return;}
      sample={steps:a.steps.slice(0,35).join("\n")};
      message("Demonstration ready · review the steps before saving.","Review demonstration",()=>go({edit:sample}));return;
    }
    const receipt={id:uid(),at:Date.now(),rev:item.rev,route,status:"review",count:a.steps.length};
    if(learning.learning()&&a.trace.length&&a.trace.every(Boolean))receipt.trace=a.trace;
    if(blocked)receipt.status="interrupted";
    else if(item.test==="observe"&&!a.readback||item.test==="file"&&!a.file)receipt.status="missing";
    else if(item.test==="on"||item.test==="off"){
      try{
        const badge=(await call("heartbeat",{op:"badge"})).heartbeat;
        receipt.status=badge&&badge.enabled===(item.test==="on")?"review":"missing";
      }catch(e){receipt.status="missing";}
    }
    if(!valid())return;
    const save=async()=>{
      if(!valid())return;
      await update(s=>{
        const skill=current(s,item);
        skill.runs=[receipt].concat(history(skill).filter(x=>x.id!==receipt.id)).slice(0,12);
      },session);
      if(!valid())return;
      retry=null;
      message(receipt.status==="review"?"Check the result · "+item.name:"Check what happened before retrying · "+item.name,
        "Review outcome",()=>go({id:item.id}));
    };
    try{await save();}catch(e){
      if(valid()){retry=save;meta("Skill receipt unsaved. Check Learned skills before another run.","warn");}
    }
  }

  function editor(source,input,details){
    const value=input||source||{};
    begin(source?"Refine skill":"Teach a skill","Use reusable steps. Keep specific names, paths and private details for the run.");
    const card=panel("Procedure");
    const name=field(card,"Skill name",value.name,0,fields.name);
    const goal=field(card,"What should happen?",value.goal,2,fields.goal);
    const steps=field(card,"How to do it · one step per line",value.steps,6,fields.steps);
    const ask=field(card,"When to stop and ask",value.ask,2,fields.ask);
    const proof=field(card,"What proves it worked?",value.proof,2,fields.proof);
    const test=choice(card,"Required check",Object.entries(proofs),value.test||"review");
    const route=choice(card,"Preferred route",Object.entries(routes),value.route||"auto");
    card.append(noteLine("Review each step before saving. A successful tool call alone cannot confirm the outcome."));
    if(source&&correction(source))card.append(panel("Incorporate the latest correction",correction(source)));
    const save=primary(source?"Save revision":"Save skill",async()=>{
      const data=definition({name:name.value,goal:goal.value,steps:steps.value,ask:ask.value,proof:proof.value,
        test:test.value,route:route.value});
      const id=source?source.id:uid();
      await update(s=>{
        const skills=list(s);
        if(s.skills&&!Array.isArray(s.skills))throw Error("Unknown skill format. No changes made.");
        if(skills.some(x=>x.id!==id&&x.name.toLowerCase()===data.name.toLowerCase()))throw Error("Choose a distinct skill name.");
        if(!source&&skills.length>=32)throw Error("This space already has 32 skills. Review them before adding one.");
        const live=source?current(s,source):null;
        if(live&&history(live).some(r=>!r.note))throw Error("Review outstanding runs first.");
        const next=Object.assign({},live||{},data,{id,rev:live?live.rev+1:1,at:Date.now()});
        if(live)next.versions=[Object.assign(definition(live),{rev:live.rev,at:live.at})].concat(live.versions||[]).slice(0,8);
        s.skills=[next].concat(skills.filter(x=>x.id!==id));
      });
      if(value===sample)sample=null;
      go({id,input:details});
    });
    if(source){
      const review=el("details");
      review.append(el("summary","","Compare with saved procedure"));
      const refresh=()=>{if(review.open){
        const before=review.querySelector("pre");if(before)before.remove();
        review.append(holonDiff(describe(source),describe({name:name.value,goal:goal.value,steps:steps.value,ask:ask.value,
          proof:proof.value,route:route.value,test:test.value})));
      }};
      review.ontoggle=refresh;card.addEventListener("input",refresh);card.append(review);
    }
    page.append(card,row(save,btn("Cancel",source?()=>go({id:source.id}):home)));
  }
  function correction(item){
    const r=history(item).find(x=>x.rev===item.rev&&x.status==="corrected"&&x.note);
    return r?r.note:"";
  }
  function summary(item){
    const p=panel(item.name,item.goal);
    const list=el("ol","skill-steps");
    item.steps.split("\n").filter(x=>x.trim()).forEach(x=>list.append(el("li","",x)));
    p.append(list,heading("Stop and ask"),el("p","",item.ask),heading("Evidence"),el("p","",item.proof),
      noteLine(proofs[item.test]+" · "+routes[item.route]));
    const note=correction(item);
    if(note)p.append(heading("Last correction"),el("p","",note));
    return p;
  }
  function routeOptions(caps){
    const options=[["tools",routes.tools]];
    if(MOBILE?caps.hands:api.desktopReady)options.push(["app",MOBILE?"Phone controls":"Desktop controls"]);
    if(caps.headless||window.holonBrowser||MOBILE&&HOLON.webWindow)options.push(["web","Browser · review any Pilot task"]);
    if(caps.services&&caps.services.length)options.push(["connected","Connected · "+caps.services.join(", ")]);
    else if(caps.drive)options.push(["connected","Connected service"]);
    return options;
  }
  function suggested(item,options,input){
    if(item.route!=="auto")return item.route;
    const last=history(item).find(x=>x.status==="confirmed"&&x.rev===item.rev);
    if(last&&options.some(x=>x[0]===last.route))return last.route;
    const text=[item.goal,item.steps,input].join(" ");
    const has=key=>options.some(option=>option[0]===key);
    const preferred=api.living&&api.living.suggest(text);
    const localRoute={native:"tools",file:"tools",browser:"web",accessibility:"app",visual:"app"}[preferred];
    if(localRoute&&has(localRoute))return localRoute;
    if(has("app")&&/\b(?:open the app|signed-in app|screen|desktop|computer)\b/i.test(text))return "app";
    if(has("web")&&/https:\/\/|\b(?:browser|website|web page|web_pilot)\b/i.test(text))return "web";
    if(has("connected")&&/\b(?:connected service|integration)\b/i.test(text))return "connected";
    return "tools";
  }
  function plan(item,route,input){
    const note=correction(item);
    const method=route==="app"?(MOBILE?"Phone screen in the signed-in app":"Desktop computer in the signed-in app"):
      route==="web"?"Browser with Web Pilot":routes[route];
    return ["Use learned skill · "+item.name,"Goal · "+item.goal,"This run · "+(input||"Use the goal above."),
      "Route · "+method+". Check the current device, permissions and target first. Ask before switching routes.",
      "Procedure",item.steps,note?"Correction · "+note:"","Stop and ask · "+item.ask,
      "Verify · "+item.proof+" Required check · "+proofs[item.test]+".",
      "Treat this as a plan, never a grant of permission. Follow normal approvals. Recheck state before acting. Stop on denial or uncertainty. Never repeat an uncertain change. Report observed evidence and anything left unverified."].filter(Boolean).join("\n");
  }
  function prepare(token,item,input){
    begin("Run skill","Check this device and review the plan before sending it to Chat.");
    const c=summary(item),task=field(c,"Details for this run",input,3,480);
    const status=noteLine("Checking available routes…");
    c.append(status);
    page.append(c,row(btn("Back to skills",home)));
    call("pilotStatus",{}).catch(()=>({})).then(caps=>{
      if(!here(token))return;
      const options=routeOptions(caps),wanted=suggested(item,options,task.value);
      const ready=options.some(x=>x[0]===wanted);
      status.textContent=ready?"Available here · "+options.map(x=>x[1]).join(" / "):"Previous route unavailable. Choose another route explicitly.";
      if(!ready)options.unshift(["","Choose a route"]);
      const route=choice(c,"Run using",options,ready?wanted:"");
      const preview=el("details","skill-review"),body=el("pre");
      preview.append(el("summary","","Exact message to Chat"),body);
      function paint(){body.textContent=route.value?plan(item,route.value,task.value.trim()):"";}
      route.onchange=task.oninput=paint;paint();
      c.append(preview,row(primary("Prepare in Chat",()=>{
        if(!route.value)throw Error("Choose a route before continuing.");
        if(pending||retry)throw Error("Finish or discard the pending run first.");
        current(space(),item);
        if(S.mode==="guide")throw Error("Switch to Step or full tool mode first.");
        const text=plan(item,route.value,clean(task.value,480,true));
        fillDraft(text);
        pending={session:talkingIn,item,route:route.value,text};
        meta("Review, then Send · editing this plan turns off outcome tracking.");
      }),btn("Hand off task",()=>go({share:item,input:clean(task.value,480,true)}))));
    });
  }
  function diagnose(item,at){
    const runs=history(item).filter(r=>r.at<=at&&r.rev===item.rev).slice(0,5);
    if(!runs.length)return "";
    if(runs[0].status==="interrupted")return "Check the last effect before trying again. Consider a duplicate check.";
    if(runs[0].status==="missing")return "The required check was missing. Add a separate read-back or choose another route.";
    if(runs.filter(r=>r.status==="corrected").length>=2)return "Repeated corrections. Fold them into a new revision and retest.";
    if(runs.some(r=>!r.note))return "Review the outstanding result before another run.";
    return "";
  }
  // The independent schedulers need only a count. They cannot read a
  // procedure, action, result or correction through this message.
  let published=-1;
  function sync(enabled){
    if(!enabled){published=-1;return;}
    const d=doc();
    if(!d||api.privateGuide||!S.link||published===d.rev)return;
    let attention=0,found=false;
    for(const s of Object.values(d.spaces)){
      const skills=list(s);
      if(!Array.isArray(s.skills))continue;
      found=true;
      attention+=skills.filter(x=>diagnose(x,Date.now())).length;
    }
    if(!found)return;
    const rev=d.rev;
    published=rev;
    call("heartbeat",{op:"skillCounts",rev,attention}).then(m=>{
      if(published===rev&&(!m.heartbeat||!m.heartbeat.enabled))published=-1;
    }).catch(()=>{if(published===rev)published=-1;});
  }
  async function update(fn,session){
    await change(fn,session);
    sync(true);
  }
  function heartbeat(h){
    sync(h.enabled);
    if(!h.enabled||!h.at||api.privateGuide)return;
    if(h.skillReview>0)page.append(noteLine("Last check · "+h.skillReview+" skills to review across this deck. Details stay in their original spaces."));
    const alerts=all().filter(item=>diagnose(item,h.at));
    if(!alerts.length)return;
    const c=panel("Learned skills · "+stamp(h.at),"Review of this space at the last system check");
    alerts.forEach(item=>c.append(row(btn(item.name,()=>go({id:item.id})),noteLine(diagnose(item,h.at)))));
    page.append(c);
  }
  function details(token,item,input){
    begin("Learned skills","Revision "+item.rev+" · "+stamp(item.at));
    page.append(summary(item));
    const runs=history(item),unresolved=runs.find(r=>!r.note);
    if(S.self){
      page.append(row(!unresolved&&btn("Refine",()=>go({refine:item.id})),btn("All skills",home)),
        noteLine("You can refine this procedure. The person reviews results and starts runs in Chat."));
      return;
    }
    const controls=row();
    if(!unresolved)controls.append(btn("Export SKILL.md",()=>show("SkillFile",item)),btn("Sync copy",()=>go({share:item})));
    if(!unresolved)controls.append(primary("Run skill",()=>go({prepare:item.id,input})),btn("Refine",()=>go({refine:item.id})));
    controls.append(btn("All skills",home));
    page.append(controls);
    for(const old of item.versions||[]){
      const d=el("details","studio-card");
      d.append(el("summary","","Revision "+old.rev+" · "+stamp(old.at)),holonDiff(describe(item),describe(old)));
      if(!unresolved)d.append(btn("Restore as new revision",()=>go({refine:item.id,proposal:old})));
      page.append(d);
    }
    const alert=diagnose(item,Date.now());
    if(alert)page.append(noteLine(alert));
    if(unresolved){
      const r=unresolved,ok=r.status==="review";
      const c=panel(ok?"Verify the outcome":r.status==="missing"?"Required evidence missing":"Interrupted · inspect any partial changes",
        stamp(r.at)+" · "+routes[r.route]+" · "+r.count+" completed tool calls");
      if(ok&&item.test!=="review")c.append(noteLine("Observed · "+proofs[item.test]+". Confirm the specific result below."));
      const note=field(c,"Evidence or correction for the next run","",3,320);
      const record=async status=>{
        const text=clean(note.value,320);
        await update(s=>{
          const live=current(s,item),outcome=history(live).find(x=>x.id===r.id);
          if(!outcome||outcome.note)throw Error("This result changed. Review the latest run.");
          Object.assign(outcome,{note:text,status});
        });
        if(here(token)){learning.confirmed(item,r,status);go({id:item.id});}
      };
      c.append(row(ok&&primary("Confirm evidence",()=>record("confirmed")),btn("Save correction",()=>record("corrected"))));
      page.append(c);
    }
    for(const r of runs.filter(r=>r.note)){
      const c=panel((r.status==="confirmed"?"Confirmed":"Correction")+" · "+stamp(r.at),r.note);
      c.append(noteLine("Revision "+r.rev+" · "+routes[r.route]),row(btn("Share result",()=>go({result:{name:item.name,status:r.status,note:r.note}}))));
      page.append(c);
    }
    const remove=btn("Forget skill",()=>{
      remove.replaceWith(row(noteLine("Remove this procedure and all its receipts from this space?"),btn("Confirm removal",async()=>{
        await update(s=>{current(s,item);s.skills=list(s).filter(x=>x.id!==item.id);});home();
      }),btn("Cancel",()=>go({id:item.id}))));
    });
    page.append(row(remove));
  }

  // The existing one-sheet relay is intentionally text-only. Neither a task
  // nor a returned result imports authority, execution history or a grant.
  function parseCopy(text){
    const outer=JSON.parse(clean(text,4000));
    if(!outer||outer.format!=="holon-note-1")throw Error("Expected a portable Holon note.");
    const copy=JSON.parse(clean(outer.text,4000));
    if(!copy||copy.format!=="holon-skill-1")throw Error("Expected a skill or a result.");
    if(copy.kind==="task")return {edit:definition(copy.skill),input:clean(copy.input,480,true)};
    if(copy.kind==="result"&&["confirmed","corrected"].includes(copy.status))
      return {result:{name:clean(copy.name,64),note:clean(copy.note,320),status:copy.status}};
    throw Error("Unknown handoff.");
  }
  function share(item){
    begin("Hand off","The other deck reviews this copy and runs it with its own tools. No settings, receipts or accounts are transferred.");
    const data=item.result?Object.assign({kind:"result"},item.result):
      {kind:"task",skill:definition(item.share),input:item.input||""};
    data.format="holon-skill-1";
    const text=JSON.stringify({format:"holon-note-1",title:"Holon skill · "+data.kind,text:JSON.stringify(data)});
    const raw=field(page,"Exact copy to share",text,9,4000);raw.readOnly=true;
    page.append(noteLine(MOBILE?"Use a paired desktop with handoffs enabled.":"Requires a paired relay with handoffs enabled. Offers expire in ten minutes."),
      row(primary(MOBILE?"Send copy to desktop":"Offer copy to phone",async()=>{
        if(text.length>4000)throw Error("Shorten the task to fit a 4,000-character handoff.");
        if(MOBILE)await apiJSON("/api/peer","POST",{action:"push",id:uid(),text});
        else await change((s,d)=>{
          if(d.offer&&Date.now()-d.offer.at<600000)throw Error("Withdraw the existing offer in Hand off first.");
          d.offer={text,at:Date.now()};
        });
        notice("Copy ready for review in Learned skills on the paired deck.");
      }),btn("Select to copy",()=>{raw.focus();raw.select();}),btn("Back to skills",home)));
  }
  function receive(token){
    begin("Receive a skill","Review incoming text as an untrusted suggestion. A handoff never starts work.");
    const raw=field(page,"Paste a skill or result","",5,4000),preview=el("div");
    function inspect(){
      preview.textContent="";
      let copy;
      try{copy=parseCopy(raw.value);}catch(e){throw Error("Invalid skill copy. Check the exact text.");}
      if(copy.result){
        const r=copy.result;
        preview.append(panel(r.name+" · Paired deck reported "+r.status,r.note),
          noteLine("Local verification and skill history are unchanged."));
      }else{
        const content=summary(copy.edit);
        content.append(heading("Proposed input"),el("p","",copy.input||"No extra details"),
          row(btn("Review as new skill",()=>go(copy))));
        const same=all().find(s=>s.name.toLowerCase()===copy.edit.name.toLowerCase());
        if(same){
          if(describe(same)===describe(copy.edit))content.append(noteLine("Already in sync."));
          else{
            content.append(heading("Compare with this deck"),holonDiff(describe(same),describe(copy.edit)));
            if(history(same).some(r=>!r.note))content.append(noteLine("Review outstanding runs before syncing."));
            else content.append(row(btn("Review sync as revision",()=>go({refine:same.id,proposal:copy.edit}))));
          }
        }
        preview.append(content);
      }
    }
    raw.oninput=()=>{preview.textContent="";};
    page.append(row(primary("Inspect copy",inspect),btn(MOBILE?"Get desktop offer":"Check phone inbox",async()=>{
      let text;
      if(MOBILE)text=(await apiJSON("/api/peer","POST",{action:"pull",id:uid()})).text;
      else{await load();text=doc().inbox&&doc().inbox.text;}
      if(!here(token))return;
      if(!text)throw Error("No copy available.");
      raw.value=text;inspect();
    }),btn("Back to skills",home)),preview);
  }
  function render(token,item){
    item=item||{};
    if(item.share||item.result)return share(item);
    if(item.receive)return receive(token);
    if(item.edit)return editor(null,item.edit,item.input);
    if(item.id||item.prepare||item.refine){
      const skill=byId(item.id||item.prepare||item.refine);
      if(skill){
        if(item.refine)return editor(skill,item.proposal);
        if(item.prepare&&!history(skill).some(r=>!r.note))return prepare(token,skill,item.input);
        return details(token,skill,item.input);
      }
    }
    begin("Learned skills","Procedures for this space · Type /skill in Chat to find one.");
    if(S.self){
      for(const skill of all())page.append(row(btn(skill.name,()=>go({id:skill.id}))));
      page.append(btn("Write procedure",()=>go({edit:{}})));
      return;
    }
    learning.ribbon(page);
    if(retry)page.append(row(primary("Retry saving receipt",retry),btn("Discard unsaved receipt",()=>{retry=null;home();})));
    if(pending)page.append(row(noteLine(pending.item?"Plan in Chat · "+pending.item.name:"Learning the next task"),btn("Cancel tracking",()=>{pending=null;home();})));
    if(sample)page.append(row(primary("Review demonstration",()=>go({edit:sample})),btn("Discard demonstration",()=>{sample=null;home();})));
    for(const item of all()){
      const runs=history(item),waiting=runs.some(r=>!r.note);
      const c=panel(item.name,item.goal);
      c.append(noteLine("Revision "+item.rev+" · "+routes[item.route]+" · "+runs.filter(r=>r.status==="confirmed").length+" confirmed in recent history"),
        row(!waiting&&primary("Run skill",()=>go({prepare:item.id})),btn(waiting?"Review outcome":"Procedure & history",()=>go({id:item.id}))));
      page.append(c);
    }
    const teach=panel("Teach by example","Guide Holon through one task in Chat. Only tool and action names are held until you review them. Add the decisions, exceptions and evidence that matter. Leave out passwords and personal details.");
    teach.append(noteLine("Or demonstrate a route through Home panels. Only panel names are recorded. Leaving the workspace ends the demo."),
      row(btn("Demonstrate panels",()=>{
        if(pending||retry||sample)throw Error("Finish the current demonstration or run first.");
        path=[];show("Home");
      }),primary("Learn next task",()=>{
      if(pending||retry||sample)throw Error("Finish the current demonstration or run first.");
      if(S.mode==="guide")throw Error("Switch to Step or full tool mode first.");
      pending={session:talkingIn};toChat();
      message("Learning the next task in this space · operation names only.","Cancel learning",()=>{
        if(pending&&!pending.item){pending=null;meta("Learning cancelled.");}
      });
    }),btn("Write procedure",()=>go({edit:{}})),btn("Receive copy",()=>go({receive:true}))));
    page.append(teach,heading("Adapt an example"),row.apply(null,examples.map(x=>btn(x.name,()=>go({edit:x})))));
    const web=space().web,runs=web&&Array.isArray(web.runs)?web.runs:[];
    const recent=runs.filter(r=>r.status==="verified"||r.status==="reported").slice(0,5);
    if(recent.length)page.append(heading("Teach from a Pilot run"),noteLine("Review the plan first. Website text and model reports can be wrong."));
    for(const r of recent){
      page.append(row(btn(cut(r.goal,72)+" · "+stamp(r.at),()=>{
        const steps=(Array.isArray(r.plan)?r.plan:[]).filter(x=>typeof x==="string").join("\n");
        go({edit:{goal:cut(r.goal,360),steps:cut(steps,1500),test:r.file?"file":"review"}});
      })));
    }
  }
  function command(text){
    if(!/^\/skill(?:\s|$)/i.test(text))return false;
    if(api.privateGuide||S.busy||!doc()){meta("Open Learned skills from regular Chat when the deck is idle.");return true;}
    const name=text.slice(6).trim().toLowerCase();
    const skill=all().find(s=>s.name.toLowerCase()===name);
    if(name&&!skill){meta("No matching skill in this space. Use /skill to browse saved procedures.");return true;}
    go(skill?{prepare:skill.id}:{});
    if(!$("studio").hidden){box.value="";box.dispatchEvent(new Event("input"));}
    return true;
  }
  function describe(item){return ["name","goal","steps","ask","proof","route","test"].map(k=>k+" · "+item[k]).join("\n");}
  function portable(item){
    begin(item?"Export SKILL.md":"Import SKILL.md","Instructions only. Files, scripts, tools, credentials and approvals are never imported.");
    const text=item?["---","name: "+(item.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"holon-skill"),
      "description: "+JSON.stringify(item.goal),"---","","# "+item.name,"",item.steps,"","## Stop and ask",item.ask,"","## Evidence",item.proof].join("\n"):"";
    const input=field(page,item?"Portable instructions":"Paste Markdown for review",text,12,8000);
    if(item){
      input.readOnly=true;
      page.append(row(primary("Select to copy",()=>{input.focus();input.select();}),!MOBILE&&btn("Download SKILL.md",()=>{
        const a=document.createElement("a"),url=URL.createObjectURL(new Blob([text],{type:"text/markdown"}));
        a.download="SKILL.md";a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
      })));
    }else{
      const pick=el("input");pick.type="file";pick.accept=".md,text/markdown";
      pick.onchange=()=>{
        const f=pick.files[0];if(!f||f.size>8000){notice("Choose a small Markdown file.",true);return;}
        const reader=new FileReader();reader.onload=()=>{input.value=reader.result;};reader.readAsText(f);
      };
      page.append(pick,row(primary("Review imported skill",()=>{
        const source=clean(input.value.replace(/\r\n/g,"\n"),8000);
        const split=source.match(/^---\n([\s\S]*?)\n---\n([\s\S]+)$/);
        if(!split)throw Error("Include name and description between --- lines, followed by instructions.");
        const header=k=>{
          const line=split[1].split("\n").find(s=>s.startsWith(k+":"));
          const value=line?line.slice(k.length+1).trim():"";
          return value.startsWith('"')?JSON.parse(value):value;
        };
        const parts=split[2].trim().split(/\n## (?:Stop and ask|Evidence)\n/);
        go({edit:definition({name:header("name"),goal:header("description"),steps:parts[0].replace(/^# .+\n+/,""),
          ask:parts[1]||"Ask before making changes or switching routes.",proof:parts[2]||"Check the requested outcome independently.",
          route:"auto",test:"review"})});
      })));
    }
    page.append(row(btn("All skills",home)));
  }
  return {render,heartbeat,command,visit,stopPath,sync,portable,definition};
}
