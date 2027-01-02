'use strict';
// Desktop-only half of the bridge. Never accept an executable, switch,
// account ID, arbitrary file path, URL or fragment of shell code from PRE.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const platform=process.platform,tb=require('./holon-thunderbird.cjs');
const system=path.join(process.env.SystemRoot||'C:\\Windows','System32');
const ps=path.join(system,'WindowsPowerShell','v1.0','powershell.exe');
const accounts=new Map(),messages=new Map();
const uuid=()=>crypto.randomBytes(16).toString('hex');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const addr=/^[A-Za-z0-9_+][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9][A-Za-z0-9.-]{0,188}\.[A-Za-z]{2,63}$/;
function check(ok){if(!ok)throw Error('Invalid or expired mail request');}
function clean(s,n){return typeof s==='string'?s.replace(/[\x00-\x09\x0b-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,n):'';}
function draft(a){
  check(a&&typeof a==='object'&&!Array.isArray(a));
  const result={};
  for(const k of ['to','cc','bcc']){
    check(a[k]===undefined||Array.isArray(a[k])||typeof a[k]==='string'&&!/[\x00-\x1f]/.test(a[k]));
    const values=Array.isArray(a[k])?a[k]:typeof a[k]==='string'?a[k].split(',').map(v=>v.trim()).filter(Boolean):[];
    check(values.length<=12&&values.every(v=>typeof v==='string'&&addr.test(v)&&!v.includes('..')));
    result[k]=values;
  }
  const subject=a.subject??'',body=a.body??'';
  check(a.attachments===undefined&&typeof subject==='string'&&subject.length<=240&&!/[\r\n\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(subject));
  check(typeof body==='string'&&body.length<=8000&&!/[\x00\u202a-\u202e\u2066-\u2069]/.test(body));
  return {...result,subject,body:body.replace(/\r\n?/g,'\n')};
}
function run(file,args,signal,input='',timeout=13000){
  return new Promise((resolve,reject)=>{
    const child=require('node:child_process').execFile(file,args,{timeout,signal,maxBuffer:524288,windowsHide:true},(e,out,err)=>{
      if(e)return reject(Error(/-1743|not authorized|access is denied/i.test(err)?'Access denied':'Client unavailable'));
      resolve(out.trim());
    });
    child.stdin?.on('error',()=>{});child.stdin?.end(input);
  });
}
function linuxBin(name){
  return ['/usr/bin','/usr/local/bin','/bin'].map(dir=>path.join(dir,name)).find(f=>fs.existsSync(f));
}
async function windows(q,signal){
  return JSON.parse(await run(ps,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'holon-mail.ps1')],signal,JSON.stringify(q)));
}
async function discover(signal){
  const clients=['preview'];
  if(platform==='darwin'){
    clients.push('default');
    if(fs.existsSync('/System/Applications/Mail.app'))clients.push('apple');
  }
  if(platform==='win32'){
    clients.push('default');
    const d=await windows({op:'discover'},signal).catch(()=>({}));
    if(d.classic)clients.push('outlook');
    if(d.graph)clients.push('graph');
  }
  if(platform==='linux'){
    if(process.env.DISPLAY||process.env.WAYLAND_DISPLAY){
      if(linuxBin('xdg-open')&&linuxBin('xdg-mime')&&await run(linuxBin('xdg-mime'),['query','default','x-scheme-handler/mailto'],signal).catch(()=>''))clients.push('default');
      for(const n of ['mutt','neomutt'])if(linuxBin('x-terminal-emulator')&&linuxBin(n))clients.push(n);
    }
    if(linuxBin('notmuch'))clients.push('notmuch');
  }
  if(tb.installed())clients.push('thunderbird');
  return clients;
}
async function notmuch(q,signal){
  const bin=linuxBin('notmuch');
  if(q.op==='accounts')return {accounts:[{address:'Selected local index',id:'index'}]};
  if(q.op==='search'){
    check(/^[\p{L}\p{N} @._+-]{1,100}$/u.test(q.query));
    const term='"'+q.query+'"';
    const ids=JSON.parse(await run(bin,['search','--format=json','--output=messages','--limit=12','subject:'+term+' or from:'+term],signal));
    const rows=[];
    for(const id of ids){
      const m=JSON.parse(await run(bin,['show','--format=json','--body=false','--entire-thread=false','id:"'+id.replace(/"/g,'""')+'"'],signal)).flat(Infinity).find(x=>x?.id===id);
      if(m)rows.push({id,from:m.headers.From,subject:m.headers.Subject});
    }
    return {rows};
  }
  check(q.op==='read');
  const m=JSON.parse(await run(bin,['show','--format=json','--entire-thread=false','id:"'+q.id.replace(/"/g,'""')+'"'],signal)).flat(Infinity).find(x=>x?.id===q.id);
  const plain=parts=>parts.map(p=>p['content-disposition']==='attachment'?'':p['content-type']==='text/plain'?p.content:
    Array.isArray(p.content)&&p['content-type']?.startsWith('multipart/')?plain(p.content):'').find(Boolean);
  const body=plain(m.body);
  check(typeof body==='string');
  return {body,from:m.headers.From,subject:m.headers.Subject};
}
async function adapter(q,signal){
  if(q.client==='apple'&&platform==='darwin')return JSON.parse(await run('/usr/bin/osascript',
    ['-l','JavaScript',path.join(__dirname,'holon-mail.jxa')],signal,JSON.stringify(q)));
  if(platform==='win32'&&['outlook','graph'].includes(q.client))return windows(q,signal);
  if(q.client==='thunderbird')return tb.call(q,signal);
  if(q.client==='notmuch'&&platform==='linux')return notmuch(q,signal);
  throw Error('Client unavailable');
}
async function handoff(client,msg,signal){
  if(client==='mutt'||client==='neomutt'){
    check(platform==='linux'&&!!(process.env.DISPLAY||process.env.WAYLAND_DISPLAY));
    const bin=linuxBin(client),term=linuxBin('x-terminal-emulator');
    check(bin&&term&&msg.to.length&&/^[\x20-\x7e]*$/.test(msg.subject));
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-letter-'));
    const file=path.join(dir,'draft.eml');
    const headers=['to','cc','bcc'].filter(k=>msg[k].length).map(k=>k+': '+msg[k].join(', '));
    fs.writeFileSync(file,headers.join('\n')+'\nSubject: '+msg.subject+'\n\n'+msg.body,{flag:'wx',mode:0o600});
    // A real terminal verifies its own stdin before opening the composer.
    const child=require('node:child_process').spawn(term,['-e','/bin/sh','-c',
      'test -t 0 && test -t 1 || exit 1; exec "$1" -H "$2"','holon',bin,file],{stdio:'ignore',signal});
    setTimeout(()=>{try{fs.unlinkSync(file);fs.rmdirSync(dir);}catch{}},300000).unref();
    await new Promise((ok,no)=>{child.once('spawn',ok);child.once('error',no);});child.unref();
    return {status:'handoff'};
  }
  check(client==='default');
  const params=['cc','bcc','subject','body'].map(k=>[k,Array.isArray(msg[k])?msg[k].join(','):msg[k]])
    .filter(([,v])=>v).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  const url='mailto:'+msg.to.join(',')+(params?'?'+params:'');
  check(url.length<=1950);
  if(platform==='darwin')await run('/usr/bin/open',[url],signal);
  else if(platform==='win32')await run(path.join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',url],signal);
  else await run(linuxBin('xdg-open'),[url],signal);
  return {status:'handoff'};
}
async function sample(signal){
  const value=await require('./holon-body.cjs').sample({includeNetwork:false});
  try{
    if(platform==='darwin'){
      const stamp=(await run('/usr/bin/tmutil',['latestbackup','-t'],signal,'',2400)).match(/(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)/);
      if(stamp)value.backupHours=Math.floor((Date.now()-new Date(stamp[1]+'T'+stamp[2]+':'+stamp[3]+':'+stamp[4]))/3600000);
    }
    if(platform==='linux'){
      // Wrench inode_usage, restricted to fixed-inode Linux system volumes.
      const st=fs.statfsSync('/');
      if(st.type===0xef53&&st.files>0)value.inodes=Math.round(1000*(1-st.ffree/st.files))/10;
    }
    if(platform==='linux')value.audioService=await run('/usr/bin/systemctl',['--user','show','pipewire.service','--property=ActiveState','--value'],signal,'',2000);
    if(platform==='win32'){
      const status=await run(ps,['-NoProfile','-NonInteractive','-Command','(Get-Service -Name Audiosrv).Status.ToString()'],signal,'',2500);
      value.audioService=({Running:'active',Stopped:'inactive'})[status];
    }
  }catch{ /* a missing reading is unknown */ }
  const {system,volumes,busy,free,ram,available,pressure,battery,backupHours,audioService,inodes}=value;
  return {system,volumes:volumes.filter(v=>v.label==='System'),busy,free,ram,available,pressure,battery,backupHours,audioService,inodes};
}
function expire(map){
  for(const [k,v] of map)if(v.until<Date.now())map.delete(k);
  while(map.size>256)map.delete(map.keys().next().value);
}
async function execute(q,signal,call=adapter){
  check(q?.version===1&&/^[a-f0-9]{64}$/.test(q.scope)&&!signal.aborted);
  const {op,scope,client}=q;
  if(op==='inventory'||op==='operate')return require('./holon-actions.cjs').device(q,signal);
  if(op==='discover')return {clients:await discover(signal)};
  if(op==='sample')return sample(signal);
  if(op==='inbox')return require('./holon-inbox.cjs').inbox(q);
  if(op==='settings'){
    if(platform==='darwin')await run('/usr/bin/open',['x-apple.systempreferences:com.apple.settings.Storage'],signal);
    else if(platform==='win32')await run(path.join(system,'explorer.exe'),['ms-settings:storagesense'],signal);
    else {const binary=linuxBin('gnome-control-center');check(binary);await run(binary,['system'],signal);}
    return {status:'handoff'};
  }
  if(op==='setup'){
    if(platform==='darwin')await run('/usr/bin/open',['x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension'],signal);
    else if(platform==='win32')await run(path.join(system,'explorer.exe'),['ms-settings:emailandaccounts'],signal);
    else {const binary=linuxBin('gnome-control-center');check(binary);await run(binary,['online-accounts'],signal);}
    return {status:'handoff'};
  }
  expire(accounts);expire(messages);
  const base={client,op};
  if(op==='accounts'){
    const r=await call(base,signal);
    for(const [ref,b] of accounts)if(b.scope===scope&&b.client===client)accounts.delete(ref);
    return {accounts:r.accounts.slice(0,32).map(a=>{
      check(typeof a.id==='string'&&a.id&&a.address);
      const ref=hash([scope,client,a.id,a.address]);
      const account={id:a.id,address:a.address,scope,client,until:Date.now()+900000};
      accounts.set(ref,account);
      return {ref,label:clean(a.address,150)};
    })};
  }
  if(op==='compose'&&['default','mutt','neomutt'].includes(client)){
    check(Number.isFinite(q.expires)&&q.expires>Date.now());
    return handoff(client,draft(q.draft),signal);
  }
  const entry=accounts.get(q.account);
  check(entry?.scope===scope&&entry.client===client);
  base.account=entry.id;
  if(client==='thunderbird')base.expectedAddress=entry.address;
  if(op==='search'){
    check(typeof q.query==='string'&&q.query.length<=100&&!/[\x00-\x1f]/.test(q.query));
    const data=await call({...base,query:q.query},signal);
    return {rows:data.rows.slice(0,12).map(m=>{
      const ref=uuid();
      messages.set(ref,{scope,client,account:q.account,id:m.id,until:Date.now()+300000});
      return {ref,subject:clean(m.subject,240),from:clean(m.from,160)};
    })};
  }
  if(op==='read'){
    const row=messages.get(q.ref);
    check(row?.scope===scope&&row.client===client&&row.account===q.account);
    const r=await call({...base,id:row.id},signal);
    return {message:{from:clean(r.from,160),subject:clean(r.subject,240),body:clean(r.body,4000)}};
  }
  check(op==='compose'||(client==='thunderbird'&&['save','send'].includes(op)));
  if(q.reply){
    const row=messages.get(q.reply);
    check(row?.scope===scope&&row.client===client&&row.account===q.account);
    if(client==='thunderbird')base.replyToId=row.id;
  }
  const msg=draft(q.draft);
  check(Number.isFinite(q.expires)&&q.expires>Date.now());
  if(op==='send')check(msg.to.length&&msg.subject.trim()&&msg.body.trim());
  return call({...base,...msg,expires:Math.min(q.expires||0,Date.now()+15000)},signal);
}
module.exports={execute,draft,hash,sample,discover};
