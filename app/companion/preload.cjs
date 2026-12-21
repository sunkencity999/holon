const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('deck', {
  act:(action,value) => ipcRenderer.send('action',action,value),
  onClear:fn => ipcRenderer.on('clear-view',fn),
  watch:fn => ipcRenderer.on('state',(_event,data) => fn(data))
});
