'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { listStudio } = require('../../studio-sync.cjs');
const { localFileAttributes, isWithin } = require('../../original-file.cjs');

const pinned = 0x80000;
const notLocal = 0x441000;
const cloudFlags = 0x400 | pinned | 0x100000 | notLocal;
const run = promisify(execFile);

// Never send file system errors or resolved paths to the project list.
function diagnostic(code) {
  switch (code) {
    case 'MISSING': case 'ENOENT': return '未找到原件，请检查同步文件夹';
    case 'PATH_CHANGED': case 'LIBRARY_CHANGED': return '原件路径或素材库已变化，请刷新';
    case 'INCOMPLETE': return '原件大小与记录不符，请检查同步进度';
    case 'CHECKSUM': return '原件内容与记录不符，请核对源文件';
    case 'ACCESS': case 'EACCES': case 'EPERM': return '无法读取，请检查文件夹权限';
    case 'DISK_SPACE': case 'ENOSPC': return '磁盘空间不足，请释放空间后重试';
    case 'RETAIN': return '无法设置离线标记，请检查云盘支持情况';
    default: return '原件暂不可用，请检查云盘后重新核对';
  }
}

async function setRetention(file, keep) {
  const root = process.env.SystemRoot;
  if (process.platform !== 'win32' || !root || !path.isAbsolute(root) || /[*?]/.test(file)) throw new Error('无法设置离线标记');
  // Never request dehydration, delete the original, or act recursively.
  await run(path.join(root, 'System32', 'attrib.exe'), [...(keep ? ['+P', '-U'] : ['-P']), file],
    { windowsHide: true, timeout: 15000 });
  const [flags] = await localFileAttributes([file]);
  if (flags === null || !!(flags & pinned) !== keep) throw new Error('云盘不支持此离线标记');
}

function projectList(entry, library) {
  const rows = new Map();
  for (const folder of library.collections ?? []) {
    rows.set(folder.id, { key: JSON.stringify([entry.id, entry.libraryId, 'collection', folder.id]),
      title: folder.name, parent: folder.parentId, category: '集合', library: library.directoryName, refs: new Map(), missing: 0 });
  }
  for (const item of library.assets) {
    if (item.trashed || item.kind === 'link') continue;
    const seen = new Set();
    for (let id of item.collectionIds ?? []) {
      while (rows.has(id) && !seen.has(id)) {
        seen.add(id);
        const row = rows.get(id);
        row.refs.set(JSON.stringify([entry.id, entry.libraryId, item.id]), item);
        id = row.parent;
      }
    }
  }
  return Array.from(rows.values());
}

async function fingerprint(spec, file) {
  if (!path.isAbsolute(file) || !isWithin(path.join(spec.root, spec.kind === 'eagle' ? 'images' : 'blobs'), file)) throw new Error();
  const entry = await fs.lstat(file, { bigint: true });
  if (!entry.isFile() || entry.isSymbolicLink() ||
      path.relative(await fs.realpath(file), file) !== '') throw new Error();
  if (entry.size !== BigInt(spec.byteCount)) throw Object.assign(new Error(), { code: 'INCOMPLETE' });
  return [entry.dev, entry.ino, entry.size, entry.mtimeNs].join(':');
}

class OfflineProjects {
  constructor(service, readOriginal, { attributes = localFileAttributes, retain = setRetention, documents = listStudio } = {}) {
    this.service = service;
    this.readOriginal = readOriginal;
    this.attributes = attributes;
    this.retain = retain;
    this.documents = documents;
    this.file = path.join(service.library.profile, 'offline-projects-v1.json');
    this.rows = [];
    this.pins = new Map();
    this.receipts = new Map();
    this.checked = new Map();
    this.errors = new Map();
    this.progress = '';
    this.issue = '';
    this.serial = Promise.resolve();
  }

