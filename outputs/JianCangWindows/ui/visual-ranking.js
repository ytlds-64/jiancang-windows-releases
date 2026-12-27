'use strict';

(() => {
  // Two sorted runs are always in submission order. Keep the earlier run
  // first on ties, including ties across late analysis and cached batches.
  function merge(a, b) {
    if (!a.length) return b;
    if (!b.length) return a;
    const items = new Array(a.length + b.length);
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      items[i + j] = j >= b.length || (i < a.length && a[i][1] >= b[j][1]) ? a[i++] : b[j++];
    }
    return items;
  }

  function createRanker(invoke, pack) {
    const generation = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36);
    // Records are scoped by library ID, asset ID and media revision in the
    // caller. Replacing a record allocates a fresh token, never an old score.
    const keys = new WeakMap();
    let serial = 0;
    return async function rank(queries, records, series, all) {
      const entries = records.map(row => {
        const key = keys.get(row);
        return key ? [key] : [++serial, pack(row)];
      });
      const result = await invoke(queries, entries, { rank:true, ordered:true, generation, series, all });
      // Older hosts can answer the legacy request shape. Fall back locally,
      // rather than interpreting their score matrix as an empty result.
      if (!Array.isArray(result?.ordered) || !Array.isArray(result?.missing)) throw Error('检索版本不同');
      const missed = new Set(result.missing);
      records.forEach((row, i) => {
        if (missed.has(i)) keys.delete(row);
        else keys.set(row, entries[i][0]);
      });
      return result;
    };
  }

  function orderedResults() {
    let ranked = [];
    const runs = [];
    return {
      append(items) {
        if (!items.length) return;
        // Pair runs of similar age, avoiding a full sort for every intermediate
        // paint. Late results never change ties already visible to the user.
        let i = 0;
        while (runs[i]) { items = merge(runs[i], items); runs[i++] = null; }
        runs[i] = items;
      },
      publish() {
        let delta = [];
        for (const run of runs) if (run) delta = merge(run, delta);
        runs.length = 0;
        ranked = merge(ranked, delta);
        const ranks = new Map();
        ranked.forEach(([id], i) => ranks.set(id, i));
        return ranks;
      }
    };
  }

  const api = { createRanker, orderedResults };
  if (typeof module !== 'undefined') module.exports = api;
  else window.jianCangRanking = api;
})();
