'use strict';
// Exercise the staged PRE tool loop, including its provider serializer, in
// a disposable home. The desktop, voice status and model are test doubles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const {EventEmitter} = require('node:events');
const os = require('node:os');
const path = require('node:path');
const {randomBytes} = require('node:crypto');

const web = path.resolve(process.argv[2]);
const root = fs.mkdtempSync(path.join(os.tmpdir(),'holon-screen-'));
process.env.HOME = process.env.USERPROFILE = root;
delete process.env.HOLON_INTERNAL_HOST;
const load = file => require(path.join(web,file));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const preview = Buffer.from('Only for the preview window').toString('base64');
const requests = [], events = [], operations = [];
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
      ['deck_status',{}], ['computer',{action:'see'}], ['computer',{action:'screenshot'}], ['deck_status',{}]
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
        routeAndRespond:opts=>runWithProviderOverride({type:'openai',model:'fixture',
          base_url:'http://127.0.0.1:'+server.address().port+'/v1'},()=>runToolLoop(opts))});
      dispatch({type:'holon_start',id:job,mode:'pre',preview:true,content:'Can you see my display?'});
    });
    assert.equal(requests.length,5);
    assert.deepEqual(operations,[['computer','see'],['computer','screenshot']]);
    const names = requests[0].tools.map(t=>t.function.name);
    assert(names.includes('computer') && names.includes('deck_status'));
    assert.match(requests[0].messages[0].content,/STT\): configured and reachable/);
    assert.match(requests[1].messages.at(-1).content,/host bridge connected/);
    assert.deepEqual(events.filter(e=>e.type==='browser_screenshot').map(e=>e.forModel),[false,true]);
    assert(!JSON.stringify(requests).includes(preview));
    const frame = requests[3].messages.at(-1);
    assert.equal(frame.content[1].image_url.url,'data:image/png;base64,'+png);
    assert(!('images' in frame));
    assert(!JSON.stringify(requests[4]).includes(png));
    const history = JSON.stringify(getSessionMessages(session));
    assert(!history.includes(png) && !history.includes(preview));
    console.log('PRE desktop tools, speech status, preview isolation and transient model frame passed');
    finish();
  } catch (err) { finish(err); }
});
