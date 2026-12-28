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
  }finally{
    if(page)page.close();
    for(const fn of undo)fn();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
