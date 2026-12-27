'use strict';
(() => {
  function postKey(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 8192) return;
    let url;
    try { url = new URL(raw); } catch { return; }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    const host = url.hostname;
    const matches = domain => host === domain || host.endsWith('.' + domain);
    const parts = url.pathname.split('/').filter(Boolean);
    const end = parts.pop(), path = parts.join('/');
    const valid = id => /^[a-zA-Z0-9_-]{5,96}$/.test(id || '');
    if (matches('xiaohongshu.com') && ['explore','discovery/item','search_result'].includes(path) && valid(end)) return 'xhs/' + end;
    if (matches('xhslink.com') && (!path || path === 'a') && valid(end)) return 'short-xhs/' + end;
    if (host === 'v.douyin.com' && !path && valid(end)) return 'short-dy/' + end;
    if (matches('douyin.com')) {
      const id = ['note','video','share/video','share/note'].includes(path) ? end : url.searchParams.get('modal_id');
      if (/^\d{5,96}$/.test(id || '')) return 'dy/' + id;
    }
  }
  function position(name, key) {
    if (!key || typeof name !== 'string') return;
    const prefix = key.startsWith('xhs/') ? '小红书-' + key.slice(4).toLowerCase() + '-'
      : key.startsWith('dy/') ? '抖音-' + key.slice(3) + '-' : null;
    if (!prefix || !name.startsWith(prefix)) return;
    const n = name.slice(prefix.length);
    if (/^[1-9][0-9]*$/.test(n) && Number.isSafeInteger(+n)) return +n;
  }
  function inPostOrder(items, key) {
    if (!key || key.startsWith('manual/')) return items;
    const rank = item => item.postPosition?.key === key && item.postPosition.index > 0
      ? item.postPosition.index : position(item.name, key) ?? Number.MAX_SAFE_INTEGER;
    const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    return [...items].sort((a, b) => rank(a) - rank(b) ||
      compare(a.importedAt || '', b.importedAt || '') ||
      compare(a.sha256 || a.sourceAssetId || a.id, b.sha256 || b.sourceAssetId || b.id) || compare(a.id, b.id));
  }
  function create(storage, warn = () => {}, syncedCovers) {
    const pref = 'jiancang.gallery.stacks.v1';
    let enabled = true, manual = new Map(), excluded = new Set(), covers = new Map();
    const expanded = new Set(), sources = new Map(), keys = new Map(), badges = new Map(), groups = new Map();
    try {
      const saved = JSON.parse(storage.getItem(pref));
      if (saved) {
        enabled = saved.enabled !== false;
        manual = new Map(saved.manual);
        excluded = new Set(saved.excluded);
        covers = new Map(saved.covers);
      }
    } catch { /* Corrupt preferences leave the original files untouched. */ }
    function save() {
      try { storage.setItem(pref, JSON.stringify({enabled, manual: [...manual], excluded: [...excluded], covers: [...covers]})); }
      catch { warn('分组设置仅在本次打开期间有效'); }
    }
    function matchKey(asset) {
      const { id, sourceURL, kind, sourceLibraryId } = asset;
      if (!id || asset.trashed || asset.importing || excluded.has(id)) return;
      let key = manual.get(id);
      if (!key && sourceURL && (kind === 'image' || kind === 'video' || asset.extension === 'livp')) {
        let entry = sources.get(id);
        if (entry?.sourceURL !== sourceURL) {
          entry = { sourceURL, key: postKey(sourceURL) };
          sources.set(id, entry);
        }
        key = entry.key;
      }
      return key ? JSON.stringify([sourceLibraryId, key]) : undefined;
    }
    function expandHits() {
      for (const [key, rows] of groups) if (rows.length > 1) expanded.add(key);
    }
    function project(rows, flat = false) {
      groups.clear(); badges.clear(); keys.clear();
      if (!enabled || flat) return rows;
      if (sources.size > Math.max(1024, rows.length * 3)) sources.clear();
      for (const asset of rows) {
        const { id } = asset;
        const key = matchKey(asset);
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(asset);
        keys.set(id, key);
      }
      if (!groups.size) return rows;
      const result = [];
      for (const asset of rows) {
        const key = keys.get(asset.id);
        const members = groups.get(key);
        if (!members || members.length < 2) { result.push(asset); continue; }
        if (members[0] !== asset) continue;
        const ordered = inPostOrder(members, JSON.parse(key)[1]);
        const cover = syncedCovers?.cover(key, members) || members.find(item => item.id === covers.get(key)) || ordered[0];
        const open = expanded.has(key);
        if (!open) result.push(cover);
        else if (ordered === members) {
          result.push(cover);
          for (const member of members) if (member !== cover) result.push(member);
        } else for (const member of ordered) result.push(member);
        badges.set(cover.id, open ? -members.length : members.length);
      }
      return result;
    }
    // Use the actual projected cover, including a manually selected cover.
    function memberCovers() {
      const result = new Map();
      for (const cover of badges.keys()) {
        for (const member of groups.get(keys.get(cover))) {
          if (member.id !== cover) result.set(member.id, cover);
        }
      }
      return result;
    }
    function status(id) {
      const key = keys.get(id), count = groups.get(key)?.length;
      return count > 1 ? { expanded: expanded.has(key), count } : null;
    }
    function sequence(id) {
      const key = keys.get(id);
      const members = groups.get(key);
      if (!members || members.length < 2) return;
      const post = JSON.parse(key)[1];
      if (!post.startsWith('xhs/') && !post.startsWith('dy/')) return;
      const numbers = new Set(), totals = new Set();
      for (const item of members) {
        // Standalone video in a mixed Xiaohongshu album has no photo slot.
        if (post.startsWith('xhs/') && item.kind === 'video') continue;
        const ordinal = item.postPosition?.key === post ? item.postPosition.index : position(item.name, post);
        if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 200) return;
        numbers.add(ordinal);
        const total = item.postPosition?.key === post && item.postPosition.total;
        if (Number.isInteger(total) && total >= ordinal && total <= 36) totals.add(total);
      }
      const gaps = [];
      const end = Math.max(...numbers, totals.size === 1 ? [...totals][0] : 0);
      for (let i = 1; i <= end; i++) if (!numbers.has(i)) gaps.push(i);
      const first = numbers.has(1) ? inPostOrder(members, post)[0].id : null;
      return { first, gaps };
    }
    function menuStatus(id) {
      const state = status(id);
      if (!state) return null;
      const info = sequence(id);
      return { ...state, cover: badges.has(id), gaps: info?.gaps || [],
        restore: !!info?.first && info.first !== id && !badges.has(info.first) };
    }
    // Read only the group represented by this visible cover in the current view.
    // Never expand the stack or include members filtered out of the projection.
    function collapsedMembers(id) {
      if (!enabled || !(badges.get(id) > 1)) return [];
      const key = keys.get(id);
      if (!key || expanded.has(key)) return [];
      return inPostOrder(groups.get(key), JSON.parse(key)[1]).slice();
    }
    function selectGroup(id) {
      const key = keys.get(id);
      if (!status(id)) return [];
      expanded.add(key);
      return inPostOrder(groups.get(key), JSON.parse(key)[1]).map(item => item.id);
    }
    function action(id, type) {
      const key = keys.get(id);
      if (!status(id)) return false;
      if (type === 'stack-toggle') expanded.has(key) ? expanded.delete(key) : expanded.add(key);
      else if (type === 'stack-reveal') {
        if (expanded.has(key) || badges.has(id)) return false;
        expanded.add(key);
      } else if (type === 'stack-first') {
        const first = sequence(id)?.first;
        return !!first && action(first, 'stack-cover');
      } else if (type === 'stack-cover') {
        covers.set(key, id);
        syncedCovers?.pin(key, groups.get(key).find(item => item.id === id));
        save();
      }
      else if (type === 'stack-detach') {
        manual.delete(id); excluded.add(id);
        if (covers.get(key) === id) covers.delete(key);
        save();
      } else return false;
      return true;
    }
    function group(items) {
      if (items.length < 2 || items.some(a => a.trashed || a.importing || a.sourceLibraryId !== items[0].sourceLibraryId)) return false;
      const key = 'manual/' + crypto.randomUUID();
      for (const { id } of items) { manual.set(id, key); excluded.delete(id); }
      enabled = true;
      save();
      return true;
    }
    return { matchKey, expandHits, project, selectGroup, collapsedMembers, badges, memberCovers, status, menuStatus, action, group, get enabled() { return enabled; },
      expandedKeys() { return [...expanded].slice(-256); },
      restoreExpanded(keys) {
        expanded.clear();
        if (enabled && Array.isArray(keys)) for (const key of keys.slice(-256)) {
          if (typeof key === 'string' && key.length <= 1024) expanded.add(key);
        }
      },
      setEnabled(value) { enabled = value; expanded.clear(); save(); } };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create, postKey, position, inPostOrder };
  else {
    window.createJianCangPhotoStacks = create;
    window.jianCangPostKey = postKey;
    window.jianCangPostOrder = inPostOrder;
  }
})();
