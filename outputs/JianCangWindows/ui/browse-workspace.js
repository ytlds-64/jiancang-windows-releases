'use strict';

(() => {
  const key = 'jiancang-browse-workspaces-v1';
  const maximumWorkspaces = 48;
  const maximumExpanded = 256;
  const sections = new Set(['all', 'favorites', 'stash', 'unfiled', 'untagged', 'recent', 'copies', 'trash', 'collection']);
  const validID = value => typeof value === 'string' && value.length > 0 && value.length <= 200;

  function validBookmark(bookmark) {
    if (!bookmark || !Number.isFinite(bookmark.top) || bookmark.top < 0 || bookmark.top > 300_000_000) return null;
    const id = validID(bookmark.id) ? bookmark.id : null;
    const offset = Number.isFinite(bookmark.offset) && bookmark.offset >= 0 && bookmark.offset < 4096 ? bookmark.offset : 0;
    return { top: bookmark.top, id, offset };
  }

  function clean(value) {
    if (!value || !sections.has(value.section) || (value.section === 'collection' && !validID(value.collectionId))) return null;
    const expanded = Array.isArray(value.expanded) ? value.expanded.filter(validID).slice(-maximumExpanded) : [];
    return { section: value.section, collectionId: value.section === 'collection' ? value.collectionId : null,
      expanded: [...new Set(expanded)], bookmark: validBookmark(value.bookmark) };
  }

  window.createJianCangBrowseWorkspace = function createBrowserWorkspace(storage) {
    const records = new Map();
    try {
      const payload = JSON.parse(storage.getItem(key) || '[]');
      for (const pair of Array.isArray(payload) ? payload.slice(-maximumWorkspaces) : []) {
        if (!Array.isArray(pair) || pair.length !== 2 || (pair[0] !== null && !validID(pair[0]))) continue;
        const value = clean(pair[1]);
        if (value) records.set(pair[0], value);
      }
    } catch { /* Continue with an in-memory workspace when storage is unavailable. */ }
    return {
      read(scope) { return records.get(scope); },
      remember(scope, input) {
        const value = clean(input);
        if (!value || (scope !== null && !validID(scope))) return;
        if (JSON.stringify(records.get(scope)) === JSON.stringify(value)) return;
        records.delete(scope);
        records.set(scope, value);
        if (records.size > maximumWorkspaces) records.delete(records.keys().next().value);
        try { storage.setItem(key, JSON.stringify([...records])); } catch { /* This session can still restore views. */ }
      },
    };
  };

  // The session is device-local. Never serialize the viewer, media, drafts or pending bulk actions.
  const sessionKey = 'jiancang-last-tabs-v1';
  const cleanID = value => validCollectionKey(value) ? value : null;
  function cleanTab(tab) {
    const source = tab?.snapshot;
    const view = window.normalizeBrowseCriteria(source?.view);
    if (!view || view.scopeId !== source.view.scopeId || (view.section === 'collection' && !view.collectionId)) return null;
    const beforeSmart = window.normalizeBrowseCriteria(source.beforeSmart);
    const expanded = Array.isArray(source.expanded) ? source.expanded.filter(validCollectionKey).slice(-maximumExpanded) : [];
    return { title: typeof tab.title === 'string' ? tab.title.slice(0, 256) : '素材',
      snapshot: { view, smartId: cleanID(source.smartId), beforeSmart, expanded,
        selectedId: cleanID(source.selectedId), bookmark: validBookmark(source.bookmark) } };
  }
  window.cleanJianCangProject = snapshot => cleanTab({snapshot})?.snapshot;
  window.createBrowseSession = function (storage) {
    let previous = '';
    return {
      save(session) {
        try {
          const value = JSON.stringify(session);
          if (value === previous) return;
          if (value.length > 524288) { storage.removeItem(sessionKey); previous = ''; return; }
          storage.setItem(sessionKey, value);
          previous = value;
        } catch { /* A full or read-only profile must not block browsing. */ }
      },
      read() {
        try {
          const raw = storage.getItem(sessionKey);
          if (!raw || raw.length > 524288) return null;
          const state = JSON.parse(raw);
          if (!Array.isArray(state.tabs) || state.tabs.length > 24 || !Number.isInteger(state.index)) return null;
          const tabs = state.tabs.map(cleanTab);
          const current = tabs[state.index];
          if (!current) return null;
          return { current, tabs: tabs.filter(Boolean), groups: Array.isArray(state.groups) ? state.groups : [] };
        } catch { return null; }
      },
    };
  };

  const layoutsKey = 'jiancang-collection-layouts-v1';
  const maximumLayouts = 512;
  const layouts = new Set(['masonry', 'rows', 'list', 'grid']);
  const validCollectionKey = value => typeof value === 'string' && value.length > 0 && value.length <= 401;

  function cleanLayout(input) {
    const value = {};
    if (Number.isInteger(input?.gap) && input.gap >= 2 && input.gap <= 20) value.gap = input.gap;
    if (layouts.has(input?.layout)) value.layout = input.layout;
    if (Number.isFinite(input?.tileSize) && input.tileSize >= 108 && input.tileSize <= 310) value.tileSize = input.tileSize;
    if (typeof input?.captions === 'boolean') value.captions = input.captions;
    return value;
  }

  window.createJianCangCollectionLayouts = function createCollectionLayouts(storage) {
    const records = new Map();
    try {
      const payload = JSON.parse(storage.getItem(layoutsKey) || '[]');
      for (const pair of Array.isArray(payload) ? payload.slice(-maximumLayouts) : []) {
        if (!Array.isArray(pair) || pair.length !== 2 || !validCollectionKey(pair[0])) continue;
        const value = cleanLayout(pair[1]);
        if (Object.keys(value).length) records.set(pair[0], value);
      }
    } catch { /* Keep collection preferences for the current session. */ }
    function save() {
      try { storage.setItem(layoutsKey, JSON.stringify([...records])); } catch { /* Keep the in-memory preference. */ }
    }
    return {
      read(id, defaults) {
        return { ...cleanLayout(defaults), ...records.get(id) };
      },
      has(id) { return records.has(id); },
      update(id, input) {
        if (!validCollectionKey(id)) return;
        const value = { ...records.get(id), ...cleanLayout(input) };
        if (!Object.keys(value).length) return;
        records.delete(id);
        records.set(id, value);
        if (records.size > maximumLayouts) records.delete(records.keys().next().value);
      },
      clear(id) { if (records.delete(id)) save(); },
      save,
    };
  };
})();
