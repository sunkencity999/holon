'use strict';
// Exercise the staged PRE tool loop, including its provider serializer, in
// a disposable home. The desktop, voice status and model are test doubles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const {EventEmitter,getEventListeners} = require('node:events');
const os = require('node:os');
const path = require('node:path');
const {randomBytes} = require('node:crypto');

const web = path.resolve(process.argv[2]);

// The staged settings panel can be opened twice in the same window. Neither
// links from standalone PRE nor unrecognised values should select a palette.
{
  const script = fs.readFileSync(path.join(web,'public/js/themes.js'),'utf8');
  const css = fs.readFileSync(path.join(web,'public/css/themes.css'),'utf8');
  const open = search => {
    const panel = {dataset:{}}, window = {};
    require('node:vm').runInNewContext(script, {
      window, location:{search}, URLSearchParams,
      document:{getElementById:id=>id==='right-panel'?panel:null}
    });
    return {panel,window};
  };
  assert.equal(open('?open=connections').panel.dataset.holonLook,undefined);
  assert.equal(open('?open=connections&holonLook=unknown').panel.dataset.holonLook,undefined);
  assert.equal(open('?holonLook=riso').panel.dataset.holonLook,undefined);
  const {window,panel} = open('?open=connections&holonLook=riso');
  assert.equal(panel.dataset.holonLook,'riso');
  for (const name of ['plain','yako','yako-ii','canopy','ghost','hadal','kintsugi','monolith','orrery','relay','riso','strata']) {
    window.holonConnectionLook(name);
    assert.equal(panel.dataset.holonLook,name);
    assert(css.includes('[data-holon-look="'+name+'"]'));
  }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(),'holon-screen-'));
