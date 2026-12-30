'use strict';

// The stage owns a snapshot of references only. It never routes through the
// editor, changes selection, persists zoom, or reads titles, paths or notes.
window.presentSelection = function ({ items, button, still, source }) {
  if (!items.length || document.querySelector('.jc-show[open]')) return;
  const origin = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'jc-show';
  dialog.setAttribute('aria-label','只读演示');
  const make = (tag, cls, parent) => {
    const el = document.createElement(tag);
    el.className = cls;
    parent.append(el);
    return el;
  };
  const stage = make('div','show-stage',dialog);
  const deck = make('div','show-deck',stage);
  const bar = make('div','show-bar',stage);
  const hint = make('span','show-hint',stage);
  hint.setAttribute('role','status');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0, paired = false, controller, idle, hintTimer, pan, zoom = 1;
  let disposed = false;
  const fullscreen = () => document.fullscreenElement === stage;
  const action = (name, icon, cls, fn) => {
    const el = button(name,icon,'show-'+cls);
    el.onclick = fn;
    bar.append(el);
    return el;
  };
  const first = action('上一张 · ←','chevronLeft','prev',() => advance(-1));
  const position = make('output','show-index',bar);
  const last = action('下一张 · →','chevronRight','next',() => advance(1));
  let timer;
  const play = action('沿选片顺序播放 · P','slidePlay','play',togglePlayback);
  play.hidden = items.length < 2;
  function schedule() {
    clearTimeout(timer);
    if (play.getAttribute('aria-pressed') !== 'true') return;
    // Video playback is always an explicit action. Auto review stays silent.
    if (last.disabled) { pause(); return; }
    timer = setTimeout(() => { if (!disposed) advance(1); },4000);
  }
  function pause() {
    clearTimeout(timer);
    play.setAttribute('aria-pressed','false');
    play.querySelector('path').setAttribute('d','M6 4v16l13-8z');
  }
  function togglePlayback() {
    if (play.getAttribute('aria-pressed') === 'true') return pause();
    if (last.disabled) advance(-items.length);
    if (last.disabled) return;
    for (const video of deck.querySelectorAll('video')) video.pause();
    play.setAttribute('aria-pressed','true');
    play.querySelector('path').setAttribute('d','M8 5v14M16 5v14');
    schedule();
  }
  pause();
  const pair = action('两张并排 · C','compare','pair',togglePair);
  pair.hidden = items.length < 2;
  const magnify = action('放大或还原 · Z','search','zoom',() => scale(zoom === 1 ? 2 : 1));
  const full = action('全屏 · F','expand','full',() => toggleFull(false));
  full.hidden = !stage.requestFullscreen;
  if (window.getScreenDetails && stage.requestFullscreen) {
    action('在另一块屏幕演示 · Shift F','display','screen',() => toggleFull(true));
  }
  const exit = action('结束演示 · Esc','close','exit',close);
  function message(text) {
    clearTimeout(hintTimer);
    hint.textContent = text;
    hintTimer = setTimeout(() => { hint.textContent = ''; }, 3400);
  }
  function wake() {
    stage.classList.remove('is-idle');
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!disposed && !bar.matches(':hover') && !bar.querySelector(':focus-visible')) stage.classList.add('is-idle');
    }, 2600);
  }
  async function toggleFull(secondary) {
    try {
      if (fullscreen()) { await document.exitFullscreen(); return; }
      if (!secondary) { await stage.requestFullscreen(); return; }
      const details = await window.getScreenDetails();
      if (disposed || !dialog.open) return;
      const other = details.screens.find(s => s !== details.currentScreen);
      if (!other) { message('未检测到第二块屏幕'); return; }
      await stage.requestFullscreen({screen:other});
    } catch {
      if (!disposed) message('无法切换全屏，可用 Win + Shift + 方向键移动窗口');
    }
  }
  function syncFull() {
    full.setAttribute('aria-pressed',String(fullscreen()));
    wake();
  }
  function advance(by) {
    const next = Math.max(0, Math.min(items.length-(paired ? 2 : 1),index+by));
    if (next !== index) { index = next; paint(by); }
  }
  function togglePair() {
    if (items.length < 2) return;
    paired = !paired;
    if (paired) index = Math.min(index, items.length-2);
    paint(0);
  }
  function scale(value) {
    zoom = Math.max(1,Math.min(4,value));
    pan = null;
    deck.style.setProperty('--show-scale',zoom);
    deck.classList.toggle('zoomed',zoom > 1);
    for (const pane of deck.children) {
      pane.style.setProperty('--show-x','0px');
      pane.style.setProperty('--show-y','0px');
      pane.classList.remove('panning');
    }
    magnify.setAttribute('aria-pressed',String(zoom > 1));
    wake();
  }
  function clear() {
    controller?.abort();
    for (const video of deck.querySelectorAll('video')) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    deck.replaceChildren();
  }
  async function render(entry, pane, signal) {
    const waiting = make('span','show-wait',pane);
    waiting.textContent = '正在准备…';
    const missing = () => { if (!signal.aborted) waiting.textContent = '此素材暂不可用'; };
    const asset = entry?.asset;
    if (!asset || asset.trashed) return missing();
    const movie = asset.kind === 'video' && !entry.frame;
    const media = movie && asset.available && source(asset);
    if (media) {
      const video = make('video','show-video',pane);
      video.onplay = pause;
      video.controls = video.playsInline = true;
      video.disablePictureInPicture = true;
      video.setAttribute('controlslist','nodownload noremoteplayback nofullscreen');
      video.onloadeddata = () => waiting.remove();
      video.onerror = () => {
        if (signal.aborted) return;
        video.remove();
        pane.prepend(waiting);
        missing();
      };
      video.src = media;
      return;
    }
    try {
      const image = await still(entry,signal);
      if (signal.aborted) return;
      if (!image) return missing();
      image.alt = '';
      image.draggable = false;
      pane.append(image);
      if (movie || !asset.available) {
        waiting.classList.add('is-poster');
        waiting.textContent = '仅预览图';
      } else waiting.remove();
    } catch { missing(); }
  }
  function paint(direction) {
    clear();
    controller = new AbortController();
    const count = paired ? 2 : 1;
    position.textContent = (index+1)+(paired ? '–'+(index+2) : '')+' / '+items.length;
    first.disabled = !index;
    last.disabled = index+count >= items.length;
    pair.setAttribute('aria-pressed',String(paired));
    for (const item of items.slice(index,index+count)) {
      const pane = make('div','show-pane',deck);
      void render(item,pane,controller.signal);
      if (!reduced.matches) pane.animate([{opacity:.35,transform:'translateX('+Math.sign(direction)*12+'px)'},{opacity:1,transform:'none'}],
        {duration:170,easing:'cubic-bezier(.22,.78,.24,1)'});
    }
    scale(1);
    schedule();
  }
  deck.addEventListener('wheel',event => {
    if (!event.deltaY || event.target.closest('video')) return;
    event.preventDefault();
    scale(zoom*Math.exp(-Math.sign(event.deltaY)*.22));
  },{passive:false});
  deck.ondblclick = e => { if (!e.target.closest('video')) magnify.click(); };
  deck.onpointerdown = e => {
    const pane = e.target.closest('.show-pane');
    if (!pane || e.button !== 0 || zoom <= 1 || !pane.querySelector('img')) return;
    pane.setPointerCapture(e.pointerId);
    pane.classList.add('panning');
    pan = {pane, id:e.pointerId, x:e.clientX-parseFloat(pane.style.getPropertyValue('--show-x')||0),
      y:e.clientY-parseFloat(pane.style.getPropertyValue('--show-y')||0)};
  };
  deck.onpointermove = e => {
    if (pan?.id !== e.pointerId) return;
    const clamp = (v,d) => Math.max(-d,Math.min(d,v))+'px';
    pan.pane.style.setProperty('--show-x',clamp(e.clientX-pan.x,pan.pane.clientWidth*(zoom-1)/2));
    pan.pane.style.setProperty('--show-y',clamp(e.clientY-pan.y,pan.pane.clientHeight*(zoom-1)/2));
  };
  deck.onlostpointercapture = () => { pan?.pane.classList.remove('panning'); pan = null; };
  dialog.onkeydown = e => {
    wake();
    e.stopPropagation();
    if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
    switch (e.key.toLowerCase()) {
      case 'arrowright': advance(1); break;
      case 'arrowleft': advance(-1); break;
      case 'home': advance(-items.length); break;
      case 'end': advance(items.length); break;
      case 'p': togglePlayback(); break;
      case 'c': togglePair(); break;
      case 'z': magnify.click(); break;
      case 'f': void toggleFull(e.shiftKey); break;
      case 'escape': close(); break;
      default: return;
    }
    e.preventDefault();
  };
  function close() {
    if (disposed) return;
    disposed = true;
    pause();
    document.removeEventListener('fullscreenchange',syncFull);
    clearTimeout(idle);
    clearTimeout(hintTimer);
    clear();
    if (fullscreen()) document.exitFullscreen().catch(()=>{});
    dialog.close();
    dialog.remove();
    if (origin?.isConnected) origin.focus({preventScroll:true});
  }
  dialog.oncancel = event => { event.preventDefault(); close(); };
  dialog.onclose = close;
  stage.onpointermove = stage.onfocusin = wake;
  document.addEventListener('fullscreenchange',syncFull);
  document.body.append(dialog);
  dialog.showModal();
  exit.focus({preventScroll:true});
  paint(0);
};
