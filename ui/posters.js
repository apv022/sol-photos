// Video posters made in this page from bytes already on this device, never by fetching an
// original from another device. One video at a time, only for tiles on screen. Each result is
// kept per blob in IndexedDB, so a reopen shows it without reading the video again.
import {source} from './media.js';

const DB = 'photos-posters', STORE = 'posters', KEEP = 2000, RETRY = 86400000, EDGE = 320;

let opening;
function db() {
  opening ||= new Promise(resolve => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return opening;
}

function request(mode, use) {
  return db().then(d => d && new Promise(resolve => {
    try {
      const tx = d.transaction(STORE, mode);
      const req = use(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  }));
}

export const load = blob => request('readonly', s => s.get(blob));

let writes = 0;
export async function save(blob, value) {
  await request('readwrite', s => s.put({...value, at: Date.now()}, blob));
  if (++writes % 50) return;
  // Keep the newest results. A poster is only a preview and is made again when needed.
  const all = await request('readonly', s => s.getAll()) || [];
  const keys = await request('readonly', s => s.getAllKeys()) || [];
  if (keys.length <= KEEP) return;
  const old = keys.map((k, i) => [all[i]?.at || 0, k]).sort((a, b) => a[0] - b[0]).slice(0, keys.length - KEEP);
  await request('readwrite', s => { for (const [, k] of old) s.delete(k); });
}

function once(target, ok, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(reject, new Error('timeout')), ms);
    const done = (fn, v) => { clearTimeout(timer); target.removeEventListener(ok, good); target.removeEventListener('error', bad); fn(v); };
    const good = () => done(resolve);
    const bad = () => done(reject, target.error || new Error('error'));
    target.addEventListener(ok, good);
    target.addEventListener('error', bad);
  });
}

// A centered square of the frame on screen, like the server's image thumbnails.
export function frame(v) {
  if (!v.videoWidth || !v.videoHeight) return '';
  const side = Math.min(v.videoWidth, v.videoHeight), edge = Math.min(EDGE, side);
  const c = document.createElement('canvas');
  c.width = c.height = edge;
  try {
    c.getContext('2d').drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, edge, edge);
    return c.toDataURL('image/jpeg', 0.8);
  } catch { return ''; }
}

// Reads about a second in, so a fade from black does not become the poster.
export async function make(item) {
  const src = source(item) + '&cached=1';
  // The server refuses before reading a byte when the original is not on this device.
  const probe = await fetch(src, {method:'HEAD', cache:'no-store'}).catch(() => null);
  if (!probe || probe.status === 404) return null;
  if (!probe.ok) return null;
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = src;
  try {
    await once(v, 'loadedmetadata', 15000);
    const length = Number.isFinite(v.duration) ? v.duration : 0;
    if (!v.videoWidth || !v.videoHeight) return {duration: length, poster: ''};
    const at = Math.min(1, length / 10);
    if (at > 0) {
      v.currentTime = at;
      await once(v, 'seeked', 15000);
    } else if (v.readyState < 2) await once(v, 'loadeddata', 15000);
    return {duration: length, poster: frame(v)};
  } catch {
    return {duration: 0, poster: '', failed: true};
  } finally {
    v.removeAttribute('src');
    v.load();
  }
}

// posters(item, tile, found) is the tile's hook: cached results at once, new ones in turn.
export function queue({maker = make, store = {load, save}} = {}) {
  const waiting = [];
  let busy = false;
  const seen = new WeakMap();
  const watch = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting && seen.has(e.target)) {
      watch.unobserve(e.target);
      waiting.push(seen.get(e.target));
      pump();
    }
  }, {rootMargin: '200px'}) : null;
  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (waiting.length) {
        const job = waiting.shift();
        if (!job.tile.isConnected) continue;
        const result = await maker(job.item).catch(() => null);
        if (!result) continue;
        await store.save(job.item.blob, result);
        job.found(result);
      }
    } finally { busy = false; }
  }
  return (item, tile, found) => {
    let released = false;
    store.load(item.blob).then(known => {
      if (released) return;
      if (known && (!known.failed || Date.now() - known.at < RETRY)) {
        if (known.poster || known.duration) found(known);
        return;
      }
      const job = {item, tile, found};
      if (watch) { seen.set(tile, job); watch.observe(tile); }
      else { waiting.push(job); pump(); }
    });
    return () => {
      released = true;
      watch?.unobserve(tile);
      seen.delete(tile);
      const i = waiting.findIndex(j => j.tile === tile);
      if (i >= 0) waiting.splice(i,1);
    };
  };
}
