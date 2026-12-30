// Disposable emulator only. Its virtual camera and the loopback fake model
// exercise the actual WebView, job socket and provider request.
const {emulator,open,PKG,sleep}=require('./reach');
const {fakeMind}=require('../browser/fake-mind');
const assert=require('node:assert/strict');
const dev=emulator(), undo=[];
const {adb,quiet}=dev;
(async()=>{
  if (process.argv[2]) dev.install(process.argv[2],'-r');
  adb('shell','pm','clear',PKG);
  quiet("input keyevent 224"); quiet("wm dismiss-keyguard");
  for (const grant of ['CAMERA','RECORD_AUDIO','POST_NOTIFICATIONS']) quiet("pm grant "+PKG+" android.permission."+grant);
  const mind=await fakeMind(), port=mind.address().port;
  undo.push(()=>mind.close());
  adb("reverse","tcp:"+port,"tcp:"+port);
  undo.push(()=>adb("reverse","--remove","tcp:"+port));
  const p=await open(dev,undo);
  undo.push(()=>p.close());
  assert(await p.wait('!!window.holonLoop',20000));
  const wired=await p.ask("PUT","/api/mind",{type:"openai",base_url:"http://127.0.0.1:"+port+"/v1",model:"fake-mind"});
  assert.equal(wired.status,200);
  await p.ev('(location.reload(),true)');
  await sleep(1200);
  assert(await p.wait('!!window.holonLoop && S.link && !S.unwired',18000));
  const click = label => p.ev('([...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(label)+'&&b.offsetWidth).click(),true)');
  const wait = async query=>assert(await p.wait(query,16000),query+" · "+await p.ev('document.getElementById("mobile-status").textContent+" "+(document.querySelector("#camera-review p[role]")||{}).textContent'));
  // Optional live network smoke test with a supplied public image fixture.
  if (process.env.HOLON_TEST_REMOTE_IMAGE) {
    const request="!tool inspect_image "+JSON.stringify({url:process.env.HOLON_TEST_REMOTE_IMAGE});
    await p.ev('(box.value='+JSON.stringify(request)+',submit(),true)');
    await wait('S.busy || document.getElementById("log").innerText.includes("Reviewed photo received")');
    await wait('!S.busy');
    assert(mind.tools.includes("inspect_image"));
    assert(mind.photo,JSON.stringify(mind.results));
    assert(!await p.ev('document.getElementById("log").textContent.includes("base64,")'));
    console.log("The model received the remote image in the Android app.");
    mind.photo=false;
  }
  await p.ev('(box.value="!tool camera {}",submit(),true)');
  await wait('!!document.querySelector("#camera-review[open]")');
  assert(mind.tools.includes("camera"));
  assert(!mind.photo);
  await click("Open camera");
  await wait('document.querySelector("#camera-review video").videoWidth>0');
  await p.ev('(window.lens=document.querySelector("#camera-review video").srcObject.getTracks()[0],true)');
  await click("Take photo");
  assert.equal(await p.ev('lens.readyState'),"ended");
  assert(!mind.photo);
  await click("Send photo");
  await wait('!S.busy && document.getElementById("log").textContent.includes("Reviewed photo received.")');
  assert(mind.photo);
  assert.equal(await p.ev('document.getElementById("log").textContent.includes("/9j/")'),false);
  console.log("Reviewed emulator camera photo delivered to the model once. No frame in the page log.");
  await click("Work");
  await click("Voice loop");
  await wait('document.getElementById("mBody").textContent.includes("Start conversation")');
  await click("Spoken replies · off");
  assert.equal(await p.ev('localStorage.getItem("deck.readback")'),"yes");
  console.log("Voice controls and opt-in readback passed.");
  if(process.env.HOLON_TEST_VOICE) {
    assert.match(quiet("pm path org.holon.fixture"),/package:/);
    adb("shell","pm","clear","org.holon.fixture");
    adb("shell","pm","grant","org.holon.fixture","android.permission.RECORD_AUDIO");
    undo.push(()=>quiet("pm revoke org.holon.fixture android.permission.RECORD_AUDIO"));
    for(const [key,value] of [["voice_recognition_service","org.holon.fixture/org.holon.fixture.ScriptedSpeech"],["tts_default_synth","org.holon.fixture"]]) {
      const was=quiet("settings get secure "+key);
      undo.push(()=>quiet(was==="null"?"settings delete secure "+key:"settings put secure "+key+" "+was));
      adb("shell","settings","put","secure",key,value);
      assert.equal(quiet("settings get secure "+key),value);
    }
    const logs=()=>quiet("logcat -d -s HolonVoiceFixture:I").split("\n").filter(line=>line.includes("expected reply")).length;
    const accept = async label => {
      await sleep(450);
      const xml=quiet("uiautomator dump /sdcard/holon-voice.xml >/dev/null 2>&1; cat /sdcard/holon-voice.xml");
      const m=new RegExp('text="'+label+'"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"',"i").exec(xml);
      assert(m,"Voice confirmation · "+label);
      quiet("input tap "+Math.floor((+m[1]+ +m[3])/2)+" "+Math.floor((+m[2]+ +m[4])/2));
    };
    const openWake=async()=>{
      await click("Work");
      await click("Voice loop");
      await wait('document.getElementById("mBody").textContent.includes("Hey Holon with Android speech")');
    };
    const gated=logs();
    let questions=0;
    mind.on("request",req=>{if(req.method==="POST" && /\/chat\/completions$/.test(req.url)) questions++;});
    await click("Hey Holon with Android speech");
    await accept("Cancel");
    await sleep(500);
    assert.doesNotMatch(quiet("dumpsys activity services "+PKG),/ServiceRecord.*VoiceService/);
    await openWake();
    await click("Hey Holon with Android speech");
    await accept("Start once");
    await wait('S.voiceLoop==="hearing"');
    await wait('!S.voiceLoop');
    assert.equal(questions,1);
    assert.equal(logs()-gated,1);
    console.log("Wake phrase consent, ignored background speech, one matching question and voice stop passed.");
    await openWake();
    const prior=logs();
    await click("Start conversation");
    await wait('!!S.voiceLoop');
    await wait('S.voiceLoop==="hearing"');
    quiet("input keyevent 223");
    undo.push(()=>quiet("input keyevent 224; wm dismiss-keyguard"));
    await sleep(1300);
    assert.match(quiet("dumpsys power"),/mWakefulness=Asleep|mWakefulness=Dozing/);
    for(let i=0;i<28 && logs()-prior<2;i++) await sleep(500);
    assert.equal(logs()-prior,2);
    await sleep(3000);
    quiet("input keyevent 224");quiet("wm dismiss-keyguard");
    await wait('!S.voiceLoop');
    assert.equal(mind.tools.length,0);
    assert.match(mind.system,/spoken conversation/);
    assert.doesNotMatch(quiet('dumpsys activity services '+PKG),/ServiceRecord.*VoiceService/);
    assert.equal((await p.ask("GET","/api/state")).body.sessions.reduce((n,s)=>n+s.messages,0),2);
    console.log("Screen-off conversation completed and voice stopped.");
    await p.ev('(holonKey("talk"),true)');
    await wait('V.state==="recording"');
    await sleep(1600);
    await p.ev('(holonKey("finish"),true)');
    await wait('document.getElementById("log").textContent.includes("echo: first question")');
    for(let i=0;i<15 && logs()-prior<3;i++) await sleep(300);
    assert.equal(logs()-prior,3);
    await wait('!S.voiceLoop');
    console.log("Controller push-to-talk submitted a question and spoke the final answer once.");
  }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{for(const fn of undo.reverse())try{fn();}catch(_){}});
