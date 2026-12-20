import {assert,test} from '../../../ui/kit/testing.js';
import {tile,source,order,takenAt,dayKey,dayLabel,matches,duration,describe} from '../ui/media.js';
import {queue,frame} from '../ui/posters.js';
import {viewer} from '../ui/viewer.js';

const iso = d => d.toISOString();
const wall = (y,mo,d,h,mi,s) => `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}T${String(h).padStart(2,'0')}:${String(mi).padStart(2,'0')}:${String(s).padStart(2,'0')}.000`;
const hash = c => 'sha256:' + c.repeat(64);

test('Opening a video is explicit and preserves its exact path', () => {
  const item = {path:'Photos/a&v=x#<img>.mp4',blob:'sha256:42',type:'video/mp4'};
  let selected;
  const b = tile(item, value => { selected = value; });
  assert.equal(b.querySelector('img'),null);
  assert.ok(b.querySelector('.badge sol-icon[name="play"]'));
  assert.equal(new URL(source(item),location.href).searchParams.get('path'),item.path);
  b.click();
  assert.equal(selected,item);
});

test('Tiles never show a path or file name', () => {
  for (const item of [
    {path:'Photos/2026-12-20T04-30-00.000Z--' + 'a'.repeat(64) + '.png',blob:hash('a'),type:'image/png',taken:'2026-12-20T04:30:00.000Z',screenshot:true},
    {path:'Photos/Android-1/2024/03/06/clip-aaaaaaaa.mov',blob:hash('b'),type:'video/quicktime'},
    {path:'Nextcloud Import/Photos/IMG_1.heic',blob:hash('c'),type:'image/heic',local:true},
  ]) {
    const b = tile(item, () => {}, {probeCache:true});
    const name = item.path.split('/').pop();
    assert.equal(b.textContent.trim(),'');
    assert.ok(!b.getAttribute('aria-label').includes(name));
    assert.ok(!b.getAttribute('aria-label').includes('Photos/'));
  }
  assert.equal(describe({type:'image/png',screenshot:true}),'Screenshot, undated');
});

test('Gallery tiles, filters and camera controls fit narrow screens', async () => {
  const frame = document.createElement('iframe');
  frame.width = '390';
  frame.height = '810';
  const loaded = new Promise(resolve => { frame.onload = resolve; });
  const html = await (await fetch('../ui/index.html')).text();
  frame.srcdoc = html.replaceAll('href="/kit/', 'href="../../../ui/kit/')
    .replace('href="/app.css"', 'href="../ui/app.css"')
    .replace(/<script[^>]*><\/script>/, '');
  document.body.append(frame);
  try {
    await loaded;
    const doc = frame.contentDocument;
    doc.getElementById('backup').hidden = false;
    for (const label of ['All','Camera','Screenshots','Videos']) {
      const b = doc.createElement('button');
      b.textContent = label;
      doc.getElementById('filters').append(b);
    }
    const grid = doc.createElement('div');
    grid.className = 'grid';
    doc.getElementById('timeline').append(grid);
    for (let i=0; i<7; i++) {
      grid.append(tile({path:'Photos/' + 'a'.repeat(95) + '.mp4',blob:hash('a'),type:'video/mp4'}, () => {}));
    }
    assert.equal(frame.contentWindow.innerWidth,390);
    assert.ok(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth);
    const tiles = grid.children;
    assert.ok(tiles[0].offsetWidth >= 44);
    assert.equal(tiles[0].offsetWidth,tiles[0].offsetHeight);
    assert.ok(tiles[2].offsetTop === tiles[0].offsetTop);
    assert.ok(doc.getElementById('off').offsetHeight >= 44);
    assert.ok(doc.getElementById('filters').offsetWidth <= 362);
  } finally { frame.remove(); }
});

test('Online-only photos wait for a tap before requesting bytes', () => {
  const item = {path:'Nextcloud Import/Photos/a.png',blob:'sha256:42',type:'image/png',local:false};
  let selected;
  const remote = tile(item, value => { selected = value; });
  assert.equal(remote.querySelector('img'),null);
  remote.click();
  assert.equal(selected,item);
  const local = tile({...item, local:true}, () => {});
  assert.ok(local.querySelector('img').getAttribute('src').startsWith('/thumb?'));
});

test('Android probes only the cache for a non-mirrored PNG', () => {
  const item = {path:'Photos/a.png',blob:'sha256:42',type:'image/png',local:false};
  const b = tile(item, () => {}, {probeCache:true});
  const img = b.querySelector('img');
  assert.ok(img.getAttribute('src').startsWith('/thumb?'));
  img.onerror();
  assert.equal(b.querySelector('img'),null);
  assert.ok(b.querySelector('.glyph'));
  assert.equal(b.textContent,'');
});

