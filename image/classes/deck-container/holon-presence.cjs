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
//   {"state":"done","at":<ms>}      the turn is over
//   {"state":"idle","at":<ms>}      nothing was heard for two minutes: the turn
//                                   ended without saying so
//
// A helper beside this file (PowerShell on Windows, osascript on macOS, Python
// with GTK on Linux) draws the indicator from that file and leaves when the
// file says done, or stops being rewritten. It is never given the keyboard or
// the mouse: a click meant for the app underneath must land there.
//
// HOLON_PRESENCE=off          no indicator, and no return to Holon
// HOLON_PRESENCE=no-return    the indicator only
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');

// The tools that take or watch the screen. Reading the clipboard, listing
// windows and a notification do neither.
const ACTS = new Set(['computer', 'screenshot', 'open_app', 'window_focus']);
const PASSIVE = new Set(['screen_size', 'cursor_position']);

const conf = {
  file: path.join(os.homedir(), '.holon', 'desktop-presence.json'),
  beat: 2000,          // how often "working" is rewritten
  idle: 120000,        // no desktop call for this long: the turn is taken to be over
  helper: null,        // [command, ...args] in place of this system's helper (tests)
};
let state = 'idle', timer = null, last = 0, child = null;

function setting() { return String(process.env.HOLON_PRESENCE || '').trim().toLowerCase(); }

function write(next) {
  try {
    fs.mkdirSync(path.dirname(conf.file), {recursive:true, mode:0o700});
    const tmp = conf.file + '.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({state:next, at:Date.now()}), {mode:0o600});
    fs.renameSync(tmp, conf.file);
    return true;
  } catch { return false; }   // a home that cannot be written: no indicator, and the work goes on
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

function show() {
  if (child && child.exitCode === null && child.signalCode === null) return;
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
  write(next);
}

/** A desktop tool is about to run here. */
function working(tool, args) {
  if (setting() === 'off' || !ACTS.has(tool)) return false;
  if (tool === 'computer' && args && PASSIVE.has(String(args.action))) return false;
  last = Date.now();
  if (state !== 'working') {
    if (!write('working')) return false;
    state = 'working';
    timer = setInterval(() => {
      if (Date.now() - last > conf.idle) end('idle'); else write('working');
    }, conf.beat);
    timer.unref();
  }
  show();
  return true;
}

/** The reply is finished. True when the desktop was used in this turn. */
function done() {
  if (state !== 'working') return false;
  end('done');
  return true;
}

module.exports = {
  working, done, ACTS,
  _configure(over) { Object.assign(conf, over); },
  _state() { return state; },
  _child() { return child; },
};
