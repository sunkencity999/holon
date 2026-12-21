'use strict';
const {native} = require('../../app/companion/scope.cjs');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {setTimeout:wait} = require('node:timers/promises');
async function test() {
  const name = 'Holon test '+randomUUID();
  const fixture = spawn('powershell.exe',['-Sta','-NoProfile','-ExecutionPolicy','Bypass','-File',__dirname+'/window-controls.ps1',name],
    {stdio:['ignore','pipe','inherit']});
  try {
    assert.match(String((await once(fixture.stdout,'data'))[0]),/ready/);
    let pressed = '';
    fixture.stdout.on('data',bytes => pressed += bytes);
    for (const action of ['replace','toggle','press']) {
      const worker = native();
      try {
        const {windows} = await worker.send({op:'list'});
        const index = windows.findIndex(w => w.label.endsWith('('+fixture.pid+') - '+name));
        assert.ok(index >= 0,'Fixture unavailable to UI Automation');
        const {controls} = await worker.send({op:'select',index});
        console.log(controls);
        assert.ok(!controls.some(item => item.label==='Private'));
        const id = controls.findIndex(c => c.action===action && ['Display name','Enabled','Test'].includes(c.label));
        assert.ok(id >= 0, action);
        const result = await worker.send({op:'apply',index:id,text:'fixture',expires:Date.now()+5000});
        if (action === 'press') {
          await wait(500);
          assert.equal(pressed.trim(),'pressed');
        } else assert.equal(result.verified,true);
      } finally { worker.close(); }
    }
  } finally { fixture.kill(); }
}
test().catch(e => {console.error(e); process.exitCode=1;});
