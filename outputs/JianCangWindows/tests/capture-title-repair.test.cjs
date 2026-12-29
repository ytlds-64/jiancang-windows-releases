'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../ui/local-organize.js'), 'utf8');
const repair = Function('window', src.slice(src.indexOf('  function captureTitleRepairs('), src.indexOf('  const renamePresetsKey')) +
  '; return captureTitleRepairs;')({ jianCangPostKey: require('../ui/photo-stacks.js').postKey });
const image = { sourceLibraryId: 'A', sourceKind: 'local', kind: 'image', sourceURL: 'https://www.douyin.com/follow',
  name: 'oERiniBWeAEpRIAexyiEbaCALAMWX3Aum1vqTA~tplv-dy-aweme-images-v2_1920_1440_q75' };
const post = { ...image, sourceURL: 'https://www.douyin.com/note/77123456789',
  postPosition: { key: 'dy/77123456789', index: 2 } };
const peer = { ...post, name: '短发日记-01', postPosition: { ...post.postPosition, index: 1 } };
test('Feed URL cannot identify siblings. Use own caption only.', () => {
  assert.deepEqual([...repair([image, { ...image, note: '你居然在后退吗 那我先跑路了。#短发' }])],
    [[1, '你居然在后退吗 那我先跑路了。']]);
});
test('Same post and library, ordered title, no conflicting sources', () => {
  assert.deepEqual([...repair([post, peer])], [[0, '短发日记-02']]);
  for (const change of [{ sourceLibraryId: 'B' }, { sourceURL: 'https://www.douyin.com/note/77123456788' },
    { name: '手动改名' }, { postPosition: null }]) {
    assert.equal(repair([post, { ...peer, ...change }]).size, 0);
  }
  assert.equal(repair([post, peer, { ...peer, name: '另一个标题-01' }]).size, 0);
});
test('Skip hand labels, spoof sites, unsupported libraries, generic or URL notes', () => {
  const record = { ...post, note: '美好的生活' };
  for (const change of [{ name: '我的作品' }, { sourceKind: 'eagle' }, { kind: 'video' },
    { sourceURL: 'https://www.douyin.com.example.org/note/77123456789', postPosition: null },
    { note: '抖音' }, { note: 'https://www.douyin.com/' }]) {
    assert.equal(repair([{ ...record, ...change }]).size, 0);
  }
});
test('XHS post title, invalid filename characters', () => {
  const xhs = { ...image, sourceKind: 'jiancang', sourceURL: 'https://www.xiaohongshu.com/explore/abc1234',
    name: '1040g00abcdef1234567890123456', note: '晴天/我的日记 #蓝天' };
  assert.deepEqual([...repair([xhs])], [[0, '晴天_我的日记']]);
});
test('Douyin emoji captions retain the feed ordinal and cannot leak across slideshows', () => {
  const row = {...image, sourceURL:'https://www.douyin.com/?recommend=1', name:'抖音图文-07', note:'🍃☀️🐈'};
  const other = {...row, name:'抖音图文-08', note:''};
  assert.deepEqual([...repair([row, other])], [[0,'🍃☀️🐈-07']]);
  assert.deepEqual([...repair([{...post, name:'抖音图文-02'}, {...peer, name:'👩‍🎨-01'}])], [[0,'👩‍🎨-02']]);
  for (const diff of [{name:'手动命名-07'}, {sourceURL:'https://douyin.com.example.com/?recommend=1'},
    {note:'️'}, {note:'...'}, {note:'随手写下的备注'}, {note:'抖音图文-07'}]) {
    assert.equal(repair([{...row,...diff}]).size, 0);
  }
});
