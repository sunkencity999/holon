'use strict';
const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const input=document.querySelector('input');
  document.querySelectorAll('button').forEach(b=>b.onclick=()=>ipcRenderer.send('web:command',b.id));
  document.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    ipcRenderer.send('web:command','go',input.value.trim());
    input.blur();
  };
  ipcRenderer.on('web:colors',(_,colors)=>{
    for(const [i,k] of ['ink','accent','bg'].entries())document.body.style.setProperty('--'+k,colors[i]);
  });
  ipcRenderer.on('web:shared',(_,on)=>{
    const b=document.querySelector('#share');
    b.textContent=on?'Stop sharing':'Share with Chat';b.setAttribute('aria-pressed',String(on===true));
  });
  ipcRenderer.on('web:status',(_,u,message)=>{
    if(document.activeElement!==input) input.value=u;
    document.querySelector('output').textContent=message;
  });
  ipcRenderer.send('web:command','ready');
});
