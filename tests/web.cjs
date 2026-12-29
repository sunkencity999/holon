'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {scope,research}=require('../image/classes/deck-container/holon-studio.cjs');
const {external,scope:grant}=require('../app/companion/web-policy.cjs');
const urls=['https://alpha.example/a','https://beta.example/b'];

test('A live view requires an HTTPS site, a space and a per-open identifier',()=>{
  const r={id:'a'.repeat(32),space:'b'.repeat(32),url:urls[0]};
  assert.deepEqual(grant(r),r);
  assert.equal(grant({...r,id:'a'}),null);
  assert.equal(grant({...r,space:'../../'}),null);
  for(const url of ['http://example.org','file:///etc','data:text/html,hello','javascript:alert(1)',
    'https://0x7f000001/','https://localhost','https://user:pass@x.org','https://[::1]','https://host.local',
    'https://example.com:4433','https://host.example\\@evil.example','https://intranet/'])
    assert.equal(external(url),null,url);
});
test('Only unique approved public pages can enter a research job',()=>{
  assert.deepEqual(scope(urls),urls);
  for(const bad of [null,{},[],urls.concat(urls),Array(5).fill(urls[0]),['https://x.example/?token=x'],
    ['https://service.local/'],['https://127.0.0.1/'],['https://user:pass@x.org']])assert.throws(()=>scope(bad));
});
test('Find selects bounded text, even a URL in a plan cannot become a destination',async()=>{
  const seen=[],prompts=[],steps=[];
  const result=await research(urls,'Compare',new AbortController().signal,async prompt=>{
    prompts.push(prompt);
    return prompts.length===1?'["needle","https://unapproved.example/"]':'reply';
  },step=>steps.push(step),async u=>{
    seen.push(u);
    if(u===urls[1])throw Error('unavailable');
    return {text:'opening'+'x'.repeat(8000)+'needle'+'a'.repeat(5000)+'end-of-document'};
  });
  assert.deepEqual(seen,urls);
  assert.equal(prompts.length,2);
  assert.match(prompts[1],/needle/);
  assert.doesNotMatch(prompts[1],/opening|end-of-document/);
  assert.match(result,/matched passage/);
  assert.match(result,/unavailable/);
  assert.equal(steps.length,4);
});
test('Takeover stops before another read or answer',async()=>{
  const stop=new AbortController();
  let calls=0;
  await assert.rejects(research(urls,'Compare',stop.signal,async()=>{calls++;return 'not JSON';},()=>{},async u=>{
    assert.equal(u,urls[0]);stop.abort();return {text:'ignored'};
  }));
  assert.equal(calls,1);
});
test('Background receipts are scoped, no shell or chat tools can be called and cancellation wins late results',async t=>{
  const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
  const {handle}=require('../image/classes/deck-container/holon-studio.cjs');
  const pages=require('../image/classes/deck-container/holon-public.cjs');
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'holon-research-'));
  t.mock.method(os,'homedir',()=>home);
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const session='a'.repeat(32),id='b'.repeat(32),request='c'.repeat(32);
  const calls=[],reads=[];
  let finish;
  t.mock.method(pages,'keep',url=>{reads.push(url);return new Promise(resolve=>{finish=resolve;});});
  function issue(action,sid=session,sources=urls){
    let result;
    handle({type:'holon_studio',action,session:sid,id,request,sources,text:'Compare'},sid,
      value=>{result=value;},{streamChat:async options=>{calls.push(options);return {response:'["find"]'};}});
    return result;
  }
  assert.ok(issue('start',session,['https://router.local/']).error);
  assert.equal(issue('start').task.state,'running');
  await new Promise(r=>setImmediate(r));
  assert.match(issue('status').task.progress,/Reading 1 of 2/);
  assert.ok(issue('stop','d'.repeat(32)).error);
  assert.deepEqual(calls[0].tools,[]);
  assert.equal(calls[0].messages.length,2);
  assert.equal(issue('stop').task.state,'cancelled');
  assert(calls[0].signal.aborted);
  finish({text:'A late page'});
  await new Promise(r=>setImmediate(r));
  assert.equal(issue('start').task.state,'cancelled');
  assert.deepEqual(reads,[urls[0]]);
  assert.equal(calls.length,1);
});

