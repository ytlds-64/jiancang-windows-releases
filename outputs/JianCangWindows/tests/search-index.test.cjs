'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');

function scripts(window) {
  for (const name of ['search-index', 'asset-search']) {
    const source = fs.readFileSync(path.join(__dirname, '../ui', name + '.js'), 'utf8');
    new Function('window', 'localStorage', source)(window, { getItem() { return null; } });
  }
  return window;
}

function database(n = 2049) {
  return Array.from({ length: n }, (_, i) => ({ name: '素材' + i, tags: [], ocr: '', alias: '' }));
}

function reference() {
  const entries = [], calls = [];
  async function run(request) {
    calls.push(request);
    const { size, op, terms } = request;
    if (op === 'query') {
      const result = new Uint8Array(Math.ceil(size / 8));
      for (let i = 0; i < size; i++) {
        if (terms.every(([word, excluded]) => entries[i].includes(word) !== excluded)) result[i >> 3] |= 1 << (i & 7);
      }
      return result.buffer;
    }
    if (op === 'patch') for (const [i, text] of request.entries) entries[i] = text;
    else entries.length = 0;
    return new ArrayBuffer(0);
  }
  return { run, calls };
}

async function until(fn) {
  const end = Date.now() + 5000;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > end) assert.fail('search timeout');
    await wait(5);
  }
}

function harness(invoke, jianCangCuration) {
  let hits = 0;
  const window = scripts({ jianCangCuration, jiancangTauriPlatform: { searchIndex: invoke },
    tagMemory: { searchText: asset => asset.alias }, addEventListener() {} });
  const make = window.createJianCangSearchIndex;
  window.createJianCangSearchIndex = (...args) => {
    const engine = make(...args);
    if (!engine) return null;
    return { setAssets: engine.setAssets, prepare(terms) {
      const read = engine.prepare(terms);
      return read && ((asset, text) => {
        const hit = read(asset, text);
        if (hit !== undefined) hits++;
        return hit;
      });
    } };
  };
  const el = { dataset: {}, querySelector() { return el; }, querySelectorAll: () => [],
    addEventListener() {}, setAttribute() {}, matches: () => false, replaceChildren() {} };
  const input = { ...el, value: '' }, search = window.createJianCangAssetSearch({
    shell: el, input, visualRecord: a => a.record, recognizedText: a => a.ocr, pdfMatch: a => a.pdf, onChange() {},
  });
  return { search, hits: () => hits };
}

test('integrated all-fields matcher uses exact bit positions, handles edited rows and PDF terms', async () => {
  const { run, calls } = reference();
  const { search, hits } = harness(run);
  const assets = database();
  assets[7].name = 'ＡＢＣ 风景';
  assets[8].tags.push('Abc');
  assets[8].note = '海报';
  assets[9].pdf = { hasText: true, hits: new Set(['abc']) };
  assets[2048].alias = 'abc';
  assets[25].name = 'x'.repeat(128001) + 'abc';
  const filter = () => assets.filter(search.matcher());
  const expected = [assets[7], assets[9], assets[25], assets[2048]];
  search.restore('abc -海报');
  search.setAssets(assets);
  assert.deepEqual(filter(), expected);
  await until(() => calls.some(r => r.op === 'query'));
  assert.deepEqual(filter(), expected);
  assert.equal(hits(), assets.length - 2);
  assets[2048].alias = '';
  assets[7].name = '改名';
  assets[8].note = '';
  assets[13].ocr = 'Ａｂｃ';
  assets[21].tags.push('ABC');
  assets[9].pdf.hits.add('海报');
  const updated = [assets[8], assets[13], assets[21], assets[25]];
  assert.deepEqual(filter(), updated);
  await until(() => calls.filter(r => r.op === 'query').length === 2);
  assert.deepEqual(calls.filter(r => r.op === 'patch').at(-1).entries.map(x => x[0]), [7, 8, 13, 21, 2048]);
  assert.deepEqual(filter(), updated);
  const before = hits();
  search.restore('abc', 'tags');
  assert.deepEqual(filter(), [assets[8], assets[21]]);
  assert.equal(hits(), before);
  search.setAssets(null);
  assert.equal(calls.at(-1).op, 'clear');
});

test('slow query cannot replace a newer query or a different catalog', async () => {
  const { run, calls } = reference();
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const engine = scripts({}).createJianCangSearchIndex(async req => {
    const res = await run(req);
    if (req.op === 'query' && req.terms[0][0] === 'old') await gate;
    return res;
  }, a => a.name);
  const old = [{ text: 'old', excluded: false }], current = [{ text: '新', excluded: false }];
  const first = database(), next = database();
  next[9].name = '新';
  engine.setAssets(first);
  assert.equal(engine.prepare(old), null);
  await until(() => calls.some(r => r.op === 'query'));
  assert.equal(engine.prepare(current), null);
  engine.setAssets(next);
  assert.equal(engine.prepare(current), null);
  unblock();
  const lookup = await until(() => engine.prepare(current));
  assert.equal(lookup(next[9], '新'), true);
  assert.equal(lookup(next[8], next[8].name), false);
  assert.equal(lookup(first[9], '新'), undefined);
  engine.setAssets(null);
  assert.equal(lookup(next[9], '新'), undefined);
  assert.equal(calls.filter(r => r.op === 'reset').length, 2);
});

