'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {bridge}=require('../../android/pre-bridge.cjs');
const {attach}=require('../../image/classes/deck-container/holon-jobs.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const id='1'.repeat(32);
test('One phone, text only, no replay after reconnect or restart',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-pair-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let deliveries=0, history=[],sid,tools=0;
  function connect(){
    deliveries++;
    const client=new EventEmitter(),ws=new EventEmitter();
    client.readyState=ws.readyState=1;
    client.close=()=>ws.emit('close');
    ws.send=s=>queueMicrotask(()=>client.emit('message',s));
    const job=attach(ws,()=>sid,{
      appendMessage:(_,m)=>history.push(m),
      routeAndRespond(){tools++;},
      async streamChat({tools,messages,onToken}){
        assert.deepEqual(tools,[]);
        assert.equal(messages.length,2);
        onToken({type:'token',content:'ready'});
        return {response:'ready'};
      }
    });
    client.send=s=>{
      const msg=JSON.parse(s);
      if(!job(msg)&&msg.type==='switch_session'){
        sid=msg.sessionId;
        ws.send(JSON.stringify({type:'session_history',sessionId:sid}));
      }
    };
    return client;
  }
  const server=bridge({dir,connect,accept:async()=>true});
  const {handle,invite}=server;
  await assert.rejects(handle('pair',{code:'bad'}));
  const {key}=await handle('pair',{code:invite});
  await assert.rejects(handle('pair',{code:invite}));
  await assert.rejects(handle('start',{id,text:'secret'},'bad'));
  await handle('start',{id,text:'selected',mode:'pre'},key);
  await new Promise(r=>setImmediate(r));
  const again=bridge({dir,connect});
  assert.deepEqual(await again.handle('start',{id,text:'again'},key),{id,state:'done',text:'ready'});
  assert.equal(deliveries,1);
  assert.equal(tools,0);
  assert.deepEqual(history.map(m=>m.content),['selected','ready']);
  await again.handle('revoke',{},key);
  await assert.rejects(handle('status',{id},key));
});
test('No fallback when guide support is missing',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-pair-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const ws=new EventEmitter();
  ws.close=()=>{};
  let sent=0;
  ws.send=()=>sent++;
  const {handle,invite}=bridge({dir,connect:()=>ws,accept:async()=>true});
  const {key}=await handle('pair',{code:invite});
  await handle('start',{id,text:'sample'},key);
  ws.emit('message',JSON.stringify({type:'holon_capabilities',version:1,policies:['pre']}));
  assert.equal((await handle('status',{id},key)).state,'incompatible');
  assert.equal(sent,0);
});
test('handoff requires opt-in, a current offer and an empty inbox', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-notes-'));
  const oldPort=process.env.AMBIENT_PORT;
  const note={format:'holon-note-1',title:'Report',text:'Selected line'};
  let now=Date.now()+5000,doc={spaces:{private:{}},offer:{at:now,text:JSON.stringify({...note,hidden:'private'})}};
  const server=require('node:http').createServer(async(req,res)=>{
    assert.equal(req.url,'/studio');
    let raw='';
    for await(const chunk of req)raw+=chunk;
    if(req.method==='PUT')doc=JSON.parse(raw);
    res.end(JSON.stringify(doc));
  });
  t.after(()=>{
    server.close();
    if(oldPort===undefined)delete process.env.AMBIENT_PORT;
    else process.env.AMBIENT_PORT=oldPort;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  process.env.AMBIENT_PORT=String(server.address().port);
  const {handle,invite}=bridge({dir,handoff:true,now:()=>now,accept:async()=>true});
  const {key}=await handle('pair',{code:invite});
  await assert.rejects(bridge({dir}).handle('pull',{id},key));
  await assert.rejects(handle('pull',{id},'bad'));
  assert.deepEqual(await handle('pull',{id},key),{id,text:JSON.stringify(note),state:'offered'});
  now+=600001;
  await assert.rejects(handle('pull',{id},key));
  await assert.rejects(handle('push',{id,text:'{}'},key));
  await handle('push',{id,text:JSON.stringify(note)},key);
  assert.deepEqual(doc.inbox,{at:now,text:JSON.stringify(note)});
  await assert.rejects(handle('push',{id,text:JSON.stringify(note)},key));
  assert.deepEqual(doc.spaces,{private:{}});
});
