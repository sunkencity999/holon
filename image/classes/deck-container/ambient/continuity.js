// Explicit one-to-one exchange. The secret travels independently of the
// envelope. There is no background publisher, remote write or settings merge.
const continuityKeys=new Map();
window.addEventListener("pagehide",()=>continuityKeys.clear());
function continuityCodec(crypto){
  const enc=new TextEncoder(),version="holon-sync-1",aad=enc.encode(version);
  const bytes=n=>crypto.getRandomValues(new Uint8Array(n));
  function b64(data){
    let s="";
    for(const b of new Uint8Array(data))s+=String.fromCharCode(b);
    return btoa(s);
  }
  const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  return {
    generate:()=>b64(bytes(32)),
    async pair(secret){
      const raw=decode(secret.trim());
      if(raw.length!==32)throw Error("Use the full generated pairing code.");
      const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
      const fingerprint=b64(await crypto.subtle.digest("SHA-256",raw)).slice(0,16);
      raw.fill(0);return {key,fingerprint};
    },
    async seal(key,items){
      if(!items.length||items.length>40)throw Error("Select 1 to 40 items.");
      const clear=enc.encode(JSON.stringify({items}));
      if(clear.length>64000)throw Error("Select fewer items. Each copy can hold 64 KB.");
      const iv=bytes(12);
      const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad},key,clear);
      return [version,b64(iv),b64(data)].join(".");
    },
    async open(key,text){
      try{
        if(text.length>86000)throw Error();
        const parts=text.trim().split(".");
        if(parts.length!==3||parts[0]!==version||parts[1].length!==16)throw Error();
        const iv=decode(parts[1]);
        if(iv.length!==12)throw Error();
        const data=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad},key,decode(parts[2]));
        if(data.byteLength>64000)throw Error();
        const {items}=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
        if(!Array.isArray(items)||!items.length||items.length>40)throw Error();
        return items;
      }catch(e){throw Error("Check the pairing code and the complete encrypted copy. Nothing was imported.");}
    }
  };
}
function continuity(ui,token){
  "use strict";
  const {page,show,begin,btn,primary,row,heading,noteLine,panel,checked,field,notice,space,change,call,uid,here,definition,apiJSON}=ui;
  const session=talkingIn,sp=space();
  const safe=()=>here(token)&&!S.self&&!S.busy&&talkingIn===session;
  begin("Device sync","Share reviewed copies with one trusted deck. Each workspace keeps its own pairing until reload or Forget.");
  if(!window.crypto||!crypto.subtle||!window.TextEncoder){page.append(noteLine("Use the local deck on a device with Web Crypto."));return;}
  const codec=continuityCodec(crypto),pair=continuityKeys.get(session);
  if(!pair){
    page.append(noteLine("Generate a fresh code on one deck. Enter it on the other in private, separately from your copy. Anyone with the code can read and create copies. Never use a password or a provider key."));
    const code=field(page,"Private pairing code","",0,44);
    code.type="password";code.autocomplete="off";code.spellcheck=false;
    page.append(row(btn("Generate code",()=>{code.type="text";code.value=codec.generate();code.select();}),
      primary("Trust for this session",async()=>{
        if(!safe())return;
        const trusted=await codec.pair(code.value);
        if(!safe())return;
        code.value="";continuityKeys.set(session,trusted);show("Continuity");
      })));
    return;
  }
  page.append(panel("Check both decks",pair.fingerprint+" · Compare these characters in person before sharing."),
    row(btn("Forget pairing",()=>{continuityKeys.delete(session);show("Continuity");})),
    heading("Select outgoing copies"),noteLine("Inspect the exact text below. Leave out private data and secrets. No drafts, account settings, run histories or permissions are included automatically."));
  const consent=checked(page,"I verified the matching code on my other deck",false);
  const verify=()=>{if(!safe()||!consent.checked||pair!==continuityKeys.get(session))throw Error("Check that the codes match first.");};
  const kinds=["Note","Decision","Checklist","Document","Code","Journal","Link"];
  function clean(item){
    if(!item||typeof item!=="object")throw Error("Invalid copy.");
    if(item.type==="Reviewed"){
      if(!Array.isArray(item.keys)||!item.keys.length||item.keys.length>60||item.keys.some(k=>typeof k!=="string"||!/^(feed|health)\/[a-f0-9]{24}$/.test(k)))throw Error("Invalid review markers.");
      return {type:"Reviewed",keys:item.keys,title:"Living Deck · already reviewed",text:"Silence these "+item.keys.length+" matching findings here for seven days. No grants or private observations."};
    }
    if(item.type==="Skill")return {type:"Skill",data:definition(item.data)};
    if(item.type==="Identity"){
      if(typeof item.name!=="string"||item.name.length>70||/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(item.name)||
          typeof item.theme!=="string"||item.theme&&!HOLON.themes.some(v=>v.name===item.theme))throw Error("Check the workspace name or theme.");
      return {type:"Identity",title:"Workspace and appearance",name:item.name,theme:item.theme,
        text:"Workspace · "+(item.name||"Main deck")+"\nTheme · "+(item.theme||"Deck default"),kind:"Note"};
    }
    if(!["Sheet","Memory","Conversation","Checkpoint","Curiosity","Identity"].includes(item.type)||
       typeof item.title!=="string"||!item.title.trim()||item.title.length>100||typeof item.text!=="string"||
       !item.text.trim()||item.text.length>64000||/[\u0000\u202a-\u202e\u2066-\u2069]/.test(item.title+item.text))throw Error("Check the text and title of each copy.");
    return {type:item.type,title:item.title,text:item.text,kind:item.type==="Sheet"&&kinds.includes(item.kind)?item.kind:"Note"};
  }
  const outgoing=[],items=el("div"),incoming=el("div");
  function pick(parent,list,item,inspect){
    const data=item.data,card=el("details","studio-card");
    card.open=inspect;
    card.append(el("summary","",item.type+" · "+(data?data.name:item.title)));
    const text=data?Object.keys(data).map(k=>k+" · "+data[k]).join("\n"):item.text;
    card.append(el("pre","studio-ticket",text));
    const select=checked(card,inspect?"Keep a new local copy":"Include this item",false);
    let apply;
    if(inspect&&item.type==="Identity")apply=checked(card,"Also fill blank workspace name and theme preferences",false);
    if(inspect&&item.type==="Checkpoint"&&item.text.length<=4000&&!space().mark)
      apply=checked(card,"Also use as a checkpoint if this workspace has none",false);
    if(apply){
      apply.disabled=true;
      select.onchange=()=>{apply.disabled=!select.checked;if(!select.checked)apply.checked=false;};
    }
    list.push({item,select,apply});parent.append(card);
  }
  const offer=item=>pick(items,outgoing,item,false);
  const theme=[sp.theme,V.set.theme].find(value=>HOLON.themes.some(t=>t.name===value))||"";
  if(sp.name||theme)offer(clean({type:"Identity",name:sp.name||"",theme}));
  if(sp.mark&&sp.mark.text)offer({type:"Checkpoint",title:"Next step",text:sp.mark.text});
  const dialogue=Array.from(log.querySelectorAll(".turn")).slice(-8).map(t=>(t.classList.contains("you")?"You":"Holon")+"\n"+(replySource.get(t)||t.textContent)).join("\n\n");
  if(dialogue)offer({type:"Conversation",title:"Recent conversation",text:dialogue});
  for(const s of sp.skills||[])offer({type:"Skill",data:definition(s)});
  for(const c of sp.cards||[])offer({type:"Sheet",title:c.title.slice(0,100),kind:c.kind,text:c.text});
  page.append(items);
  const query=field(page,"Find local memories by keyword","",0,120);
  const findings=btn("List curiosity findings",async()=>{
    const c=(await call("heartbeat",{op:"read"})).heartbeat.curiosity;
    if(!safe())return;
    if(!c||!c.items.length)throw Error("No recent findings.");
    for(const v of c.items)offer({type:"Curiosity",title:c.threads[v.thread-1].slice(0,100),text:[v.change,v.quote,v.url].filter(Boolean).join("\n")});
    findings.disabled=true;
  });
  page.append(row(btn("Find memories",async()=>{
    if(!query.value.trim())throw Error("Enter a keyword first.");
    const r=await call("recall",{query:query.value.trim()});
    if(!safe())return;
    notice(r.notes.length+" local matches");
    for(const m of r.notes)offer({type:"Memory",title:m.name.slice(0,100),text:m.body});
  }),findings,btn("Include reviewed findings",async()=>{
    const data=(await call("life",{op:"status"})).life;
    if(!safe())return;
    const keys=data.events.filter(x=>x.reviewed&&/^(feed|health)\//.test(x.key)).map(x=>x.key);
    if(!keys.length)throw Error("Mark a Living Deck brief reviewed first.");
    offer(clean({type:"Reviewed",keys}));
  })));
  const raw=field(page,"Encrypted copy · transfer this text only", "",4,86000);
  raw.spellcheck=false;raw.autocomplete="off";
  let sealed="";
  items.addEventListener("change",()=>{if(sealed){raw.value="";sealed="";incoming.textContent="";}});
  raw.oninput=()=>{incoming.textContent="";sealed="";};
  async function seal(){
    verify();
    const selected=()=>outgoing.filter(o=>o.select.checked).map(o=>clean(o.item));
    const snapshot=selected();
    const copy=await codec.seal(pair.key,snapshot);
    if(JSON.stringify(snapshot)!==JSON.stringify(selected()))throw Error("Selection changed. Encrypt it again.");
    verify();incoming.textContent="";raw.value=sealed=copy;raw.select();
    notice("Encrypted. Transfer the selected text or use the paired relay.");
  }
  async function review(){
    verify();incoming.textContent="";
    const source=raw.value,copies=(await codec.open(pair.key,source)).map(clean);
    verify();if(source!==raw.value)return;
    const incomingItems=[];
    incoming.append(heading("Review on this deck"),noteLine("Skills start at revision 1 with no approvals. Other items become unpinned Desk sheets. Optional settings and checkpoints only fill empty fields. Review instructions before using imported text."));
    for(const item of copies)pick(incoming,incomingItems,item,true);
    incoming.append(row(primary("Save selected copies",async()=>{
      verify();if(source!==raw.value)throw Error("Review the current copy first.");
      const selected=incomingItems.filter(o=>o.select.checked);
      if(!selected.length)throw Error("Select an item to keep.");
      let added=0;
      const acknowledgments=selected.filter(o=>o.item.type==="Reviewed");
      if(acknowledgments.length){
        const data=(await call("life",{op:"status"})).life;
        if(!safe())return;
        await call("life",{op:"ack",keys:acknowledgments[0].item.keys,rev:data.rev});
        added++;
      }
      if(acknowledgments.length!==selected.length)await change(s=>{
        for(const {item,apply} of selected){
          if(item.type==="Reviewed")continue;
          if(apply&&apply.checked&&item.type==="Identity"){
            if(!s.name&&item.name)s.name=item.name;
            if(!s.theme&&item.theme)s.theme=item.theme;
          }
          if(apply&&apply.checked&&item.type==="Checkpoint"&&!s.mark)
            s.mark={text:item.text,at:Date.now(),draft:""};
          if(item.type==="Skill"){
            const list=s.skills||(s.skills=[]);
            if(list.some(v=>JSON.stringify(definition(v))===JSON.stringify(item.data)))continue;
            if(list.length>=32||list.some(v=>v.name.toLowerCase()===item.data.name.toLowerCase()))throw Error("Skill name already used or no free slots. Deselect that skill. Nothing was saved.");
            list.unshift(Object.assign({},item.data,{rev:1,id:uid(),at:Date.now()}));
          }else{
            const list=s.cards||(s.cards=[]);
            if(list.some(v=>v.title===item.title&&v.text===item.text&&v.kind===item.kind))continue;
            list.unshift({id:uid(),at:Date.now(),title:item.title,text:item.text,kind:item.kind,pin:false,source:"Device sync · "+item.type});
          }
          added++;
        }
      },session);
      if(safe()){show("Continuity");notice(added+" new copies saved. Identical copies skipped.");}
    })));
  }
  page.append(row(primary("Encrypt selected",seal),btn("Review encrypted copy",review)));
  const wrap=text=>JSON.stringify({format:"holon-note-1",title:"Holon encrypted copy",text});
  async function send(){
    verify();
    if(!sealed||sealed!==raw.value)throw Error("Encrypt the selected copies again.");
    const text=wrap(sealed);
    if(text.length>4000)throw Error("Use manual transfer for larger copies or select fewer items.");
    if(MOBILE)await apiJSON("/api/peer","POST",{action:"push",id:uid(),text});
    else await change((s,d)=>{
      if(d.offer&&Date.now()-d.offer.at<600000)throw Error("An offer is active. Withdraw it in Hand off first.");
      d.offer={text,at:Date.now()};
    });
    notice(MOBILE?"Delivered to the desktop inbox.":"Offered to the paired phone for ten minutes.");
  }
  async function receive(){
    verify();
    let text;
    if(MOBILE)text=(await apiJSON("/api/peer","POST",{action:"pull",id:uid()})).text;
    else{await ui.load();const inbox=ui.doc().inbox;text=inbox&&inbox.text;}
    if(!text)throw Error("No incoming copy.");
    const copy=JSON.parse(text);
    if(copy.title!=="Holon encrypted copy")throw Error("Review ordinary sheets in Hand off.");
    verify();raw.value=copy.text;sealed="";await review();
  }
  page.append(noteLine("Optional paired relay · small copies only. Use Hand off to withdraw an offer or clear an inbox."),
    row(btn(MOBILE?"Send to desktop":"Offer to phone",send),btn(MOBILE?"Get desktop copy":"Read phone inbox",receive)),incoming);
}
