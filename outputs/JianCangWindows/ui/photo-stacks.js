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
  function create(storage, warn = () => {}) {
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
    function project(rows, flat = false) {
      groups.clear(); badges.clear(); keys.clear();
      if (!enabled || flat) return rows;
      if (sources.size > Math.max(1024, rows.length * 3)) sources.clear();
      for (const asset of rows) {
        const { id, sourceURL, kind, sourceLibraryId } = asset;
        if (asset.trashed || asset.importing || excluded.has(id)) continue;
        let key = manual.get(id);
        if (!key && sourceURL && (kind === 'image' || kind === 'video' || asset.extension === 'livp')) {
          let entry = sources.get(id);
          if (entry?.sourceURL !== sourceURL) {
            entry = { sourceURL, key: postKey(sourceURL) };
            sources.set(id, entry);
          }
          key = entry.key;
        }
        if (!key) continue;
        key = JSON.stringify([sourceLibraryId, key]);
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
        const cover = covers.has(key) && members.find(item => item.id === covers.get(key)) || asset;
        result.push(cover);
        const open = expanded.has(key);
        if (open) for (const member of members) if (member !== cover) result.push(member);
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
    function action(id, type) {
      const key = keys.get(id);
      if (!status(id)) return false;
      if (type === 'stack-toggle') expanded.has(key) ? expanded.delete(key) : expanded.add(key);
      else if (type === 'stack-reveal') {
        if (expanded.has(key) || badges.has(id)) return false;
        expanded.add(key);
      } else if (type === 'stack-cover') { covers.set(key, id); save(); }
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
    return { project, badges, memberCovers, status, action, group, get enabled() { return enabled; },
      setEnabled(value) { enabled = value; expanded.clear(); save(); } };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create, postKey };
  else window.createJianCangPhotoStacks = create;
})();
