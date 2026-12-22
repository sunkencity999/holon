'use strict';
// A worker owns the OS references for one selection. No titles, selectors,
// coordinates or native handles supplied by the renderer ever reach a worker.
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const errors = {
  permission:'Allow Accessibility for the launching app in System Settings, then retry.',
  missing:'Install Python 3, PyGObject and the AT-SPI 2 typelib in a graphical session.',
  stale:'The window or its controls changed. Inspect again.',
  unavailable:'No accessible target. Check desktop permissions and try again.'
};
const actions = ['press','toggle','replace'];
function native() {
  const [cmd,...args] = {
    darwin:['/usr/bin/swift',path.join(__dirname,'scope.swift')],
    win32:['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'scope.ps1')],
    linux:['python3','-I',path.join(__dirname,'scope.py')]
  }[process.platform];
  const child = spawn(cmd,[...args,String(process.pid)],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  let active, buffer = '', closed = false;
  function close() {
    if (closed) return;
    closed = true;
    child.kill();
    if (active) { clearTimeout(active.timer); active.reject(Error('Window helper unavailable or timed out. Check desktop dependencies.')); }
    active = null;
  }
  child.once('error',close);
  child.once('close',close);
  child.stdin.on('error',close);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',data => {
    buffer += data;
    if (buffer.length > 256*1024 || !active) return close();
    if (!buffer.includes('\n')) return;
    const {timer,resolve,reject} = active;
    clearTimeout(timer);
    active = null;
    try {
      const value = JSON.parse(buffer);
      buffer = '';
      if (value.error) reject(Error(errors[value.error] || errors.unavailable));
      else resolve(value);
    } catch { reject(Error('Unrecognized window helper reply.')); close(); }
  });
  return {close, send(message) {
    return new Promise((resolve,reject) => {
      if (active || closed) return reject(Error('Reopen the window picker.'));
      active = {resolve,reject,timer:setTimeout(close,message.op === 'list' ? 20000 : 8000)};
      child.stdin.write(JSON.stringify(message)+'\n');
    });
  }};
}
function moved(start, point, panel) {
  if (!start || !point || !panel) return true;
  const {x,y,width,height} = panel;
  if (point.x >= x && point.y >= y && point.x < x+width && point.y < y+height) return false;
  return Math.hypot(start.x-point.x,start.y-point.y) >= 5;
}
function checked(items, controls) {
  if (!Array.isArray(items) || items.length > 120) throw Error(errors.unavailable);
  return items.map(({label,action},index) => {
    if (typeof label !== 'string' || !label.trim() || label.length > 512 ||
        (controls && !actions.includes(action))) throw Error(errors.unavailable);
    return {index,label:label.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' '),action};
  });
}
class Scope {
  constructor(make = native, clock = Date.now) {
    this.make = make;
    this.clock = clock;
    this.clear();
  }
  clear() {
    this.worker?.close();
    this.worker = this.origin = null;
    this.view = {};
  }
  async request(msg) {
    const worker = this.worker;
    if (!worker || this.view.busy) throw Error('Choose a fresh window.');
    this.view.busy = true;
    try {
      const result = await worker.send(msg);
      if (worker !== this.worker) throw Error('Selection expired.');
      return result;
    } finally {
      if (worker === this.worker) this.view.busy = false;
    }
  }
  async list() {
    this.clear();
    this.worker = this.make();
    this.view.expires = this.clock()+90000;
    const result = await this.request({op:'list'});
    this.view.windows = checked(result.windows,false);
    if (!this.view.windows.length) throw Error('No accessible windows found.');
  }
  async select(index,point) {
    if (!Number.isInteger(index) || !this.view.windows?.[index] || this.clock() >= this.view.expires) throw Error(errors.stale);
    this.view.target = this.view.windows[index].label;
    if (this.view.windows.filter(w => w.label === this.view.target).length !== 1) {
      throw Error('These windows have identical names. Rename one or close the duplicate, then list again.');
    }
    this.origin = point;
    delete this.view.windows;
    const result = await this.request({op:'select',index});
    this.view.controls = checked(result.controls,true);
    if (!this.view.controls.length) throw Error('This window has no supported named controls.');
    this.view.expires = this.clock()+60000;
  }
  preview(index,text) {
    const control = this.view.controls?.[index];
    if (!Number.isInteger(index) || !control || this.view.busy || this.clock() >= this.view.expires) throw Error(errors.stale);
    if (this.view.controls.some(other => other !== control && other.label === control.label && other.action === control.action)) {
      throw Error('Several controls have this label. Use the app directly for this step.');
    }
    if (control.action === 'replace') {
      if (typeof text !== 'string' || !text || text.length > 2000 || /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text)) {
        throw Error('Provide up to 2,000 characters of plain replacement text.');
      }
    } else text = '';
    this.view.review = {...control,id:randomUUID(),text};
  }
  async apply(id, point, bounds) {
    const {review,expires} = this.view;
    if (!review || id !== review.id || this.clock() >= expires || moved(this.origin,point,bounds)) throw Error(errors.stale);
    delete this.view.review;
    return this.request({op:'apply',index:review.index,text:review.text,expires});
  }
}
module.exports = {Scope,moved,native};