test('small, oversized and unavailable sessions keep JS behavior, invalid results stop retries', async () => {
  for (const broken of ['reject', 'wrong length']) {
    const { run, calls } = reference();
    const { search, hits } = harness(async req => {
      const result = await run(req);
      if (req.op !== 'query') return result;
      if (broken === 'reject') throw new Error('busy');
      return new Uint8Array([0]);
    });
    search.restore('素材10');
    search.setAssets(database(2047));
    search.setAssets(new Array(500001));
    assert.equal(calls.length, 0);
    const assets = database(2048);
    search.setAssets(assets);
    await until(() => calls.some(r => r.op === 'clear'));
    assert.equal(search.matcher()(assets[10]), true);
    assert.equal(search.matcher()(assets[11]), false);
    assert.equal(hits(), 0);
    assert.equal(calls.filter(r => r.op === 'reset').length, 1);
  }
  const { search } = harness(undefined);
  search.restore('素材7');
  search.setAssets(database());
  assert.equal(search.matcher()(database(8)[7]), true);
});

test('search reasons respect scopes, normalization, exclusions and PDF pages', () => {
  const { search } = harness();
  const a = { name: 'ＡＢＣ', note: '海报', tags: ['产品'], ocr: '咖啡', pdf: { hits: new Set(['正文']), page: 7 } };
  search.restore('abc -不含');
  assert.equal(search.excerpt(a).label, '名称');
  search.restore('海报','tags');
  assert.equal(search.excerpt(a), null);
  search.restore('咖啡','ocr');
  assert.equal(search.excerpt(a).hit, '咖啡');
  search.restore('正文','pdf');
  assert.equal(search.excerpt(a).label, 'PDF 第 7 页');
  search.restore('-test');
  assert.equal(search.excerpt(a), null);
});

test('hot native result still unions visual evidence, OCR and PDF per term and respects exclusions', async () => {
  const {run,calls} = reference();
  const {search,hits} = harness(run,require('../ui/smart-curation.js'));
  const assets = database();
  assets[3].record = {primaryColor:'#ffffff'};
  assets[3].tags.push('俯视');
  assets[4].ocr='白色 俯拍';
  assets[5].name='白色';
  assets[5].record = {title:'俯视'};
  assets[6].pdf = {hasText:true,hits:new Set(['白色','俯拍'])};
  assets[7].name='白色';
  assets[8].tags.push('俯拍');
  assets[8].record = {primaryColor:'#ffffff'};
  search.setAssets(assets);
  const rows=()=>{
    const match=search.matcher();
    return assets.flatMap((asset,i)=>match(asset)?[i]:[]);
  };
  for (const [word,expected] of [['白色 俯拍',[3,4,5,6,8]],['白色 -俯拍',[7]],['"白色"',[4,5,6,7]]]) {
    const before=calls.filter(r=>r.op==='query').length;
    search.restore(word);
    assert.deepEqual(rows(),expected);
    await until(()=>calls.filter(r=>r.op==='query').length>before);
    await wait(0);
    const n=hits();
    assert.deepEqual(rows(),expected);
    assert(hits()>n);
  }
  search.restore('白色');
  assert(rows().includes(3));
  assets[3].record={primaryColor:'#000000'};
  assert(!rows().includes(3));
  assets[3].ocr='白色';
  assert(rows().includes(3));
  search.setAssets(null);
});

test('stable catalog replacement patches only the changed text, moving one ID rebuilds ordinal positions', async () => {
  const {run,calls} = reference();
  const engine = scripts({}).createJianCangSearchIndex(run,a=>a.name);
  const original = database().map((a,i)=>({...a,id:'local:'+i}));
  const terms = [{text:'new',excluded:false}];
  engine.setAssets(original);
  const old = await until(()=>engine.prepare(terms));
  const revised = original.map(a=>({...a}));
  revised[17].name='new';
  const start = calls.length;
  engine.setAssets(revised);
  assert.equal(old(original[17],original[17].name),undefined);
  const read = await until(()=>engine.prepare(terms));
  assert.equal(read(revised[17],'new'),true);
  assert.deepEqual(calls.slice(start).filter(x=>x.op==='patch').flatMap(x=>x.entries),[[17,'new']]);
  assert.equal(calls.filter(x=>x.op==='reset').length,1);
  const moved = revised.slice().reverse();
  engine.setAssets(moved);
  const lookup = await until(()=>engine.prepare(terms));
  assert.equal(lookup(moved.at(-18),'new'),true);
  assert.equal(calls.filter(x=>x.op==='reset').length,2);
  engine.setAssets(null);
});

