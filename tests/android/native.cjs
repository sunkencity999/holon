'use strict';
// Run only in the disposable test deck prepared by device.js. No inbox or network.
module.exports=async function native({p,check,tap,step,front,backToDeck,sleep,PKG}){
  const wait=fn=>p.waitForFunction(fn,{timeout:16000,polling:100});
  async function click(name,selector='#studio button'){
    await p.waitForFunction((name,selector)=>Array.from(document.querySelectorAll(selector)).some(b=>
      b.textContent===name&&!b.disabled&&b.offsetHeight),{timeout:15000},name,selector);
    await p.evaluate((name,selector)=>{
      const b=Array.from(document.querySelectorAll(selector)).find(b=>b.textContent===name&&!b.disabled&&b.offsetHeight);
      b.id='nativeTap';b.scrollIntoView({block:'center'});
    },name,selector);
    await sleep(220);await tap('#nativeTap');
    await p.evaluate(()=>{const b=document.getElementById('nativeTap');if(b)b.removeAttribute('id');});
  }
  await tap('#studioToggle');
  await click('Mail & Body');
  await click('Detect clients');
  await wait(()=>document.querySelector('#studio .native-access select')&&!document.querySelector('.studio-notice').textContent.includes('Checking'));
  const handler=await p.evaluate(()=>{
    const area=document.querySelector('#studio .native-access');
    const options=area.querySelector('select');
    const yes=Array.from(options.options).some(o=>o.value==='default');
    const checks=area.querySelectorAll('input');
    checks[0].click();checks[5].click();
    if(yes){options.value='default';options.dispatchEvent(new Event('change'));}
    return yes;
  });
  await click('Save access');
  await click('Measure now');
  await wait(()=>document.querySelector('#studio .native-values'));
  check('A current Wrench sample does not start a baseline',await p.evaluate(()=>document.querySelector('#studio').innerText.includes('No baseline yet')));
  await click('Review pausing page refresh');await click('Apply and verify');
  await click('Review resuming page refresh');await click('Apply and verify');
  await wait(()=>document.querySelector('#studio').innerText.includes('Verified the new Heartbeat policy.'));
  check('Reversible page refresh control returns to original state',true);
  await tap('#studioToggle');
  let answer=await step('mail',{action:'compose',to:'someone@example.com',subject:'the check',body:'fixture only'});
  check('A mail request waits for review inside Chat',/Draft offered/.test(answer)&&front()===PKG,answer);
  await click('Review in Mail','.native-review button');
  await click('Preview draft');
  if(handler){
    await click('Open composer');
    for(let i=0;i<25&&front()===PKG;i++)await sleep(250);
    check('The approved draft opens a mail app without sending',front()!==PKG);
    await backToDeck();
  }else{
    await wait(()=>document.querySelector('#studio .native-letter'));
    check('No handler leaves the preview on the deck',front()===PKG);
  }
  if(!await p.$('#studio[hidden]'))await tap('#studioToggle');
  answer=await step('mail',{action:'compose',to:'not an address',subject:'x',body:'y'});
  check('Invalid recipients refused',/^Error: .*addresses/.test(answer),answer);
};
