'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { searchBatches } = require('../ui/natural-image-search.js');

function fixture(count) {
  const refs = Array.from({length:count}, (_,i) => ({registrationId:'here',assetId:String(i),revision:1}));
  const snapshots = [], requests = [], cancelled = [], run = {};
  const profile = { provider:'custom', endpoint:'https://example.test/ai', model:'vision' };
  let current;
  const bridge = {
    async startNaturalSearch(query, batch, confirmedProfile) {
      assert.equal(query, '白色');
      assert.deepEqual(confirmedProfile, profile);
      requests.push(batch);
      current = { id: String(requests.length), phase:'preparing', processed:0, ranked:0, skipped:0, cached:0, results:[] };
      return current;
    },
    async naturalSearchStatus() {
      const batch = requests.at(-1);
      return { ...current, phase:'completed', processed:batch.length, ranked:batch.length, cached:1,
        results:[{ score:60 + requests.length, reference:batch[0] }] };
    },
    async cancelNaturalSearch(id) { cancelled.push(id); }
  };
  return {bridge, refs, run, requests, cancelled, snapshots, execute: async (pause = async () => {}) => {
    await searchBatches(bridge, '白色', refs, profile, run, s => snapshots.push(s), pause);
    return snapshots.at(-1);
  }};
}

test('all 946 confirmed photos are batched once and scored together', async () => {
  const f = fixture(946);
  const result = await f.execute();
  assert.equal(result.phase, 'completed');
  assert.deepEqual(f.requests.map(group => group.length), [120,120,120,120,120,120,120,106]);
  assert.deepEqual(f.requests.flat(),f.refs);
  assert.equal(result.processed, 946);
  assert.equal(result.ranked, 946);
  assert.equal(result.cached, 8);
  assert.deepEqual(result.results.map(item => item.score),[68,67,66,65,64,63,62,61]);
  assert.equal(f.snapshots.filter(item => item.phase === 'completed').length,1);
});
test('stop cancels the current native job before sending any subsequent references', async () => {
  const f = fixture(946);
  const result = await f.execute(() => { if (f.requests.length === 2) f.run.cancelled = true; });
  assert.equal(result.phase,'cancelled');
  assert.equal(result.results.length,1);
  assert.deepEqual(f.cancelled,['2']);
  assert.equal(f.requests.length,2);
});
test('profile change aborts the queue while preserving prior results', async () => {
  const f = fixture(946);
  const start = f.bridge.startNaturalSearch;
  f.bridge.startNaturalSearch = (...args) => f.requests.length ? {ok:false,message:'服务已变更'} : start(...args);
  const result = await f.execute();
  assert.equal(result.phase,'failed');
  assert.equal(result.error,'服务已变更');
  assert.equal(result.results.length,1);
  assert.equal(f.requests.length,1);
});
test('a mismatched status cannot mix results between two jobs', async () => {
  const f = fixture(121);
  f.bridge.naturalSearchStatus = () => ({id:'unrelated', phase:'completed', results:[{}]});
  const result = await f.execute();
  assert.equal(result.phase,'failed');
  assert.deepEqual(result.results,[]);
  assert.equal(f.requests.length,1);
});
