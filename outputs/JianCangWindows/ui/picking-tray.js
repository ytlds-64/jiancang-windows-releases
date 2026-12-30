'use strict';

// The tray is a projection of the same ordered IDs as “暂存选片”. It never owns
// original files, mutations of library metadata, or another copy of the catalog.
window.createJianCangPickingTray = function ({
  browser, gallery, glyph, button, stash, lookup, image, thumbnail, current, selected,
  update, openStash, openSheet, present, frameImage, compare, board, notify, preview, collectionTarget, collect, destinations, hasCollections
}) {
  const limit = 80; // Same as one project board.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const make = (tag, cls, text = '') => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  const tray = make('div', 'picking-tray');
  tray.id = 'picking-tray';
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', '暂存选片');
  const skin = make('div', 'pick-skin');
  const list = make('div', 'pick-list');
  const clearHint = '点图片上的加号，或把素材拖到这里';
  const hint = make('span', 'pick-hint', clearHint);
  const count = make('span', 'pick-number');
  const all = button('查看全部暂存选片', 'tray', 'pick-all');
  all.append(make('span', 'pick-label', '暂存'), count);
  const add = button('加入暂存', 'plus', 'pick-add-selection');
  const match = button('对比暂存的图片', 'compare', 'pick-compare');
  match.append(make('span', 'pick-label', '对比'));
  const project = button('用暂存的图片创建参考板', 'layout', 'pick-board');
  project.append(make('span', 'pick-label', '参考板'));
  const close = button('收起暂存栏', 'chevronDown', 'pick-close');
  const expand = button('展开全部', 'expand', 'pick-expand');
  const show = button('按暂存顺序演示', 'display', 'pick-present');
  show.onclick = () => {
    closePreview();
    closeFolder();
    transient = false;
    clearTimeout(timer);
    present([...stash]);
  };
  const sample = button('按暂存顺序生成样张', 'document', 'pick-sample');
  sample.append(make('span','pick-label','样张'));
  sample.onclick = () => {
    closePreview();
    transient = false;
    clearTimeout(timer);
    openSheet([...stash]);
  };
  const folder = button('将暂存选片加入集合', 'folder', 'pick-folder');
  const chooser = make('div','pick-destinations');
  chooser.hidden = true;
  const choose = make('input', 'pick-choose');
  choose.type = 'search';
  choose.placeholder = '搜索集合或路径';
  choose.setAttribute('aria-label', choose.placeholder);
  const options = make('div','pick-options');
  chooser.append(choose, options);
  folder.setAttribute('aria-expanded','false');
  const recentKey = 'jiancang.pick.recent-folders';
  let choices = [], recent = [], selectedFolder = 0;
  // Keep the surface's contents through its exit, but relinquish input now.
  // A reversal owns the contents again, so a cancelled exit must not clear them.
  function dismissSurface(panel, contents) {
    if (panel.hidden) return;
    panel.inert = panel.hidden = true;
    const exit = panel.getAnimations?.().find(a => a.transitionProperty === 'display');
    const clear = () => { if (panel.hidden) contents.replaceChildren(); };
    if (exit) void exit.finished.then(clear,clear);
    else clear();
  }
  function closeFolder(focus = false) {
    dismissSurface(chooser, options);
    folder.setAttribute('aria-expanded','false');
    choices = [];
    if (focus) folder.focus({preventScroll:true});
  }
  function useFolder(entry) {
    const id = entry.item.id;
    const target = destinations([...stash]).find(row => row.item.id === id);
    closeFolder(true);
    if (!target || target.members.length !== entry.members.length ||
        target.members.some((member,i) => member !== entry.members[i])) {
      notify('暂存或目标集合已变化，请重新选择。');
      return;
    }
    try { localStorage.setItem(recentKey, JSON.stringify([id,...recent.filter(k=>k!==id)].slice(0,5))); } catch {}
    collect(target,target.members);
  }
  function selectFolder(i) {
    const rows = options.querySelectorAll('button');
    if (!rows.length) return;
    rows[selectedFolder]?.classList.remove('is-active');
    selectedFolder = Math.max(0,Math.min(rows.length-1,i));
    rows[selectedFolder].classList.add('is-active');
    rows[selectedFolder].scrollIntoView({block:'nearest'});
  }
  function filterFolders() {
    const query = choose.value.trim().toLowerCase();
    const visible = query ? choices.filter(entry => entry.label.toLowerCase().includes(query)) : choices;
    const items = visible.map(entry => {
      const row = make('button','pick-choice',entry.label);
      row.title = entry.label;
      row.tabIndex = -1;
      row.onclick = () => useFolder(entry);
      if (!query && recent.includes(entry.item.id)) row.append(make('small','','最近'));
      return row;
    });
    options.replaceChildren(...items);
    if (!items.length) options.append(make('span','pick-empty',choices.length ? '没有匹配的集合' : '当前没有可写的同库集合'));
    selectFolder(0);
  }
  folder.onclick = () => {
    if (!chooser.hidden) { closeFolder(true); return; }
    closePreview();
    hideReceipt();
    try {
      const value = JSON.parse(localStorage.getItem(recentKey));
      recent = Array.isArray(value) ? value.slice(0,5) : [];
    } catch { recent = []; }
    const rank = entry => recent.indexOf(entry.item.id) < 0 ? 6 : recent.indexOf(entry.item.id);
    choices = destinations([...stash]).sort((a,b) => rank(a) - rank(b));
    chooser.inert = chooser.hidden = false;
    folder.setAttribute('aria-expanded','true');
    choose.value = '';
    filterFolders();
    choose.focus({preventScroll:true});
  };
  choose.oninput = filterFolders;
  choose.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') selectFolder(selectedFolder + (e.key === 'ArrowDown'?1:-1));
    else if (e.key === 'Enter') options.querySelector('.is-active')?.click();
    else if (e.key === 'Escape') closeFolder(true);
    else return;
    e.preventDefault();
  };
  document.addEventListener('pointerdown', e => {
    if (!chooser.hidden && !chooser.contains(e.target) && !folder.contains(e.target)) closeFolder();
  }, true);
  chooser.addEventListener('focusout', e => {
    if (e.relatedTarget && !chooser.contains(e.relatedTarget) && !folder.contains(e.relatedTarget)) closeFolder();
  });
  tray.append(skin, all, list, hint, expand, add, match, project, show, sample, folder, close, chooser);
  let origin;
  browser.append(tray);
  const triggers = [0,1].map(() => {
    const trigger = button('暂存选片', 'tray', 'pick-trigger');
    trigger.append(make('span', 'pick-badge'));
    trigger.setAttribute('aria-controls', tray.id);
    trigger.onclick = () => setOpen(!shown(), false);
    return trigger;
  });
  const viewerAdd = button('加入暂存', 'plus', 'pick-viewer');
  let open = false, dragging = false, transient = false, timer;
  const shown = () => open || dragging;
  function display() {
    tray.classList.toggle('is-open', shown());
    tray.inert = !shown();
    for (const trigger of triggers) trigger.setAttribute('aria-expanded', String(shown()));
  }
  function schedule() {
    clearTimeout(timer);
    if (transient && !dragging && !confirmation.open) timer = setTimeout(() => {
      if (!tray.matches(':hover, :focus-within')) setOpen(false);
    }, status.hidden ? 4500 : 7200);
  }
  function setOpen(value, temporary = false) {
    open = value;
    transient = value && temporary;
    if (value) refresh();
    else { finishSort(); closePreview(); closeFolder(); hideReceipt(); }
    display();
    schedule();
  }
  function collapse() {
    if (tray.contains(document.activeElement)) triggers[current() ? 1 : 0].focus({ preventScroll: true });
    setOpen(false);
  }
  close.onclick = collapse;
  tray.onpointerleave = tray.onfocusout = schedule;
  all.onclick = () => { setOpen(false); openStash(); };
  function toggle(ids) {
    const items = ids.map(lookup).filter(Boolean);
    if (items.length) update(items, items.every(item => stash.has(item.id)) ? 'remove' : 'add');
  }
  add.onclick = () => toggle(selected());
  viewerAdd.onclick = () => toggle([current()]);
  function mark(el, picked) {
    if (el.getAttribute('aria-pressed') === String(picked)) return;
    el.setAttribute('aria-pressed', String(picked));
    el.title = picked ? '移出暂存' : '加入暂存';
    el.setAttribute('aria-label', el.title);
    el.firstElementChild.replaceWith(glyph(picked ? 'check' : 'plus'));
  }
  function selection() {
    const id = current();
    viewerAdd.hidden = !id || !lookup(id);
    if (!viewerAdd.hidden) mark(viewerAdd, stash.has(id));
    if (!shown()) return;
    const ids = selected().filter(id => lookup(id));
    add.hidden = !ids.length;
    if (ids.length) mark(add, ids.every(id => stash.has(id)));
  }
  function card(picture, asset) {
    let control = picture.querySelector('.pick-mark');
    if (asset.trashed || asset.importing) { control?.remove(); return; }
    if (!control) {
      control = make('span', 'pick-mark');
      control.append(glyph('plus'));
      control.onpointerdown = control.ondblclick = event => event.stopPropagation();
      control.onmousedown = event => event.preventDefault();
      control.onclick = event => {
        event.stopPropagation();
        if (!reduced.matches && !stash.has(asset.id)) origin = picture.getBoundingClientRect();
        try { toggle([asset.id]); } finally { origin = null; }
      };
      picture.append(control);
    }
    mark(control, stash.has(asset.id));
  }

  // Capture current interpolated positions before interrupting a transition.
  // Only the dock and its visible children are measured, never the gallery.
  const parts = () => [skin, all, ...Array.from(previews.values(), entry => entry.slot), hint, expand, add, match, project, show, sample, folder, close];
  const moving = new WeakMap();
  function capture() {
    return reduced.matches || !tray.classList.contains('is-open') ? null
      : new Map(parts().map(el => [el, el.getBoundingClientRect()]));
  }
  function settle(before) {
    if (!before) return;
    const nodes = parts();
    nodes.forEach(el => moving.get(el)?.cancel());
    const bounds = nodes.map(el => el.getBoundingClientRect());
    nodes.forEach((el, i) => {
      const start = before.get(el), end = bounds[i];
      if (!end.width || !el.animate) return;
      const dx = start?.width ? start.left - end.left : 0;
      const scale = el === skin && start?.width ? start.width / end.width : 1;
      if (start?.width && Math.abs(dx) < .5 && scale === 1) return;
      const from = start?.width ? { transform: 'translateX('+dx+'px) scaleX('+scale+')' }
        : { transform:'translateY(4px) scale(.9)', opacity:0 };
      moving.set(el, el.animate([from,{transform:'none',opacity:1}],
        { duration:165, easing:'cubic-bezier(.2,.75,.24,1)' }));
    });
  }

  const confirmation = make('dialog', 'pick-confirm');
  const question = make('h3', '');
  const detail = make('p', '');
  const cancel = make('button', 'text-button', '取消');
  const approve = make('button', 'primary-button');
  const actions = make('div', 'pick-confirm-actions');
  question.id = 'pick-confirm-heading';
  confirmation.setAttribute('aria-labelledby', question.id);
  actions.append(cancel, approve);
  confirmation.append(question, detail, actions);
  document.body.append(confirmation);
  cancel.onclick = () => confirmation.close();
  confirmation.onclose = () => { approve.onclick = null; schedule(); };
  function confirmAction(title, text, label, proceed) {
    if (confirmation.open) return;
    question.textContent = title;
    detail.textContent = text;
    approve.textContent = label;
    const previous = [...stash];
    approve.onclick = () => {
      confirmation.close();
      if (stash.size !== previous.length || [...stash].some((id, i) => id !== previous[i])) {
        notify('选片已变化，请重新确认。');
      } else proceed();
    };
    clearTimeout(timer);
    confirmation.showModal();
    cancel.focus({preventScroll:true});
  }
  function confirmClear() {
    if (stash.size) confirmAction('清空 ' + stash.size + ' 项暂存选片？', '保留素材原件和已有的集合。', '清空暂存',
      () => update([], 'clear'));
  }

  function candidates() {
    const items = [];
    for (const id of stash) {
      const item = lookup(id);
      if (item && image(item) && (item.available || item.thumbnailAvailable)) items.push(item);
      if (items.length > limit) break;
    }
    return items;
  }
  function deliver(action, min) {
    const items = candidates();
    if (items.length < min) { refresh(); return; }
    closePreview();
    if (items.length > limit) {
      confirmAction('本次使用前 ' + limit + ' 张图片', '按暂存顺序选取可用图片，其他项目仍会保留在暂存栏。', '继续',
        () => action(candidates().slice(0, limit)));
    } else action(items);
  }
  match.onclick = () => deliver(compare, 2);
  project.onclick = () => deliver(board, 1);

  // A single virtual filmstrip. The fixed pitch keeps the scroll anchor
  // independent of unloaded images, DPI and the number of selected rows.
  const pitch = 48;
  let ids = [], offset = 0, expanded = false, expandedScroll = 0;
  let gesture, peekId, receiptTimer, feedback, flight;
  reduced.addEventListener('change', () => {
    if (!reduced.matches) return;
    feedback?.cancel();
    flight?.cancel();
    for (const el of parts()) moving.get(el)?.cancel();
  });
  const previews = new Map();
  const rail = make('div', 'pick-rail');
  const gap = make('div', 'pick-gap');
  gap.hidden = true;
  rail.append(gap);
  list.append(rail);
  list.id = 'pick-strip';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', '选片顺序，方向键浏览，Alt 加左右键调整顺序');
  expand.setAttribute('aria-controls', list.id);

  const status = make('div', 'pick-receipt');
  const message = make('span', 'pick-message');
  message.setAttribute('role', 'status');
  const undo = button('撤销移出', 'undo', 'pick-undo');
  undo.append(make('span', '', '撤销'));
  status.hidden = true;
  status.append(message, undo);
  const peek = make('div', 'pick-preview');
  peek.hidden = true;
  peek.setAttribute('role', 'group');
  peek.setAttribute('aria-label', '选片预览');
  const frame = make('div', 'pick-frame');
  const caption = make('span', 'pick-caption');
  const earlier = button('前移一位', 'chevronLeft', 'pick-earlier');
  const later = button('后移一位', 'chevronRight', 'pick-later');
  const dismiss = button('关闭预览', 'close', 'pick-dismiss');
  const tools = make('div', 'pick-preview-tools');
  tools.append(caption, earlier, later, dismiss);
  peek.append(frame, tools);
  tray.append(status, peek);

  function hideReceipt() {
    clearTimeout(receiptTimer);
    if (status.contains(document.activeElement)) all.focus({preventScroll:true});
    status.inert = status.hidden = true;
    undo.onclick = null;
  }
  function receipt(text, label, revert) {
    hideReceipt();
    status.inert = status.hidden = false;
    message.textContent = text;
    undo.hidden = !revert;
    undo.setAttribute('aria-label', undo.title = label);
    undo.onclick = revert;
    receiptTimer = setTimeout(function expire() {
      if (status.matches(':hover, :focus-within')) receiptTimer = setTimeout(expire, 1500);
      else hideReceipt();
    }, 6000);
  }
  function collectionReceipt(text, revert) {
    if (!open) setOpen(true, true);
    closePreview();
    receipt(text, '撤销加入集合', async () => {
      hideReceipt();
      try { await revert(); }
      catch (error) { notify(error?.message || '未能撤销，请核对集合。'); }
    });
    schedule();
  }
  function closePreview(focus = false) {
    const id = peekId;
    frame.controller?.abort();
    peekId = null;
    dismissSurface(peek, frame);
    if (id) previews.get(id)?.tile.setAttribute('aria-pressed', 'false');
    if (id && focus) focusTile(ids.indexOf(id));
  }
  function titleFor(asset) {
    return !asset ? '当前库不可用' : !asset.available && !asset.thumbnailAvailable
      ? asset.name + ' · 文件暂不可用' : asset.name;
  }
  function still(container, asset, shot, failed) {
    const owner = new AbortController();
    container.controller = owner;
    frameImage(asset,shot.seconds,owner.signal).then(img => {
      if (owner.signal.aborted || container.controller !== owner) return;
      img.alt = asset.name;
      img.draggable = false;
      container.append(img);
    }).catch(() => { if (!owner.signal.aborted) failed?.(); });
  }
  function showPreview(id) {
    if (peekId === id) { closePreview(true); return; }
    closePreview();
    hideReceipt();
    peekId = id;
    const asset = lookup(id);
    const shot = window.jcPickSheet.parseFrame(id);
    const title = titleFor(asset) + (shot ? ' · '+window.jcPickSheet.clock(shot.seconds) : '');
    const i = ids.indexOf(id);
    caption.textContent = (i + 1) + ' / ' + ids.length + '   ' + title;
    caption.title = title;
    earlier.disabled = i <= 0;
    later.disabled = i >= ids.length - 1;
    const fallback = make('span', 'pick-fallback', asset ? '暂无可用预览' : '当前素材不可用，已保留位置');
    if (asset && shot) {
      still(frame,asset,shot,() => frame.append(fallback));
    } else if (asset && (image(asset) && asset.available || asset.thumbnailAvailable)) {
      const img = make('img', '');
      img.alt = title;
      img.draggable = false;
      frame.append(img);
      preview(img, asset, () => img.replaceWith(fallback));
    } else frame.append(fallback);
    const tile = previews.get(id)?.tile;
    tile?.setAttribute('aria-pressed', 'true');
    peek.inert = peek.hidden = false;
    if (tile && !reduced.matches) {
      const rect = tile.getBoundingClientRect(), end = peek.getBoundingClientRect();
      peek.style.transformOrigin = Math.max(0, Math.min(end.width, rect.x + rect.width / 2 - end.x)) + 'px 100%';
    }
  }
  dismiss.onclick = () => closePreview(true);
  document.addEventListener('pointerdown', e => {
    if (peekId && !peek.contains(e.target) && !list.contains(e.target)) closePreview();
  }, true);

  function reorder(from, to, keepPreview = false) {
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    const order = ids.slice();
    const id = order.splice(from, 1)[0];
    order.splice(to, 0, id);
    if (to < offset) expanded = true;
    if (update([], 'reorder', order)) {
      focusTile(to);
      if (keepPreview) showPreview(id);
    }
  }
  earlier.onclick = () => reorder(ids.indexOf(peekId), ids.indexOf(peekId) - 1, true);
  later.onclick = () => reorder(ids.indexOf(peekId), ids.indexOf(peekId) + 1, true);
  function focusTile(i) {
    if (!ids.length || i < 0 || i >= ids.length) { all.focus({preventScroll:true}); return; }
    if (i < offset) { expanded = true; refresh(); }
    const x = (i - offset) * pitch;
    if (x < list.scrollLeft) list.scrollLeft = x;
    else if (x + pitch > list.scrollLeft + list.clientWidth) list.scrollLeft = x + pitch - list.clientWidth;
    renderStrip();
    previews.get(ids[i])?.tile.focus({preventScroll:true});
  }
  function removeAt(id) {
    const i = ids.indexOf(id);
    if (update([{id}], 'remove')) focusTile(Math.min(i, ids.length - 1));
  }
  function createSlot(id, asset) {
    const shot = window.jcPickSheet.parseFrame(id);
    const title = titleFor(asset) + (shot ? ' · '+window.jcPickSheet.clock(shot.seconds) : '');
    const slot = make('div', 'pick-slot');
    slot.dataset.pick = id;
    const tile = button('预览 · ' + title, asset ? 'document' : 'warning', 'pick-tile');
    tile.setAttribute('aria-pressed', String(peekId === id));
    tile.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Delete');
    tile.title = title + ' · 点击预览，拖动或 Alt + ← → 排序';
    tile.onclick = () => { if (!gesture) showPreview(id); };
    tile.onpointerdown = e => beginSort(e, id, tile);
    const remove = button('移出暂存 · ' + title, 'close', 'pick-remove');
    remove.onclick = () => removeAt(id);
    if (asset && shot) {
      still(tile,asset,shot,() => { tile.title = title + ' · 取帧失败'; });
      tile.append(make('span','pick-time',window.jcPickSheet.clock(shot.seconds).split('.')[0]));
    } else if (asset && (image(asset) || asset.thumbnailAvailable)) {
      const img = make('img','');
      img.draggable = false;
      img.alt = '';
      img.decoding = 'async';
      tile.append(img);
      thumbnail(img, asset);
    }
    slot.append(tile, remove);
    return {slot, asset, tile};
  }
  function renderStrip() {
    if (!shown()) return;
    const start = offset + Math.max(0, Math.floor(list.scrollLeft / pitch) - 2);
    const end = Math.min(ids.length, offset + Math.ceil((list.scrollLeft + list.clientWidth) / pitch) + 2);
    const visible = new Set(ids.slice(start, end));
    for (const [id, entry] of previews) {
      if (!visible.has(id) || entry.asset !== lookup(id)) {
        if (entry.slot.contains(document.activeElement)) list.focus({preventScroll:true});
        entry.tile.controller?.abort();
        entry.slot.remove();
        previews.delete(id);
      }
    }
    let previous = gap;
    for (let index = start; index < end; ++index) {
      const id = ids[index];
      if (!previews.has(id)) previews.set(id, createSlot(id, lookup(id)));
      const {slot} = previews.get(id);
      slot.style.left = (index - offset) * pitch + 'px';
      slot.dataset.position = index;
      if (previous.nextElementSibling !== slot) rail.insertBefore(slot, previous.nextElementSibling);
      previous = slot;
    }
    if (gesture?.active) drawGap(gesture);
  }
  list.tabIndex = -1;
  list.onscroll = renderStrip;
  new ResizeObserver(renderStrip).observe(list);
  list.addEventListener('wheel', e => {
    if (e.ctrlKey || e.deltaX || list.scrollWidth <= list.clientWidth) return;
    e.preventDefault();
    list.scrollLeft += e.deltaY * (e.deltaMode ? pitch : 1);
  }, { passive:false });
  expand.onclick = () => {
    closePreview();
    if (expanded) expandedScroll = list.scrollLeft;
    expanded = !expanded;
    transient = false;
    clearTimeout(timer);
    refresh(true);
    list.scrollLeft = expanded ? expandedScroll : list.scrollWidth;
    renderStrip();
  };
  tray.onkeydown = e => {
    if (e.key === 'Tab') return;
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (gesture) finishSort();
      else if (peekId) closePreview(true);
      else collapse();
      return;
    }
    if (gesture) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z' && undo.onclick) {
      e.preventDefault();
      undo.click();
      return;
    }
    const target = e.target.closest('.pick-slot');
    const i = target ? Number(target.dataset.position) : ids.indexOf(peekId);
    if (i < 0) return;
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (step && e.altKey) reorder(i, i + step, !!peekId);
    else if (step || e.key === 'Home' || e.key === 'End') {
      const to = step ? i + step : e.key === 'Home' ? 0 : ids.length - 1;
      if (to >= 0 && to < ids.length && to !== i) {
        focusTile(to);
        if (peekId) showPreview(ids[to]);
      }
    } else if (e.key === 'Delete') removeAt(ids[i]);
    else return;
    e.preventDefault();
  };

  // Sorting owns a short-lived pointer capture on the stable scrollport. It
  // cannot accidentally start a native copy, even across a virtual window.
  function dragThumbnail(tile) {
    const img = tile.querySelector('img');
    if (!img?.naturalWidth || !img.src.startsWith('blob:')) return (img || tile.firstElementChild).cloneNode(true);
    // Decoded frame URLs have already been revoked; cloning their src would
    // leave a blank drag image. Copy only the pixels needed for the ghost.
    const image = make('canvas','');
    image.width = 100;
    image.height = 80;
    const scale = Math.max(100 / img.naturalWidth,80 / img.naturalHeight);
    const w = scale * img.naturalWidth, h = scale * img.naturalHeight;
    image.getContext('2d').drawImage(img,(100-w)/2,(80-h)/2,w,h);
    return image;
  }
  function drawGap({from, to}) {
    gap.hidden = false;
    gap.style.left = (to - offset) * pitch + 'px';
    for (const {slot} of previews.values()) {
      const i = Number(slot.dataset.position);
      const shift = i > from && i <= to ? -pitch : i < from && i >= to ? pitch : 0;
      if (slot.style.translate !== (shift ? shift + 'px' : '')) slot.style.translate = shift ? shift + 'px' : '';
      slot.classList.toggle('is-moving', i === from);
    }
  }
  function finishSort(commit = false) {
    const g = gesture;
    if (!g) return;
    gesture = null;
    g.control.abort();
    cancelAnimationFrame(g.raf);
    if (list.hasPointerCapture(g.pointer)) list.releasePointerCapture(g.pointer);
    if (!g.active) return;
    // Sample the live, partially shifted neighbors before removing the gap.
    // A drop continues from this frame. Cancellation restores hit targets
    // immediately so a retreating neighbor cannot intercept the next drag.
    const before = commit && g.inside && g.from !== g.to ? capture() : null;
    const source = previews.get(g.id)?.slot;
    if (before && source && commit && g.inside) before.set(source, g.ghost.getBoundingClientRect());
    g.ghost.remove();
    gap.hidden = true;
    rail.classList.remove('is-sorting');
    for (const {slot} of previews.values()) {
      slot.style.translate = '';
      slot.classList.remove('is-moving');
    }
    if (commit && g.inside) reorder(g.from, g.to);
    else if (commit && g.destination) collect(g.destination, [g.id]);
    collectionTarget(null);
    settle(before);
    schedule();
  }
  function beginSort(event, id, tile) {
    if (event.button !== 0 || !event.isPrimary || dragging || gesture) return;
    const g = gesture = {pointer:event.pointerId, id, control:new AbortController(), from:ids.indexOf(id)};
    const options = {capture:true, signal:g.control.signal};
    const x = event.clientX, y = event.clientY, start = list.scrollLeft;
    const rect = list.getBoundingClientRect();
    function track(timestamp, final = false) {
      g.raf = 0;
      if (gesture !== g) return;
      g.ghost.style.translate = (g.x - 25) + 'px ' + (g.y - 20) + 'px';
      const over = g.y >= rect.top - 12 && g.y <= rect.bottom + 12;
      g.inside = over && g.x >= rect.left - 6 && g.x <= rect.right + 6;
      g.destination = collectionTarget(g.inside ? null : document.elementFromPoint(g.x,g.y), lookup(id));
      g.ghost.classList.toggle('is-ready', !!g.destination);
      if (!final && g.inside && list.scrollWidth > list.clientWidth) {
        const direction = g.x < rect.left + 18 ? -1 : g.x > rect.right - 18 ? 1 : 0;
        if (direction) {
          const dt = Math.min(40, g.time === undefined ? 16 : timestamp-g.time);
          const last = list.scrollLeft;
          list.scrollLeft += direction * dt * .3;
          if (last !== list.scrollLeft) g.raf = requestAnimationFrame(track);
        }
      }
      g.time = timestamp;
      const to = g.inside ? Math.max(offset, Math.min(ids.length - 1,
        g.from + Math.round((g.x - x + list.scrollLeft - start) / pitch))) : g.from;
      if (to !== g.to) { g.to = to; drawGap(g); }
    }
    document.addEventListener('pointermove', e => {
      if (e.pointerId !== g.pointer) return;
      if (!(e.buttons & 1)) { finishSort(); return; }
      if (!g.active) {
        if (Math.hypot(e.clientX - x, e.clientY - y) < 5) return;
        try { list.setPointerCapture(g.pointer); } catch { finishSort(); return; }
        closePreview();
        clearTimeout(timer);
        g.active = true;
        g.ghost = make('div','pick-ghost');
        g.ghost.setAttribute('aria-hidden','true');
        g.ghost.append(dragThumbnail(tile));
        document.body.append(g.ghost);
        rail.classList.add('is-sorting');
      }
      g.x = e.clientX;
      g.y = e.clientY;
      if (!g.raf) g.raf = requestAnimationFrame(track);
    }, options);
    document.addEventListener('pointerup', e => {
      if (e.pointerId !== g.pointer) return;
      if (g.active) { cancelAnimationFrame(g.raf); g.x = e.clientX; g.y = e.clientY; track(performance.now(),true); }
      finishSort(true);
    }, options);
    document.addEventListener('pointercancel', e => { if (e.pointerId === g.pointer) finishSort(); }, options);
    list.addEventListener('lostpointercapture', e => {
      if (e.target === list && e.pointerId === g.pointer) finishSort();
    }, options);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finishSort(); }
    }, options);
    window.addEventListener('blur', () => finishSort(), { signal:g.control.signal });
  }

  function refresh(changed = false) {
    const size = stash.size;
    count.textContent = String(size);
    for (const trigger of triggers) {
      trigger.lastElementChild.textContent = size > 99 ? '99+' : size || '';
      trigger.title = '暂存选片 · ' + size + ' 项';
      trigger.setAttribute('aria-label', trigger.title);
    }
    selection();
    if (!shown()) return;
    const before = changed && capture();
    const items = candidates();
    const left = list.scrollLeft;
    const anchor = ids[offset + Math.floor(left / pitch)];
    const wasAtEnd = list.scrollWidth - left - list.clientWidth < 2;
    if (changed || size !== ids.length) ids = [...stash];
    if (size <= 8) { expanded = false; expandedScroll = 0; }
    offset = expanded ? 0 : Math.max(0, size - 8);
    tray.classList.toggle('is-expanded', expanded);
    rail.style.width = (size - offset) * pitch + 'px';
    expand.hidden = size <= 8;
    expand.setAttribute('aria-expanded', String(expanded));
    expand.setAttribute('aria-label', expand.title = expanded ? '仅显示最近 8 项' : '展开全部 ' + size + ' 项');
    list.hidden = !size;
    hint.hidden = !!size;
    match.hidden = project.hidden = show.hidden = sample.hidden = !size;
    folder.hidden = !size || !hasCollections();
    match.disabled = items.length < 2;
    project.disabled = !items.length;
    match.title = match.disabled ? '需要至少两张当前库可用图片' : '对比暂存的图片';
    project.title = project.disabled ? '需要当前库可用图片' : '用暂存的图片创建参考板';
    if (changed && size) {
      const index = ids.indexOf(anchor);
      if (!expanded && wasAtEnd) list.scrollLeft = list.scrollWidth;
      else if (index >= offset) list.scrollLeft = (index - offset) * pitch + left % pitch;
    }
    renderStrip();
    settle(before);
  }

  function highlight(id, origin) {
    if (!open) setOpen(true, true);
    const tile = previews.get(id)?.tile;
    const rect = tile?.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    const target = rect && rect.left >= viewport.left && rect.right <= viewport.right ? tile : count;
    feedback?.cancel();
    flight?.cancel();
    if (reduced.matches) return;
    let delay = 0;
    if (origin?.width && target === tile) {
      const dest = rect;
      const img = tile.querySelector('img');
      if (img) {
        const avatar = make('div', 'pick-ghost');
        avatar.append(dragThumbnail(tile));
        avatar.setAttribute('aria-hidden','true');
        document.body.append(avatar);
        const at = r => 'translate(' + (r.x + r.width/2 - 25) + 'px,' + (r.y + r.height/2 - 20) + 'px)';
        delay = 165;
        flight = avatar.animate([
          {transform:at(origin)+' scale(1.18) rotate(-4deg)',opacity:.74},
          {transform:at(dest)+' scale(.84)',opacity:0}
        ],{duration:delay+30,easing:'cubic-bezier(.24,.68,.3,1)'});
        flight.onfinish = flight.oncancel = () => avatar.remove();
      }
    }
    feedback = target.animate([{scale:1},{scale:1.12,color:'var(--accent)'},{scale:1}],
      {delay,duration:165,easing:'ease-out'});
  }
  function changed(action, previous) {
    finishSort();
    closePreview();
    closeFolder();
    hideReceipt();
    if (action !== 'reorder') {
      for (const control of gallery.querySelectorAll('.pick-mark')) {
        mark(control, stash.has(control.closest('[data-asset-id]').dataset.assetId));
      }
    }
    if (!open) setOpen(true, true);
    refresh(true);
    if (action === 'remove' || action === 'clear') {
      receipt('已移出 ' + (previous.length - stash.size) + ' 项', '撤销移出', () => update([], 'restore', previous));
    }
    if (action === 'add') highlight(ids.at(-1), origin);
    schedule();
  }
  function drag(active, over = false) {
    if (dragging !== active) {
      dragging = active;
      if (active && !open) refresh();
      display();
      schedule();
    }
    tray.classList.toggle('is-target', over);
  }
  refresh();
  display();
  return { triggers, viewerAdd, card, selection, changed, refresh, drag, highlight, confirmClear, collectionReceipt,
    accepts: target => !!target && (tray.contains(target) || triggers.some(trigger => trigger.contains(target))) };
};
