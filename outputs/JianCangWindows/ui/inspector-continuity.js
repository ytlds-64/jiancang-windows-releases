'use strict';

// The live form always belongs to the selection. Only pixels and geometry can
// cross the boundary, never a duplicate input, handler, link or clipboard value.
window.inspectorContinuity = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ease = 'cubic-bezier(.22,.75,.24,1)';
  const running = new Set();
  const pending = new WeakMap();
  function animate(element, frames, duration, onFinish) {
    if (!element?.isConnected || reduced.matches || document.hidden) {
      onFinish?.();
      return;
    }
    const animation = element.animate(frames, { duration, easing:ease });
    running.add(animation);
    const clear = () => { running.delete(animation); onFinish?.(); };
    animation.finished.then(clear, clear);
  }
  function stop() {
    for (const a of running) a.cancel();
    running.clear();
  }
  reduced.addEventListener('change',stop);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) stop(); });

  const rows = ['.inspector-field-name','.a2-metrics','.inspector-collections',
    '.inspector-field-tags','.inspector-field-note','.a2-edit-note','.inspector-palette',
    '.a2-rate','.tone-histogram','.inspector-field-sourceURL','.source-tools','details.info'];
  function fields(body) {
    const values = new Map();
    for (const item of body.querySelectorAll('#inspector-name,#inspector-note,#inspector-sourceURL,'+
      '.inspector-membership,.inspector-tags,.a2-metrics dd,#inspector-quick-favorite,.inspector-rating')) {
      const label = item.matches('dd') ? item.previousElementSibling?.textContent : null;
      const key = item.id || label || item.classList[0];
      const value = item.value ?? item.dataset.value ?? item.getAttribute('aria-pressed') ?? item.textContent;
      values.set(key,{item, value});
    }
    return values;
  }
  function readRows(body) {
    const cells = new Map();
    for (const selector of rows) {
      const el=body.querySelector(selector);
      if (!el || el.hidden) continue;
      const box=el.getBoundingClientRect();
      if (box.height) cells.set(selector,{el,box});
    }
    return cells;
  }
  function capture(panel, nextId, keepPhoto) {
    const body=panel.querySelector('.inspector-body:not(.inspector-selection)');
    const show=panel.dataset.inspectedAsset && panel.dataset.inspectedAsset!==nextId &&
      !panel.hidden && !reduced.matches && !document.hidden && body;
    if (!show) return null;
    // Read displayed positions before cancelling an interrupted transition.
    const offsets = readRows(body);
    const values = new Map([...fields(body)].map(([k,v])=>[k,v.value]));
    const stage=body.querySelector('.preview-stage');
    const image=stage?.querySelector(':scope > img:not([hidden]),:scope > canvas[data-preview-seed]');
    const bitmap = keepPhoto && panel.scrollTop < 2 && image && window.previewTransitions.copyImage(image,480);
    const snapshot={offsets, values, bitmap, rect:bitmap && stage.getBoundingClientRect(), scroll:panel.scrollTop};
    stop();
    return snapshot;
  }
  function changed(item) {
    if (!item || item.matches(':focus,:focus-within')) return;
    animate(item,[{opacity:.43,translate:'-2px 0'},{opacity:1,translate:'0 0'}],165);
  }
  function apply(panel, body, from) {
    if (!from || reduced.matches || document.hidden || panel.hidden) return;
    const current=readRows(body);
    const values=fields(body);
    const origin=body.getBoundingClientRect();
    const stage=body.querySelector('.preview-stage');
    const reset=Math.abs(panel.scrollTop-from.scroll)>1;
    if (from.bitmap && !reset && stage && !stage.hidden &&
      !stage.querySelector('.media-message,.offline-preview') && !stage.querySelector('video,audio')) {
      const {bitmap,rect}=from;
      bitmap.className='detail-outgoing-photo';
      bitmap.setAttribute('aria-hidden','true');
      Object.assign(bitmap.style,{left:(rect.left-origin.left)+'px',top:(rect.top-origin.top)+'px',
        width:rect.width+'px',height:rect.height+'px'});
      body.append(bitmap);
      animate(bitmap,[{opacity:1,scale:'1'},{opacity:0,scale:'.976'}],185,()=>bitmap.remove());
    }
    for (const [key,{el,box}] of current) {
      const prev=from.offsets.get(key)?.box;
      if (!prev || reset) {
        if (key!=='.tone-histogram' && key!=='.inspector-palette') animate(el,[{opacity:.55},{opacity:1}],155);
        continue;
      }
      const delta=prev.top-box.top;
      const grow=box.height-prev.height;
      if (Math.abs(delta)<.6 && grow<1) continue;
      const a={}, b={};
      if (Math.abs(delta)>=.6) {
        a.transform='translateY('+Math.max(-160,Math.min(160,delta))+'px)';
        b.transform='translateY(0)';
      }
      if (grow>1 && (key==='.inspector-field-tags' || key==='.inspector-field-note' || key==='.inspector-field-name')) {
        a.clipPath='inset(0 0 '+grow+'px 0)';
        b.clipPath='inset(0 0 0 0)';
      }
      if (a.transform || a.clipPath) animate(el,[a,b],205);
    }
    if (!reset) for (const [key,{item,value}] of values) {
      if (from.values.get(key)!==value) changed(item);
    }
  }
  // A small preview can be available much sooner than the full-size image.
  // Load each URL at most once. Never attach a callback from a previous item.
  function clear(stage) {
    const request=pending.get(stage);
    if (!request) return;
    pending.delete(stage);
    clearTimeout(request.hint);
    clearTimeout(request.limit);
    stage.removeAttribute('aria-busy');
  }
  function photo(stage,asset,seed,original,thumbnail,callbacks) {
    clear(stage);
    const req={};
    pending.set(stage,req);
    const current=()=>pending.get(stage)===req && callbacks.active();
    let displayed=seed, failedOriginal=false, readingThumb=false;
    const present=(image,full)=>{
      if (!current()) return;
      image.dataset.previewPhotoId=asset.id;
      if (full) image.dataset.previewOriginal='true';
      const underneath=displayed;
      displayed=image;
      clearTimeout(req.hint);
      stage.removeAttribute('aria-busy');
      if (underneath && underneath!==image && !reduced.matches) {
        underneath.classList.add('inspector-photo-underlay');
        stage.replaceChildren(image,underneath);
        animate(image,[{opacity:0},{opacity:1}],135,()=>underneath.remove());
      } else {
        stage.replaceChildren(image);
        if (!underneath) animate(image,[{opacity:.22},{opacity:1}],155);
      }
      callbacks.ready(image,full);
    };
    const fail=()=>{
      if (!current()) return;
      clear(stage);
      if (!displayed) callbacks.failed();
    };
    if (seed) {
      for(const a of seed.getAnimations()) a.cancel();
      seed.classList.remove('inspector-photo-underlay');
      stage.replaceChildren(seed);
      callbacks.ready(seed,false);
    } else {
      stage.replaceChildren();
      req.hint=setTimeout(()=>{ if(current()&&!displayed) stage.setAttribute('aria-busy','true'); },480);
      if (thumbnail && thumbnail!==original) {
        readingThumb=true;
        callbacks.read(thumbnail,img=>{
          if (!current()) return;
          readingThumb=false;
          present(img,false);
          if(failedOriginal) clear(stage);
        },()=>{ readingThumb=false; if(failedOriginal) fail(); });
      }
    }
    req.limit=setTimeout(fail,20000);
    callbacks.read(original,img=>{
      if (!current()) return;
      present(img,true);
      clear(stage);
    },()=>{
      if (!current()) return;
      failedOriginal=true;
      if (!readingThumb) fail();
    });
  }
  return {capture,apply,changed,photo,clear};
})();