test('Out-of-order imports sort newest first by capture, undated last, with a stable tie-breaker', () => {
  const evening = new Date(2026,11,19,21,30), morning = new Date(2026,11,19,8,0);
  const items = [
    {path:'Photos/u2.png',blob:hash('2'),type:'image/png'},
    {path:'Photos/m.jpg',blob:hash('m'),type:'image/jpeg',taken:iso(morning)},
    {path:'Photos/w.jpg',blob:hash('w'),type:'image/jpeg',taken:wall(2026,12,19,23,0,0)},
    {path:'Photos/e.png',blob:hash('e'),type:'image/png',taken:iso(evening)},
    {path:'Photos/u1.png',blob:hash('1'),type:'image/png'},
    {path:'Photos/b-copy.jpg',blob:hash('b'),type:'image/jpeg',taken:iso(morning)},
    {path:'Photos/x.jpg',blob:hash('x'),type:'image/jpeg',taken:'not a date'},
  ];
  const want = [hash('w'),hash('e'),hash('b'),hash('m'),hash('1'),hash('2'),hash('x')];
  for (let n=0; n<10; n++) {
    items.sort(() => Math.random() - .5);
    assert.deepEqual(order(items).map(i => i.blob),want);
  }
});

test('Day headers use the local date of the same key around midnight', () => {
  const before = new Date(2026,11,19,23,59,59), after = new Date(2026,11,20,0,0,1);
  const a = {taken:iso(before)}, b = {taken:iso(after)};
  assert.equal(dayKey(a),'2026-12-19');
  assert.equal(dayKey(b),'2026-12-20');
  // A camera wall time has no zone: its own date is the day, in any zone.
  assert.equal(dayKey({taken:wall(2026,12,19,23,59,59)}),'2026-12-19');
  assert.equal(dayKey({taken:wall(2026,12,20,0,0,1)}),'2026-12-20');
  // Mixed spellings: the sorted keys never step back to a later day.
  const mixed = order([a,b,{taken:wall(2026,12,20,0,0,0)},{taken:wall(2026,12,19,23,59,58)},{taken:iso(new Date(2026,11,20,12))}]
    .map((x,i) => ({...x,blob:hash(String(i)),path:'p',type:'image/png'})));
  const days = mixed.map(dayKey);
  for (let i=1; i<days.length; i++) assert.ok(days[i] <= days[i-1], days.join(' '));
  for (let i=1; i<mixed.length; i++) assert.ok(takenAt(mixed[i]) <= takenAt(mixed[i-1]));
  assert.equal(dayLabel(''),'Undated');
  assert.equal(dayLabel('2026-12-20',new Date(2026,11,20,9)),'Today');
  assert.equal(dayLabel('2026-12-19',new Date(2026,11,20,0,5)),'Yesterday');
  assert.equal(takenAt({}),null);
});

test('Filters: Camera, Screenshots and Videos', () => {
  const shot = {type:'image/png',screenshot:true}, cam = {type:'image/jpeg',camera:true}, clip = {type:'video/mp4',camera:true}, other = {type:'image/jpeg'};
  const pick = f => [shot,cam,clip,other].filter(i => matches(i,f));
  assert.deepEqual(pick('all'),[shot,cam,clip,other]);
  assert.deepEqual(pick('camera'),[cam,clip]);
  assert.deepEqual(pick('screenshots'),[shot]);
  assert.deepEqual(pick('videos'),[clip]);
});

test('Durations', () => {
  assert.equal(duration(0.4),'0:01');
  assert.equal(duration(32.4),'0:32');
  assert.equal(duration(65),'1:05');
  assert.equal(duration(3725),'1:02:05');
  assert.equal(duration(Infinity),'');
  assert.equal(duration(NaN),'');
});

function visible(el) {
  el.classList.add('grid');
  document.body.append(el);
  return el;
}

