'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdir, mkdtemp, realpath, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { create, decode } = require('../ui/handoff.js');
const { writeStudio, listStudio } = require('../studio-sync.cjs');

const assetID = 'a'.repeat(64);
const position = { version: 1, assetID, updatedMS: 1700000000000, platform: 'iPad', minimumRating: 3,
  favoritesOnly: false, kind: 'video', orientation: 'portrait', collectionID: randomUUID(), seconds: 34.25 };

test('reads Apple positions, ignores malformed data and rejects unknown versions', () => {
  const { version, ...rest } = position;
  assert.deepEqual(decode(JSON.stringify(position)), rest);
  for (const patch of [{ version: 2 }, { platform: 'other' }, { assetID: '../../asset' }, { updatedMS: Date.now() + 86400000 }]) {
    assert.equal(decode(JSON.stringify({ ...position, ...patch })), null);
  }
  assert.equal(decode(null), null);
  assert.equal(decode('not json'), null);
});

test('format 6 sidecars isolate libraries, kinds, revisions and devices', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'jiancang-handoff-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'blobs'));
  const entry = { root, libraryId: randomUUID() }, writer = randomUUID(), other = randomUUID();
  await writeFile(path.join(root, 'library.json'), JSON.stringify({ format: 'com.materialshelf.directory-sync',
    libraryID: entry.libraryId, createdAt: 1, version: 6, namingDeviceID: writer }));
  const saved = await writeStudio(entry, writer, 'continuity', null, writer, JSON.stringify(position), null);
  await writeStudio(entry, other, 'continuity', null, other, JSON.stringify({ ...position, platform: 'Mac' }), null);
  const selection = JSON.stringify({ version: 1, selectedIDs: [assetID] });
  await writeStudio(entry, writer, 'picking-progress', null, writer, selection, null);
  assert.equal((await listStudio(entry, 'continuity')).length, 2);
  assert.equal((await listStudio(entry, 'picking-progress'))[0].payload, selection);
  assert.deepEqual(await listStudio(entry, 'shortlist'), []);
  await assert.rejects(writeStudio(entry, writer, 'continuity', null, writer, saved.payload, null));
  await assert.rejects(listStudio({ ...entry, libraryId: randomUUID() }, 'continuity'));
  await assert.rejects(listStudio(entry, 'picking-progress', '../'));
});

test('publishes only by opt in, excludes searches, debounces and cancels on disconnect', async t => {
  const storage = new Map(), writes = [];
  Object.defineProperty(global, 'localStorage', { value: { getItem: k => storage.get(k) }, configurable: true });
  t.after(() => Reflect.deleteProperty(global, 'localStorage'));
  const source = { libraryId: randomUUID(), id: 'registration', syncWritable: true };
  let connected = true;
  const asset = { kind: 'image', sourceLibraryId: source.id, sourceAssetId: assetID, id: 'registration:' + assetID };
  const controller = create({
    bridge: { studioList: async () => [], studioWrite: async (...args) => writes.push(args) },
    view: () => ({ section: 'collection', collectionId: 'registration:album', query: 'private', advanced: { rating: '3' } }),
    getLibraries: () => connected ? [source] : []
  });
  controller.remember(asset);
  assert.equal(controller.enabled(source), false);
  storage.set('jiancang.handoff.v1.' + source.libraryId, randomUUID());
  controller.remember(asset);
  controller.remember({ ...asset, kind: 'video', sourceAssetId: 'b'.repeat(64) });
  controller.videoTime(asset.id, 2.15);
  controller.saveSelection(source, randomUUID(), new Set([assetID]));
  await new Promise(resolve => setTimeout(resolve, 850));
  assert.equal(writes.length, 2);
  const payload = writes.find(row => row[1] === 'continuity')[4];
  assert.ok(!payload.includes('private'));
  assert.equal(decode(payload).assetID, 'b'.repeat(64));
  assert.equal(decode(payload).collectionID, 'album');
  assert.equal(decode(payload).seconds, 2.15);
  assert.equal(decode(payload).minimumRating, 3);
  controller.remember(asset);
  connected = false;
  await new Promise(resolve => setTimeout(resolve, 850));
  assert.equal(writes.length, 2);
});

test('pending batches resume by content version only, ignore ordinary lists, invalid or obsolete records', () => {
  const { pendingBatches } = require('../ui/handoff.js');
  const entry = { assetID, title: '素材 1' };
  const stamp = { version: 1, updatedMS: Date.now(), platform: 'iPhone' };
  const row = (batch, entries = [entry]) => ({ id: randomUUID(), payload: JSON.stringify({ title: '待整理', entries, batch }) });
  const valid = row(stamp), older = row({ ...stamp, updatedMS: stamp.updatedMS - 1000, platform: 'Windows' });
  const results = pendingBatches([row(undefined), row({ ...stamp, version: 2 }), row(stamp, []),
    row({ ...stamp, platform: 'C:/secret' }), row({ ...stamp, updatedMS: Date.now() + 86400000 }),
    row(stamp, [{ assetID:'../../file' }]), row(stamp, [entry, entry]), { payload: 'oops' }, older, valid]);
  assert.deepEqual(results.map(r => r.id), [valid.id, older.id]);
  assert.deepEqual(results[0], { id: valid.id, platform: 'iPhone', updatedMS: stamp.updatedMS, ids: [assetID] });
  assert.equal(pendingBatches(Array.from({ length:25 }, () => row(stamp))).length, 20);
});

test('offline continuity replay is isolated, skips stale progress, and preserves newer formats', async t => {
  const source = { id: 'local', libraryId: randomUUID(), syncWritable: true };
  const owner = randomUUID(), key = 'jiancang.handoff.v1.' + source.libraryId, slot = key + '.pending.' + owner;
  const values = new Map([[key, owner]]);
  Object.defineProperty(global, 'localStorage', { value: { getItem: k => values.get(k),
    setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) }, configurable: true });
  t.after(() => Reflect.deleteProperty(global, 'localStorage'));
  const wait = () => new Promise(resolve => setTimeout(resolve, 30));
  let remote, offline = true;
  const writes = [];
  const bridge = {
    async studioList() {
      if (offline) throw new Error('offline');
      return remote ? [{ id: owner, payload: JSON.stringify(remote), token: 't' }] : [];
    },
    async studioWrite(...args) { writes.push(args); }
  };
  const controller = create({ bridge, getLibraries: () => [source] });
  const local = { ...position, platform: 'Windows', updatedMS: Date.now() };
  values.set(slot, JSON.stringify({ ...local, query: 'secret' }));
  controller.retryPending();
  await wait();
  assert.equal(values.has(slot), true);
  offline = false;
  remote = { ...local, updatedMS: local.updatedMS - 1 };
  controller.retryPending();
  controller.retryPending();
  await wait();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][5], 't');
  assert.equal(writes[0][4].includes('secret'), false);
  assert.equal(values.has(slot), false);
  remote = { ...local, updatedMS: local.updatedMS + 10 };
  values.set(slot, JSON.stringify(local));
  controller.retryPending();
  await wait();
  assert.equal(values.has(slot), false);
  remote = { ...local, version: 2 };
  values.set(slot, JSON.stringify(local));
  controller.retryPending();
  await wait();
  assert.equal(values.has(slot), true);
  assert.equal(writes.length, 1);
  values.delete(key);
  remote = null;
  controller.retryPending();
  await wait();
  assert.equal(writes.length, 1);
});
