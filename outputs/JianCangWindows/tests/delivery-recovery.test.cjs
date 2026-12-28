'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {validateRecovery, recoveryAdvice} = require('../ui/structured-export.js');

test('refuse stale or damaged checkpoints before opening the destination dialog', () => {
  const task = {id:'abc', refs:[{id:'item'}]};
  const target = {leaf:'见藏导出-2026', digest:'d'.repeat(64)};
  validateRecovery('abc', task);
  validateRecovery('abc', {...task, target});
  for (const invalid of [{id:'def'}, {refs:[]}, {target:{}}, {target:{...target,leaf:'见藏导出/../x'}},
    {target:{...target,digest:'short'}}, {target:{...target,leaf:'见藏导出\\x'}}]) {
    assert.throws(() => validateRecovery('abc',{...task,...invalid}), /记录/);
  }
});

test('provide change and capacity guidance for all failures including collapsed rows', () => {
  const failed = Array.from({length:81}, () => ({name:'secret',message:'missing'}));
  assert.equal(recoveryAdvice(failed),'');
  failed.push({message:'目标空间不足，已保留进度。'});
  for (let i=0;i<2;i++) failed.push({message:'已交付文件或原件版本发生变化，未覆盖。请核对后重试。'});
  const message = recoveryAdvice(failed);
  assert.match(message,/2 份.*备份.*释放空间/);
  assert.doesNotMatch(message,/secret/);
});
