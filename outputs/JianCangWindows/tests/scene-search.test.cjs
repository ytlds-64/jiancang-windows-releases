'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const smart = require('../ui/smart-curation.js');
const { sceneMatches, sceneKey, validScene, timecode, relevance } = require('../ui/natural-image-search.js');

test('palette coverage includes small swatches and distinguishes dark brown from orange', () => {
  const row = { palette: ['#87543b', '#e18845'], paletteWeights: [.6, .27],
    colorTail: [['#795039', .08], ['#00ff00', .05]] };
  assert.equal(smart.shadeOf(row.palette[0]), 'brown');
  assert.equal(smart.shadeOf(row.palette[1]), 'orange');
  assert.equal(smart.colorCoverage(row, { color: 'brown' }), 68);
  assert.equal(smart.colorCoverage(row, { colors: ['brown', 'orange'] }), 95);
  assert.equal(smart.colorCoverage(row, {}, hex => hex === '#795039'), 8);
  assert.equal(smart.colorCoverage({ palette: row.palette }, { color: 'brown' }), 0);
  assert(smart.localMatcher('棕色')({}, { primaryColor: row.palette[0] }));
});

test('local exclusion keeps embedded filename hyphens literal', () => {
  const match = smart.localMatcher('ABC-123 -草稿');
  assert(match({ name: 'ABC-123.jpg' }));
  assert(!match({ name: 'ABC-012.jpg' }));
  assert(!match({ name: 'ABC-123.jpg', tags: ['草稿'] }));
  assert(!smart.localMatcher('-草稿')({ name: 'hello.jpg' }));
});

test('a video scene needs color and OCR evidence on the same shot', () => {
  const frames = [{ start: 0, seconds: 1, end: 2, primaryColor: '#ff0000', text: '欢迎', ocrStatus: 'done' },
    { start: 2, seconds: 3, end: 4, primaryColor: '#0000ff', text: '购物', ocrStatus: 'done' },
    { start: 4, seconds: 5, end: 6, primaryColor: '#0000ff', text: '欢迎', ocrStatus: 'failed' }];
  const reference = { registrationId: 'r', assetId: 'v', revision: 'one' };
  const hits = phrase => sceneMatches({ name: 'test' }, reference, { frames },
    frame => smart.shadeOf(frame.primaryColor) === 'blue', smart.localMatcher(phrase), phrase, [], () => '');
  assert.equal(hits('欢迎').length, 0);
  assert.equal(hits('蓝色').length, 2);
  const [hit] = hits('购物');
  assert.deepEqual(hit.scene, { start: 2, seconds: 3, end: 4 });
  assert.equal(hit.description, '购物');
  assert.notEqual(sceneKey(reference, hit.scene), sceneKey({ ...reference, revision: 'two' }, hit.scene));
  assert.notEqual(sceneKey(reference, hit.scene), sceneKey(reference, frames[0]));
  assert(!validScene({ start: 0, seconds: -1, end: 4 }));
  assert(!validScene({ start: 3, seconds: 4, end: 2 }));
  assert(!validScene({ start: 3, seconds: Infinity, end: Infinity }));
  assert.equal(timecode(hit.scene.seconds), '00:03');
  assert.equal(timecode(3661.238), '1:01:01.24');
});

test('local relevance combines image similarity with exact metadata', () => {
  const rank = (asset, score) => relevance(asset, '海岸', true, score);
  assert(rank({ name: '海岸' }, .3) > rank({ name: '海岸线' }, .3));
  assert(rank({ tags: ['海岸'] }, .9) > rank({ name: '海岸' }, .1));
  assert.equal(rank({ name: '海岸线' }, NaN), rank({ name: '海岸线' }, 0));
});
