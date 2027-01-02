// Exercise the real Chat renderer with synthetic replies. All off-deck traffic
// is intercepted, including the player, so this never needs a live video.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

module.exports=async function checkMedia(browser,base,mobile) {
  const page=await browser.newPage();
  // Stand in for YouTube's watch page in a *different* tab. Interception on
  // the dashboard alone would not cover network requests made by that tab.
  const watch=require('node:http').createServer((req,res)=>res.end('Next video'));
  await new Promise(resolve=>watch.listen(0,'127.0.0.1',resolve));
  const suggested='http://127.0.0.1:'+watch.address().port+'/watch?v=defD123_4-z';
  const requests=[],errors=[];
  const movie='https://media.example/tide.mp4?quality=high&lang=en';
  const picture='https://media.example/sonar.PNG';
  const frame='https://www.youtube-nocookie.com/embed/abcD123_4-z?playsinline=1&start=83';
  const image=fs.readFileSync(path.join(__dirname,'../../image/classes/deck-container/ambient/icons/holon-256.png'));
  // A silent local clip can exercise decoding on browsers that ship H.264.
  const video=process.env.HOLON_MEDIA_FIXTURE && fs.readFileSync(process.env.HOLON_MEDIA_FIXTURE);
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  page.on('request',r=>{
    if(r.url()===base+'/media' && r.method()==='POST')return r.respond({contentType:'application/json',
      body:JSON.stringify([{url:frame,title:'Deep sea'},{url:picture,title:'Octopus'}])});
    if(r.url().startsWith(base+'/'))return r.continue();
    requests.push({url:r.url(),referer:r.headers().referer || undefined});
    if(r.url()===frame)return r.respond({contentType:'text/html',body:
      '<!doctype html><title>Player</title><style>body{display:grid;place-items:center;height:90vh}</style>'+
      '<a target="_blank" rel="noopener" href="'+suggested+'">Suggested video</a>'});
    if(r.url().split("?")[0]===picture)return r.respond({contentType:'image/png',body:image});
    // Without a clip the test below releases the request after inspecting
    // the controls. An immediate abort can remove the element before $eval.
    if(r.url()===movie)return video ? r.respond({contentType:'video/mp4',body:video}) : undefined;
    return r.abort();
  });
  const count=selector=>page.$$eval(selector,nodes=>nodes.length);
  const click=async selector=>{
    try { await page.click(selector); }
    catch(error) { throw new Error('Media control '+selector+' at '+page.viewport().width+'px',{cause:error}); }
  };
  const fits=()=>page.evaluate(()=>[log,document.documentElement,...document.querySelectorAll('.crt:not([hidden])')]
    .every(n=>n.scrollWidth<=n.clientWidth+1));
  try {
    for(const [look,width,height] of [['hadal',1160,820],['yako',320,640],['plain',390,830]]) {
      await page.setViewport({width,height,isMobile:!!mobile,hasTouch:!!mobile});
      await page.goto(base+'/?theme='+look);
      await page.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
      if(await page.$('#studio:not([hidden])'))await click('#studioToggle');
      requests.length=0;
      await page.evaluate(({movie,picture})=>{
        log.textContent='';
        showHistory([
          {role:'user',content:movie},
          {role:'assistant',content:['`'+picture+'`','> '+movie,'```',movie,'```',
            'http://host.example/sea.mp4 https://127.0.0.1/a.png https://host.local/b.png',
            'https://user:pass@h.example/secret.png https://[::1]/f.mp4 https://host.example:4444/a.gif',
            'https://youtube.com.example/watch?v=abcD123_4-z https://youtu.be/short'].join('\n')},
          {role:'assistant',content:'![Sonar]('+picture+')'}
        ]);
        speak('Watch [Tide study](https://youtu.be/abcD123_4-z?t=1m23s&si=ignored) or ');
        speak('[the field recording]('+movie+'). https://www.youtube.com/watch?v=abcD123_4-z&t=83');
      },{movie,picture});
      assert.equal(await count('section.crt'),1);
      await page.evaluate(()=>settle());
      assert.equal(await count('section.crt'),2);
      assert.equal(await page.$eval('.crt:nth-last-child(1) .crt-channel',n=>n.textContent),'1 / 2');
      await page.evaluate(()=>document.querySelector('.crt-load').click());
      assert.equal(await count('#log img,#log video,#log iframe'),0);
      assert.deepEqual(requests,[]);
      assert(await fits(),look+' idle');
      await click('section.crt:last-child .crt-load');
      await page.waitForFunction(()=>document.querySelector('.crt-note').textContent.includes('Source'));
      assert.deepEqual(requests,[{url:frame,referer:base+'/'}]);
      assert(await page.$eval('.crt iframe',n=>n.clientWidth>=200 && n.clientHeight>=200 &&
        n.sandbox.contains('allow-popups') && !n.sandbox.contains('allow-popups-to-escape-sandbox') &&
        ![...n.sandbox].some(s=>s.startsWith('allow-top-navigation')) && !n.allow.includes('autoplay')));
      assert(await fits(),look+' player');
      if(!await page.$('.crt-wide'))await click('.crt-expand');
      assert.equal(await count('.crt-wide iframe'),1);
      await page.keyboard.press('Escape');
      assert.equal(await count('iframe'),1);
      assert.equal(requests.length,1);
      if(width===1160){
        // Escape returns the player from the top layer to inline layout.
        // Activating a cross-origin link via mouse coordinates during that
        // transition can miss it or strand the mouse-up when the tab hides.
        await page.waitForSelector('dialog.crt-screen[open]:not(.crt-wide) iframe',{visible:true});
        const player=page.frames().find(f=>f.url()===frame);
        await player.waitForSelector('a',{visible:true});
        const [target]=await Promise.all([
          browser.waitForTarget(t=>t.url()===suggested,{timeout:10000}),
          // The popup hides the deck and disposes this iframe. Let Chrome
          // acknowledge the evaluation before it follows the link.
          player.$eval('a',link=>{ requestAnimationFrame(()=>link.click()); })
        ]);
        const tab=await target.page();
        assert.equal(await tab.evaluate(()=>window.opener===null),true);
        await tab.close();
        await page.bringToFront();
        await page.waitForFunction(()=>!document.hidden);
        assert.equal(new URL(page.url()).origin,base);
      }
      // A foreground tab triggers Holon's normal unload-on-hide. A
      // background tab leaves the original player open until Close.
      if(await count('.crt iframe'))await click('.crt-close');
      assert.equal(await count('iframe'),0);
      await click('.crt-next');
      const pending = !video && page.waitForRequest(movie);
      await click('section.crt:last-child .crt-load');
      assert.deepEqual(await page.$eval('.crt video',n=>[n.src,n.controls,n.autoplay,n.playsInline]),[movie,true,false,true]);
      if(video) {
        await page.waitForFunction(()=>document.querySelector('.crt video').videoWidth>0);
        await page.$eval('.crt video',n=>n.play());
        await page.waitForFunction(()=>document.querySelector('.crt video').currentTime>0);
      } else {
        await (await pending).abort();
        await page.waitForSelector('.crt-stage span');
      }
      await page.evaluate(()=>tell('stop',{}));
      assert.equal(await count('dialog.crt'),0);
      await click('section.crt .crt-load');
      await page.waitForFunction(()=>document.querySelector('.crt img').naturalWidth===256);
      assert.deepEqual(requests.at(-1),{url:picture,referer:undefined});
      assert(await fits(),look+' image');
      await page.evaluate(()=>tell('session',{session:'next'}));
      assert.equal(await count('dialog.crt'),0);
      requests.length=0;
      const second=picture+"?test="+look;
      const intent=await page.evaluate(()=>[
        "Find me three videos of deep-sea exploration and some photographs. Show them in the deck.",
        "Show me this https://media.example/reef.jpg","How do I play a video?",
        "Don't load any photos","Find me videos, links only","Review my video code","Good morning"
      ].map(t=>window.holon.wantsMedia(t)));
      assert.deepEqual(intent,[true,true,false,false,false,false,false]);
      await page.evaluate(({frame,picture})=>{
        log.textContent='';
        tell('turn',{media:true});
        onEvent({type:'holon_media',urls:[frame,picture,frame]});
        speak('Two views of the deep.');
        settle();
      },{frame,picture:second});
      assert.equal(await count('dialog.crt'),0);
      assert.deepEqual(requests,[]);
      await page.evaluate(()=>onEvent({type:'done'}));
      await page.waitForFunction(()=>document.querySelector('dialog.crt .crt-note')?.textContent.includes('Source'));
      assert.deepEqual(requests.map(r=>r.url),[frame]);
      assert.equal(await page.$eval('dialog.crt .crt-channel',n=>n.textContent),'1 / 2');
      assert.equal(await count('.crt-wide'),0);
      assert(await fits(),look+' delivered');
      if (mobile && look==='yako')assert.equal(await page.$eval('#yk-reading',b=>b.getAttribute('aria-pressed')),'true');
      await click('dialog.crt .crt-next');
      await page.waitForFunction(()=>document.querySelector('dialog.crt img').naturalWidth===256);
      assert.equal(await count('iframe'),0);
      assert.deepEqual(requests.map(r=>r.url),[frame,second]);
      await page.evaluate(({movie,picture})=>{
        tell('session',{});
        log.textContent='';
        showHistory([{role:'display',display:'media',urls:[movie,picture]},{role:'assistant',content:'Two views.'}]);
        for (const reason of ['unsolicited','steer','stop','abort','tap']) {
          if (reason==='tap')localStorage.setItem('holon.media','tap');
          tell('turn',{media:reason!=='unsolicited'});
          if(reason==='steer' || reason==='stop')tell(reason,{});
          speak('[Another view]('+picture+')');
          onEvent({type:'done',aborted:reason==='abort'});
        }
        localStorage.removeItem('holon.media');
      },{movie,picture});
      assert.equal(await count('section.crt'),6);
      assert.equal(await count('dialog.crt'),0);
      assert.equal(requests.length,2);
      if(!mobile) {
        await page.evaluate(()=>{
          log.textContent='';
          showHistory([{role:'display',display:'artifact',path:'/artifacts/deepsea.html'},
            {role:'assistant',content:'Open the artifact in the CRT viewer.'}]);
        });
        await page.waitForSelector('.crt-channel');
        assert.equal(await count('.turn.old p[hidden]'),1);
        assert.equal(await count('dialog.crt'),0);
        assert.equal(requests.length,2);
        await page.evaluate(()=>{
          tell('turn',{media:true});
          onEvent({type:'artifact',path:'/artifacts/deepsea.html'});
          speak('Deep sea.');
          onEvent({type:'done'});
        });
        await page.waitForFunction(()=>document.querySelector('dialog.crt .crt-note')?.textContent.includes('Source'));
        assert.deepEqual(requests.map(r=>r.url),[frame,second,frame]);
      }
      await page.evaluate(()=>{
        tell('stop',{});
        HOLON.youtube=false;
        speak('https://www.youtube.com/shorts/abcD123_4-z');settle();
      });
      assert.equal(await count('section.crt:last-child a.crt-load'),1);
    }
    assert.deepEqual(errors,[]);
    console.log('Media checks passed for history, streaming, click to load, isolated player, video, images and close');
  } finally { watch.close(); await page.close(); }
};
