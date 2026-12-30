'use strict';

// Keep the production renderer's asset identities, media hosts, editors and shortcuts.
function createA2Workspace() {
  const leftButtons = document.querySelectorAll('.a2-show-left');
  let mediaMotion;
  const flights = new Map();
  function clearFlight(panel) {
    const flight = flights.get(panel);
    if (!flight) return;
    flights.delete(panel);
    for (const animation of flight) animation.cancel();
    if (panel === preview) {
      workspace.classList.remove('inspector-moving');
      scrollingGallery.style.removeProperty('--inspector-overhang');
    }
    panel.classList.remove('panel-sliding', 'panel-departing');
    for (const name of ['left','top','width','height']) panel.style.removeProperty('--slide-' + name);
  }
  function changeLayout(panel, apply) {
    const side = panel === librarySidebar ? -1 : panel === preview ? 1 : 0;
    // Sample the presentation position before interrupting a flight. The panel
    // owns its media and scroll position throughout, even on a rapid reversal.
    const shown = () => !panel.hidden && (panel === preview || !panel.inert);
    const start = side && !reduceMotion.matches && (shown() || flights.has(panel))
      ? panel.getBoundingClientRect() : null;
    const right = side === 1 && !reduceMotion.matches;
    const tools = right && document.querySelector(viewer ? '.viewer-tools' : '.gallery-options');
    const toolsStart = tools && tools.getBoundingClientRect().right;
    clearFlight(panel);
    const home = start && shown() ? panel.getBoundingClientRect() : null;
    // Shorten a reversal to the distance left. Use the same clock for the
    // rail, the toolbar and the gallery's visible-card transforms.
    const bounds = start?.width ? workspace.getBoundingClientRect() : null;
    const exposed = !bounds ? 0 : Math.min(1, Math.max(0, (right ?
      bounds.right - start.left : start.right - bounds.left) / start.width));
    const duration = right ? 265 : 240;
    const timing = side && !reduceMotion.matches ? {
      duration: Math.max(95, duration * (home ? exposed : 1 - exposed)),
      easing: 'cubic-bezier(.22,.72,.24,1)'
    } : undefined;
    if (right) workspace.classList.add('inspector-moving');
    // Dragging a divider bypasses this path. A click commits its final geometry
    // immediately so hit testing, media playback and scroll anchors stay live.
    if (!viewer) {
      continuous.resizePanels(apply, true, timing);
    } else {
      const image = !reduceMotion.matches && !viewerMotion && viewer.mode === 'fit' && zoomableImage();
      const before = image && image.getBoundingClientRect();
      mediaMotion?.cancel();
      apply();
      updateViewerGeometry();
      if (before?.width && image.isConnected) {
        const after = image.getBoundingClientRect();
        const x = before.left + before.width / 2 - after.left - after.width / 2;
        const y = before.top + before.height / 2 - after.top - after.height / 2;
        if (after.width && Math.abs(x) + Math.abs(y) + Math.abs(before.width - after.width) > .5) {
          const frames = [
            { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + before.width / after.width + ')' },
            { transform: 'none' },
          ];
          mediaMotion = timing ? viewerMedia.animate(frames, timing) : motion(viewerMedia, frames, 215);
        }
      }
    }
    if (reduceMotion.matches) return;
    const entering = shown();
    const box = entering ? panel.getBoundingClientRect() : home;
    if (!box?.width || !box.height) {
      if (right) workspace.classList.remove('inspector-moving');
      return;
    }
    if (!entering) {
      // Keep the departing rail painted above the reflowed gallery. It is no
      // longer a grid item and cannot receive focus, clicks or drag gestures.
      for (const name of ['left','top','width','height']) panel.style.setProperty('--slide-' + name, box[name] + 'px');
      panel.classList.add('panel-departing');
    }
    panel.classList.add('panel-sliding');
    const from = start?.width ? start.left - box.left : side * box.width;
    const to = entering ? 0 : side * box.width;
    const options = { fill: 'both', ...timing };
    const slide = (element, a, b) => element.animate([a, b].map(x => ({
      transform: 'translate3d(' + x + 'px,0,0)'
    })), options);
    const flight = [slide(panel, from, to)];
    // Derive content motion from the same exposed fraction as the rail.
    // Interrupted flights resume at the displayed position, without replaying
    // a fade from zero or changing scroll metrics, media or the hit targets.
    const content = panel.querySelector(right ? '.inspector-body' : '.sidebar-scroll');
    if (content) {
      const reveal = progress => ({
        translate:side * (1 - progress) * 8 + 'px 0',
        opacity:.72 + progress * .28,
      });
      flight.push(content.animate([reveal(exposed), reveal(entering ? 1 : 0)], options));
    }
    if (right) {
      // Leave room for cards moving in from the old right edge, without
      // changing the measured gallery width or resizing it on every frame.
      if (entering && !viewer) scrollingGallery.style.setProperty('--inspector-overhang', box.width + 'px');
      const delta = toolsStart - tools.getBoundingClientRect().right;
      if (Math.abs(delta) > .5) flight.push(slide(tools, delta, 0));
      if (entering) flight.push(slide(inspectorHandle, from, 0));
    }
    flights.set(panel, flight);
    const finish = () => { if (flights.get(panel) === flight) clearFlight(panel); };
    void flight[0].finished.then(finish, finish);
  }
  function finishPanels() {
    for (const panel of flights.keys()) clearFlight(panel);
    mediaMotion?.cancel();
    mediaMotion = null;
    if (filmFlight) settleFilm();
  }
  reduceMotion.addEventListener('change', finishPanels);
  window.addEventListener('resize', finishPanels);
  const syncLeft = () => {
    workspace.classList.toggle('a2-left-hidden', preferences.railHidden);
    librarySidebar.inert = preferences.railHidden;
    syncPanelWidths();
  };
  function toggleLeft(focus = true) {
    preferences.railHidden = !preferences.railHidden;
    changeLayout(librarySidebar, syncLeft);
    savePreferences();
    if (focus) (preferences.railHidden ? leftButtons[viewer ? 1 : 0] : byId('a2-hide-left')).focus();
  }
  byId('a2-hide-left').addEventListener('click', toggleLeft);
  leftButtons.forEach(button => button.addEventListener('click', toggleLeft));
  syncLeft();

  // Advanced commands stay available without filling the title bar or gallery.
  const sidebar = librarySidebar.querySelector('.sidebar-scroll');
  const other = node('details', 'a2-organize');
  const otherSummary = node('summary', '', '更多与整理');
  otherSummary.prepend(glyph('chevronRight'));
  other.append(otherSummary);
  const smartHeading = byId('smart-collection-heading');
  other.append(sidebar.querySelector('.review-tools'), smartHeading, smartHeading.nextElementSibling);
  sidebar.append(other);
  const extra = node('nav', 'a2-extra');
  otherSummary.after(extra);
  // Keep library switching visible for multi-library workspaces.
  const saved = byId('saved-libraries');
  const libraryChooser = node('details', 'a2-libraries');
  const chooserTitle = node('summary');
  saved.before(libraryChooser);
  libraryChooser.append(chooserTitle, saved);
  function updateChooser() {
    const current = saved.querySelector('.is-current .library-entry-name');
    chooserTitle.replaceChildren(glyph('folder'), node('span', '', current?.textContent || '切换素材库'), glyph('chevronDown'));
    chooserTitle.title = '切换素材库';
    libraryChooser.hidden = state.libraries.length <= 1;
  }
  new MutationObserver(updateChooser).observe(saved, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  saved.addEventListener('click', () => { libraryChooser.open = false; });
  updateChooser();

  const options = document.querySelector('.gallery-options');
  const viewMenu = byId('a2-display');
  options.append(byId('toggle-inspector'));
  byId('toggle-captions').append(node('span', '', '显示素材名称'));
  const history = document.querySelector('.gallery-history');
  for (const control of history.querySelectorAll('button')) {
    control.append(node('span', '', control.id === 'browse-back' ? '后退' : '前进'));
    control.addEventListener('click', () => viewMenu.hidePopover());
  }
  viewMenu.append(history);
  const insertButton = byId('local-import-button');
  insertButton.replaceChildren(glyph('plus'));
  insertButton.setAttribute('aria-label', '导入素材');
  insertButton.title = '导入素材';
  const tools = byId('a2-viewer-actions');
  const zoom = byId('viewer-zoom-controls');
  tools.prepend(zoom);
  for (const tool of ['viewer-focus', 'viewer-theme']) tools.append(byId(tool));
  for (const control of tools.querySelectorAll(':scope > button')) {
    control.append(node('span', '', control.getAttribute('aria-label')));
    control.addEventListener('click', () => tools.hidePopover());
  }
  viewerViewport.append(byId('viewer-previous'), byId('viewer-next'));
  for (const [panel, button] of [[viewMenu, byId('a2-view')], [tools, byId('a2-more')]]) {
    function place() {
      if (!panel.matches(':popover-open')) return;
      const anchor = button.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, anchor.right - panel.offsetWidth)) + 'px';
      panel.style.top = Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, anchor.bottom + 6)) + 'px';
    }
    panel.addEventListener('toggle', () => {
      button.setAttribute('aria-expanded', String(panel.matches(':popover-open')));
      place();
      if (panel.matches(':popover-open')) motion(panel, [
        { opacity: 0, transform: 'translateY(-4px) scale(.985)' },
        { opacity: 1, transform: 'none' },
      ], 135);
    });
    new ResizeObserver(place).observe(panel);
    window.addEventListener('resize', place);
  }
  const film = byId('a2-film');
  const filmToggle = byId('a2-film-toggle');
  let filmFlight;
  const pitch = 68;
  const track = node('div', 'a2-track');
  film.append(track);
  filmToggle.setAttribute('aria-pressed', String(preferences.filmstrip));
  // Only mount the visible slice. A 10,000-item library never starts 10,000 image requests.
  let frame, activeIndex = -1, first = -1, last = -1, items = null;
  function renderSlice() {
    frame = undefined;
    if (!viewer || film.hidden || !film.clientWidth) return;
    const start = Math.max(0, Math.floor(film.scrollLeft / pitch) - 3);
    const end = Math.min(previewableAssets.length, Math.ceil((film.scrollLeft + film.clientWidth) / pitch) + 3);
    if (start === first && end === last && items === previewableAssets) return;
    if (items !== previewableAssets) track.replaceChildren();
    first = start; last = end; items = previewableAssets;
    // Keep overlapping thumbnails mounted when scrolling, including the
    // keyboard-focused frame. Only the two ends of the window change.
    while (track.firstChild && Number(track.firstChild.dataset.index) < start) track.firstChild.remove();
    while (track.lastChild && Number(track.lastChild.dataset.index) >= end) track.lastChild.remove();
    let next = track.firstChild;
    for (let i = start; i < end; i++) {
      if (next && Number(next.dataset.index) === i) {
        next = next.nextElementSibling;
        continue;
      }
      const item = items[i];
      const button = makeButton('', null, 'a2-frame', () => {
        if (!viewer || viewer.closing) return;
        const target = previewIndices.get(item.id);
        if (target !== undefined && target !== activeIndex) showViewerAsset(previewableAssets[target], target - activeIndex);
      });
      button.title = item.name;
      button.setAttribute('aria-label', item.name);
      button.setAttribute('aria-pressed', String(i === activeIndex));
      button.style.left = i * pitch + 'px';
      button.dataset.index = String(i);
      const fallback = () => button.replaceChildren(glyph(item.kind), node('small', '', (item.extension || item.kind).toUpperCase()));
      if (item.thumbnailAvailable) {
        const image = node('img');
        image.alt = '';
        image.draggable = false;
        image.addEventListener('error', fallback, { once: true });
        image.src = assetURL('thumbnail', item);
        button.append(image);
      } else fallback();
      track.insertBefore(button, next);
    }
  }
  function scheduleFilm() {
    if (frame == null) frame = requestAnimationFrame(renderSlice);
  }
  function centerFilm(animate) {
    const left = (activeIndex + 0.5) * pitch - film.clientWidth / 2;
    const nearby = Math.abs(film.scrollLeft - left) < film.clientWidth * .8;
    film.scrollTo({ left, behavior: animate && nearby && !reduceMotion.matches ? 'smooth' : 'instant' });
  }
  function updateFilm(asset, index) {
    const title = byId('a2-viewer-name');
    if (title.title !== asset.name) {
      title.title = asset.name;
      const tail = asset.name.match(/(?:[-_ ]\d{1,5})?(?:\.[a-z0-9]{2,6})$|[-_ ]\d{1,5}$/i)?.[0];
      if (tail && tail.length < asset.name.length) {
        const body = document.createElement('span');
        body.textContent = asset.name.slice(0, -tail.length);
        const suffix = document.createElement('span');
        suffix.textContent = tail;
        title.replaceChildren(body, suffix);
      } else title.textContent = asset.name;
    }
    // While leaving, keep the mounted slice in the grid until its last frame.
    if (!filmFlight) film.hidden = !preferences.filmstrip;
    const changed = index !== activeIndex || items !== previewableAssets;
    const animate = activeIndex >= 0 && index !== activeIndex;
    activeIndex = index;
    if (film.hidden) return;
    track.style.width = previewableAssets.length * pitch + 'px';
    if (changed) {
      centerFilm(animate);
      for (const button of track.children) button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
    }
    scheduleFilm();
  }
  function releaseFrames() {
    cancelAnimationFrame(frame);
    frame = undefined;
    first = last = activeIndex = -1;
    items = null;
    track.replaceChildren();
  }
  function stopFilmFlight() {
    const previous = filmFlight;
    filmFlight = null;
    previous?.cancel();
  }
  function settleFilm() {
    stopFilmFlight();
    film.hidden = !preferences.filmstrip;
    film.inert = false;
    if (film.hidden) releaseFrames();
  }
  function clearFilm() {
    mediaMotion?.cancel();
    stopFilmFlight();
    film.inert = false;
    releaseFrames();
  }
  filmToggle.addEventListener('click', () => {
    if (!viewer || viewer.closing) return;
    const opening = !preferences.filmstrip;
    // Sample before cancelling. The animation owns the space in the viewer grid,
    // not a bitmap of the picture: the viewport, pan limits, video controls and
    // photo all follow the same edge, including when a flight is reversed.
    const from = film.hidden ? 0 : 1 + parseFloat(getComputedStyle(film).marginBottom) / Math.max(1, film.offsetHeight);
    stopFilmFlight();
    preferences.filmstrip = opening;
    filmToggle.setAttribute('aria-pressed', String(opening));
    savePreferences();
    viewerViewport.focus({ preventScroll: true });
    if (opening) {
      updateFilm(currentViewerAsset(), previewIndices.get(viewer.assetId));
      if (frame != null) cancelAnimationFrame(frame);
      renderSlice();
    }
    film.inert = !opening;
    const to = Number(opening), height = film.offsetHeight;
    const distance = Math.abs(to - from);
    if (reduceMotion.matches || !height || height * distance < 1) {
      settleFilm();
      updateViewerGeometry();
      return;
    }
    const state = p => ({ marginBottom: (p - 1) * height + 'px', opacity: .38 + .62 * p });
    const flight = film.animate([state(from), state(to)], {
      duration: Math.max(92, (opening ? 290 : 255) * Math.sqrt(distance)),
      easing: opening ? 'cubic-bezier(.21,.76,.23,1)' : 'cubic-bezier(.34,.06,.2,1)',
      fill: 'both'
    });
    filmFlight = flight;
    const done = () => { if (filmFlight === flight) settleFilm(); };
    void flight.finished.then(done, done);
  });
  film.addEventListener('scroll', scheduleFilm, { passive: true });
  new ResizeObserver(() => {
    if (!viewer || film.hidden || activeIndex < 0) return;
    centerFilm(false);
    scheduleFilm();
  }).observe(film);
  film.addEventListener('wheel', event => {
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    film.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  }, { passive: false });

  function formatInspector(body, params, header) {
    const form = body.querySelector('.inspector-editor');
    const name = form.querySelector('.inspector-field-name');
    const collections = form.querySelector('.inspector-collections');
    const note = form.querySelector('.inspector-field-note');
    const palette = body.querySelector('.inspector-palette');
    const data = new Map([...params.querySelectorAll('dt')].map(dt => [dt.textContent, dt]));
    const metrics = node('div', 'a2-metrics');
    function metric(key, label) {
      const term = data.get(key);
      if (!term) return;
      const value = term.nextElementSibling;
      const cell = node('dl');
      term.textContent = label;
      if (key === '类型') value.textContent = value.textContent.toUpperCase();
      cell.append(term, value);
      metrics.append(cell);
    }
    if (data.has('尺寸')) metric('尺寸', '分辨率');
    else if (data.has('时长')) metric('时长', '时长');
    else metric('添加', '添加日期');
    metric('大小', '文件大小');
    metric('类型', '格式');
    if (data.has('尺寸')) metric('时长', '时长');
    metric('帧率', '帧率');
    metric('码率', '码率');
    name.after(metrics, collections);
    form.querySelector('.inspector-collection-label').prepend(glyph('folder'));
    note.after(palette);
    const histogram = body.querySelector('.tone-histogram');
    if (histogram) palette.after(histogram);
    const study = body.querySelector('.studio-open');
    if (study) header.querySelector('.preview-head-actions')?.prepend(study);
    if (form.dataset.readonly === 'false') {
      const pencil = makeButton('', 'edit', 'icon-button a2-edit-note', () => {
        const input = note.querySelector('textarea');
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
      pencil.setAttribute('aria-label', '编辑备注');
      note.before(pencil);
    }
    const rating = data.get('评分');
    const favorite = header.querySelector('#inspector-quick-favorite');
    if (rating || favorite) {
      const line = node('div', 'a2-rate');
      line.append(node('span', '', '收藏与评分'));
      if (favorite) {
        favorite.replaceChildren(glyph('heart'));
        line.append(favorite);
      }
      if (rating) {
        line.append(rating.nextElementSibling);
        rating.remove();
      }
      palette.after(line);
      if (histogram) line.after(histogram);
    }
  }
  return { updateFilm, clearFilm, formatInspector, changeLayout, toggleLeft };
}
