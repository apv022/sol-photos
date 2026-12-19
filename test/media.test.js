import {assert,test} from '../../../ui/kit/testing.js';
import {tile,source} from '../ui/media.js';
test('Opening a video is explicit and preserves its exact path', () => {
  const item = {path:'Photos/a&v=x#<img>.mp4',blob:'sha256:42',type:'video/mp4'};
  let selected;
  const b = tile(item, value => { selected = value; });
  assert.equal(b.children.length,0);
  assert.equal(new URL(source(item),location.href).searchParams.get('path'),item.path);
  b.click();
  assert.equal(selected,item);
});

test('Gallery tiles and camera controls fit narrow screens', async () => {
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
    const grid = doc.createElement('div');
    grid.className = 'grid';
    doc.getElementById('timeline').append(grid);
    for (let i=0; i<7; i++) {
      grid.append(tile({path:'Photos/' + 'a'.repeat(95) + '.mp4',type:'video/mp4'}, () => {}));
    }
    assert.equal(doc.documentElement.clientWidth,390);
    assert.ok(doc.documentElement.scrollWidth <= 390);
    assert.ok(grid.children[0].offsetWidth >= 44);
    assert.ok(grid.children[2].offsetTop === grid.children[0].offsetTop);
    assert.ok(doc.getElementById('off').offsetHeight >= 44);
  } finally { frame.remove(); }
});
