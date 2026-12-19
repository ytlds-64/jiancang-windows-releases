'use strict';

function tagKey(tag) {
  return tag.normalize('NFKC').trim().toLowerCase();
}

function validTarget(text) {
  return text.length > 0 && Array.from(text).length <= 128 && !/[\p{Cc}\p{Cs}]/u.test(text);
}

function tagChangePlan(assets, { action, from, to, revision }, currentRevision) {
  if (typeof from !== 'string' || from.length > 4096 || from.includes('\0') || !tagKey(from)) {
    throw new Error('请选择有效的标签。');
  }
  if (to !== null) {
    if (typeof to !== 'string' || to.length > 512 || !validTarget(to.trim())) {
      throw new Error('请输入 1 至 128 个字符的标签名称。');
    }
    to = to.trim().normalize('NFC');
  }
  if (action === 'changeTag' && revision !== currentRevision) {
    throw new Error('素材库已变化，请重新预览标签变更。');
  }

  const sourceKey = tagKey(from);
  const targetKey = to === null ? null : tagKey(to);
  const matching = [];
  let mergedName = null;
  for (const asset of assets) {
    let matchesSource = false;
    for (const label of asset.tags) {
      const key = tagKey(label);
      if (key === sourceKey) matchesSource = true;
      if (sourceKey !== targetKey && key === targetKey && validTarget(label) &&
          (mergedName === null || label < mergedName)) mergedName = label;
    }
    if (matchesSource) matching.push(asset);
  }

  const mode = to === null ? 'delete' : mergedName === null ? 'rename' : 'merge';
  const target = mergedName ?? to;
  const updates = [];
  let trashedCount = 0;
  for (const asset of matching) {
    const tags = [];
    let inserted = false;
    for (const label of asset.tags) {
      const key = tagKey(label);
      if (key !== sourceKey && key !== targetKey) tags.push(label);
      else if (target !== null && !inserted) {
        tags.push(target);
        inserted = true;
      }
    }
    if (tags.length === asset.tags.length && tags.every((label, index) => label === asset.tags[index])) continue;
    updates.push({ asset, tags });
    if (asset.trashed) trashedCount++;
  }

  return { updates, result: { count: updates.length, trashedCount, mode, from, to: target } };
}

