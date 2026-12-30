'use strict';
// While PRE operates this computer's desktop, say so on its screen, and when
// the turn is over bring the person back to Holon, where the answer is.
//
// This runs where the desktop is: in the PRE server on an ordinary install, in
// the host helper when PRE is in a container. Node built-ins only, as that
// helper requires. It keeps one small file, ~/.holon/desktop-presence.json:
//
//   {"state":"working","at":<ms>}   rewritten every two seconds while a turn
//                                   is using the desktop
//   {"state":"paused","at":<ms>}    the turn asked for the desktop while the
//                                   Stop latch was set, and was refused
//   {"state":"done","at":<ms>}      the turn is over
//   {"state":"idle","at":<ms>}      nothing was heard for two minutes: the turn
//                                   ended without saying so
//
//   "hide":"<id>" beside working    take the indicator off the screen for a
//                                   picture; the helper answers by writing the
//                                   id to desktop-presence.json.hidden
//
// A helper beside this file (PowerShell on Windows, osascript on macOS, Python
// with GTK on Linux) draws the indicator from that file and leaves when the
// file says done, or stops being rewritten. It is never given the keyboard or
// the mouse: a click meant for the app underneath must land there. It watches
// one key, Esc: held for a second, the helper sets the Stop latch
// (desktop-gate.json, beside the file), which this module then honours.
//
// HOLON_PRESENCE=off          no indicator, and no return to Holon
// HOLON_PRESENCE=no-return    the indicator only
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');

// The tools that take or watch the screen. Reading the clipboard, listing
// windows and a notification do neither.
const ACTS = new Set(['computer', 'screenshot', 'open_app', 'window_focus']);
const PASSIVE = new Set(['screen_size', 'cursor_position']);
const REFUSED = 'Error: desktop actions are paused on this computer (Stop was used). ' +
  'Only the person at it can arm them again: `holon resume`, or Resume in the Holon companion. Tell them so.';

const conf = {
  file: path.join(os.homedir(), '.holon', 'desktop-presence.json'),
  beat: 2000,          // how often the state is rewritten
  idle: 120000,        // no desktop call for this long: the turn is taken to be over
  helper: null,        // [command, ...args] in place of this system's helper (tests)
  // Windows leaves the indicator out of screen captures and macOS is asked to.
  // Linux has no such switch: there it is taken down while a call runs.
  hide: process.platform === 'linux',
  hideWait: 400,       // how long the helper is given to take it down
};
let cue = 'WORKING', state = 'idle', timer = null, last = 0, child = null, calls = 0, hide = '', hides = 0;

function setting() { return String(process.env.HOLON_PRESENCE || '').trim().toLowerCase(); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function write(next) {
  try {
    fs.mkdirSync(path.dirname(conf.file), {recursive:true, mode:0o700});
    const tmp = conf.file + '.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({state:next, at:Date.now(), cue:next==='working'?cue:undefined, hide:hide||undefined}), {mode:0o600});
    fs.renameSync(tmp, conf.file);
    return true;
  } catch { return false; }   // a home that cannot be written: no indicator, and the work goes on
}

/** Whether the Stop latch is set. As holon-gate.cjs reads it: no file is armed, a file that cannot be read is not. */
function paused() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(path.dirname(conf.file), 'desktop-gate.json'), 'utf8'));
    return !(typeof data.epoch === 'string' && data.paused === false);
  } catch (e) { return e.code !== 'ENOENT'; }
}

function command() {
  if (conf.helper) return conf.helper;
  const stay = setting() === 'no-return';
  if (process.platform === 'win32') {
    return ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', path.join(__dirname, 'holon-presence.ps1'), '-File', conf.file].concat(stay ? ['-NoReturn'] : []);
  }
  if (process.platform === 'darwin') {
    return ['/usr/bin/osascript', '-l', 'JavaScript', path.join(__dirname, 'holon-presence.jxa'), conf.file]
      .concat(stay ? ['no-return'] : []);
  }
  return ['python3', path.join(__dirname, 'holon-presence.py'), conf.file].concat(stay ? ['--no-return'] : []);
}

