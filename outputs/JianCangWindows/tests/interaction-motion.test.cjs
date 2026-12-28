'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  const listeners = {};
  const query = {matches:false, addEventListener(type,fn) { listeners[type] = fn; }};
  const context = {
    window:{},document:{getElementById(){return null;},addEventListener(){}},
    matchMedia:()=>query,performance,structuredClone,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui/interaction-motion.js'),'utf8'),context);
  return {motion:context.window.jcInteractions,reduce(){query.matches=true;listeners.change();}};
}
function source() {
  const classes = new Set();
  const image = {
    isConnected:true,classList:{contains:()=>false},animations:[],
    animate(frames) {
      const animation={frames,finished:new Promise(()=>{}),cancel(){this.cancelled=true;}};
      this.animations.push(animation);
      return animation;
    },
  };
  const card = {
    classList:{add:key=>classes.add(key),remove:key=>classes.delete(key),contains:key=>classes.has(key)},
    querySelector(selector){return selector.includes('img')?image:null;},
  };
  return {card,image,lifted:()=>classes.has('asset-drag-source')};
}

test('late native completion cannot release the replacement drag on the same card',()=>{
  const {motion}=fixture();
  const first=source(),other=source();
  const oldDone=motion.drag.lift(new Set([first.card,other.card]));
  const newDone=motion.drag.lift(new Set([first.card]));
  oldDone('cancelled');
  assert.ok(first.lifted());
  assert.ok(!other.lifted());
  assert.equal(first.image.animations.length,0);
  newDone('dropped');
  oldDone('failed');
  assert.ok(!first.lifted());
  assert.equal(first.image.animations.length,1);
});
test('thumbnail motion skips overscan and is capped at twelve concurrent images',()=>{
  const {motion}=fixture();
  const cards=Array.from({length:22},source);
  for(const {card,image} of cards) {
    motion.thumbnail(card,image);
    assert.equal(image.animations.length,0);
    motion.cardVisible(card,true);
    motion.thumbnail(card,image);
  }
  assert.equal(cards.filter(c=>c.image.animations.length).length,12);
});
test('runtime reduced-motion change cancels feedback without disturbing lift ownership',()=>{
  const {motion,reduce}=fixture();
  const {card,image,lifted}=source();
  motion.cardVisible(card,true);
  motion.selectCard(card);
  const restore=motion.drag.lift(new Set([card]));
  reduce();
  assert.ok(lifted());
  assert.ok(image.animations[0].cancelled);
  restore('cancelled');
  motion.selectCard(card);
  assert.ok(!lifted());
  assert.equal(image.animations.length,1);
});