test('Video posters: stored results show at once; new ones only for tiles on screen, one at a time', async () => {
  const stored = new Map([[hash('a'),{poster:'',duration:12,at:Date.now()}]]);
  const made = [];
  let running = 0, most = 0;
  const posters = queue({
    store: {load: async b => stored.get(b), save: async (b,v) => { stored.set(b,{...v,at:Date.now()}); }},
    maker: async item => {
      made.push(item.blob);
      most = Math.max(most, ++running);
      await new Promise(r => setTimeout(r, 20));
      running--;
      return item.blob === hash('c') ? null : {poster:'',duration:3};
    },
  });
  const known = tile({path:'Photos/a.mp4',blob:hash('a'),type:'video/mp4'}, () => {}, {posters});
  const fresh = tile({path:'Photos/b.mp4',blob:hash('b'),type:'video/mp4'}, () => {}, {posters});
  const remote = tile({path:'Photos/c.mp4',blob:hash('c'),type:'video/mp4'}, () => {}, {posters});
  const hidden = tile({path:'Photos/d.mp4',blob:hash('d'),type:'video/mp4'}, () => {}, {posters});
  const box = visible(document.createElement('div'));
  box.append(known, fresh, remote);
  try {
    await new Promise(r => setTimeout(r, 200));
    assert.equal(known.querySelector('.badge span').textContent,'0:12');
    assert.equal(fresh.querySelector('.badge span').textContent,'0:03');
    assert.equal(remote.querySelector('.badge span').textContent,'');
    assert.ok(!made.includes(hash('a')));
    assert.ok(!made.includes(hash('d')), 'a tile not on screen made a poster');
    assert.equal(most,1);
    assert.ok(!stored.has(hash('c')), 'an original not on this device was remembered as failed');
    assert.ok(known.getAttribute('aria-label').endsWith(', 0:12'));
  } finally { box.remove(); hidden.remove(); }
});

// A short video recorded in the page, so the suite needs no binary fixture or codec download.
async function recorded() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 48;
  const g = c.getContext('2d');
  const rec = new MediaRecorder(c.captureStream(15), {mimeType:'video/webm'});
  const parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  rec.start();
  for (let i=0; i<12; i++) {
    g.fillStyle = i < 6 ? '#000' : '#e33';
    g.fillRect(0,0,64,48);
    await new Promise(r => setTimeout(r, 60));
  }
  rec.stop();
  await new Promise(r => { rec.onstop = r; });
  return URL.createObjectURL(new Blob(parts,{type:'video/webm'}));
}

test('A poster is a square JPEG drawn from a frame', async () => {
  const v = document.createElement('video');
  v.muted = true;
  v.src = await recorded();
  await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = bad; });
  const poster = frame(v);
  assert.ok(poster.startsWith('data:image/jpeg'));
  const img = new Image();
  img.src = poster;
  await img.decode();
  assert.equal(img.width,img.height);
  assert.equal(img.width,48);
  assert.equal(frame(document.createElement('video')),'');
});

function viewerFixture() {
  const els = {};
  for (const id of ['name','preview','loading','loaded','notice']) els[id] = document.createElement(id === 'preview' ? 'div' : 'p');
  els.progress = document.createElement('progress');
  for (const id of ['retry','external']) els[id] = document.createElement('button');
  els.download = document.createElement('a');
  return els;
}

test('Viewer: offline, removed and unsupported videos say so and keep a way out', async () => {
  const item = {path:'Photos/2026-12-19T20-00-00.000Z--aa.mov',blob:hash('a'),type:'video/quicktime',taken:'2026-12-19T20:00:00.000Z',camera:true};
  const requests = [];
  const opened = [];
  const answer = status => async (url, opts) => { requests.push([opts.method,url]); return {status, ok: status < 300}; };
  for (const [status, words, retry] of [[503,'offline',true],[404,'removed',false]]) {
    const els = viewerFixture();
    const v = viewer(els, {request: answer(status), native: null});
    await v.show(item);
    assert.ok(els.notice.textContent.includes(words), els.notice.textContent);
    assert.equal(els.retry.hidden,!retry);
    assert.equal(els.preview.querySelector('video'),null);
    assert.equal(els.loading.hidden,true);
    assert.equal(els.download.hidden,true);
    assert.ok(!els.name.textContent.includes('Photos/'));
  }
  assert.deepEqual(requests.map(r => r[0]),['HEAD','HEAD']);
  // The page's own server answers HEAD but serves no media here: the video cannot decode.
  const els = viewerFixture();
  const v = viewer(els, {request: answer(200), native: {isApp: () => true, open: (...a) => opened.push(a)}});
  await v.show(item);
  const video = els.preview.querySelector('video');
  assert.ok(video.getAttribute('src').startsWith('/original?'));
  assert.equal(video.getAttribute('controlslist'),'nofullscreen');
  assert.ok(video.playsInline);
  await new Promise(r => video.addEventListener('error', r, {once:true}));
  await new Promise(r => setTimeout(r));
  assert.ok(els.notice.textContent.includes('can’t play here'), els.notice.textContent);
  assert.equal(els.external.hidden,false);
  els.external.click();
  assert.equal(opened.length,1);
  assert.ok(opened[0][0].startsWith('/original?'));
  assert.equal(opened[0][1],'video/quicktime');
  v.close();
  assert.equal(els.preview.children.length,0);
});

