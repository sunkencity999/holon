// Shared desktop and phone controller. The scheduler receives no free text.
// UI observations are evidence of tool use, never authorisation to repeat it.
function evolution(ui){
  "use strict";
  const {space,doc,change,show,here,page,begin,btn,primary,row,field,choice,panel,
    heading,noteLine,stamp,uid,notice,call,api,fillDraft}=ui;
  const titles={embodiment:"Work with StackChan",system:"Inspect the deck",research:"Research a question",document:"Work with a document",
    reminder:"Manage reminders",schedule:"Check a schedule",media:"Find media",message:"Review messages",
    app:"Navigate an app",recall:"Recall previous work"};
  const cue={
    embodiment:/\b(stack[ -]?chan|pre buddy|your robot|body_\w+)\b/i,
    system:/\b(heartbeat|system health|volume|device status|display sleep|screen timeout|disk space|service status|your (?:own |)(?:harness|tools|eyes|ears|capabilities)|yourself|deck status)\b/i,
    reminder:/\b(remind|reminder|alarm|timer)s?\b/i, schedule:/\b(calendar|schedule|meeting|appointment)s?\b/i,
    message:/\b(inbox|e-?mail|messages?)\b/i, media:/\b(video|youtube|media|picture|image|photo)s?\b/i,
    recall:/\b(recall|remember|memory|memories)\b/i, document:/\b(files?|documents?|reports?|download|pdf|spreadsheet|codebase)\b/i,
    research:/\b(research|sources?|compare|investigate|look up|search the web|fact check)\b/i,
    app:/\b(app|screen|phone|desktop|tap|window)\b/i
  };
  const intent=text=>Object.keys(cue).find(k=>cue[k].test(text));
  const actions={display_status:"inspect",device_status:"inspect",set_volume:"tune",set_brightness:"tune",set_screen_timeout:"tune",set_system_toggle:"tune",body_status:"sense",body_sense:"sense",body_look:"pose",body_gesture:"pose",
    body_expression:"express",body_settings:"tune",deck_inspect:"inspect",deck_status:"inspect",deck_health:"health",deck:"inspect",
    web_search:"search",web_fetch:"fetch",web_pilot:"browse",browser:"browse",file_list:"find",
    list_dir:"find",glob:"find",grep:"find",list_files:"find",file_search:"find",search_files:"find",file_read:"read",read_file:"read",
    file_write:"create",write_file:"create",file_edit:"edit",calendar_events:"calendar",
    calendar_create:"schedule",calendar_add:"schedule",set_alarm:"alarm",set_timer:"alarm",
    memory_search:"memory",present_media:"media",google_mail:"mail",apple_mail:"mail",gdrive:"find"};
  const families={embodiment:/sense|pose|express|tune/,system:/inspect|health|tune/,research:/search|fetch|browse/,document:/find|read|edit|create|download/,
    reminder:/alarm|schedule/,schedule:/schedule|calendar/,message:/mail/,media:/media/,recall:/memory/,app:/see|tap|scroll|open/};
  const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k);
  function operation(name,args){
    const a=args&&args.action;
    if(name==="native_action"){
      if(["set_volume","set_mute","set_brightness","set_adaptive_brightness","set_auto_rotate","set_touch_sounds","set_display_sleep"].includes(a))return "tune";
      return ["device_status","disk_space","get_volume","get_mute","get_brightness","get_adaptive_brightness","get_auto_rotate","get_touch_sounds","get_display_sleep","service_status"].includes(a)?"inspect":"";
    }
    if(name==="buddy_control")return !args||!Object.keys(args).length?"sense":args.gesture?"pose":"tune";
    if(name==="screen"||name==="computer")
      return ["see","tap","type","scroll","open","wait","read"].includes(a)?a:a==="click"?"tap":"";
    if(name==="gdrive" && ["download","export"].includes(a))return "download";
    return own(actions,name)?actions[name]:"";
  }
  const names={tools:"Deck tools",web:"Browser",app:"Signed-in app",connected:"Connected service"};
  const steps={sense:"Check the connected body, user permissions and live readings.",
    pose:"Check clearance and manual control before a requested movement. Stop on refusal.",
    express:"Respect quiet hours and the current activity before signaling.",
    tune:"Change only the requested setting and confirm the device readback.",
    inspect:"Inspect current capabilities before relying on memory.",health:"Check live system health.",
    find:"Locate candidates and compare names, dates and revisions.",read:"Read the selected source.",
    create:"Create only the requested item. Keep the original intact.",edit:"Preview the exact change before editing.",
    verify:"Verify the requested result independently.",search:"Find relevant primary sources.",
    fetch:"Read the source and compare its claims with the evidence.",browse:"Inspect the current page and confirm the destination.",
    download:"Save a separate copy and verify the file receipt.",calendar:"Check dates, time zones and existing entries.",
    schedule:"Schedule once after checking for duplicates.",alarm:"Confirm the requested time and existing alarms.",
    see:"Inspect the current window and identify the target.",tap:"Use the named control after confirming the target.",
    type:"Check that the correct field has focus before typing.",scroll:"Scroll and inspect again.",
    open:"Open the requested app.",memory:"Check relevant memories against current facts.",
    media:"Deliver verified links inline.",mail:"Check the active mailbox and intended message.",
    check:"Read the result back.",wait:"Wait for the interface to settle."};
  const plan=(kind,v)=>({
    name:titles[kind],goal:titles[kind]+" using the current request and live device state.",
    steps:(v.recovery?["Check for partial changes and duplicates before proceeding."]:[])
      .concat(v.ops.map(o=>steps[o])).join("\n").slice(0,1500),
    ask:"Stop on ambiguity, changed targets, refusals or missing permissions. Never repeat an uncertain change.",
    proof:"Read back the requested result and report what remains unverified.",
    route:v.route,test:v.ops.includes("download")?"file":"review"
  });
  let state=null,active=null,request=0,chosen=null;
  const live=()=>state&&state.session===talkingIn&&!api.privateGuide;
  async function sync(op,values){
    if(api.privateGuide||!S.link)return;
    const id=++request,session=talkingIn;
    const result=await call("heartbeat",Object.assign({op:op||"reflection"},values));
    if(session!==talkingIn||api.privateGuide||id!==request)return;
    if(!result.heartbeat||!Array.isArray(result.heartbeat.skills))return;
    state=Object.assign({session},result.heartbeat);
    return state;
  }
  const refresh=()=>sync().catch(()=>{state=null;});
  const reset=()=>{request++;state=active=chosen=null;};
  document.addEventListener("holon:session",()=>{reset();refresh();});
  document.addEventListener("holon:paint",()=>{if(api.privateGuide)reset();});
  document.addEventListener("holon:turn",()=>{
    active=chosen=null;
    if(!live()||!state.enabled||!state.learning||S.mode==="guide"||!S.job||/^Use learned skill ·/i.test(box.value))return;
    const kind=intent(box.value);
    active={kind,session:talkingIn,id:S.job,calls:new Map(),closed:new Set(),ops:[],route:"tools",count:0};
    if((state.suspended||[]).includes(kind))return;
    const hit=state.skills.find(s=>s.kind===kind&&!s.retired&&["Practiced","Mastered"].includes(s.versions[0].stage));
    if(hit){
      chosen=kind;
      meta("Using experience · "+titles[kind]+" · "+hit.wins+" verified outcomes");
    }
  });
  function finish(aborted){
    const a=active;active=null;
    if(!a||!live()||a.session!==talkingIn||!a.ops.length||a.unknown)return;
    const ops=a.ops,chain=ops.join(" ");
    const kind=a.kind||Object.keys(families).find(k=>families[k].test(chain));
    if(!kind||(!families[kind].test(chain)&&a.route!=="app"&&!a.file))return;
    // Receipts verify a narrow mechanical result. Do not attribute that
    // proof to unrelated actions or to the contents of a model answer.
    const documentProof=a.file&&ops.every(o=>["find","search","browse","download","read","fetch"].includes(o)) ||
      a.readback&&a.writes===1&&ops.every(o=>["find","create","read"].includes(o));
    const verified=ops.length<=16 && (kind==="system"&&a.nativeProof===a.count&&a.count>0 || kind==="document"&&documentProof ||
      kind==="system"&&!a.hasNative&&a.measured&&ops.every(o=>o==="inspect"||o==="health")&&!a.setting);
    const proof=aborted||a.blocked||a.calls.size?"failed":verified?"verified":"observed";
    observe({kind,route:a.route,ops:ops.slice(0,16),id:a.id,count:a.count,proof});
  }
  function observe(data){
    if(!live()||!state.learning||!state.enabled)return;
    sync("observe",data).catch(()=>{meta("Reflection could not record this run. No action was repeated.","warn");});
  }
  document.addEventListener("holon:steer",()=>{if(active)active.blocked=true;});
  document.addEventListener("holon:disconnect",reset);
  document.addEventListener("holon:event",({detail:m})=>{
    const a=active;
    if(!a||a.session!==talkingIn||!m||m.job!==a.id||api.privateGuide)return;
    if(m.type==="tool_call"){
      const op=operation(m.name,m.args);
      if(!op||!m.id||a.calls.has(m.id)||a.closed.has(m.id)||++a.count>60){a.unknown=true;return;}
      const args=m.args||{},call={op};
      if(["native_action","set_volume","set_brightness","set_screen_timeout","set_system_toggle","display_status","device_status"].includes(m.name)){
        call.native=m.name==="native_action"?args.action:m.name;
        a.hasNative=true;
        if(!a.kind)a.kind="system";
      }
      if(m.name==="deck"&&args.action!=="status"&&args.action!=="inspect")a.setting=true;
      // Only a single short write followed by a separate complete read can
      // qualify. Drop both values when the turn ends, including on disconnect.
      if(op==="create"){
        a.writes=(a.writes||0)+1;
        if(typeof args.path==="string"&&args.path&&typeof args.content==="string"&&
          args.content.trim()&&args.content.length<4000)call.file={path:args.path,text:args.content};
      }
      if(a.written&&["file_read","read_file"].includes(m.name)&&!args.offset&&args.path===a.written.path)
        call.expected=a.written.text;
      a.calls.set(m.id,call);
      if(m.name==="computer"||m.name==="screen")a.route="app";
      else if(["browser","web_pilot"].includes(m.name))a.route="web";
      else if(["gdrive","google_mail","apple_mail"].includes(m.name))a.route="connected";
      if(a.ops[a.ops.length-1]!==op)a.ops.push(op);
    }
    if(m.type==="tool_result"){
      const call=a.calls.get(m.id),op=call&&call.op;
      a.calls.delete(m.id);a.closed.add(m.id);
      if(!op||m.failed||m.status!=="done"||/^\s*(error|denied|blocked|cancelled|refused)\b/i.test(m.output||""))a.blocked=true;
      else if(call.native){
        try{
          const receipt=JSON.parse(m.output);
          if(receipt.state==="verified"&&receipt.action===call.native){
            a.nativeProof=(a.nativeProof||0)+1;
          }
        }catch(ignored){}
      }
      else if(call.file)a.written=call.file;
      else if(call.expected!==undefined){
        if(call.expected===m.output)a.readback=true;
        else a.blocked=true;
      }else if(op==="health")try{
        const checks=JSON.parse(m.output).checks;
        a.measured=Array.isArray(checks)&&checks.length>0;
      }catch(e){}
    }
    if(m.type==="holon_web_card"&&m.display==="file"&&m.item&&m.item.size>0&&/^[a-f0-9]{64}$/.test(m.item.sha256))a.file=true;
    if(m.type==="done"||m.type==="error")finish(m.aborted||m.type==="error");
  });
  function confirmed(item,r,status){
    const kind=intent(item.name+" "+item.goal);
    if(!kind||!r.trace||!r.trace.length)return;
    observe({kind,ops:r.trace,id:r.id,route:r.route,count:r.count,proof:status==="confirmed"?"verified":"corrected"});
  }
  function badge(container){
    if(!live()||!state.skills.length||S.self)return;
    const b=btn("",()=>show("Reflection"),"orbit-signal");
    b.setAttribute("aria-label","Reflection · "+state.skills.length+" procedures");
    const stars=el("span","skill-orbit");
    stars.setAttribute("aria-hidden","true");
    state.skills.forEach((s,i)=>{
      const dot=el("i",s.retired?"dim":"");
      dot.style.setProperty("--angle",Math.round(i*360/state.skills.length)+"deg");
      stars.append(dot);
    });
    b.append(stars,el("span","",state.skills.length+" learned · "+state.skills.filter(s=>!s.retired&&s.versions[0].stage==="Revising").length+" revising"));
    container.append(b);
  }
  function ribbon(container){
    if(S.self)return;
    container.append(row(btn("Reflection",()=>show("Reflection")),btn("Import SKILL.md",()=>show("SkillFile"))));
    badge(container);
  }
  function render(token){
    begin("Reflection","Local procedural memory · "+(MOBILE?"Android":"Desktop"));
    const status=noteLine("Checking this space…");page.append(status);
    sync().then(b=>{
      if(!here(token))return;
      status.textContent=b?"Runs locally with Heartbeat after 8 a.m. Keeps up to 48 operation sequences from tool-enabled chat in this space. No prompts, arguments, results or images. No extra model requests.":"Reconnect or update the engine to inspect learning.";
      if(!b)return;
      const act=(op,fields)=>async()=>{
        if(!await sync(op,fields))throw Error("Refresh Reflection to check the result.");
        if(here(token))show("Reflection");
      };
      page.append(noteLine("Automatic checks cover a verified native read or change, a health reading, a file receipt or an exact short file read-back. Other outcomes need confirmation. A check verifies the operation only. Review the result for accuracy."));
      if(!b.enabled)page.append(row(primary("Open Heartbeat",()=>show("Heartbeat"))));
      else page.append(row(primary(b.learning?"Pause reflection":"Enable reflection",act(b.learning?"reflectOff":"reflectOn")),
        b.learning&&btn("Reflect now",act("reflectNow"))));
      page.append(noteLine(b.count+" recent observations · "+(b.reviewed?"Last review "+stamp(b.reviewed):"No review yet")),
        noteLine("After three verified outcomes and at least 75% verified runs, Holon can recall a procedure for matching requests. It cannot grant permission. Corrections suspend recall at review."));
      if(b.skills.length)badge(page);
      for(const item of b.skills){
        const v=item.versions[0],kind=item.kind,rev=v.rev;
        const card=panel(titles[kind],(item.retired?"Dormant":v.stage)+" · revision "+rev+(item.pinned?" · frozen":"")+" · "+names[v.route]);
        if(!item.retired&&(b.suspended||[]).includes(kind))card.append(noteLine("Recall paused until a new verified outcome."));
        const bar=el("meter","skill-score");bar.max=item.total;bar.value=item.wins;
        card.append(bar,noteLine(item.wins+" verified of "+item.total+" runs · "+item.average+" actions on average · "+item.best+" on selected route"),
          el("p","skill-line",plan(kind,v).steps));
        const args={kind,rev};
        card.append(row(btn("Make editable copy",()=>show("Skills",{edit:plan(kind,v)})),
          btn("Share procedure",()=>show("Skills",{share:plan(kind,v)}))));
        if(b.enabled&&b.learning){
          card.append(row(btn(item.pinned?"Resume learning":"Retire",act(item.pinned?"resumeSkill":"retire",args))));
          for(const old of item.versions.slice(1)){
            const details=el("details");details.append(el("summary","","Revision "+old.rev+" · "+stamp(old.at)),
              holonDiff(plan(kind,v).steps,plan(kind,old).steps),noteLine(old.stage+" · "+names[old.route]),
              btn("Restore and freeze",act("restoreSkill",{kind,rev,previous:old.rev})));
            card.append(details);
          }
          const remove=btn("Forget pattern",()=>remove.replaceWith(btn("Confirm removal of pattern and observations",act("forgetPattern",args))));
          card.append(row(remove));
        }
        page.append(card);
      }
      if(b.enabled&&b.learning&&b.recent&&b.recent.length){
        const log=el("details","studio-card");
        log.append(el("summary","","Recent evidence · correct a result"));
        for(const r of b.recent){
          const verdict=proof=>act("verdict",{id:r.id,before:r.proof,proof});
          log.append(heading(titles[r.kind]+" · "+stamp(r.at)),noteLine(r.ops.join(" → ")+" · "+r.proof),
            row(r.proof==="observed"&&btn("I verified this",verdict("verified")),
              r.proof!=="corrected"&&btn("Mark incorrect",verdict("corrected"))));
        }
        page.append(log);
      }
      if(!MOBILE)page.append(row(btn("Inspect PRE patterns",async()=>{
        const reply=await call("patterns",{});
        if(!here(token))return;
        page.append(heading("PRE · this deck"),noteLine("Only recognized operation names. Review before saving in this space."));
        for(const p of reply.patterns){
          const ops=p.ops.map(name=>operation(name,{})).filter(Boolean);
          if(!ops.length)continue;
          const kind=Object.keys(families).find(k=>families[k].test(ops.join(" ")))||"app";
          page.append(row(btn(ops.join(" → "),()=>show("Skills",{edit:plan(kind,{ops,route:"auto"})})),
            noteLine(p.lessons+" experience entries mention these tools")));
        }
        if(!reply.patterns.length)page.append(noteLine("No compatible automatic patterns yet."));
      })));
      if(b.learning||b.count||b.reviewed){
        const forget=btn("Clear reflection",()=>forget.replaceWith(btn("Erase this space’s observations and automatic skills",act("forgetReflection"))));
        page.append(row(forget));
      }
    }).catch(()=>{if(here(token))status.textContent="Reconnect and open Reflection again.";});
  }
  return {render,ribbon,badge,refresh,confirmed,operation,learning:()=>live()&&state.enabled&&state.learning,strategy:()=>chosen};
}

