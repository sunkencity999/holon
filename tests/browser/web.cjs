// Run against both real workspace stores. All sites, research and model
// replies are fixtures. No external requests, personal sessions or secrets.
'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async function(browser,base,mobile,looks){
  const p=await browser.newPage(),errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  const doc=async()=> (await fetch(base+'/studio')).json();
  const before=await doc();
  const web=async()=>Object.values((await doc()).spaces).find(s=>s.web).web;
  const click=async name=>{
    const ok=await p.evaluate(name=>{
      const b=Array.from(document.querySelectorAll('#studio button')).find(b=>b.textContent===name);
      if(!b||b.disabled)return false;b.click();return true;
    },name);
    assert(ok,'Missing '+name);
  };
  const wait=async msg=>{
    try{await p.waitForFunction(text=>document.querySelector('#studio').innerText.toLowerCase().includes(text.toLowerCase()),{},msg);}
    catch{throw Error('Missing '+msg+' on '+await p.$eval('#studio',n=>n.innerText.slice(0,480)));}
  };
  const enter=(selector,value)=>p.$eval(selector,(n,v)=>{n.value=v;n.dispatchEvent(new Event('input'));},value);
  const address=value=>enter('.web-address input',value);
  const fit=async label=>{
    assert(await p.$eval('.web-address',n=>n.clientWidth>0),label+' missing Web');
    const bad=await p.evaluate(()=>Array.from(document.querySelectorAll('#studio,.studio-pane,.web-pad,.web-address,.web-paper,.web-start,.web-modes,.web-menu,.web-tools'))
      .filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth,n.clientWidth]));
    assert.deepEqual(bad,[],label);
  };
  const go=async name=>{
    await p.goto(base+'/?theme='+name);
    await p.waitForFunction(()=>window.holon.state().link&&!document.querySelector('#studioToggle').disabled);
    await p.evaluate(()=>{if(document.querySelector('#studio').hidden)document.querySelector('#studioToggle').click();});
    await click('Web');await p.waitForSelector('.web-address');
    await p.evaluate(()=>{
      const send=ws.send.bind(ws);
      window.reads=[];window.jobsSent=[];window.stopped=false;
      ws.send=raw=>{
        const q=JSON.parse(raw);
        if(q.type!=='holon_studio')return send(raw);
        const reply=data=>tell('event',{type:'studio_result',request:q.request,...data});
        if(q.action==='page'){
          window.reads.push(q.url);
          reply({page:{url:q.url,text:'Text about '+q.url+'\n<img src=x> inert private ending',
            links:['https://other.example/guide']}});
        }else if(q.action==='start'){
          window.jobsSent.push(q);reply({task:{id:q.id,state:'running',session:q.session}});
        }else if(q.action==='status'||q.action==='stop'){
          if(q.action==='stop')window.stopped=true;
          reply({task:{id:q.id,state:window.stopped?'cancelled':'running',session:q.session,progress:'Choosing passages'}});
        }else send(raw);
      };
    });
  };
  try{
    await p.setViewport({width:390,height:740,isMobile:!!mobile,hasTouch:!!mobile});
    for(const name of looks){
      await go(name);
      for(const width of [320,390,720,1360]){
        await p.setViewport({width,height:width<400?740:850,isMobile:!!mobile,hasTouch:!!mobile});
        await fit(name+' '+width);
        if(name==='hadal' && process.env.STUDIO_PICTURES && width===(mobile?390:1360))
          { await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
            await p.screenshot({path:path.join(process.env.STUDIO_PICTURES,(mobile?'android':'desktop')+'-web.png')}); }
      }
    }
    await go('hadal');
    await p.keyboard.down('Control');await p.keyboard.press('k');await p.keyboard.up('Control');
    assert(await p.$eval('.web-address input',n=>n===document.activeElement));
    await p.evaluate(()=>{
      document.querySelector('#studioToggle').click();
      const reply=el('div','turn');log.append(reply);
      renderReply(reply,'[Source](https://source.example/read?q=hidden)');
      reply.querySelector('a').click();
    });
    await wait('From Chat');
    assert.equal(await p.$eval('.web-address input',n=>n.value),'https://source.example/read?q=hidden');
    await click('Private reader');await address('https://private.example/a');await click('Read');
    await wait('Text about https://private.example/a');assert.equal(await p.$('.web-copy img'),null);
    await click('End private');await wait('Where to next?');
    assert.deepEqual(await doc(),before,'Opening Web or a private tab must not modify the workspace');
    for(const input of ['https://localhost/','javascript:alert(1)','https://example.org/?key=secret','https://user@host.example/']){
      await address(input);await click('Read');
    }
    assert.deepEqual(await p.evaluate(()=>window.reads),['https://private.example/a']);
    await address('example.org/read');await click('Read');await wait('Text about https://example.org/read');
    await click('☆ Bookmark');await wait('Remove bookmark');
    await click('Keep offline');await wait('Copy saved.');
    assert.equal((await web()).copies.length,1);
    await click('+ New tab');await address('other.example/guide');await click('Read');await wait('Text about https://other.example/guide');
    assert.equal((await web()).tabs.length,2);
    await p.evaluate(()=>{
      const body=document.querySelector('.web-copy'),r=document.createRange();
      r.setStart(body.firstChild,0);r.setEnd(body.firstChild,10);
      window.getSelection().removeAllRanges();window.getSelection().addRange(r);
    });
    await click('Discuss selection');
    assert.equal(await p.$eval('.web-pad textarea',n=>n.value),'Text about');
    await enter('.web-pad > label:last-of-type textarea','Study note');
    await click('Save annotation');await wait('Study note');
    assert.equal((await web()).notes[0].quote,'Text about');
    await click('Pin as web app');await wait('Unpin app');await click('Launch');await wait('Web apps');
    await click('Browse');await click('Delegate');await wait('Approve research');
    await enter('.web-pad textarea','Research these sources');
    await click('Approve research');await p.waitForFunction(()=>Array.from(document.querySelectorAll('#studio button')).some(b=>b.textContent==='Take over'));
    assert.deepEqual(await p.evaluate(()=>window.jobsSent[0].sources),['https://other.example/guide']);
    await click('Take over');await wait('Reviewed sources');assert(await p.evaluate(()=>window.stopped));
    await click('Library');await click('Read offline');await wait('Offline copy');
    await click('Together');await wait('Review before sharing');await click('Hand off');await wait('Portable note');
    assert.match(await p.$eval('#studio textarea',n=>n.value),/https:\/\/example.org\/read/);
    await go('hadal');await wait('Offline copy');
    assert.deepEqual(await p.evaluate(()=>window.reads),[],'Restoring tabs must not load sites');
    const saved=await doc();
    assert(!JSON.stringify(saved).includes('private.example'));
    for(const [key,space] of Object.entries(before.spaces)){
      for(const [field,value] of Object.entries(space)){
        if(!['at','jobs'].includes(field))assert.deepEqual(saved.spaces[key][field],value,field);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Web · all looks, private reader, clips, bookmarks, offline restore, research scope, takeover, handoff and preservation passed');
  }finally{await p.close();}
};
