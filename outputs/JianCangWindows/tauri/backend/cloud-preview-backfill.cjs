'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const maximumOriginalBytes = 512 * 1024 ** 2;
const assetIdPattern = /^[a-f0-9]{64}$/;
const batchSize = 8;
const batchInterval = 1800;

async function localOriginal(file, byteCount, signal) {
  if (!file || byteCount <= 0 || byteCount > maximumOriginalBytes) return false;
  const info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== byteCount) return false;
  if (process.platform !== 'win32') return info.blocks * 512 >= byteCount;
  // The provider may report full logical length even before it has the bytes.
  // File.GetAttributes checks the metadata without opening a data handle.
  const windows = process.env.SystemRoot;
  if (!windows || !path.isAbsolute(windows)) return false;
  const executable = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const filename = Buffer.from(file, 'utf8').toString('base64');
  const command = `$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${filename}')); ` +
    'try { [int][IO.File]::GetAttributes($p) } catch { exit 1 }';
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  const { stdout } = await run(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { signal, timeout: 3000, windowsHide: true, maxBuffer: 2048 });
  const raw = stdout.trim();
  return /^\d+$/.test(raw) && !(Number(raw) & 0x441000);
}

function createCloudPreviewBackfill(service, { previewEligible, publish }) {
  const filename = path.join(service.profile, 'cloud-preview-backfill-v1.json');
  const jobs = new Map();
  let write = Promise.resolve();
  let timer;
  let running;

  function save() {
    const data = JSON.stringify([...jobs].slice(-128));
    const temporary = `${filename}.${randomUUID()}.tmp`;
    const operation = write.then(async () => {
      try {
        await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
        await fs.rename(temporary, filename);
      } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    });
    write = operation.catch(() => {});
    return operation;
  }

  function schedule() {
    if (timer || running || service.shutdown.signal.aborted || ![...jobs.values()].some(job => job.active)) return;
    timer = setTimeout(() => {
      timer = undefined;
      running = processBatch().catch(() => {}).finally(() => { running = undefined; schedule(); });
    }, batchInterval);
    timer.unref();
  }

  async function processBatch() {
    const signal = service.shutdown.signal;
    for (const [id, job] of jobs) {
      if (!job.active || signal.aborted) continue;
      const registered = service.registry.entries.find(entry => entry.id === id);
      if (registered?.libraryId !== job.libraryId || registered?.kind !== 'jiancang' || !registered.syncWritable) {
        job.active = false;
        await save();
        continue;
      }
      const catalog = service.catalogs.get(id);
      if (catalog?.publicLibrary.libraryId !== job.libraryId || catalog.publicLibrary.format !== 6 ||
          service.statuses.get(id)?.status !== 'available') continue;
      const remaining = [...catalog.assets.values()].filter(asset => previewEligible(asset) && (!job.cursor || asset.id > job.cursor))
        .sort((left, right) => left.id.localeCompare(right.id));
      for (const asset of remaining.slice(0, batchSize)) {
        signal.throwIfAborted();
        if (!job.active || jobs.get(id) !== job) break;
        try {
          const result = asset.syncPreview ? 'present' :
            await publish(service.asset(asset.id, id), () => job.active && jobs.get(id) === job, signal, localOriginal);
          if (result === 'written') job.written++;
          if (result === 'unavailable') job.unavailable++;
          if (result === 'failed') job.failed++;
        } catch {
          if (signal.aborted) break;
          job.failed++;
        }
        job.cursor = asset.id;
        job.checked++;
        await save();
      }
      if (job.active && remaining.length <= batchSize && !signal.aborted) {
        job.active = false;
        job.finished = true;
        await save();
      }
      // One library per batch. Rotate so a large collection can't block others.
      jobs.delete(id);
      jobs.set(id, job);
      return;
    }
  }

  function status(id) {
    const job = jobs.get(id);
    const library = service.registry.entries.find(entry => entry.id === id);
    return { ok: true, job: library && job?.libraryId === library.libraryId ? { ...job } : null };
  }

  return {
    async initialize() {
      const stored = await fs.readFile(filename, 'utf8').then(JSON.parse).catch(() => []);
      if (!Array.isArray(stored)) return;
      for (const record of stored.slice(-128)) {
        if (!Array.isArray(record)) continue;
        const [id, job] = record;
        if (!service.registry.entries.some(entry => entry.id === id && entry.libraryId === job?.libraryId) ||
            (job.cursor !== null && !assetIdPattern.test(job.cursor)) ||
            !['checked', 'written', 'unavailable', 'failed'].every(key => Number.isSafeInteger(job[key]) && job[key] >= 0)) continue;
        jobs.set(id, job);
      }
      schedule();
    },
    async command(action, id) {
      if (action === 'status') return status(id);
      if (action === 'pause') {
        const job = jobs.get(id);
        if (job) { job.active = false; await save(); }
        return status(id);
      }
      if (action !== 'start') throw new Error('未知预览补齐操作。');
      const entry = service.writable(id);
      if (entry.kind !== 'jiancang') throw new Error('请选择已开启写入的见藏同步库。');
      const previous = jobs.get(id);
      if (previous?.libraryId === entry.libraryId && !previous.finished) previous.active = true;
      else jobs.set(id, { libraryId: entry.libraryId, active: true, finished: false, cursor: null,
        checked: 0, written: 0, unavailable: 0, failed: 0 });
      await save();
      schedule();
      return status(id);
    },
    async close() {
      clearTimeout(timer);
      await running;
      await write;
    },
  };
}

module.exports = { createCloudPreviewBackfill };
