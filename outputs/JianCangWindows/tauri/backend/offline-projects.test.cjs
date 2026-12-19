'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readCloudOriginal } = require('../../cloud-original-worker.cjs');
const { OfflineProjects } = require('./offline-projects.cjs');

async function setup(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'jiancang-offline-')));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.mkdir(path.join(root, 'blobs'));
  const entry = { id: 'test', libraryId: 'sync', root, kind: 'jiancang' };
  const rows = [], flags = new Map(), calls = [];
  const filepath = id => path.join(root, 'blobs', id);
  async function asset(data, existing = false) {
    const id = createHash('sha256').update(data).digest('hex');
    const file = filepath(id);
    await fs.writeFile(file, data);
    flags.set(file, existing ? 0x80400 : 0x100400);
    rows.push({ id, kind: 'image', byteCount: Buffer.byteLength(data), collectionIds: ['a', 'b'] });
    return id;
  }
  const first = await asset('manual', true);
  const second = await asset('download');
  const snapshot = { format: 6, directoryName: 'test', assets: rows,
    collections: [{ id: 'a', name: 'A' }, { id: 'b', parentId: 'a', name: 'B' }] };
  const service = {
    catalog: () => ({ publicLibrary: snapshot, assets: new Map(rows.map(item => [item.id, item])) }),
    library: { registry: { entries: [entry] }, profile: root },
    resolve: ({ id }) => ({ root, kind: entry.kind, candidates: [filepath(id)], sha256: id, byteCount: rows.find(item => item.id === id).byteCount }),
  };
  const create = () => new OfflineProjects(service, readCloudOriginal, {
    attributes: files => files.map(file => flags.get(file)),
    retain: (file, keep) => { calls.push([path.basename(file), keep]); flags.set(file, keep ? 0x80400 : 0x400); },
    documents: (_, kind) => [{ id: kind, payload: JSON.stringify({ title: kind, entries: [{ assetID: second }] }) }],
  });
  const boards = [{ id: 'local', name: 'local', entries: [{ registrationId: entry.id, libraryId: 'sync', id: second }] }];
  async function command(manager, action, title) {
    const key = manager.rows.find(item => item.title === title)?.key;
    await manager.command(action, { key, boards });
    await manager.task;
    return manager.snapshot();
  }
  return { rows, calls, first, second, filepath, asset, create, command };
}

test('offline projects retain across restart, deduplicate, fill new assets and safely revoke only managed reservations', async t => {
  const { create, command, calls, second, asset, first, filepath } = await setup(t);
  const manager = create();
  const catalog = await command(manager, 'refresh');
  assert.deepEqual(catalog.rows.map(item => [item.title, item.total]), [['A', 2], ['B', 2], ['shortlist', 1], ['board', 1], ['local', 1]]);
  const status = await command(manager, 'toggle', 'A');
  assert.equal(status.rows[0].ready, 2);
  assert.deepEqual(calls, [[second, true]]);
  const next = create();
  const third = await asset('added later');
  assert.equal((await command(next, 'tick')).rows[0].ready, 3);
  await command(next, 'toggle', 'shortlist');
  await command(next, 'toggle', 'A');
  await command(next, 'release');
  assert.deepEqual(calls, [[second, true], [third, true], [third, false]]);
  await command(next, 'toggle', 'shortlist');
  await command(next, 'release');
  assert.deepEqual(calls.at(-1), [second, false]);
  assert.equal(await fs.readFile(filepath(first), 'utf8'), 'manual');
  assert.equal(await fs.readFile(filepath(second), 'utf8'), 'download');
});

test('changed originals never lose retention and a failed verification is reported', async t => {
  const { create, command, calls, second, filepath } = await setup(t);
  const manager = create();
  await command(manager, 'refresh');
  await command(manager, 'toggle', 'local');
  await fs.writeFile(filepath(second), 'different');
  const status = await command(manager, 'tick');
  assert.equal(status.rows.at(-1).failed, 1);
  assert.match(status.issues[0].reason, /大小与记录不符/);
  assert.equal(status.retained.ready, 0);
  assert.equal(status.retained.needed, 8);
  await command(manager, 'toggle', 'local');
  const released = await command(manager, 'release');
  assert.equal(released.copies, 1);
  assert.deepEqual(calls, [[second, true]]);
});

test('nested projects and lists share one offline total and expose separate missing and invalid files', async t => {
  const { create, command, first, second, filepath, rows } = await setup(t);
  rows[0].name = '本机照片';
  rows[1].name = '云端照片';
  const manager = create();
  await command(manager, 'refresh');
  await command(manager, 'toggle', 'A');
  await command(manager, 'toggle', 'B');
  const next = await command(manager, 'toggle', 'shortlist');
  assert.deepEqual(next.retained, { ready: 2, failed: 0, missing: 0, bytes: 14, needed: 0, total: 2, pending: 0 });
  await fs.unlink(filepath(first));
  await fs.writeFile(filepath(second), 'tampered');
  const bad = await command(manager, 'tick');
  assert.equal(bad.retained.failed, 2);
  assert.equal(bad.retained.ready, 0);
  assert.equal(bad.issues.length, 2);
  assert.equal(bad.issues[0].name, '本机照片');
  assert.match(bad.issues[0].reason, /未找到原件/);
  assert.match(bad.issues[1].reason, /内容与记录不符/);
  assert.ok(!JSON.stringify(bad.issues).includes(filepath(first)));
  await fs.writeFile(filepath(first), 'manual');
  await fs.writeFile(filepath(second), 'download');
  const restored = await command(manager, 'refresh');
  assert.equal(restored.retained.ready, 2);
  assert.deepEqual(restored.issues, []);
  rows.pop();
  const missing = await command(manager, 'refresh');
  assert.equal(missing.retained.missing, 1);
  assert.equal(missing.retained.failed, 0);
  assert.equal(missing.retained.ready, 1);
});
