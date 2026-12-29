'use strict';
// Volatile undo for ordinary, existing UTF-8 workspace documents. Never
// accept a path, bytes or command from the review window. No shell writes.
const fs=require('node:fs'), path=require('node:path'), {randomUUID}=require('node:crypto');
const entries=new Map();
function snapshot(file) {
  if(fs.realpathSync(file)!==file)return;
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.size>65536||s.nlink!==1)return;
  const bytes=fs.readFileSync(file),text=bytes.toString('utf8');
  if(text.includes('\0')||!bytes.equals(Buffer.from(text)))return;
  return {text,dev:s.dev,ino:s.ino};
}
function record(session,file,before,after,name) {
  const id=randomUUID();
  entries.set(id,{session,file,before,after,name,id,at:Date.now()});
  if(entries.size>16)entries.delete(entries.keys().next().value);
}
function edit(opts,args,cwd,apply){
  if(typeof args.path!=='string'||args.path.startsWith('~/'))return apply();
  let before,file;
  try{
    const root=fs.realpathSync(cwd);
    const rel=path.relative(cwd,path.resolve(cwd,args.path));
    file=path.resolve(root,rel);
    if(opts?.signal?.holon && opts.sessionId && !path.isAbsolute(rel) &&
       rel.split(path.sep).every(s=>s&&!s.startsWith('.')) &&
       /\.(md|txt|csv|html|css|js|ts|tsx|jsx|kt|py|rs|java|go|c|cpp|xml|json|yaml|yml)$/i.test(rel))before=snapshot(file);
  }catch{/* New or unsuitable files are not undoable. */}
  const result=apply();
  if(before && typeof result==='string' && !result.startsWith('Error:')){
    try{
      const after=snapshot(file);
      if(after&&before.dev===after.dev&&before.ino===after.ino&&before.text!==after.text)
        record(opts.sessionId,file,before,after,path.relative(fs.realpathSync(cwd),file));
    }catch{/* Do not misreport a successful write. */}
  }
  return result;
}
function review(session,m) {
  if(m.action==='changes')return {changes:[...entries.values()].reverse().filter(e=>e.session===session)
    .map(e=>({id:e.id,at:e.at,name:e.name}))};
  const e=entries.get(m.id);
  if(!e||e.session!==session)throw Error();
  if(m.action==='diff')return {before:e.before.text,after:e.after.text};
  if(m.action!=='undo')throw Error();
  const current=snapshot(e.file);
  if(!current||current.text!==e.after.text||current.ino!==e.after.ino||current.dev!==e.after.dev)
    return {error:'File changed. No restoration was made.'};
  const fd=fs.openSync(e.file,fs.constants.O_RDWR|(fs.constants.O_NOFOLLOW||0));
  try{
    const st=fs.fstatSync(fd);
    if(st.ino!==current.ino||st.dev!==current.dev||st.nlink!==1||st.size>65536||fs.readFileSync(fd,'utf8')!==current.text)
      throw Error();
    const bytes=Buffer.from(e.before.text);
    let offset=0;
    while(offset<bytes.length){
      const n=fs.writeSync(fd,bytes,offset,bytes.length-offset,offset);
      if(!n)throw Error();
      offset+=n;
    }
    fs.ftruncateSync(fd,bytes.length);
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  entries.delete(m.id);
  record(session,e.file,e.after,e.before,e.name);
  return {restored:true};
}
module.exports={edit,review};
