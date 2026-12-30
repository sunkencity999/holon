'use strict';
// A reading list, not a browsing agent. Only the built-in feeds ever leave
// this process as web requests. Retrieval and model review are separate.
const {feeds,threads,instructions,format}=require('./holon-curiosity.json');
const digest=s=>require('node:crypto').createHash('sha256').update(s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()).digest('hex').slice(0,24);
const line=s=>String(s||'').slice(0,4000).replace(/<[^>]{0,600}>/g,' ').replace(/&(?:\w+|#\d+);/g,' ')
  .replace(/https?:\/\/\S+/gi,' ').replace(/\s+/g,' ').trim();
function records(source,data) {
  const rows=[], add=(thread,ref,title,detail,date,url)=>{
    const text=line(title).slice(0,190);
    if(text.length<6||!ref)return;
    rows.push({thread,source,text:(text+' '+line(detail)).trim().slice(0,430),date:String(date||'').slice(0,10),url});
  };
  if(source==='archive'){
    for(const r of data)if(Number.isSafeInteger(r.id)&&r.id>0)
      add(1,r.id,r.title?.rendered,r.excerpt?.rendered,r.date,'https://declassification.blogs.archives.gov/?p='+r.id);
  }else if(source==='corrections'){
    for(const r of data.message.items){
      const update=r['update-to']?.[0];
      if(/^10\.\d{4,9}\/[A-Za-z0-9._/:()-]+$/.test(r.DOI)&&update)
        add(1,r.DOI,r.title?.[0],'Crossref '+update.type+' notice for '+(update.DOI||''),r.created?.['date-time'],'https://doi.org/'+r.DOI);
    }
  }else if(source==='builds'){
    for(const r of data.hits)if(/^\d{1,16}$/.test(r.objectID))
      add(2,r.objectID,r.title,r.story_text,r.created_at,'https://news.ycombinator.com/item?id='+r.objectID);
  }else if(source==='papers'){
    for(const r of data)if(/^\d{4}\.\d{4,6}$/.test(r.paper?.id))
      add(3,r.paper.id,r.title,r.summary,r.publishedAt,'https://arxiv.org/abs/'+r.paper.id);
  }else{
    const repo=feeds[source].split('/repos/')[1].split('/releases')[0];
    for(const r of data)if(!r.draft && /^[A-Za-z0-9][\w.+-]{0,79}$/.test(r.tag_name))
      add(3,r.tag_name,repo+' '+r.tag_name+(r.prerelease?' preview':''),r.body,r.published_at,'https://github.com/'+repo+'/releases/tag/'+r.tag_name);
  }
  return rows;
}
async function fetchFeed(source,signal){
  const res=await fetch(feeds[source],{signal:AbortSignal.any([signal,AbortSignal.timeout(source==='corrections'?26000:10000)]),
    redirect:'error',headers:{'User-Agent':'Holon-Heartbeat',Accept:'application/json'}});
  if(!res.ok)throw Error();
  const chunks=[];let bytes=0;
  for await(const data of res.body){
    if((bytes+=data.length)>1000000)throw Error();
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// How long the reading's answer may be, the model's thinking included. The
// person's own limit for this connection governs, higher or lower. Without
// one it is an eighth of the model's window, between 4,096 and 16,384: a
// model that thinks before it answers spends some thousands of tokens first,
// and a fixed 4,096 left such a model nothing to answer with.
function budget(provider,usual){
  const own=parseInt(provider&&provider.max_tokens,10);
  if(own>0)return own;
  const size=parseInt(provider&&(provider.context_window||provider.context_size),10)||
    (provider&&provider.type==='ollama'?parseInt(usual,10):0)||0;
  return Math.min(16384,Math.max(4096,Math.floor(size/8)));
}
async function infer(input,signal){
  const model=require('./src/ollama'),provider=model.getActiveProvider();
  let usual=0;
  try{usual=require('./src/constants').MODEL_CTX;}catch{}
  // Some Qwen servers exhaust the entire answer budget before emitting JSON.
  // Constrain only this request. Never re-send a rejected reading automatically.
  const responseFormat=provider.type==='openai' && /qwen/i.test(provider.model) ? format : undefined;
  const r=await model.streamChat({holonTask:'reflection',messages:[{role:'system',content:instructions.join('\n')},{role:'user',content:input}],
    tools:[],think:false,responseFormat,maxTokens:budget(provider,usual),signal,onToken:()=>{}});
  if(r.truncated)throw Error('limit');
  return r.response;
}
const safe=(s,n)=>typeof s==='string' && s.trim().length>=4 && s.length<=n &&
  !/[\r\n<>]|https?:|www\.|[^\s]+@[^\s]+|\[redacted\]|sk-|github_pat_|gh[pousr]_|[A-Za-z0-9_+=/-]{36,}/i.test(s);
const terms=s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)?.filter(w=>!['this','that','from','have','with','your','will','then','there','what','about','these','when','their','than','they','been','were','would','into','some','more','could','only','which'].includes(w))||[]);
const matches=(a,b)=>[...terms(a)].filter(w=>b.has(w)).length;

// No mutable global history. An interrupted run cannot persist a partial
// comparison, and each successful source gets its own first-day baseline.
async function scan({previous={},at,notes='',body=[],signal,get=fetchFeed,judge=infer}) {
  const prior=previous.journal||[], seen=new Set(previous.seen||[]), baseline=new Set(previous.baseline||[]);
  const fresh=[], accepted=[], ids=new Set(), available=[];
  const watch=previous.watch||[], context=terms(notes+' '+watch.map(w=>w.topic).join(' '));
  const data=await Promise.all(Object.keys(feeds).map(async source=>{
    try{return records(source,await get(source,signal));}catch{return [];}
  }));
  if(signal.aborted)throw Error('cancelled');
  for(const rows of data){
    if(!rows.length)continue;
    const source=rows[0].source,first=!baseline.has(source);
    available.push(source);baseline.add(source);
    const candidates=[];
    for(const r of rows){
      const key=digest(r.text);
      if(seen.has(key)||ids.has(key))continue;
      ids.add(key);
      if(first)seen.add(key);else candidates.push({...r,key});
    }
    fresh.push(...candidates.sort((a,b)=>matches(b.text,context)-matches(a.text,context)).slice(0,source==='builds'?8:3));
  }
  const input={},sources={};
  function add(prefix,n,r){const id=prefix+n;sources[id]=r;const {url,key,...safeRow}=r;input[id]=safeRow;}
  fresh.forEach((r,i)=>add('P',i+1,r));
  let index=0;
  for(const row of notes.split('\n')){
    const match=/^(assistant|user|Memory): (.+)$/.exec(row);
    if(!match)continue;
    const text=match[2],key=digest(text);
    if(seen.has(key)||ids.has(key))continue;
    ids.add(key);add(match[1]==='assistant'?'A':'D',++index,{text,key,source:match[1]});
  }
  const interests=terms(Object.values(input).map(s=>s.text).join(' '));
  const known=[...watch,...prior.map(i=>({topic:i.quote,text:i.quote+' — '+i.change,at:i.at,url:i.url}))].reverse()
    .sort((a,b)=>matches(b.topic,interests)-matches(a.topic,interests)).slice(0,14);
  known.forEach((r,i)=>add('K',i+1,r));
  const base={...previous,at,available,baseline:[...baseline],seen:[...seen],reason:undefined};
  if(!index&&!fresh.length)return {...base,status:available.length?'quiet':'unavailable'};
  let answer;
  try{
    const raw=await judge(JSON.stringify({body,records:input}),signal);
    answer=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));
    if(!Array.isArray(answer?.items))throw Error();
  }catch(e){return {...base,status:'unavailable',reason:e.message==='limit'?'limit':'model'};}
  const journal=prior.slice(),subjects=watch.slice(),used=new Set();
  for(const r of answer.items.slice(0,8)){
    if(!r||!Number.isInteger(r.thread)||r.thread<1||r.thread>5)continue;
    const {thread,id,quote,change,why}=r;
    if(typeof id!=='string'||!/^[PAD]\d+$/.test(id)||used.has(id)||used.has(thread))continue;
    const src=sources[id],past=typeof r.prior==='string'&&/^K\d+$/.test(r.prior)&&sources[r.prior];
    if(!src||!safe(quote,180)||quote.length<12||!src.text.includes(quote)||!safe(change,320)||!safe(why,320))continue;
    if(thread===5?!id.startsWith('A'):thread===4?(!past||id.startsWith('A')):src.thread!==thread)continue;
    if(prior.some(p=>p.key===src.key||digest(p.quote)===digest(quote)||digest(p.change)===digest(change)))continue;
    const item={thread,at,quote,change,why,source:src.source,key:src.key,url:src.url,date:src.date};
    if(thread===4)item.before={at:past.at,text:past.text,url:past.url};
    accepted.push(item);used.add(id);used.add(thread);
    if(accepted.length===3)break;
  }
  for(const topic of (Array.isArray(answer.watch)?answer.watch:[]).slice(0,3)){
    if(!safe(topic,70)||subjects.some(s=>digest(s.topic)===digest(topic)))continue;
    const match=Object.entries(sources).find(([id,r])=>/^[DA]/.test(id)&&r.text.includes(topic));
    if(match)subjects.push({topic,text:match[1].text,at});
  }
  // Also remember lower-ranked headlines so an unchanged feed cannot
  // produce a second day's "news" from yesterday's overflow.
  for(const key of ids)seen.add(key);
  journal.push(...accepted);
  return {...base,watch:subjects,journal,seen:[...seen],status:accepted.length?'new':'quiet'};
}
function summary(s){
  if(!s)return null;
  return {threads,at:s.at,status:s.status,reason:s.reason,count:s.journal?.length||0,watch:s.watch?.length||0,
    feeds:Object.keys(feeds).length,available:s.available?.length||0,items:(s.journal||[]).slice(-12).reverse()};
}
module.exports={scan,summary,records,fetchFeed,budget};
