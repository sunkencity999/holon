'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Deliberately absent from the guest. The main process verifies the exact
// sender, frame and origin again. No filesystem, shell or general IPC.
if(process.isMainFrame && location.protocol==='http:' && location.hostname==='127.0.0.1' && location.pathname==='/'){
  contextBridge.exposeInMainWorld('holonBrowser',{
    open:request=>ipcRenderer.invoke('web:open',request),
    pilot:cmd=>ipcRenderer.invoke('web:pilot',cmd),
    events:fn=>{ipcRenderer.on('web:pilot-event',(_,ev)=>fn(ev));},
    file:(id,action)=>ipcRenderer.invoke('web:file',id,action),
    close:()=>ipcRenderer.send('web:close'),
    apps:()=>ipcRenderer.invoke('web:apps'),
    full:()=>ipcRenderer.send('web:full'),
    receive:fn=>{ipcRenderer.on('web:clip',(_,value)=>fn(value));},
    // Browsing together. The main process decides whether a page is shared.
    share:on=>ipcRenderer.invoke('web:share',on===true),
    look:picture=>ipcRenderer.invoke('web:look',picture===true),
    shared:fn=>{ipcRenderer.on('web:shared',(_,on)=>fn(on===true));}
  });
}
