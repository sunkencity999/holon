'use strict';
// One private socket from the host. No browser receives speech or USB traffic,
// and neither a page nor a tool can supply a port, firmware, peer or arbitrary line.
const {randomUUID}=require('node:crypto');
let host, last, seen=0, pending, voice, inventory;
const palette=['auto','off','blue','green','amber','red','white','cyan','purple','yellow'];
const faces=['sage','sprout','sentinel'];
const fields={
  character:{type:'string',enum:faces},led_color:{type:'string',enum:palette},
  led_brightness:{type:'integer',minimum:0,maximum:255},volume:{type:'integer',minimum:0,maximum:100},
  idle_anim:{type:'boolean'},thinking_anim:{type:'boolean'},boot_chime:{type:'boolean'}
};
const panel={...fields,inverted:{type:"boolean"},voice:{type:'boolean'},ambient:{type:'boolean'},remote:{type:'boolean'},
  channel:{type:'integer',minimum:1,maximum:13},id:{type:'integer',minimum:1,maximum:255}};
const speech={
  engine:{enum:['system','natural','premium','remote']},
  profile:{enum:['neutral','character','sage','sprout','sentinel']},
  voice:{enum:['default','Samantha','Daniel','Karen','Moira']},
  rate:{type:'integer',minimum:80,maximum:120},pitch:{type:'integer',minimum:90,maximum:110},
  pause:{type:'integer',minimum:0,maximum:500},clear:{type:'boolean'},sync:{type:'boolean'},words:{type:'dictionary'}
};
function valid(value, def) {
  if(def.type==='speech')return !!checked(value,speech,true);
  if(def.type==='dictionary')return typeof value==='string'&&value.length<=400;
  if(def.enum)return def.enum.includes(value);
  if(def.type==='integer')return Number.isInteger(value)&&value>=def.minimum&&value<=def.maximum;
  return typeof value===def.type;
}
function checked(data, schema, full=false) {
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid settings.');
  const keys=Object.keys(data);
  if(!keys.length || (full&&keys.length!==Object.keys(schema).length) ||
    keys.some(k=>!Object.hasOwn(schema,k)||!valid(data[k],schema[k])))throw Error('Invalid StackChan setting.');
  return data;
}
function status() {
  if(!host || host.readyState!==1 || Date.now()-seen>(last?.phase==='speaking'?26000:11000) || !last)return {connected:false};
  return {...last,age:last.age<0?-1:last.age+Date.now()-seen};
}
function forModel(s=status()){
  const {ip,inventory,...safe}=s;
  if(safe.options){const {speech,...options}=safe.options;safe.options=options;}
  return safe;
}
function send(m) {
  try{ if(host?.readyState===1){host.send(JSON.stringify(m));return true;} }catch{}
  return false;
}
function dashboard(){
  const s=status();
  return inventory?{...s,inventory}:s;
}
function manage(op,args){
  if(!inventory||inventory.busy||pending||status().connected&&!['ready','error'].includes(last.phase))
    throw Error('Wait for a ready bridge and robot.');
  if(!['select','pairRemote','scan','transport','release','wifi','application','factory','migrate','ota'].includes(op))
    throw Error('Unknown operation.');
  if(!args||typeof args!=='object'||JSON.stringify(args).length>650)throw Error('Invalid request.');
  if(op==='wifi'&&(!status().connected||last.protocol!==2||inventory.transport!=='usb'||
     typeof args.ssid!=='string'||typeof args.password!=='string'||Buffer.byteLength(args.ssid)>32||
     Buffer.byteLength(args.password)>63||(args.ssid?args.password.length<8:args.password!=='')))
    throw Error('Check your USB connection and Wi-Fi details.');
  if(!send({type:'manage',op,settings:args}))throw Error('Bridge disconnected.');
  return {...dashboard(),message:'Request sent · follow the device status below'};
}
function orientation(){
  return status().connected?'\nYour live desk body is PRE Buddy on StackChan. Use buddy_control with no arguments for current state, or request a gesture, LED, volume or character change. Home → StackChan controls voice and the wireless remote. Wake voice can check time, robot state and public web results and, when opted in, read-only chat and memory context. It cannot act or approve. Use body_see only on explicit request, with a tap on the robot and image review. Activity, lights, voice and body sensors depend on the connected hardware and permissions.':'';
}
function cue(state){
  if(status().ambient && !last.quiet && last.phase==='ready' && ['thinking','acting','asking','done','error','revoked'].includes(state))
    send({type:'cue',state});
}
function command(op,settings={},agent=false,signal) {
  const s=status();
  if(op==='status')return Promise.resolve(s);
  if(op==='rest'&&!agent)voice?.abort();
  if(!agent && op==='manage')return Promise.resolve(manage(settings.action,settings));
  if(!agent && op==='options'){
    checked(settings,{speech:{type:'speech'},voiceContext:{type:'boolean'},voiceWeb:{enum:['off','ask','auto']},sensors:{type:'boolean'},announce:{type:'boolean'},night:{type:'boolean'},tint:{type:'integer',minimum:0,maximum:65535}});
    if(!s.connected||!inventory)throw Error('No compatible robot.');
    if(settings.speech&&(!s.options?.speech||!['ready','error'].includes(s.phase)))throw Error('Wait for a ready voice bridge.');
    if((settings.voiceWeb||'voiceContext' in settings)&&voice)throw Error('Wait for the spoken answer to finish.');
    send({type:'options',settings});
    return Promise.resolve({...dashboard(),message:'Preferences sent'});
  }
  if(!s.connected)throw Error('StackChan is offline. Check its USB data cable and the local bridge.');
  if(['speak','look','motion','say','camera'].includes(op)&&!['ready','error'].includes(s.phase))
    throw Error('Wait until StackChan finishes speaking or listening.');
  if(!['save','look','rest','speak','motion','say','camera'].includes(op) || agent&&op==='speak')throw Error('Unknown robot request.');
  if(op==='save')checked(settings,agent?fields:panel);
  else if(op==='motion'){
    checked(settings,{gesture:{enum:['look','nod','wave','shake']},yaw:{type:'integer',minimum:-55,maximum:55},pitch:{type:'integer',minimum:20,maximum:70}});
  }else if(op==='say'){
    if(!s.options?.announce||typeof settings.text!=='string'||!settings.text.trim()||settings.text.length>240)
      throw Error('Enable spoken announcements in Home → StackChan and keep text under 241 characters.');
    settings={text:settings.text};
  }else settings={};
  if(['motion','say','camera'].includes(op)&&s.protocol!==2)throw Error('Update PRE Buddy first.');
  if(s.quiet&&!['save','rest'].includes(op))throw Error('Quiet hours are active.');
  if(signal?.aborted||pending)throw Error('Wait for the previous StackChan request.');
  return new Promise((resolve,reject)=>{
    const id=randomUUID();
    const timer=setTimeout(()=>finish('No device receipt. Refresh before retrying.'),op==='camera'?22000:8000);
    function finish(error,value){
      clearTimeout(timer);
      pending=null;
      if(error)reject(Error(error));else resolve(value??status());
    }
    pending={id,finish,op,settings:op==='save'?settings:{}};
    if(!send({type:'command',op,id,settings}))finish('Bridge disconnected.');
  });
}
function acceptReport(m){
  const s=m.status;
  if(!s?.connected){last=null;voice?.abort();return;}
  const values=checked(s.settings,panel,true);
  const phase=['ready','listening','transcribing','thinking','speaking','error'].includes(s.phase)?s.phase:'error';
  const number=(x,min=-1)=>Number.isSafeInteger(x)&&x>=min&&x<1e10?x:min;
  last={connected:true,phase,settings:values,ambient:values.ambient,radio:s.radio===true,
    age:number(s.age),count:number(s.count,0),plays:number(s.plays,0),button:s.button===true,
    yaw:number(s.yaw,-1300),pitch:number(s.pitch,-10),turns:number(s.turns,0)};
  if(s.protocol===2){
    last.protocol=2;
    last.firmware=String(s.firmware||'').slice(0,25);
    last.options={voiceContext:s.options?.voiceContext===true,voiceWeb:['off','ask'].includes(s.options?.voiceWeb)?s.options.voiceWeb:'auto',night:s.options?.night===true,sensors:s.options?.sensors===true,
      announce:s.options?.announce===true,tint:number(s.options?.tint,0)};
    last.quiet=s.quiet===true;
    last.ota=s.ota===true;
    last.ip=/^[0-9.]{7,15}$/.test(s.ip)?s.ip:'';
    last.wifiChannel=number(s.wifiChannel,0);
    last.battery=number(s.battery);
    if(s.options?.speech)try{last.options.speech=checked(s.options.speech,speech,true);}catch{}
    if(['system','natural','premium','remote','fallback','idle'].includes(s.options?.speaker))last.options.speaker=s.options.speaker;
    if(last.options.sensors&&!last.quiet)for(const k of ['light','proximity','moved'])last[k]=number(s[k]);
  }
  seen=Date.now();
  if(!values.voice||last.quiet)voice?.abort();
  if(pending&&pending.op!=='camera'&&m.id===pending.id){
    const match=m.ok===true&&Object.entries(pending.settings).every(([k,v])=>values[k]===v);
    pending.finish(match?null:'No matching robot readback. Refresh and try again.');
  }
}
// Same mind as Show me, with a separate short conversation in RAM. No
// earlier workspace text, action tools, approvals, or automatic memory writes.
function attach(ws,streamChat,search=require('./holon-spoken.cjs').webSearch){
  if(host && host.readyState===1){ws.close(1008,'Bridge already attached');return;}
  host=ws;last=inventory=null;
  const chat=[];
  async function ask(m){
    if(!status().settings?.voice || last.quiet || voice || typeof m.text!=='string'||!m.text.trim()||m.text.length>800||
       !/^[a-f0-9]{32}$/.test(m.id))return;
    const turn=voice=new AbortController();
    const allowed=()=>host===ws&&voice===turn&&!turn.signal.aborted&&status().settings?.voice&&!last.quiet;
    const timer=setTimeout(()=>{
      if(allowed())send({type:'reply',id:m.id,text:'That took too long. Please try again.'});
      turn.abort();
      if(voice===turn)voice=null;
    },78000);
    try{
      const text=await require('./holon-spoken.cjs').spoken({text:m.text.trim(),chat,now:m.now,session:m.session,
        robot:status(),signal:turn.signal,streamChat,search});
      if(allowed())send({type:'reply',id:m.id,text});
    }catch{
      if(allowed())send({type:'reply',id:m.id,text:'I couldn’t reach the model. Check Mind in Holon.'});
    }finally{clearTimeout(timer);if(voice===turn)voice=null;}
  }
  ws.on('message',raw=>{
    if(host!==ws||raw.length>155000)return;
    try{
      const m=JSON.parse(raw.toString());
      if(m.type==='inventory'){
        const ids=a=>Array.isArray(a)?a.filter(x=>/^[a-f0-9]{12}$/.test(x)).slice(0,32):[];
        inventory={known:ids(m.known),attached:ids(m.attached),selected:ids([m.selected])[0]||'',
          transport:m.transport==='wifi'?'wifi':'usb',wireless:!!m.wireless,paused:!!m.paused,package:!!m.package,
          busy:m.busy===true,message:String(m.message||'').slice(0,130)};
      }
      if(m.type==='image'&&pending?.op==='camera'&&pending.id===m.id){
        const ok=typeof m.image==='string'&&m.image.startsWith('/9j/')&&m.image.length<=150000;
        pending.finish(ok?null:'No photo confirmed',ok?m.image:null);
      }
      if(m.type==='status'){
        const prior=last?.options?.voiceContext;
        acceptReport(m);
        if(prior!==last?.options?.voiceContext){chat.length=0;voice?.abort();}
        if(!last?.settings.voice||last.quiet)chat.length=0;
      }
      if(m.type==='question')void ask(m);
    }catch{last=null;voice?.abort();}
  });
  ws.once('close',()=>{
    if(host!==ws)return;
    host=last=inventory=null;voice?.abort();voice=null;
    pending?.finish('StackChan disconnected.');
  });
  send({type:'bound',version:1});
}
const tool={type:'function',function:{name:'buddy_control',
  description:'Your physical StackChan / PRE Buddy body. No fields reads status. Send only desired settings or gesture look or rest. Use Home → StackChan for voice or radio permissions.',
  parameters:{type:'object',properties:{...fields,gesture:{type:'string',enum:['look','rest']}},additionalProperties:false}}};
