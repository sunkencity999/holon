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
    spawn(process.env.HOLON_PYTHON||'python3',[path.join(__dirname,'dashboard_env.py')]);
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
      await p.waitForSelector('#studio:not([hidden]) .studio-hero');
    };
    const looks=['hadal','riso','relay','yako-ii','canopy','kintsugi','ghost','monolith','strata','orrery','yako','plain'];
    for(const theme of looks){
      await go(theme);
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
    }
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
    await text('Switch space');await text('Main deck');await waitFor('Find the opening line');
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
      await text('Start background task');await waitFor('Save to desk');
      assert.deepEqual(mind.tools,[]);
      await go('hadal');await text('Tasks');await waitFor('echo: Write a sample');
    }else await go('hadal');
    await text('Style');
    await p.$eval('#studio select',s=>{s.value='riso';s.dispatchEvent(new Event('change'));});
    assert.deepEqual(await p.$$eval('#studio select',ns=>ns.slice(4,7).map(n=>n.value)),['desk','decisions','recall']);
    await p.$eval('#box',b=>{b.value='An unsent draft';b.dispatchEvent(new Event('input'));});
    await Promise.all([p.waitForNavigation(),text('Apply layout')]);
    assert.equal(await p.$eval('#box',b=>b.value),'An unsent draft');
    assert.equal((await get()).styles.riso.font,'Book');
    assert.deepEqual(errors,[]);
    console.log('All looks at 320–1360px, origin, revisions, notes, versions, checkpoints, style rejection and space recovery passed');
  }finally{
    if(mind)mind.close();
    if(browser)await browser.close();
    system.kill();fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exit(1)});
