'use strict';

const crypto=require('node:crypto');
// Targets concern reasoning only. -1 leaves the budget open, even for a
// provider with a hard reasoning budget. Never replace max_tokens with one.
const targets={greeting:32,chat:96,control:128,tools:128,multi:512,code:2048,research:-1,reflection:-1,creative:512};
const modes=['auto','fast','deliberate','deep','default']; // fast is the existing Reflex preference
const adapters=['auto','guide','effort','budget','template'];
function settings(input){
  const adapter=input.adapter??'auto';
  if(!modes.includes(input.mode)||!adapters.includes(adapter))throw Error('Unknown reasoning policy');
  const budgets={...targets};
  for(const key of Object.keys(targets)){
    const n=input.budgets?.[key]??targets[key];
    if(!Number.isInteger(n)||n< -1||n>65536)throw Error('Invalid reasoning target');
    budgets[key]=n;
  }
  return {adapter,budgets};
}
function classify(text){
  const s=String(text||'').trim().slice(0,4000);
  return {greeting:/^(hi|hey|hello|thanks|thank you|ok|okay|got it|good (morning|evening))[.! ]*$/i.test(s),
    skill:/^Use learned skill · /i.test(s),multi:/\b(then|after that|multi-step|step by step|plan and)\b/i.test(s)};
}
function options(params,reasoning){
  const supported=Array.isArray(params)?params:null;
  const values=reasoning?.allowed_options;
  const levels=Array.isArray(values)?['off','low','medium','high','on'].filter(k=>values.includes(k)):[];
  return {...(supported?{sampling:supported.includes('temperature'),budget:supported.includes('reasoning_budget_tokens'),
      template:supported.includes('chat_template_kwargs')&&supported.includes('enable_thinking')}:{ }),
    ...(levels.length?{levels}:{}),...(levels.length||supported?{effort:!!levels.length||supported.includes('reasoning_effort')}:{})};
}
function adapter(p,s,t){
  if(s.rejectedReason||s.ignored||s.policy.adapter==='guide')return null;
  if(p.type==='ollama')return s.caps.thinking&&!/gpt-oss/i.test(p.model)?'think':null;
  if(!['openai','azure','llamacpp'].includes(p.type))return null;
  const manual=s.policy.adapter;
  if(manual&&manual!=='auto')return t.local||manual==='effort'?manual:null;
  if(p.type==='llamacpp'||(t.local&&s.caps.budget))return 'budget';
  if(t.effort||s.caps.effort)return 'effort';
  if(t.local&&s.caps.template)return 'template';
  return null;
}
function plan(policy,caps,levels,task,job={}){
  const mode=policy.mode;
  const retry=job.failed||job.stalled||job.repeated;
  const category=job.skill?'tools':job.greeting?'greeting':
    (job.multi||job.calls>=2)&&['tools','control','chat'].includes(task)?'multi':task;
  const base=policy.budgets?.[category]??targets[category];
  const open=mode==='default'||mode==='deep'||(base<0&&mode!=='fast');
  const budget=open?-1:retry?Math.max(base,1024):mode==='fast'?Math.min(128,base<0?128:base):
      mode==='deliberate'&&base>=0?Math.max(base,1024):base;
  const fast=budget>=0&&budget<=256;
  const stage=retry?'reconsider':job.calls?'verify':task==='reflection'?'reflect':mode==='deep'||budget<0&&mode!=='default'?'deep':
    category==='greeting'||mode==='fast'?'reflex':fast||mode==='default'?'focus':'plan';
  const kind=mode==='default'?null:caps.reasoning;
  let option=null;
  if(kind==='budget'&&budget>=0)option={kind,value:budget};
  if(kind==='template'||kind==='think')option={kind,value:!fast};
  if(kind==='effort'){
    const order=fast?(budget===0||mode==='fast'?['off','low','medium']:['low','off','medium']):
      budget>0&&budget<1024?['medium','high','on']:['high','on','medium'];
    const level=order.find(v=>(levels?.length?levels:['low','medium','high']).includes(v));
    if(level)option={kind,value:level==='off'?'none':level==='on'?'high':level};
  }
  let guide='';
  if(mode!=='default'){
    if(job.finishOnly)guide='Stop acting. Summarize the verified results and the remaining blocker.';
    else if(job.repeated)guide='Planning repeated. Use only verified results to choose one new concrete step or finish. Do not repeat a change.';
    else if(retry)guide='The last approach stalled or failed. Recheck current evidence, try a different safe approach or report the blocker. Never repeat an uncertain change.';
    else if(job.calls)guide='Verify the result against the goal. Finish if complete. Never repeat an uncertain action.';
    else if(job.skill)guide='Use the reviewed procedure directly. Verify preconditions, approvals and the outcome. Stop on uncertainty.';
    else if(fast)guide='For this routine request go directly to the answer or the next necessary action. Keep internal deliberation brief. Preserve all safety checks.';
    else if(mode==='deep'||mode==='deliberate')guide='Check assumptions, alternatives and evidence before answering. Verify important conclusions.';
    else if(category==='multi')guide='Plan the necessary steps briefly. Check the result of each before continuing.';
    if(budget>=0&&(!option||option.kind==='effort'||option.kind==='think'||option.kind==='template'))guide+=' Aim for at most '+budget+' internal reasoning tokens when feasible. This does not limit the final answer.';
  }
  return {budget,category,stage,option,guide,reasoning:mode==='default'?'default':fast?'fast':mode==='deep'?'deep':'deliberate'};
}

