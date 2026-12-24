import '/kit/kit.js';
import {selection, pages, thumbnails, timeline} from './timeline.js';
import {tile, FILTERS} from './media.js';
import {queue, load, save} from './posters.js';
import {viewer,navigate} from './viewer.js';

const $ = id => document.getElementById(id);
const native = window.SolAndroid;
function status() {
  if (!native?.photoStatus) return;
  const s = JSON.parse(native.photoStatus());
  if (typeof s.on !== 'boolean') return;
  $('backup').hidden = false;
  $('off').hidden = !s.on;
  $('choose').textContent = s.on ? 'Choose albums' : 'Enable backup';
  $('sources').textContent = s.sources || (s.on ? '' : 'Choose which albums to save');
  $('wifi').checked = s.wifi;
  $('state').textContent = s.message + ' · ' + s.queued + ' queued · ' + s.done + ' processed';
}
$('choose').onclick = () => native.photoChoose($('wifi').checked);
$('off').onclick = () => { native.photoOff(); status(); };
$('wifi').onchange = () => native.photoWifi($('wifi').checked);
window.addEventListener('sol-photos', () => {
  status();
  if (!document.hidden && $('state').textContent.includes('Up to date')) refresh();
});

const posters = queue();
const dialog = document.querySelector('dialog');
const view = viewer({
  name: $('name'), preview: $('preview'), loading: $('loading'), progress: $('progress'), loaded: $('loaded'),
  notice: $('notice'), retry: $('retry'), external: $('external'), download: $('download'),
}, {
  posters: item => load(item.blob),
  // A video played on tap leaves a poster behind for its tile.
  saved: async (item, found) => {
    await save(item.blob, found);
    for (const old of document.querySelectorAll('.tile')) {
      if (old.dataset.blob === item.blob) {
        old.release?.();
        old.replaceWith(makeTile(item, Number(old.dataset.index)));
      }
    }
  },
});
const images=thumbnails();
const makeTile = (item,index) => {
  const b=tile(item, () => open(item,index), {probeCache:!!native?.photoStatus,posters,thumbnails:images});
  b.dataset.index=index;
  return b;
};
let filter=sessionStorage.getItem('photos.filter') || 'all';
let source, data, rows=[], dispose, current=0, token=0, restore=0, refreshLater=false;
const offsets = new Map();
const key = () => JSON.stringify([filter,$('album').value]);
let activeKey;
function display(item,index,adjacent) {
  current=index;
  $('prev').disabled=index===0;
  $('next').disabled=index===rows.length-1;
  $('position').textContent=(index+1)+' / '+rows.length;
  view.show(item,adjacent);
}
function open(item,index) {
  restore=scrollY;
  history.pushState({photo:true},'',location.href);
  dialog.showModal();
  display(item,index,false);
}
navigate(dialog,$('preview'),$('prev'),$('next'),async delta=>{
  const index=current+delta;
  if (!dialog.open || index<0 || index>=rows.length) return;
  const change=++token;
  try {
    const item=await data.get(index);
    if (change===token && dialog.open) display(item,index,true);
  } catch {
    if (change===token) {
      $('notice').textContent='Could not open this item. Close the viewer and refresh Photos.';
      $('notice').hidden=false;
    }
  }
});
function back() {
  if (history.state?.photo) history.back();
  else dialog.close();
}
$('close').onclick=back;
dialog.oncancel=e=>{ e.preventDefault(); back(); };
addEventListener('popstate',()=>{ if (dialog.open) dialog.close(); });
dialog.onclose=()=>{
  if (dialog.open) return;
  token++;
  view.close();
  scrollTo(0,restore);
  if (refreshLater) { refreshLater=false; refresh(); }
};
for (const [id,label] of FILTERS) {
  const b = document.createElement('button');
  b.type='button';
  b.textContent=label;
  b.dataset.filter=id;
  b.onclick=()=>{filter=id; sessionStorage.setItem('photos.filter',id); show();};
  $('filters').append(b);
}
function show() {
  if (!source || dialog.open) return;
  if (activeKey) offsets.set(activeKey,scrollY);
  activeKey=key();
  dispose?.();
  for (const b of $('filters').children) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
  rows=selection(source.index,filter,$('album').value);
  data=pages(source.snapshot,rows,source.batch);
  const empty=source.index.length ? 'Nothing here yet.' : 'No photos yet. Add a photo or video to SolDrive/Photos.';
  $('summary').textContent=rows.length ? rows.length+(rows.length===1?' item':' items') : empty;
  dispose=timeline($('timeline'),rows,data,makeTile,()=>{ $('summary').textContent='Refresh Photos to load this part of the timeline.'; });
  scrollTo(0,offsets.get(activeKey)||0);
}
$('album').onchange=show;
let again=false;
async function refresh() {
  status();
  if (dialog.open) { refreshLater=true; return; }
  if ($('refresh').disabled) { again=true; return; }
  $('refresh').disabled=true;
  try {
    const response=await fetch('/timeline',{cache:'no-store'});
    if (!response.ok) throw Error();
    const result=await response.json();
    if (dialog.open) { refreshLater=true; return; }
    source=result;
    const prior=$('album').value;
    const counts=new Map();
    for (const x of result.index) for (const label of x.a||[]) counts.set(label,(counts.get(label)||0)+1);
    $('album').replaceChildren(new Option('All albums',''));
    for (const label of [...counts.keys()].sort((a,b)=>a.localeCompare(b))) $('album').add(new Option(label+' · '+counts.get(label),label));
    if (counts.has(prior)) $('album').value=prior;
    $('filter').hidden=counts.size<2;
    if (counts.size<2) $('album').value='';
    show();
  } catch {
    $('summary').textContent='Could not read Photos. Check that Files is running and refresh.';
  } finally {
    $('refresh').disabled=false;
    if (again) { again=false; refresh(); }
  }
}
// Files and private album metadata can arrive in either order. Coalesce
// bursts without postponing updates indefinitely during a large import.
let pending;
function changed() {
  if (document.hidden || pending) return;
  pending=setTimeout(()=>{
    pending=null;
    if (!document.hidden) refresh();
  },500);
}
const changes=new EventSource('/_sol/v1/events?files=1');
for (const kind of ['files','entry','feed']) changes.addEventListener(kind,changed);
// Close the race between loading the initial snapshot and subscribing.
// A reconnect also covers a daemon restart or an expired event cursor.
let started=false;
function start() {
  if (started) return;
  started=true;
  refresh();
}
changes.onopen=()=>started ? changed() : start();
changes.onerror=start;
setTimeout(start,1000); // A blocked stream must not hold up the first view.
$('refresh').onclick=refresh;
document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
