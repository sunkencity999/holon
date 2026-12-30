'use strict';
const assert=require('node:assert/strict');
module.exports=async function living(browser,base,mobile){
  const p=await browser.newPage(),errors=[];
  p.setDefaultTimeout(8000);
  p.on('pageerror',e=>errors.push(e.message));
  const get=async()=> (await fetch(base+'/studio')).json();
  const click=async name=>assert(await p.evaluate(name=>{
    const b=Array.from(document.querySelectorAll('#studio button')).find(x=>x.textContent===name);
    if(b)b.click();return !!b;
  },name),'Missing '+name);
  const home=async()=>p.evaluate(()=>{if($('studio').hidden)$('studioToggle').click();});
  const chat=async()=>p.evaluate(()=>{if(!$('studio').hidden)$('studioToggle').click();});
  const tick=async title=>assert(await p.evaluate(title=>{
    const label=[...$('studio').querySelectorAll('label')].find(l=>l.textContent.startsWith(title));
    if(label)label.querySelector('input').click();
    return !!label;
  },title),title);
  const wait=t=>p.waitForFunction(t=>$('studio').innerText.includes(t),{},t);
  try{
    await p.setViewport({width:mobile?360:1280,height:800,isMobile:!!mobile,hasTouch:!!mobile});
    if(!mobile)await p.evaluateOnNewDocument(()=>{
      window.windowOps=[];
      window.webkit={messageHandlers:{holonWindowShare:{postMessage:async m=>{
        windowOps.push(m.op);
        if(m.op==='select')return 'test-window';
        if(m.op==='close')return true;
        if(m.id!=='test-window')throw Error();
        const canvas=document.createElement('canvas');
        canvas.width=380;canvas.height=190;
        return canvas.toDataURL('image/jpeg').split(',')[1];
      }}}};
    });
    await p.goto(base+'/?theme=ghost');
    await p.waitForFunction(()=>S.link&&!$('studioToggle').disabled&&!!holon.living);
    const session=await p.evaluate(()=>{
      tell('event',{type:'holon_capabilities',version:1,policies:['guide','step','pre']});
      window.sent=[];
      ws.send=raw=>window.sent.push(JSON.parse(raw));
      return talkingIn;
    });
    await home();await click('More');await click('Living Presence');
    await tick('Keep the last 90');await tick('Suggest routes');
    await chat();
    for(let i=0;i<3;i++){
      await p.evaluate(()=>{
        box.value='Find file SECRET';box.dispatchEvent(new Event('input'));submit();
        const job=S.job;if(!job)throw Error('Missing job');
        onEvent({type:'tool_call',id:'a',job,name:'read_file',args:{path:'SECRET'}});
        onEvent({type:'tool_result',id:'a',job,status:'done',output:'SECRET'});
        onEvent({type:'done',job,stats:{eval_count:3}});
      });
      await home();await click('More');await click('Living Presence');await click('I verified it');
      await chat();
    }
    const data=await p.evaluate(()=>({log:localStorage.getItem('holon.living.v1.'+talkingIn),jobs:sent.filter(m=>m.type==='holon_start')}));
    assert.equal(data.jobs[2].route,'file');
    assert(!data.log.includes('SECRET'));
    assert.equal(JSON.parse(data.log).runs.length,3);
    await home();await click('More');await click('Living Presence');
    await click(mobile?'Follow app changes':'Choose a window');
    await p.waitForFunction(()=>$('studio').hidden);
    await p.evaluate(()=>{box.value='Review this view';box.dispatchEvent(new Event('input'));submit();});
    if(!mobile){
      await p.waitForFunction(()=>sent.some(m=>m.type==='holon_observation'),{timeout:3000});
      assert(await p.evaluate(()=>{
        const shot=sent.find(x=>x.type==='holon_observation');
        if(shot.job!==S.job||sent.indexOf(shot)<=sent.findIndex(x=>x.id===S.job))return false;
        onEvent({type:'holon_marker',job:S.job,sequence:2,x:.3,y:.7,label:'stale'});
        const view=document.querySelector('.living-marker');
        if(!view.hidden)return false;
        onEvent({type:'holon_marker',job:S.job,sequence:1,x:.3,y:.7,label:'current'});
        return !view.hidden&&view.innerText.includes('current');
      }));
    }
    const observed=await p.evaluate(()=>{
      if(MOBILE)onEvent({type:"holon_target",job:S.job,teaching:true});
      const start=sent.find(x=>x.id===S.job);
      onEvent({type:'done',job:S.job});
      return [start.observe,document.querySelector('.living-marker').hidden,MOBILE||windowOps.includes('close')];
    });
    assert.deepEqual(observed,[mobile?'controls':'window',true,true]);
    assert(await p.evaluate(()=>Number.isFinite(JSON.parse(localStorage.getItem("holon.living.v1."+talkingIn)).runs.slice(-1)[0].firstMarker)));
    const crop=await p.evaluate(()=>{
      const a=new Uint8Array(256*256*4), b=a.slice();
      for(let y=120;y<140;y++)for(let x=120;x<140;x++)b[(y*256+x)*4]=200;
      return [livingDelta(a,a,256,256),livingDelta(a,b,256,256)];
    });
    assert.equal(crop[0],null);assert(crop[1].w<150&&crop[1].h<150);
    await home();await click('More');await click('Device sync');await click('Generate code');
    await click('Trust for this session');await wait('Check both decks');await tick('I verified');
    const before=await get();
    const make=async(conflict,damaged)=>p.evaluate(async(conflict,damaged)=>{
      const {key}=continuityKeys.get(talkingIn),codec=continuityCodec(crypto);
      const skill={name:'Transfer test',goal:'View a file',steps:conflict?'Conflict':'Read the file',
        route:'auto',test:'review',ask:'Ask first',proof:'Read back',runs:[{status:'verified'}]};
      const items=[{type:'Memory',title:'Memory copy',text:conflict?'UNSAVED':'Reviewed local note'},
        {type:'Skill',data:skill}];
      const field=$('studio').querySelector('textarea');
      field.value=await codec.seal(key,items);
      if(damaged)field.value=field.value.replace(/(\.)(.)([^.]+)$/,(all,d,c,end)=>d+(c==='a'?'b':'a')+end);
      field.dispatchEvent(new Event('input'));
      if(field.value.includes('Reviewed local note'))throw Error('plaintext');
    },conflict,damaged);
    await make(false,true);await click('Review encrypted copy');await wait('Nothing was imported');
    assert.deepEqual(await get(),before);
    async function save(conflict){
      await make(conflict,false);await click('Review encrypted copy');await wait('Save selected copies');
      await p.evaluate(()=>$('studio').querySelectorAll('details[open] input[type=checkbox]').forEach(b=>b.click()));
      await click('Save selected copies');
    }
    await save(false);await wait('2 new copies');
    const after=await get(),sp=after.spaces[session];
    assert.equal(sp.skills[0].name,'Transfer test');assert(!sp.skills[0].runs);
    assert.equal(sp.cards[0].text,'Reviewed local note');
    assert.deepEqual(sp.skills.slice(1),before.spaces[session]?.skills||[]);
    assert.deepEqual(sp.cards.slice(1),before.spaces[session]?.cards||[]);
    await tick('I verified');await save(true);await wait('Nothing was saved');
    assert.deepEqual(await get(),after);
    await click('Forget pairing');await wait('Generate code');
    await chat();await p.bringToFront();
    // A synthetic voice take exercises silence gating and the real send
    // path without opening any hardware or contacting a recognizer.
    await p.evaluate(()=>{
      if(MOBILE)holon.restrictMode("guide");
      else {$("jobMode").value="guide";$("jobMode").dispatchEvent(new Event("change"));}
      V.set.ptt_release="send";V.ears.available=true;
      window.takeCount=0;
      window.talkStart=()=>{
        speech={busy:false,linked:true,session:talkingIn,controller:new AbortController(),job:S.job};
        V.state="recording";window.takeCount++;
      };
      window.talkStop=discard=>{
        const old=speech;V.state="idle";speech=null;
        if(!discard&&old)heard("Hello",old);
      };
    });
    await home();await click('More');await click('Living Presence');await click('Start hands-free');
    await p.waitForFunction(()=>takeCount===1&&speech.live);
    await p.evaluate(()=>{tell('level',.8);tell('partial',{text:'Hel'});});
    await p.waitForFunction(()=>S.busy&&sent.some(m=>m.type==='holon_start'&&m.content==='Hello'));
    await p.evaluate(()=>{
      onEvent({type:'done',job:S.job});
      if(MOBILE)S.voiceLoop='speaking';else S.saying=true;
    });
    await new Promise(ok=>setTimeout(ok,1050));
    assert.equal(await p.evaluate(()=>takeCount),1);
    await p.evaluate(()=>{S.voiceLoop='';S.saying=false;});
    await p.waitForFunction(()=>takeCount===2);
    await p.evaluate(()=>window.dispatchEvent(new Event('blur')));
    assert(await p.evaluate(()=>!V.held&&V.state==='idle'&&document.querySelector('.living-bar').hidden));
    assert.deepEqual(errors,[]);
    console.log('Living Presence · bounded observations, reviewed routes, encrypted transfer, conflict rollback and preserved skills passed');
  }catch(e){
    console.error('Living UI',await p.evaluate(()=>({tools:(window.sent||[]).map(m=>[m.type,m.observe]),windows:window.windowOps,
      state:holon.state(),hidden:document.hidden,alert:document.querySelector('.living-bar').innerText})),errors);
    throw e;
  }finally{await p.close();}
};
