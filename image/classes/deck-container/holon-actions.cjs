'use strict';
const {createHash,randomBytes}=require('node:crypto');
const intents=new Map();
const scope=session=>createHash('sha256').update('device:'+session).digest('hex');
// The host retains a short, one-use preparation for a particular workspace,
// argument set and Stop epoch. A reconnect or a changed setting invalidates it.
async function device(q,signal,adapter=require('./src/native-actions').local,gate=require('./holon-gate.cjs')){
  const epoch=gate.read(), now=Date.now();
  if(!epoch||signal.aborted)throw Error('Device paused');
  if(q.op==='inventory')return adapter.inventory({probe:q.args?.probe!==false,signal});
  for(const [id,a] of intents)if(now>=a.until)intents.delete(id);
  const key=JSON.stringify([q.scope,q.args,epoch]);
  if(q.ticket!==undefined){
    const record=intents.get(q.ticket);
    intents.delete(q.ticket);
    if(!record||record.key!==key||signal.aborted)throw Error('Expired action');
    return adapter.perform(q.args,signal,record.plan);
  }
  const result=await adapter.perform(q.args,signal);
  if(result.state!=='review')return result;
  if(intents.size>=32)throw Error('Too many reviews');
  const plan=randomBytes(32).toString('hex');
  intents.set(plan,{plan:result.plan,key,until:now+65000});
  return {...result,plan};
}
function request(session,op,signal,args,ticket){
  return require('./holon-native.cjs').invoke({version:1,op,scope:scope(session),args,ticket},signal);
}
function inventory(session,signal,{probe=true}={}){
  const child=new AbortController();
  const cancel=()=>child.abort();
  if(signal.aborted)cancel();
  signal.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,probe?4000:1000);
  return request(session,'inventory',child.signal,{probe}).finally(()=>{
    clearTimeout(timer);signal.removeEventListener('abort',cancel);
  });
}
async function status(session,signal){
  const desk=require('./src/desktop').describe();
  const machine=await inventory(session,signal).catch(()=>null);
  return {host:desk.where==='none'&&!machine?.platform?'unavailable':machine?.platform||desk.os||'unknown',where:desk.where,
    screen:desk.computer?.available?(desk.computer.elementControl?'elements':'pixels'):'unavailable',
    permissions:desk.permissions||{},
    tools:desk.tools||[],engine:process.platform,actions:[],recipes:[],...(machine?.actions?machine:{})};
}
function bind(session,signal,emit,prefer=true){
  return require('./src/native-routing').create({
    prefer,inventory:options=>inventory(session,signal,options),
    invoke:(args,s,ticket)=>request(session,'operate',s,args,ticket),
    notify:result=>emit({type:'holon_verified',action:result.action,state:result.state,previous:result.previous,
      value:['number','boolean'].includes(typeof result.value)?result.value:undefined})
  });
}
module.exports={device,bind,status};
