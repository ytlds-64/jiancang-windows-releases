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
