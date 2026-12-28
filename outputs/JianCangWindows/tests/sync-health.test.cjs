'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { filter, summarize, problems } = require('../ui/sync-health.js');
const item = (name, originalHealth, fields = {}) => ({ name, originalHealth, kind: 'image', extension: 'jpg',
  available: true, syncPreview: 'present', id: 'd'.repeat(64), ...fields });

test('original health separates verified files, problems, previews, skipped files and repaired results', () => {
  const source = { assets: [
    item('春天', 'missing', { available: false }), item('朦胧', 'mismatch'), item('远山', 'unreadable'),
    item('DAY.JPG', 'reconnected'), item('云', 'cloud'), item('蓝天', 'oversized'), item('风', undefined),
    item('海', 'verified', { syncPreview: 'placeholder' }), item('deleted', 'missing', { trashed: true }),
    item('link', 'missing', { kind: 'link' }),
  ] };
  const report = summarize(source);
  assert.equal(summarize(source), report);
  assert.equal(report.total, 8);
  assert.equal(report.disconnected, 3);
  assert.equal(report.reconnected, 1);
  assert.equal(filter(report, 'all', '').length, 8);
  assert.equal(filter(report, 'issues', '  天  ').length, 1);
  assert.equal(filter(report, 'reconnected', 'day.jpg')[0].name, 'DAY.JPG');
  assert.equal(filter(report, 'preview', '海.jpg').length, 1);
  assert.equal(filter(report, 'issues', 'DAY').length, 0);
  assert.equal(filter(report, 'unchecked', '')[0].name, '风.jpg');
});

test('problem list includes every filtered issue and excludes local paths, URLs, unrelated metadata and control codes', () => {
  const assets = Array.from({length: 110}, (_, i) => item('作品'+i, 'missing',
    { originalPath:'F:\\secret', sourceURL:'https://x.invalid/private', note:'secret' }));
  for (const path of ['/Users/private/file', 'F:\\private\\file', 'https://private/?token=ABC', 'name\nprivate'])
    assets.push(item(path, 'mismatch'));
  assets.push(item('private', 'verified'), item('private', 'reconnected'));
  const report = summarize({ assets });
  const lines = problems(filter(report, 'all', ''));
  assert.equal(lines.length, 114);
  assert.equal(problems(filter(report, 'missing', '作品')).length, 110);
  assert.doesNotMatch(lines.join(' '), /private|secret|ABC|Users|\n/);
  assert.match(lines[0], /作品0.jpg · dddddddddd · 原件路径缺失/);
});

test('large report search keeps restricted results independent of the visible page', () => {
  const report = summarize({ assets: Array.from({length: 10000}, (_, i) =>
    item('巡检' + i, i % 5 ? 'verified' : 'missing')) });
  for (let n = 0; n < 30; ++n) {
    assert.equal(filter(report, 'issues', 'JPG').length, 2000);
    assert.equal(filter(report, 'all', '巡检9999').length, 1);
  }
});

test('each actionable total matches the drill-down, including preview overlap', () => {
  const { shortcuts, advice } = require('../ui/sync-health.js');
  const report = summarize({assets: [
    item('private', 'cloud'), item('b', 'mismatch', { syncPreview:'placeholder' }),
    item('c', 'missing'), item('d', 'mismatch'), item('e','reconnected'), item('f','verified'),
    item('trash','mismatch',{trashed:true}),
  ]});
  assert.deepEqual(shortcuts(report).map(s => s.mode), ['mismatch', 'missing','cloud','preview']);
  for (const entry of shortcuts(report)) assert.equal(entry.count, filter(report,entry.mode,'').length);
  assert.match(advice('mismatch'), /不要.*覆盖/);
  assert.doesNotMatch(JSON.stringify(shortcuts(report)), /private|trash/);
});
