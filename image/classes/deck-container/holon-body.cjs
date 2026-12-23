'use strict';
// Runs on the host. No model-selected paths, commands, identifiers or process lists.
const os=require('node:os'), fs=require('node:fs'), path=require('node:path');
const {promisify}=require('node:util');
const run=promisify(require('node:child_process').execFile);
const GiB=1073741824;
const read=file=>{try{return fs.readFileSync(file,'utf8').trim();}catch{return '';}};
const exec=async(file,args)=>{
  try{return (await run(file,args,{timeout:2600,maxBuffer:16384,windowsHide:true})).stdout.trim();}
  catch{return '';}
};
async function freeBytes(folder,platform=process.platform,command=exec) {
  // Linux statfs exposes f_bsize, which can be the preferred I/O size.
  // df uses f_frsize for block counts, including Docker Desktop bind mounts.
  if(platform==='linux'){
    const text=await command('/bin/df',['-Pk',folder]);
    const match=text.split('\n').pop().match(/\s+\d+\s+-?\d+\s+(-?\d+)\s+\d+%\s+/);
    if(match)return Math.max(0,Number(match[1])*1024);
  }
  const stats=fs.statfsSync(folder);
  return stats.bavail*stats.bsize;
}
function cpu(){
  let idle=0,total=0,count=0;
  for(const c of os.cpus()){
    count++;idle+=c.times.idle;
    total+=Object.values(c.times).reduce((a,b)=>a+b,0);
  }
  return {count,idle,total};
}
async function power(platform){
  if(platform==='darwin'){
    const text=await exec('/usr/bin/pmset',['-g','batt']);
    const match=text.match(/(\d+)%/);
    if(match)return [Number(match[1]),text.includes('Battery Power')];
  }else if(platform==='linux'){
    const dir='/sys/class/power_supply/';
    for(const name of fs.readdirSync(dir).filter(s=>/^BAT\w+$/.test(s))){
      const pct=read(dir+name+'/capacity');
      if(/^\d+$/.test(pct))return [Number(pct),read(dir+name+'/status')==='Discharging'];
    }
  }else if(platform==='win32'){
    const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const text=await exec(exe,['-NoProfile','-NonInteractive','-Command',
      '$b=Get-CimInstance Win32_Battery | Select-Object -First 1; if($b){ Write-Output ("{0},{1}" -f $b.EstimatedChargeRemaining,$b.BatteryStatus) }']);
    if(/^\d+,\d+$/.test(text))return [Number(text.split(',')[0]),text.split(',')[1]==='1'];
  }
}
async function sample(){
  const platform=os.platform(),home=os.homedir(),first=cpu();
  const battery=power(platform).catch(()=>null);
  const volumes=[],devices=new Set();
  const root=platform==='win32'?(process.env.SystemDrive||'C:')+'\\':'/';
  for(const [label,folder] of [['System',root],['Home',home]]){
    try{
      const s=fs.statfsSync(folder),dev=fs.statSync(folder).dev;
      if(!devices.has(dev)&&s.blocks>0)volumes.push({label,free:s.bavail*s.bsize,total:s.blocks*s.bsize});
      devices.add(dev);
    }catch{}
  }
  const available=platform==='linux'?Number(read('/proc/meminfo').match(/MemAvailable:\s+(\d+)/)?.[1])*1024:null;
  // Free pages alone are not a measure of memory pressure on macOS.
  const pressure=platform==='darwin'?exec('/usr/bin/memory_pressure',['-Q']):null;
  const version=platform==='darwin'?exec('/usr/bin/sw_vers',['-productVersion']):null;
  await new Promise(r=>setTimeout(r,300));
  const next=cpu(),total=next.total-first.total;
  const busy=total>0?Math.round((1-(next.idle-first.idle)/total)*100):null;
  const system=({darwin:'macOS',win32:'Windows',linux:'Linux'})[platform]||platform;
  const ram=os.totalmem(),free=available||os.freemem();
  const pressurePct=(await pressure)?.match(/free percentage:\s*(\d+)%/i)?.[1];
  return {system,release:(await version)||os.release().split('-')[0],arch:os.arch(),cores:first.count,
    uptime:Math.floor(os.uptime()/3600),ram,free,busy,volumes,battery:await battery,
    available:!!available||platform==='win32',pressure:pressurePct==null?null:Number(pressurePct)};
}
function describe(m){
  if(!m?.system||!Array.isArray(m.volumes)||!(m.ram>0))return {
    checks:['Host · unavailable. Only the deck runtime could be checked.'],
    issues:['Host · Check the desktop helper connection and version to see the computer’s health.']};
  const gb=b=>(b/GiB).toFixed(1),issues=[];
  const checks=['Host · '+m.system+' '+m.release+' · '+m.arch+' · '+m.cores+' logical CPUs · '+m.uptime+' h uptime',
    'Host CPU · '+(m.busy==null?'sample unavailable':m.busy+'% busy in a short sample'),
    'Host memory · '+gb(m.free)+' GiB '+(m.available?'available':'free')+' of '+gb(m.ram)+' GiB'+
      (m.pressure==null?'':' · system free percentage '+m.pressure+'%')];
  if((m.available && m.free/m.ram<.05)||(m.pressure!=null&&m.pressure<5))
    issues.push('Memory · Host memory is tight. Check heavy apps or reduce the model context before loading another model.');
  if(!m.volumes.some(v=>v.label==='System')) checks.push('System storage · unavailable');
  for(const v of m.volumes){
    checks.push(v.label+' storage · '+gb(v.free)+' GiB free of '+gb(v.total)+' GiB');
    if(v.free<2*GiB || (v.free<15*GiB && v.free/v.total<.05))
      issues.push('Storage · '+v.label+' volume is low. Back up work and review unused downloads or model files.');
  }
  if(m.battery && m.battery[0]>=0 && m.battery[0]<=100){
    const [level,draining]=m.battery;
    checks.push('Host battery · '+level+'%'+(draining?' · discharging':''));
    if(draining&&level<=15)issues.push('Battery · Connect the computer to power before a long job.');
  }
  return {checks,issues};
}
async function health(){
  try{
    const bridge=require('./src/host-bridge');
    if(bridge.connected()){
      const signal=AbortSignal.timeout(4800);
      return describe(JSON.parse(await bridge.holonHealth(signal)));
    }
    if(!require('./src/platform').inContainer()&&!/microsoft/i.test(os.release()))return describe(await sample());
  }catch{}
  return describe(null);
}
module.exports={sample,describe,health,freeBytes};
