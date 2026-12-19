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

module.exports = { tagChangePlan, curationPlan };
