import '/kit/kit.js';
import {call} from '/sol.js';
import {tile, order, dayKey, dayLabel, matches, FILTERS} from './media.js';
import {queue, load, save} from './posters.js';
import {viewer} from './viewer.js';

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
      if (old.dataset.blob === item.blob) old.replaceWith(makeTile(item));
    }
  },
});
function open(item) {
  view.show(item);
  if (!dialog.open) dialog.showModal();
}
$('close').onclick = () => dialog.close();
dialog.onclose = () => { if (!dialog.open) view.close(); };
const makeTile = item => tile(item, open, {probeCache: !!native?.photoStatus, posters});

let filter = sessionStorage.getItem('photos.filter') || 'all';
for (const [id, label] of FILTERS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.dataset.filter = id;
  b.onclick = () => { filter = id; sessionStorage.setItem('photos.filter', id); show(); };
  $('filters').append(b);
}

let items = [], cursor = 0, day, grid;
function more() {
  for (const item of items.slice(cursor, cursor + 120)) {
    const key = dayKey(item);
    if (day !== key || !grid) {
      day = key;
      const h = document.createElement('h2');
      h.textContent = dayLabel(key);
      grid = document.createElement('div');
      grid.className = 'grid';
      $('timeline').append(h, grid);
    }
    grid.append(makeTile(item));
    cursor++;
  }
  $('more').hidden = cursor >= items.length;
}
let all = [];
function show() {
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  const album = $('album').value;
  items = order(all.filter(i => matches(i, filter) && (!album || i.albums.includes(album))));
  const empty = all.length ? 'Nothing here yet.' : 'No photos yet. Add a photo or video to SolDrive/Photos.';
  $('summary').textContent = items.length ? items.length + (items.length === 1 ? ' item' : ' items') : empty;
  $('timeline').replaceChildren();
  cursor = 0;
  day = null;
  grid = null;
  more();
}
$('album').onchange = show;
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
    $('album').replaceChildren(new Option('All albums', ''));
    for (const label of [...counts.keys()].sort((a,b) => a.localeCompare(b)))
      $('album').add(new Option(label + ' · ' + counts.get(label), label));
    if (counts.has(prior)) $('album').value = prior;
    $('filter').hidden = counts.size < 2;
    if (counts.size < 2) $('album').value = '';
    show();
  } catch {
    $('summary').textContent = 'Could not read Photos. Check that Files is running and refresh.';
  } finally {
    $('refresh').disabled = false;
    if (again) { again = false; refresh(); }
  }
}
$('refresh').onclick = refresh;
$('more').onclick = more;
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dialog.open) refresh(); });
refresh();
