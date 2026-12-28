'use strict';
// Run with "holon web". Only this process owns the bounds and permissions
// of the three views. A site never shares the deck's session or preload.
const {app,BaseWindow,WebContentsView,session,ipcMain,shell,dialog}=require('electron');
const path=require('node:path');
const {external,scope}=require('./web-policy.cjs');
const port=Number(process.env.HOLON_WEB_PORT || 7750);
if(!Number.isInteger(port)||port<1||port>65535) throw Error('Invalid dashboard port');
const base='http://127.0.0.1:'+port;
const test=process.argv.includes('--web-smoke');
app.setName('Holon Web');
app.enableSandbox();
let win,deck,bar,guest,grant,revision=0,shared=false;
function view(partition,preload){
  const v=new WebContentsView({webPreferences:{partition,sandbox:true,contextIsolation:true,nodeIntegration:false,
    autoplayPolicy:"document-user-activation-required",webSecurity:true,webviewTag:false,allowRunningInsecureContent:false,disableDialogs:!preload,
    ...(preload?{preload:path.join(__dirname,preload)}:{})}});
  v.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  return v;
}
function layout(){
  if(!win||win.isDestroyed())return;
  const {width,height}=win.getContentBounds();
  const right=guest?Math.min(width-360,Math.max(490,Math.floor(width*.58))):0;
  const x=width-right;
  deck.setBounds({x:0,y:0,width:x,height});
  if(guest){
    bar.setBounds({x,y:0,width:right,height:88});
    guest.setBounds({x,y:88,width:right,height:height-88});
  }
}
function status(problem){
  if(!guest||guest.webContents.isDestroyed())return;
  const url=external(guest.webContents.getURL());
  bar.webContents.send('web:status',url||'',problem||(url?new URL(url).hostname:'Opening site…'));
}
// Browsing together: while this is on, the deck may ask for the text and a
// picture of the open page, one read per chat message. Only the person turns
// it on: in the bar, or in a native dialog the deck asked for. Closing the
// site or opening another turns it off.
function share(on){
  shared=!!on&&!!guest;
  for(const v of [bar,deck])if(v&&!v.webContents.isDestroyed())v.webContents.send('web:shared',shared);
  if(guest)status(shared?'Chat sees this page with each message':undefined);
}
async function picture(wc){
  const shot=await wc.capturePage();
  const {width}=shot.getSize();
  if(!width)return '';
  const small=width>1280?shot.resize({width:1280,quality:'good'}):shot;
  for(const quality of [72,45]){
    const data=small.toJPEG(quality).toString('base64');
    if(data.length<=1400000)return data;
  }
  return '';
}
function discard(){
  revision++;
  grant=null;
  if(shared)share(false);
  if(!guest)return;
  const old=guest;
  guest=null;
  win.contentView.removeChildView(old);
  win.contentView.removeChildView(bar);
  if(!old.webContents.isDestroyed())old.webContents.close({waitForBeforeUnload:false});
  layout();
}
const protectedSessions=new WeakSet();
function protect(s){
  if(protectedSessions.has(s))return;
  protectedSessions.add(s);
  s.setPermissionCheckHandler(()=>false);
  s.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
  s.setDevicePermissionHandler(()=>false);
  s.setDisplayMediaRequestHandler((_q,reply)=>reply({}));
  s.webRequest.onBeforeRequest((details,cb)=>{
    const local=details.resourceType!=='mainFrame' && /^(data:|blob:https:)/i.test(details.url);
    cb({cancel:!local&&!external(details.url)});
  });
  s.on('will-download',(event,item,wc)=>{
    if(!guest||wc!==guest.webContents||!external(item.getURL())||test){
      event.preventDefault();return;
    }
    const name=path.basename(item.getFilename()).replace(/[\u0000-\u001f\u202a-\u202e]/g,'').slice(0,150);
    const choice=dialog.showMessageBoxSync(win,{type:'question',message:'Download from '+new URL(item.getURL()).hostname+'?',
      detail:name,buttons:['Cancel','Choose location'],defaultId:0,cancelId:0});
    if(choice!==1)event.preventDefault();
    else item.setSaveDialogOptions({defaultPath:name});
  });
}
function allowedSender(event,v){
  return !!v && event.sender===v.webContents && event.senderFrame===v.webContents.mainFrame;
}
function trusted(event){
  if(!allowedSender(event,deck))return false;
  const url=new URL(event.senderFrame.url);
  return url.origin===base&&url.pathname==='/';
}
function openSite(request){
  const req=scope(request);
  if(!req)return false;
  discard();
  grant=req;
  guest=view('persist:holon-site-'+req.space);
  const wc=guest.webContents;
  protect(wc.session);
  const block=(e,url)=>{if(!external(url))e.preventDefault();};
  wc.on('will-navigate',block);
  wc.on('will-redirect',block);
  wc.on('did-start-navigation',(_e,_url,_inPlace,main)=>{
    if(main&&guest?.webContents===wc){revision++;status('Loading…');}
  });
  wc.on('did-navigate',()=>status());
  wc.on('did-navigate-in-page',()=>status());
  wc.on('did-fail-load',(_e,code,_why,_url,main)=>{
    if(main&&code!==-3&&guest?.webContents===wc)status('Page unavailable');
  });
  wc.on('render-process-gone',()=>{if(guest?.webContents===wc)discard();});
  wc.on('will-prevent-unload',e=>e.preventDefault());
  win.contentView.addChildView(bar);
  win.contentView.addChildView(guest);
  layout();status();
  const palette=request.colors;
  if(Array.isArray(palette)&&palette.length===3&&palette.every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c)))
    bar.webContents.send('web:colors',palette);
  wc.loadURL(req.url).catch(()=>{if(guest?.webContents===wc)status('Page unavailable');});
  return true;
}
// Only the native picker can name an application. A web page or model
// cannot supply a path, executable, command line or arguments.
let picking=false;
ipcMain.handle('web:apps',async event=>{
  if(test||picking||!trusted(event))return false;
  picking=true;
  try{
    const [root,ext]=process.platform==='darwin'?['/Applications','.app']:
      process.platform==='win32'?[path.join(process.env.ProgramData,'Microsoft','Windows','Start Menu','Programs'),'.lnk']:
        ['/usr/share/applications','.desktop'];
    const result=await dialog.showOpenDialog(win,{title:'Choose an installed application',defaultPath:root,
      properties:['openFile'],filters:[{name:'Applications',extensions:[ext.slice(1)]}]});
    if(result.canceled||result.filePaths.length!==1)return false;
    const file=require('node:fs').realpathSync(result.filePaths[0]);
    const relative=path.relative(root,file);
    if(path.isAbsolute(relative)||relative.startsWith('..')||path.extname(file).toLowerCase()!==ext){
      dialog.showErrorBox('Choose an installed app','Choose an application under '+root);
      return false;
    }
    const review=await dialog.showMessageBox(win,{type:'question',message:'Launch this application?',detail:file,
      buttons:['Cancel','Launch'],defaultId:0,cancelId:0});
    if(review.response!==1||!trusted(event))return false;
    if(process.platform==='linux'){
      await require('node:util').promisify(require('node:child_process').execFile)('gio',['launch',file],{timeout:10000});
    }else if(await shell.openPath(file))throw Error();
    return true;
  }catch{dialog.showErrorBox('Holon Web','Application unavailable.');return false;}
  finally{picking=false;}
});
ipcMain.handle('web:open',(event,req)=>trusted(event)&&openSite(req));
ipcMain.on('web:close',event=>{if(trusted(event))discard();});
ipcMain.on('web:full',event=>{if(trusted(event))win.setFullScreen(!win.isFullScreen());});
ipcMain.handle('web:share',async(event,on)=>{
  if(!trusted(event)||!guest)return false;
  if(on!==true){share(false);return false;}
  if(shared)return true;
  if(!test){
    const open=guest;
    const choice=(await dialog.showMessageBox(win,{type:'question',message:'Let Chat see the pages you browse here?',
      detail:'With each message you send in Chat, Holon sends your configured model the address, the text and, if you choose, a picture of the page open here. That includes pages you are signed in to. Holon cannot click or type in the page. Sharing stops when you close the site or turn it off.',
      buttons:['Cancel','Share with Chat'],defaultId:0,cancelId:0})).response;
    if(choice!==1||guest!==open||!trusted(event))return false;
  }
  share(true);return true;
});
// One fixed read in an isolated world, as for Copy to deck, and one capture of
// what is on screen. The address goes without its query string or fragment.
ipcMain.handle('web:look',async(event,withPicture)=>{
  if(!trusted(event)||!guest||!shared)return null;
  const wc=guest.webContents,previous=revision,url=external(wc.getURL());
  if(!url||wc.isLoadingMainFrame())return null;
  try{
    const data=await wc.executeJavaScriptInIsolatedWorld(101,[{code:
      '({text:(document.body?document.body.innerText:"").slice(0,24000),selection:document.activeElement&&document.activeElement.matches("input,textarea,select")?"":window.getSelection().toString().trim().slice(0,6000),title:document.title.slice(0,120)})'}]);
    const image=withPicture===true?await picture(wc).catch(()=>''):'';
    if(previous!==revision||!shared||wc!==guest?.webContents||url!==wc.getURL())return null;
    const u=new URL(url);
    return {url:u.origin+u.pathname,title:data.title,text:data.text,selection:data.selection,image};
  }catch{return null;}
});
ipcMain.on('web:command',async (event,action,text)=>{
  if(!allowedSender(event,bar)||!guest)return;
  const wc=guest.webContents, history=wc.navigationHistory;
  if(action==='ready')status();
  if(action==='share')share(!shared);
  if(action==='close')discard();
  if(action==='back' && history.canGoBack())history.goBack();
  if(action==='next' && history.canGoForward())history.goForward();
  if(action==='reload')wc.reload();
  if(action==='go'){
    const url=external(text);
    if(!url)return status('Use a public HTTPS URL');
    wc.loadURL(url).catch(()=>status('Page unavailable'));
  }
  if(action!=='clip')return;
  const previous=revision,url=external(wc.getURL());
  if(!url||wc.isLoadingMainFrame())return status('Wait for the page');
  try{
    // A single fixed read in an isolated world. No cookies, field values,
    // page-selected JS, HTML, or ongoing observation.
    const data=await wc.executeJavaScriptInIsolatedWorld(101,[{code:
      '({text:document.activeElement.matches("input,textarea,select")?"":(window.getSelection().toString().trim()||document.body.innerText).slice(0,48000),title:document.title.slice(0,120)})'}]);
    if(previous!==revision||wc!==guest?.webContents||url!==wc.getURL())return;
    if(!data.text.trim())return status('Select page text outside a form');
    deck.webContents.send('web:clip',{id:grant.id,url,text:data.text,title:data.title});
    status('Copied to Web · No model call');
  }catch{status('Text unavailable');}
});
async function start(){
  win=new BaseWindow({width:1440,height:900,minWidth:880,minHeight:560,show:!test,title:'Holon Web',autoHideMenuBar:true});
  deck=view('persist:holon-dashboard','web-preload.cjs');
  bar=view('holon-toolbar','web-bar.cjs');
  const d=deck.webContents;
  for(const name of ['will-navigate','will-redirect']){
    d.on(name,(e,url)=>{if(new URL(url).origin!==base){e.preventDefault();discard();}});
    bar.webContents.on(name,e=>e.preventDefault());
  }
  d.setWindowOpenHandler(({url})=>{
    const dest=new URL(url);
    const pre=dest.protocol==='http:' && ['127.0.0.1','localhost'].includes(dest.hostname) &&
      !dest.username&&!dest.password&&dest.port===(process.env.HOLON_PRE_PORT||'7749');
    if(pre||external(url)||(dest.origin===base&&dest.protocol==='http:'))shell.openExternal(url).catch(()=>{});
    return {action:'deny'};
  });
  d.on('did-start-navigation',(_e,_url,_same,main)=>{if(main)discard();});
  d.on('render-process-gone',discard);
  win.contentView.addChildView(deck);layout();
  win.on('resize',layout);
  win.on('close',discard);
  win.on('closed',()=>{
    for(const v of [deck,bar])if(!v.webContents.isDestroyed())v.webContents.close();
    app.quit();
  });
  await bar.webContents.loadFile(path.join(__dirname,'web-bar.html'));
  if(test)return smoke();
  await d.loadURL(base+'/?web=1');
}
async function smoke(){
  const assert=require('node:assert/strict'),d=deck.webContents;
  const request={id:'a'.repeat(32),space:'b'.repeat(32),url:'https://fixture.example/'};
  const s=session.fromPartition('persist:holon-site-'+request.space);
  const html=body=>new Response(body,{headers:{'Content-Type':'text/html'}});
  s.protocol.handle('https',()=>html('<body>fixture<input value="private"></body>'));
  d.session.protocol.handle('http',()=>html('<body>deck</body>'));
  await d.loadURL(base+'/?web=1');
  assert.equal(await d.executeJavaScript("typeof require+' '+typeof holonBrowser"),'undefined object');
  const open=r=>d.executeJavaScript('holonBrowser.open('+JSON.stringify(r)+')');
  assert.equal(await open({...request,url:base}),false);
  assert(await open(request));
  const wc=guest.webContents;
  if(wc.isLoading())await require('node:events').once(wc,'did-finish-load');
  assert.equal(await wc.executeJavaScript('typeof require + typeof holonBrowser + document.body.innerText'),'undefinedundefinedfixture');
  assert.notEqual(wc.session,d.session);
  assert.equal(await wc.executeJavaScript('window.open("https://fixture.example/")===null'),true);
  assert.equal(await wc.executeJavaScript('navigator.permissions.query({name:"geolocation"}).then(p=>p.state)'),'denied');
  await d.executeJavaScript('holonBrowser.receive(clip=>window.received=clip)');
  await bar.webContents.executeJavaScript('document.querySelector("#clip").click()');
  for(let i=0;i<50&&!await d.executeJavaScript('!!window.received');i++)
    await new Promise(resolve=>setTimeout(resolve,50));
  assert.deepEqual(await d.executeJavaScript('window.received'),{id:request.id,url:request.url,title:'',text:'fixture'});
  assert.equal(await d.executeJavaScript('holonBrowser.look(true)'),null);
  await d.executeJavaScript('holonBrowser.shared(on=>window.sharing=on)');
  assert.equal(await d.executeJavaScript('holonBrowser.share(true)'),true);
  const seen=await d.executeJavaScript('holonBrowser.look(false)');
  assert.deepEqual(seen,{url:request.url,title:'',text:'fixture',selection:'',image:''});
  await bar.webContents.executeJavaScript('document.querySelector("#share").click()');
  for(let i=0;i<50&&await d.executeJavaScript('window.sharing!==false');i++)
    await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await d.executeJavaScript('window.sharing'),false);
  assert.equal(await d.executeJavaScript('holonBrowser.look(false)'),null);
  assert.equal(await d.executeJavaScript('holonBrowser.share(true)'),true);
  await d.executeJavaScript('holonBrowser.close()');
  await new Promise(resolve=>setTimeout(resolve,100));
  assert(!guest && wc.isDestroyed());
  assert.equal(await d.executeJavaScript('window.sharing'),false);
  assert.equal(await d.executeJavaScript('holonBrowser.look(false)'),null);
  console.log('Browser isolation, permissions, copy, sharing and close passed');win.close();
}
app.whenReady().then(start).catch(e=>{
  console.error(test?e:e.message);
  if(!test)dialog.showErrorBox('Holon Web','Could not open the local deck. Start Holon first.');
  app.exit(1);
});