test('picture and text scopes separate colour from OCR and restore mixed reasons',()=>{
  const {search}=harness(null,require('../ui/smart-curation.js'));
  const rows=[
    {kind:'image',name:'a',tags:[],record:{primaryColor:'#ffffff'}},
    {kind:'image',name:'b',tags:[],ocr:'白色',record:{text:'白色',primaryColor:'#222222'}},
    {kind:'image',name:'c',tags:['白色'],record:{primaryColor:'#ffffff'}},
    {kind:'image',name:'d',tags:[],record:{title:'白色'}},
  ];
  for(const [field,expected] of [['all','abcd'],['picture','acd'],['text','bc'],['all','abcd']]){
    search.restore('白色',field);
    assert.equal(rows.filter(search.matcher()).map(a=>a.name).join(''),expected);
  }
  assert.equal(search.excerpt(rows[2]).label,'画面 + 标签');
  search.restore('白色','picture');
  assert.equal(search.excerpt(rows[1]),null);
  assert.equal(search.excerpt(rows[2]).label,'画面');
});

test('known one-row edit normalizes only one ordinal and invalidates the old object', async()=>{
  const {run,calls}=reference();
  let normalized=0;
  const engine=scripts({}).createJianCangSearchIndex(run,row=>{normalized++;return row.name;});
  const entries=database().map((row,i)=>({...row,id:'a:'+i}));
  const terms=[{text:'edited',excluded:false}];
  engine.setAssets(entries);
  await until(()=>engine.prepare(terms));
  const next=entries.slice();
  next[413]={...entries[413],name:'edited'};
  normalized=0;
  engine.setAssets(next,[413]);
  const read=await until(()=>engine.prepare(terms));
  assert.equal(read(next[413],'edited'),true);
  assert.equal(read(entries[413],entries[413].name),undefined);
  assert.equal(normalized,1);
  assert.equal(calls.filter(r=>r.op==='reset').length,1);
});

test('verified projection patches sparse rows while indexing and rebinds rating-only replacements',async()=>{
  const {run,calls}=reference();
  const terms=[{text:'updated',excluded:false}];
  const first=database().map((row,i)=>({...row,id:'item:'+i}));
  let release;
  const paused=new Promise(res=>{release=res;});
  const engine=scripts({}).createJianCangSearchIndex(async request=>{
    const result=await run(request);
    if(request.op==='patch' && request.revision===1) await paused;
    return result;
  },a=>a.name);
  engine.setAssets(first);
  engine.prepare(terms);
  await until(()=>calls.some(r=>r.op==='patch'));
  const next=first.slice();
  next[0]={...first[0],name:'updated'};
  next[2048]={...first[2048],name:'updated'};
  engine.setAssets(next,[0,2048],{base:first,ordinals:[0,2048]});
  release();
  const read=await until(()=>engine.prepare(terms));
  assert.equal(read(next[0],'updated'),true);
  assert.equal(read(next[2048],'updated'),true);
  const final=next.slice();
  final[0]={...next[0],rating:3};
  let reads=0;
  const sparse=new Proxy(final,{get(target,k){if(/^\d+$/.test(String(k)))reads++;return target[k];}});
  engine.setAssets(sparse,[],{base:next,ordinals:[0]});
  assert(reads<8);
  assert.equal(read(final[0],'updated'),true);
  assert.equal(read(next[0],'updated'),undefined);
  assert.equal(calls.filter(r=>r.op==='reset').length,1);
  // A stale projection proof cannot override a changed ordering.
  const reversed=final.slice().reverse();
  engine.setAssets(reversed,[],{base:next,ordinals:[0]});
  await until(()=>engine.prepare(terms));
  assert.equal(calls.filter(r=>r.op==='reset').length,2);
});

test('revisiting a query reuses at most four bitsets, invalidates edited rows and never crosses catalogs', async () => {
  const {run, calls} = reference();
  const assets = database();
  const index = scripts({}).createJianCangSearchIndex(run, a => a.name);
  const search = text => index.prepare([{text, excluded:false}]);
  const count = () => calls.filter(c => c.op === 'query').length;
  index.setAssets(assets);
  for (const term of ['素材','素材1','素材12','素材123']) await until(() => search(term));
  assert.equal(count(), 4);
  assert.equal(search('素材1')(assets[12], '素材12'), true);
  await until(() => search('素材9'));
  assert.equal(count(), 5);
  assert.equal(search('素材1')(assets[3], '素材3'), false);
  assert.equal(search('素材'), null);
  await until(() => search('素材'));
  assert.equal(count(), 6);
  assets[12].name = '风景';
  assert.equal(search('素材1')(assets[12], '风景'), undefined);
  await until(() => search('素材1')?.(assets[12], '风景') === false);
  assert.equal(search('素材9'), null);
  index.setAssets(database());
  assert.equal(search('素材1'), null);
});
