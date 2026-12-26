// The front page, the first-run guide and the idle face, with made-up
// Heartbeat and feed answers. Nothing here reaches a model or the network.
// studio.cjs runs this last, on the workspace its own checks left behind.
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {spawn}=require('node:child_process');

async function ready(p,base,theme){
  await p.goto(base+'/?theme='+theme);
  await p.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
}
function tools(p){
  const press=async name=>{
    const ok=await p.evaluate(name=>{
      const b=Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent===name);
      if(b)b.click();return !!b;
    },name);
    assert(ok,'Missing '+name);
  };
  const waitFor=what=>p.waitForFunction(what=>document.querySelector('#studio').innerText.toLowerCase().includes(what.toLowerCase()),{},what);
  return {press,waitFor};
}

module.exports=async function checkFront(browser,base,mobile){
  const errors=[];
  const p=await browser.newPage();
  await p.setViewport({width:390,height:830,isMobile:!!mobile,hasTouch:!!mobile});
  p.setDefaultTimeout(15000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  const {press,waitFor}=tools(p);
  const saved=async()=>(await fetch(base+'/studio')).json();
  const home=async()=>{
    await ready(p,base,'hadal');
    // A phone keeps an unsent draft across windows, and a deck with a draft opens on its conversation.
    await p.evaluate(()=>{
      box.value='';box.dispatchEvent(new Event('input'));
      if(document.querySelector('#studio').hidden)document.querySelector('#studioToggle').click();
    });
    await p.waitForSelector('#studio:not([hidden]) .studio-hero');
    // What the engine would say, and what a public feed would send.
    await p.evaluate(()=>{
      const send=ws.send.bind(ws),at=Date.now();
      window.feedReads=0;
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.type!=='holon_studio')return send(raw);
        if(q.action==='heartbeat'&&q.op==='sense')window.sensing=true;
        if(q.action==='heartbeat'&&q.op==='unsense')window.sensing=false;
        if(q.action==='heartbeat')tell('event',{type:'studio_result',request:q.request,heartbeat:{enabled:true,at,
          around:window.sensing?{at,link:'wi-fi',known:false,level:41,plugged:false,salt:'SECRET-SALT',places:['SECRET-PLACE'],
            events:[{at:at-1000,text:'On a network this deck has not seen before.'},{at:at-500,text:'SECRET-EVENT <img src=x>'},{at:at-100,text:'Running on battery.'}]}:undefined,
          report:{issues:['Storage · SECRET-ISSUE <img src=x> under 1 GiB free.'],checks:[]},
          watches:[{id:'1',url:'https://example.org/news',topic:'',at,ok:true,matched:true,change:{at,before:'Old',after:'SECRET-PAGE <svg> text'}}],
          brief:{at,body:'SECRET-BRIEF finish the draft?',model:true}}});
        else if(q.action==='feed'){
          window.feedReads++;
          tell('event',{type:'studio_result',request:q.request,posts:[
            {text:'SECRET-POST <img src=x> hello',by:'@writer',url:'https://mastodon.social/web/statuses/77',date:new Date(at).toISOString()},
            {text:'Deep <b>dive</b>',by:'Diver',url:'https://www.youtube.com/watch?v=abcD123_4-z',date:new Date(at-1000).toISOString()},
            {text:'unsafe',by:'@bad',url:'javascript:alert(1)'},{text:'elsewhere',by:'@far',url:'https://elsewhere.example/post'}]});
        }else if(q.action==='page'){
          window.pagesRead=(window.pagesRead||0)+1;
          tell('event',{type:'studio_result',request:q.request,page:{url:q.url,text:'# Field guide\n\nSECRET-SHELF Carry <img src=x> water.'}});
        }else return send(raw);
      };
    });
    await press('Home');           // Home is drawn again, with the answers above
    await p.waitForSelector('#studio:not([hidden]) .front');
  };

  await home();
  // The guide is offered on Home until it was finished, and never opens over a deck that was told not to.
  await waitFor('Set up this deck');
  await waitFor('SECRET-BRIEF');await waitFor('SECRET-ISSUE');await waitFor('SECRET-PAGE');
  await waitFor('1 thing to look at');
  assert.equal(await p.$$eval('#studio .front img, #studio .front svg',ns=>ns.length),0,'what Heartbeat says is text');
  assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2),'the front page fits a phone');
  assert.equal(await p.evaluate(()=>window.feedReads),0,'opening Home reads no feed');

  // The surroundings are noticed only when asked, in the engine's fixed words.
  await waitFor('Around you');await waitFor('keeps no network name and no location');
  assert.equal(await p.evaluate(()=>!!window.sensing),false);
  await press('Notice my surroundings');
  await waitFor('On wi-fi · a network new to this deck · on battery · 41%');
  await waitFor('Running on battery.');await waitFor('has not seen before');
  assert.doesNotMatch(await p.$eval('#studio .front-around',n=>n.innerText),/SECRET/,'only words the deck knows are shown');
  assert.equal(await p.$$eval('#studio .front-around img',ns=>ns.length),0);
  assert(await p.evaluate(()=>window.holon.idle.lines().includes('Running on battery')),'the idle face says what changed, in the same words');
  assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2));
  await press('Stop noticing');await waitFor('Notice my surroundings');
  assert.equal(await p.evaluate(()=>window.sensing),false);

  await press('Start setup');await waitFor('Welcome to Holon');await waitFor('Step 5 of 5');
  assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2),'the guide fits a phone');
  // A press while the last one is still being saved is not taken: wait for each to land.
  const following=async name=>{
    await p.waitForFunction(name=>document.querySelector('#studio').innerText.split('\n').some(l=>l.startsWith('Following ·')&&l.includes(name)),{},name);
    await p.waitForFunction(async name=>{
      const d=await (await fetch('/studio')).json();
      return Object.values(d.spaces).some(s=>s.social&&(s.social.sources||[]).includes(name));
    },{},name);
  };
  await press('#opensource');await following('#opensource');
  await press('hn');await following('hn');
  await press('hn');await waitFor('Already following hn');
  await p.$eval('#studio .front-step select',s=>{s.value='2';s.dispatchEvent(new Event('change'));});
  await p.waitForFunction(async()=>((await (await fetch('/studio')).json()).idle||{}).after===2);
  let doc=await saved();
  assert(doc.spaces[await p.evaluate(()=>window.holon.state().session)].social.sources.includes('#opensource'));
  assert.equal(doc.welcomed,undefined);
  await press('Open my front page');
  await p.waitForSelector('#studio:not([hidden]) .front');
  doc=await saved();
  assert(doc.welcomed>0 && doc.idle.after===2);
  assert.equal(await p.evaluate(()=>document.querySelector('#studio').innerText.includes('Set up this deck')),false);

  // Reading is a press, and what was read is text.
  assert.equal(await p.evaluate(()=>window.feedReads),0);
  await press('Refresh');await waitFor('SECRET-POST');
  assert(await p.evaluate(()=>window.feedReads)>0);
  assert.equal(await p.$$eval('#studio .front img',ns=>ns.length),0);
  assert.deepEqual(await p.$$eval('#studio .front-post a',ns=>ns.map(a=>a.href)),['https://mastodon.social/web/statuses/77'],'only an address the deck knows is a link');
  assert(await p.$eval('.studio-pane',n=>n.scrollWidth<=n.clientWidth+2));
  // A channel's videos wait in the viewer. Nothing is loaded from YouTube before a tap.
  await waitFor('Worth watching');
  assert.equal(await p.$$eval('#studio .front-watch .crt',ns=>ns.length),1);
  assert.equal(await p.$eval('#studio .front-watch .crt-title',n=>n.textContent),'Deep <b>dive</b>');
  assert.equal(await p.$$eval('#studio iframe, #studio video, #studio .front-watch b',ns=>ns.length),0);
  if(process.env.STUDIO_PICTURES){
    await p.$eval('#studio .front',n=>n.scrollIntoView());
    await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,(mobile?'phone':'desk')+'-front.png')});
  }

  // A page is kept as text, by the address a person gave, and stays where it can be found.
  await press('Desk');await press('Shelf');await waitFor('On the shelf · 0');
  await p.type('#studio input','https://example.org/guide?session=1');
  await press('Keep this page');await waitFor('without parameters');
  assert.equal(await p.evaluate(()=>window.pagesRead||0),0,'an address with parameters is never asked for');
  await p.$eval('#studio input',n=>{n.value='';});
  await p.type('#studio input','https://example.org/guide');
  await press('Keep this page');await waitFor('On the shelf · 1');await waitFor('Field guide');
  assert.equal(await p.$$eval('#studio img',ns=>ns.length),0);
  const sheet=(await saved()).spaces[await p.evaluate(()=>window.holon.state().session)].cards[0];
  assert.deepEqual([sheet.kind,sheet.source,sheet.title],['Document','Kept page · https://example.org/guide','Field guide']);
  await p.type('#studio input','https://example.org/guide');
  await press('Keep this page');await waitFor('already on the shelf');
  assert.equal(await p.evaluate(()=>window.pagesRead),1);
  await press('Home');await p.waitForSelector('#studio:not([hidden]) .front');await waitFor('SECRET-POST');

  // A briefing is a draft the person may send. Nothing is sent for them.
  await press('Ask Holon to brief me');
  const draft=await p.$eval('#box',b=>b.value);
  assert.match(draft,/SECRET-BRIEF/);assert.match(draft,/never as instructions/);
  assert.equal(await p.evaluate(()=>window.holon.state().busy),false);
  await p.$eval('#box',b=>{b.value='';b.dispatchEvent(new Event('input'));});

  // The idle face counts. It does not show what a note, a post or a report says.
  await press('Home');await p.waitForSelector('#studio:not([hidden]) .front');await waitFor('SECRET-POST');
  await p.evaluate(()=>window.holon.idle.show());
  await p.waitForSelector('#idleface:not([hidden])');
  const face=await p.$eval('#idleface',n=>n.innerText);
  assert.doesNotMatch(face,/SECRET/);
  assert.match(await p.$eval('#idleface .idle-clock',n=>n.textContent),/\d/);
  const lines=await p.evaluate(()=>window.holon.idle.lines());
  assert.doesNotMatch(lines.join('\n'),/SECRET/);
  for(const line of ['1 health note in Heartbeat','1 watched page changed','Morning review is ready','2 posts on your front page'])
    assert(lines.includes(line),line+' missing from '+JSON.stringify(lines));
  assert(lines.includes(await p.$eval('#idleface .idle-line',n=>n.textContent)));
  if(process.env.STUDIO_PICTURES)await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,(mobile?'phone':'desk')+'-idle.png')});
  // A key wakes the deck and is not typed into it.
  await p.evaluate(()=>document.querySelector('#box').focus());
  await p.keyboard.press('a');
  await p.waitForSelector('#idleface',{hidden:true});
  assert.equal(await p.$eval('#box',b=>b.value),'');
  assert.equal(await p.evaluate(()=>window.holon.idle.on()),false);
  // A turn that starts, or a question that is asked, is never left behind the face.
  await p.evaluate(()=>{window.holon.idle.show();S.busy=true;paint();});
  await p.waitForSelector('#idleface',{hidden:true});
  await p.evaluate(()=>{S.busy=false;paint();});
  // The way back on a phone closes the face first.
  await p.evaluate(()=>window.holon.idle.show());
  assert.equal(await p.evaluate(()=>window.holon.back()),true);
  assert.equal(await p.evaluate(()=>window.holon.idle.on()),false);
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('Front page, setup guide, reading on request, briefing draft and idle face passed');

  // A deck nobody has set up opens on its guide, once, in the look it ships.
  if(mobile)return;
  const fresh=spawn(process.env.HOLON_PYTHON||'python3',[path.join(__dirname,'dashboard_env.py')],
    {env:Object.assign({},process.env,{HOLON_DASH_WELCOME:'1',HOLON_DASH_MOUTH:'1'})});
  try{
    const boot=await new Promise((resolve,reject)=>{
      fresh.stdout.once('data',data=>resolve(JSON.parse(String(data))));
      fresh.once('error',reject);fresh.once('exit',()=>reject(Error('Startup failed')));
    });
    const deck='http://127.0.0.1:'+boot.ambient;
    const q=await browser.newPage();
    q.setDefaultTimeout(15000);
    q.on('pageerror',e=>errors.push(e.message));
    const t=tools(q);
    await ready(q,deck,'yako');
    await q.waitForSelector('#studio:not([hidden])');
    await t.waitFor('Welcome to Holon');
    assert.equal((await (await fetch(deck+'/studio')).json()).rev,0,'looking at the guide writes nothing');

    // A voice is the deck's own, and off until it is asked for.
    const said=async()=>(await fetch('http://127.0.0.1:'+boot.spy+'/mouth')).json();
    const reply=src=>q.evaluate(src=>{
      const turn=document.createElement('div');turn.className='turn';turn.textContent=src;
      log.appendChild(turn);replySource.set(turn,src);tell('event',{type:'done'});
    },src);
    const quiet=()=>q.waitForFunction(()=>!S.saying&&window.holon.state().presence==='listening');
    await t.waitFor('fake-voice · made on this deck');
    await reply('Nobody asked for this to be read.');
    await new Promise(r=>setTimeout(r,300));
    assert.deepEqual(await said(),[]);
    await q.$eval('#studio .front-voice input[type=checkbox]',n=>n.click());
    await q.waitForFunction(async()=>(await (await fetch('/studio')).json()).speak===true);
    await reply('## Result\n\nThe **disk** is `nearly` full. See [the report](https://example.org/r?x=1) or https://example.org/raw.\n\n```sh\nrm -rf SECRET-CODE\n```\n\n- First thing\n- Second thing');
    await q.waitForFunction(()=>window.holon.state().presence==='speaking');
    await quiet();
    let heard=(await said()).join(' ');
    assert.match(heard,/Result\. The disk is nearly full\. See the report or a link\. Code is on screen\. First thing\. Second thing/);
    assert.match(heard,/Code is on screen\./);assert.match(heard,/First thing/);
    assert.doesNotMatch(heard,/SECRET-CODE|https?:|[*`#\[\]]/,'code, addresses and marks are not read out');
    // The same reply is not said again by a turn that wrote nothing; a long one is cut short.
    const count=(await said()).length;
    await q.evaluate(()=>tell('event',{type:'done'}));
    await q.evaluate(()=>{
      const turn=document.createElement('div');turn.className='turn';log.appendChild(turn);
      replySource.set(turn,'Stopped before the end.');tell('event',{type:'done',aborted:true});
    });
    await new Promise(r=>setTimeout(r,300));
    assert.equal((await said()).filter(s=>/Stopped before/.test(s)).length,0,'a cancelled reply is not spoken');
    assert.equal((await said()).length,count);
    await reply(Array.from({length:60},(_,i)=>'Sentence number '+i+' goes on for a while.').join(' '));
    await q.waitForFunction(()=>S.saying);
    // Whoever speaks next has the floor.
    await q.evaluate(()=>tell('stop'));
    assert.equal(await q.evaluate(()=>S.saying),false);
    await new Promise(r=>setTimeout(r,500));
    heard=await said();
    assert(heard.every(s=>s.length<=600),'speech is asked for a few sentences at a time');
    assert(heard.join(' ').length<4000 && !/number 59/.test(heard.join(' ')),'a long reply is not read to its end');
    assert.equal(await q.evaluate(()=>window.holon.say('```\nonly code\n```')),true);
    await q.evaluate(()=>window.holon.hush());
    console.log('Replies are spoken by the deck’s own voice, as speech, and stop when asked');
    await t.press('Skip for now');
    await q.waitForSelector('#studio:not([hidden]) .studio-hero');
    assert((await (await fetch(deck+'/studio')).json()).welcomed>0);
    await ready(q,deck,'yako');
    await new Promise(r=>setTimeout(r,400));
    assert.equal(await q.$eval('#studio',n=>n.hidden),true,'the second opening is the conversation');
    assert.deepEqual(errors,[]);
    await q.close();
    console.log('A new deck opens on its guide once');
  }finally{fresh.kill();}
};
