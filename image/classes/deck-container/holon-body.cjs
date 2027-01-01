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
// Which network this computer is on, and by what kind of link. A network is
// told apart by the hardware address of its gateway, and only a hash of that
// leaves this function. Nothing here asks for a Wi-Fi name or a list of the
// networks nearby: both need access to the computer's location.
const mark=mac=>require('node:crypto').createHash('sha256')
  .update('holon-place:'+mac.toLowerCase().split(/[:-]/).map(p=>p.padStart(2,'0')).join(':')).digest('hex').slice(0,32);
async function network(platform,command=exec,faces=os.networkInterfaces,file=read,exists=fs.existsSync){
  const live=Object.entries(faces()).filter(([,list])=>(list||[]).some(a=>!a.internal&&a.family==='IPv4'&&!a.address.startsWith('169.254.')));
  if(!live.length)return {link:'offline',place:null};
  let gate='',via='',mac='',port='';
  if(platform==='linux'){
    const row=file('/proc/net/route').split('\n').map(l=>l.trim().split(/\s+/)).find(c=>c[1]==='00000000'&&(parseInt(c[3],16)&2));
    if(row&&/^[0-9A-Fa-f]{8}$/.test(row[2])){
      via=row[0];gate=row[2].match(/../g).reverse().map(h=>parseInt(h,16)).join('.');
      mac=(file('/proc/net/arp').split('\n').map(l=>l.trim().split(/\s+/)).find(c=>c[0]===gate)||[])[3]||'';
    }
    port=/^wl/.test(via)||(via&&exists('/sys/class/net/'+via+'/wireless'))?'wi-fi':/^(en|eth)/.test(via)?'ethernet':'';
  }else if(platform==='win32'){
    const sys=path.join(process.env.SystemRoot||'C:\\Windows','System32');
    const rows=(await command(path.join(sys,'route.exe'),['print','-4','0.0.0.0'])).split('\n').map(l=>l.trim().split(/\s+/))
      .filter(c=>c.length===5&&c[0]==='0.0.0.0'&&c[1]==='0.0.0.0'&&/^\d+\.\d+\.\d+\.\d+$/.test(c[2])&&/^\d+$/.test(c[4]))
      .sort((a,b)=>Number(a[4])-Number(b[4]));
    if(rows[0]){
      gate=rows[0][2];via=(live.find(([,list])=>list.some(a=>a.address===rows[0][3]))||[''])[0];
      mac=((await command(path.join(sys,'arp.exe'),['-a',gate])).split('\n').map(l=>l.trim().split(/\s+/)).find(c=>c[0]===gate)||[])[1]||'';
    }
    port=/wi-?fi|wlan|wireless/i.test(via)?'wi-fi':/ethernet/i.test(via)?'ethernet':'';
  }else if(platform==='darwin'){
    const text=await command('/sbin/route',['-n','get','default']);
    gate=(text.match(/gateway:\s*(\d+\.\d+\.\d+\.\d+)/)||[])[1]||'';via=(text.match(/interface:\s*(\w+)/)||[])[1]||'';
    if(gate)mac=((await command('/usr/sbin/arp',['-n',gate])).match(/ at ([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5}) /i)||[])[1]||'';
    const name=via&&((await command('/usr/sbin/networksetup',['-listallhardwareports']))
      .match(new RegExp('Hardware Port: ([^\\n]+)\\nDevice: '+via+'\\b'))||[])[1]||'';
    port=/wi-?fi|airport/i.test(name)?'wi-fi':/ethernet|lan|thunderbolt|usb/i.test(name)?'ethernet':'';
  }
  const known=/^[0-9a-f]{1,2}([:-][0-9a-f]{1,2}){5}$/i.test(mac)&&!/^(00[:-]?){6}$|^(ff[:-]?){6}$/i.test(mac+':');
  return {link:port||'connected',place:known?mark(mac):null};
}
async function sample({includeNetwork=true}={}){
  const platform=os.platform(),home=os.homedir(),first=cpu();
  const battery=power(platform).catch(()=>null);
  const net=includeNetwork?network(platform).catch(()=>null):null;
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
    uptime:Math.floor(os.uptime()/3600),ram,free,busy,volumes,battery:await battery,net:await net,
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
  const link=['wi-fi','ethernet','connected','offline'].includes(m.net&&m.net.link)?m.net.link:null;
  if(link)checks.push('Host network · '+link);
  const battery=m.battery && m.battery[0]>=0 && m.battery[0]<=100?m.battery:null;
  // What the surroundings sense may use, when the person turned it on. Never part of a report.
  const around={link,place:link&&link!=='offline'&&/^[0-9a-f]{32}$/.test(m.net.place||'')?m.net.place:null,
    level:battery?battery[0]:null,plugged:battery?!battery[1]:null};
  return {checks,issues,around};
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
module.exports={sample,describe,health,freeBytes,network};