// This state lives on the current job only. Never serialize arguments, result
// digests, or comparison text into memory, telemetry, or a learned skill.
function progress(job){
  const pending=new Map(), failures=new Map(), observations=new Map();
  const digest=x=>crypto.createHash('sha256').update(String(x)).digest('hex');
  job.reset=()=>{
    pending.clear();failures.clear();observations.clear();
    job.calls=job.blocked=0;job.failed=job.stalled=job.repeated=job.finishOnly=false;
  };
  job.reset();
  job.frame=(id,image)=>{
    const item=pending.get(id);
    if(item?.inspect&&image)item.frame=digest(image);
  };
  job.before=(name,args,id)=>{
    const key=digest(name+JSON.stringify(args));
    const inspect=/^(computer|screen|browser)/.test(name)&&/^(screenshot|see|read|observe|snapshot|look)$/.test(args?.action);
    if(job.finishOnly||(failures.get(key)||0)>=2 || (inspect&&observations.get(key)?.count>=3)){
      if(++job.blocked>=2)job.finishOnly=true;
      return true;
    }
    pending.set(id,{key,inspect});
    return false;
  };
  job.after=event=>{
    const item=pending.get(event.id);
    pending.delete(event.id);
    job.calls=(job.calls||0)+1;
    job.failed=event.failed||event.status!=='done';
    if(!item)return;
    const {key,inspect}=item;
    if(job.failed)failures.set(key,(failures.get(key)||0)+1);
    else {failures.clear();job.blocked=0;}
    if(inspect&&!job.failed){
      const fingerprint=item.frame||digest(event.output),last=observations.get(key);
      const count=last?.fingerprint===fingerprint?(last.count+1):1;
      observations.set(key,{fingerprint,count});
      job.stalled=count>=2;
    }else if(!job.failed){observations.clear();job.stalled=false;}
  };
}
// Look for three identical long passages with a bounded transient window.
// Reconsider on the next round. Never abort a stream or replay an action.
function repetition(){
  let tail='',next=192;
  return piece=>{
    if(!piece)return false;
    tail=(tail+piece.slice(-1536)).slice(-1536);
    next-=piece.length;
    if(next>0)return false;
    next=128;
    const end=tail.slice(-64);
    const middle=tail.lastIndexOf(end,tail.length-128);
    return middle>=64&&tail.lastIndexOf(end,middle-64)>=0;
  };
}
function summarize(rows){
  const req=rows.filter(r=>r.task), tools=rows.filter(r=>r.family);
  const avg=k=>{const values=req.map(r=>r[k]).filter(Number.isFinite);return values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length):null;};
  const sum=k=>req.reduce((n,r)=>n+(r[k]||0),0);
  return {requests:req.length,first:avg('first'),speed:avg('speed'),thought:sum('thought'),visible:sum('visible'),
    repeats:req.filter(r=>r.repeated).length,corrections:req.filter(r=>r.stage==='reconsider').length,unknownVisible:req.some(r=>r.visible==null),
    calls:tools.length,succeeded:tools.filter(r=>r.ok).length,thinking:sum('total')?Math.round(100*sum('thought')/sum('total')):null,
    estimated:req.some(r=>r.estimated),truncated:req.filter(r=>r.cut).length,last:req.at(-1)};
}
function groups(rows){
  return Object.keys(targets).map(category=>({category,...summarize(rows.filter(r=>(r.category||r.task)===category))})).filter(s=>s.requests);
}
function slow(rows,policy){
  // Require repeated absolute overhead within the same category. A handful
  // of tokens preceding one-word answers cannot trigger a reasoning trial.
  for(const g of groups(rows)){
    const target=policy.budgets?.[g.category]??targets[g.category];
    if(target<=0||g.requests<5||g.truncated||g.repeats||g.corrections||g.calls>g.succeeded)continue;
    const costly=rows.filter(r=>(r.category||r.task)===g.category&&r.task&&r.first>=1500&&r.thought>=Math.max(256,target)&&r.thought*2>=r.total);
    if(costly.length>=Math.ceil(g.requests*.6))return {category:g.category,budget:Math.floor(target/2)};
  }
}
module.exports={repetition,settings,targets,classify,options,adapter,plan,progress,summarize,groups,slow};
