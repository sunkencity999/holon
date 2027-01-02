'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {create}=require('../image/classes/deck-container/holon-heartbeat.cjs');
const reflection=require('../image/classes/deck-container/holon-reflection.cjs');
const checkpoints=require('../image/classes/deck-container/holon-checkpoints.cjs');
const studio=require('../image/classes/deck-container/holon-studio.cjs');
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'learning-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const session='web:general';
test('daily local skill learning is scoped, bounded, evidence driven and reversible',async t=>{
  const dir=temp(t),file=path.join(dir,'holon-heartbeat-v1.json');
  let at=Date.parse('2026-12-12T07:00:00Z');
  const open=()=>create({dir,now:()=>at,context:()=>'',check:async()=>({checks:[],issues:[]}),lookup:async()=>({links:[]})});
  let beat=open();
  const act=(op,values={})=>beat.handle({op,session,...values});
  const record=(id,proof,ops=['find','download'])=>act('observe',
    {id:String(id).padStart(32,'0'),kind:'document',proof,route:'web',ops,count:ops.length,secret:'PRIVATE'});
  assert.throws(()=>act('reflectOn'));
  act('enable',{zone:'UTC'});
  act('reflectOn');
  assert.throws(()=>record(1,'verified',['PRIVATE']));
  record(1,'verified',['search','find','download']);
  record(2,'verified');record(3,'verified');record(3,'observed');
  assert.equal(act('reflection').count,3);
  assert.equal(act('reflection').skills.length,0);
  assert.equal(act('reflection',{session:'web:other'}).count,0);
  assert(!JSON.stringify(act('status')).includes('journal'));
  assert(!fs.readFileSync(file,'utf8').includes('PRIVATE'));
  at+=3600000;beat=open();await beat.tick();
  let result=act('reflection');
  assert.equal(result.skills[0].versions[0].stage,'Practiced');
  assert.equal(result.skills[0].best,2);
  assert.match(reflection.guidance(result,'document'),/find → download/);
  assert.equal(reflection.guidance(result,'message'),'');
  at+=30000;record(4,'failed');await beat.tick();
  assert.equal(act('reflection').skills[0].versions.length,1);
  assert.equal(reflection.guidance(act('reflection'),'document'),'');
  result=act('reflectNow');
  assert.equal(result.skills[0].versions[0].stage,'Revising');
  assert.throws(()=>act('restoreSkill',{kind:'document',rev:1,previous:1}));
  result=act('restoreSkill',{kind:'document',rev:2,previous:1});
  assert.equal(result.skills[0].versions[0].rev,3);
  act('retire',{kind:'document',rev:3});
  assert.equal(reflection.guidance(act('reflection'),'document'),'');
  act('resumeSkill',{kind:'document',rev:3});
  for(let i=5;i<60;i++)record(i,'observed');
  assert.equal(act('reflection').count,48);
  assert.equal(act('reflectNow').skills[0].wins,0);
  act('reflectOff');assert.throws(()=>record(70,'observed'));
  act('disable');beat=open();
  assert.equal(act('reflection').learning,false);
  assert.equal(act('reflection').count,48);
  assert.equal(act('forgetReflection').count,0);
});
test('less frequent routes, old failures and inactive skills do not override better evidence',()=>{
  let now=1000000,books=[],n=0;
  const act=(op,fields={})=>{
    const r=reflection.handle(books,{op,session,...fields},now++,true);
    if(r.books)books=r.books;
    return r.summary;
  };
  const run=(kind,proof,route,ops)=>act('observe',{kind,proof,route,ops,count:ops.length,id:String(++n).padStart(32,'0')});
  act('reflectOn');
  run('document','failed','app',['open','tap']);
  run('document','verified','app',['tap']);
  for(let i=0;i<6;i++)run('document','verified','tools',['find','read']);
  let answer=act('reflectNow');
  assert.match(reflection.guidance(answer,'document'),/find → read/);
  assert.doesNotMatch(reflection.guidance(answer,'document'),/tap/);
  run('document','failed','app',['tap']);
  for(let i=0;i<9;i++)run('system','verified','tools',['health']);
  assert.equal(reflection.guidance(act('reflection'),'document'),'');
  run('document','observed','app',['tap']);
  assert.equal(act('reflectNow').skills[0].versions[0].stage,'Revising');
  for(let i=0;i<49;i++)run('system','verified','tools',['health']);
  now+=46*86400000;
  answer=act('reflectNow');
  assert(answer.skills.every(s=>s.versions[0].stage==='Dormant'));
  assert.equal(reflection.guidance(answer,'system'),'');
});

