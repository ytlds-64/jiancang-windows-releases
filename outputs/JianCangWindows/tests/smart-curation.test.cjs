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

test('hybrid ranks local evidence, visual features, hierarchy and corrections only within the active library', () => {
  const asset = { sourceLibraryId: 'a', id: 'a:1', kind: 'image', tags: ['已有'], collectionIds: [] };
  const sample = { ...asset, id: 'a:2', tags: ['已有', '海浪'], collectionIds: ['a:one'] };
  const other = { ...sample, id: 'b:3', sourceLibraryId: 'b', collectionIds: ['b:one'] };
  const folders = [{ id: 'a:one', name: '海边' }, { id: 'a:two', name: '海浪' },
    { id: 'a:three', name: '旅行' }, { id: 'b:one', name: '海边' }];
  const config = { library: 'a', mode: 'hybrid', collections: folders, assets: [asset, sample, other],
    canFile: () => true, pathFor: folder => '摄影 / ' + folder.name };
  assert.equal(smart.assisted(config)[0].collection.id, 'a:one');
  assert.equal(smart.assisted({ ...config, mode: 'ai' })[0].collection, undefined);
  const features = new Map([[asset.id, { topic: '海岸', tags: ['海浪', '摄影', '已有'], reason: '潮水涌向沙地' }]]);
  const [row] = smart.assisted({ ...config, features });
  assert.match(row.reason, /潮水涌向沙地/);
  assert.ok(row.candidates.some(option => [...option.reasons].some(reason => reason.includes('路径'))));
  assert.ok(row.candidates.some(option => [...option.reasons].some(reason => reason.includes('集合内 1 项'))));
  assert.ok(!row.suggestions.some(tag => tag.name === '已有'));
  const correction = { library: 'a', id: asset.id, accepted: folders[2], declined: row.collection,
    terms: ['海浪', '海岸'], tags: ['海风'] };
  const [adjusted] = smart.assisted({ ...config, features, history: [correction] });
  assert.equal(adjusted.collection.id, 'a:three');
  assert.equal(adjusted.suggestions[0].name, '海风');
  assert.ok(!adjusted.candidates.some(c => c.collection === row.collection));
  assert.equal(smart.assisted({ ...config, features, history: [{ ...correction, library: 'b' }] })[0].collection.id,
    row.collection.id);
  const accepted = { ...correction, declined: null, terms: ['海浪', '海岸', '摄影', '已有'] };
  assert.ok(smart.assisted({ ...config, features, history: [accepted] })[0].candidates.some(c => c.collection.id === 'a:three'));
  assert.equal(smart.assisted({ ...config, mode: 'rules', features, history: [correction] })[0].collection.id, 'a:one');
});

test('topics propose a new folder only for repeated subjects and avoid duplicate roots, trash and unrelated libraries', () => {
  const image = { sourceLibraryId: 'a', kind: 'image', tags: [], collectionIds: [] };
  const assets = [{ ...image, id: 'a:1' }, { ...image, id: 'a:2' }, { ...image, id: 'a:3', trashed: true },
    { ...image, id: 'b:1', sourceLibraryId: 'b' }];
  const features = new Map(assets.map(asset => [asset.id, { topic: '海岸日落', tags: ['橙色'], reason: '海面日落' }]));
  const config = { library: 'a', assets, features, collections: [], pathFor: c => c.name, canFile: () => true, mode: 'ai' };
  const pending = smart.assisted(config);
  assert.equal(pending.length, 2);
  assert.deepEqual(pending[0].collection, { id: 'theme:海岸日落', create: true, name: '海岸日落', count: 2 });
  assert.equal(smart.assisted({ ...config, assets: assets.slice(1) })[0].collection, undefined);
  assert.equal(smart.assisted({ ...config, collections: [{ id: 'a:c', name: '海岸日落' }] })[0].collection.id, 'a:c');
  const history = [{ id: 'a:1', library: 'a', terms: ['海岸日落'], declined: { name: '海岸日落' }, rejectedTags: ['橙色'] }];
  const [declined] = smart.assisted({ ...config, history });
  assert.equal(declined.collection, undefined);
  assert.equal(declined.suggestions.length, 0);
});

