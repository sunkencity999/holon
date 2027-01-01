'use strict';
// This process is started by the MailExtension, inside the user's profile.
// Only a local socket and a per-launch capability are shared with the helper.
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const net=require('node:net'),crypto=require('node:crypto');
const dir=path.join(os.homedir(),'.holon');
const file=path.join(dir,'thunderbird-v1.json');
const random=()=>crypto.randomBytes(24).toString('hex');
function endpoint(key){
  if(!/^[0-9a-f]{48}$/.test(key))throw Error();
  return process.platform==='win32'?'\\\\.\\pipe\\holon-'+key:path.join(dir,key.slice(0,14)+'.sock');
}
function serve(){
  const key=random(), secret=random(),waiting=new Map();
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  function post(value){
    const body=Buffer.from(JSON.stringify(value)),size=Buffer.alloc(4);
    size.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([size,body]));
  }
  const server=net.createServer(client=>{
    let line='';
    client.on('error',()=>client.destroy());
    client.on('close',()=>{
      for(const [id,c] of waiting)if(c===client){waiting.delete(id);post({cancel:id});}
    });
    client.setTimeout(24000,()=>client.destroy());
    client.setEncoding('utf8');
    client.on('data',data=>{
      line+=data;
      if(line.length>45000)return client.destroy();
      if(!line.includes('\n'))return;
      client.pause();
      try{
        const request=JSON.parse(line);
        if(request.secret!==secret||waiting.size>=4)return client.destroy();
        const id=random();waiting.set(id,client);post({id,q:request.q});
      }catch{client.destroy();}
    });
  });
  server.listen(endpoint(key),()=>{
    const tmp=file+'.'+key;
    fs.writeFileSync(tmp,JSON.stringify({key,secret}),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  });
  let data=Buffer.alloc(0);
  process.stdin.on('data',chunk=>{
    data=Buffer.concat([data,chunk]);
    while(data.length>=4){
      const len=data.readUInt32LE();
      if(len>262144)process.exit(1);
      if(data.length<len+4)return;
      const {id,result}=JSON.parse(data.subarray(4,len+4));
      data=data.subarray(4+len);
      const client=waiting.get(id);waiting.delete(id);
      if(client)client.end(JSON.stringify(result));
    }
  });
  process.stdin.on('end',()=>{server.close();process.exit(0);});
  process.on('exit',()=>{try{if(JSON.parse(fs.readFileSync(file)).key===key)fs.unlinkSync(file);}catch{}});
}
function call(q,signal){
  return new Promise((resolve,reject)=>{
    const {key,secret}=JSON.parse(fs.readFileSync(file,'utf8'));
    const client=net.connect({path:endpoint(key),signal});
    let data='';
    client.setEncoding('utf8');
    client.on('connect',()=>client.write(JSON.stringify({secret,q})+'\n'));
    client.setTimeout(22000,()=>client.destroy(Error('timeout')));
    client.on('data',s=>{data+=s;if(data.length>262144)client.destroy(Error());});
    client.on('error',reject);
    client.on('end',()=>{try{const r=JSON.parse(data);if(r.error)throw Error();resolve(r);}catch(e){reject(e);}});
  });
}
module.exports={call,installed:()=>fs.existsSync(file)};
if(require.main===module)serve();
