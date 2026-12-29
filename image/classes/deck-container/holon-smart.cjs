'use strict';
// Only the Settings controller can choose a catalog ID. Never send provider
// credentials, a URL, a path or a command from the client to a local runtime.
const fs=require('node:fs'),crypto=require('node:crypto');
const catalog=require('./holon-models.json');
const GiB=2**30;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const tag=m=>'hf.co/'+m.repo+':'+m.quant;
function size(m){return m.bytes+m.overheadMiB*1048576;}
function fits(m,h,installed=false){
  return h.ram>=size(m)+Math.max(3*GiB,h.ram*.25) &&
    h.available>=size(m)+GiB && h.disk>=(installed?0:m.bytes)+2*GiB;
}

async function hardware(){
  const bridge=require('./src/host-bridge');
  let h;
  if(bridge.connected()){
    h=JSON.parse(await bridge.holonHealth(AbortSignal.timeout(4800)));
  }else if(!require('./src/platform').inContainer()&&!/microsoft/i.test(require('node:os').release())){
    h=await require('./holon-body.cjs').sample();
  }
  if(!h?.ram||!h.volumes?.length)return null;
  // macOS free pages omit reclaimable memory. Use the host pressure sample.
  const available=h.available?h.free:h.pressure!=null?h.ram*h.pressure/100:h.free;
  const disk=(h.volumes.find(v=>v.label==='Home')||h.volumes[0]).free;
  return {ram:h.ram,available:Math.floor(available),disk};
}

// Save one separate slot. Never flatten the original credentials into the
// candidate. Compare the provider again after the asynchronous readiness test.
function store(file){
  function read(){
    if(!fs.existsSync(file))return {};
    const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error();
    return data;
  }
  return {
    current:()=>JSON.stringify(read()._provider||{}),
    selected:()=>{
      const p=read()._provider;
      return p?.active==='holon_local'?p.holon_local?.catalog_id:null;
    },
    update(expected,provider){
      const data=read();
      if(JSON.stringify(data._provider||{})!==expected)throw Error();
      let p=data._provider||{active:'ollama'};
      if(p.type&&!p.active){
        const {type,...config}=p;
        p={active:type,[type]:config};
      }
      const previous=p.active==='holon_local'?p.holon_local.previous:p.active;
      if(provider){
        data._provider={...p,active:'holon_local',holon_local:{...provider,previous}};
      }else{
        if(p.active!=='holon_local'||!previous)throw Error();
        delete p.holon_local;
        data._provider={...p,active:previous};
      }
      const temp=file+'.'+crypto.randomUUID();
      try {
        fs.writeFileSync(temp,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});
        fs.renameSync(temp,file);
      } finally {fs.rmSync(temp,{force:true});}
      try{require('./src/context-window').refresh({force:true,timeoutMs:4000}).catch(()=>{});}catch{}
    }
  };
}