// Avoid quadratic work on a long document. Keep equal edges and, for a
// large middle, show the two blocks in order. Never render HTML from a diff.
function holonDiff(before,after){
  const out=el("pre","holon-diff"),a=before.split("\n"),b=after.split("\n");
  let start=0,endA=a.length,endB=b.length;
  while(start<endA&&start<endB&&a[start]===b[start])start++;
  if(start===a.length&&start===b.length){out.textContent="No text changes";return out;}
  while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){endA--;endB--;}
  const n=endA-start,m=endB-start;
  const line=(type,value)=>out.append(el("span",type==="+"?"added":type==="-"?"removed":"",type+" "+value+"\n"));
  if(start>2)line(" ","… "+(start-2)+" unchanged lines");
  for(let i=Math.max(start-2,0);i<start;i++)line(" ",a[i]);
  if(n*m<=60000&&m+n<1200){
    const d=Array.from({length:n+1},()=>new Uint16Array(m+1));
    for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)
      d[i][j]=a[start+i]===b[start+j]?1+d[i+1][j+1]:Math.max(d[i+1][j],d[i][j+1]);
    let i=0,j=0;
    while(i<n||j<m){
      if(i<n&&j<m&&a[start+i]===b[start+j]){line(" ",a[start+i++]);j++;}
      else if(j===m||i<n&&d[i+1][j]>=d[i][j+1])line("-",a[start+i++]);
      else line("+",b[start+j++]);
    }
  }else{
    if(n)line("-",a.slice(start,endA).join("\n- "));
    if(m)line("+",b.slice(start,endB).join("\n+ "));
  }
  for(let i=endA;i<Math.min(endA+2,a.length);i++)line(" ",a[i]);
  return out;
}

function holonPreview(tool,args){
  const from=args.old_string===undefined?args.old:args.old_string;
  const to=args.new_string===undefined?args.new:args.new_string;
  if(tool==="file_edit"&&typeof from==="string"&&typeof to==="string")return holonDiff(from,to);
  if(tool==="file_write"&&typeof args.content==="string"){
    const p=el("details","write-preview");
    p.append(el("summary","","Proposed contents · existing files may be replaced"),el("pre","holon-diff",args.content));
    return p;
  }
  if(tool==="file_delete")return el("p","warn","Permanent deletion · check the exact file below. No automatic undo.");
  if(tool==="deck"&&/set|pause|resume/.test(args.action||""))return el("p","warn","Device setting · verify the requested value before allowing it.");
  return null;
}
