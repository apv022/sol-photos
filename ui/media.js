// Pure timeline helpers and tiles. Nothing here shows a path: names on Sol backups are hashes
// and folder layouts are storage details, not what the person took.

// Only app-relative URLs are allowed, including for unusual filenames.
export function source(item, thumb = false) {
  return (thumb ? '/thumb?' : '/original?') + new URLSearchParams({path:item.path, v:item.blob});
}

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;

// The one key the timeline sorts and groups by, in ms. A UTC instant is itself. A camera wall
// time with no zone is read in this device's zone, so it lands in the local day it shows.
export function takenAt(item) {
  const t = item.taken || '';
  if (t.endsWith('Z')) {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? ms : null;
  }
  const m = WALL.exec(t);
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]);
  return Number.isFinite(d.getTime()) ? d.getTime() : null;
}

// Newest first, undated last, then blob and path so equal times keep one order everywhere.
export function order(items) {
  const keyed = items.map(item => ({item, at: takenAt(item)}));
  keyed.sort((a, b) => {
    if ((a.at === null) !== (b.at === null)) return a.at === null ? 1 : -1;
    if (a.at !== b.at) return b.at - a.at;
    if (a.item.blob !== b.item.blob) return a.item.blob < b.item.blob ? -1 : 1;
    return a.item.path < b.item.path ? -1 : a.item.path > b.item.path ? 1 : 0;
  });
  return keyed.map(k => k.item);
}

function pad(n) { return String(n).padStart(2, '0'); }

// The local calendar day of the same key, as YYYY-MM-DD, or '' when undated.
export function dayKey(item) {
  const at = takenAt(item);
  if (at === null) return '';
  const d = new Date(at);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

export function dayLabel(key, now = new Date()) {
  if (!key) return 'Undated';
  const [y, m, d] = key.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return day.toLocaleDateString(undefined, y === now.getFullYear() ?
    {weekday:'long', month:'long', day:'numeric'} : {weekday:'short', month:'long', day:'numeric', year:'numeric'});
}

export function isVideo(item) { return item.type.startsWith('video/'); }

export const FILTERS = [['all','All'], ['camera','Camera'], ['screenshots','Screenshots'], ['videos','Videos']];

export function matches(item, filter) {
  switch (filter) {
    case 'camera': return !!item.camera;
    case 'screenshots': return !!item.screenshot;
    case 'videos': return isVideo(item);
    default: return true;
  }
}

export function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const s = Math.max(1, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + pad(m) : String(m)) + ':' + pad(s % 60);
}

export function kindName(item) {
  return isVideo(item) ? 'Video' : item.screenshot ? 'Screenshot' : 'Photo';
}

// Spoken and shown in the viewer: kind, then the local date and time when known.
export function describe(item) {
  const at = takenAt(item);
  if (at === null) return kindName(item) + ', undated';
  return kindName(item) + ', ' + new Date(at).toLocaleString(undefined, {dateStyle:'medium', timeStyle:'short'});
}

export function icon(name) {
  const i = document.createElement('sol-icon');
  i.setAttribute('name', name);
  return i;
}

// A uniform square tile. Images use the bounded thumbnail route; videos get a play badge and
// a poster or duration only when posters() finds one, so building a tile requests nothing big.
export function tile(item, open, {probeCache = false, posters = null, thumbnails = null} = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tile';
  b.dataset.blob = item.blob;
  b.setAttribute('aria-label', describe(item));
  b.onclick = () => open(item);
  const glyph = icon(isVideo(item) ? 'video' : 'image');
  glyph.className = 'glyph';
  b.append(glyph);
  const picture = src => {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onload = () => { glyph.remove(); };
    img.onerror = () => { img.remove(); if (!glyph.isConnected) b.prepend(glyph); };
    img.src = src;
    b.prepend(img);
  };
  // Android upload receipts can refer to cached blobs without a mirrored file.
  // Only /thumb may be probed automatically. It refuses uncached originals.
  if (!isVideo(item) && (item.local || item.cached || probeCache) && ['image/jpeg','image/gif','image/png'].includes(item.type)) {
    if (thumbnails) b.release = thumbnails(source(item,true), picture);
    else picture(source(item, true));
  }
  if (isVideo(item)) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    const time = document.createElement('span');
    badge.append(icon('play'), time);
    b.append(badge);
    b.release = posters?.(item, b, found => {
      if (found.poster && !b.querySelector('img')) picture(found.poster);
      if (found.duration) {
        time.textContent = duration(found.duration);
        b.setAttribute('aria-label', describe(item) + ', ' + time.textContent);
      }
    });
  }
  return b;
}
