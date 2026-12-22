'use strict';
// "Holon is working", and the way back to Holon when it is done.
//
// The module (holon-presence.cjs) is tested with a stand-in helper. Then the
// real helper of the system this runs on is started: it must draw its windows
// without taking the keyboard, stay while the file says working, and leave
// when the file says done or stops being rewritten. Nothing is brought to the
// front here: the helpers are run with their no-return switch.
//
// On Linux the real helper needs an X display and python3-gi; without them
// those cases are skipped, unless HOLON_PRESENCE_MUST_DRAW=1 (CI, under Xvfb).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');

const DIR = path.join(__dirname, '..', 'image', 'classes', 'deck-container');
const presence = require(path.join(DIR, 'holon-presence.cjs'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const state = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function scratch(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'holon-presence-'));
  t.after(() => fs.rmSync(tmp, {force:true, recursive:true}));
  return tmp;
}

test('the desktop being operated is written down, and its end', async t => {
  const tmp = scratch(t), file = path.join(tmp, 'home', 'presence.json'), started = path.join(tmp, 'started');
  // A stand-in for the helper: it writes down that it was started, and stays a while.
  const stand = path.join(tmp, 'helper.cjs');
  fs.writeFileSync(stand, `require('fs').appendFileSync(${JSON.stringify(started)}, 'x'); setTimeout(() => {}, 4000);`);
  presence._configure({file, beat:50, idle:100000, helper:[process.execPath, stand]});
  t.after(() => presence.done());

  // Looking where the pointer is, and tools that do not touch the screen, are not "working".
  assert.equal(presence.working('computer', {action:'cursor_position'}), false);
  assert.equal(presence.working('clipboard_read', {}), false);
  assert.equal(presence.working('notify', {}), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(presence.done(), false);              // nothing to end

  assert.equal(presence.working('computer', {action:'click'}), true);
  assert.equal(state(file).state, 'working');
  const first = state(file).at;
  assert.equal(presence.working('screenshot', {}), true);
  assert.equal(presence.working('open_app', {target:'Notes'}), true);
  await sleep(400);
  assert.equal(fs.readFileSync(started, 'utf8'), 'x');     // one helper, however many calls
  assert.ok(state(file).at > first, 'working is rewritten while the turn goes on');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);

  assert.equal(presence.done(), true);
  assert.equal(state(file).state, 'done');
  const ended = state(file).at;
  await sleep(200);
  assert.equal(state(file).at, ended);               // and no longer rewritten
  assert.equal(presence.done(), false);              // PRE and the job may both say done: once counts
});

test('a turn that never says done is taken to be over', async t => {
  const tmp = scratch(t), file = path.join(tmp, 'presence.json');
  presence._configure({file, beat:30, idle:150, helper:[process.execPath, '-e', '0']});
  assert.equal(presence.working('computer', {action:'type'}), true);
  await sleep(500);
  assert.equal(state(file).state, 'idle');
  assert.equal(presence._state(), 'idle');
  assert.equal(presence.done(), false);
});

test('it can be switched off, and a missing helper stops nothing', async t => {
  const tmp = scratch(t), file = path.join(tmp, 'presence.json');
  presence._configure({file, beat:1000, idle:100000, helper:[path.join(tmp, 'no-such-program')]});
  process.env.HOLON_PRESENCE = 'off';
  t.after(() => { delete process.env.HOLON_PRESENCE; });
  assert.equal(presence.working('computer', {action:'click'}), false);
  assert.equal(fs.existsSync(file), false);
  delete process.env.HOLON_PRESENCE;
  assert.equal(presence.working('computer', {action:'click'}), true);
  await sleep(200);                                  // the spawn fails, quietly
  assert.equal(presence.working('computer', {action:'click'}), true);
  assert.equal(presence.done(), true);
});

