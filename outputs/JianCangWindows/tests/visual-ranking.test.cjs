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

// Isolate the product's instant-search loop; the fake job returns an upgraded
// local descriptor instead of requiring real image files or a desktop process.
async function runReferenceSearch(root,input,mode='similar',legacy=true){
 const fs=require('node:fs');
 const text=fs.readFileSync(root+'/ui/visual-tools.js','utf8');
 const code=text.slice(text.indexOf('    function usableAssets()'),text.indexOf('    const matchMode = choice('))+
 text.slice(text.indexOf('    const pause = ms =>'),text.indexOf('    async function analyze(withText'));
 const rows=input.map((r,i)=>({...r,id:String(i),revision:1}));
 const records = new Map(),calls=[];
 const assets=rows.map(({id,revision})=>({id,revision,name:'example'+id,kind:'image',available:true}));
 const smart=require(root+'/ui/smart-curation.js');
 const scope={window:{jiancangTauriPlatform:{},jianCangRanking:require(root+'/ui/visual-ranking.js')},smart,
  getAssets:()=>assets,refFor:a=>a,refKey:r=>r.id,records,failedRecords:new Map(),options:{},matchMode:{select:{value:mode}},combineMode:{select:{value:'any'}},dialogSession:0,similar:null,
  renderChips(){},onChange(){},untilStarted:false,job:null,scheduleAnalysis(){},notify(msg){if(!msg.includes('未找到'))throw Error(msg)},
  colorChannels:x=>x.slice(1).match(/../g).map(t=>parseInt(t,16)),shadeOf:()=>0,hexColor:x=>x,
  bridge:{async visualLookup(batch){return batch.map(a=>({...rows[Number(a.id)]}))}, async startVisual(batch){calls.push(...batch.map(a=>a.id));return {status:'completed',jobId:'local'}}}};
 const api=Function('scope','with(scope){'+code+'; return {instant,unpack}}')(scope);
 for(const row of rows){
   const entry={...row};
   if(legacy){delete entry.paletteWeights;delete entry.colorTail;}
   records.set(row.id,api.unpack(entry));
 }
 await api.instant(assets[0]);
 return {hits:[...scope.similar.ranks.keys()],calls};
}

test('legacy reference and candidates are upgraded once on demand without touching strict searches',async()=>{
  const root=require('node:path').join(__dirname,'..');
  const sample={regions:Array(16).fill(113),palette:['#edf2ef'],paletteWeights:[1],flat:false};
  const images=['0000000000000000','ffffffff00000000'].map(visualHash=>({...sample,visualHash}));
  assert.deepEqual(await runReferenceSearch(root,images),{hits:['1'],calls:['0','1']});
  assert.deepEqual(await runReferenceSearch(root,images,'strict'),{hits:[],calls:[]});
  assert.deepEqual(await runReferenceSearch(root,images,'similar',false),{hits:['1'],calls:[]});
});
