'use strict';

window.createJianCangPickingShortlists = function createPickingShortlists({
  bridge, libraries, getAsset, onExport, onRate, handoff,
}) {
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const button = (label, action) => {
    const control = node('button', label, 'outline-button');
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  };
  const dialog = node('dialog', '', 'picking-shortlists-dialog');
  const heading = node('h2', '选片清单');
  heading.id = 'picking-shortlists-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const header = node('header');
  const close = button('×', () => dialog.close());
  close.className = 'icon-button';
  close.setAttribute('aria-label', '关闭选片清单');
  header.append(heading, close);
  const content = node('section');
  const toolbar = node('div', '', 'picking-shortlists-actions');
  const destination = node('select');
  destination.setAttribute('aria-label', '同步素材库');
  const name = node('input');
  name.placeholder = '清单名称';
  name.setAttribute('aria-label', '清单名称');
  name.maxLength = 80;
  const reloadButton = button('刷新', () => void load());
  const createButton = button('新建清单', () => void create());
  toolbar.append(destination, reloadButton, name, createButton);
  const status = node('p', '', 'muted');
  status.setAttribute('role', 'status');
  const list = node('div', '', 'picking-shortlists-list');
  content.append(toolbar, status, list);
  dialog.append(header, content);
  document.body.append(dialog);

  let pending = [];
  let records = [];
  let selectedID = null;
  let loading = false;
  let generation = 0;

  function library() { return libraries().find(item => item.id === destination.value); }
  function pendingEntries() {
    const seen = new Set();
    return pending.filter(asset => asset.sourceLibraryId === destination.value &&
      /^[0-9a-f]{64}$/.test(asset.sourceAssetId) && !seen.has(asset.sourceAssetId) && seen.add(asset.sourceAssetId))
      .map(asset => ({
        assetID: asset.sourceAssetId,
        title: (String(asset.name || '').replaceAll('\0', '').slice(0, 160)
          .replace(/[\uD800-\uDBFF]$/, '') || '未命名素材'),
      }));
  }

  function render() {
    const source = library();
    const writable = source?.syncWritable === true;
    destination.disabled = loading;
    reloadButton.disabled = !source || loading;
    createButton.disabled = !writable || loading;
    name.disabled = !writable || loading;
    list.replaceChildren();
    const target = source && records.find(row => row.id === selectedID);
    function reviewWorks(assets, selected) {
      if (!window.jianCangArtworkReview || !assets.some(a => a && ['image','video'].includes(a.kind))) return;
      list.append(button('版本与审片', () => window.jianCangArtworkReview.open(assets,{
        selected, onExport: approved => { dialog.close(); onExport(approved); }
      })));
    }
    if (!target) reviewWorks(pending.length ? pending : (typeof visibleAssets === 'undefined' ? [] : visibleAssets),
      pending.map(a => a.sourceAssetId));
    if (!source) return;
    const incoming = pendingEntries();
    if (target) {
      list.append(button('返回清单', () => { selectedID = null; render(); }));
      list.append(node('h3', target.document.title));
      if (target.conflicted) list.append(node('p', '此清单在不同设备同时修改过，请核对条目。', 'muted'));
      if (incoming.length && writable) {
        const append = button(`加入已选 ${incoming.length} 份素材`, () => void write(target));
        append.disabled = loading;
        list.append(append);
      }
      const loaded = target.document.entries.map(entry => [entry, getAsset(source.id, entry.assetID)]);
      const review = handoff?.enabled(source) && window.jianCangBatchReview?.(target.document);
      const preselected = new Set(review?.selectedIDs || []);
      const chosen = new Set();
      reviewWorks(loaded.map(([,asset]) => asset),chosen);
      if (review) {
        list.append(node('p', review.label + ' · 入选 ' + preselected.size + ' · 待复选 ' + review.revisitIDs.length +
          ' · 已看 ' + review.seenIDs.length + ' · ' + review.platform, 'muted'));
        if (writable && !target.conflicted && ['ready','missing'].includes(review.stage)) {
          const missing = loaded.filter(([e,a]) => preselected.has(e.assetID) &&
            (!a || a.trashed || (a.kind !== 'link' && a.available === false))).length;
          const issue = button('标记待补件', () => void write(target,null,'missing'));
          const finish = button('确认已交付', () => {
            if (window.confirm('确认本批次入选的 ' + preselected.size + ' 份素材均已交付？此操作会同步批次状态。'))
              void write(target,null,'delivered');
          });
          issue.disabled = loading || review.stage === 'missing';
          finish.disabled = loading || Boolean(missing) || !preselected.size;
          list.append(issue,finish);
          if (missing) list.append(node('p','入选素材中有 ' + missing + ' 份待补齐，恢复后请刷新。','muted'));
        }
      } else if (target.document.batch?.review && handoff?.enabled(source)) {
        list.append(node('p','复选进度暂不可读，可刷新或升级后再试。','muted'));
      }
      const exportButton = button('导出原件…', () => {
        const assets = loaded.filter(([entry, asset]) => asset && chosen.has(entry.assetID)).map(([, asset]) => asset);
        if (!assets.length) return;
        dialog.close();
        onExport(assets);
      });
      exportButton.disabled = true;
      list.append(exportButton);
      const checks = new Map();
      if (handoff?.enabled(source)) {
        const restore = button('恢复上次勾选', async () => {
          restore.disabled = true;
          try {
            const ids = await handoff.selection(source, target.id);
            if (!restore.isConnected || !handoff.enabled(source)) return;
            if (!ids) { restore.textContent = '暂无同步进度'; return; }
            const incoming = new Set(ids);
            chosen.clear();
            for (const [id, check] of checks) {
              check.checked = !check.disabled && incoming.has(id);
              if (check.checked) chosen.add(id);
            }
            exportButton.disabled = !chosen.size;
            restore.textContent = '已恢复 ' + chosen.size + ' 项';
          } catch { restore.textContent = '重试恢复勾选'; }
          finally { restore.disabled = false; }
        });
        list.append(restore);
      }
      for (const [entry, asset] of loaded) {
        const row = node('div', '', 'picking-shortlists-row');
        const check = node('input');
        check.type = 'checkbox';
        check.disabled = !asset || Boolean(asset.trashed);
        if (!check.disabled && preselected.has(entry.assetID)) {
          check.checked = true;
          chosen.add(entry.assetID);
          exportButton.disabled = false;
        }
        checks.set(entry.assetID, check);
        check.addEventListener('change', () => {
          if (check.checked) chosen.add(entry.assetID);
          else chosen.delete(entry.assetID);
          handoff?.saveSelection(source, target.id, chosen);
          exportButton.disabled = !chosen.size;
        });
        const title = node('label');
        const unreadable = target.document.batch && asset?.available === false && asset.kind !== 'link';
        title.append(check, node('span', (asset?.name || entry.title) + (unreadable ? ' · 原件暂不可读' : '')));
        row.append(title);
        if (asset && writable) {
          const rating = node('select');
          rating.setAttribute('aria-label', '评分');
          for (let star = 0; star <= 5; star += 1) {
            const option = node('option', star === 0 ? '未评分' : `${star} 星`);
            option.value = String(star);
            rating.append(option);
          }
          rating.value = String(asset.rating || 0);
          rating.addEventListener('change', async () => {
            rating.disabled = true;
            try {
              const result = await onRate(asset, Number(rating.value));
              if (result === false) rating.value = String(asset.rating || 0);
            } finally {
              rating.disabled = false;
            }
          });
          row.append(rating);
        } else if (!asset) {
          row.append(node('small', target.document.batch ? '已删除或未同步' : '等待素材同步', 'muted'));
        }
        if (writable) {
          const remove = button('移出清单', () => void write(target, entry.assetID));
          remove.disabled = loading;
          row.append(remove);
        }
        list.append(row);
      }
      if (!loaded.length) list.append(node('p', '清单内暂无素材。', 'muted'));
      return;
    }
    if (incoming.length) list.append(node('p', `本库已选 ${incoming.length} 份素材。可新建清单或加入已有清单。`));
    if (incoming.length && writable && handoff?.enabled(source)) {
      const share = button('存为待整理批次 · '+incoming.length+' 份',()=>{
        const batch = {version:1,platform:'Windows',updatedMS:Date.now()};
        void write({id:crypto.randomUUID(),token:null,document:{
          title:'待整理 · Windows · '+new Date(batch.updatedMS).toLocaleString(),batch,entries:[]}});
      });
      share.disabled = loading || incoming.length>500;
      list.append(share);
      if (incoming.length>500) list.append(node('p','每批最多 500 份。','muted'));
    }
    for (const row of records) {
      const progress = handoff?.enabled(source) && window.jianCangBatchReview?.(row.document);
      list.append(button((progress ? progress.label + ' · ' : '') + `${row.document.title} · ${row.document.entries.length} 份`, () => {
        selectedID = row.id;
        render();
      }));
    }
    if (!records.length && !loading) list.append(node('p', '还没有选片清单。', 'muted'));
  }

  function decode(rows) {
    return rows.filter(row => row.payload).map(row => ({ ...row, document: JSON.parse(row.payload) }))
      .sort((a, b) => a.document.title.localeCompare(b.document.title, 'zh-CN'));
  }

  let projectList = null;
  async function load(batchID, projectID) {
    const source = library();
    const request = ++generation;
    selectedID = null;
    records = [];
    loading = Boolean(source);
    status.textContent = source ? '正在读取清单…' : '请先连接格式 6 的见藏同步库。';
    render();
    if (!source) return;
    try {
      const rows = await bridge.studioList(source.id, 'shortlist');
      if (request !== generation) return;
      records = decode(rows);
      if (projectID) {
        if (records.some(row => row.id === projectID)) selectedID = projectID;
        projectList = null;
      }
      if (batchID && records.some(row=>row.id===batchID && row.document.batch?.version===1)) selectedID=batchID;
      status.textContent = projectID && !selectedID ? '保存的选片清单已不可用，请重新选择。' : batchID && !selectedID ? '批次已删除或已变化，请重新选择。' : source.syncWritable ? '' : '开启此素材库的双向同步后可以编辑清单。';
    } catch (error) {
      if (request === generation) status.textContent = error.message;
    } finally {
      if (request === generation) { loading = false; render(); }
    }
  }

  async function create() {
    if (!name.value.trim()) { name.focus(); return; }
    const row = { id: crypto.randomUUID(), token: null, document: { title: name.value.trim(), entries: [] } };
    await write(row);
  }

  async function write(row, removal = null, stage = null) {
    const source = library();
    if (loading || !source?.syncWritable) return;
    const observed = generation;
    const unique = new Map(row.document.entries.map(entry => [entry.assetID, entry]));
    if (removal) unique.delete(removal);
    else if (!stage) for (const entry of pendingEntries()) if (!unique.has(entry.assetID)) unique.set(entry.assetID, entry);
    if (unique.size > 500) { status.textContent = '一个清单最多 500 份素材。'; return; }
    loading = true;
    status.textContent = '正在保存清单…';
    render();
    try {
      let batch = row.document.batch;
      if (stage) {
        const prior = window.jianCangBatchReview?.(row.document);
        if (!prior || row.conflicted || !handoff?.enabled(source)) throw new Error('批次已变化，请刷新后再试。');
        const {selectedIDs,revisitIDs,seenIDs} = prior;
        batch = {...batch, review:{version:1,selectedIDs,revisitIDs,seenIDs,stage,updatedMS:Date.now(),platform:'Windows'}};
      } else if (batch?.review && unique.size !== row.document.entries.length) {
        if (!window.jianCangBatchReview?.(row.document)) throw new Error('请升级后编辑此批次。');
        batch = {...batch};
        delete batch.review;
      }
      if (batch && batch.version!==1) throw new Error('请升级后编辑此批次。');
      const entries = batch ? [...unique.keys()].map((assetID,i)=>({assetID,title:'素材 '+(i+1)})) : [...unique.values()];
      const payload = JSON.stringify({ title: row.document.title, entries, batch });
      const saved = await bridge.studioWrite(source.id, 'shortlist', null, row.id, payload, row.token);
      if (observed !== generation) return;
      const [record] = decode([saved]);
      records = [...records.filter(prior => prior.id !== row.id), record];
      selectedID = row.id;
      if (!removal && !stage) {
        pending = pending.filter(asset => asset.sourceLibraryId !== source.id);
        name.value = '';
      }
      status.textContent = '';
    } catch (error) {
      if (observed === generation) status.textContent = error.message;
    } finally {
      if (observed === generation) { loading = false; render(); }
    }
  }

  destination.addEventListener('change', () => void load());
  return {
    project() {
      const source = library();
      return selectedID && source ? { id:selectedID, registration:source.id, library:source.libraryId } : projectList;
    },
    restoreProject(saved) {
      selectedID = null;
      projectList = saved && typeof saved.id === 'string' &&
        libraries().some(s => s.id === saved.registration && s.libraryId === saved.library) ? saved : null;
    },
    open(assets, batch) {
      pending = assets.filter(asset => !asset.trashed);
      const resume = !batch && projectList &&
        pending.every(asset => asset.sourceLibraryId === projectList.registration) &&
        libraries().some(s => s.id === projectList.registration && s.libraryId === projectList.library) && projectList;
      destination.replaceChildren();
      for (const source of libraries()) {
        const option = node('option', source.directoryName || source.name || '见藏同步库');
        option.value = source.id;
        destination.append(option);
      }
      if (pending.length && [...destination.options].some(option => option.value === pending[0].sourceLibraryId)) {
        destination.value = pending[0].sourceLibraryId;
      }
      if (batch && libraries().some(item=>item.id===batch.source.id && item.libraryId===batch.source.libraryId)) destination.value=batch.source.id;
      else if (batch) return;
      toolbar.hidden = !destination.options.length;
      if (!dialog.open) dialog.showModal();
      if (resume) destination.value = resume.registration;
      void load(batch?.id, resume?.id);
    }
  };
};
