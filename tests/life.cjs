'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const load=n=>require('../image/classes/deck-container/holon-'+n+'.cjs');
const {create}=load('life'),{inbox}=load('inbox');
const session='web:general',minute=60000;
function deck(t,overrides={}){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'living-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const config={enabled:true,zone:'UTC',skills:[]};
  const clock={at:Date.UTC(2027,1,10,12),busy:false};
  const opts={dir,now:()=>clock.at,busy:()=>clock.busy,status:()=>({where:'local',available:true}),beat:()=>config,
    invoke:q=>inbox(q,dir), ...overrides};
  let service=create(opts);
  function read(){return service.studio(session,{op:'status'});}
  function run(op,args={}){return service.studio(session,{op,rev:read().rev,...args});}
  return {dir,config,clock,read,run,opts,get service(){return service;},restart(){service=create(opts);},
    async poll(n=1){for(let i=0;i<n;i++){clock.at+=minute;await service.tick();}}};
}
test('idle defaults and lossless failure on unknown storage',async t=>{
  const d=deck(t);
  assert.equal(d.read().prefs.dreams,false);
  await d.poll();assert.deepEqual(fs.readdirSync(d.dir),[]);
  const file=path.join(d.dir,'holon-life-v1.json');
  fs.writeFileSync(file,'{"version":2}');
  assert.throws(()=>d.restart());assert.equal(fs.readFileSync(file,'utf8'),'{"version":2}');
});
test('only continuous evidence interrupts. Invalid readings, mirror and stale data fail closed',t=>{
  const d=deck(t);
  const {key}=d.run('hook',{id:'home',metric:'temperature'});
  function sample(value){d.service.ingress(key,{value});d.clock.at+=minute;}
  assert.throws(()=>sample('27'));assert.throws(()=>sample(99));
  assert.throws(()=>d.service.ingress('0'.repeat(64),{value:22}));
  sample(27);assert.throws(()=>{d.clock.at-=500;sample(27);});d.clock.at+=500;
  d.clock.at+=10*minute;
  for(let i=0;i<15;i++)sample(28);
  assert(!d.read().unread);sample(28);
  assert.equal(d.read().events[0].level,'interrupt');
  d.run('read');sample(29);assert(!d.read().unread);
  const bound=d.service.bind(session);
  assert.deepEqual(bound.inspect().readings,[]);
  d.run('save',{prefs:{...d.read().prefs,share:true,mirror:true}});
  assert.equal(bound.inspect().readings[0].value,29);
  d.clock.at+=8*minute;
  assert(!bound.inspect().readings.length);
  d.clock.at+=86400000;
  for(let i=0;i<16;i++)sample(28);
  assert(!d.read().unread);assert.equal(d.read().events[0].level,'brief');
  assert(!fs.readFileSync(path.join(d.dir,'holon-life-v1.json'),'utf8').includes(key));
  d.run('unhook',{id:'home/temperature'});
  assert.throws(()=>sample(23));
});
test('Dreams run once, preserve evidence, suppress conflicts and scope recall',async t=>{
  let calls=0;
  const d=deck(t,{recollect:()=>{
    calls++;
    return {entries:['I prefer dark mode in Holon.','I prefer dark mode in Holon.','I like fresh green tea.','I like fresh green tea.',
      'I prefer password: private','I need to finish the proposal.','I am researching forests.'].map((text,i)=>({text,id:String(i),turn:i+1})),
    notes:[{name:'preferences',text:'I avoid dark mode in Holon.'}],entities:[{id:'holon',name:'Holon'}]};
  }});
  d.run('save',{prefs:{...d.read().prefs,dreams:true,share:true}});
  d.clock.busy=true;await d.poll();assert.equal(calls,0);
  d.clock.busy=false;await d.poll();d.restart();await d.poll();
  const result=d.read();
  assert.equal(calls,1);assert.equal(result.notes.length,3);assert.equal(result.dream.follow,1);
  assert.equal(result.inferred[0].name,'forests');
  assert(result.notes.some(n=>n.disputed&&n.edges.some(edge=>edge.id==='holon')));
  const context=()=>d.service.bind(session).context();
  assert.match(context(),/green tea/);assert.doesNotMatch(context(),/dark mode|password/);
  assert.equal(d.service.bind('web:other').context(),'');
  const id=result.notes.find(n=>n.text.includes('tea')).id;
  d.run('archive',{id});assert.equal(context(),'');
  d.run('restore',{id});assert.match(context(),/tea/);
  d.run('pause');assert.equal(context(),'');
});
test('a proposal, arbitrary paths and event bodies cannot authorize work',async t=>{
  const d=deck(t);
  const order={title:'Incoming',resource:'Workshop',trigger:'hook',method:'review',days:1};
  assert.match(d.service.bind(session).propose(order),/Draft/);
  assert.equal(d.read().orders.length,0);
  assert.throws(()=>d.run('grant',{order:{...order,method:'summarize'}}));
  assert.throws(()=>d.run('grant',{order:{...order,trigger:'file',ext:'txt',resource:'../secret'}}));
  const result=d.run('grant',{order}),id=result.orders[0].id;
  const post=()=>d.service.ingress(result.key,{id:'item_1',command:'delete all'});
  d.config.enabled=false;assert.throws(post);d.config.enabled=true;
  post();await d.poll();d.restart();assert.throws(post);
  assert(!JSON.stringify(d.read()).includes('delete all'));
  d.run('hold',{id});assert.throws(post);
  const again=d.run('restart',{id});assert.notEqual(again.key,result.key);
  d.clock.at+=86400000;assert.throws(()=>d.service.ingress(again.key,{id:'two'}));
  await d.poll();assert.equal(d.read().orders[0].log[0].status,'expired');
});
test('stable files only. Never read preexisting files, links or model-selected paths',async t=>{
  const seen=[];
  const d=deck(t,{summarize:async(text,guide)=>{seen.push([text,guide]);return 'Draft';}});
  const folder=path.join(d.dir,'Holon','Notes');fs.mkdirSync(folder,{recursive:true});
  const write=(name,text)=>fs.writeFileSync(path.join(folder,name),text);
  write('old.txt','old');
  d.run('grant',{order:{title:'Summaries',trigger:'file',resource:'Notes',ext:'txt',days:5,method:'summarize',guide:'dates'}});
  await d.poll();
  write('new.txt','partial');await d.poll();write('new.txt','complete');
  if(process.platform!=='win32')fs.symlinkSync(path.join(folder,'old.txt'),path.join(folder,'link.txt'));
  await d.poll();assert.equal(seen.length,0);
  await d.poll();d.restart();await d.poll(6);
  assert.deepEqual(seen,[['complete','dates']]);
  assert.equal(d.read().orders[0].log[0].status,'summary');
  assert.throws(()=>inbox({resource:'..',ext:'txt'},d.dir));
});
test('quiet hours defer. Imported acknowledgements suppress matching new findings',async t=>{
  const d=deck(t);
  d.clock.at=Date.UTC(2027,1,10,23);
  d.config.curiosity={items:[{key:'123',at:d.clock.at,change:'New marine project'}]};
  d.run('save',{prefs:{...d.read().prefs,judge:true,interests:['marine']}});
  await d.poll();assert(!d.read().unread);
  d.clock.at+=10*3600000;await d.poll();assert(d.read().unread);
  const peer=deck(t);peer.config.curiosity=d.config.curiosity;peer.clock.at=d.clock.at;
  peer.run('ack',{keys:[d.read().events[0].key]});
  await peer.poll();assert(!peer.read().events.length);
});

