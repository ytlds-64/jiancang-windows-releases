'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { folderIdentity } = require('../../library-watcher.cjs');
const { createThumbnailCache } = require('../../thumbnail-cache.cjs');
const { canGenerateThumbnail, mediaHandler } = require('./media.cjs');

const ffmpeg = process.env.JIANCANG_TEST_FFMPEG || process.env.JIANCANG_FFMPEG_PATH;

test('a large available MP4 can request a poster', () => {
  const asset = { byteCount: 3.5 * 1024 ** 3, extension: 'mp4', kind: 'video', available: true };
  assert.ok(canGenerateThumbnail(asset, 'ffmpeg'));
  assert.equal(canGenerateThumbnail({ ...asset, available: false }, 'ffmpeg'), false);
  assert.equal(canGenerateThumbnail({ ...asset, extension: 'png', kind: 'image' }, 'ffmpeg'), false);
});

async function posterFixture(t, blackFrames, redFrame, duration,
  { sync = false, disabledFilters = [], failSeek = false, fullRange = false } = {}) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'jiancang-poster-test-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = sync ? path.join(temp, 'iCloud Drive', '见藏素材库') : temp;
  const originals = path.join(root, sync ? 'blobs' : 'originals');
  const file = path.join(originals, 'fixture.mp4');
  await fs.mkdir(originals, { recursive: true });
  // Every undecorated frame is blue so the tests distinguish an exact
  // frame from any earlier, later, or merely nonblack frame.
  const fill = (color, frames) => `drawbox=x=0:y=0:w=iw:h=ih:color=${color}:t=fill:enable='${
    frames.map(frame => `eq(n,${frame})`).join('+')}'`;
  const filters = [];
  if (blackFrames.length) filters.push(fill(fullRange ? '0x111111' : 'black', blackFrames));
  if (redFrame !== null) filters.push(fill('red', [redFrame]));
  const encoding = fullRange ? ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '2']
    : ['-c:v', 'mpeg4', '-pix_fmt', 'yuv420p'];
  execFileSync(ffmpeg, ['-hide_banner', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=12:d=10', '-vf', filters.join(','),
    ...encoding, '-movflags', '+faststart', file], { windowsHide: true });
  const bytes = await fs.readFile(file);
  const asset = { id: sync ? createHash('sha256').update(bytes).digest('hex') : 'fixture',
    extension: 'mp4', kind: 'video', available: true, duration, byteCount: bytes.length };
  const library = { root, registrationId: 'test', publicLibrary: { kind: sync ? 'jiancang' : 'local', libraryId: 'test' },
    identity: folderIdentity(await fs.lstat(root, { bigint: true })) };
  let candidates;
  if (sync) {
    const obsolete = path.join(originals, '之前的原件.mp4');
    await fs.writeFile(obsolete, Buffer.alloc(bytes.length));
    candidates = [obsolete, file];
  }
  let decoder = ffmpeg;
  if (disabledFilters.length || failSeek) {
    decoder = path.join(temp, 'ffmpeg');
    await fs.writeFile(decoder, `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const filters = args[args.indexOf('-vf') + 1]?.split(',').map(filter => filter.split('=')[0]);
if (filters?.some(filter => ${JSON.stringify(disabledFilters)}.includes(filter))) process.exit(1);
if (${failSeek} && args.includes('-ss')) process.exit(1);
const result = spawnSync(${JSON.stringify(ffmpeg)}, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
`, { mode: 0o700 });
  }
  const signal = new AbortController().signal;
  const service = {
    profile: path.join(temp, 'profile'), ffmpeg: decoder, shutdown: { signal },
    asset: () => ({ asset, library, file, candidates }),
    importThumbnailSource: () => ({ assetId: asset.id, name: path.basename(file), path: file, root,
      open: () => fs.open(file, 'r') }),
  };
  const handler = mediaHandler(service);
  async function thumbnail(serve = handler, pending = false, id = asset.id) {
    let status, headers, bytes;
    const response = {
      writeHead(code, values) { status = code; headers = values; },
      end(buffer) { bytes = buffer; },
    };
    const request = { headers: {}, method: 'GET' };
    if (pending) await serve.importThumbnail(request, response, library.registrationId, 'pending', signal);
    else await serve(request, response, 'thumbnail', library.registrationId, id, signal);
    assert.equal(status, 200);
    assert.equal(headers['Content-Type'], 'image/jpeg');
    return bytes;
  }
  return { service, thumbnail, cachedThumbnail: () => thumbnail(mediaHandler({ ...service, ffmpeg: path.join(temp, 'no-decoder') })),
    pendingThumbnail: () => thumbnail(handler, true) };
}

function assertPosterColor(bytes, color) {
  const pixel = execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1',
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: bytes, windowsHide: true });
  assert.equal(pixel.length, 3);
  assert.ok((color === 'red' ? pixel[0] > 200 : pixel[0] < 45) && pixel[1] < 45 && pixel[2] < 45,
    `Expected ${color}, got ${[...pixel]}`);
}

