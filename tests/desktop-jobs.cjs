'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {randomBytes} = require('node:crypto');
const {attach} = require('../image/classes/deck-container/holon-jobs.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const id = () => randomBytes(16).toString('hex');
function connect(api,session=id()) {
  const socket = new EventEmitter(), events = [], history = [];
  socket.readyState = 1;
  socket.send = data => events.push(JSON.parse(data));
  const dispatch = attach(socket, () => session, {appendMessage:(_,msg) => history.push(msg), ...api});
  return {socket,events,history,dispatch};
}
test('guidance has no tool path, even with tool-like output', async () => {
  const c = connect({routeAndRespond:() => assert.fail(), streamChat:async opts => {
    assert.deepEqual(opts.tools,[]);
    assert.match(opts.messages[0].content,/^You are Holon/);
    assert.match(opts.messages[0].content,/Show me mode has no tools/);
    opts.onToken({type:'tool_calls',calls:[{}]});
    return {response:'Use Chart Design'};
  }});
  c.dispatch({type:'holon_start',id:id(),mode:'guide',content:'Where?'});
  await tick();
  assert.equal(c.history.at(-1).content,'Use Chart Design');
  assert.equal(c.events.at(-1).type,'done');
  assert.equal(c.events.some(e => e.type === 'tool_calls'),false);
});
const deck = require('../image/classes/deck-container/holon-self.cjs');
test('inspection recognizes the whole deck and projects only public build fields', () => {
  for (const q of ['Look into yourself', 'Who are you?', 'How are you built?', 'Explain the Holondeck']) {
    assert.equal(deck.selfRequest(q),true);
  }
  assert.equal(deck.selfRequest('thanks'),false);
  const native = {inContainer:()=>false};
  const stamp = {holon_ref:'a1234567',pre_ref:'b1234567',pre_source:'/private/source',local_edits:'secret'};
  const provider = {type:'openai',model:'vendor/vision:1',api_key:'secret',base_url:'https://private/'};
  const visible = deck.buildInfo(stamp,provider,native);
  assert.deepEqual(visible,{holon:'a1234567',pre:'b1234567',harness:'native',processOS:process.platform,
    provider:'openai',model:'vendor/vision:1'});
  assert.equal(deck.buildInfo({pre_rev:'/private/path'},provider,native).pre,'unknown');
  for (const model of ['sk-private','https://private','/private/model','../token']) {
    assert.equal(deck.buildInfo(stamp,{...provider,model},native).model,'unspecified');
  }
});
test('source inspection accepts only catalog IDs and bounds searches and excerpts', () => {
  const id = 'holon/dashboard.js';
  const files = {[id]:{group:'dashboard',text:Array(66).fill('Show [voice]').join('\n')}};
  for (const file of ['../.env','/etc/hosts','constructor','__proto__','holon/../dashboard.js',[id]]) {
    assert.match(deck.source(files,{file}),/^Error/);
  }
  for (const args of [{component:['dashboard']},{component:'engine',file:id},{search:'.'},{file:id,start:-1}]) {
    assert.match(deck.source(files,args),/^Error/);
  }
  assert.deepEqual(JSON.parse(deck.source(files,{component:'dashboard'})).files,[id]);
  const hits = JSON.parse(deck.source(files,{search:'[VOICE]',start:4})).hits;
  assert.equal(hits.length,16);
  assert.equal(hits[0].line,4);
  const page = JSON.parse(deck.source(files,{file:id}));
  assert.equal(page.next,61);
  const last = JSON.parse(deck.source(files,{file:id,start:page.next}));
  assert.match(last.text,/^61 Show/);
  assert.equal(last.next,null);
});
test('cancel aborts slow work and disconnect cannot transfer authority', async () => {
  let late, signal;
  const job = id(), session = id();
  const c = connect({streamChat:opts => { signal = opts.signal; return new Promise(resolve => { late=resolve; }); }},session);
  c.dispatch({type:'holon_start',mode:'guide',id:job,content:'Go'});
  c.dispatch({type:'cancel',job:id()});
  assert.ok(!signal.aborted);
  c.dispatch({type:'cancel',job});
  assert.ok(signal.aborted);
  late({response:'delayed'}); await tick();
  assert.equal(c.history.length,1);
  const next = connect({},session);
  next.dispatch({type:'holon_status',id:job});
  assert.equal(next.events.at(-1).state,'revoked');
  next.dispatch({type:'holon_start',id:job,mode:'guide',content:'duplicate'});
  assert.equal(next.events.at(-1).type,'error');
});
test('approval is single-use and pending steps are denied on disconnect', async () => {
  const results = [], job = id();
  const c = connect({routeAndRespond:async ({onConfirmRequest,signal}) => {
    assert.equal(signal.holon.mode,'step');
    for (let i=0;i<2;i++) results.push(await onConfirmRequest('test','read_file',{name:'fixture'}));
  }});
  c.dispatch({type:'holon_start',mode:'step',id:job,content:'Show'});
  const approval = {type:'confirm',approved:true,id:c.events.at(-1).id,job};
  c.dispatch(approval); await tick();
  c.dispatch(approval);
  c.socket.emit('close'); await tick();
  assert.deepEqual(results,[true,false]);
});
test('the native latch aborts current work and survives a quick resume', async t => {
  const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'holon-gate-'));
  t.after(() => fs.rmSync(tmp,{force:true,recursive:true}));
  // The home folder is HOME on macOS and Linux, USERPROFILE on Windows.
  const names = ['HOME','USERPROFILE'], previous = names.map(name => process.env[name]);
  let gate;
  try {
    for (const name of names) process.env[name] = tmp;
    gate = require('../image/classes/deck-container/holon-gate.cjs');
  } finally {
    names.forEach((name,i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
  }
  const dir = path.join(tmp,'.holon'), file = path.join(dir,'desktop-gate.json');
  fs.mkdirSync(dir);
  const current = {epoch:gate.read()};
  let stopped = false;
  const agent = {current, _abortCurrent() { stopped=true; this.current=null; }};
  const timer = gate.watch(agent);
  t.after(() => clearInterval(timer));
  fs.writeFileSync(file, JSON.stringify({paused:true,epoch:'pause'}));
  assert.equal(gate.read(),null);
  for (let i=0;i<50 && !stopped;i++) await new Promise(resolve => setTimeout(resolve,10));
  assert.ok(stopped);
  assert.equal(fs.readFileSync(file+'.ack','utf8'),'pause');
  fs.writeFileSync(file, JSON.stringify({paused:false,epoch:'resume'}));
  assert.notEqual(gate.read(),current.epoch);
  assert.notEqual(gate.read(),agent.holonEpoch);
  const pointer = new gate.Pointer();
  const {signal} = new AbortController();
  await pointer.settle(async () => ({x:200,y:100}),signal);
  assert.equal(await pointer.check(async () => ({x:202,y:99}),signal),true);
  assert.equal(await pointer.check(async () => ({x:212,y:99}),signal),false);
  assert.equal(gate.read(),null);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).reason,'pointer');
  assert.equal(await pointer.check(async () => ({x:200,y:100}),signal),false);
});

