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
