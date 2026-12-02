'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');

const code = readFileSync(path.join(__dirname, '../ui/collection-order.js'), 'utf8');

function fixture({ writable = true, succeeds = true, permission } = {}) {
  const values = [
    { id: 'lib:parent', name: 'Parent', parentId: null },
    { id: 'lib:child', name: 'Child', parentId: 'lib:parent' },
    { id: 'lib:next', name: 'Next', parentId: null },
    { id: 'lib:sibling', name: 'Sibling', parentId: 'lib:next' },
    { id: 'other:foreign', name: 'Foreign', parentId: null },
  ];
  const library = new Map(values.map(item => [item.id, item]));
  const siblings = item => [...library.values()].filter(sibling => sibling.parentId === item.parentId);
  function listeners() {
    const events = new Map();
    return {
      addEventListener: (name, fn) => events.set(name, fn),
      send: (name, details) => events.get(name)?.(details),
    };
  }
  function classList() {
    const classes = new Set();
    return {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      toggle: (value, on) => on ? classes.add(value) : classes.delete(value),
    };
  }
  const rows = values.map((item, index) => {
    const top = 20 + 31 * index;
    const row = {
      dataset: { collectionSortId: item.id },
      classList: classList(),
      getBoundingClientRect: () => ({ top, height: 30, bottom: top + 30 }),
      closest: () => row,
      querySelector: () => handle,
    };
    const handle = {
      focus() {},
      closest: () => row,
    };
    row.handle = {
      focus: handle.focus,
      closest: selector => selector === '.collection-order-handle' ? handle : row,
    };
    return row;
  });
  const scroller = { getBoundingClientRect: () => ({ top: 0, bottom: 215 }), scrollTop: 0 };
  const tree = {
    ...listeners(), children: rows, classList: classList(), closest: () => scroller,
    contains: row => rows.includes(row), hasPointerCapture: () => true, setPointerCapture() {}, releasePointerCapture() {},
  };
  const window = listeners();
  let saved = new Map();
  const document = { elementFromPoint: (x, y) => x >= 0 && x < 200 ? rows.find(row => {
    const { top, bottom } = row.getBoundingClientRect();
    return y >= top && y < bottom;
  }) : null };
  runInNewContext(code, {
    window, document, localStorage: { getItem: () => '[]', setItem: (_, value) => { saved = new Map(JSON.parse(value)); } },
    performance: { now: () => 100 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  const moves = [];
  let renders = 0;
  const controller = window.createJianCangCollectionOrder({
    tree, getSiblings: siblings, getItem: id => library.get(id), render: () => renders++, announce() {},
    reduceMotion: { matches: true }, canMove: () => writable,
    async moveParent(plan) {
      moves.push(plan);
      const placed = controller.stagePlacement(plan);
      library.set(plan.item.id, { ...plan.item, parentId: plan.parentId });
      controller.renderOrder(plan.item.id);
      if (permission) await permission;
      placed(succeeds);
      if (!succeeds) {
        library.set(plan.item.id, plan.item);
        controller.renderOrder(plan.item.id);
      }
    },
  });
  function event(row, fraction, x = 100) {
    const { top, height } = rows[row].getBoundingClientRect();
    return { target: rows[row].handle, button: 0, buttons: 1, isPrimary: true, pointerId: 5,
      clientY: top + fraction * height, clientX: x, preventDefault() {}, stopPropagation() {} };
  }
  return {
    start: index => tree.send('pointerdown', event(index, .5)),
    hover: (index, fraction, x) => window.send('pointermove', event(index, fraction, x)),
    drop: (index, fraction, x) => window.send('pointerup', event(index, fraction, x)),
    escape: () => window.send('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} }),
    landing: index => rows[index].dataset.collectionLanding,
    order: parentId => Array.from(controller.ordered(siblings({ parentId })), item => item.id),
    update: (id, action) => controller.update(library.get(id), action),
    get renders() { return renders; },
    get saved() { return saved; },
    moves,
  };
}

test('collection edges reorder siblings and the center proposes a child relationship', async () => {
  const reorder = fixture();
  reorder.start(0);
  reorder.hover(2, .88);
  assert.equal(reorder.landing(2), 'after');
  reorder.drop(2, .88);
  assert.deepEqual(reorder.order(null), ['lib:next', 'lib:parent', 'other:foreign']);
  assert.deepEqual(reorder.moves, []);
  assert.equal(reorder.renders, 1);
  assert.equal(reorder.landing(2), undefined);

  const nest = fixture();
  nest.start(1);
  nest.hover(2, .5);
  assert.equal(nest.landing(2), 'inside');
  nest.drop(2, .5);
  await settle();
  assert.equal(nest.moves[0].expectedParentId, 'lib:parent');
  assert.equal(nest.moves[0].parentId, 'lib:next');
  assert.deepEqual(nest.order('lib:next'), ['lib:sibling', 'lib:child']);
  assert.equal(nest.renders, 1);
});

test('cross-parent edge placement preserves the requested sibling order and failed writes preserve saved preferences', async () => {
  let release;
  const permission = new Promise(resolve => { release = resolve; });
  const cross = fixture({ permission });
  cross.start(1);
  cross.hover(3, .1);
  assert.equal(cross.landing(3), 'before');
  cross.drop(3, .1);
  assert.equal(cross.saved.size, 0);
  assert.equal(cross.moves[0].position, 'before');
  assert.deepEqual(cross.order('lib:next'), ['lib:child', 'lib:sibling']);
  assert.equal(cross.renders, 1);
  release();
  await settle();
  assert.deepEqual(cross.saved.get('["lib","lib:next"]'), ['lib:child', 'lib:sibling']);

  const failed = fixture({ succeeds: false });
  failed.start(1);
  failed.hover(3, .1);
  failed.drop(3, .1);
  await settle();
  assert.deepEqual(failed.order('lib:parent'), ['lib:child']);
  assert.equal(failed.saved.size, 0);
  assert.equal(failed.renders, 2);
});

test('invalid targets, leaving the sidebar, and Escape clear landing without writes', () => {
  for (const [index, fraction, x] of [[1, .5, 100], [1, .9, 100], [4, .5, 100], [2, .9, 220]]) {
    const harness = fixture();
    harness.start(0);
    harness.hover(index, fraction, x);
    assert.equal(harness.landing(index), undefined);
    harness.drop(index, fraction, x);
    assert.equal(harness.moves.length, 0);
    assert.equal(harness.saved.size, 0);
  }
  const cancelled = fixture();
  cancelled.start(0);
  cancelled.hover(2, .9);
  assert.equal(cancelled.landing(2), 'after');
  cancelled.escape();
  cancelled.drop(2, .9);
  assert.equal(cancelled.landing(2), undefined);
  assert.equal(cancelled.saved.size, 0);
});

test('read-only libraries keep local keyboard sorting and reject cross-parent drag moves', () => {
  const harness = fixture({ writable: false });
  harness.start(0);
  harness.hover(3, .8);
  assert.equal(harness.landing(3), undefined);
  harness.drop(3, .8);
  assert.equal(harness.moves.length, 0);
  assert.equal(harness.saved.size, 0);
  harness.update('lib:parent', 'down');
  assert.deepEqual(harness.order(null), ['lib:next', 'lib:parent', 'other:foreign']);
  assert.equal(harness.renders, 1);
});
