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
