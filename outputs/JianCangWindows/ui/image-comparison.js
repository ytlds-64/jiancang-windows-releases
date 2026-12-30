'use strict';

(() => {
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const maxZoom = 8;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(text, label) {
    const action = node('button', 'comparison-control', text);
    action.type = 'button';
    if (label) action.setAttribute('aria-label', label);
    return action;
  }

  function tool(label, path) {
    const control = button('', label);
    control.title = label;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const stroke = document.createElementNS(ns, 'path');
    stroke.setAttribute('d', path);
    svg.append(stroke);
    control.append(svg);
    return control;
  }

  // Paint the already decoded left viewport. The right image, its transform,
  // palette and outstanding load never change during a hold.
  function installReferenceHold(control, element, panels, signal) {
    control.classList.add('comparison-hold');
    control.title = '按住看参照 (R)';
    control.setAttribute('aria-keyshortcuts', 'R');
    control.setAttribute('aria-pressed', 'false');
    const layer = node('div', 'comparison-reference');
    const canvas = node('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const label = node('span', 'comparison-message', '参照');
    layer.append(canvas, label);
    let hold, timer;

    function end() {
      if (!hold) return;
      const { pointer } = hold;
      hold = null;
      clearTimeout(timer);
      layer.remove();
      canvas.width = canvas.height = 0;
      control.setAttribute('aria-pressed', 'false');
      if (pointer != null && control.hasPointerCapture(pointer)) control.releasePointerCapture(pointer);
    }
    function start(input) {
      if (hold || control.disabled || signal.aborted || panels.some(p => p.pointer || !p.fitWidth)) return;
      const [left, right] = panels;
      const { width, height } = left;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio, 2, Math.sqrt(4000000 / (width * height)));
      canvas.width = Math.ceil(width * ratio);
      canvas.height = Math.ceil(height * ratio);
      const context = canvas.getContext('2d');
      if (!context) return;
      context.scale(canvas.width / width, canvas.height / height);
      const w = left.fitWidth * left.scale, h = left.fitHeight * left.scale;
      context.drawImage(left.image, (width - w) / 2 + left.x * w, (height - h) / 2 + left.y * h, w, h);
      hold = input;
      right.stage.append(layer);
      control.setAttribute('aria-pressed', 'true');
    }
    function on(target, event, handler) {
      target.addEventListener(event, handler, { capture: true, signal });
    }
    on(control, 'pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      control.focus({ preventScroll: true });
      start({ pointer: event.pointerId });
      if (hold?.pointer === event.pointerId) control.setPointerCapture(event.pointerId);
    });
    on(control, 'pointermove', event => {
      if (hold?.pointer !== event.pointerId) return;
      const box = control.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX >= box.right ||
          event.clientY < box.top || event.clientY >= box.bottom) end();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) {
      on(control, event, e => { if (e.target === control && hold?.pointer === e.pointerId) end(); });
    }
    // A virtual activation from assistive technology lacks a keyup or pointerup.
    on(control, 'click', event => {
      if (event.detail !== 0 || event.pointerType) return;
      if (hold) return end();
      start({ virtual: true });
      timer = setTimeout(end, 1800);
    });
    on(document, 'keydown', event => {
      if (!element.contains(event.target) && !element.closest('dialog[open]')?.contains(event.target)) return;
      const key = event.key.toLowerCase();
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
          !(key === 'r' || (event.target === control && [' ', 'enter'].includes(key)))) {
        end();
        return;
      }
      if (control.disabled) return;
      event.preventDefault();
      if (!event.repeat) start({ key });
    });
    on(window, 'keyup', event => { if (hold?.key === event.key.toLowerCase()) end(); });
    on(window, 'pointerdown', end);
    on(window, 'blur', end);
    on(window, 'resize', end);
    on(document, 'visibilitychange', end);
    on(element, 'focusout', end);
    on(element, 'wheel', end);
    signal.addEventListener('abort', end, { once: true });
    return end;
  }

  function candidateRail(element, queue, choose, signal) {
    const rail = node('div', 'comparison-rail');
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', '暂存图片，左右键切换候选');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    // Only fetch near-visible thumbnails. Never fall back to the originals here.
    const observer = new IntersectionObserver(entries => {
      if (signal.aborted) return;
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        target.src = queue[target.dataset.index].thumbnail;
      }
    }, { root: rail, rootMargin: '0px 120px' });
    const tiles = queue.map((item, index) => {
      const name = item.name || '图片 ' + (index + 1);
      const tile = node('button', 'comparison-tile', String(index + 1));
      tile.type = 'button';
      tile.title = name;
      tile.setAttribute('aria-label', '选择候选图 ' + name);
      tile.tabIndex = -1;
      if (item.thumbnail && item.thumbnail !== item.original) {
        const image = node('img');
        image.alt = '';
        image.draggable = false;
        image.decoding = 'async';
        image.dataset.index = index;
        image.addEventListener('error', () => image.remove(), { once: true });
        tile.append(image);
        observer.observe(image);
      }
      tile.addEventListener('click', () => choose(index), { signal });
      rail.append(tile);
      return tile;
    });
    rail.addEventListener('wheel', event => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || rail.scrollWidth <= rail.clientWidth) return;
      event.preventDefault();
      rail.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1);
    }, { signal, passive: false });
    element.append(rail);
    let current, pinned, raf;
    signal.addEventListener('abort', () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    }, { once: true });
    return (reference, candidate) => {
      const moveFocus = rail.contains(document.activeElement);
      if (pinned) {
        pinned.disabled = false;
        pinned.setAttribute('aria-label', '选择候选图 ' + pinned.title);
      }
      if (current) {
        current.removeAttribute('aria-current');
        current.tabIndex = -1;
      }
      pinned = tiles[reference];
      pinned.disabled = true;
      pinned.setAttribute('aria-label', '固定参照 ' + pinned.title);
      current = tiles[candidate];
      current.setAttribute('aria-current', 'true');
      current.tabIndex = 0;
      if (moveFocus) current.focus({ preventScroll: true });
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const left = current.offsetLeft - (rail.clientWidth - current.offsetWidth) / 2;
        rail.scrollTo({ left, behavior: reduced.matches ? 'instant' : 'smooth' });
      });
    };
  }

  function newImage() {
    const image = node('img', 'comparison-image');
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.hidden = true;
    return image;
  }

  function constrain(panel) {
    if (!panel.fitWidth || !panel.fitHeight) return;
    const width = panel.fitWidth * panel.scale;
    const height = panel.fitHeight * panel.scale;
    const limitX = Math.max(0, (width - panel.width) / (2 * width));
    const limitY = Math.max(0, (height - panel.height) / (2 * height));
    panel.x = clamp(panel.x, -limitX, limitX);
    panel.y = clamp(panel.y, -limitY, limitY);
  }

  function loadImage(panel, signal, measure) {
    const { original, thumbnail } = panel.item;
    const sources = [
      { url: original, thumbnail: false }, { url: thumbnail === original ? null : thumbnail, thumbnail: true },
    ].filter(entry => entry.url);
    let source = 0;
    function failed() {
      source += 1;
      if (source < sources.length) {
        panel.image.src = sources[source].url;
        return;
      }
      panel.message.textContent = '图片无法预览';
    }
    panel.image.addEventListener('error', failed, { signal });
    panel.image.addEventListener('load', () => {
      panel.image.hidden = false;
      panel.message.hidden = !sources[source]?.thumbnail;
      if (!panel.message.hidden) panel.message.textContent = '缩略图预览';
      measure(panel);
    }, { signal });
    if (sources.length) panel.image.src = sources[0].url;
    else failed();
  }

  window.createJianCangComparison = function createJianCangComparison({ items: queue, fromStash = false, copyColor, readColors }) {
    if (!Array.isArray(queue) || queue.length < 2 || queue.length > (fromStash ? 80 : 4)) {
      throw new TypeError(fromStash ? '暂存对照需要 2–80 张图片' : '对照需要 2–4 张图片');
    }
    // Only the displayed pair uses full-size originals, even for a long queue.
    const items = fromStash ? queue.slice(0, 2) : queue;
    let reference = 0;
    let candidate = 1;
    const controller = new AbortController();
    const { signal } = controller;
    const element = node('div', 'image-comparison');
    const toolbar = node('div', 'comparison-toolbar');
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', '对照工具');
    const wipeButton = items.length === 2 ? tool('滑动对照', 'M12 2v20M8 5H3v14h5m8 0h5V5h-5') : null;
    const holdButton = items.length === 2 ? tool('按住看参照',
      'M2 12S5 5 12 5s10 7 10 7-3 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0') : null;
    if (wipeButton) {
      wipeButton.classList.add('comparison-wipe-toggle');
      toolbar.append(holdButton, wipeButton);
    }
    const toggle = tool('联动缩放', 'm9 15 6-6M8 11l-3 3a4 4 0 0 0 5 6l3-3m3-4 3-3a4 4 0 0 0-5-6l-3 3');
    toggle.classList.add('comparison-link');
    toggle.title = '联动缩放和拖动';
    const zoomOut = button('−', '缩小');
    const zoomIn = button('+', '放大');
    const zoomValue = node('span', 'comparison-zoom-value', '适应');
    zoomValue.setAttribute('aria-label', '当前缩放');
    const reset = tool('适应窗口', 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
    const zoomTools = node('div', 'comparison-zoom-tools');
    zoomTools.append(zoomOut, zoomValue, zoomIn);
    toolbar.append(toggle, zoomTools, reset);
    if (window.jianCangArtworkReview && items.every(item => item.asset)) {
      const review = tool('版本与审片', 'M5 3h14v18H5zM8 12l3 3 5-6');
      review.onclick = () => window.jianCangArtworkReview.open(items.map(item => item.asset),{
        selected:items.map(item => item.asset.sourceAssetId)
      });
      toolbar.append(review);
    }
    const strip = node('div', 'comparison-strip');
    strip.classList.toggle('is-grid', items.length > 2);
    element.append(toolbar, strip);

    const panels = items.map(item => {
      const figure = node('figure', 'comparison-panel');
      const stage = node('div', 'comparison-stage');
      stage.tabIndex = 0;
      stage.setAttribute('role', 'region');
      stage.setAttribute('aria-label', [item.name || '图片', item.libraryName].filter(Boolean).join('，'));
      const image = newImage();
      const message = node('span', 'comparison-message', '正在载入图片…');
      message.setAttribute('role', 'status');
      const caption = node('figcaption', 'comparison-caption');
      const name = node('span', 'comparison-name', item.name || '未命名图片');
      name.title = item.name || '';
      const source = node('span', 'comparison-source', item.libraryName);
      source.title = item.libraryName || '';
      stage.append(image, message);
      caption.append(name, source);
      figure.append(stage, caption);
      strip.append(figure);
      return { item, stage, figure, image, message, name, source, caption, x: 0, y: 0, width: 0, height: 0,
        fitWidth: 0, fitHeight: 0, scale: 1, pointer: null };
    });
    let active = panels[0];
    let linked = true;
    let wipe = false;
    let frame = 0;
    const endHold = holdButton ? installReferenceHold(holdButton, element, panels, signal) : () => {};

    function paint() {
      frame = 0;
      for (const panel of panels) {
        const width = panel.fitWidth * panel.scale;
        const height = panel.fitHeight * panel.scale;
        panel.image.style.transform = `translate3d(${panel.x * width}px, ${panel.y * height}px, 0) scale(${panel.scale})`;
        panel.figure.toggleAttribute('data-active', panel === active);
        panel.stage.toggleAttribute('data-pannable', width > panel.width + 1 || height > panel.height + 1);
        panel.stage.toggleAttribute('data-dragging', !!panel.pointer);
      }
      const ready = !!active.fitWidth;
      if (wipeButton) {
        wipeButton.disabled = !panels.every(panel => panel.fitWidth > 0);
        wipeButton.setAttribute('aria-pressed', String(wipe));
        holdButton.disabled = wipe || wipeButton.disabled;
      }
      toggle.disabled = wipe;
      toggle.setAttribute('aria-pressed', String(wipe || linked));
      zoomValue.textContent = active.scale === 1 ? '适应' : `${Math.round(active.scale * 100)}%`;
      zoomOut.disabled = !ready || active.scale <= 1;
      zoomIn.disabled = !ready || active.scale >= maxZoom;
      reset.disabled = !ready || active.scale === 1;
    }

    function schedulePaint() {
      if (!frame) frame = requestAnimationFrame(paint);
    }

    function measure(panel) {
      endHold();
      const { stage, image } = panel;
      panel.width = stage.clientWidth;
      panel.height = stage.clientHeight;
      if (!image.naturalWidth || !panel.width || !panel.height) return;
      const margin = 12;
      const baseline = Math.min(Math.max(1, panel.width - margin) / image.naturalWidth,
        Math.max(1, panel.height - margin) / image.naturalHeight);
      panel.fitWidth = image.naturalWidth * baseline;
      panel.fitHeight = image.naturalHeight * baseline;
      image.style.width = `${panel.fitWidth}px`;
      image.style.height = `${panel.fitHeight}px`;
      image.style.left = `${(panel.width - panel.fitWidth) / 2}px`;
      image.style.top = `${(panel.height - panel.fitHeight) / 2}px`;
      constrain(panel);
      schedulePaint();
    }

    function position(panel, scale, x, y) {
      active = panel;
      panel.scale = scale;
      panel.x = x;
      panel.y = y;
      constrain(panel);
      if (wipe || linked) {
        for (const peer of panels) {
          if (peer === panel) continue;
          peer.scale = panel.scale;
          peer.x = panel.x;
          peer.y = panel.y;
          constrain(peer);
        }
      }
      schedulePaint();
    }

    function zoom(panel, nextScale, pointX = 0, pointY = 0) {
      if (!panel.fitWidth) return;
      const next = clamp(nextScale, 1, maxZoom);
      if (next === 1) {
        position(panel, 1, 0, 0);
        return;
      }
      const difference = 1 / next - 1 / panel.scale;
      position(panel, next, panel.x + pointX / panel.fitWidth * difference,
        panel.y + pointY / panel.fitHeight * difference);
    }

    // Bridge the wait for a large original with a loaded thumbnail of *that*
    // candidate only. A zoomed or wiped pair requires exact geometry.
    function bridgeLoad(panel) {
      if (wipe || panel.scale !== 1) return;
      const thumb = element.querySelector('.comparison-tile[aria-current] img');
      if (!thumb?.naturalWidth || thumb.getAttribute('src') !== panel.item.thumbnail) return;
      const preview = thumb.cloneNode();
      preview.className = 'comparison-loading-preview';
      panel.stage.prepend(preview);
      const remove = () => preview.remove();
      const signal = panel.loading.signal;
      signal.addEventListener('abort', remove, { once: true });
      panel.image.addEventListener('load', remove, { signal, once: true });
      panel.image.addEventListener('error', remove, { signal, once: true });
    }

    function startLoad(panel) {
      panel.loading?.abort();
      panel.loading = new AbortController();
      loadImage(panel, panel.loading.signal, measure);
    }

    if (fromStash) {
      const tools = node('div', 'comparison-queue');
      const prev = tool('上一张候选图', 'm15 5-7 7 7 7');
      const next = tool('下一张候选图', 'm9 5 7 7-7 7');
      const swap = tool('将候选图固定在左侧', 'M4 8h16l-4-4M20 16H4l4 4');
      const selectTile = queue.length > 2 ? candidateRail(element, queue, choose, signal) : null;
      const counter = node('span', 'comparison-count');
      counter.setAttribute('aria-live', 'polite');
      if (queue.length > 2) tools.append(prev, counter, next);
      tools.append(swap);
      toolbar.prepend(tools);
      const pinned = node('span', 'comparison-pinned', '固定');
      const colorValue = node('span', 'comparison-color-value');
      colorValue.setAttribute('role', 'status');
      let colorTask = 0;

      function describePair() {
        colorTask++;
        countAndName();
        selectTile?.(reference, candidate);
        panels[0].caption.prepend(pinned);
        colorValue.textContent = '';
        panels[1].caption.append(colorValue);
      }
      function countAndName() {
        const number = candidate < reference ? candidate + 1 : candidate;
        counter.textContent = number + ' / ' + (queue.length - 1);
        counter.setAttribute('aria-label', '候选 ' + number + '，' + items[1].name);
        panels.forEach((panel, i) => {
          const item = items[i];
          panel.name.title = panel.name.textContent = item.name || '未命名图片';
          panel.source.title = panel.source.textContent = item.libraryName || '';
          panel.stage.setAttribute('aria-label', (i ? '候选图，' : '固定参照，') + panel.name.title);
          if (panel.paletteFor === item) return;
          panel.paletteFor = item;
          panel.caption.querySelector('.comparison-colors')?.remove();
          clearTimeout(panel.sampleTimer);
          // Skip intermediate images during fast keyboard navigation.
          panel.sampleTimer = setTimeout(() => renderColors(panel, item, panel.sampleTimer), 110);
        });
      }

      async function renderColors(panel, item, ticket) {
        if (!readColors || !copyColor || signal.aborted) return;
        let colors;
        try { colors = await readColors(item.asset); } catch { return; }
        if (!Array.isArray(colors) || signal.aborted || panel.item !== item || panel.sampleTimer !== ticket) return;
        const row = node('div', 'comparison-colors');
        for (const color of colors.filter(hex => /^#[a-f0-9]{6}$/i.test(hex)).slice(0, 5)) {
          const swatch = button('', '复制 ' + color);
          swatch.title = color;
          swatch.style.backgroundColor = color;
          swatch.onclick = async () => {
            const task = ++colorTask;
            colorValue.textContent = color;
            const result = await copyColor(color).catch(() => null);
            if (task === colorTask && !signal.aborted) colorValue.textContent = (result?.ok ? '✓ ' : '') + color;
          };
          row.append(swatch);
        }
        if (row.childElementCount) panel.caption.prepend(row);
      }

      function advance(direction) {
        if (queue.length <= 2 || panels.some(panel => panel.pointer)) return;
        let target = candidate;
        do {
          target = (target + direction + queue.length) % queue.length;
        } while (target === reference);
        choose(target);
      }
      function choose(index) {
        if (index === candidate || index === reference || panels.some(panel => panel.pointer)) return;
        endHold();
        const direction = index > candidate ? 1 : -1;
        candidate = index;
        const panel = panels[1];
        panel.item = items[1] = queue[candidate];
        panel.loading.abort();
        // A fresh node prevents late events from a cancelled request changing the next image.
        const fresh = newImage();
        panel.image.replaceWith(fresh);
        panel.image.removeAttribute('src');
        panel.image = fresh;
        panel.fitWidth = panel.fitHeight = 0;
        panel.message.hidden = false;
        panel.message.textContent = '正在载入图片…';
        if (linked || wipe) {
          const left = panels[0];
          Object.assign(panel, { scale: left.scale, x: left.x, y: left.y });
        } else Object.assign(panel, { scale: 1, x: 0, y: 0 });
        describePair();
        startLoad(panel);
        bridgeLoad(panel);
        // Signal the direction on the caption, never skew a zoomed photograph.
        window.jcInteractions?.advanceCandidate?.(panel.name, counter, direction);
        schedulePaint();
      }

      prev.onclick = () => advance(-1);
      next.onclick = () => advance(1);
      swap.onclick = () => {
        if (panels.some(panel => panel.pointer)) return;
        endHold();
        [reference, candidate] = [candidate, reference];
        panels.reverse();
        items.reverse();
        strip.prepend(panels[0].figure);
        describePair();
        window.jcInteractions?.advanceCandidate?.(panels[0].name, pinned, 1);
        window.jcInteractions?.advanceCandidate?.(panels[1].name, counter, -1);
        schedulePaint();
      };
      element.addEventListener('keydown', event => {
        if (queue.length < 3 || !['ArrowLeft', 'ArrowRight'].includes(event.key) ||
            event.target.closest('[role="slider"]') || event.isComposing || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey || panels.some(p => p.stage === event.target && p.scale > 1)) return;
        event.preventDefault();
        event.stopPropagation();
        advance(event.key === 'ArrowLeft' ? -1 : 1);
      }, {signal, capture: true});
      describePair();
      element.classList.add('comparison-from-stash');
    }

    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const panel = panels.find(candidate => candidate.stage === entry.target);
        measure(panel);
      }
    });

    for (const panel of panels) {
      const { stage } = panel;
      const activate = () => { active = panel; schedulePaint(); };
      const releasePointer = () => { panel.pointer = null; schedulePaint(); };
      observer.observe(stage);
      startLoad(panel);
      stage.addEventListener('focus', activate, { signal });
      stage.addEventListener('wheel', event => {
        if (!panel.fitWidth) return;
        event.preventDefault();
        const rect = stage.getBoundingClientRect();
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? panel.height : 1);
        zoom(panel, panel.scale * Math.exp(-delta * 0.0022),
          event.clientX - rect.left - panel.width / 2, event.clientY - rect.top - panel.height / 2);
      }, { signal, passive: false });
      stage.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        activate();
        if (!stage.hasAttribute('data-pannable')) return;
        panel.pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: panel.x, y: panel.y };
        stage.setPointerCapture(event.pointerId);
        stage.focus({ preventScroll: true });
      }, { signal });
      stage.addEventListener('pointermove', event => {
        const start = panel.pointer;
        if (!start || start.id !== event.pointerId) return;
        const x = start.x + (event.clientX - start.startX) / (panel.fitWidth * panel.scale);
        const y = start.y + (event.clientY - start.startY) / (panel.fitHeight * panel.scale);
        position(panel, panel.scale, x, y);
      }, { signal });
      stage.addEventListener('lostpointercapture', releasePointer, { signal });
      stage.addEventListener('keydown', event => {
        if (!panel.fitWidth || event.ctrlKey || event.metaKey || event.altKey) return;
        const keys = ['+', '=', '-', '0', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        if (event.key === '0') zoom(panel, 1);
        else if (event.key === '+' || event.key === '=') zoom(panel, panel.scale * 1.25);
        else if (event.key === '-') zoom(panel, panel.scale / 1.25);
        else {
          const moves = { ArrowLeft: [36, 0], ArrowRight: [-36, 0], ArrowUp: [0, 36], ArrowDown: [0, -36] };
          const [dx, dy] = moves[event.key];
          position(panel, panel.scale, panel.x + dx / (panel.fitWidth * panel.scale),
            panel.y + dy / (panel.fitHeight * panel.scale));
        }
      }, { signal });
    }

    if (wipeButton) {
      const wipeLayer = node('div', 'comparison-wipe-layer');
      const divider = node('div', 'comparison-wipe-divider');
      divider.tabIndex = 0;
      divider.setAttribute('role', 'slider');
      divider.setAttribute('aria-label', '两张图片的分割位置');
      divider.setAttribute('aria-valuemin', '0');
      divider.setAttribute('aria-valuemax', '100');
      wipeLayer.hidden = true;
      wipeLayer.append(divider);
      strip.append(wipeLayer);
      let cut = 50;
      let dividerPointer;

      function setCut(value) {
        cut = clamp(Math.round(value), 0, 100);
        strip.style.setProperty('--comparison-cut', `${cut}%`);
        divider.setAttribute('aria-valuenow', String(cut));
        divider.setAttribute('aria-valuetext', `左图 ${cut}%，右图 ${100 - cut}%`);
      }

      let motions = [];
      const stopWipe = () => {
        for (const motion of motions) motion.cancel();
        motions = [];
      };
      const reduce = matchMedia('(prefers-reduced-motion: reduce)');
      reduce.addEventListener('change',stopWipe,{signal});
      strip.addEventListener('pointerdown',stopWipe,{capture:true,signal});
      strip.addEventListener('wheel',stopWipe,{passive:true,capture:true,signal});
      signal.addEventListener('abort',stopWipe,{once:true});
      wipeButton.addEventListener('click', () => {
        endHold();
        const first = !reduce.matches && panels.map(panel=>panel.image.getBoundingClientRect());
        stopWipe();
        wipe = !wipe;
        holdButton.disabled = wipe;
        strip.toggleAttribute('data-wipe', wipe);
        wipeLayer.hidden = !wipe;
        if (wipe) {
          setCut(cut);
          position(active, active.scale, active.x, active.y);
        }
        if (!first) return schedulePaint();
        panels.forEach(measure);
        cancelAnimationFrame(frame);
        paint();
        const timing = {duration:205,easing:'cubic-bezier(.21,.75,.24,1)'};
        panels.forEach(({image},i)=>{
          const a = first[i], b = image.getBoundingClientRect();
          if (!a.width || !b.width) return;
          const x = a.left-b.left+(a.width-b.width)/2;
          const y = a.top-b.top+(a.height-b.height)/2;
          const transform = getComputedStyle(image).transform;
          motions.push(image.animate([
            {transform:'translate('+x+'px,'+y+'px) '+transform+' scale('+(a.width/b.width)+')'},
            {transform}
          ],timing));
        });
        if (wipe) motions.push(wipeLayer.animate([{opacity:0},{opacity:1}],timing));
        else {
          // The real divider is hidden immediately and no longer accepts keys.
          const mark = node('div','comparison-wipe-divider');
          mark.setAttribute('aria-hidden','true');
          mark.inert = true;
          mark.style.cssText = 'pointer-events:none;z-index:2;bottom:auto;height:'+panels[0].stage.clientHeight+'px';
          strip.append(mark);
          const fade = mark.animate([{opacity:1},{opacity:0}],{...timing,duration:135});
          motions.push(fade);
          void fade.finished.then(()=>mark.remove(),()=>mark.remove());
        }
      }, { signal });
      divider.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        dividerPointer = event.pointerId;
        divider.setPointerCapture(event.pointerId);
        divider.focus({ preventScroll: true });
        event.preventDefault();
      }, { signal });
      window.addEventListener('pointermove', event => {
        if (!wipe || event.pointerId !== dividerPointer) return;
        const rect = wipeLayer.getBoundingClientRect();
        if (rect.width) setCut((event.clientX - rect.left) * 100 / rect.width);
      }, { signal });
      const endDrag = event => {
        if (event.pointerId === dividerPointer) dividerPointer = undefined;
      };
      window.addEventListener('pointerup', endDrag, { signal });
      window.addEventListener('pointercancel', endDrag, { signal });
      divider.addEventListener('lostpointercapture', endDrag, { signal });
      divider.addEventListener('keydown', event => {
        const values = { ArrowLeft: cut - 2, ArrowRight: cut + 2, ArrowDown: cut - 2, ArrowUp: cut + 2,
          PageDown: cut - 10, PageUp: cut + 10, Home: 0, End: 100 };
        if (!Object.hasOwn(values, event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        setCut(values[event.key]);
      }, { signal });
    }
    toggle.addEventListener('click', () => {
      linked = !linked;
      position(active, active.scale, active.x, active.y);
    }, { signal });
    zoomIn.addEventListener('click', () => zoom(active, active.scale * 1.25), { signal });
    zoomOut.addEventListener('click', () => zoom(active, active.scale / 1.25), { signal });
    reset.addEventListener('click', () => zoom(active, 1), { signal });
    paint();

    return {
      element,
      dispose() {
        controller.abort();
        observer.disconnect();
        cancelAnimationFrame(frame);
        for (const panel of panels) {
          clearTimeout(panel.sampleTimer);
          panel.loading.abort();
          panel.image.removeAttribute('src');
        }
        element.remove();
      },
    };
  };
})();
