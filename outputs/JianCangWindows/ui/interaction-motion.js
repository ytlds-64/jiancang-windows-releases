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
  window.jcInteractions = { acknowledge,tagsBefore,tagsAfter,toast,task,rating,results };
})();
