// The real dashboard, with two disposable files in its isolated PRE directory.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function interactive(browser, base, temp) {
  const files = path.join(temp,'.pre','artifacts');
  fs.mkdirSync(files,{recursive:true});
  fs.writeFileSync(path.join(files,'kit.html'), '<input id="filter" placeholder="Search equipment">');
  fs.writeFileSync(path.join(files,'hours.html'), `<button>Calculate</button><output></output>
    <script>
      document.querySelector('button').onclick = () => document.querySelector('output').textContent = 40 / 5;
      try { parent.document.title = "unexpected"; } catch (_) { document.body.dataset.parent = 'isolated'; }
      fetch('/settings').catch(() => {document.body.dataset.fetch = 'blocked';});
    </script>`);
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  try {
    await page.setViewport({width:1080,height:810});
    await page.goto(base+'/?theme=yako');
    await page.waitForFunction(()=>window.holon.state().link && !document.querySelector('#studioToggle').disabled);
    if(await page.$('#studio:not([hidden])'))await page.click('#studioToggle');
    await page.evaluate(()=>{
      log.textContent = '';
      onEvent({type:'tool_call',name:'data_view',args:{title:"Today's kit",rows:[['raw payload']]}});
      onEvent({type:'artifact',title:"Today's kit",artifactType:'html',path:'/artifacts/kit.html'});
      onEvent({type:'tool_result',name:'data_view',status:'done',output:
        'Interactive table created (5 rows × 3 cols): /artifacts/kit.html\nView at: /artifacts/kit.html'});
    });
    const view = '.deck-view';
    const count = sel => page.$$eval(sel,els=>els.length);
    const frameFor = async name => {
      await page.waitForFunction(name=>Array.from(document.querySelectorAll('.deck-view iframe')).some(f=>f.src.endsWith(name)),{},name);
      return (await page.waitForFrame(f=>f.url().endsWith(name)));
    };
    const kit = await frameFor('kit.html');
    assert.equal(await page.$eval('#log',n=>n.textContent.includes('raw payload')),false);
    assert.equal(await count(view),1);
    await kit.type('#filter','Charge');
    await page.click(view+' button');
    await page.waitForSelector('[data-expanded]');
    assert.equal(await kit.$eval('#filter',n=>n.value),'Charge');
    await page.click('[data-expanded] button');
    assert.equal(await kit.$eval('#filter',n=>n.value),'Charge');
    await page.evaluate(()=>{
      onEvent({type:'artifact',title:'<b>Battery</b>',artifactType:'html',path:'/artifacts/hours.html'});
      onEvent({type:'tool_result',name:'artifact',status:'done',output:'View at: /artifacts/hours.html'});
      onEvent({type:'artifact',artifactType:'html',path:'/artifacts/../bad.html'});
    });
    assert.equal(await count(view),2);
    assert.equal(await count(view+' strong b'),0);
    assert.equal(await count(view+' iframe'),1);
    await page.click('[data-path="/artifacts/hours.html"] button:last-child');
    const hours = await frameFor('hours.html');
    await hours.waitForSelector('body[data-parent=isolated][data-fetch=blocked]');
    await hours.click('button');
    assert.equal(await hours.$eval('output',n=>n.textContent),'8');
    await page.evaluate(()=>{
      log.textContent='';
      showHistory([{role:'display',display:'artifact',artifactType:'html',title:'Kit',path:'/artifacts/kit.html',size:'5 rows · 3 columns'}]);
    });
    assert.equal(await count(view+' iframe'),0);
    assert.equal(await count(view),1);
    await page.click(view+' button:last-child');
    await frameFor('kit.html');
    await page.click(view+' button:last-child');
    assert.equal(await count(view+' iframe'),0);
    assert.deepEqual(errors,[]);
    console.log('Inline tables, expand and restore, HTML action, isolation and quiet replay passed');
  } finally { await page.close(); }
};
