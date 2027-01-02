'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
// Desktop dashboard_env supplies a limited mock web socket. On Android use
// the actual storage and route in the harness's disposable data directory.
module.exports=async function history(browser,base,mobile,temp){
  const p=await browser.newPage();
  p.setDefaultTimeout(8000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const rows=['web:archive-a','web:archive-b'].map((id,i)=>({id,updated:Date.now()-i*1000,
    revision:'fixture',title:i?'Keep me':'Night train <img src=x onerror="alert(1)">'}));
  const turns=Array.from({length:47},(_,i)=>({role:i%2?'assistant':'user',content:i?'Entry '+i:rows[0].title}));
  const file=i=>path.join(temp,'sessions',rows[i].id.replace(':','--')+'.jsonl');
  if(mobile){
    fs.mkdirSync(path.dirname(file(0)),{recursive:true});
    fs.writeFileSync(file(0),turns.map(x=>JSON.stringify(x)).join('\n')+'\n');
    fs.writeFileSync(file(1),JSON.stringify({role:'user',content:rows[1].title})+'\n');
  }
  await p.setViewport({width:mobile?320:1360,height:780,isMobile:!!mobile,hasTouch:!!mobile});
  await p.goto(base+'/?theme=yako');
  await p.waitForFunction(()=>window.holon.state().link&&!document.getElementById('studioToggle').disabled);
  if(!await p.$eval('#studio',n=>n.hidden))await p.click('#studioToggle');
  if(!mobile)await p.evaluate(({rows,turns})=>{
    const orig=ws.send.bind(ws);
    ws.send=raw=>{
      const m=JSON.parse(raw);
      if(m.type==='switch_session')return setTimeout(()=>ws.onmessage({data:JSON.stringify({type:'session_history',sessionId:m.sessionId,messages:turns})}),20);
      if(m.action!=='chats')return orig(raw);
      const answer={type:'studio_result',request:m.request};
      if(m.op==='list')answer.chats=rows;
      if(m.op==='read'){
        answer.older=!m.offset;answer.turns=turns.slice(0,47-m.offset).slice(-40).map(x=>({role:x.role,text:x.content}));
      }
      if(m.op==='delete'){answer.deleted=m.target;rows.splice(rows.findIndex(x=>x.id===m.target),1);}
      setTimeout(()=>ws.onmessage({data:JSON.stringify(answer)}),20);
    };
  },{rows,turns});
  const sheet='#history-sheet',open=async()=>{
    await p.click('#chat-history');await p.waitForSelector(sheet+' .ch-item');
    await p.type(sheet+' input','Night train');
    assert.equal(await p.$$eval(sheet+' .ch-item',n=>n.length),1);
    assert.equal(await p.$(sheet+' img'),null);
  };
  const button=async text=>{
    await p.waitForFunction(text=>[...document.querySelectorAll('#history-sheet button')].some(b=>b.textContent===text),{},text);
    await p.evaluate(text=>[...document.querySelectorAll('#history-sheet button')].find(b=>b.textContent===text).click(),text);
  };
  const composer=text=>p.$eval('#box',(field,value)=>{
    field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
  },text);
  await composer('Pending trip details');
  await open();
  assert(await p.$eval(sheet,d=>d.scrollWidth<=d.clientWidth+1&&d.querySelector('.ch-list').scrollWidth<=d.querySelector('.ch-list').clientWidth+1));
  await button('Read');await button('Older messages');
  await p.waitForFunction(()=>document.querySelector('.ch-turn')?.innerText.includes('Night train'));
  assert.equal(await p.$(sheet+' img'),null);
  await button('Back');await button('Delete');await button('Cancel');
  if(mobile)assert(fs.existsSync(file(0)));
  await button('Delete');await button('Delete permanently');
  await p.waitForFunction(()=>document.querySelector('.ch-note').textContent.includes('deleted'));
  if(mobile){assert(!fs.existsSync(file(0)));assert(fs.existsSync(file(1)));}
  await p.$eval(sheet+' input',n=>{n.value='Keep me';n.dispatchEvent(new Event('input'));});
  assert.equal(await p.$$eval('.ch-open',items=>items.length),1);
  await p.click('.ch-open');
  await p.waitForFunction(()=>document.querySelector('.ch-note').textContent.includes('draft'));
  assert.equal(await p.$eval('#box',n=>n.value),'Pending trip details');
  await button('Close');
  await p.waitForFunction(()=>!document.querySelector('.ch-item'));
  await composer('');
  await p.click('#chat-history');
  await p.waitForSelector('.ch-item');
  await p.type(sheet+' input','Keep me');
  await p.click('.ch-open');
  await p.waitForFunction(()=>!document.querySelector('#history-sheet').open||/draft|Could not/.test(document.querySelector('.ch-note').textContent));
  assert.equal(await p.$eval('.ch-note',n=>n.closest('dialog').open?n.textContent:''),'');
  assert.equal(await p.evaluate(()=>window.holon.state().session),'web:archive-b');
  await p.waitForSelector('#log .turn');
  await p.click('#chat-history');
  await p.waitForSelector('.ch-item[aria-current]');
  assert.equal(await p.$('.ch-item[aria-current] .ch-remove'),null);
  if(mobile){
    await p.goto(base+'/basic');
    await p.waitForFunction(()=>!document.querySelector('#state').classList.contains('off'));
    await p.click('#past-open');await p.waitForSelector('.past-row');
    await p.type('#past-search','Keep me');
    await p.waitForFunction(()=>document.querySelector('#past').textContent.includes('Keep me'));
    await p.evaluate(()=>[...document.querySelectorAll('#past button')].find(b=>b.textContent==='Read').click());
    await p.waitForFunction(()=>document.querySelector('#past').textContent.includes('You · Keep me'));
    assert(await p.evaluate(()=>window.holon.back() && document.querySelector('#archive').hidden));
  }
  assert.deepEqual(errors,[]);await p.close();
  console.log('History · search, read older, inert preview, cancel, delete and reopen passed');
};
