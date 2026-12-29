'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {catalog,controller,service,store,fits}=require('../image/classes/deck-container/holon-smart.cjs');
const big=128*2**30;
const host={ram:big,available:big/2,disk:big};
const [small]=catalog;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holon-smart-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'connections.json');
  const original={_provider:{active:'openai',openai:{api_key:'private',model:'existing',base_url:'https://old.invalid'}},other:true};
  fs.writeFileSync(file,JSON.stringify(original));
  return {provider:store(file),file,original,read:()=>JSON.parse(fs.readFileSync(file))};
}

test('Smart Pull checks all weights, runtime, live headroom and disk, before downloading',async t=>{
  const {provider}=fixture(t),h={...host};
  const picked=controller({provider,hardware:async()=>h,services:[{name:'local',installed:async()=>({})}]});
  const result=await picked({op:'scan'});
  assert.equal(result.choices.length,7);
  assert.equal(result.choices[0].id,'qwen-35b-q6');
  assert(!JSON.stringify(result).includes('private'));
  assert(!fits(small,{...h,ram:2**30}));
  assert(!fits(small,{...h,available:small.bytes}));
  assert(!fits(small,{...h,disk:small.bytes}));
  for(const id of ['../path','https://example.org/model.gguf','__proto__'])assert((await picked({op:'pull',id,runtime:'local'})).error);
  h.available=0;
  assert((await picked({op:'pull',id:small.id,runtime:'local'})).error);
});

test('A pull cannot switch models. A failed or stale test keeps credentials and the prior provider.',async t=>{
  const {provider,file,original,read}=fixture(t);
  let installed=false,pass=false,change=false,pulls=0;
  const runner={name:'local',installed:async()=>installed?{[small.id]:'candidate'}:{},
    download:async()=>{pulls++;installed=true;},
    probe:async()=>{
      if(!pass)throw Error();
      if(change)fs.writeFileSync(file,JSON.stringify({...original,_provider:{active:'ollama'}}));
      return {model:'candidate',catalog_id:small.id};
    }};
  const request=controller({provider,hardware:async()=>host,services:[runner]});
  const actions={id:small.id,runtime:'local'};
  assert.equal((await request({op:'scan'})).choices.at(-1).installed,false);
  assert.equal(pulls,0);
  assert.equal((await request({...actions,op:'pull'})).active,true);
  await tick();
  assert.equal(pulls,1);
  assert.deepEqual(read(),original);
  const run=()=>request({...actions,op:'switch'});
  assert((await run()).error);
  assert.deepEqual(read(),original);
  pass=true;
  assert((await request({...actions,op:'switch'},()=>true)).error);
  assert.match((await run()).message,/passed/);
  assert.equal(read()._provider.holon_local.model,'candidate');
  assert.deepEqual(read()._provider.openai,original._provider.openai);
  assert.equal(read().other,true);
  const offline=controller({provider,hardware:async()=>null,services:[]});
  assert.equal((await offline({op:'scan'})).selected,small.id);
  assert((await offline({op:'restore'})).message);
  assert.deepEqual(read(),original);
  change=true;
  assert((await run()).error);
  assert.equal(read()._provider.active,'ollama');
});

test('A real HTTP pull stream handles split updates and never treats an error as a completed download',async t=>{
  let fail=false;
  const server=require('node:http').createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    assert.equal(req.url,'/api/pull');
    assert.equal(req.headers.authorization,undefined);
    assert.equal(JSON.parse(body).stream,true);
    res.write('{"status":"pulling","total":'+small.bytes+',"com');
    await tick();
    res.write('pleted":4200}\n{"status":"verifying"}\n');
    res.end(fail?'{"error":"storage"}':'{"status":"success"}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();server.closeAllConnections();});
  const runtime=service('http://127.0.0.1:'+server.address().port,false);
  const seen=[];
  await runtime.download(small,n=>seen.push(n));
  assert.deepEqual(seen,[4200]);
  fail=true;
  await assert.rejects(runtime.download(small,()=>{}));
});

test('Both local runtime adapters select exact catalog builds and send only a readiness prompt',async()=>{
  for(const lms of [true,false]){
    let ready=false;
    const base='http://127.0.0.1:1234';
    const key=small.repo.split('/')[1].replace('-GGUF','');
    const tag='hf.co/'+small.repo+':'+small.quant;
    const request=async(host,path,body)=>{
      assert.equal(host,base);
      if(path==='/api/v1/models/download'){
        assert.deepEqual(body,{model:'https://huggingface.co/'+small.repo,quantization:small.quant});
        return {status:'completed'};
      }
      if(path==='/api/pull'){assert.equal(body.model,tag);return {status:'success'};}
      if(path==='/api/v1/models')return {models:[{type:'llm',format:'gguf',key,quantization:{name:small.quant},size_bytes:small.bytes}]};
      if(path==='/api/tags')return {models:[{name:tag}]};
      if(path==='/api/v1/models/load'){
        assert.deepEqual(body,{model:key,context_length:small.context});
        return {instance_id:key};
      }
      assert.equal(path,'/v1/chat/completions');
      assert.deepEqual(body.messages,[{role:'user',content:'Reply with only the word READY.'}]);
      const message={content:ready?'READY':'unverified'};
      return {choices:[{message}]};
    };
    const runtime=service(base,lms,request);
    await runtime.download(small,()=>{});
    const name=(await runtime.installed())[small.id];
    assert.equal(name,lms?key:tag);
    await assert.rejects(runtime.probe(small,name));
    ready=true;
    const config=await runtime.probe(small,name);
    assert.equal(config.api_key,'');
    assert.equal(config.model,name);
    assert.equal(config.base_url,base+'/v1');
  }
});
