'use strict';

(() => {
  const storeName = 'documents';
  const databaseName = 'jiancang-pdf-text-v1';
  const maxDiskEntries = 128;
  const maxMemoryEntries = 12;
  const batchDelay = 120;

  function openCache() {
    if (!globalThis.indexedDB) return Promise.resolve(null);
    return new Promise(resolve => {
      let request;
      try { request = indexedDB.open(databaseName, 1); }
      catch { resolve(null); return; }
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' })
        .createIndex('savedAt', 'savedAt');
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    });
  }

  async function getCache(cache, id, revision) {
    const db = await cache;
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(id);
        request.onsuccess = () => resolve(request.result?.revision === revision ? request.result : null);
        request.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }

  async function writeCache(cache, value) {
    const db = await cache;
    if (!db) return;
    try {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      store.put(value);
      const count = store.count();
      count.onsuccess = () => {
        let remove = count.result - maxDiskEntries;
        if (remove <= 0) return;
        const cursor = store.index('savedAt').openKeyCursor();
        cursor.onsuccess = () => {
          if (!cursor.result || remove <= 0) return;
          store.delete(cursor.result.primaryKey);
          remove--;
          cursor.result.continue();
        };
      };
    } catch { /* Current searches also work without a disk cache. */ }
  }

  function matchPages(pages, terms) {
    const positives = terms.filter(term => !term.excluded).map(term => term.text);
    const hits = new Set();
    let firstHit;
    let firstWholeMatch;
    for (const page of pages) {
      for (const term of terms) {
        if (page.text.includes(term.text)) hits.add(term.text);
      }
      if (!firstWholeMatch && positives.length && positives.every(term => page.text.includes(term))) {
        firstWholeMatch = page.number;
      }
      if (!firstHit && positives.some(term => page.text.includes(term))) firstHit = page.number;
    }
    return { hits, page: firstWholeMatch ?? firstHit, hasText: pages.length > 0 };
  }

  window.createJianCangPdfTextIndex = ({ revisionFor, urlFor, onChange,
    canRead = window.canIndexJianCangPdf, extract = window.readJianCangPdfText }) => {
    let current;
    let cache;
    let refresh;
    const memory = new Map();
    const changed = run => {
      if (refresh) return;
      refresh = setTimeout(() => {
        refresh = null;
        if (current === run) onChange();
      }, batchDelay);
    };

    async function scan(run) {
      const signal = run.controller.signal;
      cache ??= openCache();
      for (const input of run.inputs) {
        if (signal.aborted) return;
        const { asset, revision } = input;
        const id = asset.id;
        let record = memory.get(id);
        if (record?.revision !== revision) record = await getCache(cache, id, revision);
        if (signal.aborted) return;
        if (!record) {
          try {
            const result = await extract(urlFor(asset), asset, signal);
            if (signal.aborted) return;
            record = { id, revision, savedAt: Date.now(), pages: result.pages, partial: result.partial };
            void writeCache(cache, record);
          } catch {
            if (signal.aborted) return;
            run.skipped++;
          }
        }
        if (record) {
          memory.delete(id);
          memory.set(id, record);
          if (memory.size > maxMemoryEntries) memory.delete(memory.keys().next().value);
          if (record.partial) run.skipped++;
          run.matches.set(id, matchPages(record.pages, run.terms));
        }
        run.completed++;
        changed(run);
        // Let input, scrolling and gallery paints run between documents,
        // including when every document is already in the memory cache.
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    return {
      update(assets, terms) {
        const pdfs = terms?.length ? assets.filter(asset => asset.kind === 'pdf') : [];
        const inputs = pdfs.filter(canRead).map(asset => ({ asset, revision: revisionFor(asset) }));
        const skipped = pdfs.length - inputs.length;
        const key = JSON.stringify([terms || [], skipped, inputs.map(({ asset, revision }) => [asset.id, revision])]);
        if (current?.key === key) return;
        current?.controller.abort();
        clearTimeout(current?.timer);
        clearTimeout(refresh);
        refresh = null;
        current = { key, inputs, terms: terms || [], skipped, completed: 0, matches: new Map(), controller: new AbortController() };
        if (!inputs.length) return;
        const run = current;
        run.timer = setTimeout(() => void scan(run), 360);
      },
      match(asset) { return current?.matches.get(asset.id); },
      progress() {
        return { completed: current?.completed ?? 0, total: current?.inputs.length ?? 0, skipped: current?.skipped ?? 0 };
      },
    };
  };
})();
