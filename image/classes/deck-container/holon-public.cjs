'use strict';
// Public, anonymous reads only. The foreground reader can be configured for
// LAN access. Never inherit that policy, a browser profile or a proxy here.
const dns=require('node:dns'),https=require('node:https');
const siphon=()=>require('stealth-siphon');
const domain=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
function pageURL(raw){
  if(typeof raw!=='string'||raw.length>512||!/^https:\/\/[a-z0-9.-]+(?:\/[^?#\s\\]*)?$/i.test(raw))throw Error();
  const u=new URL(raw);
  if(!domain.test(u.hostname)||/\.(?:local|internal|localhost|lan|home|arpa)$/i.test(u.hostname))throw Error();
  return u.href;
}
function lookup(host,opts,cb){
  dns.lookup(host,{all:true},(err,ips)=>{
    if(err)return cb(err);
    if(!ips.length||ips.some(ip=>siphon().safety.isPrivateIP(ip.address)||
        (ip.family===6&&(!/^[23][0-9a-f]{3}:/i.test(ip.address)||/^200[12]:(?:0*:|:)|^2002:/i.test(ip.address)))))return cb(Error('Unavailable'));
    if(opts.all)cb(null,ips);else cb(null,ips[0].address,ips[0].family);
  });
}
function read(url,signal){
  return new Promise((resolve,reject)=>{
    const req=https.get(url,{agent:false,lookup,signal,headers:{'User-Agent':'Holon/1.0','Accept-Encoding':'identity'}},res=>{
      const chunks=[];let size=0;
      res.on('error',reject);
      res.on('data',b=>{
        if((size+=b.length)>750000)res.destroy(Error('Response too large'));
        else chunks.push(b);
      });
      res.on('end',()=>resolve({code:res.statusCode,mime:String(res.headers['content-type']||'').split(';')[0].trim().toLowerCase(),
        body:Buffer.concat(chunks).toString('utf8')}));
    });
    const timer=setTimeout(()=>req.destroy(Error('Timeout')),6500);
    req.once('close',()=>clearTimeout(timer)).on('error',reject);
  });
}
// Conservative robots policy. Honor restrictions for both * and Holon,
// even when a narrower Allow would be possible. Never follow redirects.
function allowed(text,url){
  let applies=false,rules=false;
  const path=decodeURIComponent(new URL(url).pathname);
  for(const line of text.split('\n')){
    const m=/^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line);
    if(!m)continue;
    const key=m[1].toLowerCase(),value=m[2].trim();
    if(key==='user-agent'){
      if(rules)applies=false;
      applies=applies||['*','holon'].includes(value.toLowerCase());rules=false;
    }else if(['allow','disallow'].includes(key)){
      rules=true;
      if(applies&&key==='disallow'&&value&&path.startsWith(decodeURIComponent(value.split('*')[0].replace(/\$$/,''))))return false;
    }
  }
  return true;
}
async function page(url,signal,get=read){
  const target=pageURL(url);
  const robots=await get(new URL('/robots.txt',target).href,signal);
  if(![404,410].includes(robots.code)&&(robots.code!==200||!allowed(robots.body,target)))throw Error();
  const r=await get(target,signal);
  if(r.code!==200)throw Error();
  if(r.mime==='text/plain')return r.body;
  if(r.mime!=='text/html'||siphon().looksLikeJsShell(r.body))throw Error();
  const main=siphon().htmlToText(r.body,{selector:'main'}).trim();
  return main||siphon().htmlToText(r.body);
}
function watch(input,list){
  const url=pageURL(input.url),topic=String(input.topic||'').trim();
  if(topic.length>64||list.length>=6||list.some(w=>w.url===url&&w.topic===topic))throw Error();
  return {id:require('node:crypto').randomBytes(16).toString('hex'),url,topic};
}
function compare(w,body,at){
  const clean=body.replace(/\s+/g,' ').trim().slice(0,32000);
  if(!clean||clean.includes('\uFFFD'))throw Error();
  const text=w.topic?clean.split(/(?<=[.!?]) /).filter(s=>s.toLowerCase().includes(w.topic.toLowerCase())).join(' '):clean;
  const next={...w,at,ok:true,text};
  if(w.text!==undefined&&w.text!==text){
    let i=0;
    while(i<Math.min(text.length,w.text.length)&&w.text[i]===text[i])i++;
    const start=Math.max(0,i-64);
    const clip=s=>(start?'…':'')+s.slice(start,start+220)+(s.length>start+220?'…':'');
    next.change={at,before:clip(w.text),after:clip(text)};
  }
  return next;
}
function summary(list){
  return list.map(({text,...w})=>({...w,ready:text!==undefined,matched:!!text}));
}

function source(key){
  if(typeof key!=='string'||key.length>128)throw Error();
  if(/^#[a-z0-9_]{1,50}$/i.test(key))return 'https://mastodon.social/api/v1/timelines/tag/'+key.slice(1)+'?limit=10';
  if(key.startsWith('@')&&domain.test(key.slice(1)))
    return 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=10&actor='+key.slice(1);
  throw Error();
}
async function feed(key,get=read){
  const r=await get(source(key));
  if(r.code!==200||r.mime!=='application/json')throw Error();
  const data=JSON.parse(r.body),blue=key.startsWith('@');
  const entries=blue?data.feed:data;
  if(!Array.isArray(entries))throw Error();
  const posts=[];
  for(const row of entries.slice(0,10)){
    if(blue){
      const p=row?.post,handle=p?.author?.handle,id=p?.uri?.split('/').pop();
      if(!handle||!domain.test(handle)||!id||!/^[a-z0-9_-]{1,64}$/i.test(id)||!p.record?.text||p.labels?.length||p.author.labels?.length)continue;
      posts.push({by:'@'+handle,url:'https://bsky.app/profile/'+handle+'/post/'+id,text:String(p.record.text).slice(0,900),date:p.record.createdAt});
    }else{
      if(row?.visibility!=='public'||row.sensitive||row.spoiler_text||row.reblog||!/^\d{1,30}$/.test(row.id))continue;
      const text=siphon().htmlToText(String(row.content||'').slice(0,12000)).trim().slice(0,900);
      if(text)posts.push({by:'@'+String(row.account?.acct||'').slice(0,128),url:'https://mastodon.social/web/statuses/'+row.id,text,date:row.created_at});
    }
  }
  return posts.map(p=>({...p,date:String(p.date||'').slice(0,40)}));
}
module.exports={pageURL,allowed,page,watch,compare,summary,feed,source};
