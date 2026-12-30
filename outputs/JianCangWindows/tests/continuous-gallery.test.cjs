'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '..', 'ui', 'continuous-gallery.js'), 'utf8');
const asset = (id, height = 100, importing = false) => ({ id, width: 100, height, importing });

function fixture(assets, { layout = 'masonry', viewportHeight = 120, animationProbe } = {}) {
  const document = { activeElement: null, addEventListener() {} };
  const window = {};
  const frames = [];
  const timeouts = new Map();
  const events = new Map();
  let timeoutId = 0;
  runInNewContext(script, { window, document, ResizeObserver: class { observe() {} },
    getComputedStyle: () => ({ visibility:'visible' }), matchMedia: () => ({ matches: !animationProbe }), requestAnimationFrame: fn => frames.push(fn),
    setTimeout: fn => { timeouts.set(++timeoutId, fn); return timeoutId; },
    clearTimeout: id => timeouts.delete(id),
  });
  const scroller = { scrollTop: 0, clientTop: 0, clientHeight: viewportHeight, dataset: {},
    addEventListener: (name, listener) => events.set(name, listener),
    style: { setProperty() {} }, getBoundingClientRect: () => ({ top: 0 }) };
  // Three 100px cards with the two 7px gutters used by the desktop gallery.
  const gallery = { clientWidth: 314, style: {}, classList: { toggle() {} }, insertBefore() {},
    getBoundingClientRect: () => ({ top: -scroller.scrollTop, left: 0 }) };
  const visits = { keys: 0, visible: new Set() };
  const view = window.createContinuousGallery({ gallery, scroller,
    cardKey: item => { visits.keys++; return item.id; }, updateCard() {},
    setCardVisible(element, visible) { visits.visible[visible ? 'add' : 'delete'](element.dataset.assetId); },
    makeCard(item) {
      const image = animationProbe?.(item);
      return { querySelector: () => image, dataset: { assetId: item.id }, style: { setProperty(name, value) { this[name] = value; } }, getAttribute() {}, setAttribute() {}, remove() {},
        focus() { document.activeElement = this; } };
    } });
  view.render(assets, { layout, tileSize: 100, captions: false });
  return { view, scroller, document, gallery, timeouts, visits,
    scroll(top) { scroller.scrollTop = top; events.get('scroll')(); },
    frame() { frames.splice(0).forEach(fn => fn()); },
    settle() { for (const fn of timeouts.values()) fn(); timeouts.clear(); },
  };
}

test('masonry arrow keys move to visually aligned tiles in adjacent columns', () => {
  const input = [asset('a', 320), asset('b', 80), asset('c', 55), asset('d', 120), asset('e', 85),
    asset('f', 80), asset('g', 50), asset('h', 45), asset('i', 40), asset('j')];
  const { view } = fixture(input);
  assert.equal(view.neighbor('a', 'ArrowRight'), 'e');
  assert.equal(view.neighbor('d', 'ArrowLeft'), 'e');
  assert.equal(view.neighbor('d', 'ArrowUp'), 'c');
  assert.equal(view.neighbor('d', 'ArrowDown'), 'g');

  view.render(input.map(item => ({ ...item, importing: item.id === 'e' })));
  assert.equal(view.neighbor('a', 'ArrowRight'), 'f');
  assert.equal(view.neighbor('e', 'ArrowRight'), null);

  const tied = fixture([asset('a', 195), asset('b', 94), asset('c', 195), asset('d', 94)]).view;
  assert.equal(tied.neighbor('a', 'ArrowRight'), 'b');
});

test('masonry wraps at both visual edges and preserves equal-height navigation', () => {
  const input = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => asset(id));
  for (const layout of ['masonry', 'rows']) {
    const { view } = fixture(input, { layout });
    assert.equal(view.neighbor('c', 'ArrowRight'), 'd');
    assert.equal(view.neighbor('d', 'ArrowLeft'), 'c');
    assert.equal(view.neighbor('b', 'ArrowDown'), 'e');
    assert.equal(view.neighbor('e', 'ArrowUp'), 'b');
    assert.equal(view.neighbor('a', 'ArrowLeft'), null);
    assert.equal(view.neighbor('f', 'ArrowRight'), null);
  }
});

test('masonry can navigate to a card outside the virtualized viewport', () => {
  const { view, scroller, document } = fixture([
    asset('a', 440), asset('b', 80), asset('c', 80), asset('d', 400), asset('e', 400), asset('f'),
  ]);
  assert.equal(view.renderedCard('f'), undefined);
  const next = view.neighbor('c', 'ArrowRight');
  assert.equal(next, 'f');
  const focused = view.focus(next);
  assert.equal(focused?.dataset.assetId, 'f');
  assert.equal(document.activeElement, focused);
  assert.ok(scroller.scrollTop > 0);
});

