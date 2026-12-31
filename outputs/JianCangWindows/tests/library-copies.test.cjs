'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { create, contentHash } = require('../ui/library-copies.js');

const hash = 'a'.repeat(64);
const libraries = [
  { id: 'a', libraryId: 'cloud', root: 'C:/iCloudDrive/Art', name: '艺术' },
  { id: 'b', libraryId: 'archive', root: 'N:/Art', name: '艺术' },
];
const plan = { sourceId: 'cloud', targetId: 'archive' };
function asset(sourceLibraryId, props = {}) {
  return Object.freeze({ sourceLibraryId, sourceName: '艺术', sourceKind: 'jiancang', sourceAssetId: hash,
    name: '同名.jpg', id: sourceLibraryId + ':' + hash, available: true, ...props });
}

test('only established full content digests identify equivalent files', () => {
  for (const props of [{ sourceKind: 'local' }, { sourceKind: 'eagle' }, { sourceAssetId: hash.slice(1) },
    { sourceAssetId: undefined }, { sourceAssetId: 'x'.repeat(64) }, { sha256: '' }, { trashed: true },
    { originalHealth: 'mismatch' }, { kind: 'link' }, { importing: true }]) {
    assert.equal(contentHash(asset('b', props)), undefined);
    assert.equal(create([asset('a'), asset('b', props)], libraries, plan), null);
  }
  assert.equal(contentHash(asset('b', { sourceKind: 'local', sha256: hash.toUpperCase() })), hash);
  assert.equal(create([asset('a'), asset('b', { sourceAssetId: 'b'.repeat(64) })], libraries, plan), null);
  assert.equal(create([asset('a'), asset('a')], libraries, plan), null);
});

test('uses available verified NAS regardless of order and preserves both file identities', () => {
  const a = asset('a', { originalHealth: 'verified' });
  const b = asset('b', { originalHealth: 'verified' });
  for (const rows of [[a,b], [b,a]]) {
    const copies = create(rows, libraries, plan);
    const aliases = new Map();
    assert.deepEqual(copies.project(rows, { aliases }), [b]);
    assert.equal(aliases.get(a.id), b.id);
    assert.deepEqual(copies.locations(b).map(x => x.label), ['NAS','iCloud']);
    assert.deepEqual(copies.project(rows, { selected: new Set([a.id]) }), [a]);
    assert.equal(rows.length, 2);
  }
});

test('skips an unavailable NAS or cloud placeholder and accepts a search hit at either location', () => {
  const a = asset('a', { available: false, originalHealth: 'cloud', tags: ['云端关键词'] });
  const b = asset('b', { originalHealth: 'verified', tags: [] });
  const index = create([a,b], libraries, plan);
  assert.deepEqual(index.project([a,b], { matches: row => row.tags.includes('云端关键词') }), [b]);
  assert.deepEqual(index.project([a,b], { matches: () => false }), []);
  assert.deepEqual(index.project([a]), [a]);
  for (const props of [{ available: false }, { originalHealth: 'cloud' }, { originalHealth: 'missing' }]) {
    const rows = [asset('a'), asset('b', props)];
    assert.deepEqual(create(rows, libraries, plan).project(rows), [rows[0]]);
  }
});

test('independent section counts use union membership and keep unrelated items', () => {
  const a = asset('a', { favorite: false });
  const b = asset('b', { favorite: true });
  const extra = asset('a', { id: 'extra', sourceAssetId: undefined });
  const rows = [a,b,extra];
  const index = create(rows, libraries);
  const first = index.counter();
  assert.deepEqual(rows.filter(row => first(row, 'all')), [a,extra]);
  assert.deepEqual(rows.filter(row => row.favorite && first(row, 'favorites')), [b]);
  assert.deepEqual(index.project(rows), [b,extra]);
});