test('Pilot model returns one indexed proposal, never code, credentials or arbitrary navigation',()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const decide=vm.runInNewContext(fs.readFileSync(require.resolve('../image/classes/deck-container/ambient/pilot.js'),'utf8')+'\npilotDecision');
  const {actionFor}=require('../app/companion/web-policy.cjs');
  const snap={version:5,controls:[{n:1,type:'field',label:'Search',key:'3'},{n:2,type:'button',label:'Find',key:'6'}]};
  const good=decide('{"action":"type","text":"whales","n":1,"selector":"body","url":"https://x.test"}',snap);
  assert.deepEqual({...good},{action:'type',text:'whales',n:1});
  assert.deepEqual({...decide({action:'click',n:'2'},snap)},{action:'click',n:2});
  for(const n of ['02','+2','2.0','2e0',[2]])assert.throws(()=>decide({action:'click',n},snap));
  assert.equal(actionFor(snap,{...good,version:4}),null);
  assert.deepEqual(actionFor(snap,{...good,version:5,label:'Lie'}),{action:'type',n:1,text:'whales',label:'Search',key:'3'});
  for(const bad of [{action:'click',n:1},{action:'navigate',url:urls[0]},{action:'eval',n:1},{action:'type',n:2,text:'x'},
    {action:'type',n:1,text:'x\ny'},{action:'click',n:7},[{action:'click',n:2}]]){
    assert.throws(()=>decide(JSON.stringify(bad),snap));
    assert.equal(actionFor(snap,{...bad,version:5}),null);
  }
});

test('Pilot fits option-heavy observations into both engines and rejects hidden targets',()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const {pilotDecision,pilotPrompt}=vm.runInNewContext(fs.readFileSync(require.resolve('../image/classes/deck-container/ambient/pilot.js'),'utf8')+'\n({pilotDecision,pilotPrompt})');
  const observed={text:'"'.repeat(2600),controls:Array.from({length:36},(_,i)=>({
    n:i+1,type:'select',label:'Menu',options:Array(10).fill('a'.repeat(42))
  }))};
  const input={goal:'Find the file',checkpoint:{note:'Previous submission uncertain'},steps:[],remaining:4,observed};
  const prompt=pilotPrompt('Read the page',input);
  assert(prompt.length<=16000);
  const sent=JSON.parse(prompt.split('\n').at(-1));
  assert.equal(sent.goal,input.goal);
  assert.equal(sent.checkpoint.note,'Previous submission uncertain');
  assert(sent.observed.partial);
  assert(sent.observed.controls.length>0&&sent.observed.controls.length<36);
  assert.deepEqual(JSON.parse(JSON.stringify(observed)),sent.observed);
  const action={action:'select',n:1,text:'a'.repeat(42)};
  assert.equal(pilotDecision(action,observed).n,1);
  assert.throws(()=>pilotDecision({...action,n:36},observed));
});

