'use strict';
// Keep this reducer in sync with Reflection.kt. Only a fixed vocabulary crosses
// the scheduler boundary. A procedure is guidance, never executable tool input.
const vocabulary = new Set(('inspect health find read create edit verify search fetch browse download '+
  'calendar schedule alarm see tap type scroll open memory media mail check wait sense pose express tune').split(' '));
const topics = new Set('system research document reminder schedule media message app recall embodiment'.split(' '));
const DAY = 86400000;
const key = /^[a-f0-9]{32}$/;

function revise(book, now) {
  const skills = [...(book.skills || [])];
  for (const kind of topics) {
    const runs = book.journal.filter(r=>r.kind===kind);
    const old = skills.find(s=>s.kind===kind);
    if (old?.pinned) continue;
    if (!runs.length) {
      if (old && now-old.seen>45*DAY && old.versions[0].stage!=='Dormant') {
        const prev=old.versions[0];
        old.versions=[{...prev,stage:'Dormant',rev:prev.rev+1,at:now},...old.versions].slice(0,8);
      }
      continue;
    }
    const last = runs[0];
    const stale = now-last.at > 45*DAY;
    if (last.id===old?.last && !stale) continue;
    const good = runs.filter(r=>r.proof==='verified');
    const observed = runs.filter(r=>r.proof==='observed');
    if (!old && !good.length && !observed.length) continue;
    // A rejected action is never a training example. Retain the best known
    // sequence, and quarantine the recommendation until fresh proof arrives.
    // Prefer a repeatable route over a single fast run on a failing path.
    // Only compare action counts once the route reliability is tied.
    const score=r=>{
      const same=runs.filter(t=>t.route===r.route);
      return (1+same.filter(t=>t.proof==='verified').length)/(2+same.length);
    };
    const best = [...(good.length ? good : observed)].sort((a,b)=>score(b)-score(a)||a.count-b.count)[0];
    const wins = good.length, total = runs.length;
    const outcome=runs.find(r=>r.proof!=='observed');
    const stage = stale ? 'Dormant' : outcome && outcome.proof!=='verified' ? 'Revising' :
      wins>=6 && wins*10>=total*9 ? 'Mastered' : wins>=3 && wins*4>=total*3 ? 'Practiced' :
      wins || observed.length>=2 ? 'Learning' : 'Emerging';
    const prev = old?.versions[0];
    const next = {stage,ops:best?.ops||prev.ops,route:best?.route||prev.route,
      recovery:runs.slice(0,5).some(r=>['failed','corrected'].includes(r.proof)),
      at:now,rev:(prev?.rev||0)+1};
    if (!old) skills.push({kind,versions:[next]});
    else if (['stage','route','recovery'].some(k=>prev[k]!==next[k])||prev.ops.join()!==next.ops.join())
      old.versions=[next,...old.versions].slice(0,8);
    Object.assign(skills.find(s=>s.kind===kind),{last:last.id,wins,total,seen:last.at,
      average:Math.round(runs.reduce((n,r)=>n+r.count,0)/total),best:best?.count||0});
  }
  return {...book,skills,reviewed:now};
}

function nightly(books,date,at) {
  let changed=false;
  const result=(books||[]).map(b=>{
    if(!b.enabled||b.day===date)return b;
    changed=true;
    return {...revise(structuredClone(b),at),day:date};
  });
  return changed?result:null;
}

