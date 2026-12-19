'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { listStudio, writeStudio } = require('./studio-sync.cjs');
const key = value => value.normalize('NFKC').trim().toLowerCase();
const pairKey = (left, right) => JSON.stringify([key(left), key(right)].sort());
const invalid = () => new Error('标签记忆格式不正确，请检查名称、规则及条数。');
function label(value) {
  if (typeof value !== 'string' || !key(value) || [...value].length > 128 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) throw invalid();
  return value.trim();
}

function parseDelta(data, max = 256) {
  if (data?.version !== 1 || !Number.isSafeInteger(data.updatedMS) || data.updatedMS <= 0 || data.updatedMS > Date.now() + 300000 ||
      !Array.isArray(data.aliases) || !Array.isArray(data.excludedPairs) ||
      data.aliases.length + data.excludedPairs.length > max ||
      (max === 256 && !data.aliases.length && !data.excludedPairs.length)) throw invalid();
  return { version: 1, updatedMS: data.updatedMS,
    aliases: data.aliases.map(row => {
      const from = label(row?.from), to = row.to === '' ? '' : label(row.to);
      if (key(from) === key(to)) throw invalid();
      return { from, to };
    }),
    excludedPairs: data.excludedPairs.map(row => {
      if (typeof row?.ignored !== 'boolean') throw invalid();
      const left = label(row.left), right = label(row.right);
      if (key(left) === key(right)) throw invalid();
      return { left, right, ignored: row.ignored };
    }) };
}

function reduceRecords(records) {
  const changes = new Map(), ignored = new Map();
  let updatedMS = 1;
  for (const { data } of records.sort((a,b) => a.data.updatedMS - b.data.updatedMS || (a.id < b.id ? -1 : 1))) {
    updatedMS = data.updatedMS;
    for (const row of data.aliases) {
      const source = key(row.from);
      if (row.to && key(row.to) !== source) changes.set(source, row);
      else changes.delete(source);
    }
    for (const row of data.excludedPairs) {
      const pair = pairKey(row.left, row.right);
      if (row.ignored) ignored.set(pair, row);
      else ignored.delete(pair);
    }
  }
  if (changes.size + ignored.size > 20000) throw invalid();
  const aliases = [...changes.values()];
  const normalized = new Map();
  // A stale alias chain can become cyclic after a merge on another device.
  // Keep the records editable, but never auto-rewrite those names.
  for (const {from, to} of aliases) {
    let target = to;
    const seen = new Set([key(from)]);
    while (changes.has(key(target)) && seen.size <= 64 && !seen.has(key(target))) {
      seen.add(key(target));
      target = changes.get(key(target)).to;
    }
    if (seen.has(key(target)) || seen.size > 64 || ignored.has(pairKey(from, target))) continue;
    normalized.set(key(from), target);
  }
  return { version: 1, updatedMS, aliases, excludedPairs: [...ignored.values()], normalized };
}

function readRoutes(routes) {
  if (!Array.isArray(routes) || routes.length > 100) throw invalid();
  return routes.map(row => {
    if (!['name','host','tag','format'].includes(row?.field) ||
        typeof row.collectionId !== 'string' || !row.collectionId || row.collectionId.length > 256) throw invalid();
    return { field: row.field, value: label(row.value), collectionId: row.collectionId };
  });
}

function applyRules(input, memory, collections) {
  const tags = new Map();
  for (const tag of input.tags || []) {
    const label = (memory.normalize && memory.normalized.get(key(tag))) || tag;
    if (!tags.has(key(label))) tags.set(key(label), label);
  }
  if (input.tags && memory.normalize) input.tags = [...tags.values()];
  if (input.collectionIds.length || input.collectionPaths?.length || !memory.routes.length) return;
  let host;
  try { host = new URL(input.sourceURL).hostname.toLowerCase(); } catch {}
  for (const { field, value, collectionId } of memory.routes) {
    const match = key(value);
    const hit = field === 'host' ? host === match || host?.endsWith('.' + match)
      : field === 'tag' ? tags.has(match)
      : field === 'format' ? !!input.filename && key(path.extname(input.filename).slice(1)) === match.replace(/^\./,'')
      : key(input.name || input.filename || '').includes(match);
    if (hit && collections.some(c => c.id === collectionId)) {
      input.collectionIds = [collectionId];
      break;
    }
  }
}

