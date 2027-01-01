'use strict';
const assert=require('node:assert/strict');
const {create}=require('../../image/classes/deck-container/holon-life.cjs');

module.exports=async function living(browser,base,mobile,temp){
  const p=await browser.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(9000);
  await p.setViewport({width:mobile?360:1180,height:840,isMobile:!!mobile,hasTouch:!!mobile});
  const click=async title=>{
    const target=await p.waitForFunction(title=>[...document.querySelectorAll('#studio button')].find(
      b=>b.innerText===title&&!b.disabled&&b.getClientRects().length)||false,{},title);
    await target.asElement().click();
  };
  const wait=phrase=>p.waitForFunction(phrase=>document.querySelector('#studio').innerText.includes(phrase),{},phrase);
  try {
    await p.goto(base+'/?theme=ghost');
    await p.waitForFunction(()=>window.holon.state().link&&!document.querySelector('#studioToggle').disabled);
    if(!mobile){
      let at=Date.UTC(2027,0,20,15);
      const service=create({dir:temp,now:()=>at,status:()=>({available:true,where:'host'}),
        beat:()=>({skills:[],enabled:true,zone:'UTC'})});
      const session=await p.evaluate(()=>window.holon.state().session);
      const {key}=service.studio(session,{op:'hook',id:'usb',metric:'temperature',rev:0});
      for(let i=0;i<26;i++){at+=60000;service.ingress(key,{value:23+i*.11});}
      await p.exposeFunction('lifeRequest',q=>({life:service.studio(q.session,q)}));
      await p.evaluate(()=>{
        const send=ws.send.bind(ws);
        ws.send=raw=>{
          const q=JSON.parse(raw);
          if(q.type!=='holon_studio'||q.action!=='life')return send(raw);
          window.lifeRequest(q).then(r=>tell('event',{type:'studio_result',request:q.request,...r}));
        };
      });
    }
    if(await p.$eval('#studio',s=>s.hidden))await p.click('#studioToggle');
    await click('Living Deck');await wait('What this deck can do');
    await click('Senses');await wait('Local sources');
    if(!mobile)await p.waitForSelector('.life-curve');
    await click('Dreams');await wait('Overnight review');
    await click('Judgment');await wait('When to speak');
    await click('Standing Orders');await wait('Create an order');
    await p.type('#studio .studio-card input','Daily check');
    await p.select('#studio .studio-card select','daily');
    await click('Review grant');await wait('Grant on this device');
    await click('Grant on this device');await wait('Approved on this deck');
    await click('Revoke');await wait('Grant suspended');
    assert(await p.$eval('.studio-pane',v=>v.scrollWidth<=v.clientWidth+1));
    assert.deepEqual(errors,[]);
    console.log('Living Deck · Ghost, scopes, review and revocation passed');
  }finally{await p.close();}
};
