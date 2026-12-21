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
