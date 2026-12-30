'use strict';
const assert=require('node:assert/strict');
// Desktop uses the dashboard's mock socket. Android uses the actual Kotlin
// backend. No request here ever contacts the user's configured model.
module.exports=async function(browser,base,mobile){
  const p=await browser.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  try{
    p.setDefaultTimeout(10000);
    await p.setViewport({width:mobile?320:1440,height:mobile?710:940,isMobile:!!mobile,hasTouch:!!mobile});
    await p.goto(base+'/?theme=yako');
    await p.waitForFunction(()=>window.holon.state().link&&!document.querySelector('#studioToggle').disabled);
    if(!mobile)await p.evaluate(()=>{
      const model={id:'one',rev:0,model:'Local test mind',type:'openai',caps:{tools:true,vision:true},
        support:{sampling:true,local:true,reasoning:'effort'},context:{tokens:301251,source:'server'},limit:52000,
        policy:{mode:'auto',adaptive:true,tracking:true,temperatures:{control:.15,tools:.3,code:.35,research:.45,reflection:.5,chat:.65,creative:.8}},
        stats:{requests:7,first:270,speed:102,thinking:6,calls:10,succeeded:7},issues:[],proposal:{task:'tools',value:.2}};
      const orig=ws.send.bind(ws);
      ws.send=raw=>{
        const m=JSON.parse(raw);
        if(m.action!=='mind')return orig(raw);
        if(m.op==='apply'){model.trial={baseline:model.stats};model.proposal=null;}
        if(m.op==='restore')model.trial=null;
        if(m.op==='save'){model.policy=m.policy;model.rev++;}
        tell('event',{type:'studio_result',request:m.request,mind:model});
      };
    });
    const click=async t=>{
      await p.waitForFunction(t=>Array.from(document.querySelectorAll('#studio button')).some(b=>!b.disabled&&b.textContent===t),{},t);
      await p.evaluate(t=>Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent===t).click(),t);
    };
    if(mobile){
      if(await p.$eval('#studio',s=>s.hidden))await p.click('#studioToggle');
      await click('Home');await click('Mind');
    }else{
      await p.focus('.yk-g[role=button]');await p.keyboard.press('Enter');
    }
    await p.waitForSelector('.mind-instrument');
    if(!mobile){
      await click('Start trial');await click('Restore previous settings');
    }
    const fits=()=>p.evaluate(()=>['.studio-pane','.mind-form','.mind-instrument'].every(k=>{
      const el=document.querySelector(k);return el.scrollWidth<=el.clientWidth+1;
    }));
    assert(await fits(),'Mind must fit the visible deck');
    if(process.env.HOLON_PANEL_CAPTURE)await p.screenshot({path:process.env.HOLON_PANEL_CAPTURE});
    assert.equal(await p.$$eval('.mind-values input',items=>items.length),7);
    assert.deepEqual(await p.$$eval('#mindMode option',items=>items.map(i=>i.textContent)),
      ['Adaptive','Reflex','Deliberate','Deep','Model native']);
    await p.select('#mindMode','default');
    assert(await p.$eval('#mindAdapter',el=>el.closest('details').hidden));
    await p.select('#mindMode','deliberate');
    await p.$eval('#mindAdapter',el=>{el.closest('details').open=true;});
    await p.select('#mindAdapter','guide');
    assert.equal(await p.$$eval('.mind-targets input',items=>items.length),9);
    assert(await fits(),'Expanded targets should remain within the pane');
    await p.$eval('.mind-targets input',el=>el.value='24');
    await p.$eval('.mind-values input',el=>el.value='0');
    await click('Save settings');
    await p.waitForFunction(()=>document.querySelector('#studio').textContent.includes('Saved for this model'));
    await click('Refresh');
    await p.waitForFunction(()=>document.querySelector('.mind-values input').value==='0.00');
    assert.deepEqual(await p.evaluate(()=>[document.querySelector('#mindMode').value,
      document.querySelector('#mindAdapter').value,document.querySelector('.mind-targets input').value]),
      ['deliberate','guide','24']);
    await click('Heartbeat');
    await p.waitForFunction(()=>document.querySelector('#studio h2').textContent==='Heartbeat');
    assert.deepEqual(errors,[]);
    console.log('Mind panel, geometry, model-specific controls and navigation passed');
  }finally{await p.close();}
};
