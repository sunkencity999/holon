'use strict';

// One private record per endpoint and model. The classifier only sees the
// current request. No excerpts, tool payloads, hostnames or secrets on disk.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const temperatures={control:.15,tools:.30,code:.35,research:.45,reflection:.50,chat:.65,creative:.80};
const cognition=require('./holon-cognition.cjs');
const defaults={mode:'auto',adaptive:true,tracking:true,metered:false,temperatures,adapter:'auto',budgets:cognition.targets};
function classify(text,mode){
  const t=String(text||'').slice(0,4000);
  if(mode==='step'||/\b(click|tap|swipe|scroll|computer use|control|press|screen|navigate|open (?:the |my )?(?:app|browser))\b/i.test(t))return 'control';
  if(/\b(debug|code|refactor|implement|bug|repair|fix|compile|unit test|patch)\b/i.test(t))return 'code';
  if(/\b(research|compare|investigate|evidence|sources?|analyze|analyse|look up|verify)\b/i.test(t))return 'research';
  if(/\b(reflect|reflection|retrospective|review your|follow up)\b/i.test(t))return 'reflection';
  if(/\b(poem|creative|story|brainstorm|fiction|lyrics|imagine)\b/i.test(t))return 'creative';
  if(/\b(search|find|check|send|save|run|download|schedule|set|remind|open|list|use|read|tool)\b/i.test(t))return 'tools';
  return 'chat';
}
function policy(input) {
  if(typeof input?.adaptive!=='boolean'||typeof input.tracking!=='boolean')throw Error('Invalid policy');
  const values={};
  for(const k of Object.keys(temperatures)){
    const v=input.temperatures?.[k];
    if(!Number.isFinite(v)||v<0||v>2)throw Error('Temperature out of range');
    values[k]=Math.round(v*100)/100;
  }
  return {...cognition.settings(input),mode:input.mode,adaptive:input.adaptive,tracking:input.tracking,metered:input.metered===true,temperatures:values};
}
function family(name) {
  if(/^(computer|screen|desktop|browser|web_pilot)/.test(name))return 'control';
  if(/^(web_|search|gdrive|inspect_image$)/.test(name))return 'web';
  if(/^(file_|read_file|write_file|bash|shell)/.test(name))return 'files';
  return 'other';
}
const summarize=cognition.summarize;
function review(state,support){
  const rows=state.rows, stats={...summarize(rows),groups:cognition.groups(rows)};
  const issues=[];
  let proposal=null;
  if(!state.policy.tracking)return {issues,stats};
  for(const key of ['control','web','files','other']){
    const calls=rows.filter(r=>r.family===key);
    const n=calls.filter(r=>!r.ok).length;
    if(n<3||n*3<calls.length)continue;
    issues.push('Mind · '+n+' of '+calls.length+' '+key+' tool calls failed. Check access and arguments.');
    const task=key==='control'?'control':'tools';
    const v=state.policy.temperatures[task];
    if(!proposal && state.policy.adaptive && support.sampling && v>.05)
      proposal={task,value:Math.max(.05,Math.round((v-.10)*100)/100)};
  }
  const costly=cognition.slow(rows,state.policy);
  if(costly){
    issues.push('Mind · Repeated slow responses with high reasoning use for '+costly.category+'. Review this task in Mind.');
    if(!proposal&&state.policy.mode==='auto')proposal=costly;
  }
  if(stats.repeats>=2)issues.push('Mind · Repeated planning detected on multiple requests. Check the model and tool results.');
  if(stats.truncated>=2)issues.push('Mind · Multiple replies hit their output limit. Check context and answer limits.');
  if(stats.requests>=5 && stats.first>=8000)issues.push('Mind · Slow first response. Check model load, context size and network.');
  return {stats,issues,proposal:state.trial?null:proposal};
}
function identity(p){
  return crypto.createHash('sha256').update(JSON.stringify([p.type,p.base_url,p.model||p.model_path,p.api_version])).digest('hex');
}
function store(dir,p){
  const id=identity(p), file=path.join(dir,'holon-mind-'+id+'.json');
  function read(){
    if(!fs.existsSync(file))return {version:1,rev:0,policy:defaults,rows:[],caps:{}};
    const s=JSON.parse(fs.readFileSync(file,'utf8'));
    if(s.version!==1||!Array.isArray(s.rows)||!Number.isSafeInteger(s.rev))throw Error('Unknown Mind data');
    s.policy=policy(s.policy);
    return s;
  }
  function save(s){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const tmp=file+'.'+crypto.randomUUID();
    try{fs.writeFileSync(tmp,JSON.stringify(s),{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);}
    finally{try{fs.unlinkSync(tmp);}catch{}}
  }
  function record(row,rev,rejected,ignored){
    try{
      const s=read();
      if(s.rev!==rev)return;
      if(rejected==='sampling')s.rejected=true;
      if(rejected==='reasoning')s.rejectedReason=true;
      if(ignored && s.policy.tracking)s.ignored=true;
      if(s.policy.tracking)s.rows=s.rows.concat(row).slice(-80);
      if(rejected||s.policy.tracking)save(s);
    }catch{/* Telemetry must never interrupt a turn. */}
  }
  return {read,save,record,id};
}
function support(p,s){
  const t=require('./src/inference').traits(p);
  const sampling=!s.rejected&&t.sampling&&s.caps.sampling!==false;
  return {...t,metered:t.metered||s.policy.metered,sampling,reasoning:cognition.adapter(p,s,t)};
}
async function discover(p){
  const cw=require('./src/context-window');
  const get=(url,extra)=>cw.getJson(url,{}, {timeoutMs:2200,...extra});
  if(p.type==='ollama'){
    const data=await get('http://127.0.0.1:'+require('./src/constants').OLLAMA_PORT+'/api/show',
      {method:'POST',body:{model:p.model}});
    const a=data?.capabilities;
    if(Array.isArray(a))return {vision:a.includes('vision'),tools:a.includes('tools'),thinking:a.includes('thinking')&&!/gpt-oss/i.test(p.model)};
  }
  if(p.type!=='openai'||!require('./src/inference').traits(p).local)return null;
  const base=new URL(p.base_url);
  const data=await get(base.origin+'/api/v1/models');
  const row=Array.isArray(data?.models)&&data.models.find(m=>m.key===p.model||m.loaded_instances?.some(i=>i.id===p.model));
  const flag=v=>typeof v==='boolean'?v:undefined;
  const list=await get(p.base_url.replace(/\/+$/,'')+'/models').catch(()=>null);
  const entry=Array.isArray(list?.data)&&list.data.find(m=>m.id===p.model);
  if(!entry&&!row)return null;
  return {vision:flag(row?.capabilities?.vision??entry?.capabilities?.vision),
    tools:flag(row?.capabilities?.trained_for_tool_use??entry?.capabilities?.tools),
    ...(row?{sampling:true}:{}),...cognition.options(entry?.supported_parameters,row?.capabilities?.reasoning)};

}
function active(){
  const p=require('./src/ollama').getActiveProvider();
  return p.type==='ollama'?{...p,model:require('./src/constants').MODEL}:p;
}
const modelName=p=>p.model||path.basename(p.model_path||'');
// Use the same selection as Chat without probing or copying provider settings.
function selectedModel(){
  try{return modelName(active());}catch{return '';}
}
const current=p=>store(require('./src/constants').PRE_DIR,p);
// Opening Mind can refresh local capabilities. Avoid repeated probes on
// servers without a metadata API, and never delay a foreground inference.
const attempts=new Map();
async function check(p,db){
  attempts.set(db.id,Date.now());
  if(attempts.size>32)attempts.delete(attempts.keys().next().value);
  const caps=await discover(p);
  if(caps){
    const state=db.read();
    state.caps=caps;state.checked=Date.now();db.save(state);
  }
}
async function handle(msg){
  const p=active(), db=current(p), cw=require('./src/context-window');
  if(msg.op==='probe'){
    await Promise.all([check(p,db),cw.refresh({force:true,timeoutMs:5000})]);
  }else if(msg.op==='get' && Date.now()-Math.max(db.read().checked||0,attempts.get(db.id)||0)>1800000){
    await check(p,db).catch(()=>{});
  }
  if(identity(active())!==db.id)throw Error();
  const s=db.read();
  const features=support(p,s);
  if(!['get','probe'].includes(msg.op)){
    if(msg.id!==db.id||msg.rev!==s.rev)throw Error('Refresh Mind');
    if(msg.op==='save'){
      if(s.trial)throw Error();
      const next=policy(msg.policy);
      if(next.adapter!==s.policy.adapter){delete s.rejectedReason;delete s.ignored;}
      s.policy=next;s.rows=[];
    }else if(msg.op==='apply'){
      const {stats,proposal}=review(s,features);
      if(!proposal||JSON.stringify(msg.proposal)!==JSON.stringify(proposal))throw Error();
      s.trial={before:s.policy,baseline:stats,category:proposal.category||proposal.task};
      s.policy=policy(proposal.category?{...s.policy,budgets:{...s.policy.budgets,[proposal.category]:proposal.budget}}:proposal.mode?{...s.policy,mode:proposal.mode}:
        {...s.policy,temperatures:{...s.policy.temperatures,[proposal.task]:proposal.value}});
      s.rows=[];
    }else if(['restore','keep'].includes(msg.op)&&s.trial){
      if(msg.op==='restore'){s.policy=policy(s.trial.before);s.rows=[];}
      delete s.trial;
    }else if(msg.op==='clear'){
      s.rows=[];if(s.trial)s.trial.baseline=summarize([]);
    }else if(msg.op==='retry'){delete s.rejected;delete s.rejectedReason;delete s.ignored;}
    else throw Error();
    s.rev++;db.save(s);
  }
  const now=support(p,s);
  return {id:db.id,rev:s.rev,policy:s.policy,trial:s.trial,model:modelName(p),
    type:p.type,support:now,context:cw.info(),limit:p.max_tokens||null,caps:s.caps,checked:s.checked,
    rejected:!!s.rejected,rejectedReason:!!s.rejectedReason,ignored:!!s.ignored,...review(s,now)};
}
function summary(){
  try{
    const p=active(),s=current(p).read(),cap=support(p,s);
    const stats=summarize(s.rows);
    return {location:cap.local?'local network or device':'remote',sampling:cap.sampling&&s.policy.adaptive?'adaptive':'model default',
      reasoningControl:cap.reasoning||'guidance only',reasoning:s.policy.mode,
      vision:s.caps?.vision,outputLimit:p.max_tokens||null,tracking:s.policy.tracking,requests:stats.requests,tools:stats.calls,successful:stats.succeeded};
  }catch{return undefined;}
}
function issues(){
  try{const p=active(),s=current(p).read();return review(s,support(p,s)).issues;}catch{return [];}
}
// A local server can be busy reading a long transcript before the first
// response body byte. Extend only that wait, never the stall limit mid-stream.
function streamTimeout(req,body,local,onTimeout,configured=process.env.PRE_STREAM_IDLE_MS){
  const idle=parseInt(configured||'120000',10);
  let wait=idle;
  if(local&&!configured){
    // Allow 500 ms per KiB of serialized input, up to ten minutes.
    wait=Math.max(idle,Math.min(600000,Math.ceil(Buffer.byteLength(body)/1024)*500));
    if(wait>idle)req.once('response',res=>res.once('data',()=>{
      wait=idle;
      req.setTimeout(idle);
    }));
  }
  req.setTimeout(wait,()=>onTimeout(wait));
}
async function stream(opts,dispatch){
  const job=opts.signal?.holon;
  if((!job?.task&&!opts.holonTask)||opts.escalate)return dispatch(opts);
  const p=opts.forceLocal?{type:'ollama',model:opts.model||require('./src/constants').MODEL}:active();
  const db=current(p);
  let s;
  try{s=db.read();}catch{return dispatch(opts);}
  const cfg=s.policy, caps=support(p,s);
  const task=opts.holonTask||job.task;
  if(!Object.hasOwn(temperatures,task))return dispatch(opts);
  const plan=cognition.plan(cfg,caps,s.caps.levels,task,job);
  const {option,guide,stage,budget,category}=plan;
  job?.phase?.(stage);
  const messages=opts.messages?.slice()||[];
  if(guide&&(!opts.maxTokens||opts.maxTokens>=256)){
    const i=messages.findIndex(m=>m.role==='system'&&typeof m.content==='string');
    const hint='Reasoning preference. '+guide;
    if(i<0)messages.unshift({role:'system',content:hint});
    else messages[i]={...messages[i],content:messages[i].content+'\n'+hint};
  }
  const temp=cfg.adaptive&&caps.sampling?cfg.temperatures[task]:null;
  let first,started,seen=false,rejected=null,hidden=0,long=false,repeated=false;
  const repeat=cognition.repetition();
  const send={...opts,messages,reasoningControl:undefined,think:undefined,reasoningEffort:undefined,extraOptions:{...opts.extraOptions},
    onToken:e=>{
      seen=true;
      started??=performance.now();
      if(e.type==='token'||e.type==='tool_calls')first??=performance.now();
      if(e.type==='thinking'&&!first&&!repeated&&repeat(e.content)){
        repeated=true;job?.phase?.('reconsider');
      }
      if(e.type==='thinking'&&!first&&!long&&!repeated){
        hidden+=e.content?.length||0;
        if(performance.now()-start>8000||hidden>Math.max(2048,budget*8)){
          long=true;job?.phase?.('deep');
        }
      }
      opts.onToken?.(e);
    }};
  // A private gateway may bill for calls. Keep explicit limits authoritative.
  if(cfg.metered && !p.max_tokens)send.maxTokens=Math.min(send.maxTokens||8192,4096);
  delete send.extraOptions.temperature;
  if(temp!=null)send.extraOptions.temperature=temp;
  if(option?.kind==='think')send.think=option.value;
  else if(option)send.reasoningControl=option;
  if(job)job.recordTool=event=>{
    job.after?.(event);
    if(event.status!=='done')return;
    const group=family(event.name);
    db.record({family:group,category,ok:!event.failed},s.rev);
    if(group==='control')job.task='control';
    else if(job.task==='chat')job.task='tools';
  };
  const start=performance.now();
  let result;
  try{result=await dispatch(send);}
  catch(e){
    // Only retry a rejected *request*. Never replay an accepted stream or a tool.
    if(p.type!=='ollama'||seen||opts.signal?.aborted||![400,422].includes(e.httpStatus)||!/\b(temperature|reasoning_effort|think)\b/i.test(e.message)||
        (temp==null&&!option))throw e;
    if(/\bthink\b/i.test(e.message)&&option){delete send.think;rejected='reasoning';}
    else {delete send.extraOptions.temperature;rejected='sampling';}
    result=await dispatch(send);
  }
  if(opts.signal?.aborted)return result;
  if(result.stats?.controls_rejected)rejected=result.stats.rejected_control||'sampling';
  const stop=performance.now(),stats=result.stats||{};
  const exact=Number.isSafeInteger(stats.reasoning_tokens)&&stats.reasoning_tokens>=0?stats.reasoning_tokens:null;
  const thought=exact??Math.ceil((result.thinking?.length||0)/4);
  const generated=Number.isSafeInteger(stats.eval_count)&&stats.eval_count>0?stats.eval_count:0;
  const visible=generated?Math.max(0,generated-thought):
    Math.ceil(((result.response?.length||0)+(result.toolCalls?.length?JSON.stringify(result.toolCalls).length:0))/4);
  const total=thought+visible;
  const speed=generated&&started&&stop-started>50?Math.round(generated*1000/(stop-started)):null;
  const control=cfg.mode==='default'?'native':option&&rejected!=='reasoning'?option.kind:'guide';
  const missed=exact!=null&&((control==='budget'&&thought>budget+32)||
    (['template','think'].includes(control)&&!option.value&&thought>32)||
    (control==='effort'&&option.value==='none'&&thought>32));
  const ignored=missed&&s.rows.filter(r=>r.control===control&&r.tested&&r.rev===s.rev).slice(-2).filter(r=>r.missed).length===2;
  if(job)job.repeated=repeated;
  if(job&&long)job.stalled=true;
  db.record({task,category,stage,budget,control,missed,repeated,rev:s.rev,tested:exact!=null,first:first?Math.round(first-start):null,
    speed,thought,total,visible,estimated:exact==null||!generated,cut:!!result.truncated,
    temperature:rejected==='sampling'?null:temp,reasoning:plan.reasoning},s.rev,rejected,ignored);
  return result;
}
module.exports={handle,summary,selectedModel,issues,stream,streamTimeout,classify,policy,review,store,defaults};
