'use strict';
const {spawnSync}=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict');
function invoke(q,expected=true){
  const result=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'mail-fixture.ps1')],
    {input:JSON.stringify(q),encoding:'utf8',timeout:12000});
  if(result.error)throw result.error;
  if(!expected){assert.notEqual(result.status,0);return;}
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
}
for(const client of ['outlook','graph']){
  const account=invoke({client,op:'accounts'}).accounts[0].id;
  const rows=invoke({client,account,op:'search',query:'Rep'}).rows;
  assert.equal(rows.length,1);
  assert.equal(invoke({client,account,op:'read',id:rows[0].id}).body,'Synthetic only');
  invoke({client,account:'wrong',op:'read',id:rows[0].id},false);
  if(client==='outlook'){
    const reply=invoke({client,account,op:'compose',to:['x@example.org'],bcc:['blind@example.net'],subject:'Demo',body:'Fixture'});
    assert.equal(reply.status,'handoff');
  }
}
console.log('Outlook and Graph adapter fixtures passed');
