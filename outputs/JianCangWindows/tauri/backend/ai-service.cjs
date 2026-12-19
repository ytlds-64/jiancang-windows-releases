'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { AssetSuggestions } = require('../../asset-suggestions.cjs');
const { NaturalImageSearch, maximumNaturalSearchImages } = require('../../natural-image-search.cjs');

const suggestionPageSize = 256;
const thumbnailRetryDelays = [600, 1_400];
const temporaryThumbnailErrors = new Set(['VISUAL_SOURCE_UNAVAILABLE', 'VISUAL_DECODE_TIMEOUT']);
const thumbnailMessages = new Map([
  ['VISUAL_SOURCE_UNAVAILABLE', '图片原件暂不可读。请确认文件仍在本机，或取回云端原件后重试。'],
  ['VISUAL_DECODE_FAILED', '本机无法解码这张图片。请检查原图，或转换为 JPEG 或 PNG 后重新导入。'],
  ['VISUAL_DECODE_TIMEOUT', '本机生成缩略图超时，请稍后重试。'],
]);

function firstSuggestionPage(batch) {
  if (!batch?.tasks || batch.tasks.length <= suggestionPageSize) return batch;
  return { ...batch, totalTasks: batch.tasks.length, tasks: batch.tasks.slice(0, suggestionPageSize) };
}

function windowsCredentialStorage(signal) {
  const systemRoot = process.env.SystemRoot ?? '';
  const executable = process.platform === 'win32' && path.isAbsolute(systemRoot)
    ? path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : null;
  const error = () => new Error('系统密钥存储暂不可用。');

  function transform(method, bytes) {
    if (!executable) return Promise.reject(error());
    const script = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Security',
      '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
      "$entropy = [Text.Encoding]::UTF8.GetBytes('JianCang/Tauri/AssetSuggestions/v1')",
      '$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
      `$result = [Security.Cryptography.ProtectedData]::${method}($bytes, $entropy, $scope)`,
      '[Console]::Write([Convert]::ToBase64String($result))',
    ].join('; ');
    return new Promise((resolve, reject) => {
      // The command is fixed. Both input and output use private process pipes.
      const child = execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 8000, maxBuffer: 24_576, signal }, (failure, output) => {
          const encoded = output?.trim();
          if (failure || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded ?? '') || encoded.length % 4) reject(error());
          else resolve(Buffer.from(encoded, 'base64'));
        });
      child.stdin.on('error', () => {});
      child.stdin.end(bytes.toString('base64'));
    });
  }

  return {
    isAsyncEncryptionAvailable: async () => !!(executable && await fs.stat(executable).then(info => info.isFile(), () => false)),
    encryptStringAsync: value => transform('Protect', Buffer.from(value, 'utf8')),
    async decryptStringAsync(value) {
      const bytes = await transform('Unprotect', value);
      try { return { result: bytes.toString('utf8') }; }
      finally { bytes.fill(0); }
    },
  };
}

class AIService {
  constructor(library, visual, { onChange, safeStorage = windowsCredentialStorage(library.shutdown.signal) } = {}) {
    this.library = library;
    this.visual = visual;
    this.suggestions = new AssetSuggestions({
      settingsFile: path.join(library.profile, 'asset-suggestions.json'),
      safeStorage,
      getAsset: reference => this.suggestionAsset(reference),
      getImage: (reference, signal) => {
        const asset = this.suggestionAsset(reference);
        if (!asset) throw new Error('此素材当前无法用于图片分析。');
        return this.getImage({ registrationId: reference.registrationId, assetId: reference.id, revision: asset.revision },
          640, signal, { forSuggestion: true });
      },
      apply: (reference, changes) => this.apply(reference, changes),
      snapshotChanges: false,
      compactOriginals: true,
      onChange: snapshot => onChange?.('suggestion:changed', snapshot),
    });
    this.search = new NaturalImageSearch({
      directory: path.join(library.profile, 'natural-image-search-v1'),
      openService: profile => this.suggestions.openVisualSearch(profile),
      getImage: (reference, signal) => this.getImage(reference, 384, signal),
      currentReference: reference => visual.current(reference)?.reference ?? null,
      onChange: snapshot => onChange?.('natural-search:changed', snapshot),
    });
  }

  static handles(name) {
    return name.startsWith('curation:') || name.startsWith('suggestion:') || name.startsWith('natural-search:');
  }

  initialize() {
    return this.suggestions.initialize();
  }

  close() {
    this.search.close();
    return this.suggestions.close();
  }

