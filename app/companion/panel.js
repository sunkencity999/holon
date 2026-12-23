'use strict';
const $ = id => document.getElementById(id);
document.body.className = location.hash.slice(1);
let id, review;
function fill(select,items) {
  const next = JSON.stringify(items);
  if (next === select.dataset.items) return;
  select.dataset.items = next;
  select.replaceChildren(...(items || []).map(item => new Option(
    (item.index+1)+'. '+(item.action ? item.action+' · ' : '')+item.label, String(item.index))));
}
function windowState(s) {
  const v = s.scope;
  if (!v) return;
  $('listWindows').disabled = s.paused || !!v.busy;
  $('releaseWindow').hidden = !v.expires;
  $('picker').hidden = !v.windows;
  $('selection').hidden = !v.controls;
  $('windowName').textContent = v.target || '';
  if (!v.controls) $('replacement').value = $('instruction').value = '';
  fill($('windows'),v.windows);
  fill($('elements'),v.controls);
  $('takeover').textContent = s.wayland ? 'Wayland · change focus or press Stop to take over. Pointer tracking unavailable.' :
    'Move the pointer outside this panel to take over. One action per approval.';
  review = v.review;
  $('windowReview').hidden = !review;
  $('effect').textContent = review ? v.target+'\n'+review.action+' · #'+(review.index+1)+' '+review.label+
    (review.text ? '\nReplace full value with '+JSON.stringify(review.text) : '') : '';
  if (review) $('elements').value = String(review.index);
  if (review) $('windowReview').scrollIntoView({block:'nearest'});
}

$('text').oninput = () => deck.act('edit');
for (const b of document.querySelectorAll('button:not(#observe)')) {
  b.onclick = () => deck.act(b.id, b.id === 'apply' ? id : ['ask','suggest','catch'].includes(b.id) ? $('text').value : undefined);
}
$('inspectWindow').onclick = () => deck.act('inspectWindow',Number($('windows').value));
for (const key of ['elements','replacement','instruction']) $(key).oninput = () => deck.act('editWindow');
for (const name of ['reviewWindow','matchWindow']) $(name).onclick = () => deck.act(name,{
  index:Number($('elements').value), text:$('replacement').value, instruction:$('instruction').value
});
$('applyWindow').onclick = () => { if (review) deck.act('applyWindow',review.id); };
$('decline').onclick = () => deck.act('releaseWindow');
$('windowTools').ontoggle = () => { if (!$('windowTools').open && !$('releaseWindow').hidden) deck.act('releaseWindow'); };
deck.watch(s => {
  $('note').textContent = s.note;
  if (document.body.className === 'help') return;
  windowState(s);
  $('observe').disabled = !!s.scope?.expires || s.wayland || s.paused || !!s.plan;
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
