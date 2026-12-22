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

const gateOf = file => path.join(path.dirname(file), 'desktop-gate.json');
const setGate = (file, paused) => fs.writeFileSync(gateOf(file), JSON.stringify({paused, epoch:'e' + Date.now() + Math.random()}));

test('while the Stop latch is set a desktop call is refused, and the screen is told', async t => {
  const tmp = scratch(t), file = path.join(tmp, 'presence.json');
  presence._configure({file, beat:50, idle:100000, hide:false, helper:[process.execPath, '-e', 'setTimeout(() => {}, 3000)']});
  t.after(() => { presence.done(); presence._configure({hide:process.platform === 'linux'}); });
  assert.equal(presence.paused(), false);                                    // no latch file: armed
  assert.equal(await presence.before('computer', {action:'click'}), '');
  presence.after();
  assert.equal(state(file).state, 'working');

  setGate(file, true);
  assert.match(await presence.before('computer', {action:'click'}), /paused.*holon resume/);
  assert.equal(state(file).state, 'paused');
  const first = state(file).at;
  await sleep(250);
  assert.ok(state(file).at > first, 'paused is kept fresh while the turn goes on');
  assert.match(await presence.before('clipboard_read', {}), /paused/);       // every desktop tool, not only the acting ones

  setGate(file, false);                                                      // holon resume
  assert.equal(await presence.before('display_info', {}), '');               // any call that goes through ends "paused"
  presence.after();
  assert.equal(state(file).state, 'working');
  assert.equal(await presence.before('computer', {action:'click'}), '');
  presence.after();
  assert.equal(state(file).state, 'working');
  fs.writeFileSync(gateOf(file), 'not json');
  assert.equal(presence.paused(), true);                                     // a latch that cannot be read is not armed
  assert.equal(presence.done(), true);                                       // the turn's end is still told
  assert.equal(state(file).state, 'done');
});