test('a nonblack first frame is kept even when the very next frame differs', { skip: !ffmpeg }, async t => {
  const { thumbnail, cachedThumbnail } = await posterFixture(t, [1], 0, 10);
  const [grid, details] = await Promise.all([thumbnail(), thumbnail()]);
  assert.deepEqual(grid, details);
  assert.deepEqual(grid, await cachedThumbnail());
  assertPosterColor(grid, 'red');
});

test('a black opening frame selects the exact midpoint from a known duration', { skip: !ffmpeg }, async t => {
  const { thumbnail } = await posterFixture(t, [0], 60, 10);
  assertPosterColor(await thumbnail(), 'red');
});

test('a black opening frame selects the exact midpoint even if that frame is black', { skip: !ffmpeg }, async t => {
  const { thumbnail } = await posterFixture(t, [0, 60], null, 10);
  assertPosterColor(await thumbnail(), 'black');
});

test('missing catalog duration and pending imports both use the midpoint from the video header', { skip: !ffmpeg }, async t => {
  const { thumbnail, pendingThumbnail } = await posterFixture(t, [0], 60, null);
  assertPosterColor(await thumbnail(), 'red');
  assertPosterColor(await pendingThumbnail(), 'red');
});

test('a verified sync original with no catalog duration or FFprobe skips a saved v3 black poster',
  { skip: !ffmpeg || process.platform === 'win32' }, async t => {
    const { service, thumbnail, cachedThumbnail, pendingThumbnail } = await posterFixture(t, [0], 60, null,
      { sync: true, disabledFilters: ['blackframe'] });
    const { asset, library, file } = service.asset();
    const oldKey = JSON.stringify(['tauri-video-jpeg-640-v3', library.registrationId, library.root, library.identity,
      library.publicLibrary.libraryId, asset.id, asset.id, asset.extension, asset.byteCount]);
    const oldBytes = execFileSync(ffmpeg, ['-hide_banner', '-v', 'error', '-i', file, '-frames:v', '1',
      '-f', 'image2pipe', '-c:v', 'mjpeg', '-threads', '1', 'pipe:1'], { windowsHide: true });
    assertPosterColor(oldBytes, 'black');
    const disk = createThumbnailCache(path.join(service.profile, 'thumbnail-cache-v1'));
    await disk.set(oldKey, { bytes: oldBytes, type: 'image/jpeg' });
    assert.deepEqual((await disk.get(oldKey)).bytes, oldBytes);
    const bytes = await thumbnail();
    assertPosterColor(bytes, 'red');
    assert.deepEqual(await cachedThumbnail(), bytes);
    assertPosterColor(await pendingThumbnail(), 'red');
  });

test('a nearly black full-range opening frame selects the midpoint', { skip: !ffmpeg }, async t => {
  const { thumbnail } = await posterFixture(t, [0], 60, null, { fullRange: true });
  assertPosterColor(await thumbnail(), 'red');
});

test('a midpoint seek failure shows the first frame and lets the next decoder regenerate',
  { skip: !ffmpeg || process.platform === 'win32' }, async t => {
    const { service, thumbnail, cachedThumbnail } = await posterFixture(t, [0], 60, null, { failSeek: true });
    assertPosterColor(await thumbnail(), 'black');
    await assert.rejects(cachedThumbnail());
    assertPosterColor(await thumbnail(mediaHandler({ ...service, ffmpeg })), 'red');
  });

test('optional black detection failure still returns a usable first-frame JPEG',
  { skip: !ffmpeg || process.platform === 'win32' }, async t => {
    const { thumbnail } = await posterFixture(t, [0], 60, 10,
      { disabledFilters: ['blackdetect', 'blackframe'] });
    assertPosterColor(await thumbnail(), 'black');
  });

test('a disk poster is returned while a different original is still waiting to decode', { skip: !ffmpeg }, async t => {
  const { service, thumbnail } = await posterFixture(t, [], 0, 10);
  const cached = await thumbnail();
  const original = service.asset();
  const fresh = mediaHandler({ ...service, asset: id => ({ ...original, asset: { ...original.asset, id } }) });
  const opened = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const lstat = fs.lstat;
  t.mock.method(fs, 'lstat', async (file, options) => {
    if (file === original.file) {
      opened.resolve();
      await resume.promise;
    }
    return lstat(file, options);
  });
  const cold = thumbnail(fresh, false, 'uncached');
  const deadline = delay(4000, null, { ref: false }).then(() => assert.fail('the disk poster waited for the decoder'));
  try {
    await Promise.race([opened.promise, cold.then(() => assert.fail('the cold request did not reach the decoder')), deadline]);
    assert.deepEqual(await Promise.race([thumbnail(fresh), deadline]), cached);
  } finally {
    resume.resolve();
    await cold;
  }
});