test('a job that ends, however it ends, tells the desktop', async () => {
  const {attach} = require(path.join(DIR, 'holon-jobs.cjs'));
  const {EventEmitter} = require('node:events');
  const id = () => require('node:crypto').randomBytes(16).toString('hex');
  let told = 0;
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.send = () => {};
  const dispatch = attach(socket, () => 'session-' + id(), {appendMessage() {}, turnDone() { told++; },
    routeAndRespond: ({signal}) => new Promise(resolve => signal.addEventListener('abort', resolve))});
  const job = id();
  dispatch({type:'holon_start', id:job, mode:'pre', content:'Open the calculator'});
  await sleep(20);
  assert.equal(told, 0);
  dispatch({type:'cancel', job});                    // stopped mid-turn: PRE itself never says done
  await sleep(20);
  assert.equal(told, 1);
});

// ── the real helper of this system ──────────────────────────────────────
const HELPER = process.platform === 'win32'
  ? {cmd:'powershell.exe', args:['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'holon-presence.ps1')],
     selftest:['-SelfTest'], run:file => ['-File', file, '-NoReturn']}
  : process.platform === 'darwin'
    ? {cmd:'/usr/bin/osascript', args:['-l', 'JavaScript', path.join(DIR, 'holon-presence.jxa')],
       selftest:['--selftest'], run:file => [file, 'no-return']}
    : {cmd:'python3', args:[path.join(DIR, 'holon-presence.py')], selftest:['--selftest'], run:file => [file, '--no-return']};
const MUST = process.env.HOLON_PRESENCE_MUST_DRAW === '1';

function drawn() {
  const r = spawnSync(HELPER.cmd, HELPER.args.concat(HELPER.selftest), {encoding:'utf8', timeout:60000});
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}
function canDraw(t) {
  if (process.platform !== 'linux' || MUST) return true;
  if (!process.env.DISPLAY || !drawn().toolkit) { t.skip('no X display with python3-gi here'); return false; }
  return true;
}
const write = (file, s, at = Date.now()) => fs.writeFileSync(file, JSON.stringify({state:s, at}));
function start(file) {
  const child = spawn(HELPER.cmd, HELPER.args.concat(HELPER.run(file)), {stdio:'ignore', windowsHide:true});
  const exited = new Promise(resolve => child.on('exit', resolve));
  const within = ms => Promise.race([exited.then(() => true), sleep(ms).then(() => false)]);
  return {child, within};
}

test('the indicator is drawn on every screen and never takes the keyboard', t => {
  if (!canDraw(t)) return;
  const made = drawn();
  assert.ok(made.screens >= 1, JSON.stringify(made));
  assert.equal(made.windows, made.screens * 4 + 1, JSON.stringify(made));    // four edges a screen, and the badge
  assert.equal(made.visible, made.windows, JSON.stringify(made));
  assert.equal(made.took_focus, false, JSON.stringify(made));
  assert.equal(made.text, 'HOLON  .  WORKING');
  if (process.platform === 'darwin') assert.equal(made.ignore_mouse, made.windows);
});

test('it stays while the desktop is operated and leaves when the turn is done', async t => {
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working');
  const {child, within} = start(file);
  t.after(() => child.kill());
  const beat = setInterval(() => write(file, 'working'), 1000);
  t.after(() => clearInterval(beat));
  assert.equal(await within(6000), false, 'it left while the file said working');
  clearInterval(beat);
  write(file, 'done');
  assert.equal(await within(15000), true, 'it stayed after done');
});

test('the module starts this system\'s own helper, and it stays', async t => {
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  presence._configure({file, beat:500, idle:100000, helper:null});
  process.env.HOLON_PRESENCE = 'no-return';
  t.after(() => { delete process.env.HOLON_PRESENCE; presence.done(); });
  assert.equal(presence.working('computer', {action:'click'}), true);
  await sleep(5000);
  const helper = presence._child();
  assert.ok(helper && helper.exitCode === null, 'the helper left while the desktop was being operated');
  const left = new Promise(resolve => helper.on('exit', resolve));
  assert.equal(presence.done(), true);
  assert.equal(await Promise.race([left.then(() => true), sleep(15000).then(() => false)]), true, 'it stayed after done');
});

test('it leaves when working stops being rewritten', async t => {
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working', Date.now() - 60000);        // a server that went away a minute ago
  const {child, within} = start(file);
  t.after(() => child.kill());
  assert.equal(await within(20000), true, 'it stayed on a stale file');
});
