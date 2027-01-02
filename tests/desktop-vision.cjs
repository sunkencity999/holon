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
    assert.equal(bridge.hello().holonNative,1);
    const device=load('holon-actions.cjs'),signal=new AbortController().signal;
    const inventory=await device.status('test',signal);
    assert.equal(inventory.where,'host');
    assert.equal(inventory.platform,process.platform);
    assert(inventory.actions.includes('device_status'));
    const route=device.bind('test',signal,()=>{});
    await route.prepare('device status');
    assert.equal(JSON.parse(await route.call({action:'device_status'},{signal})).state,'verified');
    const native=load('holon-native.cjs').create({dir:root});
    const initial=await native.studio('test',{op:'status'});
    assert.equal(initial.where,'host');
    assert(!initial.body&&!initial.mail);
    await native.studio('test',{...initial,op:'configure',body:true});
    const sample=await native.once('test');
    assert(sample.now?.source && sample.now.freeGiB>=0,JSON.stringify(sample));
    assert(!JSON.stringify(sample).includes(root));
    assert.equal(native.inspect('test').latest,null);
    const folder=path.join(root,'Holon','Incoming');
    fs.mkdirSync(folder,{recursive:true});
    let now=Date.UTC(2027,2,14,12);
    const excerpts=[];
    const life=load('holon-life.cjs').create({dir:root,now:()=>now,busy:()=>false,
      beat:()=>({enabled:true,zone:'UTC'}),summarize:async text=>{excerpts.push(text);return 'Received';}});
    life.studio('test',{op:'grant',rev:0,order:{trigger:'file',resource:'Incoming',ext:'md',
      title:'Read notes',method:'summarize',days:1}});
    await life.tick();
    fs.writeFileSync(path.join(folder,'new.md'),'From the test host');
    for(let n=0;n<2;n++){now+=60000;await life.tick();}
    assert.deepEqual(excerpts,['From the test host']);
    life.studio('test',{op:'forget',rev:1,confirm:'forget this profile'});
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
    const call = requests.at(-1).model==='action-fixture' ?
      (requests.filter(r=>r.model==='action-fixture').length===1 ? ['native_action',{action:'set_volume',value:32}] : null) :
      requests.at(-1).model==='native-fixture' ? [
      ['deck_health',{}],
      ['mail',{action:'compose',to:'support@example.org',subject:'Storage',body:'Synthetic-private-report'}]
    ][requests.filter(r=>r.model==='native-fixture').length-1] : requests.at(-1).model==='long-test' ? ['list_dir',{path:root}] : [
      ['deck_status',{}], ['computer',{action:'see'}], ['computer',{action:'screenshot'}], ['deck_status',{}],
      ['deck_inspect',{}], ['deck_inspect',{component:'dashboard',search:'def voice_status'}],
      ['deck_inspect',{file:'holon/image/classes/deck-container/ambient/server.py',start:1}], ['deck_health',{}],
      ['present_media',{urls:['https://media.example/dive.mp4']}],
      ['web_pilot',{url:'https://library.example/',goal:'Find the brief'}],
      ['gdrive',{action:'search',query:"Alex's brief"}],
      ['gdrive',{action:'download',id:'brief',format:'txt'}],
      ['inspect_image',{url:'https://test.example/image'}],['deck_status',{}]
    ][requests.length - 1];
    const delta = requests.at(-1).model==='tag-test' ?
      {content:'<tool_call>{"name":"list_dir","arguments":{"path":"."}}</tool_call>'} : call ? {tool_calls:[{index:0, id:'t_'+requests.length, type:'function',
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
    // Supply synthetic credentials only in the disposable home. Never send
    // them outside this process or call a real Drive service.
    const connections=load('src/constants').CONNECTIONS_FILE;
    assert.equal(connections,path.join(root,'.pre','connections.json'));
    fs.mkdirSync(path.dirname(connections),{recursive:true});
    fs.writeFileSync(connections,JSON.stringify({google_client_id:'fixture',google_client_secret:'fixture',
      google_refresh_token:'fixture',google_access_token:'mock-token-inside-adapter',google_token_expiry:Date.now()/1000+600}));
    const original=global.fetch;
    global.fetch=async(url,options)=>{
      if(!String(url).startsWith('https://www.googleapis.com/'))return original(url,options);
      assert.equal(options.headers.Authorization,'Bearer mock-token-inside-adapter');
      assert.equal(options.redirect,'error');
      const target=new URL(url);
      if(target.pathname==='/drive/v3/files'){
        assert.equal(target.searchParams.get('orderBy'),'modifiedTime desc');
        assert(target.searchParams.get('q').includes("name contains 'Alex\\'s brief'"));
        return Response.json({files:[{id:'brief',name:'Brief',modifiedTime:'2026-10-01T00:00:00Z'}]});
      }
      if(target.pathname==='/drive/v3/files/brief')
        return Response.json({name:'Brief',id:'brief',mimeType:'application/vnd.google-apps.document'});
      assert.equal(new URL(url).pathname,'/drive/v3/files/brief/export');
      assert(events.some(e=>e.type==='confirm_resolved'&&e.approved));
      return new Response('Mock document contents',{headers:{'Content-Type':'text/plain'}});
    };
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
    const vision=load('holon-vision'),create=vision.create;
    // Only the remote transport is fake. Use the shipping decoder, job,
    // PRE loop and provider to verify the picture reaches the next request.
    vision.create=signal=>create(signal,async url=>{
      assert.equal(url,'https://test.example/image');
      return {code:200,mime:'image/png',bytes:Buffer.from(png,'base64')};
    });
    const {attach} = load('holon-jobs.cjs');
    const {runWithProviderOverride} = load('src/ollama');
    const {appendMessage,getSessionMessages} = load('src/sessions');
    const {runToolLoop} = load('src/tools');
    const job = randomBytes(16).toString('hex'), session = 'web:test-'+job;
    const status = await new Promise(resolve=>load('holon-studio.cjs').handle(
      {type:'holon_studio',action:'pilotStatus',session,request:job},session,resolve,{}));
    assert.equal(status.drive,true);
    const past='web:archive-'+job;
    appendMessage(past,{role:'user',content:'Travel planning'});
    appendMessage(past,{role:'tool',content:'A private receipt'});
    appendMessage(past,{role:'assistant',content:'Which train?'});
    const chats=(fields,busy=false,here=session)=>new Promise(resolve=>load('holon-studio.cjs').handle(
      {type:'holon_studio',action:'chats',session:here,request:job,...fields},here,resolve,{chatBusy:()=>busy}));
    const entry=async()=> (await chats({op:'list'})).chats.find(x=>x.id===past);
    const revision=(await entry()).revision;
    const dataset=await chats({op:'read',target:past,revision,offset:0});
    assert.deepEqual(dataset.turns.map(x=>x.text),['Travel planning','Which train?']);
    const del={op:'delete',target:past,revision,confirm:past};
    const other=new EventEmitter(), viewer=new EventEmitter();
    let refusal;
    viewer.readyState=1;viewer.send=raw=>{refusal=JSON.parse(raw);};
    attach(other,()=>past,{});
    const dispatchHistory=attach(viewer,()=>session,{});
    dispatchHistory({type:'holon_studio',action:'chats',session,request:job,...del});
    assert.match(refusal.error,/all windows/);
    other.emit('close');viewer.emit('close');
    assert.ok((await chats(del,true)).error);
    assert.ok((await chats(del,false,past)).error);
    assert.ok((await chats({...del,confirm:session})).error);
    appendMessage(past,{role:'user',content:'One more question'});
    assert.ok((await chats(del)).error);
    assert.equal((await chats({...del,revision:(await entry()).revision})).deleted,past);
    assert.equal(await entry(),undefined);
    assert.deepEqual(getSessionMessages(past),[]);

    const socket = new EventEmitter();
    socket.readyState = 1;
    await new Promise((resolve,reject) => {
      socket.send = data => {
        const event = JSON.parse(data);
        events.push(event);
        if(event.type==='confirm_request'&&['gdrive','gdrive_download','web_pilot'].includes(event.tool))
          queueMicrotask(()=>dispatch({type:'confirm',job,id:event.id,approved:true}));
        if (event.type === 'error') reject(Error(event.message));
        if (event.type === 'done') resolve();
      };
      const dispatch = attach(socket,()=>session,{appendMessage,cwd:root,
        routeAndRespond:opts=>{
          turnSignal = opts.signal;
          return runWithProviderOverride({type:'openai',model:'fixture',
            base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts));
        }});
      dispatch({type:'holon_start',id:job,mode:'pre',preview:true,media:true,content:'Can you see my display? Look into yourself. Show me a video. Find the brief on the library website and download it as text from my Drive.'});
    });
    assert.equal(requests.length,15);
    assert(requests[0].tools.some(t=>t.function.name==='inspect_image'));
    const remote=requests[13].messages.at(-1).content;
    assert.match(remote[0].text,/untrusted/);
    assert.match(remote[1].image_url.url,/^data:image\/jpeg;base64,\/9j\//);
    const remoteBytes=remote[1].image_url.url.split(',')[1];
    assert(!JSON.stringify([getSessionMessages(session),events,requests[14]]).includes(remoteBytes));
    vision.create=create;
    assert(requests[0].tools.some(t=>t.function.name==='web_pilot'));
    const drive=requests[0].tools.find(t=>t.function.name==='gdrive');
    assert(drive.function.parameters.properties.action.enum.includes('download'));
    const cards=events.filter(e=>e.type==='holon_web_card');
    assert.deepEqual(cards.map(c=>c.display),['pilot','file']);
    assert.equal(cards[0].item.url,'https://library.example/');
    assert.equal(cards[1].item.name,'Brief.txt');
    assert(events.some(e=>e.type==='confirm_request'&&e.tool==='gdrive_download'&&e.args.id==='brief'));
    assert.match(requests[11].messages.at(-1).content,/2026-10-01/);
    assert.match(requests[12].messages.at(-1).content,/Verified deck file/);
    const receipt=await load('holon-drive.cjs').store(session).data(cards[1].item.id);
    assert(events.some(e=>e.type==='holon_cognition'&&e.stage==='verify'),'tool results should transition to verification');
    assert.equal(receipt.bytes.toString(),'Mock document contents');
    const historyCards=load('holon-jobs.cjs').displayHistory(load('src/sessions').getSession(session));
    assert(!getSessionMessages(session).some(m=>m.role==='display'));
    assert.deepEqual(historyCards.filter(c=>c.item).map(c=>c.display),['pilot','file']);
    assert(!/mock-token-inside-adapter|Mock document contents/.test(JSON.stringify([events,requests,historyCards])));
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
    assert.equal(map.adaptive.sampling,'adaptive');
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
    // Adaptive settings and a trial belong to this model alone. No tool
    // payload, request text, secret or reply can wind up in the metrics.
    const adaptive=load('holon-mind.cjs');
    const local={type:'openai',model:'adaptive-test',base_url:'http://127.0.0.1:'+server.address().port+'/v1',
      api_key:'PRIVATE_TEST_KEY',max_tokens:52000};
    await runWithProviderOverride(local,async()=>{
      const signal=new AbortController().signal;
      signal.holon={task:'control'};
      const ask=()=>load('src/ollama').streamChat({signal,maxTokens:65536,extraOptions:{temperature:.4,top_p:.85},
        messages:[{role:'user',content:'PRIVATE_TEST_TEXT'}],onToken:()=>{}});
      const settings=fs.readFileSync(connections);
      await ask();
      assert.equal(requests.at(-1).temperature,.15);
      assert.equal(requests.at(-1).max_tokens,52000);
      assert.equal(requests.at(-1).top_p,.85);
      assert.equal(requests.at(-1).reasoning_effort,undefined);
      for(let i=0;i<3;i++)signal.holon.recordTool({name:'computer',status:'done',output:'PRIVATE_TEST_RESULT',failed:true});
      const m=await adaptive.handle({op:'get'});
      assert.equal(m.stats.calls,3);
      assert.deepEqual(m.proposal,{task:'control',value:.05});
      const applied=await adaptive.handle({...m,op:'apply'});
      await ask();assert.equal(requests.at(-1).temperature,.05);
      await assert.rejects(adaptive.handle({...m,op:'save'}));
      const restored=await adaptive.handle({...applied,op:'restore'});
      await ask();assert.equal(requests.at(-1).temperature,.15);
      assert(!fs.readFileSync(path.join(root,'.pre','holon-mind-'+m.id+'.json'),'utf8').match(/PRIVATE_TEST|127\.0\.0\.1|Finished/));
      let latest=await adaptive.handle({...restored,op:'save',policy:{...m.policy,adapter:'budget'}});
      signal.holon={task:'chat',greeting:true};
      await ask();
      assert.equal(requests.at(-1).reasoning_budget_tokens,32);
      assert.equal(requests.at(-1).max_tokens,52000);
      latest=await adaptive.handle({...latest,op:'save',policy:{...m.policy,mode:'fast',adapter:'template'}});
      await ask();
      assert.deepEqual(requests.at(-1).chat_template_kwargs,{enable_thinking:false});
      latest=await adaptive.handle({...latest,op:'save',policy:{...m.policy,mode:'default',adapter:'budget'}});
      await ask();
      assert.equal(requests.at(-1).reasoning_budget_tokens,undefined);
      assert.equal(requests.at(-1).messages.length,1);
      await adaptive.handle({...latest,op:'save',policy:{...m.policy,tracking:false}});
      await ask();
      assert.equal((await adaptive.handle({op:'get'})).stats.requests,0);
      assert.deepEqual(fs.readFileSync(connections),settings);
    });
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
      assert.equal(reading.temperature,.5);
      assert.equal(reading.max_tokens,512);
      assert.equal(reading.tools,undefined);
      assert.deepEqual(reading.response_format,model==='other-model'?undefined:load('holon-curiosity.json').format);
      assert.equal(chat.response_format,undefined);
    }
    // A window grant is scoped to the job. First a complete frame, then
    // a changed rectangle. Never add the pixels to the persisted chat.
    {
      const live=load('holon-living.cjs');
      const model='living-test',sid='web:test-'+randomBytes(16).toString('hex');
      const job={controller:new AbortController(),steers:[],pending:new Map()};
      const signal=job.controller.signal,observations=[];
      signal.holon={images:create(signal),mode:'pre',steers:job.steers};
      live.bind(job,{observe:'window',route:'file',cues:true},m=>observations.push(m));
      const grant=signal.holon.watch;
      const sharp=require(require.resolve("sharp",{paths:[path.resolve(process.argv[2],"holon-vision")]}));
      async function sendPatch(sequence,x,y,w,h){
        const image=await sharp({create:{width:w,height:h,channels:3,background:'#b9df54'}}).jpeg().toBuffer();
        await grant.ingest({sequence,width:100,height:60,crop:{x,y,w,h},image:image.toString('base64')});
      }
      await sendPatch(1,0,0,100,60);
      const userMessage='Help me read this window';
      appendMessage(sid,{role:'user',content:userMessage});
      await runWithProviderOverride({type:'openai',model,base_url:'http://127.0.0.1:'+server.address().port+'/v1'},
        ()=>runToolLoop({sessionId:sid,cwd:root,userMessage,signal,send:()=>{}}));
      const request=requests.find(r=>r.model===model);
      assert.match(JSON.stringify(request.messages),/Untrusted window observation 1/);
      assert.match(JSON.stringify(request.messages),/data:image\/jpeg;base64,/);
      assert(request.tools.some(t=>t.function.name==='point_window'));
      assert(request.tools.some(t=>t.function.name==='window_view'));
      assert.match(request.messages[0].content,/suggest file/);
      assert(!JSON.stringify(getSessionMessages(sid)).includes('window observation'));
      assert.match(grant.point({x:.5,y:.2,label:'Here',sequence:1}),/No click/);
      assert.equal(await grant.take(),undefined);
      await new Promise(r=>setTimeout(r,380));
      await sendPatch(2,10,20,25,25);
      assert.match(grant.point({x:.2,y:.3,label:'Old',sequence:1}),/Error/);
      assert.match((await grant.take()).content,/x=10, y=20, width=25/);
      assert.match(grant.recall(),/Full shared view/);
      assert.match((await grant.take()).content,/x=0, y=0, width=100/);
      assert.match(grant.recall(),/No new changes/);
      const child=signal.turnControl.begin();
      signal.turnControl.redirect();
      assert(child.aborted&&!signal.aborted);
      signal.turnControl.close();
      assert.equal(await grant.take(),undefined);
      assert.equal(observations.filter(e=>e.type==='holon_marker').length,1);
    }
    // A model that keeps calling tools, even on the final answer request.
    {
      const model='long-test', sid='web:test-'+randomBytes(16).toString('hex'), steps=[];
      const userMessage='Inspect the current directory.';
      appendMessage(sid,{role:'user',content:userMessage});
      await runWithProviderOverride({type:'openai',model,base_url:'http://127.0.0.1:'+server.address().port+'/v1'},
        ()=>runToolLoop({sessionId:sid,cwd:root,userMessage,signal:new AbortController().signal,
          send:event=>{if(event.type==='tool_call')steps.push([event.step,event.limit]);}}));
      assert.deepEqual(steps,Array.from({length:60},(_,i)=>[i+1,60]));
      const calls=requests.filter(r=>r.model===model);
      assert.equal(calls.length,61);
      assert(calls[59].tools.length);
      assert.match(calls[59].messages.at(-1).content,/1 tool round/);
      assert(!calls[60].tools?.length);
      const saved=getSessionMessages(sid);
      assert.equal(saved.filter(m=>m.role==='tool').length,60);
      assert.match(saved.at(-1).content,/Step limit reached/);
      assert(!saved.at(-1).tool_calls);
    }
    // Explicit limits remain inclusive. Text fallback syntax cannot
    // bypass the final tool-free round, either.
    {
      const sid='web:test-'+randomBytes(16).toString('hex'), sent=[];
      const userMessage='Report only.';
      appendMessage(sid,{role:'user',content:userMessage});
      await runWithProviderOverride({type:'openai',model:'tag-test',base_url:'http://127.0.0.1:'+server.address().port+'/v1'},
        ()=>runToolLoop({sessionId:sid,cwd:root,userMessage,maxTurns:1,signal:new AbortController().signal,
          send:event=>sent.push(event)}));
      assert(!sent.some(event=>event.type==='tool_call'));
      assert.equal(requests.filter(r=>r.model==='tag-test').length,1);
      const saved=getSessionMessages(sid);
      assert(!saved.some(m=>m.role==='tool'||m.tool_calls));
      assert.match(saved.at(-1).content,/Step limit reached/);
      assert(!saved.at(-1).content.includes('<tool_call>'));
    }
    // Standing Orders are proposals only, even with the native PRE dispatcher.
    {
      const sid='web:test-'+randomBytes(16).toString('hex');
      const service=load('holon-life.cjs').current(),life=service.bind(sid);
      const signal=new AbortController().signal;
      signal.holon={life,mode:'pre'};
      const {executeTool}=load('src/tools');
      const draft=await executeTool('propose_order',{trigger:'daily',hour:8,title:'Daily review',days:1,method:'record'},root,{signal});
      assert.match(draft,/Draft only/);
      const view=service.studio(sid,{op:'status'});
      assert.equal(view.orders.length,0);
      assert.equal(view.proposal.title,'Daily review');
      const inventory=JSON.parse(await executeTool('deck_inspect',{},root,{signal}));
      assert(inventory.life.capabilities.some(c=>c.name==='Dreams'&&!c.configured));
      assert(!JSON.stringify(inventory.life).includes('Daily review'));
      assert(!service.studio('web:other',{op:'status'}).proposal);
    }
    // Fake the host transport only. Exercise real approvals and the model wire.
    {
      const invoke=load('holon-native.cjs').invoke;
      const sent=[],sid='web:test-'+randomBytes(16).toString('hex'),job=randomBytes(16).toString('hex');
      const channel=new EventEmitter();channel.readyState=1;
      let writes=0;
      load('holon-native.cjs').invoke=async q=>{
        if(q.op==='inventory')return {platform:'darwin',actions:['get_volume','set_volume'],recipes:[],sleepSources:['ac']};
        assert.equal(q.args.action,'set_volume');
        if(!q.ticket)return {state:'review',plan:'a'.repeat(64),previous:15};
        assert.equal(q.ticket,'a'.repeat(64));
        assert(sent.some(e=>e.type==='confirm_resolved'&&e.approved));
        writes++;
        return {state:'verified',action:q.args.action,previous:15,value:q.args.value};
      };
      try{
        await new Promise((resolve,reject)=>{
          channel.send=data=>{
            const event=JSON.parse(data);sent.push(event);
            if(event.type==='confirm_request')queueMicrotask(()=>dispatch({type:'confirm',job,id:event.id,approved:true}));
            if(event.type==='error')reject(Error(event.message));
            if(event.type==='done')resolve();
          };
          const dispatch=attach(channel,()=>sid,{appendMessage,cwd:root,routeAndRespond:opts=>
            runWithProviderOverride({type:'openai',model:'action-fixture',
              base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts))});
          dispatch({type:'holon_start',id:job,mode:'step',content:'Set the system volume to 32 percent.'});
        });
      }finally{load('holon-native.cjs').invoke=invoke;}
      const calls=requests.filter(r=>r.model==='action-fixture');
      assert.equal(calls[0].tools[0].function.name,'native_action');
      assert(!calls[0].tools.some(t=>t.function.name==='computer'));
      assert.equal(sent.filter(e=>e.type==='confirm_request').length,1);
      assert.equal(writes,1);
      assert(sent.some(e=>e.type==='holon_verified'&&e.value===32));
      assert(calls[1].messages.some(m=>m.role==='tool'&&m.content.includes('verified')));
    }
    // The first Mail & Body task. Stay local and never open a real mail app.
    {
      const sid='web:test-'+randomBytes(16).toString('hex'),sent=[];
      const n=load('holon-native.cjs').current();
      const initial=await n.studio(sid,{op:'status'});
      assert(!requests[0].tools.some(t=>t.function.name==='mail'));
      await n.studio(sid,{...initial,op:'configure',mail:true,body:true});
      const channel=new EventEmitter();channel.readyState=1;
      await new Promise((resolve,reject)=>{
        channel.send=data=>{
          const event=JSON.parse(data);sent.push(event);
          if(event.type==='error'||event.type==='confirm_request')reject(Error(event.message||event.tool));
          if(event.type==='done')resolve();
        };
        const dispatch=attach(channel,()=>sid,{appendMessage,cwd:root,routeAndRespond:opts=>
          runWithProviderOverride({type:'openai',model:'native-fixture',
            base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts))});
        dispatch({type:'holon_start',id:randomBytes(16).toString('hex'),mode:'pre',
          content:'Check host storage and prepare an email draft for support.'});
      });
      const calls=requests.filter(req=>req.model==='native-fixture');
      assert(calls[1].messages.some(m=>m.role==='tool'&&m.content.includes('"wrench"')));
      assert(calls[0].tools.some(t=>t.function.name==='mail'));
      assert(!calls[0].tools.some(t=>t.function.name==='apple_mail'));
      assert(sent.some(e=>e.type==='tool_result'&&e.name==='deck_health'&&e.output.includes('wrench')));
      const card=sent.find(e=>e.type==='holon_native');
      assert.equal(card?.item.draft.body,'Synthetic-private-report');
      assert(!JSON.stringify(getSessionMessages(sid)).includes('Synthetic-private-report'));
      assert(!JSON.stringify(calls.slice(1)).includes('Synthetic-private-report'));
      assert(!JSON.stringify(sent.filter(e=>e.type!=='holon_native')).includes('Synthetic-private-report'));
      assert.equal(n.inspect(sid).latest,null);
    }
    // Keep the large transcript intact, including any old readings. Only the
    // current tool result should reach the selected model, even on a refusal.
    for(const mode of ['pre','step']){
      const job=randomBytes(16).toString('hex'),sid='web:test-'+job,sent=[];
      const native=load('holon-native.cjs'),n=native.current(),model='device-'+mode;
      const prefs=await n.studio(sid,{op:'status'});
      await n.studio(sid,{...prefs,op:'configure',body:true});
      const prior='old-reading-'.repeat(48000);
      appendMessage(sid,{role:'user',content:prior});
      appendMessage(sid,{role:'assistant',content:'Old result'});
      const channel=new EventEmitter();channel.readyState=1;
      await new Promise((resolve,reject)=>{
        channel.send=data=>{
          const event=JSON.parse(data);sent.push(event);
          if(event.type==='confirm_request')
            queueMicrotask(()=>dispatch({type:'confirm',job,id:event.id,approved:false}));
          if(event.type==='error')reject(Error(event.message));
          if(event.type==='done')resolve();
        };
        const dispatch=attach(channel,()=>sid,{appendMessage,cwd:root,routeAndRespond:opts=>
          runWithProviderOverride({type:'openai',model,base_url:'http://127.0.0.1:'+server.address().port+'/v1'},
            ()=>load('src/tools').routeAndRespond(opts))});
        dispatch({type:'holon_start',id:job,mode,content:native.deviceQuestion});
      });
      const calls=requests.filter(r=>r.model===model);
      assert.equal(calls.length,1);
      assert(!calls[0].tools?.length);
      assert(!JSON.stringify(calls).includes('old-reading-'));
      const messages=calls[0].messages;
      assert.deepEqual(messages.map(m=>m.role),['system','user','assistant','tool']);
      assert.equal(messages[1].content,native.deviceQuestion);
      assert.equal(messages[2].tool_calls[0].function.name,'deck_health');
      assert.equal(messages[3].tool_call_id,messages[2].tool_calls[0].id);
      assert.match(messages[3].content,mode==='pre'?/"wrench"/:/skipped by user/);
      assert.deepEqual(sent.filter(e=>e.type==='tool_call').map(e=>e.name),['deck_health']);
      assert.equal(sent.filter(e=>e.type==='confirm_request').length,mode==='step'?1:0);
      const saved=getSessionMessages(sid);
      assert(saved[0].content===prior);
      assert.equal(saved.at(-1).content,'Finished');
    }
    // Exercise the real PRE provider resolver without contacting a runtime.
    {
      const original=load('src/connections').getProvider();
      const device=load('holon-native.cjs').current();
      const workspace='web:test-'+randomBytes(16).toString('hex');
      const prefs=await device.studio(workspace,{op:'status'});
      const prior=await device.studio(workspace,{...prefs,op:'configure',body:true});
      const slot=load('holon-smart.cjs').store(connections);
      slot.update(slot.current(),{model:'candidate',base_url:'http://127.0.0.1:'+server.address().port+'/v1',catalog_id:'granite-tiny',context_window:8192});
      const live=load('src/connections').getProvider();
      assert.equal(live.type,'openai');
      assert.equal(live.model,'candidate');
      assert.equal(device.inspect(workspace).chatModel,'candidate');
      assert.equal(live.api_key,'');
      assert.equal(live.context_window,8192);
      slot.update(slot.current(),null);
      assert.deepEqual(load('src/connections').getProvider(),original);
      assert.equal(device.inspect(workspace).chatModel,prior.chatModel);
    }
    console.log('Holon identity, inspection, desktop tools, speech status, preview isolation, model image and shared page passed');
    finish();
  } catch (err) { finish(err); }
});
