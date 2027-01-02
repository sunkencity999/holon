'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {device}=require('../image/classes/deck-container/holon-actions.cjs');

test('reviews bind workspace, inputs, Stop epoch, expiration and exactly one execution',async t=>{
  let epoch='start',writes=0;
  const gate={read:()=>epoch},signal=new AbortController().signal;
  const adapter={inventory:()=>({actions:['set_volume']}),perform:async(a,s,secret)=>{
    if(!secret)return {plan:'private',state:'review'};
    assert.equal(secret,'private');
    writes++;
    return {state:'verified'};
  }};
  const call=opts=>device({op:'operate',scope:'a',args:{action:'set_volume',value:41},...opts},signal,adapter,gate);
  const ticket=async()=>(await call()).plan;
  assert.deepEqual((await call({op:'inventory'})).actions,['set_volume']);
  const first=await ticket();
  assert.match(first,/^[a-f0-9]{64}$/);
  await assert.rejects(call({scope:'b',ticket:first}),/Expired/);
  await assert.rejects(call({ticket:first}),/Expired/);
  await assert.rejects(call({ticket:await ticket(),args:{action:'set_volume',value:42}}),/Expired/);
  const old=await ticket();
  epoch='next';
  await assert.rejects(call({ticket:old}),/Expired/);
  const late=await ticket(),now=Date.now();
  t.mock.method(Date,'now',()=>now+70000);
  await assert.rejects(call({ticket:late}),/Expired/);
  assert.equal(writes,0);
  const fresh=await ticket();
  const attempts=await Promise.allSettled([call({ticket:fresh}),call({ticket:fresh})]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(writes,1);
  epoch=null;
  await assert.rejects(call(),/paused/);
  await assert.rejects(device({op:'inventory'},AbortSignal.abort(),adapter,{read:()=>1}),/paused/);
});
