'use strict';
// Only model management is simulated. Exercise the shipped Settings panel
// against both dashboard builds without connecting to a real model service.
const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async function(browser,base,mobile){
  const p=await browser.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  try{
    p.setDefaultTimeout(8000);
    await p.setViewport({width:mobile?320:1280,height:mobile?690:870,isMobile:!!mobile,hasTouch:!!mobile});
    await p.goto(base+'/?theme=hadal');
    await p.waitForFunction(()=>window.holon.state().link&&!document.querySelector('#studioToggle').disabled);
    await p.evaluate(mobile=>{
      window.pickEvents=[];
      let installed=false,selected=null;
      const mock=q=>{
        pickEvents.push(q.op);
        if(q.op==='pull'){
          if(mobile&&!q.metered)throw Error('Missing metered confirmation');
          installed=true;
          return {message:'Installed.'};
        }
        if(q.op==='switch'){selected=q.id;return {message:'Test passed.'};}
        if(q.op==='restore'){selected=null;return {message:'Previous connection restored.'};}
        return {runtime:mobile?'This device':'LM Studio',metered:mobile,selected,
          host:{ram:12*2**30,available:6*2**30,disk:40*2**30},
          choices:[{id:'granite-tiny',name:'Granite 4.0 H Tiny',repo:'ibm-granite/granite-4.0-h-tiny-GGUF',
            quant:'Q4_K_M',context:8192,bytes:4230976352,need:5841589088,installed}]};
      };
      if(mobile){
        const orig=window.fetch.bind(window);
        window.fetch=(url,opts)=>url==='/api/smart-pull'?Promise.resolve(new Response(JSON.stringify(mock(JSON.parse(opts.body))))):orig(url,opts);
      }else{
        const orig=ws.send.bind(ws);
        ws.send=raw=>{
          const m=JSON.parse(raw);
          if(m.action!=='smartPull')return orig(raw);
          tell('event',{type:'studio_result',request:m.request,smart:mock(m)});
        };
      }
    },!!mobile);
    await p.waitForSelector('#studio:not([hidden]) .studio-hero');
    await p.click('#studioToggle');
    await p.click('#talkset');
    await p.click('#model-pull');
    const shown=txt=>p.waitForFunction(s=>document.querySelector('.smart-pull').innerText.includes(s),{},txt);
    await shown('Download');
    await shown('Recommended for this device');
    assert(await p.$eval('.smart-pull select',s=>getComputedStyle(s).whiteSpace==='nowrap'));
    assert.deepEqual(await p.evaluate(()=>pickEvents),['scan']);
    assert(await p.$eval('.smart-pull',d=>d.open&&d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=innerWidth+1));
    if(process.env.STUDIO_PICTURES)await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,(mobile?'android':'desktop')+'-smart.png')});
    await p.click('.smart-pull .primary');await shown('Test & switch');
    assert.deepEqual(await p.evaluate(()=>pickEvents),['scan','pull','scan']);
    await p.click('.smart-pull .primary');await shown('Test passed');
    await p.click('.smart-body .smart-head button:last-child');await shown('Previous connection restored.');
    assert.deepEqual(await p.evaluate(()=>pickEvents),['scan','pull','scan','switch','scan','restore','scan']);
    assert.deepEqual(errors,[]);
    console.log('Smart Pull · fit, explicit transfer, test, switch and restore passed');
  }finally{await p.close();}
};
