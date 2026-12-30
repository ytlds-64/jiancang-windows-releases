'use strict';

// Capture only the pixels' inputs. No old DOM, listeners, live regions, or
// clipboard commands travel with an inspector selection.
const inspectorColorMotion = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const plots = new WeakMap();
  const frames = new WeakMap();
  const duration = 218;
  const easing = 'cubic-bezier(.333333,1,.666667,1)';
  const keys = ['red', 'green', 'blue', 'luma'];
  const colors = ['#fa7767', '#50ba85', '#6685ed', '#929299'];

  const animations = new Set();
  function animate(el, keyframes, duration, cleanup) {
    if (reduced.matches || document.hidden) return cleanup?.();
    const animation = el.animate(keyframes,{duration,easing});
    animations.add(animation);
    const clear = () => { animations.delete(animation); cleanup?.(); };
    animation.finished.then(clear,clear);
  }
  function settle() {
    if (reduced.matches || document.hidden) {
      for (const animation of animations) animation.cancel();
    }
  }
  reduced.addEventListener('change',settle);
  document.addEventListener('visibilitychange',settle);

  function opacity(el) {
    return el?.isConnected ? Number(getComputedStyle(el).opacity) : 1;
  }

  function stop(panel) {
    const id = frames.get(panel);
    if (id !== undefined) cancelAnimationFrame(id);
    frames.delete(panel);
  }

  function capture(root, changed) {
    if (!changed) return;
    const panel = root.querySelector('.tone-histogram');
    if (panel) stop(panel);
    const plot = panel?.open && plots.get(panel);
    const mode = panel?.querySelector('select')?.value || 'rgb';
    if (reduced.matches || document.hidden || root.hidden) return {mode};
    const palette = root.querySelector('.inspector-palette');
    const plotAlpha = panel?.hasAttribute('aria-busy') ? opacity(panel.querySelector('canvas')) : 1;
    const swatchAlpha = opacity(palette?.querySelector('.inspector-color-seed'));
    const swatches = palette ? Array.from(palette.querySelectorAll(':scope > .inspector-swatch, :scope > .inspector-color-seed'),
      item => getComputedStyle(item).backgroundColor) : [];
    const stats = plot ? Array.from(panel.querySelectorAll('[role=status] span'), el => el.textContent) : [];
    return {mode, plot:plotAlpha && plot, plotAlpha, stats, swatches:swatchAlpha ? swatches : [], swatchAlpha};
  }

  function holdSwatches(row, swatches, alpha = 1) {
    for (const color of swatches) {
      const seed = document.createElement('span');
      seed.className = 'inspector-color-seed';
      seed.setAttribute('aria-hidden', 'true');
      seed.style.backgroundColor = color;
      if (alpha < 1) seed.style.opacity = alpha;
      row.append(seed);
    }
  }

  function colorize(row, before, alpha) {
    if (!before?.length || !alpha || reduced.matches) return;
    row.classList.add('has-color-frame');
    const items = row.querySelectorAll('.inspector-swatch');
    // Right-align slots like the layout. A different swatch count must not
    // change which color the user can click or copy.
    const offset = before.length - items.length;
    items.forEach((item, i) => {
      const color = before[i + offset];
      animate(item, color
        ? [{backgroundColor:color,opacity:alpha}, {backgroundColor:item.style.backgroundColor,opacity:1}]
        : [{opacity:0, scale:'.87'}, {opacity:1, scale:'1'}], duration);
    });
    if (offset > 0) {
      const tail = document.createElement('span');
      tail.className = 'inspector-color-tail';
      holdSwatches(tail, before.slice(0, offset));
      row.prepend(tail);
      animate(tail,[{opacity:alpha}, {opacity:0, scale:'.9'}],136,() => tail.remove());
    }
  }

  // Normalize at each endpoint, never against an intermediate peak.
  // Each row carries 64 displayed heights and its opacity.
  function plotFor(bins, mode) {
    const rgb = mode === 'rgb';
    const active = rgb ? [0,1,2] : [keys.indexOf(mode)];
    const peak = Math.max(...active.map(c => Math.max(...bins[c])));
    return {mode, rows:bins.map((counts, c) => {
      const row = new Float64Array(counts.length + 1);
      if (active.includes(c)) {
        for (let i=0; i<counts.length; i++) row[i] = counts[i]/peak;
        row[counts.length] = rgb ? .44 : 1;
      }
      return row;
    })};
  }

  function pathFor(row, {width,height}) {
    const length = row.length - 1;
    const step = width/length;
    const ys = row.subarray(0,length).map(value => height - (height - 5)*value);
    // Monotone interpolation passes through bin centers without inventing peaks.
    const slopes = ys.map((y, i) => {
      const left = y - ys[i-1], right = ys[i+1] - y;
      return left * right > 0 ? 2 * left * right / (left + right) : 0;
    });
    const path = new Path2D();
    path.moveTo(0, height);
    path.lineTo(0, ys[0]);
    path.lineTo(step / 2, ys[0]);
    for (let i = 1; i < ys.length; i++) {
      const x = (i + .5) * step;
      path.bezierCurveTo(x - step * 2/3, ys[i-1] + slopes[i-1]/3,
        x - step/3, ys[i] - slopes[i]/3, x, ys[i]);
    }
    path.lineTo(width, ys[length-1]);
    path.lineTo(width, height);
    path.closePath();
    return path;
  }

  function paint(ctx, plot, paths) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    paths?.clear();
    plot.rows.forEach((row, c) => {
      const alpha = row[row.length-1];
      if (!alpha) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colors[c];
      const path = pathFor(row,ctx.canvas);
      ctx.fill(path);
      if (plot.mode === 'rgb' && c < 3) paths?.set(keys[c], path);
    });
    ctx.restore();
  }

  function draw(panel, ctx, paths, target) {
    stop(panel);
    const before = plots.get(panel);
    // On restoring RGB, accept a second click on any returning channel
    // even if that channel has only just started growing back into view.
    const restoring = before && before.mode !== 'rgb' && target.mode === 'rgb';
    if (restoring) {
      paths.clear();
      for (let c=0; c<3; c++) paths.set(keys[c],pathFor(target.rows[c],ctx.canvas));
    }
    const render = frame => {
      plots.set(panel, frame);
      paint(ctx, frame, restoring ? null : paths);
    };
    if (!before || reduced.matches || document.hidden || !panel.open) {
      render(target);
      return;
    }
    // Equivalent to the swatches' CSS Bézier. New input resumes from the last
    // frame drawn, even if the old transition was interrupted halfway through.
    const time = before.mode === target.mode ? duration : 148;
    const start = performance.now();
    function tick(now) {
      frames.delete(panel);
      if (!panel.isConnected) return;
      if (now-start >= time || !panel.open || reduced.matches || document.hidden) {
        render(target);
        return;
      }
      const t = 1 - (1 - Math.max(0,now-start)/time)**3;
      render({mode:target.mode, rows:target.rows.map((row, c) => {
        const from = before.rows[c];
        return row.map((value, i) => from[i] + (value-from[i])*t);
      })});
      frames.set(panel, requestAnimationFrame(tick));
    }
    frames.set(panel, requestAnimationFrame(tick));
  }

  function discard(panel) {
    stop(panel);
    plots.delete(panel);
  }
  // After a long read the previous image has faded away. Do not replay
  // its peaks when the target finally arrives.
  function resume(panel, canvas, status) {
    const alpha = opacity(canvas);
    canvas.style.removeProperty('opacity');
    status.style.removeProperty('opacity');
    if (!alpha) {
      discard(panel);
      panel.classList.remove('has-color-frame');
    } else if (alpha < 1) animate(canvas, [{opacity:alpha},{opacity:1}],duration);
    animate(status,[{opacity:Math.min(alpha,.45)}, {opacity:1}],160);
  }
  return {capture, holdSwatches, colorize, opacity, resume, plotFor, draw, discard, keys, colors};
})();

function captureInspectorColors(root, changed) {
  return inspectorColorMotion.capture(root, changed);
}
