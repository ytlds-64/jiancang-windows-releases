'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {batchReview, pendingBatches} = require('../ui/handoff.js');
const entries = Array.from({length:20},(_,i)=>({assetID:String(i+1).padStart(64,'0'),title:'素材 '+(i+1)}));
const ids = entries.map(e=>e.assetID);
const review = {version:1,stage:'ready',platform:'iPad',updatedMS:Date.now(),
  selectedIDs:ids.slice(0,6).reverse(),revisitIDs:[ids[8]],seenIDs:ids};
const batch = {version:1,platform:'iPhone',updatedMS:Date.now()-6000,review};
test('iPad handoff restores six picks in the original 20-item order, without changing the original document',()=>{
  const result=batchReview({batch,entries});
  assert.deepEqual(result.selectedIDs,ids.slice(0,6));
  assert.equal(result.label,'待交付');
  assert.equal(batch.review.selectedIDs[0],ids[5]);
  for(const stage of ['ready','missing','delivered','reviewing']){
    const payload=JSON.stringify({entries,batch:{...batch,review:{...review,stage}}});
    const [row]=pendingBatches([{id:'id',payload}]);
    assert.equal(row.review.stage,stage);
    assert.equal(row.ids.length,20);
    assert.equal(row.platform,'iPhone');
  }
});
test('malformed progress cannot select unrelated assets or conceal the base shortlist',()=>{
  for(const bad of [undefined,{...review,version:8},{...review,stage:'unknown'}, {...review,selectedIDs:['c'.repeat(64)]},
    {...review,selectedIDs:[ids[8]]},{...review,selectedIDs:[ids[1],ids[1]]}]){
    const payload=JSON.stringify({entries,batch:{...batch,review:bad}});
    const [row]=pendingBatches([{id:'id',payload}]);
    assert.equal(row.review,undefined);
    assert.deepEqual(row.ids,ids);
  }
});
