'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const sheet = require('../ui/pick-sheet.js');
const a = {id:'sample:foo', available:true, kind:'video', duration:32, revision:'v1'};
const b = {id:'sample:other', available:true, kind:'image', revision:'v1'};
const lookup = id => [a,b].find(v=>v.id===id);
const revision = asset => asset.revision;
const key = t => sheet.frameKey(a.id,t,a.revision);

test('A video has several independent frame references but is filed once', () => {
  const ids = new Set([key(8),b.id,key(21),key(8)]);
  assert.equal(ids.size,3);
  assert.deepEqual([...new Set([...ids].map(sheet.original))], [a.id,b.id]);
  const rows = sheet.snapshot([...ids],lookup,revision);
  assert.deepEqual(rows.map(r=>[r.n,r.a.id,r.t]),[[1,a.id,8],[2,b.id,0],[3,a.id,21]]);
  assert.equal(sheet.clock(3661.245),'01:01:01.245');
  assert.equal(sheet.clock(59.9999),'01:00.000');
  assert.equal(sheet.parseFrame('ordinary:identifier'),null);
  assert.equal(sheet.parseFrame('@jc:frame:1:bad'),null);
  assert.throws(()=>key(-1));
});

test('Unavailable, changed and unsupported picks retain their original numbers', () => {
  const rows = sheet.snapshot(['missing',key(8),key(35),b.id],lookup,revision);
  assert.equal(rows.length,4);
  assert.equal(sheet.issue(rows[0],null,revision),'原件不可用');
  assert.equal(sheet.issue(rows[1],{...a,revision:'v2'},revision),'原件已变化');
  assert.equal(sheet.issue(rows[2],a,revision),'超出视频时长');
  assert.equal(sheet.issue(rows[3],b,revision),'');
  assert.equal(sheet.issue(rows[3],{...b,available:false},revision),'原件不可用');
  assert.equal(rows[3].n,4);
});

test('The 60-item boundary never truncates or renumbers the snapshot', () => {
  for (const n of [0,1,12,60,61,80,121]) {
    const rows = sheet.snapshot(Array(n).fill(a.id),lookup,revision);
    const batches = sheet.batches(rows);
    assert.equal(batches.length,Math.ceil(n/60));
    assert.ok(batches.every(group=>group.length<=60));
    assert.deepEqual(batches.flat().map(r=>r.n),Array.from({length:n},(_,i)=>i+1));
  }
});