test('Drive export is approved, verified and isolated by conversation. Upload and reader sharing require fresh approval',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
  const {drive,store}=require('../image/classes/deck-container/holon-drive.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'holon-testfiles-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bytes=Buffer.from('%PDF-1.7\nFixture');
  const actions=[],sent=[];
  let delivered;
  const ctx={root,session:'a',token:async()=>'mock',signal:new AbortController().signal,
    approve:async a=>{actions.push(a.action);return true;},deliver:f=>{delivered=f;},
    request:async (url,options)=>{
      const u=new URL(url);assert.equal(u.origin,'https://www.googleapis.com');assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,'Bearer mock');
      sent.push(u.pathname);
      if(u.pathname.endsWith('/export')){
        assert.equal(u.searchParams.get('mimeType'),'application/pdf');
        return new Response(bytes,{headers:{'Content-Type':'application/pdf'}});
      }
      if(u.pathname.includes('/upload/')){
        assert(options.body.includes(bytes));
        return Response.json({id:'new',size:bytes.length,md5Checksum:crypto.createHash('md5').update(bytes).digest('hex')});
      }
      if(u.pathname.endsWith('/permissions')){
        assert.deepEqual(JSON.parse(options.body),{type:'user',role:'reader',emailAddress:'friend@example.org'});
        return Response.json({id:'perm'});
      }
      return Response.json({id:'doc',name:'../Report',mimeType:'application/vnd.google-apps.document'});
    }};
  await assert.rejects(drive({action:'download',id:'doc'},{...ctx,approve:async()=>false}));
  assert.equal(sent.length,1);
  await drive({action:'download',id:'doc'},ctx);
  assert(!delivered.name.includes('/'));
  assert.equal(delivered.size,bytes.length);
  const part=await store('a',root).chunk(delivered.id,0);
  assert.deepEqual(Buffer.from(part.bytes,'base64'),bytes);
  await assert.rejects(store('b',root).chunk(delivered.id,0));
  await assert.rejects(store('a',root).chunk('../escape',0));
  await drive({action:'upload',file:delivered.id},ctx);
  await drive({action:'share',id:'doc',email:'friend@example.org'},ctx);
  assert.deepEqual(actions,['download','upload','share']);
  await assert.rejects(drive({action:'upload',path:'/etc/hosts'},ctx));
  await assert.rejects(drive({action:'download',id:'doc',format:'css'},ctx));
  await assert.rejects(drive({action:'download',id:'doc'},{...ctx,request:async(url,opts)=>
    url.includes('/export')?new Response('oops',{headers:{'Content-Type':'application/pdf'}}):ctx.request(url,opts)}));
});
test('Heartbeat claims opt-in jobs once per day and keeps private work queued across restarts',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {create}=require('../image/classes/deck-container/holon-heartbeat.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-pilot-clock-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let now=Date.parse('2026-03-06T13:00:00Z');
  const seen=[],calls=[];
  fs.writeFileSync(path.join(dir,'holon-heartbeat-v1.json'),JSON.stringify({enabled:true,version:1,zone:'UTC',at:now,existing:'kept'}));
  const opts={dir,now:()=>now,readPage:async url=>{seen.push(url);return 'document '+seen.length;},
    check:async()=>({checks:[],issues:[]}),lookup:async()=>({}),workflowAnswer:async input=>{calls.push(JSON.parse(input));return 'comparison';}};
  const {handle,tick}=create(opts);
  const row={session:'chat',profile:'b'.repeat(32),op:'schedule',id:'d'.repeat(32),hour:13,day:-1,url:urls[0],goal:'review',download:false,automatic:true};
  handle(row);
  handle({...row,id:'e'.repeat(32),url:urls[1],day:5,automatic:false,download:true});
  assert.throws(()=>handle({...row,id:'c'.repeat(32),download:true}));
  assert.throws(()=>handle({...row,id:'c'.repeat(32),url:'https://localhost/'}));
  const list=()=>create(opts).handle({...row,op:'workflows'}).workflows;
  await tick();await create(opts).tick();
  assert.equal(list()[0].receipts[0].status,'read');
  assert.equal(list()[1].receipts[0].status,'ready');
  assert.equal(handle({op:'status'}).existing,'kept');
  assert(!JSON.stringify(handle({op:'status'})).includes('alpha.example'));
  assert.deepEqual(handle({...row,op:'workflows',session:'unrelated'}).workflows,[]);
  now+=86400000;await create(opts).tick();
  assert.deepEqual(seen,[urls[0],urls[0]]);
  assert.equal(calls[1].previous,'document 1');
  assert.equal(list()[1].receipts.length,1);
  create(opts).handle({...row,op:'unschedule'});
  assert.equal(list().length,1);
});
test('Repeat a single reviewed Drive download, deduplicate unchanged bytes and compare text only by opt-in',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {refresh,store}=require('../image/classes/deck-container/holon-drive.cjs');
  const {create}=require('../image/classes/deck-container/holon-heartbeat.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'holon-drive-clock-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const session='test',files=store(session,root);
  const original=await files.put('Journal.txt',Buffer.from('before'),{id:'fixed',format:'txt'});
  const job={op:'schedule',id:'a'.repeat(32),session,profile:'b'.repeat(32),goal:'Compare',day:-1,hour:10,
    automatic:false,download:true,file:original.id,url:'https://drive.google.com/'};
  let body='before';
  const options={root,token:async()=>'mock',request:async(url,opts)=>{
    assert.equal(opts.method,undefined);
    assert.equal(opts.redirect,'error');
    assert(url.startsWith('https://www.googleapis.com/drive/v3/files/fixed'));
    return url.includes('/export')?new Response(body,{headers:{'Content-Type':'text/plain'}}):
      Response.json({id:'fixed',name:'Journal',mimeType:'application/vnd.google-apps.document'});
  }};
  const again=(row,signal=new AbortController().signal)=>refresh(row,signal,options);
  assert.equal((await again(job)).file.id,original.id);
  await assert.rejects(again({...job,session:'other'}));
  body='after';
  assert.equal((await again(job)).comparison,undefined);
  const at=Date.parse('2026-03-06T13:00:00Z');
  fs.writeFileSync(path.join(root,'holon-heartbeat-v1.json'),JSON.stringify({enabled:true,version:1,zone:'UTC',at}));
  const {handle,tick}=create({dir:root,now:()=>at,refreshDrive:again,workflowAnswer:async input=>{
    assert.deepEqual(JSON.parse(input),{previous:'before',current:'after',goal:'Compare'});return 'compared';
  }});
  handle({...job,compare:true});
  await tick();
  const receipt=handle({...job,op:'workflows'}).workflows[0].receipts[0];
  assert.match(receipt.text,/compared/);
  assert.equal((await files.data(receipt.file.id)).bytes.toString(),'after');
});
