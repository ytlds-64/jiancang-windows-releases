'use strict';

// The tray is a projection of the same ordered IDs as “暂存选片”. It never owns
// original files, mutations of library metadata, or another copy of the catalog.
window.createJianCangPickingTray = function ({
  browser, gallery, glyph, button, stash, lookup, image, thumbnail, current, selected,
  update, openStash, compare, board, notify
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
  tray.append(skin, all, list, hint, add, match, project, close);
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
    if (transient && !dragging) timer = setTimeout(() => {
      if (!tray.matches(':hover, :focus-within')) setOpen(false);
    }, 4500);
  }
  function setOpen(value, temporary = false) {
    open = value;
    transient = value && temporary;
    if (value) refresh();
    display();
    schedule();
  }
  function collapse() {
    if (tray.contains(document.activeElement)) triggers[current() ? 1 : 0].focus({ preventScroll: true });
    setOpen(false);
  }
  close.onclick = collapse;
  tray.onpointerleave = tray.onfocusout = schedule;
  tray.onkeydown = e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); collapse(); }
  };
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
      control.onclick = event => { event.stopPropagation(); toggle([asset.id]); };
      picture.append(control);
    }
    mark(control, stash.has(asset.id));
  }

  // Capture current interpolated positions before interrupting a transition.
  // Only the dock and its visible children are measured, never the gallery.
  const parts = () => [skin, all, ...list.children, hint, add, match, project, close];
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
        { duration:205, easing:'cubic-bezier(.2,.75,.24,1)' }));
    });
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
    if (items.length > limit) notify('本次使用前 ' + limit + ' 张可用图片。');
    action(items.slice(0, limit));
  }
  match.onclick = () => deliver(compare, 2);
  project.onclick = () => deliver(board, 1);

  const previews = new Map();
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
    const recent = [];
    for (const id of stash) {
      if (recent.length === 8) recent.shift();
      recent.push(id);
    }
    for (const [id, entry] of previews) {
      if (!recent.includes(id) || entry.asset !== lookup(id)) {
        entry.tile.remove();
        previews.delete(id);
      }
    }
    for (const id of recent) {
      if (previews.has(id)) continue;
      const asset = lookup(id);
      const title = asset ? asset.name : '当前库不可用';
      const tile = button('移出暂存 · ' + title, asset ? 'document' : 'warning', 'pick-tile');
      tile.onclick = () => {
        const next = tile.nextElementSibling || tile.previousElementSibling || all;
        update([{id}], 'remove');
        if (!tile.isConnected) next.focus({preventScroll:true});
      };
      if (asset && (image(asset) || asset.thumbnailAvailable)) {
        const img = make('img','');
        img.draggable = false;
        img.alt = '';
        img.decoding = 'async';
        tile.append(img);
        thumbnail(img, asset);
      }
      tile.append(glyph('close'));
      previews.set(id, {asset, tile});
    }
    recent.forEach((id, index) => {
      const {tile} = previews.get(id);
      if (list.children[index] !== tile) list.insertBefore(tile, list.children[index] || null);
    });
    if (changed && size) list.scrollLeft = list.scrollWidth;
    list.hidden = !size;
    hint.hidden = !!size;
    match.hidden = project.hidden = !size;
    match.disabled = items.length < 2;
    project.disabled = !items.length;
    match.title = match.disabled ? '需要至少两张当前库可用图片' : '对比暂存的图片';
    project.title = project.disabled ? '需要当前库可用图片' : '用暂存的图片创建参考板';
    settle(before);
  }
  function changed(action) {
    for (const control of gallery.querySelectorAll('.pick-mark')) {
      mark(control, stash.has(control.closest('[data-asset-id]').dataset.assetId));
    }
    if (action === 'add' && !open) setOpen(true, true);
    else if (!stash.size && transient) setOpen(false);
    refresh(true);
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
  return { triggers, viewerAdd, card, selection, changed, refresh, drag,
    accepts: target => !!target && (tray.contains(target) || triggers.some(trigger => trigger.contains(target))) };
};
