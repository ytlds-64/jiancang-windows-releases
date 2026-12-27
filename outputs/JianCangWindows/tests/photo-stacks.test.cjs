const test = require('node:test');
const assert = require('node:assert/strict');
const { create, postKey } = require('../ui/photo-stacks.js');
function setup() {
  const store = new Map();
  const storage = { getItem: key => store.get(key), setItem: (key,value) => store.set(key,value) };
  return { fresh: () => create(storage), store };
}
const row = i => ({id: 'asset' + i, sourceLibraryId:'A', kind:'image',
  sourceURL:'https://www.xiaohongshu.com/explore/' + (100000 + Math.floor(i / 2)) + '?token=secret'});
test('only explicit post identities match', () => {
  assert.equal(postKey(row(0).sourceURL), postKey('https://xiaohongshu.com/discovery/item/100000/'));
  assert.equal(postKey('https://www.douyin.com/share/video/123456'), postKey('https://www.douyin.com/user/aa?modal_id=123456'));
  for (const url of ['https://www.xiaohongshu.com/user/profile/100000','https://douyin.com.bad.test/video/123456','file:///explore/123456','https://user@douyin.com/video/123456','https://douyin.com/note/hidden']) assert.equal(postKey(url),undefined);
});
test('projection isolates libraries, trash and results, expands for handoff and remembers cover', () => {
  const { fresh, store } = setup(), stacks = fresh();
  const items = [row(0), row(1), {...row(1),id:'other',sourceLibraryId:'B'}, {...row(0),id:'trash',trashed:true}];
  assert.deepEqual(stacks.project(items).map(a=>a.id), ['asset0','other','trash']);
  assert.equal(stacks.badges.get('asset0'),2);
  assert.equal(stacks.action('asset1','stack-reveal'),true);
  assert.deepEqual(stacks.project(items), items);
  assert.equal(stacks.action('asset1','stack-cover'),true);
  assert.equal(fresh().project(items)[0].id, 'asset1');
  assert.equal(stacks.action('asset0','stack-detach'),true);
  assert.deepEqual(fresh().project(items), items);
  assert.equal(stacks.group([items[0],items[2]]),false);
  assert.equal(stacks.group(items.slice(0,2)),true);
  const next = fresh();
  assert.equal(next.project(items).length,3);
  assert.equal(next.project(items.slice(1))[0].id,'asset1');
  assert.equal(next.project(items,true).length,4);
  next.setEnabled(false);
  assert.deepEqual(fresh().project(items), items);
  assert.ok(![...store.values()].join().includes('secret'));
});
test('10000 assets keep order with cold and warm lookup, source edit invalidates', () => {
  const stacks = setup().fresh();
  const items = Array.from({length:10000},(_,i)=>row(i));
  assert.equal(stacks.project(items).length,5000);
  assert.equal(stacks.project(items)[4999].id,'asset9998');
  items[1].sourceURL = 'https://douyin.com/video/12345678';
  assert.equal(stacks.project(items).length,5001);
});

test('original numbering stays independent of gallery order and synced custom cover', () => {
  const items = [10,2,1].map(i => ({ ...row(0), id: String(i), name: '小红书-100000-' + i }));
  items[1].postPosition = { key:'xhs/100000', index:2 };
  items[1].name = '改过的名字';
  let pin;
  const stacks = create({ getItem:()=>null, setItem:()=>{} }, undefined, {
    cover: (_, members) => members.find(item => item === pin), pin: (key, asset) => { pin = asset; }
  });
  assert.equal(stacks.project(items)[0].id,'1');
  assert.deepEqual(stacks.selectGroup('1'), ['1','2','10']);
  assert.equal(stacks.action('10','stack-cover'),true);
  assert.equal(pin.id,'10');
  assert.deepEqual(stacks.project(items).map(a=>a.id), ['1','2','10']);
  stacks.action('10','stack-toggle');
  assert.equal(stacks.project(items)[0].id,'10');
  assert.equal(stacks.project(items.slice(1))[0].id,'1');
});

