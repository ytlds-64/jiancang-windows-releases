'use strict';

(() => {
  const key = 'jiancang.collection-order.v1';

  function libraryOf(item) {
    if (item?.sourceLibraryId || typeof item?.id !== 'string' || item.id.indexOf(':') < 1) return null;
    return item.id.slice(0, item.id.indexOf(':'));
  }

  function parentOf(item) {
    const library = libraryOf(item);
    return library && item.parentId?.startsWith(`${library}:`) ? item.parentId : null;
  }

  function groupKey(item) {
    const library = libraryOf(item);
    return library ? JSON.stringify([library, parentOf(item)]) : null;
  }

  function readOrder() {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]');
      return new Map(Array.isArray(saved) ? saved.filter(entry => Array.isArray(entry) &&
        typeof entry[0] === 'string' && Array.isArray(entry[1]) && entry[1].every(id => typeof id === 'string')) : []);
    } catch { return new Map(); }
  }

  window.createJianCangCollectionOrder = ({ tree, getSiblings, getItem, render, announce, reduceMotion,
    canMove = () => false, moveParent }) => {
    const saved = readOrder();
    const scroller = tree.closest('.sidebar-scroll');
    const animations = new WeakMap();
    const staged = new Map();
    let drag;
    let movingParent = false;
    let suppressClick;

    function store(group, ids) {
      saved.delete(group);
      if (ids) saved.set(group, ids);
      try { localStorage.setItem(key, JSON.stringify([...saved])); }
      catch { announce('当前窗口会保留排序，系统暂时无法保存偏好。'); }
    }

    function ordered(siblings) {
      const arranged = new Map();
      for (const item of siblings) {
        const group = groupKey(item);
        if (!saved.has(group) && !staged.has(group)) continue;
        if (!arranged.has(group)) arranged.set(group, []);
        arranged.get(group).push(item);
      }
      if (!arranged.size) return siblings;
      for (const [group, items] of arranged) {
        const ids = staged.get(group) ?? saved.get(group);
        const rank = new Map(ids.map((id, index) => [id, index]));
        const last = ids.length;
        items.sort((a, b) => (rank.get(a.id) ?? last) - (rank.get(b.id) ?? last));
        arranged.set(group, items.values());
      }
      return siblings.map(item => arranged.get(groupKey(item))?.next().value ?? item);
    }

    function siblingsFor(item) {
      const group = groupKey(item);
      return group ? ordered(getSiblings(item).filter(sibling => groupKey(sibling) === group)) : [];
    }

    function branches(items, depth) {
      const counts = new Map();
      for (const item of items) {
        const group = groupKey(item);
        if (group) counts.set(group, (counts.get(group) || 0) + 1);
      }
      return ordered(items).toReversed().map(item => {
        const group = groupKey(item);
        return [item, depth, counts.get(group) > 1, saved.has(group)];
      });
    }

    function options(item) {
      const siblings = siblingsFor(item);
      const index = siblings.findIndex(sibling => sibling.id === item?.id);
      return { up: index > 0, down: index >= 0 && index < siblings.length - 1, custom: saved.has(groupKey(item)) };
    }

    function focusedHandle(id) {
      const row = Array.from(tree.children).find(element => element.dataset.collectionSortId === id);
      row?.querySelector('.collection-order-handle')?.focus({ preventScroll: true });
    }

    function update(item, action) {
      const group = groupKey(item);
      if (!group || movingParent || staged.has(group)) return;
      if (action === 'reset') {
        if (!saved.has(group)) return;
        store(group);
      } else {
        const siblings = siblingsFor(item);
        const index = siblings.findIndex(sibling => sibling.id === item.id);
        if (index < 0) return;
        const target = { start: 0, end: siblings.length - 1, up: index - 1, down: index + 1 }[action];
        if (!Number.isInteger(target) || target < 0 || target >= siblings.length || target === index) return;
        siblings.splice(index, 1);
        siblings.splice(target, 0, item);
        store(group, siblings.map(sibling => sibling.id));
      }
      render();
      focusedHandle(item.id);
      announce(action === 'reset' ? '同级集合已恢复按名称排序。' : `已调整「${item.name}」的位置。`);
    }

    function animateOffset(row, distance) {
      if (reduceMotion.matches || Math.abs(distance) < 1) return;
      animations.get(row)?.cancel();
      const animation = row.animate([{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
        { duration: 160, easing: 'cubic-bezier(.2,.7,.25,1)' });
      animations.set(row, animation);
      void animation.finished.then(() => {
        if (animations.get(row) === animation) animations.delete(row);
      }, () => {});
    }

    function renderOrder(id, draw = render) {
      const before = new Map();
      if (!reduceMotion.matches) {
        const bounds = scroller.getBoundingClientRect();
        for (const row of tree.children) {
          const rect = row.getBoundingClientRect();
          if (rect.bottom >= bounds.top && rect.top <= bounds.bottom) before.set(row.dataset.collectionSortId, rect.top);
        }
      }
      draw();
      for (const row of tree.children) {
        const top = before.get(row.dataset.collectionSortId);
        if (top !== undefined) animateOffset(row, top - row.getBoundingClientRect().top);
      }
      focusedHandle(id);
    }

    function stagePlacement({ item, parentId, ids }) {
      const oldGroup = groupKey(item);
      const newGroup = groupKey({ ...item, parentId });
      staged.set(newGroup, ids);
      return accepted => {
        staged.delete(newGroup);
        if (!accepted) return;
        if (saved.has(oldGroup)) store(oldGroup, saved.get(oldGroup).filter(id => id !== item.id));
        store(newGroup, ids);
      };
    }

    function dropPlan(item, target, position) {
      const library = libraryOf(item);
      if (!library || libraryOf(target) !== library || target.id === item.id) return null;
      const parentId = position === 'inside' ? target.id : parentOf(target);
      const expectedParentId = parentOf(item);
      if (position === 'inside' && parentId === expectedParentId) return null;
      if (parentId !== expectedParentId && (!moveParent || !canMove(item))) return null;
      const visited = new Set([item.id]);
      for (let ancestorId = parentId; ancestorId;) {
        if (visited.has(ancestorId)) return null;
        visited.add(ancestorId);
        const ancestor = getItem(ancestorId);
        if (libraryOf(ancestor) !== library) return null;
        ancestorId = parentOf(ancestor);
      }
      return { item, target, parentId, expectedParentId, position };
    }

    function selectLanding(active) {
      const row = document.elementFromPoint(active.x, active.y)?.closest('[data-collection-sort-id]');
      if (!row || !tree.contains(row)) return null;
      const target = getItem(row.dataset.collectionSortId);
      const { top, height } = row.getBoundingClientRect();
      if (!height) return null;
      const fraction = (active.y - top) / height;
      const movable = !!moveParent && canMove(active.item);
      const edge = movable ? .27 : .5;
      const position = fraction < edge ? 'before' : fraction >= 1 - edge ? 'after' : 'inside';
      const plan = dropPlan(active.item, target, position);
      return plan ? { plan, row } : null;
    }

    function showLanding(active, next) {
      if (active.landing?.row === next?.row && active.landing?.plan.position === next?.plan.position) return;
      if (active.landing) delete active.landing.row.dataset.collectionLanding;
      active.landing = next;
      if (next) next.row.dataset.collectionLanding = next.plan.position;
      tree.classList.toggle('has-collection-landing', Boolean(next));
    }

    async function commitDrop({ item: source, target: destination, position }) {
      const plan = dropPlan(getItem(source.id), getItem(destination.id), position);
      if (!plan) return;
      const { item, target, parentId, expectedParentId } = plan;
      const targetSiblings = position === 'inside' ? siblingsFor({ ...item, parentId }) : siblingsFor(target);
      const ids = targetSiblings.map(sibling => sibling.id).filter(id => id !== item.id);
      const targetIndex = ids.indexOf(target.id);
      if (position !== 'inside' && targetIndex < 0) return;
      ids.splice(position === 'inside' ? ids.length : targetIndex + Number(position === 'after'), 0, item.id);

      if (parentId === expectedParentId) {
        if (staged.has(groupKey(item))) return;
        const current = targetSiblings.map(sibling => sibling.id);
        if (ids.every((id, index) => id === current[index])) return;
        store(groupKey(item), ids);
      } else {
        movingParent = true;
        try {
          await moveParent({ ...plan, ids });
        } catch (error) {
          announce(error.message || '暂时无法移动集合，请重试。');
        } finally { movingParent = false; }
        return;
      }
      renderOrder(item.id);
      if (parentId === expectedParentId) announce(`已调整「${item.name}」的位置。`);
    }

    function autoScroll(active) {
      if (drag !== active || !active.moving) return;
      const bounds = scroller.getBoundingClientRect();
      const edge = 32;
      const delta = active.y < bounds.top + edge ? Math.max(-12, (active.y - bounds.top - edge) / 3)
        : active.y > bounds.bottom - edge ? Math.min(12, (active.y - bounds.bottom + edge) / 3) : 0;
      if (delta) {
        const before = scroller.scrollTop;
        scroller.scrollTop += delta;
        if (scroller.scrollTop !== before) showLanding(active, selectLanding(active));
      }
      active.frame = requestAnimationFrame(() => autoScroll(active));
    }

    function finish({ commit = false } = {}) {
      const active = drag;
      if (!active) return;
      drag = null;
      cancelAnimationFrame(active.frame);
      if (tree.hasPointerCapture(active.pointerId)) tree.releasePointerCapture(active.pointerId);
      if (!active.moving) return;
      suppressClick = { id: active.item.id, until: performance.now() + 500 };
      tree.classList.remove('is-collection-sorting');
      const plan = active.landing?.plan;
      showLanding(active, null);
      active.source.classList.remove('is-collection-sort-moving');
      if (commit && plan) void commitDrop(plan);
    }

    tree.addEventListener('pointerdown', event => {
      suppressClick = null;
      const handle = event.target.closest('.collection-order-handle');
      const source = handle?.closest('[data-collection-sort-id]');
      if (!source || event.button !== 0 || !event.isPrimary || drag || movingParent) return;
      const item = getItem(source.dataset.collectionSortId);
      if (!libraryOf(item) || (siblingsFor(item).length < 2 && (!moveParent || !canMove(item)))) return;
      animations.get(source)?.cancel();
      drag = { item, handle, source, pointerId: event.pointerId,
        initialX: event.clientX, initialY: event.clientY, x: event.clientX, y: event.clientY };
    });

    window.addEventListener('pointermove', event => {
      const active = drag;
      if (!active || active.pointerId !== event.pointerId) return;
      active.x = event.clientX;
      active.y = event.clientY;
      if (!active.moving) {
        if (!event.buttons) { finish(); return; }
        if (Math.hypot(active.x - active.initialX, active.y - active.initialY) < 5) return;
        event.preventDefault();
        active.moving = true;
        active.handle.focus({ preventScroll: true });
        tree.setPointerCapture(event.pointerId);
        tree.classList.add('is-collection-sorting');
        active.source.classList.add('is-collection-sort-moving');
        active.frame = requestAnimationFrame(() => autoScroll(active));
      }
      showLanding(active, selectLanding(active));
    });

    window.addEventListener('pointerup', event => {
      if (drag?.pointerId !== event.pointerId) return;
      if (drag.moving) {
        drag.x = event.clientX;
        drag.y = event.clientY;
        showLanding(drag, selectLanding(drag));
      }
      finish({ commit: true });
    });
    for (const type of ['pointercancel', 'lostpointercapture']) tree.addEventListener(type, event => {
      if (drag?.pointerId === event.pointerId) finish();
    });
    window.addEventListener('blur', () => finish());

    tree.addEventListener('click', event => {
      const id = event.target.closest('[data-collection-sort-id]')?.dataset.collectionSortId;
      if (!suppressClick || suppressClick.id !== id || performance.now() > suppressClick.until) return;
      suppressClick = null;
      event.stopImmediatePropagation();
      event.preventDefault();
    }, true);

    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && drag) {
        event.preventDefault();
        event.stopPropagation();
        finish();
      }
    }, true);

    tree.addEventListener('keydown', event => {
      const handle = event.target.closest('.collection-order-handle');
      const action = { ArrowUp: 'up', ArrowDown: 'down', Home: 'start', End: 'end' }[event.key];
      if (!handle || !action || drag || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      update(getItem(handle.closest('[data-collection-sort-id]').dataset.collectionSortId), action);
    });

    return { ordered, branches, options, update, renderOrder, stagePlacement, beforeRender: finish };
  };
})();