test('camera requires its own turn and review, and the still never enters history',async () => {
  const job = id(), photo = Buffer.from([255,216,255,1,2,3,4,255,217]).toString('base64');
  let camera, result;
  const c = connect({routeAndRespond:async ({signal}) => {
    camera=signal.holon.camera;
    result=await camera.request();
    const next=camera.take();
    assert.deepEqual(next.images,[photo]);
    assert.equal(camera.take(),undefined);
    assert.match(await camera.request(),/Error/);
  }});
  c.dispatch({type:'holon_start',mode:'pre',id:job,content:'look',camera:true});
  const event=c.events.at(-1);
  assert.equal(event.type,'holon_camera');
  const msg={type:'holon_camera_result',job,id:event.id,image:photo};
  c.dispatch({...msg,job:id()});
  c.dispatch({...msg,id:id()});
  c.dispatch({type:'confirm',job,id:event.id,approved:true});
  await tick();
  assert.equal(result,undefined);
  c.dispatch(msg);
  await tick();
  assert.match(result,/attached/);
  assert.equal(c.events.at(-1).type,'done');
  assert.ok(!JSON.stringify([c.events,c.history]).includes(photo));
});

test('revocation closes the camera request, invalid pixels are discarded',async () => {
  for (const stop of [true,false]) {
    const job=id();
    let result, frame;
    const c=connect({routeAndRespond:async ({signal}) => {
      const camera=signal.holon.camera;
      result=await camera.request();
      frame=camera.take();
    }});
    c.dispatch({type:'holon_start',mode:'step',id:job,content:'look',camera:true});
    if (stop) c.socket.emit('close');
    c.dispatch({type:'holon_camera_result',job,id:c.events.at(-1).id,image:'not a JPEG'});
    await tick();
    assert.match(result,/Error/);
    assert.equal(frame,undefined);
  }
});

