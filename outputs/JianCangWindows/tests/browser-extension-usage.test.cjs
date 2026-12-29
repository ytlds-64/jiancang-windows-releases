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
  executeScript = async () => [], fetchImage, hasPermission, targetOffline = false, session = {}, runtimeVersion, inspectTargets,
} = {}) {
  const script = await fs.readFile(extension, 'utf8');
  const event = { addListener() {} };
  const sender = { id: 'test-extension', url: pageURL, tab: { id: 5, title: "冬日写真" }, frameId: 0 };
  let listener;
  const area = store => ({
    get: async key => ({ [key]: structuredClone(store[key]) }),
    set: async values => Object.assign(store, structuredClone(values)),
    remove: async key => { delete store[key]; },
  });
  const chrome = {
    runtime: { id: sender.id, getManifest: () => ({ version: runtimeVersion }), getURL: name => `chrome-extension://${sender.id}/${name}`,
      onInstalled: event, onStartup: event, onMessage: { addListener(fn) { listener = fn; } } },
    storage: { local: area(storage), session: area(session) },
    tabs: { onRemoved: event },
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
        inspectTargets?.(payload);
        if (targetOffline) throw new TypeError('offline');
        return response({ ok: true, confirmedCapture: true, browserReadsImages, libraries, target: target(0, null) });
      }
      return receiptFor(operation, payload, response);
    } });
  return (action, params = {}) => new Promise(resolve => {
    const options = action.startsWith('pending-capture') || action.startsWith('capture-');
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


test('retargeting an offline item checks its receipt before saving and adds it to recent captures', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const id = randomUUID();
  const first = await worker(storage, () => { throw new TypeError('offline'); });
  assert.equal((await image(first, target(0, 'recent'), id)).waiting, true);
  assert.equal((await first('capture-history')).records.length, 0);

  const calls = [];
  const next = await worker(storage, (operation, payload, reply) => {
    calls.push({ operation, ...payload });
    if (operation === 'capture-status') return reply({ ok: false }, 404);
    if (operation === 'capture') return reply({ ok: true, assetId: payload.requestId,
      target: payload.target, destination: '摄影 / 选片' });
    return reply({ ok: true });
  });
  const moved = await next('pending-capture-retry', { id, target: target(1, 'favorite') });
  assert.equal(moved.entries.length, 0);
  assert.deepEqual(calls.map(({ operation, requestId }) => [operation, requestId]), [['capture-status', id], ['capture', id]]);
  assert.deepEqual(calls[1].target, target(1, 'favorite'));
  const { records: [record] } = await next('capture-history');
  assert.equal(record.destination, '摄影 / 选片');
  assert.equal(record.canLocate, true);
  assert.equal((await next('capture-locate', { id })).ok, true);
  assert.deepEqual(calls[2], { operation: 'locate', requestId: id });
  storage.captureToken = 'b'.repeat(43);
  assert.equal((await next('capture-history')).records[0].canLocate, false);
  assert.equal((await next('capture-locate', { id })).ok, false);
  assert.equal(calls.length, 3);
});

test('selected batch images can be restored on another page of the same site and keep their original source', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const session = {};
  const first = await worker(storage, () => assert.fail('drafts do not trigger captures'), { session });
  const pageURL = 'https://example.invalid/album?photo=1';
  const url = 'https://example.invalid/photo.jpg';
  await first('batch-draft', { images: [{ url, pageURL, width: 2000, height: 1600 },
    { url: 'blob:https://example.invalid/photo', width: 512, height: 512 }] });
  const second = await worker(storage, (operation, payload, reply) => {
    assert.equal(operation, 'capture');
    assert.equal(payload.pageURL, pageURL);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  }, { session, pageURL: 'https://example.invalid/album?photo=2' });
  const restored = await second('batch-draft');
  assert.equal(restored.images.length, 1);
  assert.equal(restored.images[0].pageURL, pageURL);
  assert.equal((await second('image', { ...restored.images[0], target: target(0, null), batch: true })).ok, true);
  const anotherSite = await worker(storage, () => assert.fail('drafts do not trigger captures'), { session, pageURL: 'https://example.com/' });
  assert.equal((await anotherSite('batch-draft')).images.length, 0);
});

test('failed-only retry preserves waiting items and labels the work in flight', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const waiting = randomUUID();
  const failed = randomUUID();
  const selected = target(0, 'recent');
  const started = Promise.withResolvers();
  const complete = Promise.withResolvers();
  let recovering = false;
  const handled = [];
  const save = await worker(storage, async (operation, payload, reply) => {
    if (!recovering && payload.requestId === waiting) throw new TypeError('offline');
    if (!recovering || operation === 'capture-status') return reply({ ok: false, message: '读取失败' }, 422);
    handled.push(payload.requestId);
    started.resolve();
    await complete.promise;
    return reply({ ok: true, assetId: failed, target: selected });
  });
  assert.equal((await image(save, selected, waiting)).waiting, true);
  assert.equal((await image(save, selected, failed)).ok, false);
  const phases = result => Object.fromEntries(Array.from(result.entries, item => [item.id, item.state]));
  assert.deepEqual(phases(await save('pending-captures')), { [waiting]: 'waiting', [failed]: 'failed' });

  recovering = true;
  const retry = save('pending-captures-retry-failed');
  await started.promise;
  assert.deepEqual(phases(await save('pending-captures')), { [waiting]: 'waiting', [failed]: 'saving' });
  complete.resolve();
  assert.deepEqual(phases(await retry), { [waiting]: 'waiting' });
  assert.deepEqual(handled, [failed]);
});

