#!/usr/bin/env node
// Run beside Holon's staged PRE. Publish only this loopback listener through a private HTTPS proxy.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const http = require('node:http'), crypto = require('node:crypto');
const {createInterface} = require('node:readline/promises');
const hex = n => crypto.randomBytes(n).toString('hex');
const valid = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const hash = s => crypto.createHash('sha256').update(s).digest('hex');

// Only an explicitly enabled relay can move selected notes. Read and
// compare-and-swap the dashboard locally. Never return its workspace document.
async function exchange(action, body, earliest, now) {
  const port=Number(process.env.AMBIENT_PORT || 7750);
  const url='http://127.0.0.1:'+port+'/studio';
  async function local(data) {
    const r=await fetch(url,{method:data?'PUT':'GET',redirect:'error',signal:AbortSignal.timeout(4500),
      headers:{'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
    if(!r.ok)throw Error('unavailable');
    return r.json();
  }
  function check(text){
    if(typeof text!=='string'||text.length>4000)throw Error('invalid');
    const item=JSON.parse(text);
    if(item.format!=='holon-note-1'||typeof item.title!=='string'||item.title.length>100 ||
       typeof item.text!=='string'||!item.text.trim())throw Error('invalid');
    return JSON.stringify({format:item.format,title:item.title,text:item.text});
  }
  const doc=await local();
  if(action==='pull'){
    const {offer}=doc;
    if(!offer || !Number.isSafeInteger(offer.at)||offer.at<earliest||offer.at>now||now-offer.at>600000) throw Error('expired');
    return {id:body.id,text:check(offer.text),state:'offered'};
  }
  if(doc.inbox)throw Error('check existing delivery');
  doc.inbox={text:check(body.text),at:now};
  await local(doc);
  return {id:body.id,state:'delivered'};
}

function bridge({dir, connect, accept, handoff=false, invite=hex(12), now=Date.now}) {
  fs.mkdirSync(dir, {recursive:true,mode:0o700});
  const auth = path.join(dir,'phone'), running = new Map();
  const deadline=now()+180000;
  const hasPhone=()=>fs.existsSync(auth);
  const read=id=>{
    try { return JSON.parse(fs.readFileSync(path.join(dir,id),'utf8')); }
    catch { return {id,state:'unknown'}; }
  };
  function start(id,content) {
    const filename=path.join(dir,id);
    if (fs.existsSync(filename)) return status(id);
    if (running.size) throw Error('busy');
    fs.writeFileSync(filename,JSON.stringify({id,state:'running'}),{mode:0o600,flag:'wx'});
    let socket, output='', phase='capabilities', beat, timeout;
    function finish(state) {
      if (!running.delete(id)) return;
      clearInterval(beat); clearTimeout(timeout);
      if (socket) socket.close();
      const tmp=filename+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify({id,state,text:state==='done'?output:''}),{mode:0o600});
      fs.renameSync(tmp,filename);
    }
    running.set(id,finish);
    try {
      socket=connect();
      timeout=setTimeout(()=>finish('unknown'),120000);
      const send=m=>socket.send(JSON.stringify(m));
      socket.on('error',()=>finish('unknown'));
      socket.on('close',()=>finish('unknown'));
      socket.on('message',raw=>{
        if (!running.has(id)) return;
        try {
          const m=JSON.parse(String(raw));
          if (phase==='capabilities' && m.type==='holon_capabilities') {
            if (m.version!==1 || !Array.isArray(m.policies) || !m.policies.includes('guide')) return finish('incompatible');
            phase='session';
            return send({type:'switch_session',sessionId:'web:phone-'+id});
          }
          if (phase==='session' && m.type==='session_history' && m.sessionId==='web:phone-'+id) {
            phase='guidance';
            beat=setInterval(()=>{if(socket.readyState===1)send({type:'holon_heartbeat',job:id});},4000);
            return send({type:'holon_start',id,mode:'guide',content});
          }
          if (m.type==='error') return finish('failed');
          if (phase!=='guidance' || m.job!==id) return;
          if (m.type==='token' && typeof m.content==='string') output=(output+m.content).slice(0,8000);
          if (m.type==='done') finish(m.aborted?'revoked':output?'done':'failed');
          if (m.type==='confirm_request' || m.type==='tool_call') finish('incompatible');
        } catch { finish('failed'); }
      });
    } catch { finish('failed'); }
    return status(id);
  }
  function status(id) {
    const record=read(id);
    if (record.state==='running' && !running.has(id)) return {id,state:'unknown'};
    return record;
  }
  async function handle(action,body,credential) {
    if (action==='pair') {
      if (hasPhone() || !invite || now()>deadline || body.code!==invite) throw Error('invalid');
      invite=null;
      if (!await accept() || now()>deadline) throw Error('declined');
      const key=hex(32);
      fs.writeFileSync(auth,hash(key),{mode:0o600,flag:'wx'});
      return {key};
    }
    if (!hasPhone() || hash(credential)!==fs.readFileSync(auth,'utf8')) throw Error('invalid');
    if (action==='revoke') {
      for (const finish of running.values()) finish('revoked');
      fs.unlinkSync(auth);
      return {state:'revoked'};
    }
    if (!valid(body.id)) throw Error('invalid');
    if (handoff && (action==='push'||action==='pull')) {
      return exchange(action,body,Math.floor(fs.statSync(auth).mtimeMs),now());
    }
    if (action==='start' && typeof body.text==='string' && body.text.trim() && body.text.length<=4000) return start(body.id,body.text);
    if (action==='stop') running.get(body.id)?.('revoked');
    if (action==='status'||action==='stop') return status(body.id);
    throw Error('invalid');
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    res.setHeader('Cache-Control','no-store');
    try {
      if (req.method!=='POST'||req.headers.origin||req.headers['content-type']!=='application/json') throw Error();
      const route=/^\/holon\/v1\/(pair|push|pull|start|stop|status|revoke)$/.exec(req.url);
      if (!route) throw Error();
      let data='';
      req.setEncoding('utf8');
      for await(const chunk of req) {data+=chunk;if(data.length>24000)throw Error();}
      const authorization=req.headers.authorization||'';
      const key=authorization.startsWith('Bearer ')?authorization.slice(7):'';
      const reply=await handle(route[1],JSON.parse(data),key);
      res.end(JSON.stringify({...reply,version:1}));
    } catch { res.writeHead(403); res.end('{}'); }
  });
  return {server,handle,invite:hasPhone()?null:invite};
}
module.exports={bridge};
if (require.main===module) {
  const home=os.homedir(), dir=path.join(home,'.holon','android-pair');
  if (process.argv.includes('--revoke')) {
    fs.rmSync(path.join(dir,'phone'),{force:true});
    console.log('Device revoked. Restart the bridge to invite a new phone.');
    process.exit(0);
  }
  const WebSocket=require(require.resolve('ws',{paths:[process.env.PRE_WEB||path.join(home,'pre','web')]}));
  const handoff=process.argv.includes('--handoff');
  if(handoff)console.log('Manual handoff enabled for the paired phone. Only offered sheets are shared.');
  const service=bridge({dir,handoff,connect(){
    const tokenFile=process.env.HOLON_TOKEN_FILE||path.join(home,'.pre','auth-token');
    const token=fs.existsSync(tokenFile)?fs.readFileSync(tokenFile,'utf8').trim():'';
    const port=Number(process.env.AMBIENT_PRE_PORT||7749);
    return new WebSocket('ws://127.0.0.1:'+port+'/'+(token?'?token='+encodeURIComponent(token):''));
  },async accept(){
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try { return (await rl.question('Allow this phone to request text-only PRE guidance'+(handoff?' and exchange selected sheets':'')+'? Type yes to confirm. ')).trim()==='yes'; }
    finally { rl.close(); }
  }});
  service.server.listen(7753,'127.0.0.1',()=>{
    console.log('Holon phone relay on loopback port 7753. Keep the PRE socket private.');
    if(service.invite) console.log('One phone, expires in three minutes. Enter in Work → Paired PRE\n'+service.invite);
    else console.log('One phone paired. Stop the relay and run with --revoke to forget it.');
  });
}
