'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const cog=require('../image/classes/deck-container/holon-cognition.cjs');
const mind=require('../image/classes/deck-container/holon-mind.cjs');

test('only large local prompts get a longer wait until the first body byte',()=>{
  const {EventEmitter}=require('node:events');
  function watch(bytes,local=true,configured=''){
    const req=new EventEmitter(),res=new EventEmitter(),waits=[],timeouts=[];
    req.setTimeout=(ms,fn)=>{waits.push(ms);if(fn)req.once('timeout',fn);};
    mind.streamTimeout(req,'x'.repeat(bytes),local,ms=>timeouts.push(ms),configured);
    req.emit('response',res);
    return {req,res,waits,timeouts};
  }
  const large=watch(565804);
  assert.deepEqual(large.waits,[276500]);
  large.res.emit('data','first');large.res.emit('data','second');
  assert.deepEqual(large.waits,[276500,120000]);
  large.req.emit('timeout');
  assert.deepEqual(large.timeouts,[120000]);
  const capped=watch(2000000);
  capped.req.emit('timeout');
  assert.deepEqual(capped.timeouts,[600000]);
  assert.deepEqual(watch(128).waits,[120000]);
  assert.deepEqual(watch(565804,false).waits,[120000]);
  assert.deepEqual(watch(565804,true,'75000').waits,[75000]);
});

test('91% on a one-word answer stays quiet, slow work suggests a scoped trial',()=>{
  const policy=mind.defaults;
  const rows=Array.from({length:5},()=>({task:'chat',thought:10,total:11,visible:1,first:40}));
  const review=()=>mind.review({policy,rows},{});
  assert.equal(review().stats.thinking,91);
  assert.deepEqual(review().issues,[]);
  assert.equal(review().proposal,null);
  rows.push(...Array.from({length:5},()=>({task:'tools',thought:1000,total:1100,visible:100,first:4000})));
  assert.deepEqual(review().proposal,{category:'tools',budget:64});
  assert.deepEqual(review().stats.groups.map(g=>g.thought),[50,5000]);
  rows.push({family:'files',category:'tools',ok:false});
  assert.equal(review().proposal,null);
});
test('old policy, sample and open trial load without rewriting them',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mind-'));
  try{
    const db=mind.store(dir,{type:'openai',model:'a',base_url:'http://localhost/v1'});
    const {adapter,budgets,...legacy}=mind.defaults;
    const original={version:1,rev:7,policy:{...legacy,mode:'fast'},caps:{},rows:[{task:'chat',thought:10,total:11}],
      trial:{before:legacy,baseline:{requests:9}}};
    db.save(original);
    const prior=db.read();
    assert.equal(prior.policy.budgets.chat,96);
    assert.equal(prior.policy.mode,'fast');
    assert.equal(prior.trial.baseline.requests,9);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'holon-mind-'+db.id+'.json'))),original);
    assert.throws(()=>mind.policy({...legacy,budgets:{tools:2.5}}));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('the chosen mode, context, episode and negotiated controls drive a per-request plan',()=>{
  const pick=(mode,job,reasoning,task='chat')=>cog.plan({...mind.defaults,mode},{reasoning},null,task,job);
  assert.equal(pick('auto',cog.classify('Hello!'),'budget').option.value,32);
  assert.equal(pick('auto',{},'budget','control').budget,128);
  assert.equal(pick('auto',{multi:true},'budget','tools').budget,512);
  assert.equal(pick('auto',{},'budget','code').budget,2048);
  assert.equal(pick('auto',{},'budget','research').option,null);
  assert.equal(pick('auto',{failed:true},'budget','research').budget,-1);
  assert.equal(pick('auto',{},'budget','reflection').stage,'reflect');
  assert.equal(pick('default',{},'budget').guide,'');
  assert.equal(pick('deep',{},'budget').option,null);
  assert.equal(pick('deliberate',{},'effort').option.value,'high');
  assert.equal(pick('fast',{},'template').option.value,false);
  assert.equal(pick('auto',{},'think').option.value,false);
  assert.match(pick('auto',cog.classify('Use learned skill · sample'),null).guide,/reviewed procedure/);
  assert.match(pick('auto',{},null).guide,/96 internal/);
  assert.equal(pick('auto',{failed:true},'budget').stage,'reconsider');
  assert.equal(pick('auto',{calls:1},'budget').stage,'verify');
  const opts=cog.options(['temperature','reasoning_budget_tokens'],{allowed_options:['off','on','nonsense']});
  assert.deepEqual(opts.levels,['off','on']);
  assert.equal(opts.budget,true);
  const state={policy:mind.defaults,caps:opts};
  assert.equal(cog.adapter({type:'openai'},state,{local:true}),'budget');
  assert.equal(cog.adapter({type:'openai'},{...state,ignored:true},{local:true}),null);
});
test('repeated failures and unchanged observations stall only the affected job',()=>{
  const job={};cog.progress(job);
  let id=0;
  const step=(action,failed,image)=>{
    if(job.before('computer',{action},++id))return false;
    if(image)job.frame(id,image);
    job.after({id,status:'done',failed,output:'placeholder'});
    return true;
  };
  for(const img of ['a','b','c','d','d','d'])assert(step('see',false,img));
  assert(job.stalled);
  assert(!step('see',false,'d'));
  assert(step('tap',false));
  assert(step('see',false,'d'));
  assert(step('type',true));
  assert(step('type',true));
  assert(!step('type',true));
  assert(!step('type',true));
  assert(job.finishOnly);
  job.reset();
  assert(step('type',false));
});
test('planning detection requires recurrence and resets each request',()=>{
  const repeated=cog.repetition(),chunk='Consider the next likely alternative while checking the same evidence. ';
  assert.equal(repeated(chunk),false);
  assert.equal(repeated(chunk),false);
  assert.equal(repeated(chunk),true);
  assert.equal(cog.repetition()(chunk),false);
});
