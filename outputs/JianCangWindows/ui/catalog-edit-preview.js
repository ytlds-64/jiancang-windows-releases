'use strict';

(() => {
  const collectionFields = ['parentId', 'name', 'color'];
  const assetFields = ['rating', 'favorite'];
  const membershipFields = ['collectionIds', 'addCollectionIds', 'removeCollectionIds'];
  const tagFields = ['tags', 'addTags', 'removeTags'];

  function catalogFor(snapshot, id) {
    return snapshot.catalogs?.find(catalog => catalog.libraryId === id) ??
      (snapshot.activeLibraryId === id && snapshot.library ? { library: snapshot.library } : null);
  }

  const key = text => text.normalize('NFC').toLowerCase();

  function clean(value, limit) {
    if (typeof value !== 'string') return '';
    return Array.from(value.replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim()
      .normalize('NFC')).slice(0, limit).join('').trim();
  }

  function normalizeTags(values, limit) {
    const tags = new Map();
    for (const value of values.slice(0, limit)) {
      const tag = clean(value, 128);
      if (tag && !tags.has(key(tag))) tags.set(key(tag), tag);
    }
    return [...tags.values()];
  }

  function assetUpdate(command, kind) {
    const patch = Object.fromEntries(assetFields.filter(field => Object.hasOwn(command, field)).map(field => [field, command[field]]));
    const membership = membershipFields.some(field => Array.isArray(command[field]));
    const editingTags = tagFields.some(field => Array.isArray(command[field]));
    if (!Object.keys(patch).length && !membership && !editingTags) return null;
    const removed = new Set(command.removeCollectionIds);
    const tagLimit = kind === 'local' ? 256 : 4096;
    const removedTags = new Set(normalizeTags(command.removeTags ?? [], tagLimit).map(key));
    const addedTags = normalizeTags(command.addTags ?? [], tagLimit);
    return asset => {
      const next = { ...patch };
      if (membership) {
        const retained = (command.collectionIds ?? asset.collectionIds).filter(id => !removed.has(id));
        next.collectionIds = [...new Set([...retained, ...(command.addCollectionIds ?? [])])];
      }
      if (editingTags) {
        const tags = command.tags ? normalizeTags(command.tags, tagLimit) : asset.tags;
        next.tags = normalizeTags([...tags.filter(tag => !removedTags.has(key(tag))), ...addedTags], tagLimit);
      }
      return next;
    };
  }

  function collectionUpdate(command) {
    const patch = Object.fromEntries(collectionFields.filter(field => Object.hasOwn(command, field))
      .map(field => [field, field === 'name' ? clean(command.name, 180) : command[field]]));
    return Object.keys(patch).length ? () => patch : null;
  }

  function sameValue(field, expected, current) {
    if (Array.isArray(expected)) {
      return Array.isArray(current) && expected.length === current.length &&
        expected.every(value => current.includes(value));
    }
    if (field === 'color') return expected.toUpperCase() === current?.toUpperCase();
    return expected === current;
  }

  function safeParent(records, id, parentId) {
    const visited = new Set([id]);
    let parent = parentId;
    while (parent) {
      if (visited.has(parent) || !records.has(parent)) return false;
      visited.add(parent);
      parent = records.get(parent).parentId;
    }
    return true;
  }

  // Bind a lookup to the source snapshot and validate every returned ID.
  // Scope or order changes fall back to the full authoritative snapshot.
  const positionsByRows = new WeakMap();
  function rememberPositions(rows, positions) {
    positionsByRows.set(rows, positions);
  }
  function candidates(records, ids) {
    const positions = positionsByRows.get(records);
    if (!positions || ids.size > 512) return records;
    const subset = [];
    for (const id of ids) {
      const row = records[positions.get(id)];
      if (!row || row.id !== id) return records;
      subset.push(row);
    }
    return subset;
  }

  function reflectsEdit(catalog, write) {
    if (!catalog) return false;
    const records = write.collection ? catalog.library.collections : catalog.library.assets;
    let matching = 0;
    for (const record of candidates(records, write.ids)) {
      if (write.ids.has(record.id) && !record.trashed &&
          Object.entries(write.update(record)).every(([field, value]) => sameValue(field, value, record[field]))) matching++;
    }
    return matching === write.ids.size;
  }

  window.createJianCangCatalogEdits = finish => {
    const writes = new Set();
    const revisions = new Map();
    const bump = id => revisions.set(id, (revisions.get(id) ?? 0) + 1);

    function prepare(registrationId, command, snapshot) {
      const entry = snapshot.libraries.find(library => library.id === registrationId);
      const catalog = catalogFor(snapshot, registrationId);
      if (!catalog || !['local', 'jiancang'].includes(entry?.kind)) return null;
      const collection = command.action === 'editCollection';
      if (!collection && command.action !== 'edit') return null;
      const update = collection ? collectionUpdate(command) : assetUpdate(command, entry.kind);
      if (!update) return null;
      const ids = new Set(collection ? [command.id] : command.ids);
      const records = collection ? catalog.library.collections : catalog.library.assets;
      if (!ids.size || candidates(records, ids).filter(record => ids.has(record.id) && !record.trashed).length !== ids.size) return null;
      if (collection && collectionPending(registrationId)) {
        throw new Error('请等待集合正在保存的修改。');
      }
      const earlier = [...writes].filter(write => write.registrationId === registrationId);
      const write = { registrationId, identity: entry.libraryId, collection, ids, update, earlier, phase: 'writing',
        baseRevision: catalog.revision ?? catalog.library };
      writes.add(write);
      bump(registrationId);
      return write;
    }

    function end(write, accepted, message) {
      if (!writes.delete(write)) return false;
      write.message = message;
      bump(write.registrationId);
      finish(write, accepted, message);
      return true;
    }

    function reconcile(snapshot) {
      let changed = false;
      for (const write of writes) {
        const { registrationId, identity } = write;
        const entry = snapshot.libraries.find(library => library.id === registrationId);
        if (!entry || entry.libraryId !== identity) {
          changed = end(write, false, '素材库已变化，请检查后重试。') || changed;
          continue;
        }
        if (write.phase === 'writing' || entry.status !== 'available' || entry.syncLogIncomplete) continue;
        if (write.phase === 'queued' && entry.writeStatus?.pending !== 0) continue;
        if (write.earlier.some(earlier => earlier.phase === 'writing' && writes.has(earlier))) continue;
        const catalog = catalogFor(snapshot, registrationId);
        if (!catalog) continue;
        const revision = catalog.revision ?? catalog.library;
        const acknowledged = write.phase === 'confirmed' && revision === write.resultRevision;
        if (!acknowledged && write.earlier.some(earlier => revision === earlier.resultRevision)) continue;
        if (reflectsEdit(catalog, write)) changed = end(write, true) || changed;
        else {
          const laterResult = [...writes].some(later => later.earlier.includes(write) &&
            later.phase === 'confirmed' && later.resultRevision === revision);
          const changedSinceWrite = revision !== write.baseRevision && revision !== write.resultRevision &&
            (!write.resultRevision || revision !== write.seenRevision);
          if (acknowledged || laterResult || changedSinceWrite) {
            const accepted = Boolean(laterResult && write.confirmedInResult);
            changed = end(write, accepted, accepted ? undefined : '同步后的资料已有变化，请检查当前结果。') || changed;
          }
        }
      }
      return changed;
    }

    function acknowledge(write, result, snapshot) {
      if (!writes.has(write)) return false;
      if (!result?.ok) {
        end(write, false);
        reconcile(snapshot);
        return true;
      }
      const catalog = result.state && catalogFor(result.state, write.registrationId);
      const seen = catalogFor(snapshot, write.registrationId);
      write.phase = result.pending > 0 ? 'queued' : 'confirmed';
      write.resultRevision = catalog && (catalog.revision ?? catalog.library);
      write.seenRevision = seen && (seen.revision ?? seen.library);
      write.confirmedInResult = write.phase === 'confirmed' && reflectsEdit(catalog, write);
      return reconcile(snapshot);
    }

    function project(id, library, { collectionsOnly = false } = {}) {
      let { collections, assets } = library;
      for (const write of writes) {
        if (write.registrationId !== id || write.identity !== library.libraryId) continue;
        if (write.collection) {
          const records = new Map(collections.map(record => [record.id, record]));
          collections = collections.map(record => {
            if (!write.ids.has(record.id)) return record;
            const patch = write.update(record);
            return safeParent(records, record.id, patch.parentId) ? { ...record, ...patch } : record;
          });
        } else if (!collectionsOnly) {
          assets = assets.map(asset => write.ids.has(asset.id) && !asset.trashed ? { ...asset, ...write.update(asset) } : asset);
        }
      }
      return { collections, assets };
    }

    function collectionPending(id) {
      return [...writes].some(write => write.registrationId === id && write.collection);
    }

    return { prepare, acknowledge, reconcile, project, collectionPending, rememberPositions,
      revision: id => revisions.get(id) ?? 0 };
  };
})();
