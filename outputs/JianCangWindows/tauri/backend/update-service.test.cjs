'use strict';

const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { once, EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { candidateManifestName, candidateReleaseFormat, manifestName, readManifest,
  releaseMessage, stableReleaseFormat, updateFileName } = require('../../windows-update.cjs');
const { UpdateService, installerArguments } = require('./update-service.cjs');

test('production setup silences older updaters without /S only after recognizing the installed copy and download path', async () => {
  // The NSIS script also runs when a user double-clicks Setup outside the update cache.
  const setup = (await fs.readFile(path.join(__dirname, '..', 'Candidate-Setup.nsi'), 'utf8')).replace(/\r/g, '');
  const init = setup.match(/Function \.onInit\n([\s\S]+?)FunctionEnd/)[1];
  const detect = setup.match(/Function DetectOnlineUpdate\n([\s\S]+?)FunctionEnd/)[1];
  assert.match(init, /!ifdef PRODUCTION\s+Call DetectOnlineUpdate[\s\S]*?\$\{If\} \$OnlineUpdate == 1\s+SetSilent silent\s+\$\{EndIf\}\s+!insertmacro CheckProductionSetup setup_busy\s+!insertmacro WriteUpdateReceipt "installing"/);
  assert.equal((setup.match(/SetSilent silent/g) || []).length, 1);
  const gate = detect.match(/^([\s\S]+?)update:\s+StrCpy \$OnlineUpdate 1/)[1];
  assert.ok(gate.includes('IfFileExists "$INSTDIR\\jiancang-tauri.exe" 0 done'));
  assert.ok(gate.includes('StrCmp $0 "JianCang-Windows-${RELEASE_VERSION}-x64-Setup.exe" 0 done'));
  assert.match(gate, /\$\{GetParent\} "\$EXEDIR" \$0\s+GetFullPathName \$1 "\$\{UPDATE_CACHE\}"\s+StrCmp \$0 \$1 0 done/);
  assert.match(gate, /StrCmp \$1 "download-" 0 done\s+StrLen \$1 \$0\s+StrCmp \$1 15 update\s+StrCmp \$1 73 update done/);
  assert.doesNotMatch(gate, /GetOptions|GetParameters/);
  assert.match(setup, /installed:\s+SetOutPath "\$INSTDIR"\s+\$\{If\} \$OnlineUpdate == 1\s+Call LaunchOnlineUpdate/);
});

test('only valid production update attempts receive the silent switch and a reopen token', () => {
  const attempt = '01ab'.repeat(8);
  assert.deepEqual(installerArguments(attempt), ['/S', `/ONLINEUPDATE=${attempt}`]);
  for (const invalid of [undefined, '', '0'.repeat(31), 'g'.repeat(32)]) {
    assert.deepEqual(installerArguments(invalid), []);
  }
});

test('production update relays retry failed launches but never send duplicate accepted requests', async () => {
  const helper = await fs.readFile(path.join(__dirname, '..', 'Close-Candidate.ps1'), 'utf8');
  const request = helper.slice(helper.indexOf('function Test-RunningCandidates'), helper.indexOf('} elseif ($candidate.CloseMainWindow())'));
  assert.match(request, /\$candidate\.SessionId -ne \$session[\s\S]*!\$Paths\.Contains\(\$module\.FileName\)/);
  assert.match(request, /\$requested\.Contains\(\$start\)[\s\S]*\$relayAttempts\[\$start\] -ge 3[\s\S]*\$relayAttempts\[\$start\] = 1 \+ /);
  const dispatch = request.indexOf("Start-Process -FilePath $module.FileName -ArgumentList '--jiancang-installation-exit' -PassThru -ErrorAction Stop");
  const accepted = request.indexOf('$requested.Add($start)');
  assert.ok(dispatch > 0 && accepted > dispatch);
  assert.ok(request.indexOf('$requested.Add("$($relay.Id):') > accepted);
  assert.doesNotMatch(helper, /Stop-Process|\.Kill\(/);
});

test('the silent installer propagates its reopen token all the way to a visible gallery', async () => {
  const read = file => fs.readFile(path.join(__dirname, '..', file), 'utf8');
  const [setup, backend, router, updater, frontend] = await Promise.all([
    'Candidate-Setup.nsi', 'src-tauri/src/backend.rs', 'src-tauri/src/native/mod.rs',
    'src-tauri/src/native/update.rs', 'frontend/tauri-platform.js',
  ].map(read));
  const launch = setup.match(/Function LaunchOnlineUpdate\s+([\s\S]+?)FunctionEnd/)[1];
  assert.match(launch, /WriteUpdateReceipt "installed"[\s\S]*"--online-update-reopen"[\s\S]*"\$0 \$UpdateAttempt"[\s\S]*ExecShell "open" "\$INSTDIR\\jiancang-tauri\.exe" "\$0" SW_SHOWNORMAL/);
  assert.match(launch, /FileRead \$2 \$3 128[\s\S]*StrCmp \$3 \$1 opened[\s\S]*SetErrorLevel 10/);
  // The installed host consumes the launch token in-process. Require the
  // same ticket and a visible window before the installer sees a receipt.
  assert.match(backend, /native::Context::open[\s\S]*context\.start\(\)/);
  assert.doesNotMatch(backend, /node\.exe|server\.cjs/);
  assert.match(router, /"desktop:status" =>[\s\S]*update::status\(self, arg\(a, 0\) == true\)/);
  assert.match(updater, /std::env::args_os\(\)\.skip\(1\)[\s\S]*"--online-update-reopen"[\s\S]*s\.len\(\) == 32[\s\S]*ctx\.set\("reopen"/);
  assert.match(updater, /if visible && ctx\.installed && ctx\.production[\s\S]*v == ctx\.version && stage == "installed" && token\[0\] == t[\s\S]*"\{v\}\|reopened\|\{t\}"[\s\S]*"install-receipt\.txt"/);
  assert.match(frontend, /call\('desktop:status', \[document\.visibilityState === 'visible'\]\)/);
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jiancang-tauri-update-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const folder = path.join(root, 'release');
  await fs.mkdir(folder);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const version = '0.36.28';
  const bytes = Buffer.alloc(192_000, 132);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const makeRelease = format => {
    const release = { format: 1, version, file: updateFileName(version, format), bytes: bytes.length, sha256 };
    return { ...release, signature: sign(null, releaseMessage(release, format), privateKey).toString('base64') };
  };
  const candidate = makeRelease(candidateReleaseFormat);
  const desktop = makeRelease();
  const writeManifest = (release = candidate) => fs.writeFile(path.join(folder, candidateManifestName), JSON.stringify(release));
  await writeManifest();
  await fs.writeFile(path.join(folder, candidate.file), bytes);
  await fs.writeFile(path.join(folder, manifestName), JSON.stringify(desktop));
  return { root, folder, candidate, desktop, publicKey, bytes, writeManifest, makeRelease };
}

test('checks only the separately signed candidate installer and preserves the channel', async t => {
  const { root, folder, candidate, desktop, publicKey, bytes, writeManifest } = await fixture(t);
  const profile = path.join(root, 'profile');
  const options = { version: '0.36.27', installed: true, publicKey, request: null };
  assert.throws(() => readManifest(JSON.stringify(candidate), publicKey), /格式/);
  const portable = new UpdateService(profile, { ...options, installed: false });
  await portable.initialize();
  assert.equal((await portable.command('windows-update:status')).installed, false);
  assert.equal((await portable.command('windows-update:choose-folder', [folder])).ok, false);
  portable.close();

  const first = new UpdateService(profile, options);
  await first.initialize();
  assert.equal(first.status().localOnly, true);
  assert.equal((await first.command('windows-update:set-channel', ['https://example.test/updates', false])).ok, false);
  assert.equal((await first.command('windows-update:choose-folder', [folder, false])).ok, true);
  first.close();

  const events = new EventEmitter();
  let handedOff;
  let installerClosed;
  const reopened = new UpdateService(profile, { ...options, onChange: event => events.emit(`update:${event.phase}`, event),
    async launch(file, descriptor, attempt) {
      assert.deepEqual(installerArguments(attempt), []);
      assert.equal(path.basename(file), candidate.file);
      assert.deepEqual(await fs.readFile(file), bytes);
      assert.equal(descriptor.sha256, candidate.sha256);
      handedOff = file;
      return { completion: new Promise(resolve => { installerClosed = resolve; }) };
    } });
  t.after(() => reopened.close());
  await reopened.initialize();
  assert.deepEqual(reopened.status().source, { folder: await fs.realpath(folder) });
  assert.equal(reopened.status().automatic, false);
  await writeManifest(desktop);
  assert.match((await reopened.command('windows-update:check')).message, /格式/);
  await writeManifest({ ...candidate, signature: desktop.signature });
  assert.match((await reopened.command('windows-update:check')).message, /签名/);
  await writeManifest();
  assert.equal((await reopened.command('windows-update:check')).phase, 'available');
  await fs.writeFile(path.join(folder, candidate.file), Buffer.alloc(bytes.length));
  assert.equal((await reopened.command('windows-update:install')).phase, 'error');
  assert.equal(handedOff, undefined);
  await fs.writeFile(path.join(folder, candidate.file), bytes);
  assert.equal((await reopened.command('windows-update:install')).phase, 'launching');
  const readyAgain = once(events, 'update:available', { signal: AbortSignal.timeout(1000) });
  installerClosed(2);
  assert.equal((await readyAgain)[0].bytes, 0);
  await assert.rejects(fs.access(handedOff), { code: 'ENOENT' });
});

test('cancels a candidate transfer before opening the installer', async t => {
  const { root, folder, publicKey } = await fixture(t);
  let launched = false;
  const profile = path.join(root, 'profile');
  const service = new UpdateService(profile, { version: '0.36.27', installed: true, publicKey,
    async launch() { launched = true; } });
  t.after(() => service.close());
  await service.initialize();
  await service.command('windows-update:choose-folder', [folder, false]);
  assert.equal((await service.command('windows-update:check')).phase, 'available');
  const running = service.command('windows-update:install');
  await service.command('windows-update:cancel');
  const cancelled = await running;
  assert.deepEqual([cancelled.phase, cancelled.bytes, cancelled.bytesPerSecond], ['available', 0, 0]);
  assert.equal(launched, false);
  assert.deepEqual(await fs.readdir(path.join(profile, 'windows-tauri-updates')), ['channel.json']);
});

test('reports the installer exit reason and records the new gallery reopening across restarts', async t => {
  const { root, folder, publicKey, bytes, makeRelease } = await fixture(t);
  const release = makeRelease(stableReleaseFormat);
  await fs.writeFile(path.join(folder, stableReleaseFormat.manifestName), JSON.stringify(release));
  await fs.writeFile(path.join(folder, release.file), bytes);
  const profile = path.join(root, 'profile');
  const receipt = path.join(profile, 'windows-webview2-updates', 'install-receipt.txt');
  const events = new EventEmitter();
  const options = { version: '0.36.27', installed: true, production: true, publicKey, request: null };
  let finish;
  const old = new UpdateService(profile, {
    ...options,
    onChange: next => events.emit(`update:${next.phase}`, next),
    async launch(file, descriptor, attempt) {
      assert.equal(path.dirname(path.dirname(file)), path.dirname(receipt));
      assert.match(path.basename(path.dirname(file)), /^download-[a-zA-Z0-9]{6}$/);
      assert.equal(path.basename(file), descriptor.file);
      assert.deepEqual(installerArguments(attempt), ['/S', `/ONLINEUPDATE=${attempt}`]);
      return { completion: new Promise(resolve => { finish = resolve; }) };
    },
  });
  t.after(() => old.close());
  await old.initialize();
  await old.command('windows-update:choose-folder', [folder, false]);
  assert.equal((await old.command('windows-update:check')).phase, 'available');
  assert.equal((await old.command('windows-update:install')).phase, 'launching');
  assert.equal(old.status().autoReopen, true);
  const failure = once(events, 'update:error', { signal: AbortSignal.timeout(1000) });
  finish(2);
  const [failed] = await failure;
  assert.match(failed.message, /WebView2/);
  assert.equal(failed.lastInstall.stage, 'webview-missing');
  old.close();

  await fs.writeFile(receipt, `${release.version}|installed`);
  const manual = new UpdateService(profile, { ...options, version: release.version });
  await manual.initialize();
  await manual.confirmReopened();
  assert.equal(manual.status().lastInstall.stage, 'installed');
  manual.close();

  const automatic = new UpdateService(profile, { ...options, version: release.version, reopenRequested: true });
  await automatic.initialize();
  assert.equal(automatic.status().lastInstall.stage, 'installed');
  await automatic.confirmReopened();
  assert.equal(automatic.status().lastInstall.stage, 'reopened');
  assert.equal(await fs.readFile(receipt, 'utf8'), `${release.version}|reopened`);
  automatic.close();

  const subsequent = new UpdateService(profile, { ...options, version: release.version });
  await subsequent.initialize();
  assert.equal(subsequent.status().lastInstall.stage, 'reopened');
  subsequent.close();
});

test('a stale success receipt cannot confirm this attempt, and a failed installer can retry its verified package', async t => {
  const { root, publicKey, bytes, makeRelease } = await fixture(t);
  const release = makeRelease(stableReleaseFormat);
  const profile = path.join(root, 'profile');
  const receipt = path.join(profile, 'windows-webview2-updates', 'install-receipt.txt');
  const events = new EventEmitter();
  const staleAttempt = '2'.repeat(32);
  const attempts = [];
  let downloads = 0;
  let finish;
  const options = { version: '0.36.27', installed: true, production: true, publicKey,
    async request(url) {
      if (url.pathname.endsWith(stableReleaseFormat.manifestName)) return Response.json(release);
      assert.equal(path.basename(url.pathname), release.file);
      downloads++;
      return new Response(bytes);
    } };
  const old = new UpdateService(profile, { ...options,
    onChange: next => events.emit(next.phase, next),
    async launch(file, descriptor, attempt) {
      assert.equal(descriptor.version, release.version);
      assert.equal(path.dirname(path.dirname(file)), path.dirname(receipt));
      assert.match(path.basename(path.dirname(file)), /^download-[a-f0-9]{64}$/);
      assert.equal(path.basename(file), descriptor.file);
      assert.deepEqual(installerArguments(attempt), ['/S', `/ONLINEUPDATE=${attempt}`]);
      assert.deepEqual(await fs.readFile(file), bytes);
      assert.match(attempt, /^[a-f0-9]{32}$/);
      attempts.push(attempt);
      return { completion: new Promise(resolve => { finish = resolve; }) };
    },
  });
  t.after(() => old.close());
  await old.initialize();
  await old.command('windows-update:set-channel', ['https://update-fixture.invalid/', false]);
  assert.equal((await old.command('windows-update:check')).phase, 'available');
  assert.equal((await old.command('windows-update:install')).phase, 'launching');
  await fs.writeFile(receipt, `${release.version}|reopened|${staleAttempt}`);
  let settled = once(events, 'error', { signal: AbortSignal.timeout(1000) });
  finish(0);
  let [failure] = await settled;
  assert.equal(failure.lastInstall.stage, 'interrupted');
  assert.equal(failure.bytes, bytes.length);
  assert.equal(downloads, 1);

  assert.equal((await old.command('windows-update:install')).phase, 'launching');
  assert.equal(downloads, 1);
  assert.notEqual(attempts[0], attempts[1]);
  settled = once(events, 'error', { signal: AbortSignal.timeout(1000) });
  finish(8);
  [failure] = await settled;
  assert.equal(failure.lastInstall.stage, 'close-failed');
  assert.equal(failure.bytes, bytes.length);

  assert.equal((await old.command('windows-update:install')).phase, 'launching');
  assert.equal(downloads, 1);
  const attempt = attempts.at(-1);
  await fs.writeFile(receipt, `${release.version}|installed|${attempt}`);
  for (const reopenAttempt of [staleAttempt, attempt]) {
    const newApp = new UpdateService(profile, { ...options, version: release.version, reopenRequested: true, reopenAttempt });
    try {
      await newApp.initialize();
      await newApp.confirmReopened();
      assert.equal(newApp.status().lastInstall.stage, reopenAttempt === attempt ? 'reopened' : 'installed');
    } finally { newApp.close(); }
  }
  settled = once(events, 'current', { signal: AbortSignal.timeout(1000) });
  finish(0);
  const [success] = await settled;
  assert.equal(success.lastInstall.stage, 'reopened');
  assert.equal(await fs.readFile(receipt, 'utf8'), `${release.version}|reopened|${attempt}`);
  const next = new UpdateService(profile, { ...options, version: release.version });
  t.after(() => next.close());
  await next.initialize();
  assert.equal(next.status().lastInstall.stage, 'reopened');
  assert.equal(downloads, 1);
});

test('preserves candidate HTTPS partial download and manifest identity with injected transport', async t => {
  const { root, candidate, publicKey, bytes } = await fixture(t);
  const folder = 'https://example.test/updates/';
  const offset = 52_000;
  const ranges = [];
  const options = { version: '0.36.27', installed: true, publicKey,
    async request(endpoint, { headers }) {
      if (endpoint.href === folder + candidateManifestName) return Response.json(candidate);
      assert.equal(endpoint.href, folder + candidate.file);
      ranges.push(headers?.Range);
      if (ranges.length === 1) return new Response(bytes.subarray(0, offset));
      return new Response(bytes.subarray(offset), { status: 206, headers: {
        'Content-Range': `bytes ${offset}-${bytes.length - 1}/${bytes.length}`,
      } });
    },
    async launch(file) { assert.deepEqual(await fs.readFile(file), bytes); } };
  const profile = path.join(root, 'profile');
  const initial = new UpdateService(profile, options);
  await initial.initialize();
  await initial.command('windows-update:set-channel', [folder, false]);
  assert.equal((await initial.command('windows-update:check')).phase, 'available');
  const interrupted = await initial.command('windows-update:install');
  assert.deepEqual([interrupted.phase, interrupted.bytes], ['error', offset]);
  initial.close();

  const service = new UpdateService(profile, options);
  t.after(() => service.close());
  await service.initialize();
  assert.equal((await service.command('windows-update:check')).bytes, offset);
  assert.equal((await service.command('windows-update:install')).phase, 'launching');
  assert.deepEqual(ranges, [undefined, `bytes=${offset}-`]);
});