test('grouped analysis uses one eligible post image and never copies descriptions or leaks across libraries', () => {
  const { postKey } = require('../ui/photo-stacks.js');
  const original = { kind: 'image', sourceURL: 'https://www.xiaohongshu.com/explore/abcdef', name: '小红书-abcdef-1' };
  const first = file('a:1', [], [], original);
  const second = file('a:2', [], [], { ...original, name: '小红书-abcdef-2',
    sourceURL: 'https://www.xiaohongshu.com/discovery/item/abcdef?from=share' });
  const separate = file('b:3', [], [], { ...original, sourceLibraryId: 'b' });
  const unrelated = file('a:4', [], [], { ...original, sourceURL: 'https://www.xiaohongshu.com/user/profile/abcdef' });
  const assets = [second, first, separate, unrelated];
  assert.deepEqual(smart.analysisTargets(assets, new Map(), postKey), [first, separate, unrelated]);
  assert.deepEqual(smart.analysisTargets([second], new Map(), postKey), [second]);
  const features = new Map([[first.id, { topic: '室内', tags: ['人像'], reason: '私人标题' }]]);
  assert.deepEqual(smart.analysisTargets([second], features, postKey, assets), []);
  assert.deepEqual(smart.analysisTargets(assets, features), [second, separate, unrelated]);
  const config = { library: 'a', collections: [{ id: 'a:p', name: '人像' }], canFile: writable, pathFor: c => c.name,
    assets, features, postKey, mode: 'ai' };
  const rows = smart.assisted(config);
  const peer = rows.find(r => r.asset === second);
  assert.match(peer.reason, /同帖参考/);
  assert.doesNotMatch(peer.reason, /私人标题/);
  assert.equal(peer.collection.id, 'a:p');
  assert.equal(features.size, 1);
  assert.equal(rows.find(r => r.asset === unrelated).collection, undefined);
  assert.equal(rows.find(r => r.asset === separate), undefined);
});

test('collection rules apply to aliases, require all words, honor exclusions, and remember individual declines', () => {
  assert.throws(() => smart.parseRule({ required: '暖调', excluded: '暖色调' }));
  assert.equal(smart.parseRule({ tags: '、 ' }), null);
  const rule = smart.parseRule({ required: '室内、 人像,肖像', excluded: '夜景', tags: '写真，暖调' });
  assert.deepEqual(rule.required, ['室内', '人像']);
  const yes = file('a:y', ['暖色'], [], { kind: 'image' });
  const no = file('a:n', [], [], { kind: 'image' });
  const night = file('a:t', [], [], { kind: 'image' });
  const config = { library: 'a', assets: [yes, no, night], collectionRules: new Map([['a:two', rule]]),
    collections: [{ id: 'a:two', name: '作品' }, { id: 'a:one', name: '室内' }], pathFor: c => c.name, canFile: writable,
    features: new Map([[yes.id, { tags: ['肖像', '暖色调'], reason: '室内俯拍，居中构图' }],
      [no.id, { tags: ['室内'] }], [night.id, { tags: ['室内', '人像'], reason: '夜景' }]]) };
  const rows = smart.assisted(config);
  const winner = rows.find(r => r.asset === yes);
  assert.equal(winner.collection.id, 'a:two');
  assert.match(winner.reason, /集合规则/);
  assert.ok(winner.suggestions.some(t => t.name === '写真'));
  assert.ok(winner.suggestions.some(t => t.name === '俯拍'));
  assert.ok(!winner.suggestions.some(t => t.name.startsWith('暖')));
  assert.ok(rows.filter(r => r.asset !== yes).every(r => !r.candidates.some(c => c.collection.id === 'a:two')));
  const history = [{ id: yes.id, library: 'a', terms: winner.terms, declined: winner.collection, rejectedTags: ['写真'] }];
  const revised = smart.assisted({ ...config, history }).find(r => r.asset === yes);
  assert.notEqual(revised.collection?.id, winner.collection.id);
  assert.ok(!revised.suggestions.some(t => t.name === '写真'));
  assert.equal(smart.assisted({ ...config, mode: 'rules' }).length, 0);
});

test('local search combines lighting, scene, subject and orientation, ignores negation and excludes night', () => {
  const match = smart.localMatcher('帮我找暖色调、室内、逆光的人像竖图，排除夜景');
  const asset = { tags: ['暖调', '肖像'], note: '室内，没有夜景', width: 300, height: 400 };
  const visual = { tags: ['逆光照明'] };
  assert.equal(match(asset, visual), true);
  assert.equal(match(asset), false);
  assert.equal(match({ ...asset, width: 600 }, visual), false);
  assert.equal(match({ ...asset, note: '室内夜景' }, visual), false);
  assert.equal(smart.localMatcher('Find a backlit indoor portrait')({ tags: ['室内', '人像', '逆光'] }), true);
  assert.equal(smart.localMatcher('排除人像')({ tags: ['海报'] }), false);
});

