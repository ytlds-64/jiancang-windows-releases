'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MAX_AI_TAGS, suggestTagGroups, prepareTagReview } = require('../tag-similarity.cjs');

test('three or more synonyms form one group without erasing the garment style or colour', () => {
  const tags = ['白裙子', '白裙', '白色裙子', '白色的裙子', '白色连衣裙', '白色连身裙',
    '白长裙', '白短裙', '白色百褶裙', '蓝色裙子', '淡蓝裙子', '蓝裙', '蓝裙子'];
  const groups = suggestTagGroups(tags);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].target, '白裙');
  assert.deepEqual(new Set(groups[0].tags), new Set(tags.slice(0, 4)));
  assert.deepEqual(new Set(groups[1].tags), new Set(['白色连衣裙', '白色连身裙']));
  assert.deepEqual(new Set(groups[2].tags), new Set(['蓝色裙子', '蓝裙', '蓝裙子']));
  assert.ok(groups.every(group => group.source === 'local' && group.target === group.tags[0]));
});

test('local groups prefer existing high-usage tags, keep the input intact and reuse photographic aliases', () => {
  const tags = Object.freeze(['黑发', '黑色头发', '黑色的头发', '黑长发', '唱片行', '唱片店', '暖色', '暖色调', '暖调']
    .map((name, i) => Object.freeze({ name, count: i === 1 ? 21 : i + 1 })));
  const groups = suggestTagGroups(tags);
  assert.deepEqual(groups.map(group => group.target), ['黑色头发', '唱片店', '暖调']);
  assert.deepEqual(groups[0].tags, ['黑色头发', '黑色的头发', '黑发']);
  assert.deepEqual(groups[1].tags, ['唱片店', '唱片行']);
  assert.equal(groups[2].tags.length, 3);
});

test('whole-word matching avoids fuzzy near-spellings, conflicting modifiers and redundant tag keys', () => {
  const names = ['柏林', '吉林', '黑猫', '白猫', '深蓝裙', '蓝裙', '白色短裙', '白色连衣裙',
    '短发', '长发', '黑发', '黑长发', '沙发', '发', '正面', '背面', '高调', '低调', '蓝', '蓝色',
    '唱片机', '唱片行', '唱片行老板', '花店', '花行', 'A组', 'B组', 'Ａ组', 'a组', '白裙' + '\n', '白裙子'];
  assert.deepEqual(suggestTagGroups(names), []);
  assert.deepEqual(suggestTagGroups(['白Ｔ恤', '白色T恤衫'])[0].tags, ['白Ｔ恤', '白色T恤衫']);
});

test('large tag lists retain all aliases even when the terms are far apart', () => {
  const names = Array.from({ length: 20_000 }, (_, i) => '摄影师' + i);
  const groups = suggestTagGroups(['唱片店', ...names, '唱片行', '唱片商店']);
  assert.deepEqual(groups.map(group => group.tags), [['唱片店', '唱片行', '唱片商店']]);
});

test('AI review is bounded and rejects invented names and overlapping groups', () => {
  assert.throws(() => prepareTagReview(['A', 'ａ']), /重复/);
  assert.throws(() => prepareTagReview(['正常', '含换行\n']), /无效/);
  assert.throws(() => prepareTagReview(Array(MAX_AI_TAGS + 1)), /160/);
  const review = prepareTagReview(['单反机', '单反相机', '白裙子', '白裙', '白色裙子', '雨伞', '折叠伞']);
  assert.deepEqual(review.existingGroups, [['白裙', '白裙子', '白色裙子']]);
  for (const groups of [null, [1, 2], [['单反机']], [['单反机', '新词']],
    [['单反机', '单反机']], [['单反机', '单反相机'], ['单反机', '雨伞']]]) {
    assert.throws(() => review.resolve({ groups }), /标签分组无效/);
  }
  assert.deepEqual(review.resolve({ groups: [] }), []);
});

test('AI can prefer a less frequent original but cannot split or contaminate existing groups', () => {
  const tags = ['白裙', '白裙子', '白色裙子', '白色连衣裙', '橱窗', '展示橱窗'].map(
    (name, i) => ({ name, count: 10 - i }));
  const input = Object.freeze(tags);
  const review = prepareTagReview(input);
  assert.deepEqual(review.names, tags.map(item => item.name));
  const groups = [['白色裙子', '白裙子', '白裙'], ['展示橱窗', '橱窗']];
  const chosen = review.resolve({ groups });
  assert.deepEqual(chosen.map(group => group.target), ['白色裙子', '展示橱窗']);
  assert.deepEqual(chosen.map(group => group.tags), groups);
  for (const attempt of [['白裙', '白裙子'], ['白色连衣裙', '白色裙子'], ['白裙', '白色裙子', '白裙子', '白色连衣裙']]) {
    assert.deepEqual(review.resolve({ groups: [attempt] }), []);
  }
  assert.deepEqual(suggestTagGroups(input)[0].tags, ['白裙', '白裙子', '白色裙子']);
});

test('known differences override AI guesses, and labels and reasons never come from model text', () => {
  const groups = [['红头发', '黑头发'], ['白裙子', '白色连衣裙'], ['高调摄影', '低调摄影'],
    ['左视图', '右视图'], ['青岛市', '上海市'], ['A组', 'B组'], ['档案1', '档案2'], ['胶卷', '胶片卷']];
  const review = prepareTagReview(groups.flat());
  const result = review.resolve({ groups, target: '新名字', reason: '未经审核的模型原话' });
  assert.equal(result.length, 1);
  assert.equal(result[0].source, 'ai');
  assert.equal(result[0].target, '胶卷');
  assert.deepEqual(result[0].tags, ['胶卷', '胶片卷']);
  assert.doesNotMatch(result[0].reason, /模型原话/);
});

test('AI batching preserves known families across a large vocabulary and limits each request', () => {
  const { batchesFor } = require('../ui/tag-cleanup.js');
  const family = ['白裙', '白色裙子', '白裙子'];
  for (const size of [3, 159, 160, 161, 162, 318, 319, 320, 321, 12000]) {
    const tags = Array.from({ length: size }, (_, i) => ({ name: family[i] || '主题' + i, count: 1 }));
    const groups = suggestTagGroups(tags);
    const batches = batchesFor({ tags, groups, aiLimit: MAX_AI_TAGS });
    assert.ok(batches.every(batch => batch.length >= 2 && batch.length <= MAX_AI_TAGS));
    assert.equal(new Set(batches.flat().map(tag => tag.name)).size, size);
    assert.equal(batches.flat().length, size);
    assert.ok(batches.some(batch => family.every(name => batch.some(tag => tag.name === name))));
  }
});
