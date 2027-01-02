// Run against the disposable dashboard or JVM engine. No live account or device.
'use strict';
const assert=require('node:assert/strict');
module.exports=async function skills(browser,base,mobile){
  const p=await browser.newPage(),errors=[];
  p.setDefaultTimeout(8000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  const get=async()=> (await fetch(base+'/studio')).json();
  const before=await get();
  const wait=text=>p.waitForFunction(text=>document.querySelector('#studio').innerText.includes(text),{},text);
  const click=async name=>assert(await p.evaluate(name=>{
    const b=[...document.querySelectorAll('#studio button')].find(x=>x.textContent===name);
    if(b)b.click();return !!b;
  },name),'Missing button '+name);
  const input=async(name,value)=>p.evaluate((name,value)=>{
    const wrap=[...document.querySelectorAll('#studio label')].find(l=>l.textContent.startsWith(name));
    if(!wrap)throw Error('Missing field '+name);
    const el=wrap.querySelector('input,textarea,select');
    el.value=value;el.dispatchEvent(new Event('input'));
  },name,value);
  const home=async()=>p.evaluate(()=>{if($('studio').hidden)$('studioToggle').click();});
  const chat=async()=>p.evaluate(()=>{if(!$('studio').hidden)$('studioToggle').click();});
  const turn=async status=>p.evaluate(status=>{
    submit();
    if(!S.busy||!S.job)throw Error('No turn');
    const job=S.job;
    const act=(id,action,failed=false)=>{
      onEvent({type:'tool_call',job,id,name:'screen',args:{action,on:'SECRET FIELD',text:'SECRET ARGUMENT'}});
      onEvent({type:'tool_result',job,id,status:failed?'skipped':'done',failed,output:'SECRET RESULT'});
    };
    act('a','tap',status==='deny');
    if(status==='complete')act('b','see');
    tell('event',{type:'tool_result',job:'different',status:'skipped'});
    onEvent({type:'done',job});
  },status);
  const draft=v=>p.evaluate(v=>{box.value=v;box.dispatchEvent(new Event('input'));},v);
  try{
    await p.setViewport({width:mobile?360:1280,height:820,isMobile:!!mobile,hasTouch:!!mobile});
    await p.goto(base+'/?theme=yako');
    await p.waitForFunction(()=>S.link&&!$('studioToggle').disabled);
    const session=await p.evaluate(()=>{
      tell('event',{type:'holon_capabilities',version:1,policies:['guide','step','pre']});
      window.launched=[];window.ops=[];
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.type==='holon_start')window.launched.push(q.content);
        if(q.type==='holon_studio'){
          window.ops.push(q.op);
          tell('event',{type:'studio_result',request:q.request,hands:false,headless:false,
            heartbeat:{enabled:true,at:Date.now(),zone:'UTC',watches:[],report:{issues:[],checks:[]}}});
        }
      };
      return talkingIn;
    });
    const read=async()=>((await get()).spaces[session]||{}).skills||[];
    await draft('');await chat();
    if(mobile){
      await p.evaluate(()=>{
        S.busy=true;S.job='tile';onEvent({type:'holon_self',job:'tile',on:true});
        $('studioToggle').click();
        onEvent({type:'confirm_request',id:'one',job:'tile',tool:'screen',args:{on:'Heartbeat'}});
      });
      await p.waitForSelector('#review .ask .yes',{visible:true});
      assert(await p.evaluate(()=>!$('studio').hidden&&!!$('studioHeartbeat')));
      await p.click('#review .yes');
      await click('Heartbeat');await wait('Hourly checks');
      assert.equal(await p.evaluate(()=>window.ops.includes('read')),false);
      await p.evaluate(()=>onEvent({type:'done',job:'tile'}));
      await chat();
    }
    await home();await click('Learned skills');await click('Demonstrate panels');
    await click('Heartbeat');await wait('Hourly checks');await click('Finish demo');
    assert.equal(await p.$eval('#studio textarea[rows="6"]',n=>n.value),'Open Home\nOpen Heartbeat');
    await click('Cancel');await click('Discard demonstration');await click('Learn next task');
    await draft('PRIVATE REQUEST');await turn('complete');
    await home();await click('Learned skills');await click('Review demonstration');
    assert.equal(await p.$eval('#studio textarea[rows="6"]',n=>n.value),'screen · tap\nscreen · see');
    await input('Skill name','Check local result');
    await input('What should','Review a setting');
    await input('When to','If choices differ');
    await input('What proves','Read back the setting');
    await input('Required check','observe');
    await click('Save skill');await wait('All skills');
    assert(!/SECRET|PRIVATE/.test(JSON.stringify(await read())));
    await click('Run skill');await wait('Prepare in Chat');
    await input('Details','latest');
    await draft('saved draft');await click('Prepare in Chat');await wait('already has a draft');
    assert.equal(await p.$eval('#box',b=>b.value),'saved draft');
    await draft('');await click('Prepare in Chat');
    assert.equal(await p.evaluate(()=>window.launched.length),1);
    assert.match(await p.$eval('#box',b=>b.value),/This run · latest/);
    await turn('missing');
    await p.waitForFunction(()=>document.querySelector('#log').innerText.includes('Check what happened'));
    await home();await click('Heartbeat');await wait('The required check was missing');
    await click('Check local result');await wait('Required evidence missing');
    assert(!await p.$eval('#studio',el=>el.innerText.includes('Confirm evidence')));
    await input('Evidence or','Read it again before closing.');await click('Save correction');await wait('Last correction');
    await chat();await draft('/skill Check local result');await p.evaluate(()=>submit());await wait('Prepare in Chat');
    await click('Prepare in Chat');assert.match(await p.$eval('#box',b=>b.value),/Correction · Read it again/);
    await turn('complete');await p.waitForFunction(()=>$('log').innerText.includes('Check the result ·'));
    await home();await click('Learned skills');await click('Review outcome');await wait('Confirm evidence');
    await input('Evidence or','Verified by owner');await click('Confirm evidence');await wait('Verified by owner');
    const skill=(await read())[0];
    assert.equal(skill.runs[0].status,'confirmed');assert.equal(skill.runs[1].status,'corrected');
    await click('Run skill');await wait('Hand off task');await input('Details','REMOTE TASK');await click('Hand off task');
    const copy=await p.$eval('#studio textarea',el=>el.value);
    assert(!/SECRET|Verified by owner|Read it again/.test(copy));
    await click('Back to skills');await click('Receive copy');
    await input('Paste','{"format":"wrong"}');await click('Inspect copy');await wait('Invalid skill');
    await input('Paste',copy);await click('Inspect copy');await wait('REMOTE TASK');
    assert.equal(await p.evaluate(()=>window.launched.length),3);
    await wait('Already in sync');
    const envelope=JSON.parse(copy),packet=JSON.parse(envelope.text);
    packet.skill.steps='Read back the result on this device';
    envelope.text=JSON.stringify(packet);
    await input('Paste',JSON.stringify(envelope));await click('Inspect copy');
    await wait('Compare with this deck');await click('Review sync as revision');
    assert.equal(await p.$$eval('#studio button',bs=>bs.some(b=>b.textContent==='Receive copy'||b.textContent==='Inspect copy')),false,'Review replaces the incoming copy');
    assert.deepEqual((await read())[0],skill);
    await click('Save revision');await wait('All skills');
    const revised=(await read())[0];
    assert.equal(revised.rev,skill.rev+1);assert.equal(revised.steps,packet.skill.steps);
    assert.deepEqual(revised.runs,skill.runs);
    await click('Restore as new revision');
    // The old detail view must be gone. Otherwise the wait below can
    // observe its All skills button while the save is still in flight.
    assert.equal(await p.$$eval('#studio button',bs=>bs.some(b=>b.textContent==='All skills')),false,'Restore leaves the old detail view');
    await click('Save revision');await wait('All skills');
    const restored=(await read())[0];
    assert.equal(restored.rev,skill.rev+2);
    assert.equal(restored.steps,skill.steps);assert.deepEqual(restored.runs,skill.runs);
    await click('All skills');await click('Receive copy');
    await input('Paste',copy);await click('Inspect copy');await wait('REMOTE TASK');
    await click('Review as new skill');await input('Skill name','Received');await click('Save skill');await wait('All skills');
    await click('Run skill');await wait('Prepare in Chat');assert.equal(await p.$eval('#studio textarea',el=>el.value),'REMOTE TASK');
    await click('Prepare in Chat');await turn('deny');
    await p.waitForFunction(()=>$('log').innerText.split('Check what happened').length>=3);
    assert.equal((await read())[0].runs[0].status,'interrupted');
    await home();await click('Learned skills');await click('Review outcome');await wait('Interrupted');
    await click('Forget skill');await click('Confirm removal');await wait('Teach by example');
    assert.equal((await read()).length,1);
    const after=await get();
    assert.deepEqual(after.styles,before.styles);
    assert.deepEqual(after.spaces[session].cards,before.spaces[session]?.cards);
    // Exercise the same event stream as a normal job. All private values
    // must disappear before the wire to Heartbeat, even on a failed read.
    const reducer=require('../../image/classes/deck-container/holon-reflection.cjs');
    let books=[],records=[];
    await p.exposeFunction('localReview',q=>{
      if(q.op==='observe')records.push(q);
      const result=reducer.handle(books,q,Date.now(),true);
      if(result.books)books=result.books;
      return result.summary;
    });
    await p.evaluate(()=>{
      const old=ws.send;
      window.hints=[];window.received=0;
      ws.send=async raw=>{
        const q=JSON.parse(raw);
        if(q.type==='holon_start')window.hints.push(q.strategy||'');
        if(q.type==='holon_studio'&&q.action==='heartbeat'&&['reflection','reflectOn','reflectNow','observe'].includes(q.op)){
          const heartbeat=await window.localReview(q);
          tell('event',{type:'studio_result',request:q.request,heartbeat});
          if(q.op==='observe')window.received++;
        }else old(raw);
      };
    });
    const write=async(mismatch=false)=>p.evaluate(mismatch=>{
      box.value='Write a document containing PRIVATE TEXT';
      box.dispatchEvent(new Event('input'));submit();
      const job=S.job;
      if(!job)throw Error('Expected scoped job');
      const path='PRIVATE PATH';
      for(const [id,name,args,output] of [
        ['write','file_write',{path,content:'PRIVATE TEXT'},'Wrote PRIVATE PATH'],
        ['read','file_read',{path},mismatch?'DIFFERENT':'PRIVATE TEXT']
      ]){
        onEvent({type:'tool_call',job,id,name,args});
        onEvent({type:'tool_result',job,id,status:'done',output});
      }
      onEvent({type:'done',job});
    },mismatch);
    await chat();await write();await home();await click('Learned skills');await click('Reflection');
    await wait('Enable reflection');assert.equal(records.length,0);
    await click('Enable reflection');await wait('Reflect now');await chat();
    for(let i=1;i<=3;i++){
      await write();await p.waitForFunction(i=>window.received===i,{},i);
    }
    assert(!JSON.stringify(records).includes('PRIVATE'));
    assert(records.every(q=>q.proof==='verified'&&q.ops.join()==='create,read'));
    await home();await click('Learned skills');await click('Reflection');await wait('Reflect now');
    await click('Reflect now');await wait('Practiced');
    await chat();await write(true);await p.waitForFunction(()=>window.received===4);
    await write();await p.waitForFunction(()=>window.received===5);
    assert.equal(records[3].proof,'failed');
    assert.deepEqual(await p.evaluate(()=>window.hints),['','','','','document','']);
    // Only a matching device receipt is proof. No value or service name
    // belongs in a Learned Skill. A successful-looking string is insufficient.
    for(const confirmed of [true,false]){
      const badge=await p.evaluate(({mobile,confirmed})=>{
        box.value='Set the volume to 33 percent';box.dispatchEvent(new Event('input'));submit();
        const job=S.job,id='native'+Number(confirmed),name=mobile?'set_volume':'native_action';
        onEvent({type:'tool_call',job,id,name,args:{action:'set_volume',value:33}});
        const output=JSON.stringify({state:'verified',action:confirmed?'set_volume':'sample',value:33,note:'PRIVATE DATA'});
        onEvent({type:'tool_result',job,id,name,status:'done',output});
        const caption=Array.from(log.querySelectorAll('.action-route')).pop();
        onEvent({type:'done',job});
        return caption&&caption.textContent;
      },{mobile:!!mobile,confirmed});
      assert.equal(badge,confirmed?'Native · Verified':'Native');
      await p.waitForFunction(n=>window.received===n,{},confirmed?6:7);
      assert.equal(records.at(-1).proof,confirmed?'verified':'observed');
      assert.equal(records.at(-1).kind,'system');
      assert(!JSON.stringify(records).includes('PRIVATE'));
    }
    await home();await click('Learned skills');await click('Import SKILL.md');
    await input('Paste Markdown','---\nname: practice\ndescription: Read a note\n---\nRead a local file\n<script>window.ran=true</script>');
    await click('Review imported skill');
    assert.equal(await p.$eval('#studio textarea[rows="6"]',e=>e.value.includes('<script>')),true);
    assert.equal(await p.evaluate(()=>!!window.ran),false);
    assert.equal((await read()).length,1);
    const diff=await p.evaluate(()=>{
      const el=holonDiff('A\nB\nC','A\n<img>\nC');
      return [!!el.querySelector('img'),el.textContent];
    });
    assert.equal(diff[0],false);assert.match(diff[1],/- B\n\+ <img>/);
    console.log('Reflection · opt-in, real read-back, scoped hints, suspension and inert import passed');
    assert.deepEqual(errors,[]);
    console.log('Learned skills · consent, scoped capture, independent checks, corrections, paired copies and preservation passed');
  }catch(e){console.error(await p.evaluate(()=>$('studio').innerText.slice(-440)));throw e;}
  finally{await p.close();}
};
