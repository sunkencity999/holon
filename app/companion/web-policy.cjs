'use strict';
// All external pages live in a separate, unprivileged renderer. Treat the
// arguments from the deck and the document as untrusted at the host boundary.
function external(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\//i.test(value) ||
      /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(u.hostname) ||
        /\.(localhost|local|internal|lan|home|arpa)$/i.test(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}
function scope(request) {
  if (!request || typeof request !== 'object') return null;
  const {id,space,url} = request;
  if (![id,space].every(s=>typeof s==='string' && /^[a-f0-9]{32}$/.test(s))) return null;
  const href = external(url);
  return href ? {id,space,url:href} : null;
}
module.exports={external,scope};

// Only the trusted host owns a snapshot. The model can index it, never
// supply a label to the approval dialog or a selector to the renderer.
function actionFor(snapshot,cmd){
  if(!snapshot||!cmd||snapshot.version!==cmd.version||!Array.isArray(snapshot.controls))return null;
  const {action,n,text}=cmd;
  if(action==='down'||action==='up')return {action};
  if(!Number.isInteger(n)||n<1||n>36)return null;
  const item=snapshot.controls[n-1];
  if(!item||item.n!==n||!item.label)return null;
  const out={action,n,label:item.label,key:item.key};
  if(action==='click'&&['link','button'].includes(item.type))return out;
  if(typeof text!=='string'||!text.trim()||text.length>400||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text))return null;
  if((action==='type'&&item.type==='field')||(action==='select'&&item.type==='select'&&item.options.includes(text)))return {...out,text};
  return null;
}
module.exports.actionFor=actionFor;
