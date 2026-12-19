'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const smart = require('../ui/smart-curation.js');

test('merge proposals use existing tags only, prefer frequent aliases, and do not rewrite tags', () => {
  const tags = [{ name: '暖调', count: 9 }, { name: '暖色调', count: 2 }, { name: '高调', count: 1 }];
  assert.deepEqual([...smart.merges(tags)], [['暖色调', '暖调']]);
  assert.equal(tags[1].name, '暖色调');
});

test('photo conditions combine all four dimensions and reject unknown fields', () => {
  const filters = { 构图: '中心构图', 景别: '中景', 光线: '柔光', 氛围: '温暖' };
  assert.deepEqual(smart.normalize({ ...filters, injected: false }), filters);
  assert.deepEqual(smart.normalize({ 光线: '虚构' }), {});
  const asset = { name: '居中构图', tags: ['中景', '暖色调'], note: '柔和的光' };
  assert.equal(smart.matches(asset, filters), true);
  assert.equal(smart.matches({ ...asset, note: '硬光' }, filters), false);
});

test('recommendations use alias evidence within same library, excluding trash and read-only targets', () => {
  const asset = { id: 'file', tags: ['暖色调'], sourceLibraryId: 'a', collectionIds: [] };
  const items = [asset,
    { ...asset, id: 'b', collectionIds: ['b:c'] }, { ...asset, id: 'b2', collectionIds: ['b:c'] },
    { ...asset, id: 'deleted', trashed: true, collectionIds: ['a:d'] },
    { ...asset, id: 'readonly' }, { ...asset, id: 'match', collectionIds: ['a:c'], tags: ['暖调'] }];
  const results = smart.recommendations(items, [{ id: 'a:c' }, { id: 'b:c' }, { id: 'a:d' }], one => one.id !== 'readonly');
  assert.equal(results.length, 1);
  assert.equal(results[0].collection.id, 'a:c');
  assert.deepEqual(results[0].evidence, ['暖色调']);
  assert.deepEqual(asset.collectionIds, []);
});

test('similar import notices compare valid hashes, never comparing an item with itself', () => {
  const row = { assetId: 'a', registrationId: 'lib', aspect: 1, visualHash: 'e102abcd12233445', colors: [[32, 40, 20]] };
  const incoming = new Set([row]);
  const other = { ...row, assetId: 'b', visualHash: 'e102abcd12233446' };
  assert.equal(smart.hasSimilar(incoming, [row]), false);
  assert.equal(smart.hasSimilar(incoming, [row, other]), true);
  assert.equal(smart.hasSimilar(incoming, [row, { ...other, registrationId: 'other' }]), false);
  assert.equal(smart.hasSimilar(incoming, [row, { ...other, aspect: 3 }]), false);
  assert.equal(smart.hasSimilar(incoming, [row, { ...other, colors: [[255, 0, 0]] }]), false);
  assert.equal(smart.hasSimilar(incoming, [row, { ...other, visualHash: '0' }]), false);
});

const file = (id, tags, collectionIds = [], extras = {}) => ({ id, tags, sourceLibraryId: 'a', collectionIds, ...extras });
const folders = [{ id: 'a:flowers' }, { id: 'a:people' }, { id: 'b:other' }];
const writable = () => true;

test('matches untagged names and notes against local examples and suggests only repeated tags', () => {
  const samples = [
    file('one', ['人像', '复古风', '复古', '低调'], ['a:people', 'a:people']),
    file('two', ['人像', '复古风'], ['a:people']),
    file('gone', ['人像', '低调'], ['a:people'], { trashed: true }),
    file('target', [], [], { note: '窗边人像参考' }),
  ];
  const rows = smart.recommendations(samples, folders, writable);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].samples, 2);
  assert.deepEqual(rows[0].evidence, ['人像']);
  assert.deepEqual(rows[0].suggestions, [{ name: '人像', count: 2 }, { name: '复古风', count: 2 }]);
  assert.deepEqual(samples.at(-1).tags, []);
});

