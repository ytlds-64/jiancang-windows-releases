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
  function results(container) {
    if (reduced.matches || !container?.isConnected) return;
    // Keep the grid visible and its scroll anchor stationary while typing.
    play(container,[{opacity:.86},{opacity:1}],175);
  }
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
  document.addEventListener('toggle', event => {
    const d = event.target;
    if (d instanceof HTMLDetailsElement && d.open && d.closest('dialog,.preview-panel,.sidebar')) {
      for (const child of [...d.children].slice(1,9)) enter(child);
    }
  },true);
  window.jcInteractions = { enter, turn, reflow, gesture, dragTimings: () => structuredClone(timings), acknowledge,tagsBefore,tagsAfter,toast,task,rating,results };
})();
