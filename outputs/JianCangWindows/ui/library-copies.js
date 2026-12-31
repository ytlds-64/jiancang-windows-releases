'use strict';

(() => {
  // Only sync IDs are content hashes. A local-library ID is a hash of an
  // import job, and Eagle IDs may also look like hashes.
  function contentHash(asset) {
    if (asset.trashed || asset.importing || asset.kind === 'link' || asset.originalHealth === 'mismatch') return;
    const sync = asset.sourceKind === 'jiancang';
    const value = asset.sha256 ?? (sync ? asset.sourceAssetId : null);
    if (typeof value !== 'string' || value.length !== 64 || !/^[a-f0-9]+$/i.test(value)) return;
    const hash = value.toLowerCase();
    // A conflicting descriptor must never hide a different original.
    if (sync && (typeof asset.sourceAssetId !== 'string' || asset.sourceAssetId.toLowerCase() !== hash)) return;
    return hash;
  }

  const pathKey = value => typeof value === 'string' ? value.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase() : '';
  function location(library, plan) {
    const root = pathKey(library.root);
    if ((plan.targetId && plan.targetId === library.libraryId) || (root && root === pathKey(plan.target))) return 'NAS';
    if ((plan.sourceId && plan.sourceId === library.libraryId) || (root && root === pathKey(plan.source))) return 'iCloud';
    if (/^\\\\(?![?.]\\)/.test(root)) return '网络共享';
    if (/(?:^|\\)icloud(?: drive|drive|云盘)(?:\\|$)/.test(root)) return 'iCloud';
    return '';
  }

  // Store only cross-library relationships. The catalog, full-text index,
  // edit targets and per-library collection memberships retain every real ID.
  function create(assets, libraries, plan = {}) {
    const buckets = new Map(), groups = new Map();
    const origins = new Map(libraries.map(row => [row.id, { ...row, role: location(row, plan) }]));
    for (const asset of assets) {
      const hash = contentHash(asset);
      if (!hash || !asset.sourceLibraryId) continue;
      const previous = buckets.get(hash);
      if (!previous) buckets.set(hash, asset);
      else if (Array.isArray(previous)) previous.push(asset);
      else buckets.set(hash, [previous, asset]);
    }
    // A single local library can contain several independent imports of
    // the same bytes. Include *every* physical ID once a second library
    // matches, regardless of iteration order. Leave single-library sets alone.
    for (const rows of buckets.values()) {
      if (!Array.isArray(rows)) continue;
      const first = rows[0];
      if (rows.every(row => row.sourceLibraryId === first.sourceLibraryId)) continue;
      if (rows.some(row => row.byteCount !== first.byteCount)) continue;
      for (const row of rows) groups.set(row.id, rows);
    }
    buckets.clear();
    if (!groups.size) return null;

    function shared(row, excluded) {
      const group = groups.get(row.id);
      if (!group) return false;
      if (!excluded?.size) return true;
      return !excluded.has(row.id) &&
        group.some(other => other.sourceLibraryId !== row.sourceLibraryId && !excluded.has(other.id));
    }

    function score(row) {
      const origin = origins.get(row.sourceLibraryId);
      const usable = row.available && origin?.status !== 'unavailable' &&
        !['missing', 'cloud', 'unreadable', 'mismatch'].includes(row.originalHealth);
      if (!usable) return row.thumbnailAvailable ? 1 : 0;
      const verified = row.originalHealth === 'verified' || row.originalHealth === 'reconnected';
      const nas = origin?.role === 'NAS' || origin?.role === '网络共享';
      return 4 + (verified ? 4 : 0) + (nas ? 2 : 0) + (origin?.role === 'iCloud' ? 0 : 1);
    }

    // Run section, property and smart filters before this pass. Search all
    // matching locations, then choose the best readable copy of a hit.
    function project(rows, { matches, aliases, selected, excluded } = {}) {
      const chosen = new Map(), hits = new Set();
      for (const row of rows) {
        const group = groups.get(row.id);
        if (!group) continue;
        if (!matches || matches(row)) hits.add(group);
        const rank = score(row) + (selected?.has(row.id) ? 16 : 0);
        const previous = chosen.get(group);
        if (!previous || rank > previous.rank ||
            (rank === previous.rank && row.id < previous.row.id)) chosen.set(group, { row, rank });
      }
      if (aliases) {
        for (const group of hits) {
          const winner = chosen.get(group).row;
          for (const member of group) if (!excluded?.has(member.id)) aliases.set(member.id, winner.id);
        }
      }
      return rows.filter(row => {
        const group = groups.get(row.id);
        return group ? hits.has(group) && chosen.get(group).row === row : !matches || matches(row);
      });
    }

    // A separate de-duplication set per navigation section allows a favorite
    // on either side to count once, regardless of the representative.
    function counter() {
      const seen = new Map();
      return (row, section) => {
        const group = groups.get(row.id);
        if (!group) return true;
        if (!seen.has(section)) seen.set(section, new Set());
        const set = seen.get(section);
        if (set.has(group)) return false;
        set.add(group);
        return true;
      };
    }

    function locations(asset) {
      const group = groups.get(asset.id);
      if (!group) return [];
      return group.map(row => {
        const origin = origins.get(row.sourceLibraryId);
        const label = origin?.role || row.sourceName;
        const status = origin?.status === 'unavailable' ? '离线' : row.originalHealth === 'cloud' ? '仅在云端'
          : !row.available || ['missing', 'unreadable'].includes(row.originalHealth) ? '原件不可用' : '';
        return { id: row.id, owner: row.sourceLibraryId, sourceId: row.sourceAssetId, label, status,
          name: row.name, root: origin?.root, current: row.id === asset.id };
      }).sort((a, b) => Number(b.current) - Number(a.current));
    }

    return { project, counter, locations, shared };
  }

  const api = { create, contentHash };
  if (typeof module === 'object') module.exports = api;
  else window.JianCangLibraryCopies = api;
})();
