import '/kit/kit.js';
import {call} from '/sol.js';
import {tile, source, captureDay} from './media.js';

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

const dialog = document.querySelector('dialog');
function open(item) {
  const video = item.type.startsWith('video/');
  const el = document.createElement(video ? 'video' : 'img');
  el.controls = true;
  el.alt = item.path;
  el.onerror = () => { if (el.isConnected) $('preview').textContent = 'Preview unavailable. Try downloading the original.'; };
  el.src = source(item);
  $('name').textContent = item.path.split('/').pop();
  $('download').href = el.src + '&download=1';
  $('preview').replaceChildren(el);
  dialog.showModal();
}
$('close').onclick = () => dialog.close();
dialog.onclose = () => { if (!dialog.open) $('preview').replaceChildren(); };

let items = [], cursor = 0, day, grid;
function more() {
  for (const item of items.slice(cursor, cursor + 120)) {
    const date = captureDay(item);
    if (day !== date) {
      day = date;
      const h = document.createElement('h2');
      h.textContent = day;
      grid = document.createElement('div');
      grid.className = 'grid';
      $('timeline').append(h,grid);
    }
    grid.append(tile(item,open,!!native?.photoStatus));
    cursor++;
  }
  $('more').hidden = cursor >= items.length;
}
let all = [];
function showAlbum() {
  const album = $('album').value;
  items = album ? all.filter(i => i.albums.includes(album)) : all;
  $('summary').textContent = items.length ? items.length + (items.length === 1 ? ' item' : ' items') : 'No photos yet. Add a photo or video to SolDrive/Photos.';
  $('timeline').replaceChildren();
  cursor = 0;
  day = null;
  more();
}
$('album').onchange = showAlbum;
let again = false;
async function refresh() {
  status();
  if ($('refresh').disabled) { again = true; return; }
  $('refresh').disabled = true;
  try {
    all = (await call('photos.list', {})).items;
    const prior = $('album').value;
    const counts = new Map();
    for (const item of all) for (const label of item.albums)
      counts.set(label, (counts.get(label) || 0) + 1);
    $('album').replaceChildren(new Option('All photos and videos', ''));
    for (const label of [...counts.keys()].sort((a,b) => a.localeCompare(b)))
      $('album').add(new Option(label + ' · ' + counts.get(label), label));
    if (counts.has(prior)) $('album').value = prior;
    $('filter').hidden = !counts.size;
    showAlbum();
  } catch {
    $('summary').textContent = 'Could not read Photos. Check that Files is running and refresh.';
  } finally {
    $('refresh').disabled = false;
    if (again) { again = false; refresh(); }
  }
}
$('refresh').onclick = refresh;
$('more').onclick = more;
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
