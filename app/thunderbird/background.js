'use strict';
// No external messages, remote content or persistent cache. Holon requests a
// single selected account and identity, never a global search.
const tb=messenger;
let port;
const pending=new Map(),running=new Map();
function same(details,q) {
  return details.identityId===q.identity && details.isPlainText &&
    ['to','cc','bcc'].every(key=>JSON.stringify(details[key]||[])===JSON.stringify(q[key])) &&
    !details.newsgroups?.length&&!details.followupTo?.length&&!details.replyTo?.length &&
    details.subject===q.subject && details.plainTextBody.replace(/\r\n/g,'\n').replace(/\n$/,'')===q.body.replace(/\n$/,'');
}
async function valid(tab,details,q){
  return same(details,q) && !(await tb.compose.listAttachments(tab.id)).length;
}
tb.compose.onBeforeSend.addListener(async (tab,details)=>{
  const q=pending.get(tab.id);
  if(!q)return;
  try {
    if(await valid(tab,details,q)&&port&&running.has(q.requestId)&&!q.cancelled&&Date.now()<q.expires)return;
  } catch { /* a failed check is a refusal */ }
  return {cancel:true};
});
async function handle(q){
  const accounts=await tb.accounts.list(false);
  const identities=accounts.flatMap(a=>(a.identities||[]).map(i=>({id:JSON.stringify([a.id,i.id]),address:i.email})));
  if(q.op==='accounts')return {accounts:identities};
  const sender=identities.find(x=>x.id===q.account);
  if(!sender||sender.address!==q.expectedAddress||q.cancelled||!port)throw Error('Choose an account again');
  const [accountId,identityId]=JSON.parse(q.account);
  async function inbox(){
    const folders=await tb.folders.query({accountId,specialUse:['inbox']});
    if(folders.length!==1)throw Error('Inbox unavailable');
    return folders[0].id;
  }
  if(['compose','save','send'].includes(q.op)){
    if(q.replyToId){
      const m=await tb.messages.get(Number(q.replyToId));
      if(m.folder?.id!==await inbox()||q.to.length!==1||q.cc.length||q.bcc.length)throw Error('Reply unavailable');
    }
    if(!(q.expires>Date.now()))throw Error('Expired');
    const details={identityId,isPlainText:true,to:q.to,cc:q.cc,bcc:q.bcc,subject:q.subject,plainTextBody:q.body};
    if(q.cancelled||!port)throw Error('Stopped');
    const tab=q.replyToId?await tb.compose.beginReply(Number(q.replyToId),'replyToSender',details):await tb.compose.beginNew(details);
    if(q.op==='compose')return {status:'handoff'};
    const request=Object.assign(q,{identity:identityId});
    if(!await valid(tab,await tb.compose.getComposeDetails(tab.id),request)||!port||q.cancelled||Date.now()>=q.expires)
      return {status:'changed'};
    if(q.op==='save'){
      const receipt=await tb.compose.saveMessage(tab.id,{mode:'draft'});
      return {status:receipt.mode==='draft'&&receipt.messages?.length===1?'saved':'unknown'};
    }
    pending.set(tab.id,request);
    try {
      const receipt=await tb.compose.sendMessage(tab.id,{mode:'sendNow'});
      return {status:receipt.mode==='sendNow'&&receipt.headerMessageId?'sent':'unknown'};
    } finally { pending.delete(tab.id); }
  }
  const folderId=await inbox();
  if(q.op==='search'){
    let page=await tb.messages.list(folderId);
    const rows=[];
    for(let seen=0;page&&seen<75&&rows.length<12;){
      for(const m of page.messages){
        if(++seen>75||rows.length===12)break;
        if((m.author+' '+m.subject).toLowerCase().includes(q.query.toLowerCase()))
          rows.push({id:String(m.id),from:m.author,subject:m.subject.slice(0,240)});
      }
      if(!page.id||seen>=75||rows.length>=12||!page.messages.length)break;
      page=await tb.messages.continueList(page.id);
    }
    return {rows};
  }
  if(q.op!=='read')throw Error('Invalid request');
  const m=await tb.messages.get(Number(q.id));
  if(m.folder?.id!==folderId)throw Error('Moved');
  const part=await tb.messages.getFull(m.id,{decrypt:false});
  function plain(p) {
    if(p.name||p.contentDisposition==='attachment'||p.contentType==='message/rfc822')return '';
    return p.contentType==='text/plain'?p.body||'':(p.parts||[]).map(plain).find(Boolean)||'';
  }
  const body=plain(part);
  if(!body)throw Error('Plain text unavailable');
  return {body:body.slice(0,4000),from:m.author,subject:m.subject};
}
function connect(){
  if(port)return;
  const p=port=tb.runtime.connectNative('org.holon.mail');
  p.onDisconnect.addListener(()=>{if(p===port){port=null;for(const q of running.values())q.cancelled=true;}});
  p.onMessage.addListener(async ({id,q,cancel})=>{
    if(cancel){const active=running.get(cancel);if(active)active.cancelled=true;return;}
    q.requestId=id;
    running.set(id,q);
    let result;
    try{result=await handle(q);}catch{result={error:true};}
    running.delete(id);
    if(p===port)p.postMessage({id,result});
  });
}
tb.runtime.onStartup.addListener(connect);
tb.runtime.onInstalled.addListener(connect);
connect();