test('does not guess tied folders and prefers specific evidence to raw folder size', () => {
  const samples = [file('t', ['暖调']),
    file('a', ['暖色'], ['a:flowers']), file('b', ['暖色'], ['a:flowers']),
    file('c', ['暖色调'], ['a:people']), file('d', ['暖调'], ['a:people'])];
  assert.deepEqual(smart.recommendations(samples, folders, writable), []);
  samples.push(file('e', ['逆光'], ['a:people']), file('f', ['自然光'], ['a:people']));
  const [row] = smart.recommendations(samples, folders, writable);
  assert.equal(row.collection.id, 'a:flowers');
  assert.deepEqual(row.suggestions, []);
});

test('only offers tags for filed items without tags, excludes trash, preserves library boundaries', () => {
  const samples = [file('a', ['人像', '暖调'], ['a:people']), file('b', ['人像'], ['a:people']),
    file('c', ['暖调'], ['a:people'], { trashed: true }),
    file('done', [], ['a:people']), file('empty', []),
    file('foreign', [], ['a:people'], { sourceLibraryId: 'b' }),
    file('deleted', [], ['a:people'], { trashed: true }), file('read-only', [], ['a:people'])];
  const rows = smart.recommendations(samples, folders, a => a.id !== 'read-only', 100, true);
  assert.deepEqual(rows.map(row => row.asset.id), ['done']);
  assert.equal(rows[0].samples, 2);
  assert.deepEqual(rows[0].suggestions, [{ name: '人像', count: 2 }]);
});

test('cannot learn from another library or match short Latin tags inside larger words', () => {
  const samples = [file('q', ['ART'], ['a:flowers']), file('t', ['剪辑'], ['b:other'], { sourceLibraryId: 'b' }),
    file('yes', [], [], { name: 'Art Gallery' }), file('no', [], [], { name: 'Party 剪辑' })];
  assert.deepEqual(smart.recommendations(samples, folders, writable).map(row => row.asset.id), ['yes']);
});

test('ten thousand inputs only return the newest one hundred matches, and never mutate the input order', () => {
  const samples = Array.from({ length: 10000 }, (_, n) => file('id-' + n, ['人像'],
    n < 5000 ? ['a:people'] : [], { importedAt: String(n).padStart(5, '0') }));
  const rows = smart.recommendations(samples, folders, writable);
  assert.equal(rows.length, 100);
  assert.equal(rows[0].asset.id, 'id-9999');
  assert.equal(rows.at(-1).asset.id, 'id-9900');
  assert.equal(samples[0].id, 'id-0');
});

test('falls back to metadata only for unmatched tags, without breaking ties or overriding tag hits', () => {
  const rows = smart.recommendations([
    file('one', ['人像', '暖调'], ['a:people']), file('two', ['花束', '暖色调'], ['a:flowers']),
    file('fallback', ['待整理'], [], { note: '人像参考' }),
    file('tagged', ['花束'], [], { name: '人像参考' }),
    file('ambiguous', ['暖色'], [], { note: '人像参考' }),
  ], folders, writable);
  assert.deepEqual(rows.map(r => [r.asset.id, r.collection.id, r.evidenceSource, r.evidence]), [
    ['fallback', 'a:people', 'metadata', ['人像']], ['tagged', 'a:flowers', 'tags', ['花束']],
  ]);
});

test('tag completion uses stronger evidence across memberships regardless of their order', () => {
  const rows = smart.recommendations([
    file('one', ['人像'], ['a:people']), file('two', ['人像'], ['a:people']),
    file('three', ['花束'], ['a:flowers']), file('four', ['花束'], ['a:flowers']), file('five', ['红色'], ['a:flowers']),
    file('left', [], ['a:flowers', 'a:people']), file('right', [], ['a:people', 'a:flowers']),
  ], folders, writable, 100, true);
  assert.deepEqual(rows.map(r => r.suggestions[0].name), ['人像', '人像']);
});