  async load() {
    if (this.loaded) return;
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (saved.version !== 1) throw new Error();
      this.pins = new Map(saved.pins);
      this.receipts = new Map(saved.receipts);
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('本机离线记录无法读取，已保留现有副本。');
    }
    this.loaded = true;
  }

  save() {
    const data = JSON.stringify({ version: 1, pins: [...this.pins], receipts: [...this.receipts] });
    const write = this.serial.then(async () => {
      const temporary = this.file + '.' + randomUUID();
      await fs.writeFile(temporary, data, { flag: 'wx' });
      await fs.rename(temporary, this.file);
    });
    this.serial = write.catch(() => {});
    return write;
  }

  async list(boards) {
    const { library } = this.service;
    const projects = [];
    const live = new Map();
    const add = (key, category, title, name, refs) => {
      const row = { key, category, title, library: name, refs: new Map(), missing: 0 };
      for (const ref of refs) {
        const entry = live.get(ref?.registrationId);
        const item = entry?.catalog.assets.get(ref?.id);
        if (!entry || (ref.libraryId && ref.libraryId !== entry.libraryId) || !item || item.trashed || item.kind === 'link') {
          row.missing++;
        } else row.refs.set(JSON.stringify([entry.id, entry.libraryId, item.id]), item);
      }
      projects.push(row);
    };
    for (const entry of library.registry.entries) {
      if (!['jiancang', 'eagle'].includes(entry.kind)) continue;
      let catalog;
      try { catalog = this.service.catalog(entry); } catch { continue; }
      live.set(entry.id, { ...entry, catalog });
      const snapshot = catalog.publicLibrary;
      projects.push(...projectList(entry, snapshot));
      if (entry.kind !== 'jiancang' || snapshot.format !== 6) continue;
      for (const kind of ['shortlist', 'board']) {
        try {
          for (const doc of await this.documents(entry, kind)) {
            if (!doc.payload) continue;
            const data = JSON.parse(doc.payload);
            if (typeof data.title !== 'string' || !Array.isArray(data.entries)) continue;
            add(JSON.stringify([entry.id, entry.libraryId, kind, doc.id]), kind === 'board' ? '灵感板' : '选片清单',
              data.title.slice(0, 80), snapshot.directoryName, data.entries.map(card => ({ registrationId: entry.id, id: card.assetID })));
          }
        } catch { this.issue = '部分同步项目暂不可用，稍后自动重试。'; }
      }
    }
    if (Array.isArray(boards)) for (const board of boards.slice(0, 24)) {
      if (!board || !/^[a-zA-Z0-9-]{1,128}$/.test(board.id) || typeof board.name !== 'string' || !Array.isArray(board.entries)) continue;
      add(JSON.stringify(['local-board', board.id]), '灵感板', board.name.slice(0, 80), '本机', board.entries.slice(0, 80));
    }
    for (const [key, title] of this.pins) {
      if (!projects.some(row => row.key === key)) projects.push({ key, category: '暂不可用', title, library: '', refs: new Map(), missing: 1 });
    }
    return projects;
  }

  snapshot() {
    const retained = { ready: 0, failed: 0, missing: 0, bytes: 0, needed: 0, total: 0, pending: 0 };
    const seen = new Set();
    const issues = [];
    const rows = this.rows.map(({ key, category, title, library, refs, missing }) => {
      const active = this.pins.has(key);
      if (active) retained.missing += missing;
      let bytes = 0, ready = 0, failed = 0, needed = 0, pending = 0;
      for (const [ref, item] of refs) {
        const size = item.byteCount || 0;
        const error = this.errors.get(ref);
        const verified = !error && this.checked.has(ref);
        const download = !verified && !item.available;
        bytes += size;
        if (error) failed++;
        if (verified) ready++;
        if (download) { needed += size; pending++; }
        if (!active || seen.has(ref)) continue;
        seen.add(ref);
        retained.total++;
        retained.bytes += size;
        if (verified) retained.ready++;
        if (download) { retained.needed += size; retained.pending++; }
        if (error) {
          retained.failed++;
          if (issues.length < 50) issues.push({ title, name: (item.name || item.id).slice(0, 100), reason: error });
        }
      }
      return { key, category, title, library, missing, total: refs.size, ready, failed, bytes, needed, pending, active };
    });
    return { ok: true, rows, retained, issues, busy: !!this.task, progress: this.progress, issue: this.issue, copies: this.receipts.size };
  }

  async resolve(key, signal) {
    const [registrationId, libraryId, id] = JSON.parse(key);
    return this.service.resolve({ registrationId, libraryId, id }, { signal });
  }

  async update(keys, signal) {
    // Batch Windows metadata checks. Already verified, unchanged local originals are never re-read.
    const refresh = new Set();
    this.errors.clear();
    for (let offset = 0; offset < keys.length; offset += 64) {
      const chunk = [];
      for (const key of keys.slice(offset, offset + 64)) {
        signal.throwIfAborted();
        try {
          const spec = await this.resolve(key, signal);
          let found = false, cause = 'MISSING';
          for (const file of spec.candidates) {
            try {
              const stamp = await fingerprint(spec, file);
              chunk.push({ key, spec, file, stamp });
              found = true;
            } catch (error) { if (error.code !== 'ENOENT') cause = error.code ?? 'PATH_CHANGED'; }
          }
          if (!found) {
            this.checked.delete(key);
            this.errors.set(key, diagnostic(cause));
          }
        } catch (error) {
          signal.throwIfAborted();
          this.checked.delete(key);
          this.errors.set(key, diagnostic(error.code));
        }
      }
      if (!chunk.length) continue;
      const flags = await this.attributes(chunk.map(item => item.file), signal);
      const done = new Set();
      for (const [index, item] of chunk.entries()) {
        const { key, spec, file, stamp } = item;
        if (done.has(key)) continue;
        signal.throwIfAborted();
        this.progress = '正在核对 ' + Math.min(offset + done.size + 1, keys.length) + ' / ' + keys.length;
        try {
          const attrs = flags[index];
          if (attrs == null) throw new Error();
          if (this.checked.get(key) !== stamp || attrs & notLocal) {
            const result = await this.readOriginal({ ...spec, candidates: [file] }, { signal });
            if (!result.ok) throw Object.assign(new Error(), { code: result.code });
            if (stamp !== await fingerprint(spec, file)) throw Object.assign(new Error(), { code: 'PATH_CHANGED' });
            if (attrs & notLocal) refresh.add(JSON.parse(key)[0]);
          }
          signal.throwIfAborted();
          if ((attrs & cloudFlags) && !(attrs & pinned)) {
            const [current] = await this.attributes([file], signal);
            if (current == null) throw new Error();
            if (!(current & pinned)) {
              signal.throwIfAborted();
              try { await this.retain(file, true); }
              catch (error) { throw Object.assign(new Error(), { code: error.code === 'ENOSPC' ? 'DISK_SPACE' : 'RETAIN' }); }
              this.receipts.set(key, { file, stamp });
              await this.save();
            }
          }
          this.checked.set(key, stamp);
          this.errors.delete(key);
          done.add(key);
        } catch (error) {
          signal.throwIfAborted();
          this.checked.delete(key);
          this.errors.set(key, diagnostic(error.code));
        }
      }
    }
    for (const id of refresh) {
      signal.throwIfAborted();
      await this.service.library.serial(() => this.service.library.refreshEntry(this.service.entry(id)));
    }
  }

  async release(protectedKeys, signal) {
    if (this.rows.some(row => this.pins.has(row.key) && row.missing)) {
      this.issue = '有离线项目尚未同步，已保留全部副本。';
      return;
    }
    const inUse = new Set([...protectedKeys].map(key => this.checked.get(key) ?? this.receipts.get(key)?.stamp));
    for (const [key, { file, stamp }] of this.receipts) {
      signal.throwIfAborted();
      if (protectedKeys.has(key) || inUse.has(stamp)) continue;
      try {
        const spec = await this.resolve(key, signal);
        if (!spec.candidates.includes(file) || stamp !== await fingerprint(spec, file)) throw new Error();
        const [flags] = await this.attributes([file], signal);
        if (flags == null) throw new Error();
        if (flags & pinned) {
          if (await fingerprint(spec, file) !== stamp) throw new Error();
          await this.retain(file, false);
        }
        this.receipts.delete(key);
        this.checked.delete(key);
        await this.save();
      } catch { this.issue = '部分副本无法确认来源，已保留。'; }
    }
    if (!this.issue) this.issue = '已取消闲置副本的离线标记。空间由 Windows 按需回收。';
  }

  async command(action, detail = {}) {
    await this.service.library.startup;
    await this.load();
    if (action === 'status') return this.snapshot();
    if (action === 'tick' && !this.pins.size) return { ok: true };
    if (!['refresh', 'toggle', 'release', 'tick'].includes(action)) throw new Error('未知离线操作。');
    if (action === 'toggle') {
      const row = this.rows.find(value => value.key === detail.key);
      if (!row || this.releasing) throw new Error('请稍后刷新离线项目。');
      if (this.pins.has(row.key)) this.pins.delete(row.key);
      else this.pins.set(row.key, row.title);
      this.controller?.abort();
      await this.save();
      await this.task;
    }
    if (!this.task) {
      this.controller = new AbortController();
      const signal = this.controller.signal;
      this.releasing = action === 'release';
      this.progress = '正在检查离线项目';
      this.issue = '';
      this.task = (async () => {
        const rows = await this.list(detail.boards);
        signal.throwIfAborted();
        this.rows = rows;
        const keys = new Set(rows.filter(row => this.pins.has(row.key)).flatMap(row => [...row.refs.keys()]));
        if (action === 'release') await this.release(keys, signal);
        else await this.update([...keys], signal);
      })().catch(() => {
        if (!signal.aborted) this.issue = '暂时无法完成离线检查，请稍后重试。';
      }).finally(() => { this.task = null; this.progress = ''; this.releasing = false; });
    }
    return action === 'tick' ? { ok: true } : this.snapshot();
  }

  async close() {
    this.controller?.abort();
    await this.task;
    await this.serial;
  }
}

module.exports = { OfflineProjects, projectList };
