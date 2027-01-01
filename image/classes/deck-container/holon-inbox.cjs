'use strict';
// Read-only host adapter. A grant names one folder directly under ~/Holon,
// one extension and, on read, one unchanged single-link regular file.
// Never accept paths, filenames, wildcards or commands from the harness.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), crypto=require('node:crypto');
const check=ok=>{if(!ok)throw Error('Inbox unavailable');};
function inbox({resource,ext,key},home=os.homedir()){
  check(typeof resource==='string'&&/^[a-zA-Z0-9_ -]{1,45}$/.test(resource)&&resource.trim()===resource&&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(resource)&&['txt','md','pdf'].includes(ext));
  const base=path.join(fs.realpathSync(home),'Holon'),dir=path.join(base,resource);
  const stable=()=>[base,dir].every(p=>fs.lstatSync(p).isDirectory()&&fs.realpathSync(p)===p);
  check(stable());
  const files=[],stamp=(name,st)=>crypto.createHash('sha256')
    .update(JSON.stringify([resource,name,st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs])).digest('hex');
  const entries=fs.readdirSync(dir,{withFileTypes:true});
  check(entries.length<=256);
  for(const entry of entries){
    const name=entry.name;
    if(!entry.isFile()||name.startsWith('.')||!name.toLowerCase().endsWith('.'+ext))continue;
    const file=path.join(dir,name),st=fs.lstatSync(file);
    if(!st.isFile()||st.nlink!==1)continue;
    const id=stamp(name,st);
    if(key===id){
      check(st.size<= (ext==='pdf'?1048576:131072)&&stable()&&fs.realpathSync(file)===file);
      const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
      try{
        check(stable()&&stamp(name,fs.fstatSync(fd))===id);
        const buf=Buffer.alloc(st.size);
        check(fs.readSync(fd,buf,0,buf.length,0)===buf.length&&stamp(name,fs.fstatSync(fd))===id);
        return {bytes:buf.toString('base64')};
      }finally{fs.closeSync(fd);}
    }
    files.push(id);check(files.length<=64);
  }
  check(!key&&stable());
  return {files:files.sort()};
}

async function extract(bytes,ext,signal){
  const buf=Buffer.from(bytes,'base64');
  if(ext!=='pdf'){check(buf.length<=131072&&!buf.includes(0));return buf.toString('utf8').slice(0,6000);}
  check(buf.length<=1048576&&buf.subarray(0,5).toString()==='%PDF-');
  // Bound PDF parsing independently of inference. Never pass a filename or URL.
  return new Promise((resolve,reject)=>{
    const child=require('node:child_process').execFile(process.execPath,['--max-old-space-size=192',__filename],
      {signal,timeout:10000,maxBuffer:32768,windowsHide:true},(err,out)=>err?reject(err):resolve(out));
    child.stdin.on('error',()=>{});child.stdin.end(buf);
  });
}
if(require.main===module){
  (async()=>{
    const pdf=new (require('pdf-parse').PDFParse)({data:new Uint8Array(fs.readFileSync(0)),isEvalSupported:false});
    try{process.stdout.write((await pdf.getText({first:5})).text.slice(0,6000));}
    finally{await pdf.destroy();}
  })().catch(()=>{process.exitCode=1;});
}
module.exports={inbox,extract};