test('review separates inferred, tied and corroborated suggestions without treating rank as confidence', () => {
  const subject = file('a:target', ['人像', '逆光'], [], { kind: 'image', name: '窗前' });
  const example = file('a:known', ['人像', '逆光', '高调'], ['a:one']);
  const config = { library: 'a', assets: [subject, example], collections: [{ id: 'a:one', name: '写真' }],
    canFile: writable, pathFor: c => c.name };
  const [row] = smart.assisted(config);
  assert.equal(smart.reviewGroup(row, false), 'supported');
  assert.equal(smart.reviewGroup({ ...row, visual: { inherited: true } }, false), 'post');
  assert.equal(smart.reviewGroup({ ...row, candidates: [...row.candidates, row.candidates[0]] }, false), 'check');
  assert.equal(smart.reviewGroup({ evidence: ['暖色', '暖调'], samples: 20 }, false), 'check');
  assert.equal(smart.reviewGroup({ suggestions: [{ count: 2 }], samples: 4 }, true), 'supported');
  assert.equal(smart.reviewGroup({ suggestions: [{ count: 2 }], samples: 5 }, true), 'check');
  assert.ok(smart.reviewQuery('窗前 写真、逆光')(row, '人像 / 写真'));
  assert.ok(!smart.reviewQuery('窗前 写真、海滩')(row, '人像 / 写真'));
});

test('bulk selection is limited atomically and never drops tags or edits outside the filter', () => {
  const rows = Array.from({ length: 23 }, (_, i) => ({ asset: { id: i }, suggestions: [{ name: '人像' }] }));
  const selected = new Map([[0, new Set(['用户标签'])], [100, new Set(['隐藏项'])]]);
  assert.equal(smart.selectMatching(selected, rows, 'select', 23), false);
  assert.equal(selected.size, 2);
  assert.equal(smart.selectMatching(selected, rows, 'select', 24), true);
  assert.equal(selected.size, 24);
  smart.selectMatching(selected, rows, 'tags', 24);
  assert.deepEqual([...selected.get(0)], ['用户标签', '人像']);
  assert.deepEqual([...selected.get(100)], ['隐藏项']);
  smart.selectMatching(selected, rows.slice(20), 'remove', 24);
  assert.equal(selected.size, 21);
  smart.selectMatching(selected, rows.slice(0, 2), 'keep', 24);
  assert.deepEqual([...selected.keys()], [0, 1]);
});

test('page and filtered bulk operations select actual suggestions, skip empty rows and preserve manual destinations', () => {
  const collection = { id: 'a:chosen' };
  const rows = Array.from({ length: 24 }, (_, i) => ({
    asset: { id: i, tags: [] }, collection,
    candidates: [{ collection: { id: 'a:top' } }, { collection }],
    suggestions: [{ name: '木桌' }, { name: '斜射光' }],
  }));
  rows.push({ asset: { id: 24 }, collection, suggestions: [] });
  const selected = new Map([[0, new Set(['自填'])]]);
  smart.selectMatching(selected, rows.slice(0, 20), 'select', Infinity, true);
  assert.deepEqual([...selected.get(0)], ['自填', '木桌', '斜射光']);
  assert.deepEqual(smart.selectionState(selected, rows, true), { eligible:24, picked:20, full:20 });
  smart.selectMatching(selected, rows, 'select', Infinity, true);
  assert.equal(selected.size, 24);
  assert.ok([...selected.values()].every(tags => tags.has('斜射光') && tags.has('木桌')));
  selected.get(23).delete('木桌');
  assert.equal(smart.selectionState(selected, rows, true).full, 23);
  smart.selectMatching(selected, rows.slice(20), 'remove', Infinity, true);
  assert.equal(selected.size, 20);
  smart.selectMatching(selected, rows, 'select', Infinity, false);
  assert.equal(selected.size, 25);
  assert.equal(rows[0].collection.id, 'a:chosen');
  smart.selectMatching(selected, rows, 'clear-tags', Infinity, false);
  assert.equal(selected.size, 25);
  assert.equal(selected.get(0).size, 0);
  smart.selectMatching(selected, rows, 'clear-tags', Infinity, true);
  assert.equal(selected.size, 1);
  smart.selectMatching(selected, rows, 'remove');
  assert.equal(selected.size, 0);
});

