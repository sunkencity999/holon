'use strict';
// Read the same JSONL dialogue PRE keeps. Never materialize the whole archive
// in PRE's session cache or replay tools, images, approvals or model reasoning.
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
const filler=new Set('what when who which where why how this that the and are was our have from about talked discuss discussed conversation chat memory remember tell you could please yesterday today did last'.split(' '));
const words=text=>[...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[])].filter(w=>!filler.has(w)).slice(0,12);
function shortlist(terms,limit){
  const rows=[];
  return {
    add(text,source,date){
      const lower=text.toLowerCase(), hits=terms.filter(w=>lower.includes(w));
      const score=hits.length;
      if(!score&&terms.length)return;
      const i=Math.max(0,(score?lower.indexOf(hits[0]):0)-130);
      rows.push({score,date,source,text:text.slice(i,i+520)});
      rows.sort((a,b)=>b.score-a.score||b.date-a.date);
      if(rows.length>limit)rows.pop();
    },
    items:()=>rows.map(({source,text})=>({source,text}))
  };
}
async function recall(question,session,signal,dir=require('./src/constants').SESSIONS_DIR,memories=()=>require('./src/memory').listForAPI()){
  const terms=words(question),chat=shortlist(terms,4),memory=shortlist(terms,3);
  const active=[],until=Date.now()+2500;
  const personal=/\b(my|our|we|remember|discussed|memory|conversation|chat|earlier|yesterday|previous)\b/i.test(question);
  if(terms.length||personal)for(const m of memories()){
    memory.add([m.name,m.description,m.body].filter(Boolean).join(' '),'memory',Date.parse(m.modified)||0);
  }
  const files=(await fs.promises.readdir(dir,{withFileTypes:true})).filter(f=>f.isFile()&&f.name.endsWith('.jsonl'));
  const id=f=>f.name.slice(0,-6).replace(/^([^:]+?)--(?=[^:]+$)/,'$1:');
  files.sort((a,b)=>Number(id(b)===session)-Number(id(a)===session));
  let partial=false;
  for(const file of files){
    const current=id(file)===session;
    if(!current&&!terms.length&&!personal)continue;
    if(Date.now()>until||signal.aborted){partial=true;break;}
    const input=fs.createReadStream(path.join(dir,file.name),{encoding:'utf8'});
    let previous='';
    try{
      for await(const line of readline.createInterface({input,crlfDelay:Infinity})){
        if(signal.aborted||Date.now()>until){partial=true;break;}
        let m;
        try{m=JSON.parse(line);}catch{continue;}
        if(!['user','assistant'].includes(m.role)||m.tool_calls?.length||typeof m.content!=='string'||!m.content.trim())continue;
        const text=m.role+': '+m.content.trim();
        if(current){active.push(text.slice(0,520));if(active.length>6)active.shift();}
        if(m.role==='user')previous=text.slice(0,160);
        if(terms.length||personal)chat.add(m.role==='assistant'&&previous?previous+' '+text:text,
          current?'active chat':'chat',Number(m.ts)||Date.parse(m.timestamp)||0);
      }
    }catch{partial=true;}finally{input.destroy();}
  }
  return JSON.stringify({active,matches:chat.items(),memory:memory.items(),partial});
}
module.exports={recall};