async function http(base,path,body,timeout=4500,onStatus){
  const res=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(timeout),
    ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!res.ok){await res.body?.cancel();throw Error();}
  // Ollama sends one JSON object per line for a potentially hours-long pull.
  // Bound each update separately and keep only the last one.
  if(onStatus){
    const decoder=new TextDecoder();
    let pending='',last;
    const accept=line=>{
      if(!line.trim())return;
      last=JSON.parse(line);
      if(last.error)throw Error();
      onStatus(last);
    };
    for await(const buf of res.body){
      pending+=decoder.decode(buf,{stream:true});
      if(pending.length>1048576)throw Error();
      const lines=pending.split('\n');
      pending=lines.pop();
      for(const line of lines)accept(line);
    }
    accept(pending+decoder.decode());
    return last;
  }
  const chunks=[];let n=0;
  for await(const buf of res.body){
    if((n+=buf.length)>2*1024*1024)throw Error();
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function service(base,lms,send=http){
  const call=(...args)=>send(base,...args);
  return {
    base,name:lms?'LM Studio':'Ollama',
    async installed(){
      const {models}=await call(lms?'/api/v1/models':'/api/tags');
      if(!Array.isArray(models))throw Error();
      const found={};
      for(const m of catalog){
        if(lms){
          const key=m.repo.split('/')[1].replace(/-GGUF$/i,'').toLowerCase();
          const matches=models.filter(e=>e.type==='llm'&&e.format==='gguf'&&
            e.key?.split('/').pop().toLowerCase()===key&&e.quantization?.name===m.quant&&e.size_bytes===m.bytes);
          if(matches.length===1&&models.filter(e=>e.key===matches[0].key).length===1)
            found[m.id]=matches[0].key;
        }else{
          const exact=models.find(e=>e.name?.toLowerCase()===tag(m).toLowerCase());
          if(exact)found[m.id]=exact.name;
        }
      }
      return found;
    },
    async download(m,progress){
      if(!lms){
        const result=await call('/api/pull',{model:tag(m),stream:true},6*3600000,part=>{
          if(part.total===m.bytes&&part.completed>0&&part.completed<=m.bytes)progress(part.completed);
        });
        if(result.status!=='success')throw Error();
        return;
      }
      let job=await call('/api/v1/models/download',{model:'https://huggingface.co/'+m.repo,quantization:m.quant},30000);
      const id=job.job_id;
      const end=Date.now()+6*3600000;
      while(job.status==='downloading'&&Date.now()<end){
        if(!/^[\w-]{1,128}$/.test(id||''))throw Error();
        progress(Number(job.downloaded_bytes)||0);
        await pause(3000);
        job=await call('/api/v1/models/download/status/'+id);
      }
      if(!['completed','already_downloaded'].includes(job.status))throw Error();
    },
    async probe(m,model){
      if(lms){
        const load=await call('/api/v1/models/load',{model,context_length:m.context},180000);
        if(!load.instance_id)throw Error();
        model=load.instance_id;
      }
      const messages=[{role:'user',content:'Reply with only the word READY.'}];
      // Exercise the same OpenAI-compatible endpoint that PRE will use.
      const data=await call('/v1/chat/completions',
        {model,messages,stream:false,max_tokens:256,temperature:0},120000);
      const text=data.choices?.[0]?.message?.content;
      if(typeof text!=='string'||!/^ready[.!]?$/i.test(text.trim()))throw Error();
      return {base_url:base+'/v1',model,api_key:'',max_tokens:Math.min(4096,m.context/4),context_window:m.context,catalog_id:m.id};
    }
  };
}

function controller({services,hardware,provider}){
  let job=null,locked=false;
  async function request({op,id,runtime},busy=()=>false){
    if(!['scan','pull','switch','restore'].includes(op))return {error:'Unknown action.'};
    if(op==='scan'&&job?.active)return {...job};
    if(locked)return {error:'A model check is in progress.'};
    locked=true;
    try{
      if(op==='restore'){
        if(busy())return {error:'Finish the active task first.'};
        provider.update(provider.current(),null);
        return {message:'Previous connection restored.'};
      }
      const before=op==='switch'?provider.current():null;
      const h=await hardware().catch(()=>null);
      if(!h)return {selected:provider.selected(),error:'Connect the Holon desktop helper to check this computer’s memory and storage.'};
      const options=await Promise.all(services.map(async s=>{
        try{return {s,models:await s.installed()};}catch{return null;}
      }));
      const picked=options.find(o=>o&&(!runtime||o.s.name===runtime));
      const models=picked?.models||{};
      const choices=catalog.filter(m=>fits(m,h,!!models[m.id])).reverse()
        .map(m=>({...m,need:size(m),installed:!!models[m.id]}));
      const selected=provider.selected();
      if(op==='scan')return {host:h,runtime:picked?.s.name,choices,selected,
        message:job?.message,error:job?.error};
      const m=choices.find(v=>v.id===id);
      if(!runtime||!picked||!m)return {error:'Capacity or service changed. Check this computer again.'};
      if(job?.active)return {error:'A download is in progress.'};
      const {s}=picked;
      if(op==='pull'){
        if(m.installed)return {message:'Already installed.'};
        const current=job={active:true,id,name:m.name,total:m.bytes,done:0,runtime};
        s.download(m,n=>{current.done=n;}).then(async()=>{
          if(!(await s.installed())[id])throw Error();
          current.message='Installed. Test the model before switching.';
        }).catch(()=>{current.error='Could not verify the download. Check the model and its quantization in '+runtime+'.';})
          .finally(()=>{current.active=false;});
        return {...current};
      }
      if(!m.installed||busy())return {error:'Finish active tasks and check the downloaded model first.'};
      const candidate=await s.probe(m,models[id]);
      if(busy())return {error:'A task started. Your connection is unchanged.'};
      provider.update(before,candidate);
      job=null;
      return {message:'Test passed. New turns will use '+m.name+'.'};
    }catch{
      return {error:'The test or connection update failed. Your selection is unchanged.'};
    }finally{locked=false;}
  }
  return request;
}

let live;
module.exports={catalog,controller,service,store,fits,request:(msg,busy)=>{
  if(!live){
    const host=process.env.HOLON_BODY?.includes('net=bridge')?'host.docker.internal':'127.0.0.1';
    live=controller({provider:store(require('./src/constants').CONNECTIONS_FILE),hardware,
      services:[service('http://'+host+':1234',true),service('http://'+host+':11434',false)]});
  }
  return live(msg,busy);
}};
