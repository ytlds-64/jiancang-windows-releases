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

  function create({ bridge, getLibraries, getAsset, view, resume, notify }) {
    const jobs = new Map();
    const warnings = new Map();
    const key = source => 'jiancang.handoff.v1.' + source.libraryId.toLowerCase();
    const device = source => {
      try { return localStorage.getItem(key(source)); } catch { return null; }
    };
    const current = source => source && getLibraries().some(s => s.id === source.id && s.libraryId === source.libraryId);
    const enabled = source => current(source) && Boolean(device(source));
    function schedule(source, kind, id, data) {
      if (!id || !source.syncWritable || !enabled(source)) return;
      const name = key(source) + kind + id;
      const previous = jobs.get(name);
      clearTimeout(previous?.timer);
      const job = { task: previous?.task, owner: device(source) };
      jobs.set(name, job);
      job.timer = setTimeout(() => {
        job.task = (async () => {
          try {
            await previous?.task;
            if (jobs.get(name) !== job || !current(source) || device(source) !== job.owner) return;
            const rows = await bridge.studioList(source.id, kind);
            if (jobs.get(name) !== job || !current(source) || device(source) !== job.owner) return;
            const token = rows.find(r => r.id === id)?.token ?? null;
            await bridge.studioWrite(source.id, kind, null, id, JSON.stringify(data), token);
            warnings.delete(source.id);
          } catch (err) {
            warnings.set(source.id, err.message || '进度同步失败');
          } finally {
            if (jobs.get(name) === job) jobs.delete(name);
          }
        })();
      }, 750);
    }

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
      const intro = add(body, 'p', '启用后，同步本库最近浏览的素材、集合、类型、方向、最低评分、视频进度和选片勾选。不会同步搜索词。关闭后停止更新。', 'muted');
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
        }
        check.onchange = () => {
          try {
            if (check.checked) {
              let id = localStorage.getItem(key(source)+'.device');
              if (!id) localStorage.setItem(key(source)+'.device', id = crypto.randomUUID());
              localStorage.setItem(key(source), id);
            } else {
              localStorage.removeItem(key(source));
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
    return { remember, videoTime, show, enabled,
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
  if (typeof module !== 'undefined') module.exports = { decode, create };
})();
