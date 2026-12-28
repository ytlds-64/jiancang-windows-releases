'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { directMatcher, visualSimilarity } = require('../ui/smart-curation.js');
const { readWorkspace } = require('../ui/studio-documents.js');
test('colour query takes palette area or recognized text independently', () => {
  const white = directMatcher('白色');
  assert(white({}, {palette:['#000000','#ffffff'],paletteWeights:[.81,.19]}));
  assert(white({}, {text:'白色的字',palette:['#222222']}));
  assert(!white({}, {palette:['#222222','#ffffff'],paletteWeights:[.99,.01]}));
  assert(!white({}, {text:'黑色',primaryColor:'#222222'}));
  assert.equal(directMatcher('白色文件.jpg'),null);
});
test('shot, viewpoint and composition use categories, aliases and compound conditions', () => {
  const a={tags:['俯拍','近景','中心构图']};
  for (const word of ['视角','景别','构图','近景俯拍','白色的近景']) {
    assert(directMatcher(word)(a,{primaryColor:'#FFFFFF'}),word);
  }
  assert(!directMatcher('逆光近景')(a));
});
test('changing the pose does not drop a series with consistent light and colour', () => {
  const a={regions:Array(16).fill(122),colors:[[225,210,200]],paletteWeights:[1]};
  assert(visualSimilarity(a,{...a,colors:[[221,211,201]]},32,'similar')>.8);
  assert.equal(visualSimilarity(a,{...a,colors:[[2,6,240]]},0,'similar'),0);
});
test('cross-device project resolves by hash, ignores local settings and rejects corrupt clips', () => {
  const h='e'.repeat(64);
  const doc={version:1,name:'镜头',picks:['apple-id',h],pickHashes:[h,''],apple:{},clips:[
    {sha256:h,assetID:'apple-id',start:1,end:2.4,note:'开场'}]};
  assert.deepEqual(readWorkspace(JSON.stringify(doc)),{name:doc.name,picks:[h,h],clips:doc.clips});
  for(const patch of [{end:0},{sha256:'bad'},{assetID:'../file'},{start:null},{note:'a'.repeat(241)}]) {
    assert.throws(()=>readWorkspace({...doc,clips:[{...doc.clips[0],...patch}]}));
  }
  assert.throws(()=>readWorkspace({...doc,pickHashes:[]}));
});

test('pose changes admit a borderline palette only with independent layout evidence',()=>{
  const a={regions:Array(16).fill(122),colors:[[225,210,200],[10,20,10],[30,160,180]],paletteWeights:[.32,.29,.39]};
  const b={...a,colors:[[225,210,200],[10,20,10],[190,25,100]]};
  const score=visualSimilarity(a,b,32,'similar');
  assert(score>.62 && score<.69);
  assert.equal(visualSimilarity(a,{...b,regions:Array(16).fill(2)},32,'similar'),0);
  assert.equal(visualSimilarity(a,b,40,'similar'),0);
  assert.equal(visualSimilarity(a,{...b,regions:Array(16).fill(100)},32,'similar'),0);
});

test('centered exposure and mirrored layouts recover a shifted palette, without flat or opposing distractors',()=>{
  const regions=[35,67,124,169,44,86,114,160,67,105,122,158,59,96,153,200];
  const a={regions,colors:[[20,100,180],[218,60,30]],paletteWeights:[.52,.48]};
  const b={...a,regions:regions.map(x=>x+30),colors:[[20,100,180],[80,210,60]]};
  const mirror={...b,regions:b.regions.map((_,i)=>b.regions[i^3])};
  assert(visualSimilarity(a,b,24,'similar')>0);
  assert(visualSimilarity(a,mirror,36,'similar')>0);
  assert.equal(visualSimilarity(a,b,24,'strict'),0);
  assert.equal(visualSimilarity(a,b,24,'series'),0);
  assert.equal(visualSimilarity(a,{...b,regions:Array(16).fill(117)},24,'similar'),0);
  assert.equal(visualSimilarity(a,{...b,regions:b.regions.map(x=>x+20)},24,'similar'),0);
  const vertical=regions.map((_,i)=>i<8 ? 62 : 154);
  const up={...a,regions:vertical, paletteWeights:[.81,.19]};
  const down={...b,regions:vertical.slice().reverse(),paletteWeights:[.81,.19]};
  assert.equal(visualSimilarity(up,down,32,'similar'),0);
});
