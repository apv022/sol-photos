import {takenAt, dayKey, dayLabel} from './media.js';

// The server's stable blob order breaks equal-time ties. Keep paths and
// media URLs out of this index. Only visible batches need full records.
export function selection(index, filter, album) {
  const mask = {camera:1, screenshots:2, videos:4}[filter] || 0;
  const rows = [];
  index.forEach(({t,f,a}, position) => {
    if (mask && !(f & mask) || album && !a?.includes(album)) return;
    const at = takenAt({taken:t});
    rows.push({position, at:at ?? -Infinity, day:dayKey({taken:t})});
  });
  return rows.sort((a,b) => b.at - a.at);
}

// Keep at most six batches, including any that are still loading.
export function pages(snapshot, rows, size, request = fetch) {
  const cache = new Map();
  function clear() {
    for (const job of cache.values()) job.controller.abort();
    cache.clear();
  }
  function get(index) {
    if (index < 0 || index >= rows.length) return Promise.resolve(null);
    const start = index - index % size;
    let job = cache.get(start);
    cache.delete(start);
    if (!job) {
      const positions = rows.slice(start,start+size).map(r => r.position);
      const controller = new AbortController();
      const url = '/timeline?' + new URLSearchParams({snapshot,positions:positions.join(',')});
      const result = request(url,{signal:controller.signal}).then(async r => {
        if (!r.ok) throw Error('Refresh Photos to reopen the timeline.');
        const items = await r.json();
        if (items.length !== positions.length) throw Error('Incomplete batch');
        return items;
      }).catch(err => {
        if (cache.get(start) === job) cache.delete(start);
        throw err;
      });
      job = {controller,result};
    }
    cache.set(start,job);
    if (cache.size > 6) {
      const first = cache.keys().next().value;
      cache.get(first).controller.abort();
      cache.delete(first);
    }
    return job.result.then(items => items[index-start]);
  }
  return {get,clear};
}

// Four requests at most, shared by identical visible thumbnails. Release
// the object URL and cancel work as soon as the last tile leaves the window.
export function thumbnails(request = fetch) {
  const jobs = new Map(), waiting = new Set();
  let busy = 0;
  function pump() {
    while (busy < 4 && waiting.size) {
      const job = waiting.values().next().value;
      waiting.delete(job);
      busy++;
      request(job.url,{signal:job.cancel.signal}).then(r => r.ok ? r.blob() : null).then(blob => {
        if (!blob || !job.clients.size) return;
        job.src = URL.createObjectURL(blob);
        for (const paint of job.clients) paint(job.src);
      }).catch(() => {}).finally(() => { busy--; pump(); });
    }
  }
  return (url,paint) => {
    let job = jobs.get(url);
    if (!job) {
      job = {url,cancel:new AbortController(),clients:new Set()};
      jobs.set(url,job);
      waiting.add(job);
    }
    job.clients.add(paint);
    if (job.src) paint(job.src);
    pump();
    return () => {
      job.clients.delete(paint);
      if (job.clients.size) return;
      waiting.delete(job);
      jobs.delete(url);
      job.cancel.abort();
      if (job.src) URL.revokeObjectURL(job.src);
    };
  };
}

export function layout(rows,width) {
  const cols = Math.max(3, Math.floor((width+2)/142));
  const stride = (width+2)/cols;
  const lines = [];
  let top = 0;
  for (let i=0; i<rows.length;) {
    const day = rows[i].day;
    lines.push({day,top});
    top += 48;
    while (i<rows.length && rows[i].day===day) {
      const start = i;
      while (i<rows.length && rows[i].day===day && i-start<cols) i++;
      lines.push({start,end:i,top});
      top += stride;
    }
  }
  return {lines,cols,height:top};
}

export function timeline(root, rows, data, makeTile, error) {
  const mounted = new Map();
  let model, width, frame;
  function remove(i, el) {
    for (const b of el.children) b.release?.();
    el.remove();
    mounted.delete(i);
  }
  function render() {
    frame = 0;
    const rect = root.getBoundingClientRect();
    if (width !== rect.width) {
      for (const [i,el] of mounted) remove(i,el);
      width = rect.width;
      model = layout(rows,width);
      root.style.height = model.height + 'px';
    }
    const {lines,cols} = model;
    let lo=0, hi=lines.length;
    while (lo<hi) {
      const mid = (lo+hi)>>1;
      if (lines[mid].top < -rect.top-240) lo=mid+1;
      else hi=mid;
    }
    const first=Math.max(0,lo-1);
    let end=first;
    while (end<lines.length && lines[end].top<innerHeight-rect.top+240) end++;
    for (const [i,el] of mounted) if (i<first || i>=end) remove(i,el);
    for (let i=first; i<end; i++) {
      if (mounted.has(i)) continue;
      const line=lines[i], heading=line.day!==undefined;
      const el=document.createElement(heading ? 'h2':'div');
      el.style.top=line.top+'px';
      mounted.set(i,el);
      const after=Array.from(mounted.keys()).filter(n=>n>i).sort((a,b)=>a-b)[0];
      root.insertBefore(el,mounted.get(after)||null);
      if (heading) { el.textContent=dayLabel(line.day); continue; }
      el.className='grid';
      el.style.gridTemplateColumns='repeat('+cols+',minmax(0,1fr))';
      for (let n=line.start;n<line.end;n++) {
        const placeholder=document.createElement('span');
        placeholder.className='tile';
        el.append(placeholder);
        data.get(n).then(item=>{
          if (mounted.get(i)===el) placeholder.replaceWith(makeTile(item,n));
        }).catch(e=>{ if (mounted.get(i)===el && e.name!=='AbortError') error(e); });
      }
    }
  }
  function draw() { if (!frame) frame=requestAnimationFrame(render); }
  const observer = new ResizeObserver(draw);
  observer.observe(root);
  window.addEventListener('scroll',draw,{passive:true});
  window.addEventListener('resize',draw);
  render();
  return () => {
    window.removeEventListener('scroll',draw);
    window.removeEventListener('resize',draw);
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const [i,el] of mounted) remove(i,el);
    data.clear();
  };
}
