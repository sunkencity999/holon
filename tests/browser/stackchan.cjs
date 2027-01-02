// Exercise the actual studio renderer. Only the robot receipts are synthetic.
const assert=require('node:assert/strict');
module.exports=async function checkBody(page,go,text,mobile){
  await go('yako');
  await page.evaluate(()=>{
    const old=ws.send.bind(ws);
    const settings={character:'sage',led_color:'cyan',volume:52,led_brightness:175,idle_anim:true,
      thinking_anim:true,boot_chime:true,inverted:false,voice:false,ambient:true,remote:true,id:1,channel:1};
    const inventory={attached:['123456abcdef'],selected:'123456abcdef',known:['123456abcdef'],package:true,transport:'usb'};
    window.bodySent=[];window.bodyOptions={sensors:true,speech:{engine:"system",profile:"neutral",voice:"default",words:"",rate:100,pitch:100,pause:120,clear:false,sync:false}};
    ws.send=raw=>{
      const data=JSON.parse(raw);
      if(data.action!=='buddy')return old(raw);
      window.bodySent.push(data.op);
      if(data.op==='options')Object.assign(window.bodyOptions,data.settings);
      if(data.op==='save')Object.assign(settings,data.settings);
      const buddy={connected:true,protocol:2,firmware:'1.20.0',settings,inventory,radio:true,age:50,count:22,yaw:13,pitch:31,
        turns:1,plays:1,phase:'ready',light:1200,moved:0,battery:87,options:window.bodyOptions};
      setTimeout(()=>ws.onmessage({data:JSON.stringify({type:'studio_result',request:data.request,buddy})}),15);
    };
  });
  await text('StackChan');
  await page.waitForFunction(()=>document.querySelector('.buddy-live')?.innerText.includes('Battery 87%'));
  assert.deepEqual(await page.evaluate(()=>window.bodySent),['status']);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.buddy-controls select')].find(x=>x.parentElement.textContent.includes('Public web')).value),'auto');
  await page.evaluate(()=>[...document.querySelectorAll('.buddy-controls label')].find(x=>x.textContent.includes('Read chats')).querySelector('input').click());
  await page.waitForFunction(()=>window.bodyOptions.voiceContext===true);
  await page.waitForFunction(()=>!document.querySelector('.buddy-controls input[aria-label="Volume"]').disabled);
  await page.$eval('.buddy-speech',node=>{
    node.open=true;
    const speed=node.querySelector('[aria-label="Speed"]');
    speed.value=93;speed.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await text('Save voice');
  await page.waitForFunction(()=>window.bodyOptions.speech.rate===93);
  await page.waitForFunction(()=>document.querySelector('.studio-notice').textContent.includes('Voice confirmed'));
  assert.equal(await page.evaluate(()=>window.bodySent.includes('speak')),false);
  await page.$eval('.buddy-network',d=>{d.open=true;});
  for(const width of [320,1360]){
    await page.setViewport({width,height:830,isMobile:!!mobile,hasTouch:!!mobile});
    await page.waitForFunction(()=>document.querySelector('.studio-pane').clientWidth>0);
    const overflow=await page.$eval('.studio-pane',d=>d.scrollWidth-d.clientWidth);
    assert(overflow<=2,'StackChan overflow '+width+' +'+overflow);
  }
  if(!mobile){
    assert.equal(await page.$eval('.buddy-maintenance',d=>d.innerText.includes('Prepare factory')),false);
    await text('Update existing PRE Buddy');
    assert.equal(await page.evaluate(()=>window.bodySent.includes('manage')),false);
  }
  await page.$eval('.buddy-controls input[aria-label="Volume"]',d=>{d.value=37;d.dispatchEvent(new Event('input'));});
  await text('Apply changes');
  await page.waitForFunction(()=>document.querySelector('.studio-notice').textContent.includes('confirmed'));
  assert.equal(await page.evaluate(()=>window.bodySent.filter(x=>x==='save').length),1);
  await page.setViewport({width:390,height:830,isMobile:!!mobile,hasTouch:!!mobile});
  console.log('StackChan · narrow and wide layouts, no automatic writes, identity guard and readback passed');
};