test('a collapsed post can restore its first photo and only reports known, bounded gaps', () => {
  const stacks = setup().fresh();
  const items = [12,10,8,7,6,5,4,3,1,11].map(n => ({...row(0),id:'test'+n,
    name: '小红书-100000-'+n, ...(n===1 && { name:'renamed',postPosition:{key:'xhs/100000',index:1} })}));
  stacks.project(items);
  assert.deepEqual(stacks.menuStatus('test1').gaps, [2,9]);
  const hint = items.find(item => item.id === 'test1').postPosition;
  hint.total = 14;
  assert.deepEqual(stacks.menuStatus('test1').gaps, [2,9,13,14]);
  hint.total = 999;
  assert.deepEqual(stacks.menuStatus('test1').gaps, [2,9]);
  assert.equal(stacks.action('test10','stack-cover'), true);
  assert.equal(stacks.project(items)[0].id, 'test10');
  assert.equal(stacks.menuStatus('test10').restore, true);
  assert.equal(stacks.action('test10','stack-first'), true);
  assert.equal(stacks.project(items)[0].id, 'test1');
  assert.equal(stacks.menuStatus('test1').restore, false);
  for (const name of ['旧图', '小红书-100000-9007199254740991']) {
    stacks.project([...items, {...row(0),name}]);
    assert.deepEqual(stacks.menuStatus('test1').gaps, []);
  }
});

test('a mixed video does not hide missing photo slots on a titled capture', () => {
  const stacks = setup().fresh();
  const media = [3, 1].map(index => ({ ...row(0), id: String(index), name: '手动改名',
    postPosition: { key: 'xhs/100000', index } }));
  const movie = { ...row(0), id: 'video', name: '海边-视频', kind: 'video' };
  assert.equal(stacks.project([movie, ...media])[0].id, '1');
  assert.deepEqual(stacks.menuStatus('1').gaps, [2]);
  assert.deepEqual(stacks.selectGroup('1'), ['1', '3', 'video']);
});

test('metadata scope follows the projected collapsed cover and never changes expansion', () => {
  const stacks = setup().fresh();
  const a = row(0), b = row(1), c = { ...a, id: 'outside', sourceLibraryId: 'B' };
  const [cover] = stacks.project([a, b, c]);
  const selection = stacks.collapsedMembers(cover.id);
  assert.deepEqual(new Set(selection), new Set([a, b]));
  selection.pop();
  assert.equal(stacks.collapsedMembers(cover.id).length, 2);
  assert.deepEqual(stacks.collapsedMembers(b.id), []);
  assert.equal(stacks.badges.get(cover.id), 2);
  stacks.action(cover.id, 'stack-toggle');
  assert.deepEqual(stacks.collapsedMembers(cover.id), []);
  stacks.project([a, b, c]);
  assert.deepEqual(stacks.collapsedMembers(cover.id), []);
  stacks.action(cover.id, 'stack-toggle');
  stacks.project([a, c]);
  assert.deepEqual(stacks.collapsedMembers(cover.id), []);
});

test('expand matches respects library boundaries and detaching overrides a recognized post',()=>{
  const model=setup().fresh();
  const items=[0,1,2,3].map(row);
  assert.equal(model.matchKey(items[0]),model.matchKey(items[1]));
  assert.notEqual(model.matchKey({...items[1],sourceLibraryId:'B'}),model.matchKey(items[1]));
  assert.equal(model.project(items).length,2);
  model.expandHits();
  assert.equal(model.project(items).length,4);
  model.action(items[1].id,'stack-detach');
  assert.equal(model.matchKey(items[1]),undefined);
  model.group([items[0],items[2]]);
  assert.equal(model.matchKey(items[0]),model.matchKey(items[2]));
});
