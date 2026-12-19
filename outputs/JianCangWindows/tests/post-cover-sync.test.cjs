'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdir, mkdtemp, realpath, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { writeStudio, listStudio } = require('../studio-sync.cjs');
const { createSyncedPostCovers, decodeCovers } = require('../ui/handoff.js');
const { create } = require('../ui/photo-stacks.js');

const hash = 'a'.repeat(64), secondHash = 'b'.repeat(64), post = 'dy/123456789';
const entry = { kind: 'jiancang', id: 'reg', status: 'available', libraryId: randomUUID(), format: 6, syncWritable: true };
const storage = () => {
  const items = new Map();
  return { getItem: k => items.get(k), setItem: (k, v) => items.set(k, v) };
};
const key = JSON.stringify([entry.id, post]);
const members = [hash, secondHash].map((sourceAssetId, i) => ({ id: 'local-private-' + i, sourceAssetId,
  sourceLibraryId: entry.id, sourceURL: 'https://www.douyin.com/note/123456789?private=1',
  kind: 'image', name: '抖音-123456789-' + (i + 1) }));
const choice = (sha256, updatedMS = 1700000000000) => ({ sha256, updatedMS });
const wire = obj => JSON.stringify({ version: 1, covers: obj });

test('reads bounded Apple post-cover payloads without accepting local ids, broken hashes or future clocks', () => {
  const record = { [post]: choice(hash), 'short-xhs/P9-qxA': choice(secondHash) };
  assert.deepEqual(Object.fromEntries(decodeCovers(wire(record))), record);
  for (const value of [null, '', wire({ 'manual/123456': choice(hash) }), wire({ 'dy/abcde': choice(hash) }),
    wire({ [post]: choice(hash, Date.now() + 3600000) }), wire({ [post]: choice('bad') }), '{"version":2,"covers":{}}',
    wire(Object.fromEntries(Array.from({length: 1025}, (_, i) => ['dy/' + (10000+i), choice(hash)])))]) {
    assert.equal(decodeCovers(value), undefined);
  }
});

test('format-6 post covers resolve by hash, survive local id changes, and update without a catalog write', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'jiancang-covers-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'blobs'));
  const device = randomUUID(), writer = randomUUID(), source = { ...entry, root };
  await writeFile(path.join(root, 'library.json'), JSON.stringify({ format: 'com.materialshelf.directory-sync',
    libraryID: entry.libraryId, createdAt: 1, version: 6, namingDeviceID: device }));
  await writeStudio(source, device, 'post-covers', null, device, wire({ [post]: choice(secondHash) }), null);
  const bridge = { studioList: (_id, k) => listStudio(source, k),
    studioWrite: (_id, ...args) => writeStudio(source, writer, ...args) };
  const options = { bridge, libraries: () => [source], storage: storage(), changed: () => {}, warn: assert.fail };
  const covers = createSyncedPostCovers(options);
  const stacks = create(options.storage, assert.fail, covers);
  await covers.refresh();
  assert.equal(stacks.project(members)[0].id, members[1].id);
  assert.equal(covers.cover(key, [{ ...members[1], id: 'new' }]).id, 'new');
  assert.equal(covers.cover(key, [{ ...members[1], sourceLibraryId: 'other' }]), undefined);
  assert.equal(covers.cover(key, [members[0]]), undefined);
  assert.equal(stacks.action(members[0].id, 'stack-cover'), true);
  await covers.refresh(true);
  const rows = await listStudio(source, 'post-covers');
  assert.equal(rows.length, 2);
  const saved = rows.find(row => row.writer === writer);
  assert.equal(decodeCovers(saved.payload).get(post).sha256, hash);
  assert.ok(!saved.payload.includes('private'));
  const remote = createSyncedPostCovers({ ...options, storage: storage() });
  await remote.refresh();
  assert.equal(remote.cover(key, members).id, members[0].id);
  assert.deepEqual(await listStudio(source, 'board'), []);
});

test('queued cover changes survive restart and rate-limited sync never writes a read-only source', async () => {
  const writes = [], local = storage();
  let failed = true;
  const bridge = { studioList: async () => [], studioWrite: async (...args) => {
    if (failed) throw new Error('offline');
    writes.push(args);
  } };
  let sources = [entry];
  const options = { bridge, libraries: () => sources, storage: local, changed: () => {}, warn: () => {} };
  const first = createSyncedPostCovers(options);
  await first.refresh();
  first.pin(key, members[1]);
  await first.refresh(true);
  sources = [];
  failed = false;
  const reopened = createSyncedPostCovers({ ...options, libraries: () => [entry] });
  await reopened.refresh();
  assert.equal(writes.length, 1);
  assert.equal(decodeCovers(writes[0][4]).get(post).sha256, secondHash);
  const readOnly = createSyncedPostCovers({ ...options, libraries: () => [{ ...entry, syncWritable: false }] });
  await readOnly.refresh();
  readOnly.pin(key, members[0]);
  await readOnly.refresh(true);
  assert.equal(writes.length, 1);
});

test('per-post last edit wins across pages regardless of read order and manual groups stay local', async () => {
  const pages = [ { id: randomUUID(), payload: wire({ [post]: choice(secondHash) }) },
                  { id: randomUUID(), payload: wire({ [post]: choice(hash) }) } ];
  const bridge = { studioList: async () => pages, studioWrite: assert.fail };
  for (const order of [pages, [...pages].reverse()]) {
    const covers = createSyncedPostCovers({ bridge: { ...bridge, studioList: async () => order },
      libraries: () => [entry], storage: storage(), changed: () => {}, warn: assert.fail });
    await covers.refresh();
    assert.equal(covers.cover(key, members).sourceAssetId, secondHash);
    covers.pin(JSON.stringify([entry.id, 'manual/' + randomUUID()]), members[0]);
    await covers.refresh(true);
  }
});