// Build the vocabulary from the whole active library, not a gallery selection.
// One asset contributes at most one count for each spelling.
function tagReview(catalog) {
  if (!catalog?.assets) throw new Error('请等待素材库加载完成。');
  const { suggestTagGroups, MAX_AI_TAGS } = require('./tag-similarity.cjs');
  const usage = new Map();
  for (const asset of catalog.assets.values()) {
    if (asset.trashed) continue;
    const seen = new Set();
    for (const name of asset.tags) {
      if (!validTarget(name) || !name.trim()) continue;
      const key = tagKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      const record = usage.get(key);
      if (record) record.count++;
      else usage.set(key, { name, count: 1 });
    }
  }
  const tags = [...usage.values()].sort((a,b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  return { tags, groups: suggestTagGroups(tags), aiLimit: MAX_AI_TAGS };
}

// Resolve all replacements together against one revision. A single asset may
// contain several of the aliases or participate in several independent merges.
function tagMergePlan(assets, { action, groups, revision }, currentRevision) {
  if (action === 'mergeTags' && (revision == null || revision !== currentRevision)) {
    throw new Error('素材库已变化，请重新预览标签合并。');
  }
  const replacements = new Map();
  const missing = new Set();
  if (!Array.isArray(groups) || !groups.length || groups.length > 500) throw new Error('一次可合并 1 至 500 组标签。');
  for (const group of groups) {
    if (!Array.isArray(group?.tags) || group.tags.length < 2 || !group.tags.includes(group.target)) {
      throw new Error('请从每组标签中选择一个保留词。');
    }
    for (const name of group.tags) {
      if (typeof name !== 'string' || !validTarget(name) || !name.trim()) throw new Error('标签名称无效。');
      const key = tagKey(name);
      if (replacements.has(key)) throw new Error('同一个标签不能重复合并。');
      replacements.set(key, group.target);
      missing.add(name);
    }
  }
  const updates = [];
  const examples = [];
  let matched = 0;
  for (const asset of assets) {
    if (asset.trashed) continue;
    const tags = [];
    const emitted = new Set();
    let changed = false;
    for (const tag of asset.tags) {
      const target = replacements.get(tagKey(tag));
      if (target === undefined) {
        tags.push(tag);
        continue;
      }
      missing.delete(tag);
      if (tag !== target || emitted.has(target)) changed = true;
      if (!emitted.has(target)) tags.push(target);
      emitted.add(target);
    }
    if (emitted.size) matched++;
    if (!changed) continue;
    updates.push({ asset, tags });
    if (examples.length < 3) examples.push(asset.name);
  }
  if (missing.size) throw new Error('部分标签已变化，请重新整理。');
  return { updates, result: { count: updates.length, matched, examples, merged: replacements.size - groups.length } };
}

// Validate the complete preview against the writer's latest snapshot. Produce
// additions only, without normalizing or replacing any existing tag spelling.
function curationPlan(entries, assetFor, collectionFor, createFolder) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 500) {
    throw new Error('请一次选择 1 到 500 项整理建议。');
  }
  const sameList = (current, expected) => Array.isArray(expected) && current.length === expected.length &&
    expected.every(item => typeof item === 'string') &&
    JSON.stringify([...current].sort()) === JSON.stringify([...expected].sort());
  const seen = new Set();
  const created = new Map();
  const updates = [];
  for (const entry of entries) {
    const { id, expected, collection, addTags = [] } = entry ?? {};
    const asset = typeof id === 'string' && assetFor(id);
    if (!asset || asset.id !== id || asset.trashed || seen.has(id) || asset.name !== expected?.name ||
        asset.note !== expected?.note || !sameList(asset.tags, expected?.tags) ||
        (expected && Object.hasOwn(expected, 'fileVersion') && expected.fileVersion !== (asset.fileVersion ?? null)) ||
        !sameList(asset.collectionIds, expected?.collectionIds)) {
      throw new Error('素材已变化或重复，请刷新智能整理后重试。');
    }
    seen.add(id);
    let collectionId = null;
    if (collection?.create === true) {
      const name = collection.name;
      if (!createFolder || typeof name !== 'string' || !validTarget(name) || name.trim() !== name ||
          collection.id != null || asset.collectionIds.length || /[\/\\]/u.test(name)) {
        throw new Error('新集合建议无效，请重新预览。');
      }
      const key = tagKey(name);
      if (!created.has(key)) created.set(key, createFolder(name.normalize('NFC')));
      collectionId = created.get(key);
    } else if (collection != null) {
      const target = typeof collection.id === 'string' && collectionFor(collection.id);
      if (!target || target.id !== collection.id || target.name !== collection.name ||
          (Object.hasOwn(collection, 'parentId') && collection.parentId !== (target.parentId ?? null))) {
        throw new Error('目标集合已变化，请刷新智能整理后重试。');
      }
      if (!asset.collectionIds.includes(target.id)) collectionId = target.id;
    }
    if (!Array.isArray(addTags) || addTags.length > 256 ||
        addTags.some(tag => typeof tag !== 'string' || !validTarget(tag.trim()))) {
      throw new Error('整理建议中的标签格式不正确。');
    }
    const known = new Set(asset.tags.map(tagKey));
    const tags = [];
    for (const value of addTags) {
      const key = tagKey(value);
      if (known.has(key)) continue;
      known.add(key);
      tags.push(value.trim().normalize('NFC'));
    }
    if (tags.length && asset.tags.length + tags.length > 256) {
      throw new Error('整理后会超过每项素材 256 个标签，请减少选中的标签。');
    }
    if (tags.length || collectionId) updates.push({ asset, tags, collectionId });
  }
  return updates;
}

module.exports = { tagChangePlan, tagReview, tagMergePlan, curationPlan };
