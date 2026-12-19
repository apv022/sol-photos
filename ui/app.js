import '/kit/kit.js';
import {call} from '/sol.js';
import {tile, source} from './media.js';

const $ = id => document.getElementById(id);
const native = window.SolAndroid;
function status() {
  if (!native?.photoStatus) return;
  const s = JSON.parse(native.photoStatus());
  if (typeof s.on !== 'boolean') return;
  $('backup').hidden = false;
  $('off').hidden = !s.on;
  $('choose').textContent = s.on ? 'Album and access' : 'Enable backup';
  $('wifi').checked = s.wifi;
  $('state').textContent = s.message + ' · ' + s.queued + ' queued · ' + s.done + ' saved in Files on this device';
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
dialog.onclose = () => { $('preview').replaceChildren(); };

let items = [], cursor = 0, day, grid;
function more() {
  for (const item of items.slice(cursor, cursor + 120)) {
    const date = new Date(item.mtime).toLocaleDateString(undefined, {dateStyle:'long'});
    if (day !== date) {
      day = date;
      const h = document.createElement('h2');
      h.textContent = day;
      grid = document.createElement('div');
      grid.className = 'grid';
      $('timeline').append(h,grid);
    }
    grid.append(tile(item,open));
    cursor++;
  }
  $('more').hidden = cursor >= items.length;
}
async function refresh() {
  status();
  if ($('refresh').disabled) return;
  $('refresh').disabled = true;
  try {
    items = (await call('photos.list', {})).items;
    $('summary').textContent = items.length ? items.length + ' unique items in Photos and Nextcloud Import/Photos' : 'No photos yet. Add a photo or video to SolDrive/Photos.';
    $('timeline').replaceChildren();
    cursor = 0;
    day = null;
    more();
  } catch {
    $('summary').textContent = 'Could not read Photos. Check that Files is running and refresh.';
  } finally { $('refresh').disabled = false; }
}
$('refresh').onclick = refresh;
$('more').onclick = more;
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