const senses = require('../image/classes/deck-container/holon-senses.cjs');
test('dashboard voice is queried with a deadline and no user credentials or redirects', async t => {
  const http = require('node:http');
  let response, requests = 0;
  const server = http.createServer((req,res) => {
    requests++;
    assert.equal(req.method,'GET');
    assert.equal(req.url,'/voice');
    assert.equal(req.headers.authorization,undefined);
    if (response === 'redirect') return res.writeHead(302,{Location:'/other'}).end();
    if (response !== 'timeout') res.end(JSON.stringify(response));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const old = [process.env.AMBIENT_PORT,process.env.HOLON_INTERNAL_HOST];
  t.after(()=>{
    ['AMBIENT_PORT','HOLON_INTERNAL_HOST'].forEach((key,i)=>{
      if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i];
    });
  });
  delete process.env.HOLON_INTERNAL_HOST;
  process.env.AMBIENT_PORT = String(server.address().port);
  for (const [value,expected] of [
    [{available:true,name:'untrusted text'},'reachable'],
    [{available:false,configured:true},'unreachable'],
    [{available:false,configured:false},'unconfigured'],
    [{available:'true'},'unknown'],['redirect','unknown'],['x'.repeat(5000),'unknown']
  ]) {
    response = value;
    assert.equal(await senses.voice(),expected);
  }
  assert.equal(requests,6);
  response = 'timeout';
  assert.equal(await senses.voice(60),'unknown');
});
test('display status follows the actual desktop and respects denied permissions and missing tools',()=>{
  const desk = {where:'host',tools:['computer','screenshot'],computer:{elementControl:true,available:true},
    permissions:{screenRecording:true,accessibility:true}};
  const ok = senses.describe(desk,'reachable');
  assert.match(ok,/host bridge connected/);
  assert.match(ok,/computer action=see/);
  assert.match(ok,/computer action=screenshot/);
  assert.doesNotMatch(senses.describe(desk,'reachable',false),/action=|deck_status/);
  const limited = senses.describe({...desk,permissions:{screenRecording:false}},'unknown');
  assert.match(limited,/capture unavailable/);
  assert.match(limited,/status unknown/);
  assert.doesNotMatch(limited,/action=screenshot/);
  const no = senses.describe({where:'none',tools:[]},'unconfigured');
  assert.match(no,/no reachable desktop/);
  assert.match(no,/STT\): not configured/);
  assert.doesNotMatch(no,/offered/);
  assert.doesNotMatch(senses.describe({...desk,tools:[]},'unreachable'),/offered/);
  assert.match(senses.describe({...desk,where:'local',permissions:{accessibility:false}},'unreachable'),/Element inspection unavailable/);
  for (const q of ['Can you see my screen?', 'look at my display', 'what is on the monitor?', 'Screenshot please']) {
    assert(senses.screenRequest(q));
  }
  for (const q of ['display a list','monitor the build','sunscreen']) assert(!senses.screenRequest(q));
});
test('multiple model frames keep their order and encoding across providers',()=>{
  const images = ['iVBORw0KGgoAAAANSUhEUg==','/9j/AA=='];
  const msg = {images,content:'photo'};
  const api = senses.parts(msg,'openai');
  assert.deepEqual(api[0],{type:'text',text:'photo'});
  assert.equal(api[1].image_url.url,'data:image/png;base64,'+images[0]);
  assert.equal(api[2].image_url.url,'data:image/jpeg;base64,'+images[1]);
  const anthropic = senses.parts(msg,'anthropic');
  assert.deepEqual(anthropic[1].source,{type:'base64',media_type:'image/png',data:images[0]});
  const gemini = senses.parts(msg,'gemini');
  assert.deepEqual(gemini[0],{text:'photo'});
  assert.deepEqual(gemini[2].inlineData,{mimeType:'image/jpeg',data:images[1]});
  assert.throws(()=>senses.parts({images:['not an image']},'openai'),/Unsupported/);
});
test('explicit background drafts survive disconnect, are isolated, cancellable and never replayed', async t => {
  const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'holon-briefs-'));
  t.mock.method(os,'homedir',()=>home);
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const session=id(), first=id(), second=id();
  let calls=0, finish, signal;
  const api={streamChat(opts) {
    calls++;
    assert.deepEqual(opts.tools,[]);
    assert.equal(opts.messages.length,2);
    signal=opts.signal;
    return new Promise(resolve=>{ finish=resolve; });
  }};
  const issue=(c,action,job,sid=session)=>{
    c.dispatch({type:'holon_studio',action,request:id(),session:sid,id:job,text:'write a sample'});
    return c.events.at(-1);
  };
  const a=connect(api,session), b=connect(api,session);
  assert.equal(issue(a,'start',first).task.state,'running');
  a.socket.readyState=3;
  a.socket.emit('close');
  await tick();
  assert.equal(signal.aborted,false);
  assert.match(issue(b,'start',second).error,/already running/);
  finish({response:'finished draft'});
  await tick();
  assert.equal(issue(b,'status',first).task.text,'finished draft');
  const other=id();
  assert.ok(issue(connect(api,other),'status',first,other).error);
  assert.equal(issue(b,'start',first).task.state,'done');
  assert.equal(calls,1);
  assert.equal(issue(b,'start',second).task.state,'running');
  await tick();
  assert.equal(issue(b,'stop',second).task.state,'cancelled');
  assert.equal(signal.aborted,true);
  finish({response:'late'});
  await tick();
  assert.equal(issue(b,'status',second).task.text,'');
  assert.deepEqual(a.history.concat(b.history),[]);
  const orphan=id();
  fs.writeFileSync(path.join(home,'.pre','holon-briefs',orphan+'.json'),JSON.stringify({session,id:orphan,state:'running'}));
  assert.equal(issue(b,'start',orphan).task.state,'interrupted');
  assert.equal(calls,2);
});