test('toggling a panel preserves the visible row and reflows immediately with reduced motion', () => {
  const { view, scroller, gallery } = fixture(Array.from({ length: 800 }, (_, i) => asset(String(i))));
  scroller.scrollTop = 20 * 107 + 14;
  const anchor = view.bookmark();
  assert.equal(anchor.id, '60');
  view.resizePanels(() => { gallery.clientWidth = 421; });
  assert.equal(scroller.scrollTop, 15 * 107 + 14);
  assert.equal(view.bookmark().id, anchor.id);
  view.resizePanels(() => { gallery.clientWidth = 314; });
  assert.equal(scroller.scrollTop, anchor.top);
  assert.equal(view.bookmark().id, anchor.id);
});

test('800-item gallery coalesces discovered dimensions until scrolling settles and preserves its anchor', () => {
  const input = Array.from({ length: 800 }, (_, i) => ({ id: String(i) }));
  const harness = fixture(input);
  const { view, gallery, timeouts } = harness;
  const originalHeight = gallery.style.height;
  for (let frame = 0; frame < 20; frame++) {
    for (let item = 0; item < 4; item++) view.setRatio(String(frame * 4 + item), 1.7);
    harness.scroll(frame * 70);
    harness.frame();
    assert.equal(gallery.style.height, originalHeight);
    assert.equal(timeouts.size, 1);
    assert.ok(view.renderedCards().length < 60);
  }
  const anchor = view.bookmark();
  assert.ok(anchor.id);
  harness.settle();
  harness.frame();
  assert.notEqual(gallery.style.height, originalHeight);
  assert.equal(view.bookmark().id, anchor.id);
});


test('10k gallery skips repeated card work while tracking visibility and does not skip edits', () => {
  const input = Array.from({ length: 10_000 }, (_, i) => asset(String(i)));
  const harness = fixture(input, { viewportHeight: 100 });
  const { visits, view } = harness;
  const initial = visits.keys;
  assert.equal(visits.visible.has('3'), false);
  for (let i = 1; i <= 20; i++) { harness.scroll(i); harness.frame(); }
  assert.equal(visits.keys, initial);
  assert.equal(visits.visible.has('3'), true);
  view.render(input.map(item => item.id === '3' ? { ...item, name: '新名称' } : item));
  assert.ok(visits.keys > initial);
  harness.scroll(100_000);
  harness.frame();
  assert.ok(view.renderedCards().length < 60);
  assert.ok(view.bookmark().top >= 99_000);
});

test('100k items retain bounded DOM, selection and scroll anchors through tab and size changes', t => {
  const input = Array.from({ length:100_000 }, (_, i) => asset('a' + i, 55 + i % 153));
  const start = performance.now();
  const harness = fixture(input, { viewportHeight:720 });
  const { view, scroller, gallery } = harness;
  const cold = performance.now() - start;
  let peak = 0;
  const scroll = performance.now();
  for (let i = 1; i <= 250; i++) {
    harness.scroll(Math.round(parseFloat(gallery.style.height) * (i/251)));
    harness.frame();
    peak = Math.max(peak,view.renderedCards().length);
  }
  const elapsed = performance.now() - scroll;
  assert.ok(peak < 100);
  const before = view.bookmark();
  assert.ok(before.top > 1_000_000);
  view.render(input.slice(100,750));
  const returning = performance.now();
  view.render(input.slice());
  view.restoreBookmark(before);
  const restored = performance.now() - returning;
  assert.equal(scroller.scrollTop,before.top);
  assert.equal(view.focus('a99999').dataset.assetId,'a99999');
  view.resizePanels(() => { gallery.clientWidth = 430; });
  view.resizePanels(() => { gallery.clientWidth = 314; });
  assert.equal(view.focus('a99999').dataset.assetId,'a99999');
  t.diagnostic(JSON.stringify({ items:input.length, initialMs:Math.round(cold), returnMs:Math.round(restored),
    simulatedScrollFrames:250, scrollMs:Math.round(elapsed), peakCards:peak }));
});

test('cached large views invalidate on known dimension change and asset replacement', () => {
  const input = Array.from({ length:1400 }, (_, i) => ({id:'a' + i}));
  const h = fixture(input);
  const original = h.gallery.style.height;
  h.view.render(input.slice(0,800));
  for (let i=0; i<80; i++) h.view.setRatio(input[i].id, 0.5);
  h.view.render(input);
  assert.notEqual(h.gallery.style.height, original);
  h.view.render(input.slice(0,800));
  h.view.render(input.map((a,i) => i < 80 ? {...a,width:100,height:75} : a));
  assert.equal(h.gallery.style.height, original);
});

test('replacing media under the same id discards its old dimensions and ignores late callbacks', () => {
  const input = Array.from({length: 600}, (_, i) => ({id: String(i), mediaRevision: 'before'}));
  const h = fixture(input);
  const initial = h.gallery.style.height;
  for (const item of input.slice(0, 90)) h.view.setRatio(item.id, 0.3, item);
  h.settle(); h.frame();
  assert.notEqual(h.gallery.style.height, initial);
  const replacement = input.map(item => ({...item, mediaRevision: 'after'}));
  h.view.render(replacement);
  assert.equal(h.gallery.style.height, initial);
  for (const item of input.slice(0, 90)) h.view.setRatio(item.id, 0.4, item);
  assert.equal(h.timeouts.size, 0);
  for (const item of replacement.slice(0, 90)) h.view.setRatio(item.id, 0.3, item);
  h.settle(); h.frame();
  assert.notEqual(h.gallery.style.height, initial);
});

