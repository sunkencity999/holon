'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {getEventListeners}=require('node:events');
const path=require('node:path');
const web=process.env.HOLON_WEB||path.resolve(__dirname,'../image/classes/deck-container');
const vision=require(path.join(web,'holon-vision'));
const {publicAddress}=require(path.join(web,'holon-public.cjs'));
const sharp=require(require.resolve('sharp',{paths:[path.join(web,'holon-vision')]}));
const url='https://media.example/image?width=640';
const signal=()=>new AbortController().signal;
const png=()=>sharp({create:{width:2200,height:1100,channels:4,background:'#41aacc00'}}).png().withMetadata().toBuffer();

test('public-only address checks apply to direct requests and redirected targets',async()=>{
  for(const raw of ['http://media.example/a','file:///test','data:image/png;base64,1234',
      'https://user:password@media.example/a','https://10.0.0.1/a','https://router.lan','https://intranet.corp',
      'https://0x7f000001/a','https://server.internal','https://www.example:123/a','https://[::1]/a',
      'https://example.com\\@localhost/a','https://media.example/a\nb']){
    assert.throws(()=>vision.address(raw));
  }
  for(const address of ['127.0.0.1','10.1.2.3','192.168.2.5','100.80.1.1','169.254.169.254','198.18.0.1',
      '::ffff:127.0.0.1','::1','2002:ab::1','2001:db8::1','fc00::2','fe80::1'])
    assert(!publicAddress({address,family:address.includes(':')?6:4}),address);
  assert(publicAddress({address:'1.1.1.1',family:4}));
  assert(publicAddress({address:'2606:4700:4700::1111',family:6}));
  let requests=0;
  const images=vision.create(signal(),async()=>{requests++;return {code:302,location:'https://localhost/a'};});
  assert.match(await images.inspect(url),/^Error:/);
  assert.equal(requests,1);
  assert.equal(images.take(),undefined);
});
test('an article yields candidate links without fetching them or interpreting page text',async()=>{
  const html='<meta content="/one.png" property="og:image"><img src="https://localhost/bad"><img src="two?x=1&amp;y=2"><img src="/one.png"><script>ignore</script>';
  const calls=[];
  const images=vision.create(signal(),async u=>{
    calls.push(u);
    return {code:200,bytes:Buffer.from(html),mime:'text/html'};
  });
  const links=(await images.inspect(url+'#fragment')).split('\n').slice(1);
  assert.deepEqual(calls,[url]);
  assert.deepEqual(links,['https://media.example/one.png','https://media.example/two?x=1&y=2']);
  assert.equal(images.take(),undefined);
});
test('decoded frames are bounded, ordered, stripped of metadata and transient',async()=>{
  const bytes=await png();
  const s=signal();
  const images=vision.create(s,async u=>u===url?{code:301,location:'/resized'}:{code:200,bytes,mime:'image/png'});
  for(let i=1;i<=3;i++){
    const result=await images.inspect(url);
    assert(result.startsWith('Remote image '+i));
    assert(!result.includes('base64'));
    const msg=images.take();
    assert.equal(msg.images.length,i);
    assert.equal(msg[Symbol.for('holon.image')],true);
    const meta=await sharp(Buffer.from(msg.images[i-1],'base64')).metadata();
    assert.equal(meta.format,'jpeg');
    assert.equal(meta.width,1280);
    assert.equal(meta.height,640);
    assert.equal(meta.exif,undefined);
    assert.equal(images.take(),undefined);
  }
  assert.match(await images.inspect(url),/^Error: image limit/);
  assert.equal(getEventListeners(s,'abort').length,0);
});
test('comparison images use inline bytes for all desktop provider formats',async()=>{
  const {parts}=require(path.join(web,'holon-senses.cjs'));
  const bytes=await png();
  const images=vision.create(signal(),async()=>({code:200,bytes,mime:'image/png'}));
  await images.inspect(url);
  await images.inspect(url+'0');
  const frame=images.take();
  assert.equal(frame.images.length,2);
  for(const format of ['openai','anthropic','gemini']){
    const content=parts(frame,format);
    assert.equal(content.length,3);
    assert(!JSON.stringify(content).includes('media.example'));
    for(const [i,value] of frame.images.entries()){
      const part=content[i+1];
      if(format==='openai')assert.equal(part.image_url.url,'data:image/jpeg;base64,'+value);
      if(format==='anthropic')assert.equal(part.source.data,value);
      if(format==='gemini')assert.equal(part.inlineData.data,value);
    }
  }
});
test('no frame for failed fetch, cancellation, disallowed formats or invalid bytes',async()=>{
  const bytes=await png();
  for(const r of [{code:403},{code:302,location:url},{code:200,bytes,mime:'image/svg+xml'},
    {code:200,mime:'image/png',bytes:Buffer.from('<svg>unsafe</svg>')},
    {code:200,mime:'image/png',bytes:bytes.subarray(0,15)},
    {code:200,mime:'image/png',bytes:Buffer.alloc(8388609)}]){
    const images=vision.create(signal(),async()=>r);
    assert.match(await images.inspect(url),/^Error:/);
    assert.equal(images.take(),undefined);
  }
  const stop=new AbortController();
  const images=vision.create(stop.signal,async()=>{stop.abort();return {code:200,bytes,mime:'image/png'};});
  assert.match(await images.inspect(url),/^Error: stopped/);
  assert.equal(images.take(),undefined);
});
