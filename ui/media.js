// Only app-relative URLs are allowed, including for unusual filenames.
export function source(item, thumb = false) {
  return (thumb ? '/thumb?' : '/original?') + new URLSearchParams({path:item.path, v:item.blob});
}

export function tile(item, open) {
  const b = document.createElement('button');
  b.type = 'button';
  const name = item.path.split('/').pop();
  b.setAttribute('aria-label', 'Open ' + item.path);
  b.onclick = () => open(item);
  if (item.local && ['image/jpeg','image/gif','image/png'].includes(item.type)) {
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
