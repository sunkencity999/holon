'use strict';
// Wrench is a library here. No CLI, database, model, inventory, notification
// channel or scheduler. The existing authenticated helper samples the host.
const crypto=require('node:crypto'), fs=require('node:fs'), path=require('node:path');
const file=path.join(__dirname,'wrench-trend.py');
const revision='940a4ec3a9f480273ae82d40576ff203fc483296';
const digest='bf3bf3a4c810ab8f6e72412df74c4533045998cc59c0ab334f1724f30a4a0ffe';
const HOUR=3600000;
function intact(){
  try{return crypto.createHash('sha256').update(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')).digest('hex')===digest;}
  catch{return false;}
}
async function forecast(samples,signal){
  if(!intact())throw Error('Unverified forecast component');
  if(samples.length<8)return null;
  const input=samples.map(s=>[s.at/1000,s.disk]);
  const run=(exe,args=[])=>new Promise((resolve,reject)=>{
    const child=require('node:child_process').execFile(exe,[...args,'-I','-S',file],
      {timeout:3200,maxBuffer:8192,windowsHide:true,signal},(err,out)=>{
        if(err)return reject(err);
        try{resolve(JSON.parse(out));}catch(e){reject(e);}
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(input));
  });
  if(process.platform==='win32'){
    // Native Windows also accepts the Python launcher during setup.
    try{return await run('py.exe',['-3']);}
    catch(e){if(e.code!=='ENOENT')throw e;}
    return run('python.exe');
  }
  return run('python3');
}
function numeric(x,min,max){return Number.isFinite(x)&&x>=min&&x<=max?x:null;}
function sample(raw,at){
  if(!['Windows','macOS','Linux'].includes(raw?.system))throw Error('Host unavailable');
  const v=raw.volumes?.find(x=>x.label==='System');
  const total=numeric(v?.total,1,1e19),free=total?numeric(v?.free,0,total):null;
  const memory=raw.pressure??(raw.available&&raw.ram>0?Math.round(100*raw.free/raw.ram):null);
  return {at,source:raw.system,cpu:numeric(raw.busy,0,100),available:numeric(memory,0,100),
    disk:total&&free!==null?Math.round(10000*(1-free/total))/100:null,
    freeGiB:free===null?null:Math.round(free/107374182.4)/10,capacity:total,
    battery:numeric(raw.battery?.[0],0,100),charging:raw.battery?raw.battery[1]===false:null,
    ...(raw.system==='macOS'?{backupHours:numeric(raw.backupHours,0,1e7)}:{}),
    ...(raw.system==='Linux'?{inodes:numeric(raw.inodes,0,100)}:{}),
    ...(['Linux','Windows'].includes(raw.system)?{audioService:['active','inactive','failed'].includes(raw.audioService)?raw.audioService:null}:{})};
}
function warnings(s,trend){
  const issues=[];
  if(s.disk>=95)issues.push('Critical storage · Back up work and review large downloads.');
  else if(s.disk>=90)issues.push('Low space · Review large files on this host.');
  else if(trend?.eta!=null&&trend.eta<=7)issues.push('Storage forecast · At this rate the system disk may reach 95% within a week.');
  if(s.available!==null&&s.available<5)issues.push('Memory pressure · Review active workloads.');
  if(s.inodes>=95)issues.push('File capacity · Review directories with many small files.');
  if(s.backupHours>168)issues.push('Backup · Verify the last successful Time Machine run.');
  if(s.audioService==='failed')issues.push('Audio service · Check the host audio service.');
  return issues;
}
async function observe(raw,prior=[],at=Date.now(),signal){
  const now=sample(raw,at);
  const rows=prior.filter(s=>s.source===now.source&&s.capacity===now.capacity&&s.at<=at&&at-s.at<168*HOUR);
  const last=rows.at(-1);
  const history=last&&at-last.at<HOUR*0.9?rows:rows.slice(-167).concat(now);
  const points=rows.filter(s=>s.disk!==null&&at-s.at>=HOUR*.9);
  if(now.disk!==null)points.push(now);
  let trend=null, reason='Insufficient baseline · 8 samples over at least 6 hours required.';
  try{
    trend=await forecast(points,signal);
    if(trend)reason=trend.confidence==='high'?'Projection to 95% usage, assuming the same growth rate.':'Uncertain trend. No projection.';
  }catch{reason='Forecast component unavailable. Current measurements only.';}
  const issues=warnings(now,trend);
  const missing=Object.keys(now).filter(k=>now[k]===null);
  return {history,report:{now,trend,reason,issues,missing,revision,
    comparison:last?{since:last.at,freeDeltaGiB:now.freeGiB===null||last.freeGiB===null?null:
      Math.round((now.freeGiB-last.freeGiB)*10)/10}:null}};
}
module.exports={intact,revision,sample,observe,forecast,warnings};