test('all matching rows are eligible across write batches and label limits are respected', () => {
  const rows = Array.from({ length: 604 }, (_, id) => ({ asset:{ id }, suggestions:[{name:'a'},{name:'b'}] }));
  rows[0].asset.tags = Array(255).fill('x');
  rows[1].asset.tags = Array(256).fill('y');
  rows[2].suggestions = [];
  const selected = new Map();
  smart.selectMatching(selected, rows, 'select');
  assert.deepEqual([...selected.get(0)], ['a']);
  assert.equal(selected.has(1), false);
  assert.equal(selected.has(2), false);
  assert.deepEqual(smart.selectionState(selected, rows), { eligible:602, picked:602, full:602 });
});

test('offline description uses the visual index and preserves exact colour exclusions', () => {
  const asset = { tags: ['室内', '白色裙子', '白裙子'], width: 120, height: 240 };
  const record = { primaryColor: '#f5d242', text: '不可用作名称' };
  assert.equal(smart.localMatcher('黄色室内白裙竖图')(asset, record), true);
  assert.equal(smart.localMatcher('warm indoor vertical')(asset, record), true);
  assert.equal(smart.localMatcher('yellow indoor')(asset, record), true);
  assert.equal(smart.localMatcher('室内 排除黄色')(asset, record), false);
  assert.equal(smart.localMatcher('红色')(asset, record), false);
  assert.equal(smart.localMatcher('黄色')(asset, { primaryColor: '#nope' }), false);
  assert.deepEqual(smart.localCaption(asset, record), { description: '竖图 · 黄色为主 · 室内、白裙', name: '黄色 室内、白裙 竖图' });
  assert.deepEqual(smart.localCaption({ width: 44, height: 44 }, undefined), { description: '', name: '' });
});

test('local naming never uses OCR or invalid Windows paths, caps unicode safely', () => {
  assert.equal(smart.localCaption({}, { text: '住址' }).name, '');
  assert.equal(smart.localCaption({ note: 'CON' }).name, '');
  assert.equal(smart.localCaption({ note: '街景/霓虹:灯光。下一句' }).name, '街景 霓虹 灯光');
  assert.equal(smart.localCaption({ tags: ['🌟'.repeat(64)] }).name, '🌟'.repeat(48));
  assert.equal(smart.localCaption({ tags: ['暖色调','暖色'] }).name, '暖色');
  const tags = [{ name: '白裙', count: 2 }, { name: '白色裙子', count: 5 }, { name: '白裙子', count: 1 }];
  assert.deepEqual([...smart.merges(tags)], [['白裙', '白色裙子'], ['白裙子', '白色裙子']]);
});

test('cross-page post selection leaves manual edits, other libraries and hidden anchors alone', () => {
  const make = (id, sourceLibraryId = 'a', sourceURL = 'xhs/123456') => ({
    asset: { id, kind: 'image', sourceLibraryId, sourceURL }, suggestions: [{ name: '海边' }]
  });
  const matches = [make('1'), make('2'), make('3', 'b'), make('4', 'a', 'xhs/2'), make('5', 'a', '')];
  const selected = new Map([['1', new Set(['手动标签'])], ['outside', new Set()]]);
  const postKey = url => url;
  assert.equal(smart.selectMatching(selected, matches, 'same-post', 2, true, postKey), false);
  assert.equal(selected.size, 2);
  assert.equal(smart.selectMatching(selected, matches, 'same-post', 3, true, postKey), true);
  assert.deepEqual([...selected.keys()], ['1', 'outside', '2']);
  assert.deepEqual([...selected.get('1')], ['手动标签']);
  assert.deepEqual([...selected.get('2')], ['海边']);
});

test('duplicate recommendations honor manual preferences and abstain for ties or unavailable items', () => {
  const a = { id: 'a', width: 1234, height: 1234 };
  const b = { id: 'b', width: 200, height: 300 };
  assert.equal(smart.copyAdvice([a, b]).asset, a);
  assert.equal(smart.copyAdvice([a, { ...b, favorite: true }]).asset.id, 'b');
  assert.equal(smart.copyAdvice([a, { ...a, id: 'c' }]), null);
  assert.equal(smart.copyAdvice([a, undefined]), null);
  assert.equal(smart.copyAdvice([a, { ...b, trashed: true }]), null);
});
