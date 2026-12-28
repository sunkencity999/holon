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