process.env.HOME = process.env.USERPROFILE = root;
delete process.env.HOLON_INTERNAL_HOST;
const load = file => require(path.join(web,file));
async function checkHostHealth() {
  const bridge=load('src/host-bridge'), {HostBridgeAgent}=load('src/host-bridge-agent');
  const token=process.env.PRE_HOST_BRIDGE_TOKEN=load('src/host-bridge-proto').newToken();
  const app=load('node_modules/express')();
  app.use('/host-bridge',bridge.router());
  const httpServer=http.createServer(app);
  await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));
  let actions=0;
  const agent=new HostBridgeAgent({url:'http://127.0.0.1:'+httpServer.address().port,token,
    local:{describe:()=>({os:'linux',label:'test',tools:[],session:{ok:true},computer:{available:false}}),
      run:()=>{actions++;}}});
  const running=agent.run();
  try{
    for(let i=0;i<150&&!bridge.connected();i++)await new Promise(r=>setTimeout(r,20));
    assert(bridge.connected());
    const report=await load('holon-body.cjs').health();
    assert(report.checks.some(c=>c.startsWith('Host CPU ·')),JSON.stringify(report));
    assert(report.checks.some(c=>c.startsWith('System storage ·')));
    assert.equal(actions,0);
    assert(!JSON.stringify(report).includes(root));
  }finally{
    agent.stop();bridge.close();httpServer.close();await running;
    delete process.env.PRE_HOST_BRIDGE_TOKEN;
  }
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const preview = Buffer.from('Only for the preview window').toString('base64');
const requests = [], events = [], operations = [];
let turnSignal;
const server = http.createServer((req,res) => {
  if (req.url === '/voice') {
    res.end(JSON.stringify({available:true, name:'test speech'}));
    return;
  }
  if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
  let body = '';
  req.on('data', data => body += data);
  req.on('end', () => {
    requests.push(JSON.parse(body));
    const call = [
      ['deck_status',{}], ['computer',{action:'see'}], ['computer',{action:'screenshot'}], ['deck_status',{}],
      ['deck_inspect',{}], ['deck_inspect',{component:'dashboard',search:'def voice_status'}],
      ['deck_inspect',{file:'holon/image/classes/deck-container/ambient/server.py',start:1}], ['deck_health',{}],
      ['present_media',{urls:['https://media.example/dive.mp4']}]
    ][requests.length - 1];
    const delta = call ? {tool_calls:[{index:0, id:'t_'+requests.length, type:'function',
      function:{name:call[0],arguments:JSON.stringify(call[1])}}]} : {content:'Finished'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.write('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
    res.write('data: '+JSON.stringify({choices:[{delta:{},finish_reason:call?'tool_calls':'stop'}],
      usage:{completion_tokens:6,prompt_tokens:30}})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
});

function finish(err) {
  if (err) console.error(err);
  fs.rmSync(root,{recursive:true,force:true});
  process.exit(err ? 1 : 0);
}
setTimeout(()=>finish(Error('PRE did not finish')),30000);
server.listen(0,'127.0.0.1',async () => {
  try {
    process.env.AMBIENT_PORT = String(server.address().port);
    await checkHostHealth();
    const desktop = load('src/desktop');
    const spec = load('src/tools/computer-spec');
    const host = {where:'host',os:'macos',label:'Test host',tools:['computer','screenshot'],
      permissions:{screenRecording:true,accessibility:true},
      computer:{available:true,elementControl:true,tool:spec.definitionFor({elementControl:true})}};
    const bridge = load('src/host-bridge');
    bridge.connected = () => true;
    bridge.hello = () => host;
    desktop.reset = desktop.turnDone = () => {};
    desktop.run = async (name, args) => {
      operations.push([name,args.action]);
      return JSON.stringify(args.action === 'see' ? {text:'Test window',preview} : {message:'Fixture',screenshot:png});
    };
    const {attach} = load('holon-jobs.cjs');
    const {runWithProviderOverride} = load('src/ollama');
    const {appendMessage,getSessionMessages} = load('src/sessions');
    const {runToolLoop} = load('src/tools');
    const job = randomBytes(16).toString('hex'), session = 'web:test-'+job;
    const socket = new EventEmitter();
    socket.readyState = 1;
    await new Promise((resolve,reject) => {
      socket.send = data => {
        const event = JSON.parse(data);
        events.push(event);
        if (event.type === 'error') reject(Error(event.message));
        if (event.type === 'done') resolve();
      };
      const dispatch = attach(socket,()=>session,{appendMessage,cwd:root,
        routeAndRespond:opts=>{
          turnSignal = opts.signal;
          return runWithProviderOverride({type:'openai',model:'fixture',
            base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts));
        }});
      dispatch({type:'holon_start',id:job,mode:'pre',preview:true,media:true,content:'Can you see my display? Look into yourself. Show me a video.'});
    });
    assert.equal(requests.length,10);
    assert.deepEqual(events.find(e=>e.type==='holon_media').urls,['https://media.example/dive.mp4']);
    assert.match(requests[9].messages.at(-1).content,/Queued inline/);
    const health = JSON.parse(requests[8].messages.at(-1).content);
    assert(health.checks.some(s=>s.includes('Speech')));
    assert(health.checks.some(s=>s.includes('storage')));
    assert.equal(health.brief,undefined);
    // The previous calls should no longer hold cancellation listeners.
    assert(getEventListeners(turnSignal,'abort').length <= 2);
    assert.deepEqual(operations,[['computer','see'],['computer','screenshot']]);
    const names = requests[0].tools.map(t=>t.function.name);
    assert(names.includes('computer') && names.includes('deck_status'));
    assert(names.includes('deck_inspect') && names.includes('deck_health'));
    const prompt = requests[0].messages[0].content;
    assert.match(prompt,/^You are Holon/);
    assert(names.includes('present_media') && !names.includes('artifact'));
    assert.match(prompt,/call present_media/);
    assert.doesNotMatch(prompt,/call the artifact tool IMMEDIATELY/i);
    assert.doesNotMatch(prompt,/You are PRE \(Personal Reasoning Engine\)|All data stays on this machine|NO per-token cost|via a remote/);
    assert.match(prompt,/PRE engine working directory/);
    assert.match(prompt,/Inspect by component: deck, runtime/);
    assert.match(requests[0].messages[0].content,/STT\): configured and reachable/);
    assert.match(requests[1].messages.at(-1).content,/host bridge connected/);
    assert.deepEqual(events.filter(e=>e.type==='browser_screenshot').map(e=>e.forModel),[false,true]);
    assert(!JSON.stringify(requests).includes(preview));
    const frame = requests[3].messages.at(-1);
    assert.equal(frame.content[1].image_url.url,'data:image/png;base64,'+png);
    assert(!('images' in frame));
    assert(!JSON.stringify(requests[4]).includes(png));
    const map = JSON.parse(requests[5].messages.at(-1).content);
    assert.equal(map.build.provider,'openai');
    assert.equal(map.build.model,'fixture');
    assert.equal(map.desktopOS,'macos');
    assert.match(map.version,/^\d+\.\d+\.\d+$/);
    assert.equal(map.mode,'pre');
    assert(['basic','stealth-siphon'].includes(map.webReader.engine));
    assert.equal(typeof map.webReader.render,'boolean');
    assert(!('settingsFile' in map.webReader || 'chrome' in map.webReader));
    assert(map.components.web && map.flow.some(line=>line.includes('StealthSiphon')));
    const webFiles=JSON.parse(await load('holon-self.cjs').inspect({component:'web'},desktop));
    assert(webFiles.files.includes('pre/web/src/tools/web-reader.js'));
    const catalog = load('holon-sources.json');
    assert.equal(map.files,Object.keys(catalog.files).length);
    assert(!JSON.stringify(map).includes('127.0.0.1'));
    assert.match(await load('holon-self.cjs').inspect({file:'../.env'},desktop),/^Error/);
    for (const id of Object.keys(catalog.files)) {
      assert.match(id,/^(holon|pre\/web)\//);
      assert(!/(^|\/)(\.\.|\.env|data|\.build|\.pre|node_modules)(\/|$)/.test(id));
      assert(map.components[catalog.files[id].group]);
    }
    assert(map.files > 40 && map.components.dashboard && map.components.engine && map.components.windows);
    assert.match(map.live,/host bridge connected/);
    const hit = JSON.parse(requests[6].messages.at(-1).content).hits[0];
    assert.equal(hit.file,'holon/image/classes/deck-container/ambient/server.py');
    assert.match(JSON.parse(requests[7].messages.at(-1).content).text,/holon ambient dashboard/);
    const history = JSON.stringify(getSessionMessages(session));
    assert(!history.includes(png) && !history.includes(preview));
    // A page shared from Holon Web goes to the model with the turn, as text
    // and a picture, and is not kept in the conversation.
    {
      const jpg = Buffer.from([255,216,255,1,2,3,4,255,217]).toString('base64');
      const next = randomBytes(16).toString('hex'), talk = 'web:test-'+next, sent = [];
      const second = new EventEmitter();
      second.readyState = 1;
      await new Promise((resolve,reject) => {
        second.send = data => {
          const event = JSON.parse(data);
          sent.push(event);
          if (event.type === 'error') reject(Error(event.message));
          if (event.type === 'done') resolve();
        };
        attach(second,()=>talk,{appendMessage,cwd:root,
          routeAndRespond:opts=>runWithProviderOverride({type:'openai',model:'fixture',
            base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts))})(
          {type:'holon_start',id:next,mode:'pre',content:'What does this page say?',
            web:{url:'https://news.example/story',title:'A story',text:'The page text.',selection:'',image:jpg}});
      });
      const shown = requests.at(-1).messages.at(-1);
      assert.equal(shown.role,'user');
      assert.match(shown.content[0].text,/Address: https:\/\/news\.example\/story\nTitle: A story\nText of the page:\nThe page text\./);
      assert.equal(shown.content[1].image_url.url,'data:image/jpeg;base64,'+jpg);
      assert.equal(requests.at(-1).messages.filter(m=>m.role==='user').length,2);
      const kept = JSON.stringify([getSessionMessages(talk),sent]);
      assert(!kept.includes('news.example') && !kept.includes(jpg));
    }
    // A bounded, structured review must not change chat or include tools.
    const curiosity=load('holon-curiosity.cjs');
    for (const model of ['acme/Qwen4-test','other-model']) {
      const base_url='http://127.0.0.1:'+server.address().port+'/v1';
      const start=requests.length;
      await runWithProviderOverride({type:'openai',model,base_url,max_tokens:512},async()=>{
        const result=await curiosity.scan({at:1,notes:'assistant: An unverified claim.',
          signal:new AbortController().signal,get:async()=>{throw Error('offline');}});
        assert.equal(result.status,'unavailable'); // "Finished" is invalid JSON
        await load('src/ollama').streamChat({messages:[{role:'user',content:'Hello'}],onToken:()=>{}});
      });
      // The previous fixture may also finish its own reflections asynchronously.
      const calls=requests.slice(start).filter(r=>r.model===model);
      assert.equal(calls.length,2);
      const [reading,chat]=calls;
      assert.equal(reading.max_tokens,512);
      assert.equal(reading.tools,undefined);
      assert.deepEqual(reading.response_format,model==='other-model'?undefined:load('holon-curiosity.json').format);
      assert.equal(chat.response_format,undefined);
    }
    console.log('Holon identity, inspection, desktop tools, speech status, preview isolation, model image and shared page passed');
    finish();
  } catch (err) { finish(err); }
});