test('the indicator is taken down for a picture, and put back', async t => {
  const tmp = scratch(t), file = path.join(tmp, 'presence.json');
  // A stand-in helper that answers a hide the way the Linux one does.
  const stand = path.join(tmp, 'helper.cjs');
  fs.writeFileSync(stand, `const fs = require('fs'); let told = ''; setInterval(() => { try {
    const s = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'));
    if (s.hide && s.hide !== told) { fs.writeFileSync(${JSON.stringify(file + '.hidden')}, s.hide); told = s.hide; }   // once, as the real one does
  } catch {} }, 10); setTimeout(() => process.exit(0), 6000);`);
  presence._configure({file, beat:1000, idle:100000, hide:true, hideWait:4000, helper:[process.execPath, stand]});
  t.after(() => { presence.done(); presence._configure({hide:process.platform === 'linux', hideWait:400}); });
  const began = Date.now();
  assert.equal(await presence.before('computer', {action:'click'}), '');
  assert.ok(Date.now() - began < 3500, 'the helper answered and was not heard');
  assert.ok(state(file).hide);
  assert.equal(fs.readFileSync(file + '.hidden', 'utf8'), state(file).hide);
  // Two calls at once: it stays down until both have returned.
  assert.equal(await presence.before('screenshot', {}), '');
  presence.after();
  assert.ok(state(file).hide);
  presence.after();
  assert.equal(state(file).hide, undefined);
  // A tool that takes no picture leaves it where it is.
  assert.equal(await presence.before('clipboard_read', {}), '');
  assert.equal(state(file).hide, undefined);
  presence.after();
  // A helper that never answers costs the wait and no more.
  presence.done();
  presence._configure({hideWait:150, helper:[process.execPath, '-e', 'setTimeout(() => {}, 3000)']});
  const again = Date.now();
  assert.equal(await presence.before('computer', {action:'click'}), '');
  assert.ok(Date.now() - again < 2000);
  presence.after();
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
const write = (file, s, at = Date.now(), more = {}) => fs.writeFileSync(file, JSON.stringify({state:s, at, ...more}));
// What the helper says it did (HOLON_PRESENCE_LOG), one word a line.
const said = file => { try { return fs.readFileSync(file + '.log', 'utf8').split('\n').filter(Boolean); } catch { return []; } };
async function until(cond, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (cond()) return true;
  return cond();
}
function start(file, {back = false, env = {}} = {}) {
  const args = HELPER.run(file).filter(a => !back || !/no-?return/i.test(a));
  const child = spawn(HELPER.cmd, HELPER.args.concat(args), {stdio:'ignore', windowsHide:true,
    env:{...process.env, HOLON_PRESENCE_LOG:file + '.log', ...env}});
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
  assert.match(made.text, /^HOLON {2}\. {2}WORKING/);
  // The way to stop it is on the badge exactly where the helper can hear the key.
  assert.equal(/hold Esc to stop/.test(made.text), made.stop_key === true, JSON.stringify(made));
  if (process.platform === 'win32') assert.equal(made.stop_key, true);
  if (process.platform === 'linux' && MUST) assert.equal(made.stop_key, true, JSON.stringify(made));
  if (process.platform === 'linux') assert.equal(made.hides, true, JSON.stringify(made));
  if (process.platform === 'darwin') assert.equal(made.ignore_mouse, made.windows);
});

test('a set Stop latch is shown as paused, and working again after a resume', async t => {
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working');
  setGate(file, true);
  const {child, within} = start(file);
  t.after(() => child.kill());
  const beat = setInterval(() => write(file, 'working'), 1000);
  t.after(() => clearInterval(beat));
  assert.equal(await until(() => said(file).includes('paused'), 20000), true, said(file).join(','));
  setGate(file, false);
  assert.equal(await until(() => said(file).slice(-1)[0] === 'working', 10000), true, said(file).join(','));
  clearInterval(beat);
  write(file, 'paused');                                // a call refused in a later moment of the turn
  assert.equal(await until(() => said(file).slice(-1)[0] === 'paused', 10000), true, said(file).join(','));
  write(file, 'done');
  assert.equal(await within(15000), true, 'it stayed after done');
  assert.equal(said(file).includes('raised'), false);   // started with its no-return switch
});

test('when Holon cannot be brought forward, a notification says the turn is done', async t => {
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working');
  // No such deck anywhere: nothing of this machine's is brought to the front.
  const {child, within} = start(file, {back:true, env:{HOLON_PRESENCE_DECK:'org.holon.no-such-deck-for-the-tests'}});
  t.after(() => child.kill());
  assert.equal(await until(() => said(file).includes('working'), 20000), true, said(file).join(','));
  write(file, 'done');
  assert.equal(await until(() => said(file).some(w => /notified$/.test(w)), 20000), true, said(file).join(','));
  assert.ok(said(file).includes('not raised'), said(file).join(','));
  // Windows always has a place to put it. A bare X server or a CI Mac may not.
  if (process.platform === 'win32') assert.ok(said(file).includes('notified'), said(file).join(','));
  assert.equal(await within(20000), true, 'it stayed after done');
});

// Pressing a key for real: under Xvfb on Linux, and on a CI machine's own
// desktop on Windows. Never on a person's machine, where Esc would land in
// whatever they have open.
function pressEsc(ms) {
  if (process.platform === 'linux') {
    spawnSync('xdotool', ['keydown', 'Escape']);
    return sleep(ms).then(() => { spawnSync('xdotool', ['keyup', 'Escape']); });
  }
  const ps = `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte a, byte b, uint c, System.UIntPtr d);';` +
    `[W.K]::keybd_event(0x1B,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds ${ms}; [W.K]::keybd_event(0x1B,0,2,[UIntPtr]::Zero)`;
  return new Promise(resolve => spawn('powershell.exe', ['-NoProfile', '-Command', ps], {stdio:'ignore', windowsHide:true}).on('exit', resolve));
}
const canPress = process.platform === 'linux'
  ? !!process.env.DISPLAY && MUST && spawnSync('xdotool', ['version']).status === 0
  : process.platform === 'win32' && !!process.env.CI;

test('Esc held for a second sets the Stop latch; a tap does not', async t => {
  if (!canPress) return t.skip('no key can be pressed here without it landing in someone\'s work');
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working');
  const {child} = start(file);
  t.after(() => child.kill());
  const beat = setInterval(() => write(file, 'working'), 1000);
  t.after(() => clearInterval(beat));
  assert.equal(await until(() => said(file).includes('working'), 20000), true, said(file).join(','));
  await pressEsc(150);
  await sleep(1500);
  assert.equal(fs.existsSync(gateOf(file)), false, 'a tap of Esc stopped the desktop');
  const held = pressEsc(4000);
  assert.equal(await until(() => fs.existsSync(gateOf(file)), 8000), true, said(file).join(','));
  await held;
  const latch = JSON.parse(fs.readFileSync(gateOf(file), 'utf8'));
  assert.equal(latch.paused, true);
  assert.equal(typeof latch.epoch, 'string');
  assert.equal(latch.reason, 'key');
  assert.equal(await until(() => said(file).includes('stopped') && said(file).includes('paused'), 5000), true, said(file).join(','));
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter(n => n.startsWith('desktop-gate.json.')), []);   // nothing left beside it
});

test('on Linux the real helper takes the indicator down when asked, and says so', async t => {
  if (process.platform !== 'linux') return t.skip('Windows and macOS leave it out of the capture instead');
  if (!canDraw(t)) return;
  const file = path.join(scratch(t), 'presence.json');
  write(file, 'working', Date.now(), {hide:'one'});
  const {child, within} = start(file);
  t.after(() => child.kill());
  const answered = () => { try { return fs.readFileSync(file + '.hidden', 'utf8'); } catch { return ''; } };
  assert.equal(await until(() => answered() === 'one', 20000), true, said(file).join(','));
  assert.ok(said(file).includes('hidden'));
  write(file, 'working');
  assert.equal(await until(() => said(file).slice(-1)[0] === 'working', 10000), true, said(file).join(','));
  write(file, 'working', Date.now(), {hide:'two'});
  assert.equal(await until(() => answered() === 'two', 10000), true, said(file).join(','));
  write(file, 'done');
  assert.equal(await within(15000), true, 'it stayed after done');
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
