'use strict';
// Explicit background work has its own lifetime. A normal job must still
// stop on disconnect. Never hand these requests to PRE's tool dispatcher.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const uuid = () => require('node:crypto').randomBytes(16).toString('hex');
const active = new Map();
let feeds=0;
const valid = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);

function handle(msg, session, send, api) {
  if (msg.type !== 'holon_studio') return false;
  const reply = data => send({type:'studio_result', request:msg.request, ...data});
  if (!valid(msg.request) || !session || session !== msg.session) {
    reply({error:'Select the conversation again.'}); return true;
  }
  try {
    if (msg.action === 'feed') {
      if(feeds>=4)throw Error();
      feeds++;
      require('./holon-public.cjs').feed(msg.source).then(posts=>reply({posts}),
        ()=>reply({error:'Public feed unavailable.'})).finally(()=>feeds--);
      return true;
    }
    if (msg.action === 'page') {
      if(feeds>=4)throw Error();
      feeds++;
      require('./holon-public.cjs').keep(msg.url,AbortSignal.timeout(8000)).then(page=>reply({page}),
        ()=>reply({error:'That page could not be read. It may need a sign-in, scripts or a redirect.'})).finally(()=>feeds--);
      return true;
    }
    if (msg.action === 'heartbeat') {
      reply({heartbeat:require('./holon-heartbeat.cjs').handle(msg)});return true;
    }
    if (msg.action === 'recall') {
      const q = String(msg.query || '').trim().toLowerCase().slice(0,120);
      const notes = require('./src/memory').listForAPI()
        .filter(m => [m.name,m.description,m.body].join(' ').toLowerCase().includes(q))
        .slice(0,40).map(m=>({name:m.name,body:String(m.body || '').slice(0,4000),at:m.modified,kind:m.type}));
      reply({notes}); return true;
    }
    const dir = path.join(os.homedir(),'.pre','holon-briefs');
    const id = msg.id;
    if (!valid(id)) throw Error();
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const file = path.join(dir,id+'.json');
    const read = () => {
      const row = JSON.parse(fs.readFileSync(file,'utf8'));
      if (row.session !== session) throw Error();
      if (row.state === 'running' && !active.has(id)) row.state='interrupted';
      return row;
    };
    if (msg.action === 'stop' || msg.action === 'status') {
      const row = read();
      if (msg.action === 'stop' && row.state === 'running') active.get(id)('cancelled');
      reply({task:read()}); return true;
    }
    if (msg.action !== 'start' || typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length>8000) throw Error();
    if (fs.existsSync(file)) {reply({task:read()});return true;}
    if (active.size) {reply({error:'One background task is already running.'});return true;}
    const record = {id,session,at:Date.now(),state:'running'};
    fs.writeFileSync(file,JSON.stringify(record),{mode:0o600,flag:'wx'});
    const controller = new AbortController();
    const timer = setTimeout(()=>finish('timed out'),120000);
    function finish(state,text='') {
      if (!active.delete(id)) return;
      clearTimeout(timer);
      if (state !== 'done') controller.abort();
      const tmp = file+'.'+uuid();
      try {
        fs.writeFileSync(tmp,JSON.stringify({...record,state,text,finished:Date.now()}),{mode:0o600,flag:'wx'});
        fs.renameSync(tmp,file);
      } catch { fs.rmSync(tmp,{force:true}); } // interrupted on next read
    }
    active.set(id,finish);
    Promise.resolve().then(()=>api.streamChat({
      signal:controller.signal,tools:[],think:false,maxTokens:1536,onToken:()=>{},
      messages:[{role:'system',content:'You are Holon. Produce a text draft from this request only. No tools, files, prior messages or actions are available.'},
        {role:'user',content:msg.text}]
    })).then(r=>r.response ? finish('done',r.response.slice(0,16000)) : finish('failed')).catch(()=>finish('failed'));
    reply({task:record});
  } catch {reply({error:'Task unavailable. No automatic retry.'});}
  return true;
}
module.exports = {handle};
