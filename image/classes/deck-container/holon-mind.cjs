'use strict';

// One private record per endpoint and model. The classifier only sees the
// current request. No excerpts, tool payloads, hostnames or secrets on disk.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const temperatures={control:.15,tools:.30,code:.35,research:.45,reflection:.50,chat:.65,creative:.80};
const defaults={mode:'auto',adaptive:true,tracking:true,metered:false,temperatures};
const modes=['auto','fast','deliberate','default'];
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
  if(!modes.includes(input?.mode)||typeof input.adaptive!=='boolean'||typeof input.tracking!=='boolean')throw Error('Invalid policy');
  const values={};
  for(const k of Object.keys(temperatures)){
    const v=input.temperatures?.[k];
    if(!Number.isFinite(v)||v<0||v>2)throw Error('Temperature out of range');
    values[k]=Math.round(v*100)/100;
  }
  return {mode:input.mode,adaptive:input.adaptive,tracking:input.tracking,metered:input.metered===true,temperatures:values};
}
function family(name) {
  if(/^(computer|screen|desktop|browser|web_pilot)/.test(name))return 'control';
  if(/^(web_|search|gdrive)/.test(name))return 'web';
  if(/^(file_|read_file|write_file|bash|shell)/.test(name))return 'files';
  return 'other';
}
function summarize(rows){
  const requests=rows.filter(r=>r.task), tools=rows.filter(r=>r.family);
  const avg=k=>{const ns=requests.map(r=>r[k]).filter(Number.isFinite);return ns.length?Math.round(ns.reduce((a,b)=>a+b,0)/ns.length):null;};
  const weighted=requests.filter(r=>r.total>0 && r.thought!=null);
  const sum=k=>weighted.reduce((a,r)=>a+r[k],0);
  return {requests:requests.length,first:avg('first'),speed:avg('speed'),calls:tools.length,
    succeeded:tools.filter(r=>r.ok).length,thinking:sum('total')?Math.round(100*sum('thought')/sum('total')):null,
    estimated:weighted.some(r=>r.estimated),truncated:requests.filter(r=>r.cut).length,last:requests.at(-1)};
}
function review(state,support){
  const rows=state.rows, stats=summarize(rows);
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
  if(stats.requests>=5 && stats.thinking>=40){
    issues.push('Mind · Reasoning used at least 40% of measured output. Review reasoning in Mind.');
    if(!proposal && support.reasoning && state.policy.mode==='auto')proposal={mode:'fast'};
  }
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
  function record(row,rev,rejected){
    try{
      const s=read();
      if(s.rev!==rev)return;
      if(rejected)s.rejected=true;
      if(s.policy.tracking)s.rows=s.rows.concat(row).slice(-80);
      if(rejected||s.policy.tracking)save(s);
    }catch{/* Telemetry must never interrupt a turn. */}
  }
  return {read,save,record,id};
}
function support(p,s){
  const t=require('./src/inference').traits(p);
  const sampling=!s.rejected&&t.sampling&&s.caps.sampling!==false;
  const control=!s.rejected&&(t.effort||s.caps.effort===true);
  const native=!s.rejected&&p.type==='ollama'&&s.caps.thinking===true;
  return {...t,metered:t.metered||s.policy.metered,sampling,reasoning:control?'effort':native?'think':null};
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
  if(row)return {vision:flag(row.capabilities?.vision),tools:flag(row.capabilities?.trained_for_tool_use),
    thinking:row.capabilities?.reasoning?true:undefined,sampling:true};
  const list=await get(p.base_url.replace(/\/+$/,'')+'/models');
  const entry=Array.isArray(list?.data)&&list.data.find(m=>m.id===p.model);
  if(!entry)return null;
  const params=entry.supported_parameters;
  return {vision:flag(entry.capabilities?.vision),tools:flag(entry.capabilities?.tools),
    ...(Array.isArray(params)?{sampling:params.includes('temperature'),effort:params.includes('reasoning_effort')}:{})};
}
function active(){
  const p=require('./src/ollama').getActiveProvider();
  return p.type==='ollama'?{...p,model:require('./src/constants').MODEL}:p;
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
      s.policy=policy(msg.policy);s.rows=[];
    }else if(msg.op==='apply'){
      const {stats,proposal}=review(s,features);
      if(!proposal||JSON.stringify(msg.proposal)!==JSON.stringify(proposal))throw Error();
      s.trial={before:s.policy,baseline:stats};
      s.policy=policy(proposal.mode?{...s.policy,mode:proposal.mode}:
        {...s.policy,temperatures:{...s.policy.temperatures,[proposal.task]:proposal.value}});
      s.rows=[];
    }else if(['restore','keep'].includes(msg.op)&&s.trial){
      if(msg.op==='restore'){s.policy=policy(s.trial.before);s.rows=[];}
      delete s.trial;
    }else if(msg.op==='clear'){
      s.rows=[];if(s.trial)s.trial.baseline=summarize([]);
    }else if(msg.op==='retry'){delete s.rejected;}
    else throw Error();
    s.rev++;db.save(s);
  }
  const now=support(p,s);
  return {id:db.id,rev:s.rev,policy:s.policy,trial:s.trial,model:p.model||path.basename(p.model_path||''),
    type:p.type,support:now,context:cw.info(),limit:p.max_tokens||null,caps:s.caps,checked:s.checked,
    rejected:!!s.rejected,...review(s,now)};
}
function summary(){
  try{
    const p=active(),s=current(p).read(),cap=support(p,s);
    const stats=summarize(s.rows);
    return {location:cap.local?'local network or device':'remote',sampling:cap.sampling&&s.policy.adaptive?'adaptive':'model default',
      reasoningControl:cap.reasoning||'unconfirmed',reasoning:cap.reasoning?s.policy.mode:'model default',
      outputLimit:p.max_tokens||null,tracking:s.policy.tracking,requests:stats.requests,tools:stats.calls,successful:stats.succeeded};
  }catch{return undefined;}
}
function issues(){
  try{const p=active(),s=current(p).read();return review(s,support(p,s)).issues;}catch{return [];}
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
  const wanted=cfg.mode!=='auto'?cfg.mode:['code','research','reflection'].includes(task)?'deliberate':'fast';
  const requested=caps.reasoning&&wanted!=='default'?wanted:'default';
  const temp=cfg.adaptive&&caps.sampling?cfg.temperatures[task]:null;
  let first,started,seen=false,rejected=false;
  const send={...opts,think:undefined,reasoningEffort:undefined,extraOptions:{...opts.extraOptions},
    onToken:e=>{
      seen=true;
      started??=performance.now();
      if(e.type==='token'||e.type==='tool_calls')first??=performance.now();
      opts.onToken?.(e);
    }};
  // A private gateway may bill for calls. Keep explicit limits authoritative.
  if(cfg.metered && !p.max_tokens)send.maxTokens=Math.min(send.maxTokens||8192,4096);
  delete send.extraOptions.temperature;
  if(temp!=null)send.extraOptions.temperature=temp;
  if(requested!=='default'){
    if(caps.reasoning==='think')send.think=requested==='deliberate';
    else {send.effortSupported=true;send.reasoningEffort=requested==='fast'?'low':'high';}
  }
  if(job)job.recordTool=event=>{
    if(event.status!=='done')return;
    const group=family(event.name);
    db.record({family:group,ok:!event.failed},s.rev);
    if(group==='control')job.task='control';
    else if(job.task==='chat')job.task='tools';
  };
  const start=performance.now();
  let result;
  try{result=await dispatch(send);}
  catch(e){
    // Only retry a rejected *request*. Never replay an accepted stream or a tool.
    if(p.type!=='ollama'||seen||opts.signal?.aborted||![400,422].includes(e.httpStatus)||!/\b(temperature|reasoning_effort|think)\b/i.test(e.message)||
        (temp==null&&requested==='default'))throw e;
    delete send.extraOptions.temperature;delete send.think;delete send.reasoningEffort;
    result=await dispatch(send);rejected=true;
  }
  if(opts.signal?.aborted)return result;
  if(result.stats?.controls_rejected)rejected=true;
  const stop=performance.now(),stats=result.stats||{};
  const exact=Number.isSafeInteger(stats.reasoning_tokens)&&stats.reasoning_tokens>=0?stats.reasoning_tokens:null;
  const thought=exact??Math.ceil((result.thinking?.length||0)/4);
  const generated=Number.isSafeInteger(stats.eval_count)&&stats.eval_count>0?stats.eval_count:0;
  const total=Math.max(thought,generated||thought+Math.ceil((result.response?.length||0)/4));
  const speed=generated&&started&&stop-started>50?Math.round(generated*1000/(stop-started)):null;
  db.record({task,first:first?Math.round(first-start):null,speed,thought,total,estimated:exact==null,
    cut:!!result.truncated,temperature:rejected?null:temp,reasoning:rejected?'default':requested},s.rev,rejected);
  return result;
}
module.exports={handle,summary,issues,stream,classify,policy,review,store,defaults};