function alive() { return !!child && child.exitCode === null && child.signalCode === null; }

function show() {
  if (alive()) return;
  try {
    const [cmd, ...args] = command();
    // Its own session on macOS and Linux, so that it is not ended with this
    // process's group. Not on Windows: a detached process has no console, and
    // Windows PowerShell leaves at once without one. Either way the helper
    // goes by itself when the file stops being rewritten.
    const made = child = spawn(cmd, args, {detached:process.platform !== 'win32', stdio:'ignore', windowsHide:true});
    made.on('error', () => { if (child === made) child = null; });   // no such program: no indicator
    made.unref();
  } catch { child = null; }
}

function end(next) {
  clearInterval(timer);
  timer = null;
  state = 'idle';
  hide = '';
  write(next);
}

// working and paused are both kept fresh until the turn ends.
function hold(next) {
  last = Date.now();
  if (state !== next) {
    if (!write(next)) return false;
    state = next;
    clearInterval(timer);
    timer = setInterval(() => {
      if (Date.now() - last > conf.idle) end('idle'); else write(state);
    }, conf.beat);
    timer.unref();
  }
  show();
  return true;
}

/** A desktop tool is about to run here. */
function working(tool, args) {
  if (setting() === 'off' || !ACTS.has(tool)) return false;
  if (tool === 'computer' && args && PASSIVE.has(String(args.action))) return false;
  const action = args?.action;
  const next = tool==='screenshot' || ['screenshot','see','read'].includes(action) ? 'LOOKING' :
    ['point','locate','move'].includes(action) ? 'LOCATING' : 'ACTING';
  if (cue!==next) {
    cue=next;
    if (state==='working') write(state);
  }
  return hold('working');
}

/** A desktop call was refused because the Stop latch is set: say so on the screen. */
function blocked() {
  if (setting() === 'off' || !paused()) return false;
  hide = '';
  return hold('paused');
}

/**
 * Before a desktop tool runs here. Resolves to '' to go ahead, or to the
 * words that refuse it: the Stop latch is set.
 */
async function before(tool, args) {
  try {
    if (paused()) { blocked(); return REFUSED; }
    calls++;
    // Armed again in the middle of a turn: whatever this call is, the screen stops saying paused.
    if (state === 'paused' && setting() !== 'off') hold('working');
    if (!working(tool, args) || !conf.hide) return '';
    // Take the indicator down for the picture this call may take, and wait
    // until the helper says it has: a helper still starting comes up hidden.
    const id = hide = process.pid + '-' + (++hides);
    write('working');
    const ack = conf.file + '.hidden', until = Date.now() + conf.hideWait;
    while (alive() && Date.now() < until) {
      let got = '';
      try { got = fs.readFileSync(ack, 'utf8'); } catch { /* not yet */ }
      if (got === id) { await sleep(40); break; }   // one more frame for a compositor
      await sleep(15);
    }
  } catch { /* the indicator is never a reason for a desktop call to fail */ }
  return '';
}

/** The desktop tool has returned. */
function after() {
  calls = Math.max(0, calls - 1);
  if (calls === 0 && hide) {
    hide = '';
    if (state === 'working') write('working');
  }
}

/** The reply is finished. True when the desktop was used, or asked for, in this turn. */
function done() {
  if (state !== 'working' && state !== 'paused') return false;
  calls = 0;
  end('done');
  show();              // a helper that has left comes back for the goodbye and the way home
  return true;
}

module.exports = {
  working, done, before, after, blocked, paused, ACTS, REFUSED,
  _configure(over) { Object.assign(conf, over); if ('helper' in over) child = null; },   // another helper: start it afresh
  _state() { return state; },
  _child() { return child; },
};
