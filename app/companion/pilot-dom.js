// Fixed, self-contained guest code used by both live views. No bridge, arbitrary
// selectors, URLs or model-generated script. All results are untrusted data.
(function pilotDOM(request) {
  'use strict';
  const stop=reason=>({stop:reason});
  if (location.origin!==request.origin || window!==top) return stop('Site changed');
  const short=(v,n)=>String(v||'').replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g,' ').trim().slice(0,n);
  const visible=n=>{
    const r=n.getBoundingClientRect();
    if(!r.width||!r.height||r.bottom<=0||r.top>=innerHeight||r.left>=innerWidth||r.right<=0)return false;
    const style=getComputedStyle(n);
    return style.visibility==='visible'&&style.opacity!=='0'&&!n.closest('[hidden],[inert],[aria-hidden=true]');
  };
  const sensitive=/pass(word|code)?\b|log\s?in|sign\s?in|security code|one.time|authenticat|verification code|credit.card|card.number|cvv|otp\b|cc-|secret|private key|payment|billing|captcha/i;
  if(Array.from(document.querySelectorAll('input[type=password],input[autocomplete="one-time-code"],input[autocomplete^="cc-"]')).some(visible))
    return stop('Finish sign-in or sensitive fields yourself');
  const controls=[],targets=[];
  for(const n of Array.from(document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=menuitem],[role=tab],[role=link],[role=option]')).slice(0,1800)){
    if(!visible(n)||n.disabled||n.getAttribute('aria-disabled')==='true'||n.isContentEditable)continue;
    const field=n.matches('input,textarea');
    if(field && !['text','textarea','search'].includes(n.type))continue;
    const label=short(n.getAttribute('aria-label')||n.placeholder||(n.labels&&n.labels[0]&&n.labels[0].innerText)||(!field&&n.tagName!=='SELECT'&&n.innerText)||n.title,96);
    if(!label||sensitive.test([label,n.name,n.autocomplete,n.id].join(' ')))continue;
    const link=n.closest('a[href]');
    if(link && (link.origin!==location.origin||link.protocol!=='https:'||link.target==='_blank'))continue;
    if(n.form && new URL(n.form.action,location.href).origin!==location.origin)continue;
    const type=field?'field':n.tagName==='SELECT'?'select':link?'link':'button';
    const item={n:controls.length+1,type,label};
    // Optional direct reading navigation. Use the address itself, never a
    // site's event handler. Forms, downloads and opaque URLs still need review.
    if(type==='link'&&n===link&&!link.hasAttribute('download')&&!link.hasAttribute('onclick')&&
       !link.search&&!link.hash&&!link.username&&!link.password&&link.href!==location.href&&
       /^\/[a-z0-9._/-]{1,300}$/i.test(link.pathname)&&
       !/action|auth|confirm|approve|log[-_]?out|sign[-_]?out|delete|remove|unsubscribe|accept|cancel|purchase|order|pay|cart|send|share|publish|checkout|reset|revoke|activate|connect|join|follow|save|download|export|submit/i.test(link.pathname+' '+label))
      item.direct=true;
    if(type==='select')item.options=Array.from(n.options).slice(0,10).map(o=>short(o.text,42));
    // Bind the native approval to the observed choice, including the underlying
    // destination, without sending that destination to the planner.
    const signature=[item,link&&link.href,n.form&&n.form.action,n.id,n.name,n.type,n.value&&field?n.value.length:0];
    if(type==='select')signature.push(Array.from(n.options).slice(0,10).map(o=>o.value));
    let h=2166136261;
    const str=JSON.stringify(signature);
    for(let i=0;i<str.length;i++)h=Math.imul(h^str.charCodeAt(i),16777619);
    item.key=String(h>>>0);
    controls.push(item);targets.push(n);
    if(controls.length===36)break;
  }
  const a=request.action;
  if(a==='see'){
    let text='';
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let i=0;i<3500&&text.length<2600&&walker.nextNode();i++){
      const t=walker.currentNode,p=t.parentElement;
      if(!p||!t.nodeValue.trim()||p.closest('input,textarea,select,script,style,noscript,[contenteditable],[role=textbox]')||!visible(p))continue;
      text+=short(t.nodeValue,300)+' ';
    }
    return {controls,text:text.slice(0,2600)};
  }
  if(a==='up'||a==='down'){scrollBy(0,(a==='up'?-1:1)*innerHeight*.75);return {ok:true};}
  const i=request.n-1,t=targets[i],c=controls[i];
  if(!t||request.key!==c.key||request.label!==c.label)return {stale:true};
  const rect=t.getBoundingClientRect();
  const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
  if(!hit||!t.contains(hit))return {stale:true};
  if(a==='follow' && c.direct)location.assign(t.href);
  else if(a==='click' && ['link','button'].includes(c.type))t.click();
  else if(a==='type'&&c.type==='field'&&!t.readOnly){
    if(t.value && t.value!==request.text)return stop('Field already has text');
    const proto=t.tagName==='INPUT'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(t,request.text);
    t.dispatchEvent(new Event('input',{bubbles:true}));
    t.dispatchEvent(new Event('change',{bubbles:true}));
  }else if(a==='select'&&c.type==='select'){
    const options=Array.from(t.options).filter(o=>short(o.text,42)===request.text&&!o.disabled);
    if(options.length!==1)return {stale:true};
    t.selectedIndex=options[0].index;
    t.dispatchEvent(new Event('change',{bubbles:true}));
  }else return stop('Unsupported control');
  return {ok:true};
})
