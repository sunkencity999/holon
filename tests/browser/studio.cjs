// Use disposable data only. Set HOLON_ENGINE to the engine's installDist
// launcher for the same checks with Android's routes, memory and mobile UI.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const puppeteer=require(process.env.HOLON_PUPPETEER);
const mobile=process.env.HOLON_ENGINE;
(async()=>{
  const errors=[];
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'holon-studio-'));
  const system=mobile ? spawn(mobile,['--data',temp]) :
    spawn(process.env.HOLON_PYTHON||'python3',[path.join(__dirname,'dashboard_env.py')],{env:{...process.env,HOME:fs.realpathSync(temp),USERPROFILE:fs.realpathSync(temp)}});
  const boot=await new Promise((resolve,reject)=>{
    system.stdout.once('data',data=>resolve(JSON.parse(String(data))));
    system.once('error',reject);system.once('exit',()=>reject(Error('Startup failed')));
  });
  const base='http://127.0.0.1:'+(boot.port||boot.ambient);
  let browser,mind;
  try {
    if(mobile){
      mind=await require('./fake-mind').fakeMind();
      const response=await fetch(base+'/api/mind',{method:'PUT',headers:{'Content-Type':'application/json',Origin:base},
        body:JSON.stringify({type:'openai',base_url:'http://127.0.0.1:'+mind.address().port+'/v1',model:'fake-mind'})});
      assert.equal(response.status,200);
      fs.writeFileSync(path.join(temp,'memory','Workshop.md'),'A private archive for the example.');
    }
    const config=await (await fetch(base+'/settings')).json();
    const get=async()=> (await fetch(base+'/studio')).json();
    const put=async(doc,origin=base)=>fetch(base+'/studio',{method:'PUT',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(doc)});
    const unused=await get();
    assert.deepEqual(unused,{version:1,rev:0,spaces:{}});
    assert.equal((await put(unused,'https://invalid.example')).status,403);
    assert.equal((await put(unused)).status,200);
    assert.equal((await put(unused)).status,409);
    assert.equal((await put({...unused,rev:1,version:800})).status,400);
    assert.deepEqual(await get(),{...unused,rev:1});
    browser=await puppeteer.launch({executablePath:process.env.HOLON_CHROME,args:['--no-first-run',...(process.env.HOLON_CHROME_ARGS||'').split(' ').filter(Boolean)]});
    if(mobile){
      // The socket can be open and history visible before the mode list arrives.
      // Hold back only that frame. No prompt may be sent or discarded early.
      const bootPage=await browser.newPage();
      await bootPage.evaluateOnNewDocument(()=>{
        window.WebSocket=class extends WebSocket{
          constructor(...args){
            super(...args);
            window.socketAt=document.readyState;
            this.addEventListener('message',e=>{
              if(JSON.parse(e.data).type!=='holon_capabilities'||window.releaseModes)return;
              e.stopImmediatePropagation();
              window.releaseModes=()=>this.dispatchEvent(new MessageEvent('message',{data:e.data}));
            });
          }
        };
      });
      await bootPage.goto(base+'/?theme=yako');
      await bootPage.waitForFunction(()=>!!window.releaseModes);
      const pending=await bootPage.evaluate(()=>{
        box.value='Keep this draft';
        go.click();
        return [window.socketAt,window.holon.state().link,box.value,S.busy];
      });
      assert.notEqual(pending[0],'loading');
      assert.deepEqual(pending.slice(1),[false,'Keep this draft',false]);
      await bootPage.evaluate(()=>window.releaseModes());
      await bootPage.waitForFunction(()=>window.holon.state().link);
      assert(await bootPage.evaluate(()=>window.holon.canSubmit(box.value)));
      await bootPage.evaluate(()=>{box.value='';box.dispatchEvent(new Event('input'));});
      await bootPage.close();
    }
    if(!mobile)await require('./interactive.cjs')(browser,base,temp);
    await require('./media.cjs')(browser,base,mobile);
    const p=await browser.newPage();
    await p.setViewport({width:390,height:830,isMobile:!!mobile,hasTouch:!!mobile});
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    const text=async name=>{
      const ok=await p.evaluate(name=>{
        const b=Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent===name);
        if(b)b.click();return !!b;
      },name);
      assert(ok,'Missing '+name);
    };
    const waitFor=what=>p.waitForFunction(what=>document.querySelector('#studio').innerText.toLowerCase().includes(what.toLowerCase()),{},what);
    const go=async theme=>{
      await p.goto(base+'/?theme='+theme);
      await p.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
      if(theme==='plain'||theme==='yako')await p.click('#studioToggle');
      await p.waitForSelector('#studio:not([hidden]) .studio-hero').catch(async e=>{
        console.error('Home did not appear',await p.evaluate(()=>({theme:HOLON.theme,hidden:$('studio').hidden,
          linked:S.link,busy:S.busy,guide:!!window.holon.privateGuide,hasDraft:!!box.value,
          heading:$('studio').querySelector("h2")?.textContent,location:location.pathname})));
        throw e;
      });
    };
    await require('./stackchan.cjs')(p,go,text,mobile);
    await go("yako");
    await p.evaluate(isMobile=>{
      if(!isMobile){
        const old=ws.send.bind(ws);
        ws.send=raw=>{
          const q=JSON.parse(raw);
          if(q.action!=="machine")return old(raw);
          const machine={host:"darwin",where:"host",engine:"linux",screen:"elements",actions:["get_volume","set_volume","get_brightness","set_brightness","get_mute"]};
          setTimeout(()=>ws.onmessage({data:JSON.stringify({type:"studio_result",request:q.request,machine})}),5);
        };
      }
      const id="example",name=isMobile?"set_brightness":"set_volume";
      tell("event",{id,type:"tool_call",name,args:{private:"test0123"}});
      tell("event",{id,type:"tool_result",status:"done",output:JSON.stringify({state:"verified",action:name})});
    },!!mobile);
    await text("Native actions");
    await waitFor("Physical device");
    await waitFor("1 verified");
    assert.equal(await p.$eval("#studio",node=>node.innerText.includes("test0123")),false);
    if(mobile){
      await p.evaluate(()=>{
        const old=ws.send.bind(ws);
        ws.send=raw=>{
          const q=JSON.parse(raw);
          if(q.action!=="machine")return old(raw);
          ws.send=old;
          const machine={host:"android",where:"local",engine:"Android",actions:["display_status"],
            permissions:{write_settings:false},unavailable:["set_brightness"]};
          setTimeout(()=>ws.onmessage({data:JSON.stringify({type:"studio_result",request:q.request,machine})}),5);
        };
        const send=window.fetch;
        window.__requests=[];
        window.fetch=(url,opts)=>{
          if(url!=="/api/permission")return send(url,opts);
          window.__requests.push(JSON.parse(opts.body));
          return Promise.resolve(new Response("{}"));
        };
      });
      await text("Refresh");
      await p.waitForSelector("#doorwrite");
      assert.deepEqual(await p.evaluate(()=>window.__requests),[]);
      await text("Modify system settings");
      await waitFor("Allow Holon in Android");
      assert.deepEqual(await p.evaluate(()=>window.__requests),[{name:"write_settings"}]);
    }else{
      await waitFor("Display brightness");
      await text("Draft change");
      await waitFor("whole percentage");
      await p.type('#studio input[type="number"][max="100"]',"46");
      await text("Draft change");
      assert.match(await p.$eval("#box",input=>input.value),/screen brightness to 46%/);
      assert.equal(await p.evaluate(()=>S.busy),false);
      await p.$eval("#box",input=>{input.value="";input.dispatchEvent(new Event("input"));});
      await p.click("#studioToggle");
    }
    console.log("Native actions · inventory and verified receipt passed");
    const colors=new Set();
    const door=async theme=>{
      const href=await p.$eval('#door',a=>a.href);
      assert.equal(await p.$eval('#doorconn',a=>a.href),href);
      if(!mobile){
        assert.equal(new URL(href).searchParams.get('holonLook'),theme);
        assert.equal(new URL(await p.$eval('#doorpre',a=>a.href)).searchParams.has('holonLook'),false);
        return;
      }
      const bg=await p.$eval('body',b=>getComputedStyle(b).getPropertyValue('--bg').trim());
      await p.setViewport({width:320,height:640,isMobile:true,hasTouch:true});
      await p.goto(href);
      const state=await p.evaluate(()=>({
        look:document.documentElement.dataset.holonLook,back:document.querySelector('#back').href,
        bg:document.querySelector('meta[name="theme-color"]').content,
        overflow:document.documentElement.scrollWidth-innerWidth,
        clipped:document.querySelector('h1').scrollWidth-document.querySelector('h1').clientWidth,
        panel:getComputedStyle(document.querySelector('.card>div')).backgroundColor
      }));
      assert.equal(state.look,theme);
      assert.equal(state.back,base+'/?theme='+theme);
      if(theme!=='yako')assert.equal(state.bg,bg);
      assert(state.overflow<=1 && state.clipped<=1,theme+' Connections '+JSON.stringify(state));
      colors.add(state.panel);
      if(process.env.STUDIO_PICTURES && ['yako-ii','riso','hadal'].includes(theme))
        await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,'connections-'+theme+'.png')});
    };
    const reading=async(theme,width,height)=>{
      await p.setViewport({width,height,isMobile:true,hasTouch:true});
      await go(theme);
      await p.click('#studioToggle');
      const metrics=()=>p.evaluate(()=>{
        const log=document.querySelector('#log'),r=log.getBoundingClientRect();
        const clipped=['#mic','#door','#talkset','#fresh','#yk-reading','#box','#go'].filter(sel=>{
          const b=document.querySelector(sel).getBoundingClientRect();
          return b.width<35 || b.height<38 || b.left<0 || b.right>innerWidth+1 || b.bottom>innerHeight+1 || b.top<0;
        });
        return {read:document.querySelector('#yk-reading').getAttribute('aria-pressed'),height:r.height,
          top:r.top,offset:r.top-log.scrollTop,mic:document.querySelector('#mic').clientWidth,clipped};
      });
      await p.evaluate(()=>{
        const log=document.querySelector('#log'),turn=document.createElement('div');
        turn.className='turn';turn.textContent=Array.from({length:150},(_,i)=>'Line '+i+' of a longer reply.').join('\n');
        log.appendChild(turn);log.scrollTop=log.scrollHeight;
      });
      const before=await metrics();
      assert.equal(before.read,'false');
      const x=width/2,y=Math.round(before.top+before.height/2);
      const swipe=async(dx,dy)=>{
        await p.touchscreen.touchStart(x,y);
        await p.touchscreen.touchMove(x+dx,y+dy);
        await p.touchscreen.touchEnd();
      };
      await swipe(32,0);
      assert.equal((await metrics()).read,'false');
      await swipe(0,32);
      await p.waitForSelector('#yk.yk-reading',{timeout:2500});
      const after=await metrics();
      await p.waitForFunction(()=>$('yk-ring').width<=2);
      assert(await p.evaluate(()=>{
        const mic=$('mic'),w=mic.offsetWidth;
        document.body.dataset.presence='acting';
        const lit=getComputedStyle(mic,'::after').animationName;
        document.body.dataset.presence='listening';
        return lit==='scanning' && getComputedStyle(mic,'::after').content==='none' && w===mic.offsetWidth;
      }),theme+' compact motion without resizing the mic');
      console.log(theme,width,'chat height',before.height,'→',after.height);
      assert(after.height>=before.height+100 && after.mic>=44,JSON.stringify(after));
      assert.deepEqual(after.clipped,[]);
      if(process.env.STUDIO_PICTURES)await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,theme+width+'-reading.png')});
      assert(await p.evaluate(()=>window.holon.back()));
      assert.equal((await metrics()).height,before.height);
      // Finish the native fling before testing the separate tap gesture.
      await p.waitForFunction(()=>{
        const log=document.querySelector('#log'),prev=log.dataset.offset;
        log.dataset.offset=log.scrollTop;
        return Number(prev)===log.scrollTop && document.querySelector('#mic').clientWidth>44;
      },{polling:80,timeout:3000});
      await p.evaluate(()=>{document.querySelector('#log').scrollTop=850});
      const middle=await metrics();
      await p.click('#yk-reading');
      { const now=await metrics();assert(Math.abs(now.offset-middle.offset)<2,JSON.stringify([middle,now])); }
      // Reading mode belongs to Chat. Home still needs the working dial.
      await p.click('#studioToggle');
      await p.waitForSelector('.studio-hero');
      assert(await p.$eval('#yk-ring',ring=>ring.clientWidth>80 && ring.clientHeight>80),theme+' Home dial');
      await p.click('#studioToggle');
      assert.equal((await metrics()).read,'true');
      await p.click('#yk-reading');
      { const now=await metrics();assert(Math.abs(now.offset-middle.offset)<2,JSON.stringify([middle,now])); }
    };
    const movements=new Set();
    const looks=['hadal','riso','relay','yako-ii','canopy','kintsugi','ghost','monolith','strata','orrery','yako','plain'];
    for(const theme of looks){
      await go(theme);
      assert.equal(await p.$eval('.studio-info h2',h=>h.textContent),'Main deck',theme);
      const signature=await p.evaluate(()=>{
        const b=document.body,css=getComputedStyle(b),stage=document.querySelector('#yk .yk-stage');
        return [b.dataset.holonLook,document.querySelectorAll('#yk').length,!!(stage && stage.querySelector('#mic') &&
          stage.querySelector('#yk-ring') && document.querySelector('.yk-side .yk-gauges') &&
          document.querySelector('.yk-comm #studio') && document.querySelector('.yk-comm #box')),
          css.getPropertyValue('--accent').trim(),css.getPropertyValue('--yk-cy').trim(),css.getPropertyValue('--yk-p').trim()];
      });
      if(theme==='plain')assert.equal(signature[1],0);
      else {
        assert.deepEqual(signature.slice(0,3),[theme,1,true],theme);
        assert.match(signature[3],/^#[0-9a-f]{6}$/i);
        assert.equal(signature[4],signature[3],theme);
        assert.equal(signature[5],signature[3],theme+' listening ring');
      }
      for(const width of [320,390,820,1360]){
        await p.setViewport({width,height:width===320?640:830,isMobile:!!mobile,hasTouch:!!mobile});
        const size=await p.evaluate(()=>{
          const find=s=>document.querySelector(s);
          const pane=find('.studio-pane'),b=find('#studioToggle').getBoundingClientRect();
          const form=find('#f').getBoundingClientRect();
          return [document.body.scrollWidth-innerWidth, pane.scrollWidth-pane.clientWidth,
            Math.floor(pane.getBoundingClientRect().height),b.left,b.right-innerWidth,b.bottom-innerHeight,
            form.bottom-innerHeight];
        });
        assert(size[0]<=2 && size[1]<=2 && size[2]>70 && size[3]>=0 && size[4]<=1 && size[5]<=1 && size[6]<=1,theme+' '+width+' geometry '+size);
        if(process.env.STUDIO_PICTURES && ['hadal','riso','relay','yako'].includes(theme) && [390,1360].includes(width)){
          await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,(mobile?'phone':'desk')+theme+width+'.png')});
        }
      }
      if(theme!=='plain'){
        const pattern=await require('./motion.cjs')(p,theme);
        assert(!movements.has(pattern),theme+' shares another palette’s inner dial');
        movements.add(pattern);
      }
      // A wide Home can hide a collapsed Chat. Measure the actual messages
      // on both sides of the deck's width limit and after resizing back.
      if(!mobile && theme!=='plain'){
        const homeWidth=await p.$eval('.yk-core',el=>el.clientWidth);
        await p.click('#studioToggle');
        await p.evaluate(()=>{
          log.textContent='';
          showHistory(['user','assistant'].map(role=>({role,content:'A longer message with plenty of words. '.repeat(20)})));
        });
        await p.type('#box','keep this draft');
        await p.click('#yk-expand');
        await p.click('#studioToggle');
        await p.waitForSelector('.studio-hero');
        assert.equal(await p.$eval('.yk-core',el=>el.clientWidth),homeWidth,theme+' Home after Expand');
        await p.click('#studioToggle');
        assert.equal(await p.$eval('#yk-expand',el=>el.getAttribute('aria-pressed')),'true');
        assert.equal(await p.$eval('#box',el=>el.value),'keep this draft');
        for(const width of [1200,1728,2560,390]){
          await p.setViewport({width,height:830});
          const m=await p.evaluate(()=>{
            const reply=log.querySelector('.turn:not(.you)').getBoundingClientRect();
            const prompt=log.querySelector('.turn.you').getBoundingClientRect();
            return {width:reply.width,center:(reply.left+reply.right)/2,axis:log.getBoundingClientRect().left+log.clientWidth/2,prompt:prompt.width,
              right:prompt.right-reply.right,overflow:log.scrollWidth-log.clientWidth};
          });
          const label=theme+' Chat at '+width+' '+JSON.stringify(m);
          assert(m.width>=(width===390?320:800) && m.width<=850,label);
          assert(Math.abs(m.center-m.axis)<=12 && m.overflow<=1,label);
          assert(m.prompt>=m.width*.8 && m.prompt<=m.width && Math.abs(m.right)<=1,label);
        }
      }
      await door(theme);
    }
    if(mobile){
      assert.equal(colors.size,looks.length);
      await p.goto(base+'/connections?theme=%22bad%22');
      assert.equal(await p.$eval('html',el=>el.dataset.holonLook),config.theme);
      for(const look of ['yako','yako-ii','hadal','canopy']){
        await reading(look,390,830);
        await reading(look,320,640);
      }
      for(const look of ['hadal','yako','orrery']){
        await p.setViewport({width:360,height:810,isMobile:true,hasTouch:true});
        await go(look);
        await p.click('#studioToggle');
        await p.evaluate(()=>{
          log.textContent='';
          showHistory([{role:'assistant',content:Array.from({length:75},(_,i)=>
            'Field note '+i+'. The first tide reached the ledge before sunset.').join('\n\n')}]);
          log.scrollTop=log.querySelectorAll('p')[28].getBoundingClientRect().top-
            log.getBoundingClientRect().top+log.scrollTop;
        });
        await p.waitForSelector('#mobile-latest',{visible:true});
        await p.setViewport({width:740,height:790,isMobile:true,hasTouch:true});
        await p.waitForFunction(()=>{
          const y=log.querySelectorAll('p')[28].getBoundingClientRect().top-log.getBoundingClientRect().top;
          return Math.abs(y)<36;
        },{timeout:3000});
        await p.click('#mobile-latest');
        await p.waitForSelector('#mobile-latest',{hidden:true});
        await p.setViewport({width:320,height:640,isMobile:true,hasTouch:true});
        await p.waitForFunction(()=>Math.abs(log.scrollHeight-log.scrollTop-log.clientHeight)<2);
        assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1),look+' spills after folding');
      }
      console.log('Android kept the visible paragraph through reflow and followed the latest reply on request');
      await p.setViewport({width:390,height:830,isMobile:true,hasTouch:true});
    }
    if(mobile){
      await go('hadal');await text('Heartbeat');
      await waitFor('Enable heartbeat');
      assert.equal(fs.existsSync(path.join(temp,'holon-heartbeat-v1.json')),false);
      await text('Back to Home');
    }
    // Fake source and heartbeat responses only. Never follow a composer link.
    await go('hadal');
    await p.setViewport({width:320,height:640,isMobile:!!mobile,hasTouch:!!mobile});
    await p.evaluate(()=>{
      const original=ws.send.bind(ws);
      window.reads=0;window.handoffs=[];
      HOLON.sharePost=true;
      if(WINDOW)WINDOW.postMessage=m=>window.handoffs.push(m);
      let watches=[];
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.action==='feed'){
          window.reads++;
          tell('event',Object.assign({type:'studio_result',request:q.request},window.reads===1?
            {posts:[{text:'Hello <img src=x> test',by:'@writer',url:'https://mastodon.social/web/statuses/42'},
              {text:'unsafe',by:'@bad',url:'javascript:alert(1)'}]}:{error:'offline'}));
        }else if(q.action==='heartbeat'){
          if(q.op==='watch')watches=[{url:q.url,topic:q.topic,id:'123',at:Date.now(),ok:true,matched:true,
            change:{at:Date.now(),before:'Old text',after:'<svg> New text'}}];
          if(q.op==='unwatch')watches=[];
          tell('event',{type:'studio_result',request:q.request,heartbeat:{enabled:true,watches}});
        }else return original(raw);
      };
    });
    const fits=async()=>assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2));
    await text('Social');await text('#linux');await text('Add source');await waitFor('Refresh feed');
    assert.equal(await p.evaluate(()=>window.reads),0);
    await text('Refresh feed');await waitFor('Hello <img');
    await fits();
    assert.equal(await p.$$eval('.social-feed img',ns=>ns.length),0);
    assert.equal(await p.$$eval('.social-feed a',ns=>ns.length),1);
    await text('Refresh feed');await waitFor('Unavailable · #linux');await waitFor('Hello <img');
    await text('Page watches');await waitFor('Page address');
    await p.type('#studio input','https://example.org/news');await text('Start watching');await waitFor('Old text');
    await fits();
    assert.equal(await p.$$eval('.social-paper svg',ns=>ns.length),0);
    await text('Remove watch');await text('Confirm removal');await waitFor('Watch a page · 0 of 6');
    await p.type('#studio input','https://example.org/news');await text('Start watching');await waitFor('Old text');
    await text('Draft about change');await waitFor('Old text');
    assert.equal(await p.$eval('#studio textarea',v=>v.value),'');
    await text('Discard edit');await text('Feed');await text('Write about this');
    await p.type('#studio textarea','A & B?');
    await text('Feed');await text('Resume unsaved post');
    assert.equal(await p.$eval('#studio textarea',v=>v.value),'A & B?');
    await text('Review post');await waitFor('I published this');
    await fits();
    assert.equal(await p.$eval('#studio a',a=>new URL(a.href).searchParams.get('text')),'A & B?\n\nhttps://mastodon.social/web/statuses/42');
    assert.equal(await p.evaluate(()=>window.handoffs.length),0);
    if(process.env.STUDIO_PICTURES)await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,'review.png')});
    await go('yako');await text('Social');await text('Queue · 1');await text('Open review');
    await text('Back to queue');await text('Open review');await text('I published this');await waitFor('Marked published');
    await text('Write');await p.type('#studio textarea','Another draft');await text('Save draft');await waitFor('Draft · 1');
    await go('hadal');await text('Social');await text('Queue');await waitFor('Another draft');
    await fits();
    await text('Delete');await text('Confirm delete');await p.waitForFunction(()=>!document.querySelector("#studio").innerText.includes("Another draft"));
    if(mobile){
      await text('Write');await p.type('#studio textarea','A new caption');
      await p.$eval('#studio details',d=>{d.open=true;});
      await text('Request a suggestion');await waitFor('Save as post');
      assert.deepEqual(mind.tools,[]);
      await text('Save as post');await waitFor('Draft · 1');
      await text('Resume unsaved post');
      assert.equal(await p.$eval('#studio textarea',v=>v.value),'A new caption');
      await text('Discard edit');
    }
    console.log('Social refresh, inert text, offline recovery, watch removal, draft and reviewed handoff passed');
    // Render a private finding without sending any excerpts to a real provider.
    await go('hadal');
    await p.evaluate(()=>{
      const send=ws.send.bind(ws);
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.action!=='heartbeat')return send(raw);
        const at=Date.now();
        const item={thread:5,source:'assistant',at,quote:'My earlier estimate was certain.',
          change:'The measurement covered one run.',why:'Repeat on battery power.',url:'javascript:alert(1)'};
        const curiosity={at,available:7,feeds:7,threads:['Records','Ideas','Frontier','Continuity','Self-check'],
          items:[item],status:'new',watch:2,count:1};
        tell('event',{type:'studio_result',request:q.request,heartbeat:{enabled:true,curiosity,reviewed:true}});
      };
    });
    await text('Heartbeat');await waitFor('Self-check');
    assert.equal(await p.$$eval('.thread-note a',ns=>ns.length),0);
    await p.setViewport({width:320,height:640,isMobile:!!mobile,hasTouch:!!mobile});
    assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2));
    await text('Examine this');
    assert.match(await p.$eval('#box',b=>b.value),/My earlier estimate/);
    assert.doesNotMatch(await p.$eval('#box',b=>b.value),/javascript:/);
    assert.equal(await p.evaluate(()=>window.holon.state().busy),false);
    await p.$eval('#box',b=>{b.value='';b.dispatchEvent(new Event('input'));});
    await p.setViewport({width:390,height:830,isMobile:!!mobile,hasTouch:!!mobile});
    await go('hadal');
    await text('Catch a thought');
    await p.type('#studioText','Keep <img src=x> private');
    await text('Save sheet');
    await waitFor('Discuss');
    await text('Edit');
    await p.type('#studioText',' + more');
    await text('Save sheet');
    await waitFor('Earlier versions');
    assert.equal(await p.$$eval('#studio img',ns=>ns.length),0);
    await text('Home');await text('Hold my place');
    await p.type('#studio textarea','Find the opening line');
    await text('Save checkpoint');await waitFor('Checkpoint saved');
    await go('riso');
    await waitFor('Find the opening line');
    assert.equal(await p.$eval('#box',b=>b.value),'');
    await text('Style');
    await p.$eval('#studio textarea',el=>{el.value='{"version":1,"script":"bad"}';});
    await text('Preview imported style');await waitFor('Use a valid look');
    await text('Home');await text('Switch space');
    await p.$$eval('#studio input',ns=>{ns[ns.length-1].value='Workshop';});
    await text('Create with a fresh conversation');
    await waitFor('Workshop').catch(async e=>{console.log(await p.evaluate(()=>[document.getElementById('studio').innerText,window.holon.state().session,document.getElementById('log').innerText]));throw e});
    const first=await get();
    assert.equal(Object.keys(first.spaces).length,2);
    assert.equal(first.spaces[config.session].cards[0].versions.length,1);
    assert.equal((await (await fetch(base+'/settings')).json()).theme,config.theme);
    assert.equal(await p.$eval('.studio-info h2',h=>h.textContent),'Workshop');
    await text('Switch space');
    await p.$eval('#studio input',input=>{input.value='Temporary name';input.dispatchEvent(new Event('input'));});
    await waitFor('Temporary name');
    await text('Save workspace');await p.waitForFunction(()=>document.querySelector('.studio-info h2')?.textContent==='Temporary name');
    await text('Switch space');await text('Restore these settings');await p.waitForFunction(()=>document.querySelector('.studio-info h2')?.textContent==='Workshop');
    // A pin is a local comparison, never part of the saved workspace.
    await p.evaluate(()=>{
      log.replaceChildren();
      showHistory([{role:"user",content:"PRIVATE COMPARISON"},{role:"assistant",content:"Draft"}]);
    });
    await text('Switch space');await text('Side by side');await text('Pin dialogue for comparison');
    await waitFor('PRIVATE COMPARISON').catch(async error=>{
      console.log(await p.evaluate(()=>[$("studio").innerText.slice(0,780),$("log").innerText.slice(-145),talkingIn]));
      throw error;
    });
    assert.equal(await p.$$eval('.watch-panes section',nodes=>nodes.length),2);
    assert(!JSON.stringify(await get()).includes('PRIVATE COMPARISON'));
    await text('Clear pinned dialogue');
    assert(!await p.$eval('#studio',node=>node.textContent.includes('PRIVATE COMPARISON')));
    await text('Home');await text('Switch space');await text('Main deck');await waitFor('Find the opening line');
    await text('Desk');await text('New sheet');
    await p.select('#studioKind','Checklist');
    await p.type('#studioTitle','Keep moving');
    await p.type('#studioText','Bring a map\nTake a compass');
    await text('Save sheet');await waitFor('0 of 2 complete');
    await p.click('.studio-ticket input');await waitFor('1 of 2 complete');
    await text('Home');await waitFor('1 of 2 complete');
    assert.match((await get()).spaces[config.session].cards[0].text,/^\[x\] Bring a map/);
    if(mobile){
      await text('Recall');await text('Search locally');await waitFor('Deck memory · 1');
      await text('Copy to desk');
      assert.match(await p.$eval('#studioText',n=>n.value),/private archive/);
      await text('Cancel');
      await text('Tasks');await p.type('#studio textarea','Write a sample');
      // An earlier Social suggestion already has a Save button. Wait for
      // this task's own receipt before reloading the page.
      await text('Start background task');await waitFor('echo: Write a sample');
      await p.waitForFunction(()=>Array.from(document.querySelectorAll('#studio .studio-card')).some(card=>
        card.innerText.includes('echo: Write a sample')&&card.innerText.includes('Save to desk')));
      assert.deepEqual(mind.tools,[]);
      await go('hadal');await text('Tasks');await waitFor('echo: Write a sample');
    }else await go('hadal');
    // A new conversation and an older saved placeholder both keep the deck title.
    // Verify this across reloads without replacing the saved name or the active chat.
    const session='web:general-mx42vf59';
    const selectChat=async id=>{
      const r=await fetch(base+'/settings',{method:'PUT',headers:{'Content-Type':'application/json',Origin:base},
        body:JSON.stringify({session:id})});
      assert.equal(r.status,200);
      await go('hadal');
      assert.equal(await p.evaluate(()=>window.holon.state().session),id);
      assert.equal(await p.$eval('.studio-info h2',h=>h.textContent),'Main deck');
    };
    await selectChat(session);
    const saved=await get();
    saved.spaces[session]={name:'Conversation mx42vf59',at:Date.now()};
    assert.equal((await put(saved)).status,200);
    await selectChat(session);
    await text('Switch space');
    await waitFor('Main deck · Chat 2 · here');
    assert.equal(await p.$eval('#studio input',n=>n.value),'Main deck');
    assert.equal((await get()).spaces[session].name,'Conversation mx42vf59');
    await selectChat(config.session);
    await text('Style');
    await p.$eval('#studio select',s=>{s.value='riso';s.dispatchEvent(new Event('change'));});
    assert.deepEqual(await p.$$eval('#studio select',ns=>ns.slice(4,7).map(n=>n.value)),['desk','tasks','brief']);
    // A saved personal profile still wins over the new shared defaults.
    await p.evaluate(()=>{
      const fields=document.querySelectorAll('#studio select');
      fields[1].value='Book';fields[5].value='decisions';fields[6].value='recall';
      fields[1].dispatchEvent(new Event('change',{bubbles:true}));
    });
    await p.$eval('#box',b=>{b.value='An unsent draft';b.dispatchEvent(new Event('input'));});
    await Promise.all([p.waitForNavigation(),text('Apply layout')]);
    assert.equal(await p.$eval('#box',b=>b.value),'An unsent draft');
    assert.equal((await get()).styles.riso.font,'Book');
    assert.deepEqual((await get()).styles.riso.pads,['desk','decisions','recall']);
    await p.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
    assert.deepEqual(await p.$$eval('#looks input',rs=>rs.slice(0,2).map(r=>r.value)),['yako','yako-ii']);
    assert.equal(await p.$eval('#looks label:last-child input',r=>r.value),'plain');
    // A change through Settings on an idle Chat must not redirect it to Home.
    await p.$eval('#box',field=>{field.value='';field.dispatchEvent(new Event('input'));});
    await p.click('#talkset');
    await Promise.all([p.waitForNavigation(),p.click('#looks input[value="hadal"]')]);
    await p.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
    assert(await p.$eval('#studio',s=>s.hidden));
    assert.equal(await p.$eval('body',s=>s.dataset.holonLook),'hadal');
    assert.deepEqual(errors,[]);
    console.log('All looks at 320–1360px, origin, revisions, notes, versions, checkpoints, style rejection and space recovery passed');
    await require('./front.cjs')(browser,base,mobile);
    await require('./mind.cjs')(browser,base,mobile);
    await require('./smart-pull.cjs')(browser,base,mobile);
    await require('./web.cjs')(browser,base,mobile,looks);
    await require('./skills.cjs')(browser,base,mobile);
    await require('./living.cjs')(browser,base,mobile);
    await require('./native.cjs')(browser,base,mobile,temp);
    await require('./life.cjs')(browser,base,mobile,temp);
    await require('./chats.cjs')(browser,base,mobile,temp);
  }finally{
    if(mind)mind.close();
    if(browser)await browser.close();
    system.kill();fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exit(1)});
