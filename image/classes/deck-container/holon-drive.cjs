'use strict';
// The engine never names a host path. A deck file is an opaque, conversation-
// scoped immutable object. The dashboard fetches bytes only on explicit review.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const MAX=25*1024*1024, CHUNK=48*1024;
const api='https://www.googleapis.com/drive/v3/files';
const formats={
  document:{pdf:'application/pdf',txt:'text/plain',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},
  spreadsheet:{pdf:'application/pdf',csv:'text/csv',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'},
  presentation:{pdf:'application/pdf',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'},
  drawing:{pdf:'application/pdf',png:'image/png'}
};
function safe(name){
  return String(name||'Document').replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_')
    .replace(/^\.+/,'').trim().slice(0,120)||'Document';
}
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function store(session,root=path.join(os.homedir(),'.pre','holon-files')){
  if(!session || typeof session!=='string')throw Error('Missing conversation');
  const dir=path.join(root,sha(session));
  function file(id){
    if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw Error('Invalid file');
    return path.join(dir,id);
  }
  async function data(id){
    const f=file(id),info=JSON.parse(await fs.readFile(f+'.json','utf8'));
    if(info.id!==id||info.size>MAX||info.size<1)throw Error('Invalid receipt');
    const bytes=await fs.readFile(f);
    if(bytes.length!==info.size||sha(bytes)!==info.sha256)throw Error('File changed');
    return {info,bytes};
  }
  return {data,async put(name,bytes,source){
    if(!bytes.length||bytes.length>MAX)throw Error('Invalid file size');
    const id=crypto.randomBytes(16).toString('hex'), f=file(id);
    const info={id,name:safe(name),size:bytes.length,sha256:sha(bytes),source};
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    await fs.writeFile(f,bytes,{flag:'wx',mode:0o600});
    try{
      if(sha(await fs.readFile(f))!==info.sha256)throw Error('Write failed');
      await fs.writeFile(f+'.json',JSON.stringify(info),{flag:'wx',mode:0o600});
    }catch(e){await fs.rm(f,{force:true});throw e;}
    return info;
  },async chunk(id,offset){
    const f=file(id),info=JSON.parse(await fs.readFile(f+'.json','utf8'));
    if(!Number.isInteger(offset)||offset<0||offset>=info.size||info.size>MAX||info.id!==id)throw Error();
    const fd=await fs.open(f,'r');
    try{
      const b=Buffer.alloc(Math.min(CHUNK,info.size-offset));
      const {bytesRead}=await fd.read(b,0,b.length,offset);
      if(bytesRead!==b.length)throw Error();
      return {info,offset,bytes:b.toString('base64')};
    }finally{await fd.close();}
  }};
}
async function drive(args,{session,approve,deliver,token,signal,root,request=fetch,prior}){
  const files=store(session,root);
  const {action,id}=args;
  if(!['download','upload','share','search'].includes(action))throw Error('Unsupported action');
  if(['download','share'].includes(action) && (typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(id)))throw Error('Choose a Drive file ID');
  const auth=await token();
  async function get(url,opts={}){
    signal.throwIfAborted();
    const r=await request(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+auth},
      redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});
    if(!r.ok)throw Error('Drive request failed ('+r.status+')');
    return r;
  }
  if(action==='search'){
    if(typeof args.query!=='string'||!args.query.trim()||args.query.length>500)throw Error('Enter search text');
    const term=args.query.trim().replace(/['\\]/g,"\\$&");
    const params=new URLSearchParams({q:"trashed = false and (name contains '"+term+"' or fullText contains '"+term+"')",
      pageSize:'20',orderBy:'modifiedTime desc',fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,size,modifiedTime)'});
    const result=await (await get(api+'?'+params)).json();
    if(!Array.isArray(result.files))throw Error('Invalid search response');
    return JSON.stringify({files:result.files,partial:!!(result.nextPageToken||result.incompleteSearch)});
  }
  const review=async details=>{
    if(!await approve({action,...details}))throw Error('Declined or timed out');
    signal.throwIfAborted();
  };
  if(action==='upload'){
    const {info,bytes}=await files.data(args.file);
    if(bytes.length>5*1024*1024)throw Error('Upload limit is 5 MiB');
    await review({name:info.name,bytes:bytes.length,sha256:info.sha256,destination:'Connected Drive root'});
    const boundary=crypto.randomBytes(24).toString('hex');
    const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+
      JSON.stringify({name:info.name})+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n'),bytes,Buffer.from('\r\n--'+boundary+'--\r\n')]);
    const r=await get('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size,md5Checksum',
      {method:'POST',body,headers:{'Content-Type':'multipart/related; boundary='+boundary}});
    const m=await r.json();
    if(!m.id||Number(m.size)!==bytes.length||m.md5Checksum!==crypto.createHash('md5').update(bytes).digest('hex'))
      throw Error('Check Drive before retrying. Upload could not be verified');
    return 'Verified upload. Drive ID '+m.id;
  }
  const url=api+'/'+id;
  const meta=await (await get(url+'?supportsAllDrives=true&fields=id,name,mimeType,size,md5Checksum,capabilities(canDownload)')).json();
  if(meta.id!==id)throw Error('Drive file changed');
  const name=safe(meta.name);
  if(action==='share'){
    if(typeof args.email!=='string'||!/^[^\s@,<>;]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i.test(args.email))throw Error('One email address required');
    await review({name,id,reader:args.email,permission:'Read access, with email notification'});
    const r=await get(url+'/permissions?supportsAllDrives=true&sendNotificationEmail=true',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'user',role:'reader',emailAddress:args.email})});
    if(!(await r.json()).id)throw Error('Check sharing before retrying');
    return 'Reader permission created.';
  }
  if(meta.capabilities?.canDownload===false||Number(meta.size)>MAX)throw Error('Unavailable or over 25 MiB');
  const native=String(meta.mimeType).startsWith('application/vnd.google-apps.');
  const ext=native?(args.format||'pdf'):'';
  const kind=native?formats[meta.mimeType.split('.').pop()]?.[ext]:meta.mimeType;
  if(typeof kind!=='string'||(native&&!/^[a-z]{3,4}$/.test(ext)))throw Error('Unsupported export format');
  const filename=native?name+'.'+ext:name;
  await review({name:filename,id,destination:'Private deck file in this conversation'});
  const r=await get(url+(native?'/export?mimeType='+encodeURIComponent(kind):'?alt=media&supportsAllDrives=true'));
  if(r.status!==200||Number(r.headers.get('content-length'))>MAX)throw Error('Incomplete or oversized response');
  const parts=[];let size=0;
  for await(const b of r.body){
    signal.throwIfAborted();
    if((size+=b.length)>MAX)throw Error('File exceeds 25 MiB');
    parts.push(b);
  }
  const bytes=Buffer.concat(parts);
  if(!size||(!native&&meta.size!=null&&size!==Number(meta.size))||
    (!native&&meta.md5Checksum&&meta.md5Checksum!==crypto.createHash('md5').update(bytes).digest('hex'))||
    (native && r.headers.get('content-type')?.split(';')[0]!==kind)||
    (kind==='application/pdf'&&bytes.subarray(0,5).toString()!=='%PDF-'))throw Error('Content verification failed');
  signal.throwIfAborted();
  const source={id,format:ext};
  const info=prior&&prior.sha256===sha(bytes)?prior:await files.put(filename,bytes,source);
  signal.throwIfAborted();
  deliver(info);
  return 'Verified deck file. Chat has a Save copy card. No host save claimed. '+JSON.stringify(info);
}
// The clock can only refresh one previously delivered object from this
// conversation. Neither a model response nor a URL can broaden the grant.
async function refresh(job,signal,options={}){
  const {session}=job,files=store(session,options.root);
  const prior=await files.data(job.file);
  const source=prior.info.source;
  if(!source||!source.id)throw Error('No verified source');
  const token=options.token;
  let file;
  await drive({action:'download',id:source.id,format:source.format},{
    session,signal,token,root:options.root,request:options.request,prior:prior.info,
    approve:async a=>!signal.aborted&&a.id===source.id&&a.action==='download',
    deliver:info=>{file=info;}
  });
  const changed=file.sha256!==prior.info.sha256;
  const result={file,changed};
  if(changed&&job.compare&&/\.(txt|csv|md)$/i.test(prior.info.name)&&/\.(txt|csv|md)$/i.test(file.name)){
    const current=await files.data(file.id);
    const sample=b=>b.subarray(0,16000).toString('utf8').slice(0,4000);
    result.comparison=JSON.stringify({goal:job.goal,previous:sample(prior.bytes),current:sample(current.bytes)});
  }
  return result;
}
module.exports={store,drive,refresh};
