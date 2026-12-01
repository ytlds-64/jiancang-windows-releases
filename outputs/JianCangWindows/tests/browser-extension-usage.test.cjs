'use strict';

const assert = require('node:assert/strict');
const { randomUUID, webcrypto } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const extension = path.join(__dirname, '..', 'browser-extension', 'background.js');
const collections = [
  { id: 'parent', name: '摄影', parentId: null },
  { id: 'recent', name: '新采集', parentId: null },
  { id: 'favorite', name: '选片', parentId: 'parent' },
  { id: 'untouched', name: '其他', parentId: null },
];
const libraries = ['first', 'second'].map(targetId => ({ targetId, libraryId: 'shared-library-id', collections }));
const target = (index, collectionId) => ({ targetId: libraries[index].targetId, libraryId: libraries[index].libraryId, collectionId });

async function worker(storage, receiptFor, {
  pageURL = 'https://example.invalid/album', browserReadsImages = false,
  executeScript = async () => [], fetchImage, hasPermission, targetOffline = false,
} = {}) {
  const script = await fs.readFile(extension, 'utf8');
  const event = { addListener() {} };
  const sender = { id: 'test-extension', url: pageURL, tab: { id: 5 }, frameId: 0 };
  let listener;
  const chrome = {
    runtime: { id: sender.id, getURL: name => `chrome-extension://${sender.id}/${name}`,
      onInstalled: event, onStartup: event, onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: {
      get: async key => ({ [key]: structuredClone(storage[key]) }),
      set: async values => Object.assign(storage, structuredClone(values)),
    } },
    permissions: { onAdded: event, onRemoved: event, contains: async rule => hasPermission?.(rule) ?? false },
    alarms: { onAlarm: event, get: async () => ({}) },
    action: { onClicked: event, setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} }, contextMenus: { onClicked: event },
    scripting: { executeScript },
  };
  const response = (result, status = 200) => ({ ok: status === 200, status, json: async () => structuredClone(result) });
  runInNewContext(script, { chrome, URL, AbortSignal, Blob, btoa, TextEncoder,
    crypto: { randomUUID, subtle: webcrypto.subtle }, setTimeout: setImmediate, clearTimeout: clearImmediate,
    fetch: async (url, input) => {
      if (fetchImage && new URL(url).hostname !== '127.0.0.1') return fetchImage(String(url), input);
      const operation = new URL(url).pathname.split('/').at(-1);
      const payload = JSON.parse(input.body);
      if (operation === 'targets') {
        if (targetOffline) throw new TypeError('offline');
        return response({ ok: true, confirmedCapture: true, browserReadsImages, libraries, target: target(0, null) });
      }
      return receiptFor(operation, payload, response);
    } });
  return (action, params = {}) => new Promise(resolve => {
    const options = action.startsWith('pending-capture');
    const origin = options ? { ...sender, url: chrome.runtime.getURL('options.html') } : sender;
    assert.equal(listener({ type: 'jiancang:' + (options ? '' : 'collector-') + action, ...params }, origin, resolve), true);
  });
}

function image(save, explicit, requestId = randomUUID(), retry = false) {
  return save('image', { url: 'https://example.invalid/photo.jpg', target: explicit, requestId, retry, batch: true });
}

const collectionIDs = library => Array.from(library.collections, collection => collection.id);

test('offline captures survive a worker restart, retain their selected destination and reconcile the same request receipt', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const requestId = randomUUID();
  const selected = target(1, 'favorite');
  const offline = () => { throw new TypeError('desktop closed'); };
  const first = await worker(storage, offline);
  await first('targets');
  const reopenedOffline = await worker(storage, offline, { targetOffline: true });
  assert.equal((await reopenedOffline('targets')).offline, true);
  assert.equal((await image(reopenedOffline, selected, requestId)).waiting, true);
  assert.equal((await reopenedOffline('pending-captures')).entries[0].id, requestId);
  const received = [];
  const next = await worker(storage, (operation, payload, reply) => {
    received.push({ operation, ...payload });
    if (operation === 'capture-status') return reply({ ok: false }, 404);
    return reply({ ok: true, assetId: requestId, target: selected, message: '已保存' });
  });
  assert.equal((await next('pending-captures-resume')).entries.length, 0);
  assert.deepEqual(received.map(entry => entry.operation), ['capture-status', 'capture']);
  assert.equal(received[0].requestId, requestId);
  assert.deepEqual(received[1].target, selected);
  assert.equal((await next('pending-captures-resume')).entries.length, 0);
  assert.equal(received.length, 2);
});

test('a reconnect under another token does not replay existing pending captures', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const first = await worker(storage, () => { throw new TypeError('offline'); });
  const requestId = randomUUID();
  assert.equal((await image(first, target(0, 'parent'), requestId)).waiting, true);
  storage.captureToken = 'b'.repeat(43);
  const next = await worker(storage, () => assert.fail('must not replay against a different connection'));
  assert.equal((await next('pending-captures-resume')).entries[0].error, '原连接已失效。');
  assert.equal((await next('pending-capture-remove', { id: requestId })).entries.length, 0);
});

