'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { applyRules, parseDelta, reduceRecords, TagMemory } = require('../tag-memory.cjs');
const { LibraryService } = require('../tauri/backend/library-service.cjs');
const { writeStudio, listStudio } = require('../studio-sync.cjs');

const alias = {from:'白裙子',to:'白裙'};
const pair = {left:'高调',right:'高调光',ignored:true};
function delta(aliases=[],excludedPairs=[],updatedMS=Date.now()) {
  return {version:1,updatedMS,aliases,excludedPairs};
}
async function temp(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'jiancang-memory-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return root;
}

test('local rules normalize incoming capture tags, file once and survive reopen without changing explicit targets',async t=>{
  const root = await temp(t);
  const service = new LibraryService(path.join(root,'app'));
  t.after(()=>service.close());
  await service.initialize();
  const {activeLibraryId:id} = await service.command('local:create',['本机库',root]);
  const destination = await service.createCaptureCollection({targetId:id},'穿搭');
  const entry = service.entry(id);
  const changes = {type:'change',aliases:[alias],excludedPairs:[pair]};
  await service.tagMemory.command(id,changes);
  const routes = [{field:'tag',value:'白裙',collectionId:destination.id}];
  await service.tagMemory.command(id,{type:'preferences',normalize:true,routes});
  const memory = await new TagMemory(service).command(id);
  assert.deepEqual(memory.resolved,[alias]);
  assert.deepEqual(memory.excludedPairs,[pair]);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
  const saved = await service.importCapture({id:'a'.repeat(32),targetId:id,tags:['白裙子','白裙','人像'],
    source:{kind:'buffer',targetLibraryId:entry.libraryId,name:'网页图片.png',bytes}});
  const asset=service.asset(saved.id,id).asset;
  assert.deepEqual(asset.tags,['白裙','人像']);
  assert.deepEqual(asset.collectionIds,[destination.id]);
  const explicit={tags:['白裙子'],collectionIds:['manual']};
  await service.tagMemory.apply(entry,explicit);
  assert.deepEqual(explicit.collectionIds,['manual']);
  await assert.rejects(service.tagMemory.command(id,{type:'preferences',routes:[{...routes[0],collectionId:'stale'}]}),/集合不存在/);
  await assert.rejects(service.tagMemory.command(id,{type:'change',aliases:[{from:'白裙',to:'白裙子'}]}),/循环/);
});

test('format 6 reads Apple deltas and publishes a separate document when rules are forgotten',async t=>{
  const root=await temp(t);
  const writer=randomUUID(),entry={kind:'jiancang',id:'reg',libraryId:randomUUID(),root};
  await fs.mkdir(path.join(root,'blobs'));
  await fs.writeFile(path.join(root,'library.json'),JSON.stringify({format:'com.materialshelf.directory-sync',
    libraryID:entry.libraryId,createdAt:1,version:6,namingDeviceID:writer}));
  await writeStudio(entry,writer,'tag-rules',null,randomUUID(),JSON.stringify(delta([alias],[pair])),null);
  const memory = new TagMemory({profile:root,catalogs:new Map(),entry:()=>entry,writable:()=>entry,syncWriter:{studioDeviceID:()=>writer}});
  assert.deepEqual((await memory.command(entry.id)).aliases,[alias]);
  const cleared=await memory.command(entry.id,{type:'change',aliases:[{from:alias.from,to:''}],excludedPairs:[{...pair,ignored:false}]});
  assert.deepEqual(cleared.aliases,[]);
  assert.deepEqual(cleared.excludedPairs,[]);
  assert.equal((await listStudio(entry,'tag-rules')).length,2);
});

test('validation, canonical order, excluded pairs, hosts and transitive aliases',()=>{
  assert.throws(()=>parseDelta(delta(Array(257).fill(alias))));
  assert.throws(()=>parseDelta(delta()));
  assert.throws(()=>parseDelta(delta([alias],[],Date.now()+86400000)));
  assert.throws(()=>parseDelta(delta([{from:'Ｃ',to:'c'}])));
  assert.throws(()=>parseDelta(delta([],[{left:'Ｃ',right:'c',ignored:true}])));
  assert.throws(()=>parseDelta(delta([{from:'a\nb',to:'ab'}])));
  const memory=reduceRecords([{id:'c',data:delta([{from:'白裙',to:'白色裙子'}],[],10)},
    {id:'b',data:delta([alias],[],10)},{id:'a',data:delta([{from:'白裙子',to:'裙'}],[],10)}]);
  assert.equal(memory.normalized.get(alias.from),'白色裙子');
  const routes=[{field:'host',value:'example.org',collectionId:'host'},{field:'format',value:'PNG',collectionId:'png'}];
  for (const [host,target] of [['sub.example.org','host'],['notexample.org','png']]) {
    const input={sourceURL:'https://'+host+'/page',filename:'test.png',collectionIds:[]};
    applyRules(input,{...memory,routes},[{id:'host'},{id:'png'}]);
    assert.deepEqual(input.collectionIds,[target]);
  }
});

test('alias text is searchable in both directions and exclusions apply after AI',async()=>{
  const window={jiancang:{tagMemory:async()=>({resolved:[alias],excludedPairs:[pair]})}};
  vm.runInNewContext(await fs.readFile(path.join(__dirname,'../ui/tag-memory.js'),'utf8'),{window});
  await window.tagMemory.load([{id:'lib'}]);
  assert.match(window.tagMemory.searchText({sourceLibraryId:'lib',tags:['白裙']}),/白裙子/);
  assert.match(window.tagMemory.searchText({sourceLibraryId:'lib',tags:['白裙子']}),/^白裙\0/);
  assert.equal(window.tagMemory.searchText({sourceLibraryId:'another',tags:['白裙']}),'');
  const chosen=window.tagMemory.suggestions([{tags:['高调光','高调'],source:'ai'},{tags:['白裙','白裙子'],target:'白裙子'}],await window.jiancang.tagMemory());
  assert.equal(chosen.length,1);
  assert.equal(chosen[0].target,'白裙');
});

test('collector distinguishes format, shape, resource ID, album index and crop but groups sizing variants',async()=>{
  const source=await fs.readFile(path.join(__dirname,'../browser-extension/collector.js'),'utf8');
  const api=vm.runInNewContext(source.slice(source.indexOf('function variantKey('),source.indexOf('function collectBatchImages('))+'\n({variantKey,batchMatch})',{URL});
  const photo={url:'https://img.example/a.jpg?id=7&w=500',width:720,height:1300};
  const identity=url=>api.variantKey({...photo,url});
  assert.equal(identity(photo.url),identity('https://img.example/a.jpg?w=800&id=7'));
  assert.notEqual(identity(photo.url),identity(photo.url+'&crop=cover'));
  assert.notEqual(identity(photo.url),identity('https://img.example/a.jpg?id=8&w=500'));
  assert.notEqual(identity(photo.url),api.variantKey({...photo,postIndex:2}));
  assert(api.batchMatch(photo,600,'tall','jpg'));
  assert(!api.batchMatch(photo,800,'tall','jpg'));
  assert(!api.batchMatch(photo,0,'tall','png'));
  assert(!api.batchMatch(photo,0,'wide','jpg'));
});
