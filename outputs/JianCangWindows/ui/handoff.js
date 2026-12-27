'use strict';

// Format 6 sidecars. Never publish a file path, URL, search string or device name.
(() => {
  const hash = /^[0-9a-f]{64}$/;
  const platforms = ['iPhone', 'iPad', 'Mac', 'Windows'];
  const kinds = ['image', 'video', 'audio', 'pdf', 'document', 'link'];
  const aspects = ['portrait', 'landscape', 'square'];
  function decode(payload) {
    if (!payload || payload.length > 4096) return null;
    let p;
    try { p = JSON.parse(payload); } catch { return null; }
    if (p?.version !== 1 || !platforms.includes(p.platform) || typeof p.assetID !== 'string' ||
        !hash.test(p.assetID) || !Number.isSafeInteger(p.updatedMS) || p.updatedMS <= 0 ||
        p.updatedMS > Date.now() + 300000) return null;
    return { assetID: p.assetID, updatedMS: p.updatedMS, platform: p.platform,
      collectionID: typeof p.collectionID === 'string' && p.collectionID.length <= 256 ? p.collectionID : null,
      kind: kinds.includes(p.kind) ? p.kind : null, orientation: aspects.includes(p.orientation) ? p.orientation : null,
      minimumRating: Number.isInteger(p.minimumRating) && p.minimumRating >= 1 && p.minimumRating <= 5 ? p.minimumRating : 0,
      favoritesOnly: p.favoritesOnly === true,
      seconds: Number.isFinite(p.seconds) && p.seconds >= 0 && p.seconds < 604800 ? p.seconds : 0 };
  }

  function batchReview({batch,entries}) {
    const r = batch?.review;
    if (batch?.version !== 1 || !platforms.includes(batch.platform) ||
        r?.version !== 1 || !platforms.includes(r.platform) || !Number.isSafeInteger(r.updatedMS) ||
        r.updatedMS <= 0 || r.updatedMS > Date.now()+300000 ||
        !['reviewing','ready','missing','delivered'].includes(r.stage) || !Array.isArray(entries)) return null;
    const order = entries.map(item=>item.assetID);
    const valid = new Set(order);
    if (valid.size !== entries.length || entries.length > 500 || !order.every(id=>typeof id==='string' && hash.test(id))) return null;
    for (const list of [r.selectedIDs,r.revisitIDs,r.seenIDs]) {
      if (!Array.isArray(list) || list.length>valid.size || new Set(list).size!==list.length ||
          list.some(id=>!valid.has(id))) return null;
    }
    const selected = new Set(r.selectedIDs);
    if (r.revisitIDs.some(id=>selected.has(id)) || (!selected.size && ['ready','delivered'].includes(r.stage))) return null;
    const label = {reviewing:'复选中',ready:'待交付',missing:'待补件',delivered:'已交付'}[r.stage];
    return {version:1,stage:r.stage,platform:r.platform,updatedMS:r.updatedMS,selectedIDs:order.filter(id=>selected.has(id)),
      revisitIDs:r.revisitIDs,seenIDs:r.seenIDs,label};
  }

  function pendingBatches(rows) {
    const batches = [];
    for (const row of rows) {
      if (!row.payload) continue;
      try {
        const {batch,entries} = JSON.parse(row.payload);
        if (batch?.version !== 1 || !platforms.includes(batch.platform) ||
            !Number.isSafeInteger(batch.updatedMS) || batch.updatedMS <= 0 || batch.updatedMS > Date.now()+300000 ||
            !Array.isArray(entries) || !entries.length || entries.length>500 ||
            entries.some(entry=>typeof entry?.assetID!=='string' || !hash.test(entry.assetID)) ||
            new Set(entries.map(item=>item.assetID)).size!==entries.length) continue;
        const review = batchReview({batch,entries});
        batches.push({id:row.id, platform:batch.platform, updatedMS:review?.updatedMS ?? batch.updatedMS,
          ...(review && {review}), ids:entries.map(item=>item.assetID)});
      } catch { /* A malformed shortlist never blocks resuming playback. */ }
    }
    return batches.sort((a,b)=>b.updatedMS-a.updatedMS).slice(0,20);
  }
  function create({ bridge, getLibraries, getAsset, view, resume, notify, openBatch }) {
    const jobs = new Map();
    const warnings = new Map();
    const key = source => 'jiancang.handoff.v1.' + source.libraryId.toLowerCase();
    const device = source => {
      try { return localStorage.getItem(key(source)); } catch { return null; }
    };
    const current = source => source && getLibraries().some(s => s.id === source.id && s.libraryId === source.libraryId);
    const enabled = source => current(source) && Boolean(device(source));
    const pendingKey = (source, owner) => key(source) + '.pending.' + owner;
    function schedule(source, kind, id, data, retry = false) {
      if (!id || !source.syncWritable || !enabled(source)) return;
      const name = key(source) + kind + id;
      const previous = jobs.get(name);
      if (retry && previous) return;
      clearTimeout(previous?.timer);
      const payload = JSON.stringify(data);
      const pending = kind === 'continuity' ? pendingKey(source, id) : null;
      // Store only the latest normalized position. Do not persist searches,
      // paths or the contents of a shortlist in the retry slot.
      if (pending && !retry) {
        try { localStorage.setItem(pending, payload); } catch { /* Still try writing online. */ }
      }
      const job = { task: previous?.task, owner: device(source), since: previous?.since ?? Date.now() };
      const live = () => jobs.get(name) === job && current(source) && device(source) === job.owner;
      const finish = () => {
        if (!live()) return;
        if (pending) {
          try { localStorage.removeItem(pending); } catch { /* Next retry compares with the remote. */ }
        }
        warnings.delete(source.id);
      };
      jobs.set(name, job);
      job.timer = setTimeout(() => {
        job.task = (async () => {
          try {
            await previous?.task;
            if (!live()) return;
            const rows = await bridge.studioList(source.id, kind);
            if (!live()) return;
            const remote = rows.find(r => r.id === id);
            if (pending && remote) {
              const position = decode(remote.payload);
              if (!position) throw new Error('云端进度格式暂不支持，已保留本机进度。');
              // A previous session may have published a newer position, or
              // crashed between committing the payload and clearing the slot.
              if (position.updatedMS >= data.updatedMS) return finish();
            }
            await bridge.studioWrite(source.id, kind, null, id, payload, remote?.token ?? null);
            finish();
          } catch (err) {
            if (live()) warnings.set(source.id, err.message || '进度同步失败');
          } finally {
            if (jobs.get(name) === job) jobs.delete(name);
          }
        })();
      }, retry ? 0 : Math.max(0, Math.min(750, 5000 - (Date.now() - job.since))));
    }

    function retryPending() {
      for (const source of getLibraries()) {
        const owner = device(source);
        if (!source.syncWritable || !owner) continue;
        let position;
        try { position = decode(localStorage.getItem(pendingKey(source, owner))); } catch { continue; }
        if (position?.platform !== 'Windows') continue;
        schedule(source, 'continuity', owner, { version: 1, ...position }, true);
      }
    }
    globalThis.addEventListener?.('online', retryPending);
    globalThis.addEventListener?.('focus', retryPending);

    let last;
    function remember(asset) {
      if (!asset || asset.trashed || !hash.test(asset.sourceAssetId)) return;
      const source = getLibraries().find(s => s.id === asset.sourceLibraryId);
      if (!source || !enabled(source)) return;
      const { kind, section, collectionId, advanced } = view() || {};
      const p = decode(JSON.stringify({ version: 1, updatedMS: Date.now(), platform: 'Windows',
        assetID: asset.sourceAssetId, kind, orientation: advanced?.aspect, minimumRating: Number(advanced?.rating),
        favoritesOnly: section === 'favorites', collectionID: section === 'collection' &&
          collectionId?.startsWith(source.id + ':') ? collectionId.slice(source.id.length + 1) : null,
        seconds: asset.kind === 'video' ? globalThis.jianCangVideoTime?.(asset.id) : 0 }));
      if (!p) return;
      last = { source, assetID: asset.id, position: { ...p, version: 1 } };
      schedule(source, 'continuity', device(source), last.position);
    }

    function videoTime(id, seconds) {
      if (!last || last.assetID !== id || !Number.isFinite(seconds) || seconds < 0) return;
      const { source, position } = last;
      // The player already throttles playback ticks. Keep the exact pause, seek and close offsets.
      if (!enabled(source) || seconds === position.seconds || seconds >= 604800) return;
      last.position = { ...position, seconds, updatedMS: Date.now() };
      schedule(source, 'continuity', device(source), last.position);
    }

    function show() {
      retryPending();
      const dialog = document.createElement('dialog');
      dialog.className = 'picking-shortlists-dialog';
      dialog.setAttribute('aria-label', '跨端接续');
      const add = (host, tag, text, cls) => {
        const el = document.createElement(tag);
        if (text) el.textContent = text;
        if (cls) el.className = cls;
        host.append(el);
        return el;
      };
      const header = add(dialog, 'header');
      add(header, 'h2', '跨端接续');
      const close = add(header, 'button', '×', 'icon-button');
      close.setAttribute('aria-label', '关闭');
      close.onclick = () => dialog.close();
      const body = add(dialog, 'section');
      const intro = add(body, 'p', '启用后，同步本库最近浏览的素材、集合、类型、方向、最低评分、视频进度和选片勾选。多选后在选片清单中保存待整理批次。不会同步搜索词或设备路径。关闭后停止更新。', 'muted');
      const list = add(body, 'div', null, 'picking-shortlists-list');
      for (const source of getLibraries()) {
        const label = add(list, 'label', null, 'picking-shortlists-row');
        const check = add(label, 'input');
        check.type = 'checkbox';
        check.checked = enabled(source);
        add(label, 'span', source.directoryName || source.name || '同步库');
        const options = add(list, 'div', null, 'picking-shortlists-list');
        let revision = 0;
        async function refresh() {
          const request = ++revision;
          options.replaceChildren();
          if (!check.checked) return;
          const status = add(options, 'p', '正在读取进度…', 'muted');
          try {
            const records = await bridge.studioList(source.id, 'continuity');
            if (request !== revision || !enabled(source) || !dialog.open) return;
            const rows = records.filter(row => row.id !== device(source)).map(row => decode(row.payload))
              .filter(Boolean).sort((a,b) => b.updatedMS - a.updatedMS);
            status.textContent = warnings.get(source.id) || (!source.syncWritable ? '只读库，开启双向同步后可分享本机进度。'
              : rows.length ? '选择一条记录继续浏览' : '其他设备启用并浏览本库后，将在这里显示。');
            for (const p of rows.slice(0, 20)) {
              const asset = getAsset(source.id, p.assetID);
              const button = add(options, 'button', p.platform + ' · ' + new Date(p.updatedMS).toLocaleString() +
                ' · ' + (asset?.name || '等待素材同步') + (p.seconds ? ' · ' + Math.floor(p.seconds) + ' 秒' : ''), 'outline-button');
              button.disabled = !asset;
              button.onclick = () => {
                if (!enabled(source)) return notify('同步库连接已变化，请重新打开。');
                dialog.close();
                resume(source, p);
              };
            }
          } catch (e) { status.textContent = e.message || '读取失败，请稍后再试。'; }
          if (!openBatch || request!==revision || !enabled(source) || !dialog.open) return;
          try {
            const batches = pendingBatches(await bridge.studioList(source.id,'shortlist'));
            if (request!==revision || !enabled(source) || !dialog.open) return;
            if (batches.length) add(options,'strong','待整理批次');
            for (const batch of batches) {
              const assets = batch.ids.map(id=>getAsset(source.id,id));
              const missing = assets.filter(item=>!item || item.trashed).length;
              const offline = assets.filter(item=>item && !item.trashed && item.available===false && item.kind!=='link').length;
              const details = [batch.review?.label,batch.platform,new Date(batch.updatedMS).toLocaleString(),batch.ids.length+' 份',
                missing && missing+' 份已删除或未同步',offline && offline+' 份原件暂不可读'].filter(Boolean);
              const jump = add(options,'button',details.join(' · '),'outline-button');
              jump.onclick = () => {
                if (!enabled(source)) return notify('同步库连接已变化，请重新打开。');
                dialog.close();
                openBatch(source,batch.id);
              };
            }
          } catch { add(options,'p','批次暂不可读，请等待同步后重试。','muted'); }
        }
        check.onchange = () => {
          try {
            if (check.checked) {
              let id = localStorage.getItem(key(source)+'.device');
              if (!id) localStorage.setItem(key(source)+'.device', id = crypto.randomUUID());
              localStorage.setItem(key(source), id);
            } else {
              const owner = device(source);
              localStorage.removeItem(key(source));
              if (owner) localStorage.removeItem(pendingKey(source, owner));
              warnings.delete(source.id);
              if (last?.source.id === source.id) last = null;
            }
          } catch { check.checked = enabled(source); notify('无法保存接续设置。'); }
          void refresh();
        };
        dialog.addEventListener('open-records', refresh);
      }
      if (!list.childElementCount) intro.textContent = '请先连接格式 6 的见藏同步库。';
      document.body.append(dialog);
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      dialog.showModal();
      dialog.dispatchEvent(new Event('open-records'));
    }
    return { remember, videoTime, show, enabled, retryPending,
      saveSelection(source, id, ids) {
        schedule(source, 'picking-progress', id, { version: 1, selectedIDs: [...ids] });
      },
      async selection(source, id) {
        if (!enabled(source)) return null;
        const rows = await bridge.studioList(source.id, 'picking-progress');
        const raw = rows.find(row => row.id === id)?.payload;
        if (!raw || !enabled(source)) return null;
        const p = JSON.parse(raw);
        if (p?.version !== 1 || !Array.isArray(p.selectedIDs) || p.selectedIDs.length > 500 ||
            p.selectedIDs.some(v => typeof v !== 'string' || !hash.test(v))) return null;
        return p.selectedIDs;
      }
    };
  }
  if (typeof window !== 'undefined') window.createBrowseHandoff = create;
  if (typeof window !== 'undefined') window.jianCangBatchReview = batchReview;
  if (typeof module !== 'undefined') module.exports = { decode, create, pendingBatches, batchReview };
})();

