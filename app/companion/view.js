// Only the local panel can see a selected source. The monitor window
// receives status text and verified ranges, never a screen frame.
(() => {
  if (location.hash) return;
  const button = document.querySelector('#observe'), age = document.querySelector('#age');
  const canvas = document.querySelector('#view'), ctx = canvas.getContext('2d');
  const sample = document.createElement('canvas'), video = document.createElement('video');
  sample.width = 40; sample.height = 24;
  const small = sample.getContext('2d',{willReadFrequently:true});
  let generation = 0, timer, timeout, mark, previous, stream;
  function clear() {
    generation++;
    clearTimeout(timer); clearTimeout(timeout);
    stream?.getTracks().forEach(t => t.stop());
    stream = video.srcObject = mark = previous = null;
    canvas.width = canvas.height = 0; canvas.hidden = true;
    sample.width = 40;
    age.textContent = ''; button.textContent = 'Observe a window · 15 s';
  }
  deck.onClear(clear);
  window.addEventListener('pagehide',clear);
  document.addEventListener('visibilitychange',() => { if (document.hidden) clear(); });
  canvas.onclick = e => {
    const r = canvas.getBoundingClientRect();
    mark = [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height];
  };
  button.onclick = async () => {
    if (stream) return clear();
    clear();
    const seq = generation;
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:4,max:5}},audio:false});
      if (seq !== generation || document.hidden) { media.getTracks().forEach(t => t.stop()); return; }
      stream = media;
      media.getVideoTracks()[0].onended = () => { if (seq === generation) clear(); };
      video.srcObject = media; video.muted = true;
      button.textContent = 'End observation'; timeout = setTimeout(clear,15000);
      await video.play();
      const start = performance.now();
      function paintView() {
        if (seq !== generation) return;
        const width = Math.min(video.videoWidth,1024), height = Math.round(width*video.videoHeight/video.videoWidth);
        if (!width || !height || height > 3000) return clear();
        small.drawImage(video,0,0,40,24);
        const data = small.getImageData(0,0,40,24).data;
        const changed = !previous || previous.some((x,i) => Math.abs(data[i]-x) > 12);
        if (changed || canvas.width !== width || canvas.height !== height) mark = null;
        previous = data;
        canvas.width = width; canvas.height = height;
        ctx.drawImage(video,0,0,width,height);
        if (mark) {
          ctx.beginPath(); ctx.arc(...mark,15,0,Math.PI*2);
          ctx.strokeStyle = '#ff385d'; ctx.lineWidth = 5; ctx.stroke();
        }
        canvas.hidden = false;
        age.textContent = 'Local · '+Math.ceil(15-(performance.now()-start)/1000)+' s';
        timer = setTimeout(paintView,changed ? 250 : 800);
      }
      paintView();
    } catch {
      if (generation === seq) { clear(); age.textContent = 'Window unavailable · use Show me.'; }
    }
  };
})();
