// Opt-in smoke on a disposable online emulator after upgrade.js. The only
// remote visit is example.org. This never chooses a Home app or a real device.
'use strict';
const assert=require('node:assert/strict');
const {emulator,open,sleep}=require('./reach');
(async()=>{
  const dev=emulator(),undo=[];
  let page;
  try{
    page=await open(dev,undo);
    assert(page && await page.wait("window.holon && window.holon.state().link && !document.querySelector('#studioToggle').disabled"));
    const click=name=>page.ev("Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent==="+JSON.stringify(name)+").click()");
    await page.ev("document.querySelector('#studio').hidden && document.querySelector('#studioToggle').click()");
    await click('Web');
    assert(await page.wait("!!document.querySelector('.web-address input')"));
    assert(await page.ev('!!(HOLON.webWindow && WINDOW)'));
    await sleep(350);dev.picture('web-start');
    await page.ev("document.querySelector('.web-address input').value='https://example.org/'");
    await click('Open');
    const filename='/sdcard/holon-web-smoke.xml';
    undo.push(()=>dev.quiet('rm -f '+filename));
    let button;
    for(let i=0;i<5 && !button;i++){
      await sleep(750);
      const xml=dev.quiet('uiautomator dump '+filename+' >/dev/null && cat '+filename);
      if(xml.includes('Example Domain'))button=/text="Copy to deck"[^>]+bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(xml);
    }
    assert(button,'No compatible browser profile or example page');
    assert(dev.quiet('dumpsys activity activities').includes('org.holon.deck/.WebActivity'));
    dev.picture('web-site');
    const [,x1,y1,x2,y2]=button.map(Number);
    dev.adb('shell','input','tap',String(Math.floor((x1+x2)/2)),String(Math.floor((y1+y2)/2)));
    assert(await page.wait("document.querySelector('.web-copy').innerText.length > 30"));
    assert(await page.ev("document.querySelector('.web-paper small').innerText.startsWith('https://example.org/')"));
    const excerpt=await page.ev("document.querySelector('.web-copy').textContent.slice(0,30)");
    const stored=JSON.stringify((await page.ask('GET','/studio')).body);
    assert(stored.includes('https://example.org/'));
    assert(!stored.includes(excerpt));
    console.log('Android live profile, native copy, source label and unsaved clip passed');
    // Real native view, deck protocol, Android planner and receipt. Only the
    // provider is a fixture. Do not use anyone's configured model or account.
    const model=await require('../browser/fake-mind').fakeMind();
    const port=model.address().port;
    dev.adb('reverse','tcp:'+port,'tcp:'+port);
    undo.push(()=>{dev.adb('reverse','--remove','tcp:'+port);model.close();});
    const wired=await page.ask('PUT','/api/mind',{type:'openai',base_url:'http://127.0.0.1:'+port+'/v1',model:'fake-mind'});
    assert.equal(wired.status,200);
    model.observations=[];
    await click('Pilot');
    assert(await page.wait("!!document.querySelector('.pilot-form textarea')"));
    await page.ev("document.querySelector('.pilot-form textarea').value='Check example domain'");
    await click('Start Pilot');
    assert(await page.wait("document.querySelector('#studio').textContent.includes('Example observation complete')",30000),
      await page.ev("document.querySelector('#studio').textContent.slice(-300)"));
    assert.equal(model.observations.length,2);
    const observations=model.observations.map(raw=>JSON.parse(raw.slice(raw.indexOf("\n")+1)));
    for(const entry of observations){
      assert.equal(entry.origin,"https://example.org");
      assert(entry.observed.text.length>30);
    }
    assert.deepEqual(observations[0].steps,[]);
    assert.deepEqual(observations[1].steps,["down"]);
    assert.deepEqual(model.tools,[]);
    await sleep(1200);
    dev.adb('shell','input','keyevent','KEYCODE_BACK');
    assert(await page.wait("document.querySelector('#studio').textContent.includes('Example observation complete')"));
    const runs=Object.values((await page.ask('GET','/studio')).body.spaces).find(s=>s.web&&s.web.runs).web.runs;
    assert.equal(runs[0].status,'reported');
    assert.deepEqual(runs[0].steps,['down']);
    console.log('Android Pilot observed, scrolled, observed again and recorded its report');
  }finally{
    if(page)page.close();
    for(const fn of undo)fn();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
