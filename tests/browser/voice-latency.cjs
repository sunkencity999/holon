// Real MediaRecorder → dashboard → local Whisper → draft. No microphone or live PRE.
'use strict';
const puppeteer = require(process.env.HOLON_PUPPETEER || 'puppeteer-core');
const {spawn} = require('node:child_process');
const {setTimeout:wait} = require('node:timers/promises');
const {once} = require('node:events');
const fs = require('node:fs');
const files = process.argv.slice(2);
if (!files.length || !process.env.HOLON_TEST_STT_URL) throw Error('Provide HOLON_TEST_STT_URL and WAV paths with .txt reference transcripts.');
const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const env = spawn('python3',[__dirname+'/dashboard_env.py'],{stdio:['ignore','pipe','inherit']});
(async () => {
  let browser;
  try {
    const {ambient} = JSON.parse((await once(env.stdout,'data'))[0]);
    browser = await puppeteer.launch({executablePath:process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
    const times = [];
    let errors = 0;
    for (const file of files) {
      const reference = fs.readFileSync(file.replace(/\.wav$/i,'.txt'),'utf8');
      const page = await browser.newPage();
      await page.goto('http://127.0.0.1:'+ambient+'/?theme=plain');
      await page.waitForFunction(() => window.holon.state().link && window.holon.state().ears.available);
      await page.evaluate((data, partials) => {
        V.set.ptt_release='fill';
        if (partials) document.getElementById('partials').click();
        navigator.mediaDevices.getUserMedia = async () => {
          const ac = new AudioContext(), source = ac.createBufferSource();
          source.buffer = await ac.decodeAudioData(Uint8Array.from(atob(data),c => c.charCodeAt(0)).buffer);
          window.played = new Promise(resolve => { source.onended = () => resolve(true); });
          const stream = ac.createMediaStreamDestination();
          source.connect(stream);
          source.start(ac.currentTime+0.08);
          return stream.stream;
        };
        document.addEventListener('pointerup',() => { window.release = performance.now(); },true);
        for (const event of ['holon:transcript','holon:silent']) document.addEventListener(event,() => {
          requestAnimationFrame(() => { window.elapsed = Math.ceil(performance.now()-window.release); });
        });
      },fs.readFileSync(file,'base64'),process.env.PARTIALS === '1');
      await page.hover('#mic');
      await page.mouse.down();
      await page.waitForFunction(() => window.holon.state().talk==='recording');
      await page.evaluate(() => window.played);
      await wait(250);
      await page.mouse.up();
      await page.waitForFunction(() => Number.isFinite(window.elapsed) && window.holon.state().talk==='idle');
      const {ms,text} = await page.evaluate(() => ({ms:window.elapsed,text:document.getElementById('box').value}));
      const correct = normalize(text) === normalize(reference);
      console.log(ms+' ms', JSON.stringify(text), correct ? 'OK' : 'MISMATCH');
      if (!correct) ++errors;
      if (reference.trim()) times.push(ms);
      await page.close();
    }
    times.sort((a,b) => a-b);
    const n = times.length;
    const median = (times[Math.floor(n/2)]+times[Math.floor((n-1)/2)])/2;
    console.log({commands:n,median,p95:times[Math.ceil(.95*n)-1],errors});
    if (!n || errors || median >= 500) process.exitCode=1;
  } finally { env.kill(); await browser?.close(); }
})().catch(error => {console.error(error); process.exitCode=1;});