// Format-6 post covers. Pages belong to an installation, not a browser session.
// Never put local item IDs, full source URLs or post text into a sidecar.
(() => {
  const limit = 1024, kind = 'post-covers';
  const post = /^(?:(?:xhs|short-dy|short-xhs)\/[a-zA-Z0-9_-]{5,96}|dy\/[0-9]{5,96})$/;
  const sha = /^[a-f0-9]{64}$/;
  const valid = (key, c) => post.test(key) && typeof c?.sha256 === 'string' && sha.test(c.sha256) &&
    Number.isSafeInteger(c.updatedMS) && c.updatedMS > 0 && c.updatedMS <= Date.now() + 300000;
  const later = (a, b) => !b || a.updatedMS > b.updatedMS || (a.updatedMS === b.updatedMS && a.sha256 > b.sha256);
  function decodeCovers(raw) {
    if (typeof raw !== 'string' || raw.length > 384 * 1024) return;
    let page;
    try { page = JSON.parse(raw); } catch { return; }
    if (page?.version !== 1 || !page.covers || typeof page.covers !== 'object' || Array.isArray(page.covers)) return;
    const entries = Object.entries(page.covers);
    if (entries.length > limit || !entries.every(([key, c]) => valid(key, c))) return;
    return new Map(entries.map(([key, { sha256, updatedMS }]) => [key, { sha256, updatedMS }]));
  }

  function createSyncedPostCovers({ bridge, libraries, changed, warn, storage = globalThis.localStorage }) {
    const sources = new Map(), caches = new Map();
    const eligible = s => s.kind === 'jiancang' && s.format === 6 && !!s.libraryId && s.status === 'available';
    const current = s => libraries().find(t => eligible(t) && t.id === s.id && t.libraryId === s.libraryId);
    const cacheKey = s => 'jiancang.postCovers.v1.' + s.libraryId.toLowerCase();
    function save(c) {
      try { storage.setItem(c.key, JSON.stringify({ ownID: c.ownID, choices: [...c.choices], pending: [...c.pending] })); }
      catch { warn('无法保存本机组封面缓存，本次选择仍有效。'); }
    }
    function load(s) {
      const key = cacheKey(s);
      if (caches.has(key)) return caches.get(key);
      const c = { key, choices: new Map(), pending: new Set(), last: 0 };
      try {
        const data = JSON.parse(storage.getItem(key));
        if (data) {
          c.ownID = data.ownID;
          for (const [k, choice] of data.choices) if (valid(k, choice)) c.choices.set(k, choice);
          for (const k of data.pending) if (c.choices.has(k)) c.pending.add(k);
        }
      } catch { /* Rebuild from shared records after a damaged local cache. */ }
      caches.set(key, c);
      return c;
    }
    async function synchronize(s, c) {
      const rows = await bridge.studioList(s.id, kind);
      if (!current(s)) return;
      const remote = new Map();
      let own = new Map(), token = null, update = false;
      for (const row of rows) {
        const page = decodeCovers(row.payload);
        if (!page) { if (row.id === c.ownID) c.ownID = null; continue; }
        if (row.id === c.ownID) { own = page; token = row.token; }
        for (const [key, choice] of page) if (later(choice, remote.get(key))) remote.set(key, choice);
      }
      for (const [key, choice] of remote) if (later(choice, c.choices.get(key))) {
        c.choices.set(key, choice);
        update = true;
      }
      if (update) { save(c); changed(); }
      if (!c.pending.size || !current(s)?.syncWritable) return;
      const batch = [...c.pending].slice(0, limit).map(k => [k, c.choices.get(k)]);
      const delta = batch.filter(([key, choice]) => later(choice, remote.get(key)));
      if (delta.length) {
        if (!c.ownID || own.size + delta.filter(([key]) => !own.has(key)).length > limit) {
          c.ownID = crypto.randomUUID();
          own = new Map();
          token = null;
          save(c);
        }
        for (const [key, choice] of delta) own.set(key, choice);
        const payload = JSON.stringify({ version: 1, covers: Object.fromEntries(own) });
        await bridge.studioWrite(s.id, kind, null, c.ownID, payload, token);
      }
      for (const [key, choice] of batch) if (choice === c.choices.get(key)) c.pending.delete(key);
      save(c);
      if (c.pending.size) schedule(s, c);
    }
    function run(s, c) {
      if (!current(s)) return;
      if (c.task) return c.task;
      c.last = Date.now();
      c.task = synchronize(s, c).catch(() => {
        if (current(s) && c.pending.size && !c.warned) {
          c.warned = true;
          warn('组封面已保存到本机，将在下次同步时重试。');
        }
      }).finally(() => { c.task = null; });
      return c.task;
    }
    function schedule(s, c) {
      clearTimeout(c.timer);
      c.timer = setTimeout(async () => {
        if (c.task) await c.task;
        if (c.pending.size) await run(s, c);
      }, 450);
    }
    function refresh(force = false) {
      const jobs = [];
      sources.clear();
      for (const s of libraries().filter(eligible)) {
        const c = load(s);
        sources.set(s.id, c);
        if (force || Date.now() - c.last >= 5000) jobs.push(run(s, c));
      }
      return Promise.all(jobs);
    }
    function pin(raw, asset) {
      const [id, key] = JSON.parse(raw);
      const s = libraries().find(item => item.id === id && eligible(item));
      if (!s || asset?.sourceLibraryId !== id || asset.trashed || !post.test(key) ||
          typeof asset.sourceAssetId !== 'string' || !sha.test(asset.sourceAssetId)) return;
      const c = load(s);
      const updatedMS = Math.max(Date.now(), (c.choices.get(key)?.updatedMS ?? 0) + 1);
      c.choices.set(key, { sha256: asset.sourceAssetId, updatedMS });
      if (s.syncWritable) c.pending.add(key);
      else c.pending.delete(key);
      save(c);
      if (s.syncWritable) schedule(s, c);
    }
    function cover(raw, members) {
      const [id, key] = JSON.parse(raw);
      const choice = sources.get(id)?.choices.get(key);
      if (choice) return members.find(m => m.sourceLibraryId === id && m.sourceAssetId === choice.sha256);
    }
    // Sidecar-only updates must not force a catalog reload. Re-read their
    // small scope when the window regains focus and periodically while open.
    if (typeof window !== 'undefined' && window.addEventListener) {
      const poll = () => { if (!document.hidden) void refresh(); };
      window.addEventListener('focus', poll);
      const timer = window.setInterval(poll, 60000);
      window.addEventListener('pagehide', () => {
        window.clearInterval(timer);
        window.removeEventListener('focus', poll);
      }, { once: true });
    }
    return { pin, cover, refresh };
  }
  if (typeof window !== 'undefined') window.createSyncedPostCovers = createSyncedPostCovers;
  if (typeof module !== 'undefined') Object.assign(module.exports, { decodeCovers, createSyncedPostCovers });
})();
