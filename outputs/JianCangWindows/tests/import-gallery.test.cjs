'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

// Exercise the same queue snapshots and delta notifications used by the gallery.
// No file picker or actual imports are needed.
function gallery() {
  const window = { addEventListener() {} };
  const document = { addEventListener() {}, getElementById: () => window };
  runInNewContext(readFileSync(require.resolve('../ui/local-import.js'), 'utf8'), { window, document });
  let scope, change, response, revision = 0;
  const catalog = new Set();
  const intake = window.createJianCangLocalIntake({
    bridge: {
      onImportChange(callback) { change = callback; },
      async importTasks(id, options) { return options?.inline ? response : undefined; }
    },
    getLibraries: () => [{ id: 'library' }],
    getTarget: () => null,
    getPreviewScope: () => scope,
    hasImportedAsset: task => catalog.has(task.resultId ?? task.assetId),
    onPreviewChange() {}
  });
  const visible = () => Array.from(intake.previewItems(), item => item.name);
  return {
    catalog, visible,
    async load(tasks, { collectionIds, removed } = {}) {
      response = { ok: true, inlineRevision: ++revision, tasks, removed };
      const next = { ids: ['library'], collectionIds };
      if (JSON.stringify(scope) === JSON.stringify(next)) change(['library']);
      else { scope = next; visible(); }
      await new Promise(resolve => setImmediate(resolve));
      return visible();
    }
  };
}

function row(id, status, extra) {
  return { targetId: 'library', id, name: id + '.jpg', status, ...extra };
}

test('all assets and collection views never reconstruct cards from completed import history', async () => {
  const ui = gallery();
  const history = [
    ...Array.from({ length: 100 }, (_, i) => row('past-' + i, 'done', { resultId: null })),
    row('deleted', 'done', { resultId: 'removed' }),
    row('blank', 'done', { resultId: ' ', collectionId: 'photos' }),
    row('missing', 'done'), row('failed', 'failed'), row('legacy', undefined, { resultId: 'old' })
  ];
  assert.deepEqual(await ui.load(history), []);
  assert.deepEqual(await ui.load(history, { collectionIds: ['photos'] }), []);
  assert.deepEqual(await ui.load(history), []);
});

test('active imports hand off to the catalog and invalid completions clear even on deltas', async () => {
  const ui = gallery();
  assert.deepEqual(await ui.load([row('a', 'pending'), row('b', 'running'), row('c'), row('d')]),
    ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
  assert.deepEqual(await ui.load([
    row('a', 'done', { resultId: 'new' }), row('b', 'done', { resultId: null }), row('c', 'failed')
  ], { removed: ['d'] }), ['a.jpg']);
  ui.catalog.add('new');
  assert.deepEqual(ui.visible(), []);
  ui.catalog.clear();
  assert.deepEqual(await ui.load([row('a', 'done', { resultId: 'new' })]), []);
});