import {pages, thumbnails, selection, layout, timeline} from '../ui/timeline.js';
import {navigate} from '../ui/viewer.js';

test('Large timeline keeps stable order and bounds mounted tiles and batch reads', async () => {
  const index = Array.from({length:50000},(_,i)=>({t:'2024-02-01T16:00:00.000Z',f:i%2?1:2,a:['Camera']}));
  const selected = selection(index,'camera','Camera');
  assert.equal(selected.length,25000);
  assert.equal(selected[64].position,129);
  const model=layout(selected,360);
  assert.equal(model.cols,3);
  assert.equal(model.lines[1].start,0);
  const requests=[];
  const data=pages('same-session',selected,64,async url=>{
    const q=new URL(url,location.origin).searchParams;
    assert.equal(q.get('snapshot'),'same-session');
    const positions=q.get('positions').split(',').map(Number);
    assert.ok(positions.length<=64);
    requests.push(positions);
    return Response.json(positions);
  });
  assert.equal(await data.get(63),127);
  assert.equal(await data.get(64),129);
  assert.equal(await data.get(63),127);
  assert.equal(requests.length,2);
  const root=document.createElement('div');
  root.style.width='360px';
  root.style.position='relative';
  document.body.prepend(root);
  let freed=0;
  const stop=timeline(root,selected,data,(item,n)=>{
    const b=document.createElement('button');
    b.textContent=item;
    b.dataset.index=n;
    b.release=()=>{freed++;};
    return b;
  },e=>{throw e;});
  try {
    const settle=()=>new Promise(resolve=>setTimeout(resolve,100));
    await settle();
    assert.ok(root.querySelectorAll('button').length<120);
    const initial=root.querySelector('button');
    assert.ok(initial);
    window.scrollTo(0,root.getBoundingClientRect().top+scrollY+500000);
    await settle();
    assert.ok(!initial.isConnected && freed>0);
    assert.ok(root.querySelectorAll('button').length<120);
    assert.ok(Number(root.querySelector('button').dataset.index)>10000);
    assert.ok(requests.length<=5);
  } finally {stop();root.remove();window.scrollTo(0,0);}
});

test('Thumbnail work is shared, bounded and cancelled when a row leaves', async ()=>{
  let count=0,peak=0,aborted=0;
  const load=thumbnails((url,{signal})=>new Promise((_,reject)=>{
    count++;peak=Math.max(peak,count);
    signal.addEventListener('abort',()=>{count--;aborted++;reject(Error('cancelled'));});
  }));
  const first=load('/thumb?0',()=>{});
  const second=load('/thumb?0',()=>{});
  assert.equal(count,1);
  first();
  assert.equal(aborted,0);
  const pending=Array.from({length:100},(_,i)=>load('/thumb?'+(i+1),()=>{}));
  assert.equal(peak,4);
  pending.reverse().forEach(cancel=>cancel());
  second();
  assert.equal(count,0);
  assert.equal(aborted,4);
});

test('Viewer buttons, keyboard and horizontal swipe cross filtered batch boundaries', async ()=>{
  const dialog=document.createElement('dialog'),preview=document.createElement('div');
  const prev=document.createElement('button'),next=document.createElement('button');
  dialog.append(preview,prev,next);
  let index=63;
  const calls=[];
  const rows=selection(Array.from({length:150},(_,i)=>({f:i%2?1:2})),'screenshots','');
  const data=pages('first',rows,64,async url=>Response.json(new URL(url,location.origin).searchParams.get('positions').split(',')));
  navigate(dialog,preview,prev,next,delta=>calls.push(data.get(index+=delta)));
  next.click();
  dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));
  const swipe=(x,y)=>{
    preview.dispatchEvent(Object.assign(new Event('touchstart'),{touches:[{clientX:160,clientY:160}]}));
    preview.dispatchEvent(Object.assign(new Event('touchend'),{touches:[],changedTouches:[{clientX:x,clientY:y}]}));
  };
  swipe(40,165);
  swipe(150,20);
  prev.click();
  assert.deepEqual(await Promise.all(calls),['128','126','128','126']);
  data.clear();
});
