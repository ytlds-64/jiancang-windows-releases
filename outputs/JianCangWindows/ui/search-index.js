'use strict';

(() => {
  // The catalog remains authoritative. No IPC runs inside the synchronous
  // filter. A known answer may accelerate it, never delay or rerun a render.
  const minimum = 2048, maximum = 500000;
  const malformed = /[\uD800-\uDFFF]/u;
  const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 0));

  window.createJianCangSearchIndex = (invoke, textFor) => {
    if (typeof invoke !== 'function') return null;
    let catalog = null, active = null, running = false;
    let retired = null, serial = 0;
    async function send(state, op, payload = {}) {
      let timeout;
      try {
        const response = await Promise.race([
          invoke({ op, generation: state.generation, size: state.size, revision: state.revision, ...payload }),
          new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Search timeout')), 3000); }),
        ]);
        const bytes = response instanceof ArrayBuffer ? new Uint8Array(response) : response;
        if (!(bytes instanceof Uint8Array) || bytes.length !== (op === 'query' ? Math.ceil(state.size / 8) : 0)) {
          throw new Error('Invalid search response');
        }
        return bytes;
      } finally { clearTimeout(timeout); }
    }

    async function pump() {
      if (running) return;
      running = true;
      try {
        for (;;) {
          if (retired) {
            const old = retired;
            retired = null;
            try { await send(old, 'clear'); } catch { /* A new reset supersedes it. */ }
          }
          const s = active;
          if (!s || s.failed) break;
          try {
            if (!s.started) {
              s.started = true;
              await send(s, 'reset');
              continue;
            }
            if (s.cursor < s.size || s.dirty.size) {
              // Keep normalization and the synchronous part of invoke bounded,
              // including documents with large OCR or notes.
              const slice = performance.now(), entries = [];
              let chars = 0, visited = 0;
              while (s.cursor < s.size || s.dirty.size) {
                const i = s.cursor < s.size ? s.cursor++ : s.dirty.values().next().value;
                s.dirty.delete(i);
                const asset = s.assets[i];
                const text = textFor(asset);
                s.ordinals.set(asset, i);
                if (s.texts[i] === text) {
                  // Same ordinal and normalized value in a new catalog snapshot.
                  // Only the object identity needed rebinding.
                } else if (text.length > 128000 || malformed.test(text)) {
                  s.texts[i] = undefined; // Always use JS for this asset.
                  entries.push([i, '']);
                } else {
                  s.texts[i] = text;
                  entries.push([i, text]);
                  chars += text.length;
                }
                if (++visited >= 500 || chars >= 80000 || performance.now() - slice >= 4) break;
              }
              if (entries.length) {
                s.answers.clear();
                s.answer = null;
                await send(s, 'patch', { revision: ++s.revision, entries });
              }
              if (active === s && (s.cursor < s.size || s.dirty.size)) await yieldFrame();
              continue;
            }
            const wanted = s.wanted;
            if (!wanted || wanted.key === s.answer?.key) break;
            const bits = await send(s, 'query', { terms: wanted.terms });
            if (active === s && s.wanted === wanted && !s.dirty.size) {
              // Four bitsets use at most 250 KB for 500k rows. Save only
              // answers from this exact revision, never a filtered gallery.
              s.answer = { key: wanted.key, bits };
              s.answers.set(wanted.key, s.answer);
              if (s.answers.size > 4) s.answers.delete(s.answers.keys().next().value);
            }
          } catch {
            // One failed native session should not add retries to every keypress.
            if (active === s) {
              s.failed = true;
              s.answers.clear();
              s.answer = null;
              s.ordinals = s.texts = null;
              retired = s;
            }
          }
        }
      } finally { running = false; }
    }

    function setAssets(assets, changes, projection) {
      if (assets === catalog) return;
      // A metadata-only edit replaces the projected JS objects. Retain the
      // Rust session only if every stable ID still owns exactly the same bit.
      // Unvisited rows use synchronous JS until the incremental pass binds them.
      const verified = projection?.base === catalog && Array.isArray(changes);
      const bounds = verified && projection.ordinals;
      const stable = (row,i) => row?.id && row.id === catalog[i]?.id;
      if (active?.started && !active.failed && assets?.length === active.size &&
          (bounds ? bounds.every(i=>stable(assets[i],i)) : verified || assets.every(stable))) {
        if(Array.isArray(changes)) {
          // Rebind replaced objects even for a rating-only edit. Unvisited
          // rows will use the new snapshot when their turn in the pump comes.
          if (bounds) {
            for (const i of bounds) if (i < active.cursor) active.ordinals.set(assets[i],i);
          } else {
            for(let i=0;i<active.cursor;i++)if(assets[i]!==catalog[i])active.ordinals.set(assets[i],i);
          }
          for(const i of changes)if(i<active.cursor)active.dirty.add(i);
          catalog=active.assets=assets;
          void pump();
          return;
        }
        catalog = active.assets = assets;
        active.ordinals = new WeakMap();
        active.cursor = 0;
        active.dirty.clear();
        void pump();
        return;
      }
      if (active?.started && !active.failed) retired = active;
      active = null;
      catalog = assets;
      if (retired) void pump();
      if (assets && assets.length >= minimum && assets.length <= maximum && globalThis.requestIdleCallback) {
        requestIdleCallback(() => {
          if (assets === catalog && !active) prepare([]);
        }, { timeout: 2000 });
      }
    }
    function prepare(terms) {
      if (!catalog || catalog.length < minimum || catalog.length > maximum || active?.failed) return null;
      if (!active) {
        active = { generation: globalThis.crypto?.randomUUID?.() ?? [Date.now(), ++serial].join('-'), size: catalog.length, assets: catalog,
          revision: 0, cursor: 0, answers: new Map(), texts: [], ordinals: new WeakMap(), dirty: new Set() };
      }
      const s = active;
      if (terms?.length && terms.length <= 256 && !terms.some(t => malformed.test(t.text))) {
        const request = terms.map(t => [t.text, t.excluded]);
        const key = JSON.stringify(request);
        if (s.wanted?.key !== key) {
          s.wanted = { key, terms: request };
          const cached = s.answers.get(key);
          if (cached) {
            s.answers.delete(key);
            s.answers.set(key, cached);
          }
          s.answer = cached;
        }
      } else s.wanted = null;
      void pump();
      const answer = s.answer;
      if (!answer || answer.key !== s.wanted?.key) return null;
      return (asset, text) => {
        if (active !== s || s.answer !== answer) return undefined;
        const i = s.ordinals.get(asset);
        if (i === undefined || s.assets[i] !== asset || s.texts[i] === undefined) return undefined;
        // OCR and tag aliases may change in place. Match this row locally now
        // and coalesce updates into one patch after this render.
        if (s.texts[i] !== text) {
          if (!s.dirty.size) queueMicrotask(pump);
          s.dirty.add(i);
          return undefined;
        }
        return (answer.bits[i >> 3] & (1 << (i & 7))) !== 0;
      };
    }
    return { setAssets, prepare };
  };
})();
