// The item viewer. A video's bytes are requested only here, after a tap. An original on another
// device streams through the same authorized /original route; nothing is prefetched.
import {source, isVideo, describe} from './media.js';
import {frame} from './posters.js';

export function viewer(els, {request = (u, o) => fetch(u, o), native = window.SolAndroid, posters = null, saved = () => {}} = {}) {
  let current = 0, item = null;
  const say = (text, {retry = false, external = false} = {}) => {
    els.notice.textContent = text;
    els.notice.hidden = !text;
    els.retry.hidden = !retry;
    els.external.hidden = !external;
  };
  const loading = (text, fraction = null) => {
    els.loading.hidden = !text;
    els.loaded.textContent = text || '';
    if (fraction === null) els.progress.removeAttribute('value');
    else els.progress.value = fraction;
  };
  const name = it => it.path.split('/').pop();

  function original() {
    const src = source(item);
    // Android hands the original to the phone's own viewer; a browser opens it in a tab.
    if (native?.open) native.open(src, item.type, name(item));
    else window.open(src, '_blank', 'noopener');
  }
  els.external.onclick = original;
  els.retry.onclick = () => item && show(item);

  async function video(it, token) {
    const src = source(it);
    loading('Opening video…');
    let head = null;
    try { head = await request(src, {method: 'HEAD', cache: 'no-store'}); } catch { head = null; }
    if (token !== current) return;
    if (!head?.ok) els.download.hidden = true;
    if (!head) { loading(''); say('Can’t reach Sol on this device. Check that Sol is running and try again.', {retry: true}); return; }
    if (head.status === 503) { loading(''); say('This video is on another device that’s offline right now. Connect that device and try again.', {retry: true}); return; }
    if (!head.ok) { loading(''); say('This video changed or was removed. Refresh Photos.'); return; }
    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.preload = 'metadata';
    // The Android WebView has no fullscreen surface for page video; its button would do nothing.
    if (native?.isApp?.()) v.setAttribute('controlslist', 'nofullscreen');
    const known = await posters?.(it);
    if (token !== current) return;
    if (known?.poster) v.poster = known.poster;
    let captured = !!known?.poster;
    const fraction = () => {
      if (!(v.duration > 0) || !v.buffered.length) return null;
      return Math.min(1, v.buffered.end(v.buffered.length - 1) / v.duration);
    };
    const progress = () => {
      if (token !== current || els.loading.hidden) return;
      const f = fraction();
      loading(f === null ? 'Loading video…' : 'Loading video… ' + Math.round(f * 100) + '%', f);
    };
    v.addEventListener('progress', progress);
    v.addEventListener('loadedmetadata', () => {
      if (token !== current) return;
      progress();
      if (!v.videoWidth) say('Only the sound of this video can play here. Open the original to see the picture.', {external: true});
    });
    v.addEventListener('waiting', () => { if (token === current) { loading('Loading video…'); progress(); } });
    for (const ok of ['canplay', 'playing']) v.addEventListener(ok, () => { if (token === current) loading(''); });
    v.addEventListener('timeupdate', () => {
      if (captured || token !== current || !(v.duration > 0) || v.currentTime < Math.min(1, v.duration / 10)) return;
      const poster = frame(v);
      if (!poster) return;
      captured = true;
      saved(it, {poster, duration: v.duration});
    });
    v.addEventListener('error', () => {
      if (token !== current) return;
      loading('');
      const code = v.error?.code;
      // 2 is the network; 3 and 4 mean this WebView or browser cannot decode the format.
      if (code === 2) say('The connection dropped while the video loaded.', {retry: true, external: true});
      else say('This video’s format can’t play here.', {external: true});
    });
    v.src = src;
    els.preview.replaceChildren(v);
    v.play()?.catch?.(() => {});
  }

  function show(it) {
    item = it;
    const token = ++current;
    say('');
    loading('');
    els.name.textContent = describe(it);
    els.download.href = source(it) + '&download=1';
    els.download.hidden = false;
    els.preview.replaceChildren();
    if (isVideo(it)) return video(it, token);
    const img = document.createElement('img');
    img.alt = describe(it);
    img.onerror = () => { if (token === current) { img.remove(); say('Preview unavailable for this format.', {external: true}); } };
    img.src = source(it);
    els.preview.replaceChildren(img);
  }

  function close() {
    current++;
    item = null;
    for (const v of els.preview.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
    els.preview.replaceChildren();
    say('');
    loading('');
  }
  return {show, close};
}
