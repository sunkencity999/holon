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
// Check the actual addresses used for the TLS connection. Public image
// inspection also works on installations without the optional web reader.
const blocked=new (require('node:net').BlockList)();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
    ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],
    ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(ip,bits);
function publicAddress({family,address}){
  if(family===4)return !blocked.check(address);
  return family===6&&/^[23][0-9a-f]{3}:/i.test(address)&&!/^2001:(?:0{0,4}:|0?db8:)|^2002:/i.test(address);
}
function lookup(host,opts,cb){
  dns.lookup(host,{all:true},(err,ips)=>{
    if(err)return cb(err);
    if(!ips.length||!ips.every(publicAddress))return cb(Error('Unavailable'));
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
      // Robots rules are globs, not prefixes: '*' matches any run of characters.
      if(applies&&key==='disallow'&&value){
        const pattern=decodeURIComponent(value).replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');
        if(new RegExp('^'+pattern+'$').test(path))return false;
      }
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

// A feed is read as text. Tags are dropped and the few entities a feed uses
// are read, twice over: a description is usually HTML written inside XML.
const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
function plain(raw){
  let s=String(raw||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1');
  for(let i=0;i<2;i++)s=s.replace(/<[^>]*>/g,' ').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi,(all,n)=>{
    try{
      if(n[0]==='#')return String.fromCodePoint(/^#x/i.test(n)?parseInt(n.slice(2),16):Number(n.slice(1)));
    }catch{return all;}
    return named[n.toLowerCase()]??all;
  });
  return s.replace(/\s+/g,' ').trim();
}
function tag(block,names){
  for(const name of names){
    const m=new RegExp('<'+name+'\\b[^>]*>([\\s\\S]*?)</'+name+'\\s*>','i').exec(block);
    if(m&&plain(m[1]))return plain(m[1]);
  }
  return '';
}
function blocks(xml){
  const out=[],re=/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  while(out.length<10&&(m=re.exec(xml)))out.push(m[2]);
  return out;
}
// An address a feed names is shown as a link a person may open. HTTPS, a
// public name, and nothing a browser would read as a login or a script.
function linked(raw){
  const value=plain(raw);
  if(value.length>512||!/^https:\/\/[^\s<>"'`\\]+$/i.test(value))return '';
  try{
    const u=new URL(value);
    if(u.username||u.password||u.port||!domain.test(u.hostname)||/\.(?:local|internal|localhost|lan|home|arpa)$/i.test(u.hostname))return '';
    return u.href;
  }catch{return '';}
}
function source(key){
  if(typeof key!=='string'||key.length>600)throw Error();
  if(key==='hn')return 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=10';
  if(/^yt:UC[\w-]{22}$/.test(key))return 'https://www.youtube.com/feeds/videos.xml?channel_id='+key.slice(3);
  if(key.startsWith('rss:')){
    // Allow public feed selectors without accepting tokens or private query links.
    const url=key.slice(4),split=url.indexOf('?'),suffix=split<0?'':url.slice(split);
    if(url.length>512)throw Error();
    if(suffix&&!/^\?(?:format=(?:rss|atom|xml)|feed=(?:rss2?|atom))$/i.test(suffix))throw Error();
    return pageURL(url.slice(0,url.length-suffix.length))+suffix;
  }
  if(key.length>128)throw Error();
  if(/^#[a-z0-9_]{1,50}$/i.test(key))return 'https://mastodon.social/api/v1/timelines/tag/'+key.slice(1)+'?limit=10';
  if(key.startsWith('@')&&domain.test(key.slice(1)))
    return 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=10&actor='+key.slice(1);
  throw Error();
}
async function feed(key,get=read){
  const address=source(key);
  if(key==='hn'){
    const r=await get(address);
    if(r.code!==200||r.mime!=='application/json')throw Error();
    const hits=JSON.parse(r.body).hits;
    if(!Array.isArray(hits))throw Error();
    return hits.slice(0,10).filter(h=>/^\d{1,12}$/.test(String(h?.objectID))&&typeof h.title==='string'&&h.title.trim()).map(h=>{
      const site=linked(h.url);
      return {by:'Hacker News',url:'https://news.ycombinator.com/item?id='+h.objectID,
        text:(plain(h.title)+(site?' · '+new URL(site).hostname:'')).slice(0,900),date:String(h.created_at||'').slice(0,40)};
    });
  }
  if(key.startsWith('yt:')||key.startsWith('rss:')){
    const video=key.startsWith('yt:');
    if(!video){
      const robots=await get(new URL('/robots.txt',address).href);
      if(![404,410].includes(robots.code)&&(robots.code!==200||!allowed(robots.body,address)))throw Error();
    }
    const r=await get(address);
    if(r.code!==200||!/xml|rss|atom/.test(r.mime||''))throw Error();
    const host=new URL(address).hostname,posts=[];
    for(const block of blocks(r.body)){
      const title=tag(block,['title']),date=tag(block,['pubDate','published','updated','dc:date']).slice(0,40);
      if(video){
        const id=tag(block,['yt:videoId']);
        if(/^[\w-]{11}$/.test(id)&&title)posts.push({by:(tag(block,['name'])||'YouTube').slice(0,128),
          url:'https://www.youtube.com/watch?v='+id,text:title.slice(0,900),date});
        continue;
      }
      const links=[...block.matchAll(/<link\b([^>]*)>/gi)].map(m=>m[1]);
      const atom=links.find(a=>/\bhref\s*=/.test(a)&&(!/\brel\s*=/.test(a)||/\brel\s*=\s*["']alternate["']/.test(a)));
      const url=linked(atom?(/\bhref\s*=\s*["']([^"']+)["']/.exec(atom)||[])[1]:tag(block,['link']));
      const body=tag(block,['description','summary','content','content:encoded']);
      if(url&&title)posts.push({by:host,url,text:(title+(body&&body!==title?'\n'+body:'')).slice(0,900),date});
    }
    return posts;
  }
  const r=await get(address);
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
// One page, kept to read without the network. The same reader as a page
// watch: public, static, no sign-in, nothing run.
async function keep(url,signal,get=read){
  const address=pageURL(url);
  const links=new Set();
  const text=(await page(address,signal,async (target,abort)=>{
    const doc=await get(target,abort);
    if(target===address&&doc.mime==='text/html'){
      const href=/<a\s[^>]{0,512}?\bhref\s*=\s*["']([^"'<>\s]{1,512})["']/gi;
      let m;
      while(links.size<24 && (m=href.exec(doc.body))){
        try{
          const u=pageURL(new URL(m[1],address).href);
          if(u!==address)links.add(u);
        }catch{} // local anchors, parameterised or unsafe URLs
      }
    }
    return doc;
  })).replace(/[ \t\r\f\v\u00a0]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,48000);
  if(!text||text.includes('\uFFFD'))throw Error();
  return links.size ? {url:address,text,links:[...links]} : {url:address,text};
}
module.exports={domain,lookup,publicAddress,pageURL,allowed,page,watch,compare,summary,feed,source,keep,plain};
