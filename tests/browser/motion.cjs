// Exercise the real theme renderer without recording audio or starting a job.
'use strict';
const assert=require('node:assert/strict');
module.exports=async function motion(p,theme){
  const result=await p.evaluate(async()=>{
    const ring=$('yk-ring'), c=ring.getContext('2d'), mic=$('mic');
    const state=holon.state(), rect=()=>JSON.stringify(mic.getBoundingClientRect());
    const show=presence=>{
      document.body.dataset.presence=presence;
      tell('paint',Object.assign({},state,{presence}));
    };
    // Compare the alpha, not the palette, of the inner track. Sample only
    // the rotating canvas, excluding the label, plate and outer light.
    function pattern(){
      const r=Math.min(ring.width,ring.height)/2-8*devicePixelRatio;
      const size=Math.ceil(r*.74);
      const data=c.getImageData(ring.width/2-size,ring.height/2-size,size*2,size*2).data;
      let value=0;
      for(let i=3;i<data.length;i+=4)value=(Math.imul(value,31)+data[i])>>>0;
      return value;
    }
    async function moves(initial){
      const end=performance.now()+1800;
      do {
        await new Promise(done=>setTimeout(done,95));
        if(initial!==pattern())return true;
      }while(performance.now()<end);
      return false;
    }
    // Allow the ResizeObserver to settle after the last viewport change.
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const before=rect(),ready=pattern();
    const moving=await moves(ready);
    show('thinking');
    const thinking=await moves(pattern());
    const cognition=['reflex','focus','plan','deep','reconsider','verify','reflect'].map(stage=>{
      tell('paint',Object.assign({},state,{presence:'thinking',cognition:stage}));
      return [pattern(),$('yk-en').textContent];
    });
    const cues=[];
    for(const phase of ['thinking','acting','asking','speaking','hearing']){
      show(phase);
      cues.push(getComputedStyle($('dot')).animationName);
    }
    tell('level',.6);
    const fill=document.querySelector('.yk-g .hot > *');
    const input=fill.style.width;
    show('offline');
    const reset=fill.style.width;
    show(state.presence);
    return {ready,moving,thinking,cognition,cues,input,reset,stationary:rect()===before};
  });
  assert(result.moving && result.thinking && result.stationary,theme+' dial '+JSON.stringify(result));
  assert.equal(new Set(result.cognition.map(x=>x[0])).size,7,theme+' reasoning cues');
  assert.deepEqual(result.cognition.map(x=>x[1]),['reflex','focused','planning','deep thought','rechecking','verifying','reflecting']);
  assert.deepEqual(result.cues,['scanning','scanning','awaiting','sending','receiving'],theme+' header');
  assert.deepEqual([result.input,result.reset],['60%','0%'],theme+' live level reset');
  await p.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  try {
    await p.waitForFunction(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
    const still=await p.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const ring=$('yk-ring'), c=ring.getContext('2d'), state=holon.state();
      document.body.dataset.presence='acting';
      tell('paint',Object.assign({},state,{presence:'acting'}));
      const original=c.clearRect;
      let draws=0;
      c.clearRect=function(...args){draws++;original.apply(this,args);};
      await new Promise(done=>setTimeout(done,145));
      delete c.clearRect;
      const result=[draws,getComputedStyle($('dot')).animationName,$('yk-en').textContent];
      document.body.dataset.presence=state.presence;
      tell('paint',state);
      return result;
    });
    assert.deepEqual(still,[0,'none','acting'],theme+' reduced motion');
  }finally{
    await p.emulateMediaFeatures([]);
  }
  return result.ready;
};
