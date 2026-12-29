'use strict';

// Ordinary stash entries remain plain catalog IDs. A still belongs to a
// particular original revision, not to a mutable name or filesystem path.
(() => {
  const prefix = '@jc:frame:1:';
  const batchSize = 60;
  function frameKey(id, seconds, revision) {
    if (!id || !Number.isFinite(seconds) || seconds < 0 || !revision) throw Error('无效的视频位置');
    return prefix + JSON.stringify([id, Math.round(seconds * 1e6), revision]);
  }
  function parseFrame(key) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) return null;
    try {
      const [id, us, revision] = JSON.parse(key.slice(prefix.length));
      if (typeof id === 'string' && id && Number.isSafeInteger(us) && us >= 0 &&
          typeof revision === 'string' && revision) return { id, seconds:us/1e6, revision };
    } catch {}
    return null;
  }
  function clock(seconds) {
    const ms = Math.round(seconds * 1000);
    const two = value => String(value).padStart(2, '0');
    const h = Math.floor(ms/3600000);
    return (h ? two(h) + ':' : '') + two(Math.floor(ms/60000)%60) + ':' + two(Math.floor(ms/1000)%60)
      + '.' + String(ms%1000).padStart(3, '0');
  }
  const original = key => parseFrame(key)?.id ?? key;
  const number = n => String(n).padStart(2,'0');
  const split = (rows, size) => Array.from({length: Math.ceil(rows.length / size)}, (_, i) =>
    rows.slice(i * size, (i+1) * size));
  const batches = rows => split(rows, batchSize);
  function snapshot(ids, lookup, revision) {
    return ids.map((key, i) => {
      const shot = parseFrame(key);
      const asset = lookup(shot?.id ?? key);
      return { key, n:i+1, a:asset, t:shot?.seconds ?? 0, revision:shot?.revision ?? (asset && revision(asset)) };
    });
  }
  function issue(row, asset, revision) {
    if (!row.a || !asset || !asset.available) return '原件不可用';
    if (asset.kind !== row.a.kind || revision(asset) !== row.revision) return '原件已变化';
    if (!['image','video'].includes(asset.kind)) return '仅支持图片和视频';
    if (asset.kind === 'video' && asset.duration > 0 && row.t >= asset.duration) return '超出视频时长';
    return '';
  }

  // One projection is used for both the screen proof and final output.
  // Preview pages never retain decoded originals or a full-size export.
  async function draw(rows, prefs, page, signal, read, preview = false) {
    const { cols, gap, title, mark, dark, fields } = prefs;
    const height = 100 + Math.ceil(rows.length / cols) * 340;
    if (height > 14000) throw Error('长图过高，请增加列数或使用 PDF');
    const canvas = document.createElement('canvas');
    const scale = preview ? .6 : 1;
    canvas.width = 1600 * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('暂时无法绘制，请缩小批次或重试');
    ctx.scale(scale, scale);
    ctx.fillStyle = dark ? '#202124' : '#fff';
    ctx.fillRect(0, 0, 1600, height);
    ctx.fillStyle = dark ? '#fff' : '#222';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(title, 32, 57, 1040);
    ctx.font = '22px sans-serif';
    ctx.fillText(new Date().toLocaleDateString() + '    ' + page, 1240, 57);
    const failures = [], clips = [];
    try {
      for (const [j, row] of rows.entries()) {
        signal.throwIfAborted();
        const { a, t, n } = row;
        const w = 1540 / cols - gap;
        const x = 30 + j % cols * (w + gap);
        const y = 90 + Math.floor(j / cols) * 340;
        try {
          const im = await read(row, signal);
          signal.throwIfAborted();
          const s = Math.min(w / im.width, 250 / im.height);
          ctx.drawImage(im, x+(w-im.width*s)/2, y+(250-im.height*s)/2, im.width*s, im.height*s);
        } catch (error) {
          signal.throwIfAborted();
          const reason = error?.message || '读取失败';
          if (!preview) throw Object.assign(Error(number(n) + ' · ' + reason), { row });
          failures.push(row);
          ctx.save();
          ctx.fillStyle = dark ? '#363638' : '#f4f4f5';
          ctx.fillRect(x,y,w,250);
          ctx.restore();
          ctx.fillText(reason, x+15, y+132, w-30);
          ctx.fillText(number(n), x, y+279, w);
          continue;
        }
        if (mark) {
          ctx.save();
          ctx.fillStyle='rgba(0,0,0,.5)';
          ctx.fillRect(x,y+210,w,40);
          ctx.fillStyle='white';
          ctx.fillText(mark,x+8,y+238,w-16);
          ctx.restore();
        }
        const top = [fields ? number(n) : String(n)];
        if (!fields || fields.name) top.push(a.name);
        if (!fields || fields.rating) top.push('★'+(a.rating||0));
        const bottom = [];
        if (a.kind === 'video') {
          if (!fields || fields.time) bottom.push(clock(t));
          if (preview) clips.push({row, x:x / 1600, y:y / height, w:w / 1600, h:250 / height});
        }
        if (!fields || fields.note) bottom.push((a.note||'').slice(0,70));
        ctx.fillText(top.join('  '), x, y+279, w);
        ctx.fillText(bottom.join('  '), x, y+307, w);
      }
      return {canvas, failures, clips};
    } catch (error) { canvas.width=0; throw error; }
  }

  async function render(rows, prefs, format, signal, read) {
    const pages = [];
    const groups = format === 'png' ? [rows] : split(rows,prefs.cols * 4);
    for (const [i, part] of groups.entries()) {
      const { canvas } = await draw(part, prefs, i+1, signal, read);
      try {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', .91));
        if (!blob) throw Error('无法生成样张');
        pages.push({width:canvas.width, height:canvas.height, data:new Uint8Array(await blob.arrayBuffer())});
      } finally { canvas.width=0; }
    }
    signal.throwIfAborted();
    return format === 'png' ? {name:prefs.title,format,data:pages[0].data} : {name:prefs.title,format,pages};
  }

  function open({ids, lookup, revision, load, source, save, button}) {
    const rows = snapshot(ids,lookup,revision);
    if (!rows.length) return;
    const make = (tag, cls = '', text = '') => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const modal = make('dialog','pick-sheet');
    modal.setAttribute('aria-label','暂存样张');
    const top = make('header','sheet-top');
    const title = make('input','sheet-title');
    title.value = '选片样张';
    title.maxLength = 100;
    title.setAttribute('aria-label','样张标题');
    const count = make('span','sheet-count');
    const present = button('只看作品','expand','sheet-present');
    const close = button('关闭样张','close','sheet-close');
    top.append(title,count,present,close);
    const settings = make('fieldset','sheet-settings');
    function select(label, options) {
      const group = make('label','',label);
      const el = make('select');
      options.forEach(value => el.add(new Option(String(value),String(value))));
      group.append(el);
      settings.append(group);
      return el;
    }
    const cols = select('每行',[3,2,4,5]);
    const gap = select('间距',[12,0,24]);
    const mark = make('input','sheet-mark');
    mark.placeholder = '水印';
    mark.maxLength = 100;
    mark.setAttribute('aria-label','水印');
    settings.append(mark);
    function check(label) {
      const group = make('label');
      const el = make('input');
      el.type = 'checkbox';
      group.append(el,document.createTextNode(label));
      settings.append(group);
      return el;
    }
    const dark = check('深色');
    const name = check('文件名'), rating = check('评分'), note = check('备注'), time = check('时间码');
    time.parentElement.hidden = !rows.some(r => r.a?.kind === 'video');
    const prefs = () => ({title:title.value.trim() || '选片样张', mark:mark.value, cols:+cols.value,
      gap:+gap.value, dark:dark.checked, fields:{name:name.checked,rating:rating.checked,note:note.checked,time:time.checked}});
    const stage = make('div','sheet-stage');
    stage.tabIndex = -1;
    stage.autofocus = true;
    stage.setAttribute('aria-label','样张预览，左右方向键换页');
    const paper = make('div','sheet-paper');
    stage.append(paper);
    const footer = make('footer','sheet-actions');
    const prev = button('上一页','chevronLeft','sheet-prev'), next = button('下一页','chevronRight','sheet-next');
    const page = make('span','sheet-page');
    const status = make('span','sheet-status');
    status.setAttribute('role','status');
    const retry = make('button','text-button sheet-retry','重试');
    const skip = make('button','text-button sheet-skip','跳过缺图');
    const restore = make('button','text-button sheet-restore','恢复');
    const png = make('button','text-button sheet-png','长图 PNG');
    const pdf = make('button','primary-button sheet-pdf','分页 PDF');
    footer.append(prev,page,next,status,retry,skip,restore,png,pdf);
    const exit = button('退出展示','close','sheet-exit');
    const review = make('div','sheet-review');
    const back = make('button','text-button','返回样张');
    review.hidden = true;
    review.append(back);
    modal.append(top,settings,stage,footer,exit,review);
    let current = 0, pending, timer, failures = [], busy = false, showing = false, activeClip;
    const skipped = new Set();
    let confirmation;
    function resetConfirmation() {
      confirmation = null;
      png.textContent = '长图 PNG';
      pdf.textContent = '分页 PDF';
    }
    const included = () => rows.filter(r => !skipped.has(r.key));
    const pages = () => batches(included()).flatMap(batch => split(batch,+cols.value * 4));
    function info(message) { status.textContent = message; status.title = message; }
    async function read(row, signal) {
      const a = lookup(original(row.key));
      const reason = issue(row,a,revision);
      if (reason) throw Error(reason);
      try {
        const im = await load(a,row.t,signal);
        const change = issue(row,lookup(a.id),revision);
        if (change) throw Error(change);
        return im;
      } catch (error) {
        signal.throwIfAborted();
        throw Error(issue(row,lookup(a.id),revision) || (a.kind === 'video' ? '无法取帧' : '无法读取图片'));
      }
    }
    function watch(row, chip) {
      if (busy || activeClip) return;
      const a = lookup(original(row.key));
      const reason = issue(row,a,revision);
      if (reason) { info(reason); return; }
      activeClip = chip;
      top.inert = settings.inert = stage.inert = footer.inert = true;
      const video = make('video');
      video.controls = true;
      video.preload = 'auto';
      video.onloadedmetadata = () => { video.currentTime = row.t; };
      video.onerror = () => { back.textContent = '无法播放 · 返回样张'; };
      video.src = source(a);
      review.prepend(video);
      review.hidden = false;
      back.focus({preventScroll:true});
    }
    function stop() {
      const video = review.querySelector('video');
      if (!video) return;
      video.onerror = video.onloadedmetadata = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      review.hidden = true;
      top.inert = settings.inert = stage.inert = footer.inert = false;
      back.textContent = '返回样张';
      activeClip?.focus({preventScroll:true});
      activeClip = null;
    }
    back.onclick = stop;
    function setBusy(value) {
      busy = value;
      title.disabled = settings.disabled = present.disabled = restore.disabled = value;
      prev.disabled = value || current === 0;
      next.disabled = value || current+1 >= pages().length;
      png.disabled = pdf.disabled = value || !!failures.length || !included().length;
    }
    function paint(debounce = 0, anchor = null) {
      if (busy) return;
      clearTimeout(timer);
      pending?.abort();
      resetConfirmation();
      const { signal } = pending = new AbortController();
      const all = pages();
      if (anchor) {
        const index = all.findIndex(chunk => chunk.includes(anchor));
        if (index !== -1) current = index;
      }
      current = Math.min(current,all.length-1);
      const part = all[current];
      const total = included().length;
      count.textContent = total + ' 项' + (total > batchSize ? ' · 分 ' + Math.ceil(total/batchSize) + ' 批保存' : '');
      page.textContent = (current+1) + ' / ' + all.length;
      failures = [];
      setBusy(false);
      retry.hidden = skip.hidden = true;
      restore.hidden = !skipped.size;
      png.disabled = pdf.disabled = true;
      paper.inert = true;
      info('正在排版…');
      timer = setTimeout(async () => {
        try {
          const result = await draw(part,prefs(),current+1,signal,read,true);
          if (signal.aborted) return;
          const old = paper.querySelector('canvas');
          paper.replaceChildren(result.canvas);
          if (old) old.width = 0;
          paper.style.aspectRatio = result.canvas.width + ' / ' + result.canvas.height;
          for (const clip of result.clips) {
            const chip = make('button','sheet-time','▶ ' + clock(clip.row.t));
            chip.title = '回看原视频 · ' + clip.row.a.name;
            chip.style.left = (clip.x+clip.w/2)*100+'%';
            chip.style.top = (clip.y+clip.h)*100+'%';
            chip.onclick = () => watch(clip.row,chip);
            paper.append(chip);
          }
          paper.inert = false;
          failures = result.failures;
          retry.hidden = !failures.length;
          skip.hidden = !failures.length || failures.length === total;
          skip.textContent = '跳过 ' + failures.length + ' 项';
          info(failures.length ? '第 '+failures.map(r=>number(r.n)).join('、')+' 项异常' :
            skipped.size ? '已跳过 '+skipped.size+' 项，编号保留' : '');
          setBusy(false);
        } catch (error) { if (!signal.aborted) { info(error.message); retry.hidden = false; } }
      },debounce);
    }
    async function exportAs(format) {
      const groups = batches(included());
      if (groups.length > 1 && confirmation !== format) {
        resetConfirmation();
        confirmation = format;
        (format === 'png' ? png : pdf).textContent = '确认分批保存 '+ format.toUpperCase();
        info('前 '+(groups.length-1)+' 批各 60 项，末批 '+groups.at(-1).length+' 项');
        return;
      }
      resetConfirmation();
      const settings = prefs();
      const {signal} = pending = new AbortController();
      setBusy(true);
      try {
        for (const [i, group] of groups.entries()) {
          info('正在生成 '+ (i+1) + ' / ' + groups.length);
          const label = settings.title + (groups.length > 1 ? '-'+number(i+1) : '');
          const data = await render(group,{...settings,title:label},format,signal,read);
          signal.throwIfAborted();
          const result = await save(data);
          signal.throwIfAborted();
          if (result?.cancelled) { info(i ? '已保存 '+i+' 批，后续已取消' : '已取消'); return; }
          if (!result?.ok && result !== true) throw Error(result?.message || '保存失败，请重试');
        }
        info('已导出 '+included().length+' 项');
      } catch (error) {
        if (signal.aborted) return;
        if (error.row) { setBusy(false); paint(0,error.row); }
        else info(error.message);
      } finally { setBusy(false); }
    }
    function step(by) {
      if (busy || activeClip || current+by < 0 || current+by >= pages().length) return;
      current += by;
      paint();
    }
    let anchor;
    cols.onfocus = () => { anchor = pages()[current]?.[0]; };
    settings.oninput = e => paint(100,e.target===cols ? anchor : null);
    title.oninput = () => paint(120);
    retry.onclick = () => paint();
    skip.onclick = () => { for (const r of failures) skipped.add(r.key); paint(); };
    restore.onclick = () => { skipped.clear(); paint(); };
    png.onclick = () => exportAs('png');
    pdf.onclick = () => exportAs('pdf');
    prev.onclick = () => step(-1);
    next.onclick = () => step(1);
    function view(value) {
      showing = value;
      modal.classList.toggle('is-presenting',value);
      (value ? exit : present).focus({preventScroll:true});
    }
    present.onclick = () => view(true);
    exit.onclick = () => view(false);
    close.onclick = () => modal.close();
    modal.oncancel = e => {
      if (activeClip) { e.preventDefault(); stop(); }
      else if (showing) { e.preventDefault(); view(false); }
    };
    modal.onkeydown = e => {
      e.stopPropagation();
      if (activeClip || e.target.closest('input, select') || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
    };
    let swipe;
    stage.addEventListener('pointerdown',e => {
      if (e.isPrimary && e.pointerType === 'touch') swipe = { id:e.pointerId, x:e.clientX, y:e.clientY };
    });
    stage.addEventListener('pointerup',e => {
      if (e.pointerId !== swipe?.id) return;
      const dx = e.clientX-swipe.x, dy = e.clientY-swipe.y;
      swipe = null;
      if (Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.4) step(dx<0 ? 1 : -1);
    });
    stage.addEventListener('pointercancel',() => { swipe = null; });
    modal.onclose = () => {
      clearTimeout(timer);
      pending?.abort();
      stop();
      modal.remove();
    };
    document.body.append(modal);
    modal.showModal();
    paint();
  }
  const api = { frameKey, parseFrame, original, clock, snapshot, issue, batches, open, render };
  if (typeof window === 'object') window.jcPickSheet = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