test('workspace checkpoints reject stale, foreign and hidden edits',t=>{
  const root=temp(t),file=path.join(root,'code.py');
  const write=(text,target=file)=>{
    checkpoints.edit({sessionId:session,signal:{holon:{}}},{path:target},root,()=>{
      fs.writeFileSync(target,text);return 'File written';
    });
  };
  const rows=()=>checkpoints.review(session,{action:'changes'}).changes;
  write('a');write('b',path.join(root,'.key.txt'));write('c',path.join(root,'.key.txt'));
  assert.equal(rows().length,0);
  write('new');const {id}=rows()[0];
  assert.throws(()=>checkpoints.review('web:another',{action:'undo',id}));
  assert.deepEqual(checkpoints.review(session,{action:'diff',id}),{before:'a',after:'new'});
  assert(checkpoints.review(session,{action:'undo',id}).restored);
  assert.equal(fs.readFileSync(file,'utf8'),'a');
  fs.writeFileSync(file,'manual');
  assert(checkpoints.review(session,{action:'undo',id:rows()[0].id}).error);
  assert.equal(fs.readFileSync(file,'utf8'),'manual');
});
test('parallel drafts in separate spaces keep their own lifetimes',async t=>{
  const root=temp(t);t.mock.method(os,'homedir',()=>root);
  const pending=[];
  const issue=(space,action,id)=>{let res;
    studio.handle({type:'holon_studio',session:space,request:'a'.repeat(32),action,id,text:'draft'},space,
      r=>{res=r;},{streamChat:()=>new Promise(ok=>pending.push(ok))});
    return res;
  };
  const a='1'.repeat(32),b='2'.repeat(32);
  assert.equal(issue('web:a','start',a).task.state,'running');
  assert.equal(issue('web:b','start',b).task.state,'running');
  const third='3'.repeat(32),fourth='4'.repeat(32);
  assert(issue('web:a','start',third).error);
  assert.equal(issue('web:c','start',third).task.state,'running');
  assert(issue('web:d','start',fourth).error);
  assert.equal(issue('web:c','stop',third).task.state,'cancelled');
  await new Promise(ok=>setImmediate(ok));
  assert.equal(issue('web:a','stop',a).task.state,'cancelled');
  assert.equal(issue('web:b','status',b).task.state,'running');
  pending.forEach(ok=>ok({response:'draft ready'}));
  await new Promise(ok=>setImmediate(ok));
  assert.equal(issue('web:b','status',b).task.state,'done');
});

test('robot procedures accept only fixed steps and need verification before guidance',()=>{
  let books=[],now=1000000;
  function act(op,extra={}){
    const r=reflection.handle(books,{op,session,...extra},now++,true);
    if(r.books)books=r.books;
    return r.summary;
  }
  const record=(n,ops,proof)=>act('observe',{kind:'embodiment',proof,route:'tools',ops,
    count:ops.length,id:String(n).padStart(32,'0')});
  act('reflectOn');
  assert.throws(()=>record(1,['sense','body_speak'],'verified'));
  assert.throws(()=>record(1,['pose','body_see'],'verified'));
  record(2,['sense','tune','sense'],'observed');
  assert.equal(reflection.guidance(act('reflectNow'),'embodiment'),'');
  for(let i=3;i<10;i++)record(i,['sense','pose'],'verified');
  assert.match(reflection.guidance(act('reflectNow'),'embodiment'),/sense → pose/);
  record(10,['pose'],'failed');
  assert.equal(reflection.guidance(act('reflection'),'embodiment'),'');
});
