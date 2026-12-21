'use strict';
// The host alone can re-arm this latch. Bind a whole turn to its starting
// epoch so even work received after a quick pause/resume is refused.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const file = path.join(os.homedir(), '.holon', 'desktop-gate.json');
function state() {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof data.epoch === 'string') return data;
  } catch (e) { if (e.code === 'ENOENT') return {paused:false, epoch:'initial'}; }
  return {paused:true};
}
function read() {
  const data = state();
  return data.paused === false ? data.epoch : null;
}
function watch(agent) {
  let ack;
  agent.holonEpoch = read();
  const timer = setInterval(() => {
    const data = state();
    if (agent.current && (data.paused || agent.current.epoch !== data.epoch)) agent._abortCurrent();
    if (data.paused && data.epoch && data.epoch !== ack) {
      try {
        fs.writeFileSync(file+'.ack',data.epoch,{mode:0o600});
        ack = data.epoch;
      } catch {}
    }
  }, 40);
  timer.unref();
  return timer;
}
module.exports = {read,watch};

// Compare settled positions at host input boundaries. PRE itself moves the
// pointer, so sampling continuously during injected moves would trip on them.
class Pointer {
  constructor() { this.position = null; this.stopped = false; }
  async check(cursor, signal) {
    if (signal.aborted || this.stopped) return false;
    const point = await cursor();
    if (signal.aborted) return false;
    const start = this.position;
    if (start && (!point || Math.hypot(point.x-start.x,point.y-start.y) >= 5)) {
      this.stopped = true;
      const epoch = require('node:crypto').randomUUID();
      const tmp = file+'.'+epoch;
      try {
        fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
        fs.writeFileSync(tmp,JSON.stringify({epoch,paused:true,reason:'pointer'}),{flag:'wx',mode:0o600});
        fs.renameSync(tmp,file);
      } catch { /* this turn stays revoked even on a read-only home */ }
      return false;
    }
    return !signal.aborted;
  }
  async settle(cursor, signal) {
    if (!signal.aborted && !this.stopped) this.position = await cursor();
  }
}
module.exports.Pointer = Pointer;