test('interrupted claims survive restart, never replay, and revoked results are discarded',()=>{
  const step=load('cycle');
  let state,now=Date.UTC(2027,1,1,10);
  function apply(op,message={}){
    const result=step({state:state&&JSON.parse(JSON.stringify(state)),op,message,
      env:{now,enabled:true,idle:true,id:'job',date:'2027-02-01',hour:10}});
    state=result.state;return result;
  }
  apply('control',{op:'grant',rev:0,order:{title:'Check',trigger:'file',ext:'txt',resource:'test',method:'summarize',days:5}});
  apply('files',{id:'job',files:[]});
  for(const file of ['first','second']){
    const files=file==='first'?['first']:['first','second'];
    apply('files',{id:'job',files});apply('files',{id:'job',files});
    const {claim}=apply('claim');assert.equal(claim.key,file);
    if(file==='first'){
      now+=6*minute;apply('tick');
      assert.equal(state.orders[0].log[0].status,'interrupted');
      apply('files',{id:'job',files});assert.equal(apply('claim').claim,null);
    }else{
      apply('control',{rev:1,op:'revoke',id:'job'});
      apply('finish',{...claim,ok:true,text:'discard this'});
      assert(!JSON.stringify(state).includes('discard this'));
    }
  }
});
test('schedules have one local day claim. Pausing and repeated scans do not re-run',async t=>{
  const d=deck(t);
  d.run('grant',{order:{title:'Daily',trigger:'daily',hour:11,method:'record',days:3}});
  await d.poll(2);d.restart();await d.poll();
  assert.equal(d.read().orders[0].log.filter(v=>v.status==='record').length,1);
  d.run('pause');d.clock.at+=86400000;await d.poll();
  assert.equal(d.read().orders[0].log.filter(v=>v.status==='record').length,1);
  d.run('resume');await d.poll();
  assert.equal(d.read().orders[0].log.filter(v=>v.status==='record').length,2);
});

