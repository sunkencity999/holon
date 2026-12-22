// Run inside an isolated test container with a disposable, integrated PRE
// tree as the working directory and the image's node_modules on NODE_PATH.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {randomBytes} = require('node:crypto');
const WebSocket = require('ws');
const {setTimeout:delay} = require('node:timers/promises');
assert.equal(process.env.HOLON_ISOLATED_TEST,'1');
const home = fs.mkdtempSync('/tmp/holon-test-');
process.env.HOME = home;
process.env.PRE_CWD = home;
process.env.PRE_WEB_PORT = '17949';
process.env.PRE_BIND = '127.0.0.1';
process.env.PRE_DESKTOP = '0';
process.env.HOLON_INTERNAL_HOST = 'harness';
fs.mkdirSync(path.join(home,'.pre'));
fs.writeFileSync(path.join(home,'.pre/router.json'),'{"enabled":false}');
fs.writeFileSync(path.join(home,'chart.txt'),'Trip 1');
const load = name => require(path.resolve(name));
let calls = 0, aborted = false;
load('src/ollama').streamChat = async opts => {
  if (opts.messages.at(-1).content === 'wait') {
    return new Promise(resolve => opts.signal.addEventListener('abort', () => {
      aborted = true;
      resolve({response:'late'});
    }));
  }
  if (opts.signal?.holon?.mode === 'step' && calls++ === 0) return {
    response:'',stats:{},toolCalls:[{function:{name:'read_file',arguments:{path:'chart.txt'}}}]
  };
  const answer = 'Choose Chart Design';
  opts.onToken?.({type:'token',content:answer});
  return {response:answer,stats:{}};
};
load('server.js');
const id = () => randomBytes(16).toString('hex');
async function connect() {
  const socket = new WebSocket('ws://127.0.0.1:17949'), events = [];
  socket.on('message', data => events.push(JSON.parse(data)));
  async function until(type) {
    for (let i=0;i<400;i++) {
      const index = events.findIndex(m => m.type === type);
      if (index >= 0) return events.splice(index,1)[0];
      await delay(25);
    }
    throw Error('Missing '+type+' · '+JSON.stringify(events).slice(-750));
  }
  await until('holon_capabilities');
  return {socket,until,send:m => socket.send(JSON.stringify(m))};
}
(async () => {
  await delay(300);
  const status = await new Promise((resolve,reject) => {
    require('node:http').get('http://127.0.0.1:17949/api/status',{headers:{Host:'harness:17949'}},res => {
      let body = '';
      res.on('data',chunk => { body += chunk; });
      res.on('end',() => resolve({code:res.statusCode,body}));
    }).on('error',reject);
  });
  assert.equal(status.code,200,'Ambient must be able to query the Compose service');
  assert.ok(JSON.parse(status.body).desktop);
  const c = await connect();
  c.send({type:'switch_session',sessionId:'web:general'});
  await c.until('session_history');
  c.send({type:'holon_start',id:id(),mode:'guide',content:'Where?'});
  assert.equal((await c.until('token')).content,'Choose Chart Design');
  await c.until('done');
  const job = id();
  c.send({type:'holon_start',mode:'step',id:job,content:'Read chart.txt'});
  const ask = await c.until('confirm_request');
  assert.equal(ask.tool,'read_file');
  c.send({type:'confirm',approved:true,id:ask.id,job});
  assert.match((await c.until('tool_result')).output,/Trip 1/);
  await c.until('done');
  const pending = id();
  c.send({type:'holon_start',id:pending,mode:'guide',content:'wait'});
  await delay(100);
  c.socket.close();
  await delay(100);
  assert.ok(aborted);
  const next = await connect();
  next.send({type:'holon_status',id:pending});
  assert.equal((await next.until('holon_receipt')).state,'revoked');
  console.log('Verified real PRE WebSocket, guidance, step approval, disconnect and receipt.');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
