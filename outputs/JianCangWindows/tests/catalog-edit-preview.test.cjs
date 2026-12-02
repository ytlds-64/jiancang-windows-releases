'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const code = readFileSync(path.join(__dirname, '../ui/catalog-edit-preview.js'), 'utf8');

function fixture() {
  const window = {};
  runInNewContext(code, { window });
  const outcomes = [];
  const edits = window.createJianCangCatalogEdits((write, accepted, message) => outcomes.push({ accepted, message }));
  const snapshot = (revision, { pending = 0, parentId = 'old', targetParent = null, assets } = {}) => ({
    libraries: [{ id: 'connection', libraryId: 'identity', kind: 'jiancang', status: 'available', writeStatus: { pending } }],
    catalogs: [{ libraryId: 'connection', revision, library: {
      libraryId: 'identity',
      collections: [{ id: 'old', parentId: null }, { id: 'new', parentId: targetParent }, { id: 'item', parentId }],
      assets: assets ?? [{ id: 'asset', favorite: false, rating: 0, tags: ['OLD'], collectionIds: ['old'] }],
    } }],
  });
  const project = state => edits.project('connection', state.catalogs[0].library);
  const parent = state => project(state).collections.find(item => item.id === 'item').parentId;
  const move = state => edits.prepare('connection', { action: 'editCollection', id: 'item', parentId: 'new' }, state);
  const update = (state, command) => edits.prepare('connection', { ...command, action: 'edit', ids: ['asset'] }, state);
  return { edits, outcomes, project, parent, snapshot, move, update };
}

test('collection moves display before the write and survive stale catalog reads', () => {
  const { edits, outcomes, parent, snapshot, move } = fixture();
  const original = snapshot('first');
  const operation = move(original);
  assert.equal(parent(original), 'new');
  assert.equal(original.catalogs[0].library.collections[2].parentId, 'old');
  assert.equal(edits.reconcile(snapshot('while-running')), false);
  assert.equal(parent(snapshot('while-running')), 'new');
  const updated = snapshot('committed', { parentId: 'new' });
  assert.equal(edits.acknowledge(operation, { ok: true, state: updated }, original), false);
  assert.equal(parent(original), 'new');
  assert.deepEqual(outcomes, []);
  assert.equal(edits.reconcile(updated), true);
  assert.deepEqual(outcomes, [{ accepted: true, message: undefined }]);
  assert.equal(parent(updated), 'new');
});

test('queued moves persist in the interface until checked and conflicts use the current parent', () => {
  const { edits, outcomes, parent, snapshot, move } = fixture();
  const original = snapshot('first');
  const operation = move(original);
  const queued = snapshot('queued', { pending: 1 });
  assert.equal(edits.acknowledge(operation, { ok: true, pending: 1, state: queued }, queued), false);
  assert.equal(parent(queued), 'new');
  const newer = snapshot('conflict', { parentId: null });
  assert.equal(edits.reconcile(newer), true);
  assert.equal(parent(newer), null);
  assert.equal(outcomes[0].accepted, false);
  assert.match(outcomes[0].message, /已有变化/);
});

test('rejected moves use the latest canonical tree and avoid a cycle while saving', () => {
  const { edits, outcomes, parent, snapshot, move } = fixture();
  const original = snapshot('first');
  const operation = move(original);
  const cycle = snapshot('remote-edit', { targetParent: 'item' });
  assert.equal(parent(cycle), 'old');
  const changed = snapshot('remote-edit-2', { parentId: null });
  assert.equal(parent(changed), 'new');
  assert.equal(edits.acknowledge(operation, { ok: false }, changed), true);
  assert.equal(parent(changed), null);
  assert.deepEqual(outcomes, [{ accepted: false, message: undefined }]);
});

test('membership and metadata previews compose and failed fields return to the refreshed value', () => {
  const { edits, project, snapshot, update } = fixture();
  const original = snapshot('first');
  const membership = update(original, { removeCollectionIds: ['old'], addCollectionIds: ['new'] });
  const metadata = update(original, { favorite: true, rating: 4, removeTags: ['old'], addTags: ['New'] });
  const asset = state => JSON.parse(JSON.stringify(project(state).assets[0]));
  assert.deepEqual(asset(original), { id: 'asset', favorite: true, rating: 4, tags: ['New'], collectionIds: ['new'] });
  const changed = snapshot('remote-edit', { assets: [{ id: 'asset', favorite: false, rating: 2, tags: ['Old'], collectionIds: ['old', 'other'] }] });
  assert.deepEqual(asset(changed).collectionIds, ['other', 'new']);
  edits.acknowledge(metadata, { ok: false }, changed);
  assert.deepEqual(asset(changed), { id: 'asset', favorite: false, rating: 2, tags: ['Old'], collectionIds: ['other', 'new'] });
  edits.acknowledge(membership, { ok: false }, changed);
  assert.deepEqual(asset(changed).collectionIds, ['old', 'other']);
});

test('consecutive relative edits accept the same asset with fields saved by an earlier edit', () => {
  const { edits, outcomes, project, snapshot, update } = fixture();
  const original = snapshot('first');
  const first = update(original, { addCollectionIds: ['new'], addTags: ['First'] });
  const second = update(original, { addCollectionIds: ['other'], removeCollectionIds: ['old'], addTags: ['Second'] });
  const afterFirst = snapshot('after-first', { assets: [{ id: 'asset', tags: ['OLD', 'First'], collectionIds: ['old', 'new'] }] });
  const afterSecond = snapshot('after-second', { assets: [{ id: 'asset', tags: ['OLD', 'First', 'Second'], collectionIds: ['new', 'other'] }] });
  assert.equal(edits.acknowledge(second, { ok: true, state: afterSecond }, original), false);
  assert.equal(edits.reconcile(afterFirst), false);
  assert.equal(edits.acknowledge(first, { ok: true, state: afterFirst }, afterFirst), true);
  assert.deepEqual(outcomes, [{ accepted: true, message: undefined }]);
  assert.equal(JSON.stringify(project(afterFirst).assets[0].collectionIds), '["new","other"]');
  assert.equal(edits.reconcile(afterSecond), true);
  assert.deepEqual(outcomes, [{ accepted: true, message: undefined }, { accepted: true, message: undefined }]);
});

test('a later remove supersedes an earlier addition even when its catalog arrives first', () => {
  const { edits, outcomes, project, snapshot, update } = fixture();
  const original = snapshot('first');
  const add = update(original, { addCollectionIds: ['new'] });
  const remove = update(original, { removeCollectionIds: ['new'] });
  const added = snapshot('added', { assets: [{ id: 'asset', tags: ['OLD'], collectionIds: ['old', 'new'] }] });
  const removed = snapshot('removed');
  assert.equal(edits.acknowledge(remove, { ok: true, state: removed }, removed), false);
  assert.equal(JSON.stringify(project(removed).assets[0].collectionIds), '["old"]');
  assert.equal(edits.acknowledge(add, { ok: true, state: added }, removed), true);
  assert.deepEqual(outcomes, [{ accepted: true, message: undefined }, { accepted: true, message: undefined }]);
  assert.equal(JSON.stringify(project(removed).assets[0].collectionIds), '["old"]');
});
