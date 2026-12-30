'use strict';
/* Direct feedback only. Never attach per-card listeners or observe the whole gallery. */
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const active = new Map();
  const curve = 'cubic-bezier(.18,.74,.21,1)';
  function play(el, frames, duration, delay = 0) {
    if (!el?.isConnected || !el.animate || document.hidden || reduced.matches) return;
    active.get(el)?.cancel();
    const animation = el.animate(frames,{ duration,delay,easing:curve });
    active.set(el,animation);
    const clear=()=>{ if(active.get(el)===animation) active.delete(el); };
    animation.finished.then(clear,clear);
    return animation;
  }
  function stop() {
    for (const animation of active.values()) animation.cancel();
    active.clear();
  }
  reduced.addEventListener('change',stop);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  function acknowledge(el, on = true) {
    if(!el)return;
    const icon = el.querySelector('svg') || el;
    play(icon,on ? [{scale:'.84'}, {scale:'1.13',offset:.52}, {scale:'1'}] :
      [{scale:'1'}, {scale:'.89',offset:.38}, {scale:'1'}], on ? 238 : 176);
  }
  function tagsBefore(row) {
    if (reduced.matches || !row.isConnected || !row.childElementCount || row.childElementCount > 64) return;
    const before = new Map();
    for (const child of row.children) before.set(child.querySelector('.inspector-tag-text')?.textContent ?? null,child.getBoundingClientRect());
    return before;
  }
  function tagsAfter(row,before) {
    if (!before || !row.isConnected) return;
    const moves = [];
    for (const item of row.children) {
      const old=before.get(item.querySelector('.inspector-tag-text')?.textContent ?? null);
      const rect=item.getBoundingClientRect();
      if(!rect.width)continue;
      const x=old ? old.left-rect.left : 0, y=old ? old.top-rect.top : 4;
      if (!old || Math.abs(x)+Math.abs(y)>1) moves.push({item,x,y,old});
    }
    for (const {item,x,y,old} of moves) {
      const short = old && Math.abs(x)<96;
      play(item,[
        {translate:short ? x+'px '+y+'px':'0 4px',opacity:short?1:.28,scale:old?'1':'.95'},
        {translate:'0 0',opacity:1,scale:'1'}
      ],185);
    }
  }
  function toast(el,hide=false) {
    const opacity=active.has(el)?getComputedStyle(el).opacity:hide?'1':'0';
    return play(el,hide?[{opacity},{opacity:0,translate:'0 4px'}]:
      [{opacity,translate:'0 6px'},{opacity:1,translate:'0 0'}],hide?125:190);
  }
  function task(el,running,failed) {
    const finished=el.dataset.working==='true' && !running && !failed;
    el.dataset.working=String(!!running);
    if(finished) play(el,[{color:'var(--accent)',translate:'0 1px'},{translate:'0 -1px'},{translate:'0 0'}],260);
  }
  function rating(group,from,to) {
    if (from===to || !group || reduced.matches) return;
    const low=Math.min(from,to), high=Math.max(from,to);
    const icons=Array.from(group.querySelectorAll('.inspector-star svg')).slice(low,high);
    if(to<from)icons.reverse();
    icons.forEach((icon,i)=>play(icon,[{scale:'.84'}, {scale:to>from?'1.16':'1.04',offset:.55},{scale:'1'}],215,i*22));
  }
  function advanceCandidate(label, count, direction) {
    play(label, [{ opacity: .36, translate: direction * 8 + 'px 0' }, { opacity: 1, translate: '0 0' }], 172);
    play(count, [{ scale: '.93', opacity: .68 }, { scale: '1.04', offset: .6 }, { scale: '1', opacity: 1 }], 184);
  }
  let resultText;
  function results(container) {
    if (!container?.isConnected) return;
    const counter = document.getElementById('gallery-count');
    if (!counter) return;
    const next = counter.textContent;
    // The virtualized grid already moves matching cards. Keep the gallery
    // at full contrast and acknowledge only the committed count here.
    if (resultText === next) return;
    resultText = next;
    play(counter, [{opacity:.58,translate:'0 2px'},{opacity:1,translate:'0 0'}], 165);
  }
  // Virtualization already computes visibility. Never read image geometry,
  // animate overscan rows or allocate a second observer for the gallery.
  const visibleCards = new WeakSet();
  function cardVisible(card, on) {
    if (on) visibleCards.add(card);
    else visibleCards.delete(card);
  }
  function thumbnail(card, image) {
    if (!visibleCards.has(card) || active.size >= 12 || card.classList.contains('asset-drag-source')) return;
    play(image,[{opacity:.44,scale:'1.014'},{opacity:1,scale:'1'}],175);
  }
  function selectCard(card) {
    if (!visibleCards.has(card) || card.classList.contains('asset-drag-source')) return;
    const image = card.querySelector('.asset-picture img:not(.audio-waveform)');
    if (image) play(image,[{scale:'.985'},{scale:'1.007',offset:.59},{scale:'1'}],218);
    const caption = card.querySelector('.asset-name');
    if (caption) play(caption,[{translate:'0 1.5px',opacity:.74},{translate:'0 0',opacity:1}],150);
  }
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  const dragScale = () => clamp(window.devicePixelRatio || 1,1,2.4);
  // A single rounded surface for HTML collection drags and Explorer's native
  // bitmap. Keep the latter inside the 240px transport limit, including shadows.
  function dragSurface(image, assets, cardImage) {
    const canvas = document.createElement('canvas');
    const scale = dragScale();
    canvas.width = canvas.height = Math.round(100 * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.imageSmoothingQuality = 'high';
    const count = assets.length;
    const size = window.previewTransitions.imageSize(image);
    const ratio = size ? clamp(size.width / size.height, .62, 1.6) : .8;
    const width = 68 * Math.min(1, ratio), height = 68 / Math.max(1, ratio);
    for (let i = Math.min(2, count - 1); i >= 0; i--) {
      const pic = i ? cardImage(assets[i].id) : image;
      const source = window.previewTransitions.imageSize(pic);
      ctx.save();
      ctx.translate(48 + i * 4, 49 - i * 3);
      ctx.rotate(reduced.matches ? 0 : [-.075,.08,.22][i]);
      ctx.beginPath();
      ctx.roundRect(-width/2, -height/2, width, height, 6);
      ctx.shadowColor = '#0d111b59';
      ctx.shadowBlur = 6 * scale;
      ctx.shadowOffsetY = 3 * scale;
      ctx.fillStyle = i ? '#d9dbdf' : '#525962';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();
      if (source) {
        const factor = Math.max(width / source.width, height / source.height);
        const w = source.width * factor, h = source.height * factor;
        ctx.drawImage(pic, -w/2, -h/2, w, h);
      } else {
        ctx.fillStyle = '#f0f1f4';
        for (const y of [-6,0,6]) ctx.fillRect(-9, y, 18, 1.5);
      }
      ctx.strokeStyle = '#ffffffd9';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
    if (count > 1) {
      const label = count > 999 ? '999+' : String(count);
      ctx.font = '600 11px system-ui';
      const w = Math.max(20, 10 + ctx.measureText(label).width);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--primary');
      ctx.beginPath(); ctx.roundRect(94-w, 7, w, 20, 10); ctx.fill();
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--primary-ink');
      ctx.textAlign = 'center'; ctx.fillText(label, 94-w/2, 21);
    }
    return canvas;
  }

  function pixels(asset, canvas, image) {
    if (!window.jiancangTauriPlatform || !window.previewTransitions.imageSize(image) ||
        (image.dataset.previewPhotoId && image.dataset.previewPhotoId !== asset.id)) return null;
    // Reuse the exact preview displayed during preparation. A bounded string
    // avoids serializing and cloning up to 230,400 individual JSON numbers.
    try {
      // A cross-display drag can change scale while the copy is being prepared.
      if (!canvas || canvas.width !== Math.round(100 * dragScale())) canvas = dragSurface(image, [asset]);
      const { width, height } = canvas;
      const bytes = new Uint8Array(canvas.getContext('2d').getImageData(0, 0, width, height).data.buffer);
      let rgbaBase64;
      if (bytes.toBase64) rgbaBase64 = bytes.toBase64();
      else {
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i+8192));
        rgbaBase64 = btoa(binary);
      }
      return { width, height, rgbaBase64 };
    } catch { return null; }
  }


  // Native transfer callbacks may arrive after another press on the same card.
  // Only the newest owner can un-dim it, including offscreen virtualized cards.
  const lifted = new WeakMap();
  function lift(sources) {
    const owner = {};
    for (const source of sources) {
      lifted.set(source, owner);
      source.classList.add('asset-drag-source');
    }
    return reason => {
      for (const source of sources) {
        if (lifted.get(source) !== owner) continue;
        lifted.delete(source);
        source.classList.remove('asset-drag-source');
        if (sources.size > 8 || reduced.matches) continue;
        const photo = source.querySelector('.asset-picture img, .live-photo > img');
        if (!photo || photo.classList.contains('audio-waveform')) continue;
        const returned = ['cancel','cancelled','failed','released','release','unavailable'].includes(reason);
        play(photo, returned ? [
          {scale:'.964'}, {scale:'1.012',offset:.62}, {scale:'1'}
        ] : [{scale:'.988'}, {scale:'1'}],returned ? 240 : 170);
      }
    };
  }
  const drag = Object.freeze({surface:dragSurface,pixels,lift});

  // Bounded timings only, held in RAM. Never retain asset keys or drag tickets.
  const timings = [];
  const phases = new Set(['press','lift','over-search','over-collection','leave','prepare','native','ready','unavailable','release','released',
    'search','collection','cancel','failed','cancelled','dropped','completed']);
  function gesture(start = performance.now()) {
    const entry = [['press', 0]];
    timings.push(entry);
    if (timings.length > 16) timings.shift();
    const mark = name => {
      if (entry.length === 32) entry.splice(2,1);
      entry.push([phases.has(name) ? name : 'end', Math.round(performance.now()-start)]);
    };
    mark('lift');
    return mark;
  }
  function reflow(rows) {
    if (reduced.matches) return;
    for (const [row] of rows) active.get(row)?.cancel();
    const changes = rows.filter(([row]) => row.isConnected).map(([row,y]) =>
      [row, Math.max(-96, Math.min(96, y - row.getBoundingClientRect().top))]);
    for (const [row,dy] of changes) if (Math.abs(dy) > 1) {
      play(row, [{ translate: '0 ' + dy + 'px' }, { translate: '0 0' }], 205);
    }
  }
  const enter = row => play(row, [{ opacity: 0, translate: '0 -5px' }, { opacity: 1, translate: '0 0' }], 178);
  const turn = (icon, open) => play(icon, [{ rotate: open ? '-80deg' : '80deg' }, { rotate: '0deg' }], 187);
  const density = document.getElementById('interface-density');
  if (density) {
    const key = 'jiancang.interface.density';
    try { if (localStorage.getItem(key) === 'compact') density.value = 'compact'; } catch {}
    document.documentElement.dataset.density = density.value;
    density.addEventListener('change', () => {
      document.documentElement.dataset.density = density.value;
      try { localStorage.setItem(key, density.value); } catch {}
      results(document.getElementById('collection-tree'));
    });
  }
  // One reversible indicator per group, including menus built on demand.
  document.addEventListener('click', event => {
    if (reduced.matches || !(event.target instanceof Element)) return;
    const tab = event.target.closest('.curation-modes button,[role=tab]');
    if (!tab?.parentElement) return;
    const previous = tab.parentElement.querySelector('[aria-pressed=true],[aria-selected=true]');
    if (!previous || previous === tab) return;
    const from = previous.getBoundingClientRect();
    requestAnimationFrame(() => {
      if (!tab.isConnected || !tab.matches('[aria-pressed=true],[aria-selected=true]')) return;
      const to = tab.getBoundingClientRect();
      if (to.width && Math.abs(from.y-to.y)<2)
        play(tab.querySelector('svg') || tab, [{ opacity:.58, translate:(from.x<to.x?'-4':'4')+'px 0' },{ opacity:1, translate:'0 0' }],155);
    });
  },true);
  const nativeDisclosure = typeof CSS !== 'undefined' && CSS.supports('interpolate-size:allow-keywords') && CSS.supports('selector(details::details-content)');
  document.addEventListener('toggle', event => {
    if (nativeDisclosure) return;
    const d = event.target;
    if (d instanceof HTMLDetailsElement && d.open && d.closest('dialog,.preview-panel,.sidebar')) {
      for (const child of [...d.children].slice(1,9)) enter(child);
    }
  },true);
  window.jcInteractions = { advanceCandidate, cardVisible, thumbnail, selectCard, drag, enter, turn, reflow, gesture, dragTimings: () => structuredClone(timings), acknowledge,tagsBefore,tagsAfter,toast,task,rating,results };
})();