  async getImage(reference, side, signal, { forSuggestion = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        const bytes = await this.visual.image(reference, { side, signal });
        signal?.throwIfAborted();
        return { bytes, type: 'image/png' };
      } catch (error) {
        signal?.throwIfAborted();
        const code = error?.code;
        if (!forSuggestion || attempt >= thumbnailRetryDelays.length || !temporaryThumbnailErrors.has(code)) {
          const message = forSuggestion ? thumbnailMessages.get(code) : undefined;
          throw new Error(message ?? '无法生成用于分析的缩略图，请检查原件是否可用。');
        }
        await wait(thumbnailRetryDelays[attempt], undefined, { signal });
      }
    }
  }

  suggestionAsset({ id, registrationId }) {
    if (typeof registrationId !== 'string') return null;
    try {
      const { asset, library } = this.library.asset(id, registrationId);
      if (asset.trashed || (asset.kind !== 'image' && asset.extension !== 'livp')) return null;
      const entry = this.library.entry(registrationId);
      const status = this.library.statuses.get(registrationId);
      let writeBlock = '';
      if (status?.status !== 'available' || entry.kind === 'eagle' && !asset.eagleItemId) writeBlock = 'unavailable';
      else if (entry.kind === 'eagle' && !entry.eagleWritable) writeBlock = 'eagle';
      else if (entry.kind === 'jiancang') {
        if (library.publicLibrary.format !== 6) writeBlock = 'sync-upgrade';
        else if (!entry.syncWritable) writeBlock = 'sync-disabled';
        else if (status.syncLogIncomplete || library.publicLibrary.logIncomplete) writeBlock = 'sync-incomplete';
        else if (!this.library.syncWriter || this.library.duplicateSyncWriter(entry)) writeBlock = 'unavailable';
      }
      const revision = JSON.stringify([asset.mediaRevision || asset.id, asset.byteCount, asset.width, asset.height]);
      return { ...asset, revision, writable: !writeBlock, writeBlock, canRecheckRenamedImage: entry.kind === 'eagle' };
    } catch { return null; }
  }

  async apply(reference, patch) {
    const { registrationId, id, expected, undoGroup, fillMissing, revision } = reference;
    const current = this.suggestionAsset(reference);
    if (!current?.writable || current.revision !== revision) {
      throw new Error('素材已变化，请重新生成整理建议。');
    }
    if (this.library.entry(registrationId).kind === 'eagle') {
      const entry = await this.library.eagleWritable(registrationId);
      const asset = this.library.eagleAsset(entry, id);
      const fillTags = 'tags' in patch && fillMissing.includes('tags');
      const changes = { ...('title' in patch && { name: patch.title }), ...('note' in patch && { note: patch.note }),
        ...(fillTags && { tags: patch.tags }) };
      const edits = 'tags' in patch && !fillTags ? { tags: { add: patch.tags } } : {};
      await this.library.eagleApi.updateItem({ root: entry.root, id: asset.eagleItemId, changes, expected, edits });
      return { ok: true };
    }
    const entry = this.library.writable(registrationId);
    const result = await this.library.commitMutation(entry, { action: 'applySuggestion', id, expected, undoGroup, ...patch });
    return { ok: true, ...result };
  }

  applySelected(items) {
    return this.library.serial(async () => {
      const result = await this.suggestions.applySelected(items);
      const selected = new Set(items.map(item => item.taskId));
      const eagle = new Set(this.library.registry.entries.filter(entry => entry.kind === 'eagle').map(entry => entry.id));
      const changed = new Set(result.batch.tasks.filter(task => selected.has(task.taskId) &&
        (task.applied.length || eagle.has(task.registrationId))).map(task => task.registrationId));
      for (const id of changed) await this.library.refreshEntry(this.library.entry(id));
      if (changed.size) this.library.notify();
      return { ...result, batch: firstSuggestionPage(result.batch) };
    });
  }

  command(name, args = []) {
    const [first, second, third] = args;
    switch (name) {
      case 'curation:tag-memory': return this.library.serial(() => this.library.tagMemory.command(first, second));
      case 'curation:tag-local': return require('../../tag-actions.cjs').tagReview(this.library.catalogs.get(first));
      case 'curation:tag-ai': return this.suggestions.suggestTagGroups(first);
      case 'curation:tag-cancel': return this.suggestions.cancelTagGroups(first);
      case 'curation:cache': return this.suggestions.curationCache(first, second);
      case 'curation:analyse': return this.suggestions.analyseCuration(first);
      case 'curation:cancel': return this.suggestions.cancelCuration(first);
      case 'curation:storage': return this.suggestions.curationStorage();
      case 'curation:clear': return this.suggestions.clearCuration(first);
      case 'suggestion:settings': return this.suggestions.getSettings();
      case 'suggestion:local-models': return this.suggestions.listLocalModels(first);
      case 'suggestion:save-settings': return this.suggestions.saveSettings(first);
      case 'suggestion:start': return this.suggestions.start(first).then(firstSuggestionPage);
      case 'suggestion:batch': {
        if (first?.originalNote) return this.suggestions.originalNote(first.originalNote);
        if (first?.batchId) {
          const offset = first.offset;
          if (!Number.isSafeInteger(offset) || offset < suggestionPageSize || offset % suggestionPageSize) {
            throw new Error('AI 整理页码无效。');
          }
          const page = this.suggestions.getBatch(offset, suggestionPageSize);
          if (page?.id !== first.batchId) throw new Error('当前整理任务已变化。');
          return page.tasks;
        }
        return first === 'snapshot' ? this.suggestions.getBatch(0, suggestionPageSize) : this.suggestions.review().then(firstSuggestionPage);
      }
      case 'suggestion:retry': return this.suggestions.retry(first).then(firstSuggestionPage);
      case 'suggestion:retry-failed': return this.suggestions.retryFailed(first).then(firstSuggestionPage);
      case 'suggestion:pause': return this.suggestions.pause(first).then(firstSuggestionPage);
      case 'suggestion:resume': return this.suggestions.resume(first).then(firstSuggestionPage);
      case 'suggestion:cancel': return firstSuggestionPage(this.suggestions.cancel());
      case 'suggestion:discard': return this.suggestions.discard(first);
      case 'suggestion:apply': return this.applySelected(first);
      case 'natural-search:start': {
        if (!Array.isArray(second) || second.length > maximumNaturalSearchImages) {
          throw new Error(`请缩小范围至 ${maximumNaturalSearchImages} 张图片以内。`);
        }
        const current = this.visual.refs(second);
        if (current.length !== second.length) throw new Error('搜索范围中的素材已变化，请重新打开找图。');
        return this.search.start(first, current, third);
      }
      case 'natural-search:cancel': return this.search.cancel(first);
      case 'natural-search:status': return this.search.status();
      default: throw new Error('此 AI 操作不可用。');
    }
  }
}

module.exports = { AIService };