class TagMemory {
  constructor(library) {
    this.library = library;
    this.cache = new Map();
  }
  async read(entry, refresh = false) {
    const id = entry.libraryId;
    const cached = this.cache.get(id);
    if (!refresh && cached && cached.until > Date.now()) return cached;
    const filename = path.join(this.library.profile, 'tag-rules-' + createHash('sha256').update(id).digest('hex') + '.json');
    let local = {};
    try { local = JSON.parse(await fs.readFile(filename, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') throw invalid(); }
    const routes = readRoutes(local.routes ?? []);
    let records = [], warning;
    if (entry.kind === 'jiancang') {
      try {
        records = (await listStudio(entry, 'tag-rules')).filter(row => row.payload !== null).map(row =>
          ({ id: row.id, data: parseDelta(JSON.parse(row.payload)) }));
      } catch { warning = '跨设备标签记忆暂不可读，已跳过别名替换，请刷新同步库。'; }
    } else if (local.rules) records.push({ id:'local', data:parseDelta(local.rules, 20000) });
    const memory = { ...reduceRecords(records), routes, normalize: local.normalize === true, warning, filename, until: Date.now()+30000 };
    this.cache.set(id, memory);
    return memory;
  }
  async apply(entry, input) {
    const memory = await this.read(entry).catch(() => null);
    if (memory) applyRules(input, memory, this.library.catalogs.get(entry.id)?.publicLibrary?.collections || []);
  }
  async command(id, action) {
    const entry = this.library.entry(id);
    if (!['local','jiancang'].includes(entry.kind)) throw new Error('请选择见藏素材库。');
    let memory = await this.read(entry, true);
    const collections = this.library.catalogs.get(id)?.publicLibrary?.collections || [];
    if (action) {
      this.library.writable(id);
      const shared = entry.kind === 'jiancang';
      const prefs = { routes:memory.routes, normalize:memory.normalize };
      let merged = memory;
      if (action.type === 'preferences') {
        prefs.normalize = action.normalize === true;
        prefs.routes = readRoutes(action.routes);
        if (prefs.routes.some(row => !collections.some(c => c.id === row.collectionId))) throw new Error('集合不存在，请移除失效的规则。');
      } else if (action.type === 'change') {
        if (memory.warning) throw new Error(memory.warning);
        const data = parseDelta({version:1, updatedMS:Math.max(memory.updatedMS + 1, Date.now()),
          aliases:action.aliases || [], excludedPairs:action.excludedPairs || []});
        merged = reduceRecords([{id:'prior',data:memory},{id:'next',data}]);
        if (data.aliases.some(row => row.to && !merged.normalized.has(key(row.from)))) throw new Error('该别名有循环或与例外冲突，请先检查规则。');
        if (shared) await writeStudio(entry, this.library.syncWriter.studioDeviceID(entry.libraryId),
          'tag-rules', null, randomUUID(), JSON.stringify(data), null);
      } else throw invalid();
      if (!shared || action.type === 'preferences') {
        if (!shared) prefs.rules = parseDelta(merged, 20000);
        const tmp = memory.filename + '.' + randomUUID() + '.tmp';
        try {
          await fs.writeFile(tmp, JSON.stringify(prefs), {flag:'wx',mode:0o600});
          await fs.rename(tmp, memory.filename);
        } finally { await fs.rm(tmp, {force:true}).catch(()=>{}); }
      }
      this.cache.delete(entry.libraryId);
      memory = await this.read(entry, true);
    }
    const { aliases, excludedPairs, normalized, normalize, routes, warning } = memory;
    return { aliases, excludedPairs, normalize, routes, warning,
      resolved:aliases.flatMap(({from}) => normalized.has(key(from)) ? [{from,to:normalized.get(key(from))}] : []),
      collections:collections.map(({id,name}) => ({id,name})) };
  }
}

module.exports = { TagMemory, applyRules, parseDelta, reduceRecords };