async function run(args,signal) {
  try{
    const {gesture,...settings}=args||{};
    if(gesture!==undefined&&(!['look','rest'].includes(gesture)||Object.keys(settings).length))throw Error('Choose a gesture or settings.');
    return JSON.stringify(forModel(await command(gesture||(Object.keys(settings).length?'save':'status'),settings,true,signal)));
  }catch(e){return 'Error: '+e.message;}
}
const definition=(name,description,properties={},required=[])=>({type:'function',function:{name,description,
  parameters:{type:'object',properties,required,additionalProperties:false}}});
const tools=[
  definition('body_status','Read StackChan connectivity, firmware, battery and current state.'),
  definition('body_sense','Read opted-in raw ambient light, proximity and movement. Negative readings are unavailable.'),
  definition('body_look','Point the head with signed yaw and absolute pitch, in degrees.',{
    yaw:{type:'integer',minimum:-55,maximum:55},pitch:{type:'integer',minimum:20,maximum:70}},['yaw','pitch']),
  definition('body_gesture','Brief physical gesture.',{gesture:{type:'string',enum:['nod','wave','shake','rest']}},['gesture']),
  definition('body_expression','Show a brief expression.',{state:{type:'string',enum:['thinking','asking','acting','done','error','revoked']}},['state']),
  definition('body_speak','Short announcement out loud only on explicit request, never secrets.',{text:{type:'string',maxLength:240}},['text']),
  definition('body_settings','Adjust character, lighting, volume or animation.',fields),
  definition('body_see','Only on explicit request. Ask for a tap on StackChan and wait for photo review.')
];
async function execute(name,args,signal){
  if(!signal?.holon||signal.aborted)return 'Error: use Holon Chat.';
  try{
    if(name==='body_settings')return await run(args,signal);
    if(name==='body_see')return await signal.holon.camera?.request(true)??'Error: camera review unavailable';
    if(name==='body_expression'){
      if(!status().ambient||last.phase!=='ready'||last.quiet||!tools[4].function.parameters.properties.state.enum.includes(args.state))
        throw Error('Expression unavailable');
      cue(args.state);return 'Expression requested.';
    }
    let op='status';
    if(name==='body_look'){
      if(!Number.isInteger(args.yaw)||!Number.isInteger(args.pitch))throw Error('Choose yaw and pitch.');
      op='motion';args={gesture:'look',yaw:args.yaw,pitch:args.pitch};
    }
    if(name==='body_gesture'){
      if(!['nod','wave','shake','rest'].includes(args.gesture))throw Error('Choose a gesture.');
      op=args.gesture==='rest'?'rest':'motion';args={gesture:args.gesture};
    }
    if(name==='body_speak')op='say';
    return JSON.stringify(forModel(await command(op,args,true,signal)));
  }catch(e){return 'Error: '+e.message;}
}
module.exports={attach,status,forModel,dashboard,orientation,cue,command,tool,tools,execute,run};