test('browser collector ranks familiar destinations by count then recency independently for each registered library', async () => {
  const storage = { captureToken: 'synthetic' };
  const finish = (_operation, payload, reply) => reply({ ok: true, assetId: payload.requestId, target: payload.target });
  const save = await worker(storage, finish);
  const empty = await save('targets');
  assert.deepEqual(collectionIDs(empty.libraries[0]), ['parent', 'recent', 'favorite', 'untouched']);
  const captures = await Promise.all([
    image(save, target(0, 'favorite')), image(save, target(0, 'favorite')), image(save, target(0, 'favorite')),
    image(save, target(0, 'recent')), image(save, target(0, 'recent')), image(save, target(1, 'untouched')),
  ]);
  assert.ok(captures.every(result => result.ok));
  for (let capture = 0; capture < 2; capture++) assert.equal((await image(save, target(0, 'parent'))).ok, true);

  const restarted = await worker(storage, finish);
  const ranked = await restarted('targets', { allowCache: true });
  assert.deepEqual(collectionIDs(ranked.libraries[0]), ['favorite', 'parent', 'recent', 'untouched']);
  assert.deepEqual(collectionIDs(ranked.libraries[1]), ['untouched', 'parent', 'recent', 'favorite']);
  assert.equal(ranked.libraries[0].collections[0].parentId, 'parent');
  assert.deepEqual(ranked.target, target(0, null));
});

test('Xiaohongshu photo capture uses HTTPS and reads image bytes from an authorized CDN when the page read fails', async () => {
  const storage = { captureToken: 'synthetic' };
  const pageURL = 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567';
  const photoURL = 'http://sns-webpic-qc.xhscdn.com/photo!note-preview';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+WQAAAAASUVORK5CYII=', 'base64');
  const received = [];
  const save = await worker(storage, (_operation, payload, reply) => {
    received.push(payload);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  }, {
    pageURL, browserReadsImages: true,
    executeScript: async ({ args }) => {
      assert.deepEqual(Array.from(args), [args[0], false, args[0] === photoURL || args[0] === photoURL + '?bad']);
      return [];
    },
    hasPermission: ({ origins }) => origins.length === 1 && origins[0] === 'https://sns-webpic-qc.xhscdn.com/*',
    fetchImage: (url, options) => {
      assert.equal(url, photoURL.replace('http:', 'https:') + (url.endsWith('?bad') ? '?bad' : ''));
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      const bytes = url.endsWith('?bad') ? '<html>blocked</html>' : png;
      const response = new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } });
      return { ok: response.ok, url, headers: response.headers, body: response.body };
    },
  });

  const payload = { requestId: randomUUID(), target: target(0, null), batch: true };
  assert.equal((await save('image', { ...payload, url: photoURL })).ok, true);
  assert.equal(received[0].pageURL, pageURL);
  assert.equal(received[0].imageData, 'data:image/png;base64,' + png.toString('base64'));
  assert.equal(received[0].resolvedImageURL, photoURL.replace('http:', 'https:'));
  assert.equal((await save('image', { ...payload, url: photoURL + '?bad' })).ok, false);
  assert.equal((await save('image', { ...payload, url: 'https://sns-webpic-qc.xhscdn.com.example.invalid/photo' })).ok, false);
  assert.equal(received.length, 1);
});

test('browser collector records only completed captures with exact confirmed destinations and deduplicates retried receipts', async () => {
  const storage = { captureToken: 'synthetic' };
  const waiting = randomUUID();
  const rejected = randomUUID();
  const awaitingStatus = Promise.withResolvers();
  const completed = Promise.withResolvers();
  const save = await worker(storage, async (operation, payload, reply) => {
    if (payload.requestId === rejected) return reply({ ok: false, message: '采集失败' }, 409);
    if (payload.requestId === waiting) {
      if (operation === 'capture') return reply({ ok: true, pending: true });
      awaitingStatus.resolve();
      await completed.promise;
      return reply({ ok: true, assetId: waiting, target: target(0, 'favorite') });
    }
    return reply({ ok: true, assetId: payload.requestId, target: target(0, null) });
  });

  await save('targets');
  assert.equal((await image(save, target(0, 'recent'), rejected)).ok, false);
  assert.equal((await image(save, target(0, null))).ok, true);
  const capture = image(save, undefined, waiting);
  await awaitingStatus.promise;
  assert.equal(storage.captureDestinationUsage, undefined);
  completed.resolve();
  assert.equal((await capture).ok, true);
  assert.equal((await image(save, undefined, waiting, true)).ok, true);
  const ranked = await save('targets', { allowCache: true });
  assert.deepEqual(collectionIDs(ranked.libraries[0]), ['favorite', 'parent', 'recent', 'untouched']);
  assert.deepEqual(storage.captureDestinationUsage.receipts, [waiting]);
  assert.equal(storage.captureDestinationUsage.destinations[0][1][0], 1);
});