test('collector forwards image description, page title and separate batch order without inventing a post position', async () => {
  const received = [];
  const save = await worker({ captureToken: 'synthetic' }, (_, payload, reply) => {
    received.push(payload);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  });
  await save('targets');
  await save('image', { url: 'https://example.invalid/a.jpg', target: target(0, 'parent'),
    name: '蓝围巾', batch: true, batchIndex: 2, requestId: randomUUID() });
  const item = received.find(row => row.kind === 'image');
  assert.equal(item.title, '蓝围巾');
  assert.equal(item.pageTitle, '冬日写真');
  assert.equal(item.batchIndex, 2);
  assert.equal(item.postIndex, undefined);
});

test('retry after an in-page post switch keeps only a same-origin original page and title', async () => {
  const received = [];
  const pageURL = 'https://example.invalid/posts/2';
  const save = await worker({ captureToken: 'synthetic' }, (operation, payload, reply) => {
    if (operation === 'capture-status') return reply({ ok: false }, 404);
    received.push(payload);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  }, { pageURL });
  await save('targets');
  for (const original of ['https://example.invalid/posts/1', 'https://other.invalid/posts/1']) {
    await save('image', { url: 'https://example.invalid/a.jpg', target: target(0, 'parent'),
      pageURL: original, originalTitle: '🍃☀️🐈', retry: true, requestId: randomUUID() });
  }
  assert.deepEqual(received.filter(row => row.kind === 'image').map(row => [row.pageURL, row.pageTitle]),
    [['https://example.invalid/posts/1', '🍃☀️🐈'], [pageURL, '冬日写真']]);
});

test('dragged Douyin feed images retain the active work title, note, position and permalink', async () => {
  const received = [];
  const pageURL = 'https://www.douyin.com/follow';
  const sourceLink = 'https://www.douyin.com/note/7123456789012345678';
  const save = await worker({ captureToken: 'synthetic' }, (operation, payload, reply) => {
    if (operation === 'capture-status') return reply({ ok: false }, 404);
    received.push(payload);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  }, { pageURL });
  await save('targets');
  await save('image', { url: 'https://cdn.example.com/sample~tplv-dy-aweme-images-v2_1920_1440_q75.webp',
    sourceLink, target: target(0, 'parent'), name: '雨后的海岸。', postNote: '雨后的海岸。#海边',
    postIndex: 2, requestId: randomUUID() });
  const item = received.find(row => row.kind === 'image');
  assert.equal(item.title, '雨后的海岸。');
  assert.equal(item.postNote, '雨后的海岸。#海边');
  assert.equal(item.sourceLink, sourceLink);
  assert.equal(item.pageURL, pageURL);
  assert.equal(item.postIndex, 2);
  assert.equal(item.batchIndex, undefined);
});

test('connection check reports the running extension version from the browser', async () => {
  let version;
  const send = await worker({captureToken: 'a'.repeat(43)}, () => assert.fail('unexpected request'), {
    runtimeVersion: '1.4.11', inspectTargets: payload => { version = payload.extensionVersion; },
  });
  assert.equal((await send('capture-connection-check')).ok, true);
  assert.equal(version, '1.4.11');
});

test('Douyin recommendation slide 07 preserves very short, joined or inline emoji descriptions', async () => {
  const received = [];
  const pageURL = 'https://www.douyin.com/?recommend=1';
  const save = await worker({ captureToken: 'synthetic' }, (operation, payload, reply) => {
    if (operation === 'capture-status') return reply({ ok: false }, 404);
    received.push(payload);
    return reply({ ok: true, assetId: payload.requestId, target: payload.target });
  }, { pageURL });
  await save('targets');
  for (const [name, postNote, expected] of [
    ['🍃☀️🐈', '🍃☀️🐈', '🍃☀️🐈'], ['海', '海', '海'], ['', '👩‍🎨 #画画', '👩‍🎨'],
  ]) {
    await save('image', { url: 'https://cdn.example.com/sample~tplv-dy-aweme-images-v2_1920_1440_q75.webp',
      name, postNote, target: target(0, 'parent'), postIndex: 7, requestId: randomUUID() });
    const item = received.at(-1);
    assert.equal(item.title, expected);
    assert.equal(item.postNote, postNote);
    assert.equal(item.pageURL, pageURL);
    assert.equal(item.postIndex, 7);
  }
});

test('a live drag receipt may locate only its own saved item and only offers rename for fallback titles', async () => {
  const storage = { captureToken: 'a'.repeat(43) };
  const calls = [];
  let title = '抖音图文-07';
  const run = await worker(storage, (op, body, reply) => {
    if (op === 'capture') return reply({ ok: true, title, assetId: body.requestId, target: body.target });
    if (op === 'locate') calls.push(body);
    return reply({ ok: true });
  });
  const save = async requestId => run('image', { url: 'https://example.invalid/photo.jpg', target: target(0, null), requestId });
  const first = randomUUID(), second = randomUUID();
  assert.equal((await save(first)).canEditTitle, true);
  title = '🍃☀️🐈-07';
  assert.equal((await save(second)).canEditTitle, false);
  const locate = requestId => run('locate', { requestId, editTitle: true });
  assert.equal((await locate(randomUUID())).ok, false);
  assert.equal((await locate(first)).ok, true);
  assert.equal((await locate(second)).ok, true);
  assert.deepEqual(calls, [{ requestId: first, editTitle: true }, { requestId: second }]);
  storage.captureToken = 'b'.repeat(43);
  assert.equal((await locate(first)).ok, false);
  assert.equal(calls.length, 2);
});