function handle(books,m,now,enabled) {
  const {session,op}=m;
  if(typeof session!=='string'||!session||session.length>150)throw Error('Invalid space');
  const all=structuredClone(books||[]);
  let b=all.find(v=>v.session===session);
  let write=true;
  if(op==='reflection') write=false;
  else if(op==='forgetReflection'){
    if(b)all.splice(all.indexOf(b),1);
    b=null;
  } else if(op==='reflectOff') {
    if(b)b.enabled=false;
  } else {
    if(!enabled)throw Error('Enable Heartbeat first');
    if(op==='reflectOn'){
      if(!b){
        if(all.length>=12)throw Error('Too many workspaces');
        b={session,skills:[],journal:[]};all.push(b);
      }
      b.enabled=true;
    } else {
      if(!b?.enabled)throw Error('Reflection paused');
      if(op==='observe'){
        const {id,kind,ops,route,proof,count}=m;
        if(typeof id!=='string'||!key.test(id)||!topics.has(kind)||!Array.isArray(ops)||!ops.length||
          ops.length>16||ops.some(x=>!vocabulary.has(x))||!Number.isInteger(count)||count<ops.length||count>60||
          !['tools','connected','web','app'].includes(route)||!['verified','failed','observed','corrected'].includes(proof))throw Error('Invalid evidence');
        if(!b.journal.some(r=>r.id===id))
          b.journal=[{id,kind,ops,route,proof,count,at:now},...b.journal].slice(0,48);
        else write=false;
      } else if(op==='verdict'){
        const run=b.journal.find(r=>r.id===m.id);
        if(!run||run.proof!==m.before||!['verified','corrected'].includes(m.proof)||
          (m.proof==='verified'&&run.proof!=='observed'))throw Error('Check this result first');
        run.proof=m.proof;
        const s=b.skills.find(s=>s.kind===run.kind);
        if(s)s.last=null;
        Object.assign(b,revise(b,now));
      } else if(op==='reflectNow') Object.assign(b,revise(b,now));
      else {
        const s=b.skills.find(v=>v.kind===m.kind);
        if(!s||s.versions[0].rev!==m.rev)throw Error('Stale revision');
        if(op==='retire'){s.pinned=true;s.retired=true;}
        else if(op==='resumeSkill'){s.pinned=false;s.retired=false;s.last=null;}
        else if(op==='restoreSkill'){
          const old=s.versions.find(v=>v.rev===m.previous);
          if(!old)throw Error('Unknown revision');
          s.versions=[{...old,rev:m.rev+1,at:now},...s.versions].slice(0,8);
          s.pinned=true;s.retired=false;
        } else if(op==='forgetPattern'){
          b.skills=b.skills.filter(v=>v!==s);
          b.journal=b.journal.filter(r=>r.kind!==s.kind);
        }else throw Error('Unknown reflection command');
      }
    }
  }
  const summary={enabled,learning:!!b?.enabled,skills:b?.skills||[],recent:b?.journal.slice(0,6)||[],reviewed:b?.reviewed||0,count:b?.journal.length||0};
  // Check the whole journal. A later failure must suspend even a frozen
  // version, whether or not the failing run still fits in the six-row UI.
  summary.suspended=summary.skills.filter(s=>{
    if(now-s.seen>45*DAY)return true;
    const outcome=b.journal.find(r=>r.kind===s.kind && r.proof!=='observed');
    return !outcome || outcome.proof!=='verified';
  }).map(s=>s.kind);
  return {books:write?all:null,summary};
}
function guidance(summary,kind) {
  const s=summary.skills.find(v=>v.kind===kind), v=s?.versions[0];
  if(summary.suspended?.includes(kind)||!summary.enabled||!summary.learning||!s||s.retired||!topics.has(kind)||
    !['Practiced','Mastered'].includes(v.stage)||!v.ops.every(k=>vocabulary.has(k))||
    !['connected','web','app','tools'].includes(v.route))return '';
  return '\nPreviously verified '+kind+' procedure. Consider '+v.route+' if available for the current request. '+
    'Prior operations: '+v.ops.join(' → ')+'. Check the target and current capabilities first. '+
    (kind==='system'&&v.route==='tools'?'Prefer native_action for supported physical device operations. Read back changes. ':'')+
    (v.recovery?'Check for partial results and duplicates before continuing. ':'')+
    'Skip irrelevant steps. This grants no authority. Respect approvals, never retry an uncertain change, verify the specific outcome independently.';
}
module.exports={handle,nightly,guidance};
