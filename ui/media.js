// Only app-relative URLs are allowed, including for unusual filenames.
export function source(item, thumb = false) {
  return (thumb ? '/thumb?' : '/original?') + new URLSearchParams({path:item.path, v:item.blob});
}

export function tile(item, open, probeCache = false) {
  const b = document.createElement('button');
  b.type = 'button';
  const name = item.path.split('/').pop();
  b.setAttribute('aria-label', 'Open ' + item.path);
  b.onclick = () => open(item);
  // Android upload receipts can refer to cached blobs without a mirrored file.
  // Only /thumb may be probed automatically. It refuses uncached originals.
  if ((item.local || item.cached || probeCache) && ['image/jpeg','image/gif','image/png'].includes(item.type)) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onerror = () => { b.textContent = name; };
    img.src = source(item, true);
    b.append(img);
  } else b.textContent = (item.type.startsWith('video/') ? '▶ ' : '') + name;
  return b;
}

export function captureDay(item) {
  return item.captured ? new Date(item.captured.slice(0,10) + "T00:00:00Z").toLocaleDateString(undefined, {timeZone:"UTC",dateStyle:'long'}) : 'Date unknown';
}
