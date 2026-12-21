'use strict';
const $ = id => document.getElementById(id);
document.body.className = location.hash.slice(1);
let id;
$('text').oninput = () => deck.act('edit');
for (const b of document.querySelectorAll('button:not(#observe)')) {
  b.onclick = () => deck.act(b.id, b.id === 'apply' ? id : ['ask','suggest'].includes(b.id) ? $('text').value : undefined);
}
deck.watch(s => {
  $('note').textContent = s.note;
  if (document.body.className === 'help') return;
  $('observe').disabled = s.wayland || s.paused || !!s.plan;
  $('status').textContent = s.paused ? 'Paused' : 'Local';
  $('resume').hidden = !s.paused;
  $('caption').textContent = s.caption;
  $('keys').textContent = s.keys + (s.wayland ? ' · Wayland uses in-panel guidance.' : '');
  $('previewBox').hidden = !s.plan;
  $('suggest').disabled = $('preview').disabled = s.paused || !s.selected;
  $('pin').disabled = $('restore').disabled = !s.verified || s.paused;
  id = s.plan?.id;
  if (s.plan) {
    $('diff').textContent = s.plan.kind+' → '+s.plan.target+' · new copy';
    $('target').textContent = s.plan.output+' · '+s.plan.ranges.join(' · ')+' · expires in 60 s';
  }
});
