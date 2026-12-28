'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parse, pack, region} = require('../ui/artwork-review.js');
const hash = 'a'.repeat(64);
const note = {id:'cf6f9fe8-8246-4a5c-b4c2-605dbd08ded0',text:'改动此处'};
const box = {x:.2,y:.7,boxWidth:.3,boxHeight:.4};
const file = point => JSON.stringify(pack({[hash]:{status:'pending',isFinal:false,notes:[{...note,...point}]}}));
test('review keeps Apple region geometry through edit and export, alongside legacy points and timecodes', () => {
  for (const point of [box, {x:1,y:1}, {ms:0}, {}, {x:.5,y:.5,boxWidth:1,boxHeight:1}]) {
    const rows = parse(file(point));
    rows[hash].notes[0].text = '已核对';
    assert.deepEqual(parse(JSON.stringify(pack(rows)))[hash].notes[0], {...note,...point,text:'已核对'});
  }
});
test('incomplete, negative, off-image and mixed time/region notes are rejected', () => {
  for (const bad of [{boxWidth:null},{boxHeight:0},{boxWidth:1.2},{x:.13},{y:.96},{x:null,y:null,ms:123},{boxWidth:'0.2'}])
    assert.throws(()=>parse(file({...box,...bad})), /审片文件无效/);
});
test('drawing backwards produces a normalized center and extents', () => {
  const corner={x:1,y:.75}, origin={x:.25,y:0};
  assert.deepEqual(region(corner,origin),{x:.625,y:.375,boxWidth:.75,boxHeight:.75});
  assert.deepEqual(region(corner,origin),region(origin,corner));
});
