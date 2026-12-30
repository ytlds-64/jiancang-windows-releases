'use strict';

(() => {
  const gap = 7;
  const captionHeight = 43;
  const listRowHeight = 54;
  const motionDuration = 245;

  const bound = (value, min, max) => Math.min(max, Math.max(min, value));
  const validRatio = value => Number.isFinite(value) && value > 0;

  function firstRowAt(lane, y) {
    let start = 0;
    let end = lane.length;
    while (start < end) {
      const middle = (start + end) >>> 1;
      if (lane[middle].bottom < y) start = middle + 1;
      else end = middle;
    }
    return start;
  }

  function sameMedia(item, source) {
    return item.mediaRevision === source.mediaRevision && item.byteCount === source.byteCount &&
      item.sourceAssetId === source.sourceAssetId && item.kind === source.kind;
  }

  function columnCount(width, tileSize, gap) {
    return Math.max(1, Math.floor((width + gap) / (tileSize + gap)));
  }

  function layoutCatalog(assets, width, preferences, knownRatios, resume) {
    const gap = bound(preferences.gap ?? 7, 2, 20);
    const tiles = resume?.layout.tiles ?? new Map();
    const lanes = resume?.layout.lanes ?? [];
    const rows = [];
    const labelHeight = preferences.captions ? (preferences.compact ? 24 : captionHeight) : 0;
    let height = 0;

    function ratioOf(asset) {
      const known = asset.width > 0 && asset.height > 0;
      const entry = known ? null : knownRatios.get(asset.id);
      const measured = known ? asset.width / asset.height : entry && sameMedia(asset, entry) ? entry.ratio : undefined;
      return bound(validRatio(measured) ? measured : 4 / 3, 0.21, 5.5);
    }

    function place(lane, asset, index, x, y, tileWidth, imageHeight) {
      const tile = { asset, index, x, y, width: tileWidth, imageHeight, bottom: y + imageHeight + labelHeight };
      lane.push(tile);
      tiles.set(asset.id, tile);
      height = Math.max(height, tile.bottom);
      return tile;
    }

    if (preferences.layout === 'list') {
      const rows = assets.map((asset, index) => {
        const y = index * listRowHeight;
        const tile = { asset, index, x: 0, y, width, imageHeight: listRowHeight, bottom: y + listRowHeight };
        tiles.set(asset.id, tile);
        return tile;
      });
      return { tiles, lanes: [rows], height: rows.length * listRowHeight, isList: true };
    }

    if (preferences.layout === 'rows') {
      const lane = [];
      lanes.push(lane);
      let first = 0;
      let ratios = [];
      let sum = 0;
      let y = 0;

      function placeRow(fill) {
        const available = width - gap * (ratios.length - 1);
        const fitted = available / sum;
        const imageHeight = fill ? fitted : Math.min(fitted, preferences.tileSize);
        let x = 0;
        const row = ratios.map((ratio, offset) => {
          const index = first + offset;
          const tileWidth = imageHeight * ratio;
          const tile = place(lane, assets[index], index, x, y, tileWidth, imageHeight);
          tile.row = rows.length;
          x += tileWidth + gap;
          return tile;
        });
        rows.push(row);
        y += imageHeight + labelHeight + gap;
        first += ratios.length;
        ratios = [];
        sum = 0;
      }

      for (const asset of assets) {
        const ratio = ratioOf(asset);
        ratios.push(ratio);
        sum += ratio;
        if (sum * preferences.tileSize + gap * (ratios.length - 1) >= width) placeRow(true);
      }
      if (ratios.length) placeRow(false);
    } else {
      const columns = columnCount(width, preferences.tileSize, gap);
      const tileWidth = (width - gap * (columns - 1)) / columns;
      const nextTops = Array(columns).fill(0);
      // A late ratio only affects the suffix starting at that tile. Preserve
      // the earlier lane positions and tile identities, even on a deep scroll.
      const start = resume?.from ?? 0;
      for (let i = 0; i < columns; i++) {
        if (!resume) { lanes.push([]); continue; }
        const lane = lanes[i];
        let lo = 0, hi = lane.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (lane[mid].index < start) lo = mid + 1;
          else hi = mid;
        }
        lane.length = lo;
        if (lo) {
          const last = lane[lo - 1];
          nextTops[i] = last.bottom + gap;
          height = Math.max(height, last.bottom);
        }
      }
      for (let index = start; index < assets.length; index += 1) {
        const asset = assets[index];
        let minimum = nextTops[0];
        for (let i = 1; i < columns; i++) if (nextTops[i] < minimum) minimum = nextTops[i];
        let column = 0;
        while (column < columns - 1 && nextTops[column] > minimum + 1) column++;
        // Fit exceptionally tall thumbnails into a usable card. The image
        // still retains its complete composition via object-fit: contain.
        const imageHeight = preferences.layout === 'grid' ? tileWidth : Math.min(tileWidth / ratioOf(asset), Math.max(440, tileWidth * 2.65));
        const lane = lanes[column];
        const tile = place(lane, asset, index, column * (tileWidth + gap), nextTops[column], tileWidth, imageHeight);
        tile.column = column;
        tile.columnOffset = lane.length - 1;
        nextTops[column] = tile.bottom + gap;
      }
    }
    return { tiles, lanes, rows, height, isList: false };
  }

  function inRange(lanes, firstY, lastY) {
    const tiles = [];
    for (const lane of lanes) {
      for (let index = firstRowAt(lane, firstY); index < lane.length && lane[index].y <= lastY; index += 1) {
        tiles.push(lane[index]);
      }
    }
    return tiles;
  }

  window.createContinuousGallery = function createContinuousGallery({ gallery, scroller, listHeader, makeCard, cardKey, updateCard,
    setCardVisible, disposeCard }) {
    let assets = [];
    let options = { layout: 'masonry', tileSize: 170, captions: true, selectedId: null };
    let layout = layoutCatalog([], 1, options, new Map());
    // Keep just one prior geometry for a tab or panel round trip. Exact
    // identity checks prevent stale labels, ordering and source revisions.
    let currentGeometry, previousGeometry, currentKey;
    let firstRatioChange = Infinity;
    function layoutKey(prefs) {
      // In a column layout the slider sets a minimum. Moving it within
      // one column count does not change a single tile. Justified rows
      // instead use the exact slider value for the final row.
      const gap = bound(prefs.gap ?? 7, 2, 20);
      const size = prefs.layout === 'masonry' || prefs.layout === 'grid'
        ? columnCount(width, prefs.tileSize, gap) : prefs.tileSize;
      return [width, prefs.layout, size, gap, prefs.captions, prefs.compact].join('/');
    }

    function resolveLayout() {
      const key = layoutKey(options);
      currentKey = key;
      const cached = previousGeometry;
      const resume = firstRatioChange < assets.length && currentGeometry?.items === assets &&
        currentGeometry.key === key && options.layout === 'masonry'
        ? { layout:currentGeometry.layout, from:firstRatioChange } : null;
      previousGeometry = Number.isFinite(firstRatioChange) ? null : currentGeometry;
      firstRatioChange = Infinity;
      const match = cached && key === cached.key && assets.length === cached.items.length &&
        (assets === cached.items || assets.every((item, index) => item === cached.items[index]));
      const next = match ? cached.layout : layoutCatalog(assets, width, options, ratios, resume);
      currentGeometry = assets.length >= 512 && assets.length <= 100_000
        ? { key, items: assets, layout: next } : null;
      return next;
    }
    let width = 0;
    let frame = 0;
    let dirtyLayout = false;
    let pendingLayout = false;
    let pendingAnimation = false;
    let pendingViewportPreservation = false;
    let mediaLayoutTimer, relayoutTimer;
    function cancelPendingLayout() {
      clearTimeout(relayoutTimer);
      relayoutTimer = undefined;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      pendingLayout = pendingAnimation = pendingViewportPreservation = false;
    }
    const ratios = new Map();
    const cards = new Map();
    // Size scrubbing frequently needs the same edge thumbnails again a frame
    // later. Keep only a small detached image buffer for the current projection.
    const spareImages = new Map();
    let spareTimer;
    function clearSpareImages() {
      clearTimeout(spareTimer);
      for (const {element} of spareImages.values()) removeCard(element);
      spareImages.clear();
    }
    const departing = new Map();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    // The renderer preserves its own viewport anchor during size changes.
    scroller.style.overflowAnchor = 'none';
    function cancelCardMotion() {
      for (const card of cards.values()) {
        if (!card.motion) continue;
        card.motion.cancel();
        card.motion = null;
      }
    }
    reducedMotion.addEventListener?.('change', () => {
      if (!reducedMotion.matches) return;
      cancelCardMotion();
      for (const element of departing.keys()) removeCard(element);
      departing.clear();
    });
    scroller.style.setProperty('--asset-list-row-height', `${listRowHeight}px`);

    function viewport() {
      const scrollerBox = scroller.getBoundingClientRect();
      const scrollerTop = scrollerBox.top + scroller.clientTop;
      const {top:galleryTop, left:galleryLeft} = gallery.getBoundingClientRect();
      const contentTop = listHeader && !listHeader.hidden ? Math.max(scrollerTop, listHeader.getBoundingClientRect().bottom) : scrollerTop;
      const {clientHeight, scrollTop} = scroller;
      return { top: contentTop - galleryTop, bottom: scrollerTop + clientHeight - galleryTop,
        contentTop, galleryTop, galleryLeft, clientHeight, scrollTop };
    }

    function placeCard(card, tile) {
      const {element, tile: old} = card;
      if (old?.x !== tile.x) element.style.left = `${tile.x}px`;
      if (old?.y !== tile.y) element.style.top = `${tile.y}px`;
      if (old?.width !== tile.width) element.style.width = `${tile.width}px`;
      // Keep geometry on the card. Updating the inline style of the
      // animated frame itself makes WebView recascade its animation.
      if (old?.imageHeight !== tile.imageHeight) element.style.setProperty('--picture-height', `${tile.imageHeight}px`);
    }

    function refreshVisibility(current = viewport()) {
      if (!setCardVisible) return;
      const visible = !scroller.inert && !document.hidden && current.bottom > current.top;
      for (const { element, tile } of cards.values()) {
        setCardVisible(element, visible && tile.y < current.bottom && tile.y + tile.imageHeight > current.top);
      }
    }

    function removeCard(element) {
      disposeCard?.(element);
      element.remove();
    }

    function stackFrame(box, cover) {
      const dx = cover.left - box.left + (cover.width - box.width) / 2;
      const dy = cover.top - box.top + (cover.height - box.height) / 2;
      const scale = 0.8 * Math.min(1, cover.width / box.width, cover.height / box.height);
      return { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(${scale})` };
    }

    function exit(element, id, folded, opacity = 1) {
      setCardVisible?.(element, false);
      element.inert = true;
      element.tabIndex = -1;
      delete element.dataset.assetId;
      element.setAttribute('aria-hidden', 'true');
      element.classList.add('asset-card-departing');
      element.style.zIndex = '1';
      element.style.pointerEvents = 'none';
      departing.set(element, id);
      const animation = element.animate([
        { opacity, transform: 'none' },
        folded || { opacity: 0, transform: 'scale(.94)' },
      ], { duration: folded ? motionDuration : 145, easing: folded ? 'cubic-bezier(.22,.78,.26,1)' : 'ease-in', fill: 'forwards' });
      const cleanup = () => {
        if (departing.delete(element)) removeCard(element);
      };
      animation.onfinish = cleanup;
      animation.oncancel = cleanup;
    }

    let lastScrollTop;
    function updateViewport(previousBoxes = null, replacing = false, switchingMode = false, stackCovers, scrollOnly = false, panelTiming, geometryOnly = false, measured) {
      const reuseCards = geometryOnly && !switchingMode && !layout.isList;
      if (!reuseCards && !scrollOnly && spareImages.size) clearSpareImages();
      const current = measured || viewport();
      const margin = bound(current.clientHeight * 0.65, 280, 820);
      const delta = scrollOnly && Number.isFinite(lastScrollTop) ? current.top - lastScrollTop : 0;
      lastScrollTop = current.top;
      // Shift, rather than enlarge, the prefetch window during a fast fling.
      const offset = bound(delta, -margin * .45, margin * .45);
      const required = inRange(layout.lanes, current.top - margin + offset, current.bottom + margin + offset);
      const focusedID = document.activeElement?.dataset?.assetId;
      const focusedTile = layout.tiles.get(focusedID);
      if (focusedTile && !required.includes(focusedTile)) required.push(focusedTile);
      // Most small scroll deltas stay inside the same overscan band. On a
      // scroll-only frame keep the nodes, focus and animations untouched,
      // but still notify poster loading when a card crosses the viewport.
      if (scrollOnly && required.length === cards.size && required.every(tile => cards.get(tile.asset.id)?.tile === tile)) {
        refreshVisibility(current);
        return;
      }
      required.sort((a, b) => a.index - b.index);
      const keep = new Set(required.map(tile => tile.asset.id));
      const origin = previousBoxes && stackCovers?.size ? { left:current.galleryLeft, top:current.galleryTop } : null;

      // Sample the in-flight card before removing it. Undo also works when
      // switching back to a previous collection before its fade has finished.
      if (previousBoxes && departing.size) {
        for (const [element, id] of departing) {
          if (!keep.has(id)) continue;
          const rect = element.getBoundingClientRect();
          previousBoxes.set(id, { left:rect.left, top:rect.top, width:rect.width,
            height:rect.height, opacity:Number(getComputedStyle(element).opacity) });
          departing.delete(element);
          removeCard(element);
        }
      }

      for (const [id, card] of cards) {
        if (keep.has(id)) continue;
        cards.delete(id);
        if (previousBoxes?.has(id) && !layout.tiles.has(id)) {
          const cover = origin && layout.tiles.get(stackCovers.get(id));
          let folded;
          if (cover && cover.bottom >= current.top && cover.y <= current.bottom) {
            const box = previousBoxes.get(id);
            // The retained scroll anchor may have moved the whole gallery.
            card.element.style.left = `${box.left - origin.left}px`;
            card.element.style.top = `${box.top - origin.top}px`;
            folded = stackFrame(box, { left: origin.left + cover.x, top: origin.top + cover.y,
              width: cover.width, height: cover.bottom - cover.y });
          }
          exit(card.element, id, folded, previousBoxes.get(id).opacity);
        } else if (reuseCards && card.asset.kind === 'image' && spareImages.size < 48 && !card.element.matches?.('.asset-drag-source')) {
          setCardVisible?.(card.element, false);
          card.element.remove();
          spareImages.set(id, card);
        } else removeCard(card.element);
      }
      if (reuseCards && spareImages.size) {
        clearTimeout(spareTimer);
        spareTimer = setTimeout(clearSpareImages, 380);
      }

      // Walk in catalog order so tab traversal follows the actual list.
      // Keep live nodes in place when scrolling; moving them loses focus.
      let insertionPoint = gallery.firstElementChild;
      for (const tile of required) {
        while (departing.has(insertionPoint)) insertionPoint = insertionPoint.nextElementSibling;
        const id = tile.asset.id;
        let card = cards.get(id);
        if (!card && spareImages.has(id)) {
          card = spareImages.get(id);
          spareImages.delete(id);
          cards.set(id, card);
        }
        const key = (scrollOnly || reuseCards) && card?.asset === tile.asset ? card.key : cardKey(tile.asset, layout.isList);
        if (card && (card.isList !== layout.isList || card.key !== key)) {
          if (card.element === insertionPoint) insertionPoint = insertionPoint.nextElementSibling;
          removeCard(card.element);
          cards.delete(id);
          card = null;
        }
        if (!card) {
          const element = makeCard(tile.asset, layout.isList);
          card = { key, asset: tile.asset, element, motion: null, isList: layout.isList,
            image: layout.isList ? null : element.querySelector?.('.asset-frame') };
          cards.set(id, card);
        } else if (card.asset !== tile.asset || (!scrollOnly && !reuseCards)) {
          updateCard(card.element, tile.asset, card.asset);
          card.asset = tile.asset;
        }
        const { element } = card;
        if (!tile.asset.importing) {
          const pressed = String(options.batchIds ? options.batchIds.has(id) : id === options.selectedId);
          if (element.getAttribute('aria-pressed') !== pressed) element.setAttribute('aria-pressed', pressed);
        }
        if (card.tile !== tile) placeCard(card, tile);
        card.tile = tile;
        if (element !== insertionPoint) gallery.insertBefore(element, insertionPoint);
        insertionPoint = element.nextElementSibling;
      }
      refreshVisibility(current);

      if (focusedID && document.activeElement?.dataset?.assetId !== focusedID) {
        cards.get(focusedID)?.element.focus({ preventScroll: true });
      }
      if (!previousBoxes) return;
      // During a reflow only thumbnails with both endpoints on screen
      // participate. A newly visible row has no previous position to move from.
      const visible = required.filter(tile => tile.y + tile.imageHeight > current.top && tile.y < current.bottom &&
        (replacing || previousBoxes.has(tile.asset.id)));
      // All final layouts are committed above. Measure in a single pass
      // before starting motion, including cards resized by the slider.
      const finalBoxes = visible.map(tile => {
        const id = tile.asset.id;
        const card = cards.get(id);
        // Image frames in the grid fill the tile width and start at
        // its origin. We already know their destination, so the slider
        // needs no synchronous layout read after the writes above.
        if (reuseCards && card.image && previousBoxes.get(id)?.image) {
          const to = {left:current.galleryLeft + tile.x, top:current.galleryTop + tile.y,
            width:tile.width, height:tile.imageHeight};
          return { id, box:to, image:card.image, to };
        }
        const image = previousBoxes.get(id)?.image && card.element.querySelector('.asset-frame');
        return { id, box: card.element.getBoundingClientRect(), image, to:image?.getBoundingClientRect() };
      });
      for (const [i, { id, box, image, to }] of finalBoxes.entries()) {
        if (!box.width || !box.height) continue;
        const card = cards.get(id);
        const previous = previousBoxes.get(id);
        if (previous?.image?.width && to?.width && to.height) {
          const from = previous.image;
          const x = from.left - to.left + (from.width - to.width) / 2;
          const y = from.top - to.top + (from.height - to.height) / 2;
          // Uniform zoom preserves the picture's proportions. Never stretch
          // captions, ratings or the columns of the destination list.
          const scale = bound(Math.min(from.width / to.width, from.height / to.height), .18, 4);
          if (Math.abs(x) + Math.abs(y) < .7 && Math.abs(scale-1) < .004) continue;
          card.motion = image.animate([
            {transform: `translate(${x}px, ${y}px) scale(${scale})`},
            {transform: 'none'}
          ], {duration: 330, easing: 'cubic-bezier(.23,.78,.23,1)'});
          continue;
        }
        if (!previous || switchingMode) {
          if (replacing || switchingMode) {
            card.motion?.cancel();
            const cover = origin && previousBoxes.get(stackCovers.get(id));
            const shift = switchingMode && previous
              ? bound(previous.top - box.top, -22, 22) : 8;
            // Keep the whole viewport moving as a group, with a short ripple
            // only when entering a new result set, never while scrolling.
            const enter = { opacity:previous ? .62 : .18,
              transform:'translateY(' + shift + 'px) scale(.978)' };
            const timing = cover ? {duration:motionDuration,easing:'cubic-bezier(.22,.78,.26,1)'}
              : panelTiming || {duration:175,delay:Math.min(i,8)*5,easing:'cubic-bezier(.18,.66,.24,1)'};
            card.motion = card.element.animate([cover ? stackFrame(box, cover) : enter,
              { opacity:1, transform:'none' }], { ...timing, fill:'backwards' });
          }
          continue;
        }
        // The prior motion was canceled after taking the current frame,
        // allowing rapid slider input to continue smoothly from that frame.
        const dx = previous.left - box.left;
        const dy = previous.top - box.top;
        if ((previous.opacity ?? 1) === 1 && Math.abs(dx) < 0.65 && Math.abs(dy) < 0.65 &&
            Math.abs(previous.width - box.width) < 0.65 && Math.abs(previous.height - box.height) < 0.65) continue;
        card.motion = card.element.animate([
          {
            transformOrigin: 'top left', opacity: previous.opacity ?? 1,
            transform: `translate(${dx}px, ${dy}px) scale(${previous.width / box.width}, ${previous.height / box.height})`,
          },
          { transformOrigin: 'top left', opacity:1, transform: 'none' },
        ], panelTiming || { duration: motionDuration, easing: 'cubic-bezier(.22,.78,.26,1)' });
      }
    }

    function recalculate({ animate = false, replacing = false, preserveViewport = false, resizePanels, stackCovers, panelTiming, stackAnchor } = {}) {
      if (!replacing && !resizePanels && !dirtyLayout && !Number.isFinite(firstRatioChange)
        && currentKey === layoutKey(options) && width === gallery.clientWidth) {
        updateViewport(null, false, false, undefined, true);
        return;
      }
      const previous = viewport();
      const changingLayout = !replacing && !resizePanels && scroller.dataset.layout &&
        currentKey !== layoutKey(options);
      // Coalesce changes at the frame boundary. Even when a switch was
      // interrupted, the next one starts from its actual painted position.
      // A single slow frame must not disable movement for the next 300ms.
      const useMotion = animate && !reducedMotion.matches && !scroller.inert && previous.clientHeight > 0 &&
        getComputedStyle(scroller).visibility === 'visible';
      const boxes = useMotion ? new Map() : null;
      if (boxes) {
        for (const [id, card] of cards) {
          if (card.tile.y + (changingLayout ? card.tile.imageHeight : card.tile.bottom - card.tile.y) > previous.top && card.tile.y < previous.bottom) {
            if (changingLayout && card.image && options.layout !== 'list') {
              // Sample only the visual surface in flight, before cancelling
              // its animation. Other transitions still need the entire card.
              const image = card.image.getBoundingClientRect();
              if (image.width && image.height && image.bottom > previous.contentTop &&
                  image.top < previous.contentTop + previous.bottom - previous.top) boxes.set(id, {image});
              continue;
            }
            const box = card.element.getBoundingClientRect();
            if (box.width > 0 && box.height > 0) {
              const opacity = card.motion?.playState === 'running' ?
                Number(getComputedStyle(card.element).opacity) : 1;
              // Only sample the image itself during explicit view switches. This
              // captures the current frame even when the last switch is unfinished.
              const image = changingLayout ? card.element.querySelector?.('.asset-frame')?.getBoundingClientRect() : null;
              if (image && (image.bottom <= previous.contentTop ||
                  image.top >= previous.contentTop + previous.bottom - previous.top)) continue;
              boxes.set(id, {left:box.left, top:box.top, width:box.width, height:box.height, opacity, image});
            }
          }
        }
      }
      // Capture the old screen coordinates before the left edge or the available
      // width changes. Commit the grid once and interpolate only visible cards.
      resizePanels?.();
      const nextWidth = gallery.clientWidth;
      if (nextWidth < 1) {
        dirtyLayout = true;
        return;
      }
      // A size scrub keeps the scroller and grid origins fixed. Panel changes,
      // mode switches, stack folds and stale widths still need a fresh measure.
      const sizeOnly = changingLayout && nextWidth === width && !layout.isList && !stackAnchor &&
        !stackCovers && !dirtyLayout && scroller.dataset.layout === options.layout;
      const oldHeight = layout.height;
      const visibleImage = tile => tile && tile.y < previous.bottom && tile.y + tile.imageHeight > previous.top;
      let tracked = !replacing && layout.tiles.get(options.selectedId);
      if (!visibleImage(tracked)) {
        // Check the live hover state at commit, never a pointer saved before
        // scrolling. A visible selection always takes precedence.
        const hovered = sizeOnly && gallery.querySelector?.('.asset-card[data-asset-id]:hover');
        const tile = hovered && layout.tiles.get(hovered.dataset.assetId);
        tracked = tile && !tile.asset.importing && visibleImage(tile) ? tile : null;
      }
      const canAnchor = (!replacing || preserveViewport) && (previous.scrollTop > 16 || tracked);
      const anchors = tracked && !stackAnchor ? [tracked] : canAnchor ? inRange(layout.lanes, previous.top, preserveViewport ? previous.bottom : previous.top + 4)
        .filter(tile => tile.bottom > previous.top) : [];
      if (preserveViewport) {
        const preferred = stackAnchor ?? options.selectedId;
        anchors.sort((a, b) => Number(b.asset.id === preferred) - Number(a.asset.id === preferred) || Math.max(a.y, previous.top) - Math.max(b.y, previous.top) || a.x - b.x);
      }
      // On a scrub, keep the sampled transforms live through the final
      // scroll read. Cancelling earlier forces a separate style pass.
      if (!sizeOnly) cancelCardMotion();
      if (!useMotion) {
        for (const element of departing.keys()) removeCard(element);
        departing.clear();
      }

      if (mediaLayoutTimer !== undefined) clearTimeout(mediaLayoutTimer);
      mediaLayoutTimer = undefined;
      width = nextWidth;
      dirtyLayout = false;
      const switchingMode = layout.isList !== (options.layout === 'list');
      layout = resolveLayout();
      if (scroller.dataset.layout !== options.layout) scroller.dataset.layout = options.layout;
      if (listHeader && listHeader.hidden === layout.isList) listHeader.hidden = !layout.isList;
      gallery.classList.toggle('compact-captions', !!options.compact);
      gallery.classList.toggle('hide-captions', !options.captions);
      const height = `${layout.height}px`;
      let measured;
      if (!sizeOnly) gallery.style.height = height;
      for (const anchor of anchors) {
        const target = layout.tiles.get(anchor.asset.id) || layout.tiles.get(stackCovers?.get(anchor.asset.id));
        if (!target) continue;
        const after = sizeOnly ? previous : viewport();
        let top;
        if (anchor === tracked) {
          const radius = target.imageHeight / 2;
          const safe = Math.min(radius, (after.bottom - after.top) / 2);
          const centre = bound(anchor.y + anchor.imageHeight / 2 - previous.top + previous.contentTop - after.contentTop,
            safe, after.bottom - after.top - safe);
          top = target.y + radius - centre;
        } else {
          const offset = previous.top - anchor.y;
          const lastPixel = target.bottom - target.y - 1;
          const safeOffset = switchingMode ? bound(offset, 0, lastPixel) : preserveViewport ? Math.min(offset, lastPixel) : offset;
          top = target.y + safeOffset;
        }
        // Scroll before changing the content height when the destination
        // fits both extents. This avoids flushing a partially written layout.
        // Near either end let the browser clamp against the new height first.
        const fits = sizeOnly && top >= 0 && top + after.clientHeight + 1 < Math.min(oldHeight, layout.height);
        if (sizeOnly && !fits) gallery.style.height = height;
        scroller.scrollTop = after.scrollTop + top - after.top;
        if (sizeOnly) {
          // WebView rounds to physical pixels, so use the applied delta.
          const scrollTop = scroller.scrollTop;
          const delta = scrollTop - after.scrollTop;
          measured = { ...after, scrollTop, top: after.top + delta, bottom: after.bottom + delta,
            galleryTop: after.galleryTop - delta };
          if (fits) gallery.style.height = height;
        }
        break;
      }
      if (sizeOnly) {
        if (!measured) gallery.style.height = height;
        cancelCardMotion();
      }
      updateViewport(boxes, replacing || Boolean(resizePanels), switchingMode, stackCovers, false, panelTiming, changingLayout, measured);
    }

    function schedule(needsLayout = false, animate = false, preserveViewport = false) {
      pendingLayout ||= needsLayout;
      pendingAnimation ||= animate;
      pendingViewportPreservation ||= preserveViewport;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const doLayout = pendingLayout;
        const doAnimate = pendingAnimation;
        const preserveViewport = pendingViewportPreservation;
        pendingLayout = pendingAnimation = pendingViewportPreservation = false;
        if (doLayout) recalculate({ animate: doAnimate, preserveViewport });
        else updateViewport(null, false, false, undefined, true);
      });
    }

    function scheduleMediaLayout() {
      clearTimeout(mediaLayoutTimer);
      mediaLayoutTimer = setTimeout(() => {
        mediaLayoutTimer = undefined;
        if (!layout.isList) schedule(true, false, true);
      }, 140);
    }

    scroller.addEventListener('scroll', () => {
      if (mediaLayoutTimer !== undefined) scheduleMediaLayout();
      schedule();
    }, { passive: true });
    if (setCardVisible) document.addEventListener('visibilitychange', () => refreshVisibility());
    new ResizeObserver(() => {
      const nextWidth = gallery.clientWidth;
      if ((dirtyLayout || nextWidth !== width) && nextWidth > 0) schedule(true);
      else if (nextWidth > 0) schedule();
    }).observe(scroller);

    function nearestAcrossMasonry(tile, step) {
      const center = (tile.y + tile.bottom) / 2;
      for (let column = tile.column + step; layout.lanes[column]; column += step) {
        const lane = layout.lanes[column];
        let chosen = null;
        let best = Infinity;
        for (let index = firstRowAt(lane, tile.y); lane[index] && lane[index].y <= tile.bottom; index++) {
          const candidate = lane[index];
          if (candidate.asset.importing) continue;
          const distance = Math.max(0, candidate.y - center, center - candidate.bottom);
          // Aspect-ratio division can round an exact gutter midpoint either
          // way. Keep the first candidate when the difference is subpixel.
          if (distance < best - 0.001) { chosen = candidate; best = distance; }
        }
        if (chosen) return chosen.asset.id;
      }

      // No card alongside the current one. Continue from the opposite edge
      // just below (right) or above (left) its top, allowing for subpixel ties.
      const boundary = tile.y + step;
      const firstColumn = step > 0 ? 0 : layout.lanes.length - 1;
      for (let column = firstColumn; layout.lanes[column]; column += step) {
        const lane = layout.lanes[column];
        let start = firstRowAt(lane, boundary);
        if (step > 0 && lane[start]?.y <= boundary) start++;
        else if (step < 0 && (lane[start]?.y ?? Infinity) >= boundary) start--;
        for (let index = start; lane[index]; index += step) {
          if (!lane[index].asset.importing) return lane[index].asset.id;
        }
      }
      return null;
    }

    function nearest(id, key) {
      const tile = layout.tiles.get(id);
      if (!tile || tile.asset.importing) return null;
      if (layout.isList) {
        const first = assets.findIndex(asset => !asset.importing);
        if (key === 'Home') return assets[first]?.id ?? null;
        if (key === 'End') return assets.findLast(asset => !asset.importing)?.id ?? null;
        const visible = viewport();
        const step = Math.max(1, Math.floor((visible.bottom - visible.top) / listRowHeight) - 1);
        const offsets = { ArrowUp: -1, ArrowDown: 1, PageUp: -step, PageDown: step };
        return Object.hasOwn(offsets, key) ? assets[bound(tile.index + offsets[key], first, assets.length - 1)]?.id ?? null : null;
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const offset = key === 'ArrowLeft' ? -1 : 1;
        if (tile.column !== undefined) return nearestAcrossMasonry(tile, offset);
        for (let index = tile.index + offset; assets[index]; index += offset) {
          if (!assets[index].importing) return assets[index].id;
        }
        return null;
      }
      if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;

      const offset = key === 'ArrowUp' ? -1 : 1;
      if (tile.column !== undefined) {
        const lane = layout.lanes[tile.column];
        for (let index = tile.columnOffset + offset; lane[index]; index += offset) {
          if (!lane[index].asset.importing) return lane[index].asset.id;
        }
        return null;
      }

      const centerX = tile.x + tile.width / 2;
      for (let index = tile.row + offset; layout.rows[index]; index += offset) {
        let best = Infinity;
        let chosen = null;
        for (const candidate of layout.rows[index]) {
          if (candidate.asset.importing) continue;
          const distance = Math.max(0, candidate.x - centerX, centerX - candidate.x - candidate.width);
          if (distance < best) {
            best = distance;
            chosen = candidate.asset.id;
          }
        }
        if (chosen) return chosen;
      }
      return null;
    }

    function setBatchSelection(ids) {
      options.batchIds = ids;
      for (const [id, card] of cards) {
        if (card.asset.importing) continue;
        const pressed = String(ids ? ids.has(id) : id === options.selectedId);
        if (card.element.getAttribute('aria-pressed') !== pressed) card.element.setAttribute('aria-pressed', pressed);
      }
    }

    return {
      refreshVisibility,
      render(nextAssets, nextOptions = {}) {
        const { animate = false, preserveViewport = false, stackCovers, stackAnchor, ...rest } = nextOptions;
        if (pendingLayout || relayoutTimer) cancelPendingLayout();
        const sameItems = assets === nextAssets;
        const sameLayout = !dirtyLayout && !Number.isFinite(firstRatioChange) && currentKey === layoutKey({...options,...rest}) &&
          width === gallery.clientWidth && layout.tiles.size === nextAssets.length &&
          (rest.layout ?? options.layout) === options.layout && (rest.tileSize ?? options.tileSize) === options.tileSize &&
          (rest.gap ?? options.gap) === options.gap && (rest.compact ?? options.compact) === options.compact && (rest.captions ?? options.captions) === options.captions && assets.length === nextAssets.length &&
          nextAssets.every((asset, index) => {
            const previous = assets[index];
            return previous.id === asset.id && previous.width === asset.width && previous.height === asset.height &&
              (layout.isList || (asset.width > 0 && asset.height > 0) || sameMedia(previous, asset));
          });
        assets = nextAssets;
        options = { ...options, ...rest };
        if (sameLayout) {
          if (currentGeometry) currentGeometry.items = assets;
          if (!sameItems) for (const asset of assets) {
            const tile = layout.tiles.get(asset.id);
            if (tile.asset !== asset) tile.asset = asset;
          }
          updateViewport();
          return;
        }
        recalculate({ animate, replacing: true, preserveViewport, stackCovers, stackAnchor });
      },
      setSelection(id) {
        if (options.selectedId === id) return;
        const previous = cards.get(options.selectedId);
        const next = cards.get(id);
        previous?.element.setAttribute('aria-pressed', 'false');
        options.selectedId = id;
        next?.element.setAttribute('aria-pressed', 'true');
      },
      setBatchSelection,
      selectMarquee({ onSelect, onPreview, onCancel, getSelection }) {
        const rectangle = document.createElement('div');
        rectangle.className = 'selection-marquee';
        rectangle.setAttribute('aria-hidden', 'true');
        rectangle.hidden = true;
        document.body.append(rectangle);
        let gesture;
        let frame = 0;
        let matches;

        function viewportBox() {
          const box = scroller.getBoundingClientRect();
          const left = box.left + scroller.clientLeft;
          const top = box.top + scroller.clientTop;
          return {
            left, right: left + scroller.clientWidth,
            top: listHeader && !listHeader.hidden ? Math.max(top, listHeader.getBoundingClientRect().bottom) : top,
            bottom: top + scroller.clientHeight,
          };
        }

        function update(scroll = false) {
          if (!gesture?.dragging) return;
          const box = viewportBox();
          const margin = 34;
          const dy = gesture.y < box.top + margin ? -Math.ceil((box.top + margin - gesture.y) / 4) :
            gesture.y > box.bottom - margin ? Math.ceil((gesture.y - box.bottom + margin) / 4) : 0;
          const previous = scroller.scrollTop;
          if (scroll && dy) scroller.scrollTop += bound(dy, -22, 22);
          const origin = gallery.getBoundingClientRect();
          const x = bound(gesture.x, box.left, box.right) - origin.left;
          const y = bound(gesture.y, box.top, box.bottom) - origin.top;
          const left = Math.min(x, gesture.startX);
          const right = Math.max(x, gesture.startX);
          const top = Math.min(y, gesture.startY);
          const bottom = Math.max(y, gesture.startY);
          const visibleTop = Math.max(top + origin.top, box.top);
          rectangle.hidden = false;
          rectangle.style.left = `${left + origin.left}px`;
          rectangle.style.top = `${visibleTop}px`;
          rectangle.style.width = `${right - left}px`;
          rectangle.style.height = `${Math.max(0, Math.min(bottom + origin.top, box.bottom) - visibleTop)}px`;
          const hits = inRange(layout.lanes, top, bottom)
            .filter(tile => !tile.asset.importing && tile.x < right && tile.x + tile.width > left && tile.y < bottom && tile.bottom > top)
            .sort((a, b) => a.index - b.index);
          const hitIds = new Set(gesture.initial);
          for (const tile of hits) hitIds.add(tile.asset.id);
          if (!matches || hitIds.size !== matches.size || [...hitIds].some(id => !matches.has(id))) {
            // Keep surviving covers in order and append only those that just entered the box.
            const ordered = new Set();
            for (const id of matches ?? gesture.initial) if (hitIds.has(id)) ordered.add(id);
            for (const id of hitIds) ordered.add(id);
            matches = ordered;
            setBatchSelection(matches);
            onPreview(matches);
          }
          if (scroller.scrollTop !== previous) scheduleUpdate();
        }

        function scheduleUpdate() {
          if (!gesture?.dragging || frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            update(true);
          });
        }

        function finish(commit = false) {
          if (!gesture) return false;
          if (commit && gesture.dragging) update();
          const { id, dragging, additive } = gesture;
          gesture = null;
          if (frame) cancelAnimationFrame(frame);
          frame = 0;
          rectangle.hidden = true;
          if (scroller.hasPointerCapture(id)) scroller.releasePointerCapture(id);
          if (commit && (dragging || !additive)) onSelect(dragging ? matches : new Set());
          else if (dragging) {
            const selected = getSelection();
            setBatchSelection(selected.size > 1 ? selected : null);
            onCancel();
          }
          matches = null;
          return true;
        }

        scroller.addEventListener('pointerdown', event => {
          if (!event.isPrimary || event.button !== 0 || event.pointerType !== 'mouse' || !assets.length ||
              event.target.closest('.asset-card, #asset-list-header, #empty-results, button, a, input, select, textarea')) return;
          if (gesture) finish();
          const { clientX: x, clientY: y, pointerId: id } = event;
          const box = viewportBox();
          if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return;
          const origin = gallery.getBoundingClientRect();
          const additive = event.ctrlKey || event.metaKey || event.shiftKey;
          gesture = { id, x, y, downX: x, downY: y, startX: x - origin.left, startY: y - origin.top,
            additive, initial: additive ? getSelection() : [] };
          scroller.setPointerCapture(id);
          event.preventDefault();
        });
        scroller.addEventListener('pointermove', event => {
          if (gesture?.id !== event.pointerId) return;
          if (!(event.buttons & 1)) { finish(); return; }
          gesture.x = event.clientX;
          gesture.y = event.clientY;
          gesture.dragging ||= Math.hypot(gesture.x - gesture.downX, gesture.y - gesture.downY) >= 4;
          scheduleUpdate();
        });
        scroller.addEventListener('pointerup', event => {
          if (gesture?.id !== event.pointerId) return;
          gesture.x = event.clientX;
          gesture.y = event.clientY;
          finish(true);
        });
        for (const eventName of ['pointercancel', 'lostpointercapture']) {
          scroller.addEventListener(eventName, event => { if (gesture?.id === event.pointerId) finish(); });
        }
        scroller.addEventListener('scroll', scheduleUpdate, { passive: true });
        window.addEventListener('blur', () => finish());
        return () => finish();
      },
      setRatio(id, ratio, source) {
        const item = layout.tiles.get(id)?.asset;
        if (!validRatio(ratio) || !item || (item.width > 0 && item.height > 0) ||
            (source && !sameMedia(item, source))) return;
        const prior = ratios.get(id);
        if (prior?.ratio === ratio && sameMedia(item, prior)) return;
        if (!prior && ratios.size >= 4096) {
          const oldest = ratios.keys().next().value;
          firstRatioChange = Math.min(firstRatioChange, layout.tiles.get(oldest)?.index ?? Infinity);
          ratios.delete(oldest);
        }
        const {mediaRevision, byteCount, sourceAssetId, kind} = item;
        ratios.set(id, {ratio, mediaRevision, byteCount, sourceAssetId, kind});
        previousGeometry = null;
        firstRatioChange = Math.min(firstRatioChange, layout.tiles.get(id).index);
        // Keep card positions stable while scrolling and settle dimensions
        // together once the user pauses. Explicit layout switches still run immediately.
        if (!layout.isList && options.layout !== 'grid') scheduleMediaLayout();
      },
      resizePanels(apply, animate = true, panelTiming) {
        cancelPendingLayout();
        recalculate({ resizePanels: apply, animate, panelTiming, preserveViewport: true });
      },
      relayout(nextOptions = {}) {
        clearTimeout(relayoutTimer);
        const { animate = false, ...rest } = nextOptions;
        options = { ...options, ...rest };
        if (assets.length >= 50000) {
          relayoutTimer = setTimeout(() => {
            relayoutTimer = undefined;
            schedule(true, animate, true);
          }, 100);
        } else schedule(true, animate, true);
      },
      isVisible(id) {
        const tile = layout.tiles.get(id);
        if (!tile) return false;
        const current = viewport();
        return tile.y < current.bottom && tile.y + tile.imageHeight > current.top;
      },
      renderedCard(id) { return cards.get(id)?.element; },
      renderedCards() { return Array.from(cards.values(), card => card.element); },
      bookmark() {
        const top = scroller.scrollTop;
        if (top <= 16) return { top };
        const visibleTop = viewport().top;
        const tile = inRange(layout.lanes, visibleTop, visibleTop + 4).find(item => item.y <= visibleTop && item.bottom > visibleTop);
        return tile ? { top, id: tile.asset.id, offset: visibleTop - tile.y } : { top };
      },
      restoreBookmark(bookmark) {
        if (!bookmark) return;
        const tile = layout.tiles.get(bookmark.id);
        scroller.scrollTop = tile
          ? scroller.scrollTop + tile.y + bound(bookmark.offset, 0, tile.bottom - tile.y - 1) - viewport().top
          : bookmark.top;
        updateViewport();
      },
      focus(id, { scroll = true, focus = true } = {}) {
        const tile = layout.tiles.get(id);
        if (!tile || tile.asset.importing) return null;
        if (scroll) {
          const current = viewport();
          if (tile.y < current.top || tile.bottom - tile.y > scroller.clientHeight) {
            scroller.scrollTop += tile.y - current.top - gap;
          } else if (tile.bottom > current.bottom) {
            scroller.scrollTop += tile.bottom - current.bottom + gap;
          }
        }
        updateViewport();
        const element = cards.get(id)?.element;
        if (focus) element?.focus({ preventScroll: true });
        return element ?? null;
      },
      neighbor: nearest,
    };
  };
})();
