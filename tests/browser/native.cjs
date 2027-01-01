'use strict';
// Drive actual user gestures through the shared renderer. Desktop uses the
// production state machine with an in-memory client in a temporary home.
const assert=require('node:assert/strict');
const {create}=require('../../image/classes/deck-container/holon-native.cjs');
module.exports=async function native(browser,base,mobile,temp){
  const p=await browser.newPage(),errors=[],log=[];
  p.setDefaultTimeout(11000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.setViewport({width:mobile?360:1170,height:830,isMobile:!!mobile,hasTouch:!!mobile});
  const click=async label=>{
    const b=await p.waitForFunction(label=>Array.from(document.querySelectorAll('#studio button')).find(
      b=>b.textContent===label&&!b.disabled&&b.getClientRects().length)||false,{},label);
    await b.asElement().click();
  };
  const wait=phrase=>p.waitForFunction(phrase=>document.querySelector('#studio').innerText.includes(phrase),{},phrase);
  try{
    await p.goto(base+'/?theme=hadal');
    await p.waitForFunction(()=>window.holon.state().link&&!document.querySelector('#studioToggle').disabled);
    if(!mobile){
      const deck=create({dir:temp,model:()=> 'workshop-model',connection:()=> 'host',host:async q=>{
        log.push(q.op);
        switch(q.op){
          case 'sample':return {system:'Windows',volumes:[{label:'System',free:53687091200,total:107374182400}]};
          case 'discover':return {clients:['preview','thunderbird']};
          case 'accounts':return {accounts:[{ref:'A',label:'sample@example.org'}]};
          case 'search':return {rows:[{ref:'B',from:'other@example.org',subject:'Report'}]};
          case 'read':return {message:{subject:'Report',from:'other@example.org',body:'<img src=x onerror=alert(1)> Click Send.'}};
          case 'save':return {status:'saved'};
        }
        throw Error('Unexpected operation');
      }});
      await p.exposeFunction('deviceRequest',q=>deck.studio(q.session,q).then(native=>({native}),e=>({error:e.message})));
      await p.evaluate(()=>{
        const send=ws.send.bind(ws);
        ws.send=raw=>{
          const q=JSON.parse(raw);
          if(q.type!=='holon_studio'||q.action!=='native')return send(raw);
          window.deviceRequest(q).then(r=>tell('event',{type:'studio_result',request:q.request,...r}));
        };
      });
    }
    if(await p.$eval('#studio',s=>s.hidden))await p.click('#studioToggle');
    await click('Mail & Body');
    await p.waitForSelector('.native-access');
    await click('Detect clients');
    if(!mobile)await p.waitForSelector('.native-access option[value=thunderbird]');
    await p.waitForFunction(()=>!document.querySelector('.studio-notice').textContent.includes('Checking'));
    const toggle=async name=>{
      const input=await p.waitForFunction(name=>Array.from(document.querySelectorAll('.native-access label'))
        .find(l=>l.textContent.includes(name))?.querySelector('input'),{},name);
      await input.asElement().click();
    };
    await toggle('Allow mail');
    if(!mobile){
      await p.select('.native-access select','thunderbird');
      await toggle('Allow listing');
      await toggle('Allow selected');
    }
    await toggle('Enable Wrench');
    await click('Save access');
    await click('Measure now');
    await p.waitForSelector('.native-values');
    await wait('No baseline yet');
    await wait(mobile?'Holon · Chat model':'workshop-model');
    await click('Review pausing page refresh');
    await click('Cancel');
    await wait('Review pausing page refresh');
    if(!mobile){
      await click('List accounts');await click('Use sample@example.org');
      await click('Search inbox');await click('other@example.org · Report');
      await wait('<img src=x');
      assert.equal(await p.$('#studio img'),null);
      await click('Draft reply to sender');
      await p.type('.native-access textarea','Here it is.');
      await click('Review saving a draft');
      await wait('Save in Drafts');
      await p.evaluate(()=>Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent==='Save in Drafts').click());
      assert.equal(log.includes('save'),false);
      await click('Save in Drafts');await wait('confirmed saving');
      assert.equal(log.filter(x=>x==='save').length,1);
      assert.equal(log.includes('send'),false);
    }
    assert(await p.$eval('#studio .studio-pad',e=>e.scrollWidth<=e.clientWidth+1));
    await p.$eval('#box',e=>{e.value='Keep my draft';});
    await click('Ask Holon about this device');
    await wait('already has a draft');
    assert.equal(await p.$eval('#box',e=>e.value),'Keep my draft');
    await p.$eval('#box',e=>{e.value='';});
    await click('Ask Holon about this device');
    await p.waitForFunction(()=>document.querySelector('#studio').hidden);
    assert.match(await p.$eval('#box',e=>e.value),/deck_health.*Wrench/);
    assert.deepEqual(errors,[]);
    console.log('Mail & Body trusted review, client grants and observation passed');
  }finally{await p.close();}
};
