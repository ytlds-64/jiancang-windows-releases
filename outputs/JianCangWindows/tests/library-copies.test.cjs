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

test('a contradictory digest or byte count must not collapse originals', () => {
  const a = asset('a', { byteCount: 63 });
  for (const props of [
    { sha256: 'f'.repeat(64) }, { sha256: hash, sourceAssetId: undefined },
    { byteCount: 64 }, { byteCount: undefined },
  ]) {
    assert.equal(create([a, asset('b', { byteCount: 63, ...props })], libraries, plan), null);
  }
});

test('several physical records in one library stay independent until another library matches', () => {
  const a = asset('a', { originalHealth: 'verified' });
  const locals = ['x', 'y'].map(id => asset('b', {
    sourceKind: 'local', sha256: hash.toUpperCase(), id: 'b:' + id, sourceAssetId: id,
  }));
  assert.equal(create(locals, libraries, plan), null);
  for (const rows of [[...locals, a], [a, ...locals], [locals[0], a, locals[1]]]) {
    const index = create(rows, libraries, plan);
    const aliases = new Map();
    const first = index.counter();
    assert.deepEqual(index.project(rows, { aliases, matches: r => r.id === 'b:y' }), [a]);
    assert.equal(aliases.size, 3);
    assert.equal(rows.filter(row => index.shared(row) && first(row, 'copies')).length, 1);
    assert.deepEqual(new Set(index.locations(a).map(x => x.id)), new Set(rows.map(r => r.id)));
    assert.deepEqual(index.project(rows, { selected: new Set(['b:x']) }), [locals[0]]);
    const excluded = new Set(['b:y']);
    assert.equal(index.shared(a, excluded), true);
    assert.equal(index.shared(locals[1], excluded), false);
    aliases.clear();
    index.project([a, locals[0]], { aliases, excluded });
    assert.equal(aliases.size, 2);
    assert.equal(index.shared(locals[0], new Set([a.id])), false);
  }
});

test('cached locations distinguish an offline share from a cloud placeholder and missing originals', () => {
  const a = asset('a', { available: false, originalHealth: 'cloud' });
  const b = asset('b', { available: false, originalHealth: 'missing' });
  const offline = [libraries[0], { ...libraries[1], status: 'unavailable' }];
  assert.deepEqual(create([a,b], offline, plan).locations(b).map(l => l.status), ['离线','仅在云端']);
  assert.deepEqual(create([a,b], libraries, plan).locations(a).map(l => l.status), ['仅在云端','原件不可用']);
});