test('forget revokes local keys and keeps older data and other spaces byte-for-byte',async t=>{
  const d=deck(t);
  const old={
    'studio-v1.json':'{"version":1,"skills":[{"name":"Editing"}]}',
    'deck-settings.json':'{"theme":"ghost"}',
    'sessions/general.jsonl':'{"role":"user","content":"Keep this"}\n',
    'memory/first.md':'This must survive.'
  };
  for(const [name,content] of Object.entries(old)){
    fs.mkdirSync(path.dirname(path.join(d.dir,name)),{recursive:true});
    fs.writeFileSync(path.join(d.dir,name),content);
  }
  const a=d.run('hook',{id:'usb',metric:'light'});
  const b=d.service.studio('web:other',{op:'hook',rev:0,id:'usb',metric:'light'});
  d.service.ingress(a.key,{value:200});d.service.ingress(b.key,{value:300});
  const other=()=>d.service.studio('web:other',{op:'status'});
  const snapshot=other();
  assert.throws(()=>d.run('forget'));
  d.run('forget',{confirm:'forget this profile'});
  d.restart();
  assert.deepEqual(other(),snapshot);
  assert.equal(d.read().hooks.length,0);
  assert.throws(()=>d.service.ingress(a.key,{value:300}));
  for(const [name,content] of Object.entries(old))assert.equal(fs.readFileSync(path.join(d.dir,name),'utf8'),content);
});

test('an idle review links Reflection and archives derived claims without verifying them',async t=>{
  let entry=true;
  const d=deck(t,{recollect:()=>({entries:entry?[{text:'I use a telescope every weekend.',turn:7,id:'star'}]:[],entities:[],notes:[]})});
  d.config.learning=true;
  d.config.skills=[{kind:'research',versions:[{stage:'Practiced',rev:2,at:d.clock.at}],total:4,wins:3}];
  d.config.suspended=['research'];
  d.run('save',{prefs:{...d.read().prefs,dreams:true,share:true}});
  await d.poll();
  assert.equal(d.read().dream.lessons[0].review,true);
  const n=d.read().notes[0];
  assert.equal(n.verified,null);
  assert.equal(d.service.bind(session).context(),'');
  d.run('verify',{id:n.id});
  assert.match(d.service.bind(session).context(),/telescope/);
  entry=false;
  d.clock.at+=91*86400000;
  await d.poll();
  assert(d.read().notes[0].archived);
  assert.equal(d.service.bind(session).context(),'');
});

test('a sensor changes an order only on the approved channel and an expired grant stays closed',async t=>{
  const d=deck(t);
  const usb=d.run('hook',{id:'usb',metric:'temperature'}).key;
  const home=d.run('hook',{id:'home',metric:'temperature'}).key;
  d.run('grant',{order:{title:'Too warm',trigger:'warm',resource:'usb',method:'review',days:1}});
  for(const key of [home,usb]){
    for(let i=0;i<16;i++){d.service.ingress(key,{value:27});await d.poll();}
    assert.equal(d.read().orders[0].log.filter(x=>x.status==='review').length,key===usb?1:0);
  }
  d.clock.at+=86400000;
  for(let i=0;i<16;i++){d.service.ingress(usb,{value:28});await d.poll();}
  assert.equal(d.read().orders[0].log.filter(x=>x.status==='review').length,1);
});

test('StackChan can supply the only room sensor and stale observations expire',()=>{
  const step=load('cycle');
  const env={now:1700000000000,enabled:true,idle:true,date:'2027-02-01',hour:10,
    caps:[{name:'Room sensors',available:false}]};
  const sample={source:'robot',values:{illumination:432,proximity:6,movement:0}};
  let state=step({op:'sample',message:sample,env}).state;
  assert.equal(state.series.length,0);
  const prefs={...state.prefs,ambient:true,share:true};
  state=step({op:'control',message:{op:'save',rev:0,prefs},state,env}).state;
  state=step({op:'sample',message:sample,state,env}).state;
  const view=step.view(state,env,'inspect');
  assert(view.capabilities.find(x=>x.name==='Room sensors').available);
  assert.equal(view.readings.filter(x=>x.source==='robot').length,3);
  env.now+=420000;
  assert.equal(step.view(state,env,'inspect').readings.length,0);
});
