'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { orderedResults, createRanker } = require('../ui/visual-ranking.js');

test('successive reference batches preserve stable catalog ties and match the legacy full sort', () => {
  const order = orderedResults();
  const all = [];
  for (let i = 0; i < 37; i++) {
    const rows = Array.from({length:94}, (_,j) => [i + '-' + j, ((i * 31 + j) % 7) / 8]);
    all.push(...rows);
    order.append(rows.sort((a,b) => b[1]-a[1]));
    if (i % 6 === 4 || i === 36) {
      const old = all.slice().sort((a,b) => b[1]-a[1]);
      assert.deepEqual([...order.publish()], old.map(([id],idx)=>[id,idx]));
    }
  }
});

test('only unchanged visual records reuse cache tickets, evictions and older bridges fall back', async () => {
  const records = [{key:'L1:A:r1'},{key:'L2:A:r1'}];
  const calls=[];
  const rank = createRanker(async (seeds,entries,options) => {
    calls.push({entries,options});
    return calls.length === 4 ? [] : {ordered:[], missing:calls.length === 2 ? [1] : []};
  }, record => record.key);
  await rank([1], records, false, false);
  await rank([2], records, true, true);
  records[0] = {key:'L1:A:r2'};
  await rank([2], records, false, false);
  assert.deepEqual(calls[0].entries, [[1,'L1:A:r1'],[2,'L2:A:r1']]);
  assert.deepEqual(calls[1].entries, [[1],[2]]);
  assert(calls[1].options.series && calls[1].options.all);
  assert.deepEqual(calls[2].entries, [[3,'L1:A:r2'],[4,'L2:A:r1']]);
  await assert.rejects(rank([3], records, false, false), /检索版本不同/);
});