test('reflowing a measured masonry suffix gives the same endpoint as a fresh layout', () => {
  const items = Array.from({length:2400}, (_,i) => ({id:String(i)}));
  const {view, gallery, frame, settle} = fixture(items);
  const full = fixture(items.map((item,i) => i === 1811 ? asset(item.id, 200) : item));
  view.setRatio('1811', .5);
  settle();
  frame();
  assert.equal(gallery.style.height,full.gallery.style.height);
  for(const i of [0,1810,1811,1812,2395]) for (const key of ['ArrowRight','ArrowUp','ArrowDown']) {
    assert.equal(view.neighbor(String(i),key),full.view.neighbor(String(i),key));
  }
});

test('collapsed stack falls back to the actual cover when a member occupied the viewport', () => {
  const list = Array.from({length:800}, (_,i) => asset(String(i)));
  const {view, scroller} = fixture(list);
  scroller.scrollTop = 20 * 107 + 14;
  const before = view.bookmark();
  assert.equal(before.id,'60');
  view.render(list.filter((_,i) => i < 55 || i >= 75),
    {layout:'masonry', tileSize:100, captions:false, preserveViewport:true, stackAnchor:'60',
     stackCovers:new Map([['60','54']])});
  assert.equal(view.bookmark().id,'54');
  assert.equal(view.bookmark().offset,before.offset);
});

test('scrubbing within one column count keeps the running image animation and reverses from the actual frame', () => {
  for (const layout of ['masonry', 'grid']) {
    const reads = [], animations = [];
    const image = {
      getBoundingClientRect() {
        const size = animations.length ? 125 : 100;
        reads.push(size);
        return { left: 0, top: 0, width: size, height: size, bottom: size };
      },
      animate(frames, timing) {
        const motion = {frames, timing, cancel() { this.cancelled = true; }};
        animations.push(motion);
        return motion;
      },
    };
    const h = fixture([asset('a')], {layout, animationProbe: () => image});
    const resize = tileSize => {
      h.view.relayout({tileSize, animate:true});
      h.frame();
    };
    assert.equal(h.view.renderedCard('a').style['--picture-height'], '100px');
    resize(115);
    assert.equal(h.view.renderedCard('a').style['--picture-height'], '153.5px');
    assert.equal(animations.length, 1);
    resize(116);
    assert.equal(animations.length, 1);
    assert.equal(animations[0].cancelled, undefined);
    resize(100);
    assert.equal(animations.length, 2);
    assert.equal(animations[0].cancelled, true);
    assert.match(animations[1].timing.easing, /cubic-bezier/);
    assert.match(animations[1].frames[0].transform, /scale\(1\.25\)/);
    assert.deepEqual(reads, [100,125], 'measure only the origin, never force a second read after layout');
    assert.equal(h.view.renderedCard('a').style['--picture-height'], '100px');
  }
});

test('justified rows follow the precise slider value even if the column count would be unchanged', () => {
  const h = fixture([asset('a')], {layout:'rows'});
  assert.equal(h.gallery.style.height, '100px');
  h.view.relayout({tileSize:99});
  h.frame();
  assert.equal(h.gallery.style.height, '99px');
});

test('10k size scrubs reuse one viewport read, follow a hovered photo and keep the selection first', () => {
  const assets = Array.from({length:10_000}, (_, i) => asset(String(i)));
  for (const dpr of [1.25, 1.5]) {
    const h = fixture(assets, { viewportHeight:520 });
    const {gallery, scroller, view} = h;
    let scroll = 0, reads = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scroll,
      set(value) {
        const limit = parseFloat(gallery.style.height) - scroller.clientHeight;
        scroll = Math.round(Math.max(0, Math.min(limit, value)) * dpr) / dpr;
      }
    });
    gallery.getBoundingClientRect = () => { reads++; return {top:-scroll, left:0}; };
    const centre = id => {
      const style = view.renderedCard(id).style;
      return parseFloat(style.top) + parseFloat(style['--picture-height']) / 2 - scroll;
    };
    // These two tiles share the same initial row, but separate on zoom.
    h.scroll(2499 * 107 - 130);
    h.frame();
    let hover = '7499';
    gallery.querySelector = selector => selector.includes(':hover') && view.renderedCard(hover);
    const resize = (size, id) => {
      const start = centre(id);
      reads = 0;
      view.relayout({tileSize:size, animate:true});
      h.frame();
      assert.equal(reads, 1, 'no additional grid read after changing its height');
      assert.ok(Math.abs(centre(id) - start) <= 0.5, 'centre held to the nearest physical pixel');
      assert.ok(h.visits.visible.has(id));
    };
    const start = scroll;
    resize(115, hover); // destination lies beyond the previous scroll extent
    resize(100, hover);
    assert.ok(Math.abs(scroll - start) <= 1);
    view.setSelection('7497');
    resize(115, '7497');
    resize(100, '7497');
    assert.ok(Math.abs(scroll - start) <= 1);
  }
});
