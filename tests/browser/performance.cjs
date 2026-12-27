// A real dashboard against a disposable harness. Gate correctness and work
// counts only. Elapsed milliseconds depend on hardware, load and browser.
'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const puppeteer=require(process.env.HOLON_PUPPETEER);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run(){
  const app=spawn(process.env.HOLON_PYTHON||'python3',[path.join(__dirname,'dashboard_env.py')]);
  let browser;
  try{
    const boot=await new Promise((resolve,reject)=>{
      app.stdout.once('data',d=>resolve(JSON.parse(d)));
      app.once('error',reject);
      app.once('exit',()=>reject(Error('Dashboard failed to start')));
    });
    browser=await puppeteer.launch({executablePath:process.env.HOLON_CHROME,headless:true,
      args:(process.env.HOLON_CHROME_ARGS||'').split(/\s+/).filter(Boolean)});
    const p=await browser.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.setViewport({width:1360,height:850});
    await p.evaluateOnNewDocument(()=>{
      window.count={};
      const ctx=CanvasRenderingContext2D.prototype;
      for(const name of ['clearRect','stroke']){
        const original=ctx[name];
        ctx[name]=function(...args){
          count[name]=(count[name]||0)+1;
          return original.apply(this,args);
        };
      }
      document.addEventListener('holon:paint',()=>count.paints=(count.paints||0)+1);
      document.addEventListener('holon:event',e=>{
        if(e.detail.type==='token')count.events=(count.events||0)+1;
      });
    });
    async function open(theme){
      const calls=[];
      const on=request=>calls.push(new URL(request.url()).pathname);
      p.on('request',on);
      await p.goto('http://127.0.0.1:'+boot.ambient+'/?theme='+theme);
      await p.waitForFunction(()=>window.holon.state().link&&!document.getElementById('studioToggle').disabled);
      await pause(350);
      p.off('request',on);
      for(const route of ['/voice','/identity'])assert.equal(calls.filter(u=>u===route).length,1,theme+' '+route);
    }
    async function measure(ms){
      await p.evaluate(()=>{count={};});
      await pause(ms);
      return p.evaluate(()=>count);
    }
    await open('yako');
    const idle=await measure(1000);
    console.log('Yako, one second at rest',idle);
    assert(idle.stroke>0 && idle.stroke<600);
    await p.evaluate(()=>window.holon.idle.show());
    assert(await p.evaluate(()=>window.holon.idle.on()));
    assert.equal((await measure(300)).stroke||0,0,'No work behind the idle face');
    await p.evaluate(()=>window.holon.idle.hide());
    await p.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await pause(125);
    assert.equal((await measure(300)).stroke||0,0,'Reduced motion has no frame loop');
    await p.emulateMediaFeatures([]);
    const history=await p.evaluate(()=>{
      log.textContent='';
      const t=performance.now();
      showHistory(Array.from({length:40},(_,i)=>({role:i%2?'assistant':'user',
        content:'The shape of the water, the colour of the light. '.repeat(20)})));
      return {ms:performance.now()-t,n:log.children.length};
    });
    console.log('Restore',history);
    assert.equal(history.n,40);
    assert(await p.evaluate(()=>{
      log.textContent='';
      meta('Temporary warning','warn');
      showHistory([{role:'user',content:'a previous message'}]);
      return log.querySelector('.turn').textContent==='a previous message';
    }),'Startup warnings must not suppress history');
    await p.evaluate(()=>{
      log.textContent='';
      showHistory(Array.from({length:40},()=>({role:'user',content:'read this line'})));
    });
    const pos=await p.evaluate(()=>{
      log.scrollTop=120;
      const before=log.scrollTop;
      document.querySelector('#studioToggle').click();
      const opened=!document.querySelector('#studio').hidden;
      document.querySelector('#studioToggle').click();
      return [before,log.scrollTop,opened];
    });
    assert.deepEqual(pos,[120,120,true],'Read, check Home, return to same place');
    const samples=await p.evaluate(async()=>{
      const out=[],part=' A small fragment of a longer response.';
      for(let k=0;k<4;k++){
        count={};log.textContent='';S.busy=true;
        const start=performance.now();
        for(let i=0;i<200;i++)onEvent({type:'token',content:part});
        onEvent({type:'done',stats:{eval_count:200}});
        const ms=Math.round((performance.now()-start)*10)/10;
        await new Promise(r=>setTimeout(r,40));
        out.push({ms,paints:count.paints,events:count.events,intact:log.firstChild.textContent===part.repeat(200)});
      }
      return out;
    });
    console.log('Stream, 200 fragments per run',samples);
    for(const run of samples)assert(run.paints>0 && run.paints<=3 && run.events===200 && run.intact);
    await open('hadal');
    const home=await p.evaluate(()=>{
      const times=[];
      count={};
      for(let i=0;i<8;i++){
        const t=performance.now();
        document.querySelector('.studio-nav button').click();
        void document.body.offsetHeight;
        times.push(Math.round((performance.now()-t)*10)/10);
      }
      return {times,strokes:count.stroke||0};
    });
    console.log('Open Home again',home);
    assert.equal(home.strokes,0,'Reuse the same illustration');
    // The first local workspace request fails. Retry Home, then return
    // to the existing conversation without reloading the document.
    await p.evaluateOnNewDocument(()=>{
      const real=window.fetch;
      let once=true;
      window.fetch=(url,opts)=>{
        if(once && url==='/studio'){once=false;return Promise.reject(Error('offline'));}
        return real(url,opts);
      };
    });
    await open('hadal');
    const hidden=()=>p.$eval('#studio',el=>el.hidden);
    assert(await hidden());
    await p.evaluate(()=>{
      // A disposable workspace and an unavailable feed, with no public requests.
      const oldFetch=window.fetch;
      window.fetch=(url,init)=>{
        if(url!=='/studio')return oldFetch(url,init);
        if(init.method==='PUT'){
          window.attempt=JSON.parse(init.body).spaces[talkingIn].social.attempted;
          return Promise.resolve(new Response('{"rev":2}'));
        }
        return Promise.resolve(new Response(JSON.stringify({version:1,rev:1,spaces:{
          [talkingIn]:{social:{sources:['hn'],auto:true}}
        }})));
      };
      window.reads=0;
      const send=ws.send.bind(ws);
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.action!=='feed')return send(raw);
        window.reads++;
        setTimeout(()=>tell('event',{type:'studio_result',request:q.request,error:'Unavailable'}),50);
      };
    });
    await p.click('#studioToggle');
    await p.waitForSelector('#studio:not([hidden]) .studio-hero');
    await p.waitForFunction(()=>window.attempt>0);
    await p.evaluate(()=>tell('linked',{}));
    assert.equal(await p.evaluate(()=>window.reads),1,'A failed hourly read does not repeat on reconnect');
    await p.click('#studioToggle');
    assert(await hidden(),'The Home retry leaves Chat reachable');
    assert.deepEqual(errors,[]);
  }finally{
    app.kill();
    if(browser)await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
