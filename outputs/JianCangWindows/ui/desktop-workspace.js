'use strict';

// Loaded before renderer.js and initialized when the main workspace is ready.
// Tabs hold navigation snapshots only, sharing one virtualized gallery.
window.createDesktopWorkspace = function createDesktopWorkspace() {
  const strip = byId('workspace-tabs');
  const newButton = byId('desktop-new-tab');
  const previewButton = byId('desktop-open-preview');
  const presentButton = byId('desktop-present');
  const tabs = [{ title:'全部素材' }];
  let active = tabs[0];
  const current = () => assetById.get(viewer?.assetId || selectedId);

  const surfaces = [document.querySelector('.gallery-toolbar'),scrollingGallery];
  let rowMotion = [];
  function draw() {
    const hidden = tabs.length < 2;
    if (hidden && strip.hidden) return;
    const change = hidden !== strip.hidden;
    const move = change && !reduceMotion.matches && !viewer && !document.hidden;
    const top = move && surfaces[0].getBoundingClientRect().top;
    const priorOpacity = strip.hidden ? 0 : Number(getComputedStyle(strip).opacity);
    if (change) {
      for (const a of rowMotion) a.cancel();
      rowMotion = [];
    }
    // Never reflow the gallery on every frame. A retiring row temporarily
    // leaves grid flow and becomes non-interactive.
    if (hidden && move) {
      const r = strip.getBoundingClientRect();
      strip.inert = true;
      strip.style.cssText = 'position:fixed;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px;margin:0;display:flex;align-items:center;gap:4px;overflow:hidden';
    } else {
      strip.inert = false;
      strip.removeAttribute('style');
      strip.replaceChildren();
    }
    strip.hidden = hidden;
    function shift() {
      if (!move) return;
      const dy = top - surfaces[0].getBoundingClientRect().top;
      const timing = {duration:195,easing:'cubic-bezier(.21,.75,.24,1)'};
      for (const surface of surfaces) rowMotion.push(surface.animate(
        [{translate:'0 '+dy+'px'},{translate:'0 0'}],timing));
      const a = strip.animate([
        {opacity:priorOpacity,translate:'0 '+((priorOpacity-1)*6)+'px'},
        {opacity:Number(!hidden),translate:hidden?'0 -6px':'0 0'}],timing);
      rowMotion.push(a);
      void a.finished.then(()=>{
        if (!rowMotion.includes(a)) return;
        if (hidden) {
          strip.replaceChildren();
          strip.removeAttribute('style');
          strip.inert = false;
        }
        rowMotion = [];
      },()=>{});
    }
    if (hidden) { shift(); return; }
    let selected;
    for (const tab of tabs) {
      const row = node('span', 'desk-tab');
      const id = tab === active ? collectionId : tab.snapshot?.view.collectionId;
      if (id) {
        const folder = directories.get(id);
        const owner = id.startsWith('library:') ? id.slice(8) : id.split(':',1)[0];
        labelImportDestination(row,owner,tab.title,id.startsWith('library:') ? '' : id.slice(owner.length + 1));
        if (folder && !folder.sourceLibraryId && canOrganizeFromMenu(owner)) bindCollectionDrop(row,folder,owner);
      }
      const choose = makeButton(tab.title, null, 'desk-tab-label', () => switchTo(tab));
      choose.title = tab.title;
      if (tab === active) {
        choose.setAttribute('aria-current', 'page');
        selected = row;
      }
      const close = makeButton('×', null, 'desk-tab-close', () => closeTab(tab));
      close.setAttribute('aria-label','关闭标签页 ' + tab.title);
      row.addEventListener('auxclick', event => { if (event.button === 1) closeTab(tab); });
      row.append(choose,close);
      strip.append(row);
    }
    const add = makeButton('+', null, 'desk-tab-add', () => newTab());
    add.title = '新建标签页';
    add.setAttribute('aria-label',add.title);
    strip.append(add);
    shift();
    if (selected) {
      if (selected.offsetLeft < strip.scrollLeft) strip.scrollLeft = selected.offsetLeft;
      else if (selected.offsetLeft + selected.offsetWidth > strip.clientWidth + strip.scrollLeft) {
        strip.scrollLeft = selected.offsetLeft + selected.offsetWidth - strip.clientWidth;
      }
    }
  }
  function rename(title) {
    if (active.title === title && active.collection === collectionId) return;
    active.title = title;
    active.collection = collectionId;
    draw();
  }
  function freeze() {
    active.snapshot = captureNavigation();
    active.history = { ...navigationHistory };
  }
  function newTab(folder) {
    if (!browseCatalog) return;
    if (tabs.length >= 24) { showToast('已有 24 个标签页，请先关闭一个。'); return; }
    if (viewer) closeViewer({ restore:false });
    freeze();
    Object.assign(navigationHistory, { back:[], forward:[] });
    active = { title:active.title };
    tabs.push(active);
    if (folder) selectView('collection', folder, { record:false });
    renderNavigationHistory();
    draw();
    scheduleSessionSave();
  }
  function switchTo(tab) {
    if (!tab || tab === active || !tab.snapshot) return;
    if (tabs.includes(active)) freeze();
    active = tab;
    Object.assign(navigationHistory, tab.history);
    draw();
    restoreNavigation(tab.snapshot);
    if (selectedId) follow(current());
  }
  function closeTab(tab) {
    const index = tabs.indexOf(tab);
    if (index < 0 || tabs.length === 1) return;
    tabs.splice(index,1);
    if (tab === active) switchTo(tabs[Math.min(index,tabs.length-1)]);
    else draw();
    scheduleSessionSave();
  }
  function snapshot(current) {
    return { index: tabs.indexOf(active), tabs: tabs.map(tab => ({
      title: tab.title, snapshot: tab === active ? current : tab.snapshot,
    })), groups: photoStacks.expandedKeys() };
  }
  function resume(session, registered) {
    // Rebuild just the navigation records. Lazy tabs use a shared gallery and start with empty back/forward stacks.
    const available = session.tabs.filter(({snapshot:{view}}) => !view.scopeId || registered.has(view.scopeId));
    if (!available.includes(session.current)) return;
    tabs.splice(0, tabs.length, ...available);
    for (const tab of tabs) tab.history = { back: [], forward: [] };
    active = session.current;
    draw();
  }
  function reset() {
    active = { title:'全部素材' };
    tabs.splice(0,tabs.length,active);
    draw();
    stopHover();
  }
  function openCollection(event) {
    const folder = event.target.closest('button[data-collection-id]')?.dataset.collectionId;
    if (!folder || !(event.button === 1 || (event.button === 0 && (event.ctrlKey || event.metaKey)))) return;
    event.preventDefault();
    event.stopPropagation();
    newTab(folder);
  }
  for (const type of ['click','auxclick']) librarySidebar.addEventListener(type,openCollection,true);
  newButton.onclick = () => { appMenu.hidePopover(); newTab(); };
  previewButton.onclick = () => { appMenu.hidePopover(); openPreview(current()); };
  presentButton.onclick = () => { appMenu.hidePopover(); openPreview(current(),true); };
  appMenu.addEventListener('beforetoggle', () => {
    newButton.disabled = !browseCatalog;
    presentButton.disabled = previewButton.disabled = !current() || !canPreview(current());
  });

  // Main window retains access to the library. The second window only sees
  // the currently selected file and asks this window for relative moves.
  let linked = false, lastId, pending = Promise.resolve();
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) presentButton.hidden = previewButton.hidden = true;
  function showItem(asset, explicit, present = false) {
    if (!invoke || !asset || !canPreview(asset)) {
      if (explicit) showToast('请先选择一份可预览的素材。');
      return;
    }
    if (!explicit && (!linked || lastId === asset.id)) return;
    lastId = asset.id;
    linked = true;
    window.jianCangArtworkReview?.linkPlayback?.(asset);
    const index = previewIndices.get(asset.id);
    const data = { asset:asset.sourceAssetId, library:asset.sourceLibraryId, name:asset.name,
      present, position:index == null ? 0 : index+1, total:previewableAssets.length,
      bytes:asset.byteCount, kind:!asset.available ? 'thumbnail' : asset.extension === 'livp' ? 'image' : asset.kind };
    pending = pending.then(async () => {
      if (!explicit && (!linked || lastId !== asset.id)) return;
      const result = await invoke('library_command', { name:explicit ? 'desktop-preview:open' : 'desktop-preview:update', args:[data] });
      if (!result?.open && lastId === asset.id) {
        linked = false;
        window.jianCangArtworkReview?.linkPlayback?.(null);
      }
    }).catch(error => {
      if (lastId === asset.id) { linked = false; window.jianCangArtworkReview?.linkPlayback?.(null); }
      if (explicit) showToast(String(error));
    });
  }
  function openPreview(asset, present = false) {
    stopHover();
    showItem(asset,true,present);
  }
  function follow(asset) { if (linked) showItem(asset,false); }
  window.addEventListener('preview-closed', () => {
    linked = false;
    lastId = null;
    window.jianCangArtworkReview?.linkPlayback?.(null);
  });
  window.addEventListener('preview-step', event => {
    if (!linked || !previewableAssets.length || document.querySelector('dialog[open]')) return;
    const direction = event.detail === -1 ? -1 : 1;
    const index = previewIndices.get(lastId);
    const next = index === undefined ? (direction > 0 ? 0 : previewableAssets.length-1)
      : (index + direction + previewableAssets.length) % previewableAssets.length;
    const asset = previewableAssets[next];
    if (viewer) showViewerAsset(asset,direction);
    else { continuous.focus(asset.id,{focus:false}); selectAsset(asset.id); }
  });

  const key = 'jiancang.desktop.shortcuts.v1';
  // Capture only view preferences. Navigating to a different preset must
  // never replace the active library, search, selection or open tabs.
  const workbench = byId('workbench-layout');
  const workbenchKey = 'jiancang.desktop.workbench.v1';
  const presets = {
    browse:{layout:'grid',tileSize:148,gap:3,captions:false,compact:false,railHidden:false,inspector:false},
    review:{layout:'masonry',tileSize:300,gap:6,captions:false,compact:false,railHidden:true,inspector:true},
    details:{layout:'list',tileSize:180,gap:4,captions:true,compact:false,railHidden:false,inspector:true},
  };
  function capture() {
    const {layout,tileSize,gap,captions} = galleryLayout();
    const {compact,railHidden,inspector,sidebarWidth,inspectorWidth} = preferences;
    return {layout,tileSize,gap,captions,compact,railHidden,inspector,sidebarWidth,inspectorWidth};
  }
  function validLayout(saved) {
      if (!saved || !['grid','list','masonry','rows'].includes(saved.layout)) return;
      const within = (n,min,max) => Number.isFinite(n) && n >= min && n <= max;
      if (!within(saved.tileSize,108,310) || !within(saved.gap,2,20) ||
          !within(saved.inspectorWidth,228,520) ||
          !(saved.sidebarWidth === null || within(saved.sidebarWidth,152,420)) ||
          ['captions','railHidden','inspector','compact'].some(k=>typeof saved[k] !== 'boolean')) return;
      return saved;
  }
  function readCustom() {
    try {
      presets.custom = validLayout(JSON.parse(localStorage.getItem(workbenchKey)));
    } catch {}
  }
  readCustom();
  function activateLayout(id) {
    if (!browseCatalog || viewer) return;
    byId('a2-display').hidePopover();
    const current = capture();
    if (id === 'save') {
      presets.custom = current;
      try { localStorage.setItem(workbenchKey,JSON.stringify(current)); }
      catch { showToast('布局仅在本次使用期间保留。'); return; }
      showToast('已保存到「我的布局」。');
      return;
    }
    const target = presets[id];
    if (!target || Object.keys(current).every(k=>target[k] === undefined || current[k] === target[k])) return;
    presets.previous = current;
    stopHover();
    if (target.inspectorWidth != null) {
      preferences.sidebarWidth = target.sidebarWidth;
      preferences.inspectorWidth = target.inspectorWidth;
    }
    if (target.railHidden !== preferences.railHidden) a2.toggleLeft(false);
    if (target.inspector !== preferences.inspector) toggleInspector();
    syncPanelWidths();
    preferences.compact = target.compact;
    const {layout,tileSize,gap,captions} = target;
    applyGalleryLayout({layout,tileSize,gap,captions});
    savePreferences();
  }
  byId('a2-display').addEventListener('beforetoggle',event=>{
    if (event.newState !== 'open') return;
    workbench.value = '';
    for (const opt of workbench.options) {
      if (['previous','custom'].includes(opt.value)) opt.disabled = !presets[opt.value];
    }
  });
  workbench.onchange = () => activateLayout(workbench.value);

  // A project is local to this profile. Never persist files, export paths or draft operations.
  const projectKey = 'jiancang.desktop.projects.v1';
  const list = byId('project-list'), form = byId('project-save'), title = byId('project-title');
  const remove = byId('project-remove'), openProject = byId('project-open');
  function projects() {
    try {
      const rows = JSON.parse(localStorage.getItem(projectKey));
      return rows.filter(row => typeof row?.name === 'string' && row.name.length <= 40 && row.name.trim()).slice(0,20);
    } catch { return []; }
  }
  function resetProject() {
    form.hidden = true;
    remove.textContent = '−';
    remove.disabled = openProject.disabled = !list.value;
  }
  function reloadProjects() {
    const names = projects().map(row => new Option(row.name,row.name));
    list.replaceChildren(...(names.length ? names : [new Option('尚未保存','')]));
    resetProject();
  }
  function persist(rows) {
    try { localStorage.setItem(projectKey,JSON.stringify(rows)); }
    catch { showToast('无法保存在本机，请检查可用空间。'); return false; }
    reloadProjects();
    return true;
  }
  byId('a2-display').addEventListener('beforetoggle', e => { if (e.newState === 'open') reloadProjects(); });
  list.onchange = resetProject;
  remove.onclick = () => {
    if (remove.textContent !== '确认') { form.hidden = true; remove.textContent = '确认'; return; }
    persist(projects().filter(row => row.name !== list.value));
  };
  function labelSave() {
    byId('project-commit').textContent = projects().some(row => row.name === title.value.trim()) ? '覆盖' : '保存';
  }
  byId('project-new').onclick = () => {
    const hidden = form.hidden;
    resetProject();
    if (!hidden) return;
    form.hidden = false;
    title.value = list.value;
    labelSave();
    title.select();
  };
  title.oninput = labelSave;
  form.onsubmit = e => {
    e.preventDefault();
    const name = title.value.trim();
    const snapshot = window.cleanJianCangProject(captureNavigation());
    if (!snapshot || !name) { showToast('打开素材库并填写项目名称后再保存。'); return; }
    const rest = projects().filter(row => row.name !== name);
    if (rest.length >= 20) { showToast('最多保留 20 个本机项目，请先移除一个。'); return; }
    const row = {name,snapshot,layout:capture(),shortlist:pickingShortlists.project(),output:exportTools.projectSettings()};
    if (persist([row,...rest])) showToast('已保存本机项目。临时参考图不随项目保存。');
  };
  openProject.onclick = () => {
    const row = projects().find(item => item.name === list.value);
    const next = window.cleanJianCangProject(row?.snapshot);
    if (!next || !canRestoreNavigation(next.view)) { showToast('项目中的素材库或集合暂不可用。'); return; }
    recordNavigation();
    restoreNavigation(next);
    exportTools.restoreProject(row.output);
    pickingShortlists.restoreProject(row.shortlist);
    presets.project = validLayout(row.layout);
    activateLayout('project');
  };

  // Manual snapshots are append-only and scoped to one registered library.
  const exchange = node('dialog','local-intake-dialog workspace-exchange');
  exchange.setAttribute('aria-label','接续选片与片段');
  const library = node('select'), records = node('div','workspace-records');
  library.setAttribute('aria-label','同步库');
  const heading = node('div','dialog-head');
  heading.append(node('h2','','接续选片与片段'),makeButton('×',null,'icon-button',()=>exchange.close()));
  const shareName = node('input');
  shareName.placeholder = '项目名称';
  shareName.maxLength = 80;
  shareName.setAttribute('aria-label','项目名称');
  const bar = node('div','workspace-share');
  const info = node('p'), help = node('p');
  let exchangeTicket = 0;
  const picks = () => [...currentSelectionIds()].map(id=>assetById.get(id)).filter(a=>a && !a.trashed);
  function optionsFor(asset) {
    return window.readJianCangVideoNotes(asset.id);
  }
  async function sendSnapshot(id, name, hashes, clips) {
    const target = state.libraries.find(item=>item.id===id && item.kind==='jiancang' && isWritable(item));
    if (!target) throw Error('请使用可写的同步库');
    const value = {version:1,name,picks:hashes,pickHashes:hashes,clips};
    window.jiancangStudioDocuments.readWorkspace(value);
    await bridge.studioWrite(id,'workspace-project',null,crypto.randomUUID(),JSON.stringify(value),null);
    showToast('已共享项目「'+name+'」');
  }
  window.shareJianCangSegments = async (ref,name,segments,notes) => {
    const clips = segments.map(({start,end})=>({ start,end,assetID:ref.id,sha256:ref.id,
      note:Array.from(notes.filter(n=>n.seconds>=start && n.seconds<=end).map(n=>n.text).join(' · ')).slice(0,240).join('') }));
    await sendSnapshot(ref.registrationId,Array.from(name).slice(0,80).join(''),[ref.id],clips);
  };
  const share = makeButton('共享选片',null,'primary-button',async()=>{
    const chosen = picks(), id=library.value, name=shareName.value.trim();
    if (!name) { shareName.focus(); return; }
    if (!chosen.length || chosen.length>500 || chosen.some(asset=>asset.sourceLibraryId!==id)) {
      showToast('请在同一个同步库选择 1–500 份素材'); return;
    }
    share.disabled=true;
    try {
      await sendSnapshot(id,name,chosen.map(asset=>asset.sourceAssetId),[]);
      if (exchange.open && id===library.value) await loadShared();
    } catch (error) { showToast(error.message); }
    finally { share.disabled=false; }
  });
  bar.append(shareName,share);
  exchange.append(heading,library,bar,help,records,info);
  document.body.append(exchange);
  async function loadShared() {
    const ticket=++exchangeTicket, id=library.value;
    records.replaceChildren();
    const selected=picks().length;
    help.textContent='已选 '+selected+' 份 · 仅共享清单和片段信息，原文件留在同步库。';
    info.textContent=id?'读取中…':'请先连接支持项目接续的同步库';
    share.hidden=!id;
    if (!id) return;
    try {
      const rows=await bridge.studioList(id,'workspace-project');
      if (ticket!==exchangeTicket || !exchange.open) return;
      let failed=0;
      const find=key=>key && boardAsset({registrationId:id,id:key});
      for (const row of rows) {
        if (!row.payload) continue;
        let doc;
        try { doc=window.jiancangStudioDocuments.readWorkspace(row.payload); }
        catch { failed++;continue; }
        const block=node('details');
        const assets=doc.picks.map(find).filter(Boolean);
        const missing=doc.picks.length-assets.length+doc.clips.filter(c=>!find(c.sha256)).length;
        const label=doc.name+' · '+assets.length+' 份 · '+doc.clips.length+' 段'+(missing?' · 缺少 '+missing+' 项':'');
        block.append(node('summary','',label));
        if (assets.length) block.append(makeButton('查看选片',null,'outline-button',()=>{
          exchange.close();
          pickingShortlists.open(assets);
        }),makeButton('导出选片',null,'outline-button',()=>{
          exchange.close();exportTools.open(assets);
        }));
        for (const clip of doc.clips) {
          const asset=find(clip.sha256);
          const button=makeButton((asset?.name || '缺少视频')+' · '+clip.start.toFixed(1)+'–'+clip.end.toFixed(1)+' 秒 '+clip.note,null,'status-button',()=>{
            exchange.close();
            void videoTrim.open(asset,{startAt:clip.start,endAt:clip.end,notes:optionsFor(asset)});
          });
          button.disabled=!asset?.available || (asset.kind!=='video' && asset.extension!=='livp');
          block.append(button);
        }
        records.append(block);
      }
      info.textContent=failed?failed+' 个项目格式不兼容':records.children.length?'':'还没有共享项目';
    } catch (error) { if (ticket===exchangeTicket) info.textContent=error.message; }
  }
  library.onchange=loadShared;
  byId('shared-project-open').onclick=()=>{
    byId('a2-display').hidePopover();
    const sources=state.libraries.filter(entry=>entry.kind==='jiancang' && entry.status==='available' && entry.format===6);
    library.replaceChildren(...sources.map(entry=>new Option(libraryName(entry),entry.id)));
    const source=picks()[0]?.sourceLibraryId;
    if (sources.some(entry=>entry.id===source)) library.value=source;
    shareName.value=list.value;
    exchange.showModal();
    void loadShared();
  };

  const commands = {
    actions:['所选素材快捷操作','Ctrl+K',()=>void openSelectionCommands()],
    browseLayout:['快速浏览','Ctrl+Shift+1',() => activateLayout('browse')],
    reviewLayout:['大图审片','Ctrl+Shift+2',() => activateLayout('review')],
    detailsLayout:['资料核对','Ctrl+Shift+3',() => activateLayout('details')],
    newTab:['新建标签页','Ctrl+T',() => newTab()],
    closeTab:['关闭标签页','Ctrl+W',() => closeTab(active)],
    next:['下一个标签页','Ctrl+Tab',() => switchTo(tabs[(tabs.indexOf(active)+1)%tabs.length])],
    previous:['上一个标签页','Ctrl+Shift+Tab',() => switchTo(tabs[(tabs.indexOf(active)+tabs.length-1)%tabs.length])],
    preview:['独立预览','Ctrl+Enter',() => openPreview(current())],
    presentation:['副屏审片','Ctrl+Shift+Enter',() => openPreview(current(),true)],
    prepare:['准备拖出副本','Ctrl+Shift+D',() => {
      const asset = current();
      if (asset?.available && !asset.trashed) void prepareAssetDrag(asset);
      else showToast('请选择一份已有原件的素材。');
    }],
    inspector:['显示或隐藏详情','Ctrl+Shift+H',() => byId('toggle-inspector').click()],
    refresh:['刷新素材库','Ctrl+Shift+R',() => byId('refresh-button').click()],
  };
  const defaults = Object.fromEntries(Object.entries(commands).map(([id,row]) => [id,row[1]]));
  const shortcuts = { ...defaults };
  const validKey = value => typeof value === 'string' &&
    /^Ctrl\+(Shift\+)?([A-Z0-9]|Tab|Enter)$/.test(value) &&
    !/^Ctrl\+(Shift\+)?[ACFILNVXYZ]$/.test(value);
  let hoverEnabled = !reduceMotion.matches;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (typeof saved?.hover === 'boolean') hoverEnabled = saved.hover;
    // Migrate older bindings first, even if they already used a new preset key.
    const ids = Object.keys(commands);
    const used = new Set(), assigned = new Set();
    for (const id of ids) {
      const value = saved?.shortcuts?.[id];
      if (!validKey(value) || used.has(value)) continue;
      shortcuts[id] = value;
      used.add(value);
      assigned.add(id);
    }
    for (const id of ids) {
      if (assigned.has(id)) continue;
      if (used.has(shortcuts[id])) {
        shortcuts[id] = [...'1234567890QEBJKMOPSU'].map(k=>'Ctrl+Shift+'+k).find(k=>!used.has(k));
      }
      used.add(shortcuts[id]);
    }
  } catch {}
  function save() {
    try { localStorage.setItem(key, JSON.stringify({ hover:hoverEnabled, shortcuts })); }
    catch { showToast('当前设置仅本次生效。'); }
  }
  function combo(event) {
    if (!event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return '';
    const key = /^Digit[0-9]$/.test(event.code) ? event.code.slice(-1) : event.key;
    return 'Ctrl+' + (event.shiftKey ? 'Shift+' : '') + (key.length === 1 ? key.toUpperCase() : key);
  }
  function shortcut(event) {
    if (event.defaultPrevented || !browseCatalog || event.target.closest?.('input,select,textarea,[contenteditable]')) return false;
    const value = combo(event);
    if (!value) return false;
    const id = Object.keys(commands).find(name => shortcuts[name] === value);
    if (!id) return false;
    event.preventDefault();
    if (!event.repeat) commands[id][2]();
    return true;
  }

  // One muted player at a time. Never fetch a missing original on hover.
  let hovering, media, timer;
  let pauseHoverUntil = 0;
  scrollingGallery.addEventListener('scroll', () => {
    pauseHoverUntil = performance.now() + 180;
  }, { passive: true });
  function stopHover(card) {
    if (card && card !== hovering) return;
    clearTimeout(timer);
    hovering = null;
    if (!media) return;
    const last = media;
    media = null;
    last.remove();
    last.pause?.();
    last.removeAttribute('src');
    last.load?.();
  }
  gallery.addEventListener('pointerover', event => {
    if (!hoverEnabled || performance.now() < pauseHoverUntil || event.pointerType !== 'mouse' || event.buttons || viewer || batchMode) return;
    const card = event.target.closest('.asset-card[data-asset-id]');
    if (!card || card === hovering) return;
    stopHover();
    const asset = assetById.get(card.dataset.assetId);
    if (!asset?.available || asset.trashed) return;
    const animation = asset.kind === 'image' && ['gif','webp','apng'].includes(asset.extension);
    const live = asset.extension === 'livp';
    if (!(animation || live || asset.kind === 'video')) return;
    hovering = card;
    timer = setTimeout(() => {
      if (!card.isConnected || !card.matches(':hover') || viewer || batchMode || document.hidden ||
          document.querySelector('dialog[open], [popover]:popover-open')) { stopHover(); return; }
      const player = node(animation ? 'img' : 'video','desk-hover');
      media = player;
      player.draggable = false;
      player.setAttribute('aria-hidden','true');
      player.addEventListener('error', () => { if (player === media) stopHover(); }, {once:true});
      if (!animation) {
        player.muted = true;
        player.playsInline = true;
        player.loop = true;
        player.addEventListener('playing', () => { player.hidden = false; }, {once:true});
        player.hidden = true;
      }
      if (animation) {
        player.hidden=true;
        player.addEventListener('load',async()=>{
          try { await player.decode(); if(media===player)player.hidden=false; }
          catch { if(media===player)stopHover(); }
        },{once:true});
      }
      card.querySelector('.asset-picture').append(player);
      player.src = assetURL(animation ? 'original' : live ? 'live-motion' : 'video',asset,{playback:true});
      if (!animation) void player.play().catch(() => { if (media === player) stopHover(); });
    },360);
  });
  gallery.addEventListener('pointerout', event => {
    if (hovering && !hovering.contains(event.relatedTarget)) stopHover();
  });
  for (const [target,type] of [[scrollingGallery,'scroll'],[document,'visibilitychange'],[window,'blur'],[window,'pointerdown'],[window,'dragstart']]) {
    target.addEventListener(type, () => stopHover(), {capture:true,passive:true});
  }

  const dialog = node('dialog','desktop-settings');
  const head = node('header','dialog-head');
  head.append(node('h2','','桌面快捷键与预览'),makeButton('完成',null,'outline-button',() => dialog.close()));
  const body = node('div','desktop-settings-body');
  const hover = node('input');
  hover.type = 'checkbox';
  hover.checked = hoverEnabled;
  hover.onchange = () => { hoverEnabled = hover.checked; stopHover(); save(); };
  const label = node('label','','悬停时静音播放视频、实况和动图');
  label.prepend(hover);
  const hint = node('p','','点击快捷键后按下新组合。可用 Ctrl 或 Ctrl + Shift 搭配字母、数字、Enter、Tab。');
  const status = node('p');
  status.setAttribute('role','status');
  const grid = node('div','desktop-keys');
  const keys = new Map();
  function updateBindings() {
    for (const [id,button] of keys) button.textContent = shortcuts[id];
    newButton.querySelector('kbd').textContent = shortcuts.newTab;
    previewButton.querySelector('kbd').textContent = shortcuts.preview;
    presentButton.querySelector('kbd').textContent = shortcuts.presentation;
  }
  for (const [id,[text]] of Object.entries(commands)) {
    const button = makeButton('',null,'outline-button',() => { status.textContent = '请按下「' + text + '」的新快捷键。'; });
    button.setAttribute('aria-label',text);
    button.onkeydown = event => {
      if (event.key === 'Escape' || (!event.ctrlKey && event.key === 'Tab')) return;
      event.preventDefault();
      if (['Control','Shift','Alt','Meta'].includes(event.key)) return;
      const value = combo(event);
      const conflict = Object.keys(commands).find(other => other !== id && shortcuts[other] === value);
      if (!validKey(value)) status.textContent = '该组合不可用或已保留，请换一个。';
      else if (conflict) status.textContent = '该组合已用于「' + commands[conflict][0] + '」。';
      else {
        shortcuts[id] = value;
        updateBindings();
        save();
        status.textContent = text + '已改为 ' + value;
      }
    };
    keys.set(id,button);
    grid.append(node('span','',text),button);
  }
  const resetKeys = makeButton('恢复默认快捷键',null,'outline-button',() => {
    Object.assign(shortcuts,defaults);
    updateBindings();
    save();
    status.textContent = '已恢复默认快捷键。';
  });
  updateBindings();
  body.append(label,hint,grid,status,resetKeys);
  dialog.append(head,body);
  dialog.setAttribute('aria-label','桌面快捷键与预览');
  document.body.append(dialog);
  byId('desktop-settings').onclick = () => { status.textContent = ''; dialog.showModal(); };
  return { rename, reset, snapshot, resume, newTab, shortcut, openPreview, follow, stopHover, actionKey: () => shortcuts.actions };
};
