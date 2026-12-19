'use strict';

const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const releases = require('../ui/windows-releases.js');
const { newerVersion, readManifest, releaseNotesMessage, stableReleaseFormat, updateFileName } = require('../windows-update.cjs');
const { UpdateService } = require('../tauri/backend/update-service.cjs');
const { signCandidate } = require('../../../work/build/jiancang-sign-tauri-update.cjs');

test('Windows history only lists published versions in descending order', () => {
  for (const [index, record] of releases.entries()) {
    if (index) assert.ok(newerVersion(releases[index - 1].version, record.version));
    assert.ok(record.title && record.items.length);
  }
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jiancang-notes-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = path.join(root, 'test.pem');
  await fs.writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const version = releases[0].version;
  const installer = path.join(root, updateFileName(version, stableReleaseFormat));
  await fs.writeFile(installer, Buffer.alloc(1024, 11));
  const file = await signCandidate(installer, key, { version, publicKey, production: true });
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  return { root, manifest, publicKey, privateKey };
}

test('notes have independent validation and cannot change the original package signature', async t => {
  const { manifest, publicKey, privateKey } = await fixture(t);
  const parse = release => readManifest(JSON.stringify(release), publicKey, stableReleaseFormat);
  const { notes, notesSignature, ...original } = manifest;
  assert.deepEqual(parse(manifest).notes, { title: releases[0].title, items: releases[0].items });
  assert.equal(parse(original).notes, undefined);
  assert.deepEqual(parse({ ...original, notes }), parse(original));
  assert.deepEqual(parse({ ...manifest, notes: { ...notes, title: 'changed' } }), parse(original));
  for (const title of ['bad\u202etext', 'x'.repeat(73)]) {
    const invalid = { ...manifest, notes: { ...notes, title } };
    invalid.notesSignature = sign(null, releaseNotesMessage(invalid, stableReleaseFormat), privateKey).toString('base64');
    assert.deepEqual(parse(invalid), parse(original));
  }
  assert.throws(() => parse({ ...manifest, signature: notesSignature }), /签名/);
  assert.throws(() => parse({ ...manifest, bytes: manifest.bytes + 1 }), /签名/);
});

test('Tauri forwards notes only for a verified target, clearing them on a channel change', async t => {
  const { root, manifest, publicKey } = await fixture(t);
  for (const version of [releases[1].version, releases[0].version]) {
    const service = new UpdateService(path.join(root, version), {
      version, installed: true, production: true, publicKey, request: null,
    });
    t.after(() => service.close());
    await service.initialize();
    await service.command('windows-update:choose-folder', [root, false]);
    const result = await service.command('windows-update:check');
    const sameVersion = version === manifest.version;
    assert.equal(result.phase, sameVersion ? 'current' : 'available');
    assert.deepEqual(result.updateNotes, sameVersion ? undefined : manifest.notes);
    await service.command('windows-update:choose-folder', [os.tmpdir(), false]);
    assert.equal(service.status().updateNotes, undefined);
  }
});
