'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const worker = process.env.JIANCANG_TEST_COMPUTE;
const options = {skip: !worker};
test('lab visual clusters preserve JS order, flat flags, color, aspect and complete linkage', options, async () => {
  const source = fs.readFileSync(path.join(__dirname,'../duplicate-review.cjs'),'utf8');
  const js = Function('require', 'module',source+';return groupVisual;')(
    name => name.endsWith('compute.cjs') ? {nativeSimilarity:async()=>null} : require(name), {});
  const rows = Array.from({length:3200},(_,i)=>{
    const hash = crypto.createHash('sha256').update(String(i>>2)).digest();
    return {ref:{registrationId:'abc',assetId:String(i)},previewHash:String(i),
      signature:[hash.readUInt16BE(0),hash.readUInt16BE(2),hash.readUInt16BE(4),hash.readUInt16BE(6)^(i%4)],
      color:i%7 ? [i%210,0,60] : null,aspect:i%13 ? 1 : 2, flat:i%5===0};
  });
  const indexed = new Map(rows.map(r=>['abc:'+r.ref.assetId,r]));
  const input=JSON.stringify({op:'similar',rows})+'\n';
  for(let round=0;round<3;round++) {
    const start=performance.now();
    const expected = await js(rows.map(r=>r.ref),indexed,new Set(),new AbortController().signal,()=>{});
    const next=performance.now();
    const result=JSON.parse(execFileSync(worker,[],{input,encoding:'utf8'}));
    const end=performance.now();
    assert.deepEqual(result.filter(g=>g.length>1),expected.map(g=>g.members.map(r=>Number(r.assetId))));
    console.log('similarity 3200 JS ms',Math.round(next-start),'Rust incl. launch and pipes ms',Math.round(end-next));
  }
});
test('scan skips nested directories and returns exact SHA-256 for each file',options,t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'jc-scan-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  fs.mkdirSync(path.join(folder,'dir'));
  const bytes=Buffer.from('见藏');
  fs.writeFileSync(path.join(folder,'春天.jpg'),bytes);
  const result=execFileSync(worker,['--scan',folder],{encoding:'utf8'});
  assert.deepEqual(JSON.parse(result),['春天.jpg',bytes.length,crypto.createHash('sha256').update(bytes).digest('hex')]);
});

const { PassThrough } = require('node:stream');
const { attachSimilarityPipe, nativeSimilarity } = require('../tauri/backend/compute.cjs');
const feature = { signature: [1, 2, 3, 65535], flat: true, color: [0, 11, 22], aspect: 1.25 };
const rows = ['one', 'two', 'three'].map(name => ({ ...feature, ref: { name } }));
const signal = new AbortController().signal;

function fakeHost(t, timeoutMs) {
  const input = new PassThrough();
  const output = new PassThrough();
  const requests = [];
  output.on('data', bytes => requests.push(bytes));
  t.after(attachSimilarityPipe(input, output, timeoutMs));
  return { input, output, requests };
}

function response(id, ordinals) {
  const bytes = Buffer.alloc(12 + ordinals.length * 2);
  bytes.write('JCS1');
  bytes.writeUInt32LE(id, 4);
  bytes.writeUInt32LE(ordinals.length, 8);
  ordinals.forEach((value, i) => bytes.writeUInt16LE(value, 12 + 2 * i));
  return bytes;
}

test('host pipe sends only compact features and reassembles fragmented group assignments', async t => {
  assert.equal(await nativeSimilarity(rows, signal), null);
  const {input, requests} = fakeHost(t);
  assert.equal(await nativeSimilarity(Array(50001).fill(feature), signal), null);
  const result = nativeSimilarity(rows, signal);
  assert.equal(await nativeSimilarity(rows, signal), null, 'busy host falls back locally');
  assert.equal(requests.length, 1);
  const [frame] = requests;
  assert.equal(frame.length, 12 + 20 * rows.length);
  assert.equal(frame.toString('ascii', 0, 4), 'JCS1');
  assert.equal(frame.readUInt32LE(8), rows.length);
  assert.equal(frame.readUInt16LE(18), 65535);
  assert.equal(frame.readDoubleLE(20), 1.25);
  assert.deepEqual([...frame.subarray(28,32)], [0,11,22,3]);
  const reply = response(frame.readUInt32LE(4), [0, 1, 0]);
  for (const byte of reply) input.write(Buffer.from([byte]));
  assert.deepEqual(await result, [[rows[0],rows[2]], [rows[1]]]);
});

test('cancelled host work stays cancelled and a late answer cannot complete the next request', async t => {
  const {input, requests} = fakeHost(t);
  const control = new AbortController();
  const result = nativeSimilarity(rows, control.signal);
  control.abort();
  await assert.rejects(result, {name:'AbortError'});
  const id = requests[0].readUInt32LE(4);
  assert.equal(requests[1].readUInt32LE(4), id);
  assert.equal(requests[1].readUInt32LE(8), 0);
  const next = nativeSimilarity(rows, signal);
  const nextId = requests[2].readUInt32LE(4);
  assert.notEqual(nextId, id);
  input.write(Buffer.concat([response(id,[0,1,2]), response(nextId,[0,0,0])]));
  assert.deepEqual(await next, [rows]);
});

test('bad ordinals, oversize replies, closed pipes and timeouts fall back without blocking future scans', async t => {
  for (const simulate of [
    input => input.write(response(1, [1,1,1])),
    input => input.write(response(1, [0,1])),
    input => { const bytes = response(1, []); bytes.writeUInt32LE(50001,8); input.write(bytes); },
    input => input.end(),
    (_, output) => output.destroy(),
    () => {} // timeout
  ]) {
    const {input, output, requests} = fakeHost(t, 30);
    const result = nativeSimilarity(rows, signal);
    simulate(input, output);
    assert.equal(await result, null);
    const sent = requests.length;
    assert.equal(await nativeSimilarity(rows, signal), null);
    assert.equal(requests.length, sent);
  }
});

test('native threshold counts unique previews and preserves JS progress and exact preview groups', async () => {
  const source = fs.readFileSync(path.join(__dirname,'../duplicate-review.cjs'),'utf8');
  const unique = Array.from({length:1024}, (_,i) => ({
    ...feature, ref: {registrationId:'abc', assetId:String(i)}, previewHash:String(i)
  }));
  const duplicate = {...unique[0], ref: {registrationId:'abc', assetId:'dup'}};
  let calls = 0;
  const group = Function('require', 'module',source + ';return groupVisual;')(
    name => name.endsWith('compute.cjs') ? {nativeSimilarity: async batch => {
      assert.deepEqual(batch, unique);
      calls++;
      return [batch];
    }} : require(name), {});
  for (const count of [1023, 1024]) {
    const batch = [...unique.slice(0,count),duplicate];
    const indexed = new Map(batch.map(row => ['abc:'+row.ref.assetId,row]));
    let progress = 0;
    const groups = await group(batch.map(row=>row.ref),indexed,new Set(),signal,delta=>{ progress+=delta; });
    assert.equal(calls, count === 1023 ? 0 : 1);
    assert.equal(progress, batch.length);
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].members, [unique[0].ref, duplicate.ref]);
    assert.deepEqual(groups[1].members, unique.slice(0,count).map(row=>row.ref));
  }
});
