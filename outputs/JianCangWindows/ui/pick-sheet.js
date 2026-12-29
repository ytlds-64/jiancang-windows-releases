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

  function open({ids, lookup, revision, load, source, save, button, replaceFrame}) {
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
    page.title = '预览页码';
    const status = make('span','sheet-status');
    status.setAttribute('role','status');
    const verify = button('检查全部原图和视频帧','check','sheet-verify');
    verify.append(document.createTextNode('检查全部'));
    const undo = button('撤销换帧','undo','sheet-undo');
    const halt = make('button','text-button sheet-halt','停止');
    const restore = make('button','text-button sheet-restore','恢复跳过项');
    const png = make('button','text-button sheet-png','长图 PNG');
    const pdf = make('button','primary-button sheet-pdf','分页 PDF');
    const meter = make('div','sheet-meter');
    meter.setAttribute('aria-hidden','true');
    stage.append(meter);
    footer.append(prev,page,next,status,undo,restore,halt,verify,png,pdf);
    const bottom = make('div','sheet-bottom');
    const audit = make('div','sheet-audit');
    const issueCount = make('span','sheet-issue-count');
    const locate = make('button','text-button sheet-locate');
    const other = button('下一处异常','chevronRight','sheet-other');
    const retry = make('button','text-button sheet-retry','重试');
    const skip = make('button','text-button sheet-skip');
    audit.append(issueCount,locate,other,retry,skip);
    bottom.append(audit,footer);
    const exit = button('退出展示','close','sheet-exit');
    const review = make('div','sheet-review');
    const reviewControls = make('div','sheet-review-controls');
    const back = make('button','text-button','返回样张');
    const replace = make('button','primary-button sheet-replace');
    const position = make('span','sheet-position');
    position.setAttribute('role','status');
    reviewControls.append(back,position,replace);
    review.hidden = true;
    review.append(reviewControls);
    modal.append(top,settings,stage,bottom,exit,review);
    let current = 0, pending, timer, busy = false, showing = false, activeClip, painting = false;
    let confirmation, checkpoint, target, notice = '';
    const skipped = new Set(), errors = new Map(), edits = [];
    // Preview only. Keep bounded, small surfaces instead of decoded originals.
    const tiles = new Map();
    function resetConfirmation() {
      confirmation = null;
      for (const [el,format,label] of [[png,'png','长图 PNG'],[pdf,'pdf','分页 PDF']]) {
        el.textContent = checkpoint?.format === format ? '继续第 ' + (checkpoint.saved+1) + ' 批 ' + format.toUpperCase() : label;
      }
    }
    function changed() {
      if (checkpoint) notice = '内容已变更，下次从第一批开始';
      checkpoint = null;
      resetConfirmation();
    }
    const included = () => rows.filter(r => !skipped.has(r.n));
    const pages = () => batches(included()).flatMap(batch => split(batch,+cols.value * 4));
    function info(message) { status.textContent = message; status.title = message; }
    function progress(done,total) {
      meter.hidden = !total;
      meter.style.transform = 'scaleX('+(total ? done/total : 0)+')';
    }
    const problems = () => included().filter(r=>errors.has(r));
    function showIssues() {
      const failed = problems();
      audit.hidden = !failed.length;
      if (!failed.length) { target = null; return; }
      if (!failed.includes(target)) target = failed[0];
      const text = '第 '+number(target.n)+' 项 · '+errors.get(target);
      issueCount.textContent = failed.length+' 项异常';
      locate.textContent = text;
      locate.title = '定位到'+text;
      other.hidden = failed.length < 2;
      skip.hidden = failed.length === included().length;
      skip.textContent = '跳过 '+failed.length+' 项';
    }
    function checkSource(row) {
      const asset = lookup(original(row.key));
      // A disconnected library can reappear while the proof is open.
      if (!row.a && asset) {
        row.a = asset;
        row.revision ??= revision(asset);
      }
      const reason = issue(row,asset,revision);
      if (reason) {
        if (reason === '原件已变化' && checkpoint) changed();
        errors.set(row,reason);
        throw Error(reason);
      }
      return asset;
    }
    async function read(row, signal, preview = false) {
      signal.throwIfAborted();
      const a = checkSource(row);
      if (preview && !errors.has(row) && tiles.has(row.key)) return tiles.get(row.key);
      try {
        const im = await load(a,row.t,signal);
        signal.throwIfAborted();
        checkSource(row);
        if (!im?.width || !im.height) throw Error();
        if (preview) {
          const tile = make('canvas');
          const scale = Math.min(1,456/im.width,150/im.height);
          tile.width = Math.max(1, Math.round(im.width*scale));
          tile.height = Math.max(1, Math.round(im.height*scale));
          tile.getContext('2d').drawImage(im,0,0,tile.width,tile.height);
          if (tiles.size >= 20) {
            const oldest = tiles.keys().next().value;
            tiles.get(oldest).width = 0;
            tiles.delete(oldest);
          }
          tiles.set(row.key,tile);
          errors.delete(row);
          return tile;
        }
        errors.delete(row);
        return im;
      } catch {
        signal.throwIfAborted();
        const reason = issue(row,lookup(original(row.key)),revision) || (a.kind === 'video' ? '无法取帧' : '无法读取图片');
        errors.set(row,reason);
        throw Error(reason);
      }
    }
    function moveFrame(row, key, record) {
      const prior = row.key;
      const asset = lookup(original(prior));
      const reason = issue(row,asset,revision);
      if (reason) return reason;
      const seconds = parseFrame(key)?.seconds ?? 0;
      if (asset.duration > 0 && seconds >= asset.duration) return '超出视频时长';
      if (rows.some(item => original(item.key) === asset.id && Math.round(item.t*1000) === Math.round(seconds*1000)))
        return '这一帧已在暂存中';
      if (!replaceFrame(row.n-1, prior, key)) return '暂存已变更或无法写入，请重新打开样张';
      if (record) {
        if (edits.length >= 12) edits.shift();
        edits.push({row, prior});
      } else edits.pop();
      row.key = key;
      row.t = seconds;
      errors.delete(row);
      changed();
      notice ||= '第 '+number(row.n)+' 项已'+(record ? '换帧' : '恢复');
      return '';
    }
    function watch(row, chip) {
      if (busy || activeClip) return;
      const a = lookup(original(row.key));
      const reason = issue(row,a,revision);
      if (reason) { info(reason); return; }
      activeClip = chip;
      top.inert = settings.inert = stage.inert = bottom.inert = true;
      const video = make('video');
      video.controls = true;
      video.preload = 'auto';
      position.textContent = clock(row.t);
      replace.disabled = true;
      replace.hidden = !replaceFrame;
      replace.textContent = '替换第 '+number(row.n)+' 项';
      const update = () => {
        position.textContent = clock(video.currentTime);
        replace.disabled = video.seeking || video.readyState < 2 || !Number.isFinite(video.currentTime)
          || video.currentTime >= video.duration || Math.round(video.currentTime*1000) === Math.round(row.t*1000);
      };
      video.onloadedmetadata = () => { video.currentTime = row.t; };
      video.onloadeddata = video.ontimeupdate = video.onseeking = video.onseeked = update;
      video.onerror = () => { replace.disabled = true; position.textContent = '无法播放'; };
      replace.onclick = () => {
        video.pause();
        update();
        if (replace.disabled) return;
        const problem = moveFrame(row,frameKey(a.id,video.currentTime,row.revision),true);
        if (problem) { position.textContent = problem; return; }
        stop();
        paint(0,row,true);
      };
      video.src = source(a);
      review.prepend(video);
      review.hidden = false;
      back.focus({preventScroll:true});
    }
    function stop() {
      const video = review.querySelector('video');
      if (!video) return;
      video.onerror = video.onloadedmetadata = video.onloadeddata = video.onseeking = video.onseeked = video.ontimeupdate = null;
      replace.onclick = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      review.hidden = true;
      top.inert = settings.inert = stage.inert = bottom.inert = false;
      activeClip?.focus({preventScroll:true});
      activeClip = null;
    }
    back.onclick = stop;
    function controls() {
      title.disabled = settings.disabled = present.disabled = restore.disabled = undo.disabled = busy;
      prev.disabled = busy || current === 0;
      next.disabled = busy || current+1 >= pages().length;
      audit.inert = busy || painting;
      halt.hidden = !busy;
      undo.hidden = !edits.length;
      restore.hidden = !skipped.size;
      verify.hidden = busy;
      verify.disabled = painting;
      png.disabled = pdf.disabled = busy || painting || !!problems().length || !included().length;
      if (!busy) progress(0,0);
    }
    function paint(debounce = 0, anchor = null, focus = false) {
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
      painting = true;
      controls();
      paper.inert = true;
      info('正在排版…');
      timer = setTimeout(async () => {
        try {
          const result = await draw(part,prefs(),current+1,signal,(row,s)=>read(row,s,true),true);
          if (signal.aborted) { result.canvas.width=0; return; }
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
          for (const row of result.failures) {
            if (!errors.has(row)) errors.set(row,'读取失败');
            const cell = make('span','sheet-missing');
            const i = part.indexOf(row), columns = +cols.value;
            const height = 100 + Math.ceil(part.length / columns)*340;
            cell.style.left = (30+i%columns*1540/columns)/16+'%';
            cell.style.width = (1540/columns-Number(gap.value))/16+'%';
            cell.style.top = (90+Math.floor(i/columns)*340)*100/height+'%';
            cell.style.height = 25000/height+'%';
            cell.tabIndex = -1;
            cell.setAttribute('aria-label','第 '+number(row.n)+' 项 · '+errors.get(row));
            paper.append(cell);
          }
          paper.inert = false;
          if (focus && anchor) {
            const i = result.failures.indexOf(anchor);
            const chip = result.clips.findIndex(c=>c.row === anchor);
            const focused = i>=0 ? paper.querySelectorAll('.sheet-missing')[i] : paper.querySelectorAll('.sheet-time')[chip];
            (focused || stage).focus({preventScroll:true});
          }
          showIssues();
          info(notice || (checkpoint ? '已保存 '+checkpoint.saved+' 批' :
            skipped.size ? '已跳过 '+skipped.size+' 项，编号保留' : ''));
          notice = '';
        } catch (error) {
          if (!signal.aborted) {
            info(error.message);
            errors.set(part[0],error.message);
            showIssues();
          }
        } finally {
          if (!signal.aborted) { painting = false; controls(); }
        }
      },debounce);
    }
    // The sheet alone owns the checkpoint. Neither a failed save nor a cancelled
    // file picker advances it, and close discards all volatile review state.
    async function run(format) {
      if (busy || painting || activeClip) return;
      const selected = included();
      const groups = batches(selected);
      if (format && checkpoint && checkpoint.format !== format) changed();
      if (format && groups.length > 1 && !checkpoint && confirmation !== format) {
        resetConfirmation();
        confirmation = format;
        (format === 'png' ? png : pdf).textContent = '确认分批保存 '+ format.toUpperCase();
        info(notice || '前 '+(groups.length-1)+' 批各 60 项，末批 '+groups.at(-1).length+' 项');
        notice = '';
        return;
      }
      resetConfirmation();
      const settings = prefs();
      pending?.abort();
      const {signal} = pending = new AbortController();
      busy = true;
      let repaint = false;
      controls();
      try {
        // Decode sequentially: at most one full source is live during checks.
        // Never use the display cache to decide whether an original is readable.
        const savedCount = (checkpoint?.saved || 0)*batchSize;
        if (format && savedCount) {
          // Check immutable references, without re-decoding any completed batch.
          for (const row of selected.slice(0,savedCount)) {
            try { checkSource(row); } catch { /* collect every changed source */ }
          }
          if (problems().length) { repaint = true; return; }
        }
        const check = format ? selected.slice(savedCount) : selected;
        const work = check.length * (format ? 2 : 1);
        for (const [i,row] of check.entries()) {
          signal.throwIfAborted();
          info('正在检查 '+(i+1)+' / '+check.length);
          progress(i+1,work);
          try { await read(row,signal); }
          catch { signal.throwIfAborted(); }
        }
        signal.throwIfAborted();
        if (!format || problems().length) {
          notice ||= problems().length ? '请检查异常项' : selected.length+' 项检查通过';
          repaint = true;
          return;
        }
        for (let i = checkpoint?.saved || 0; i < groups.length; i++) {
          info('正在生成 '+ (i+1) + ' / ' + groups.length);
          progress(check.length+i*batchSize-savedCount,work);
          const label = settings.title + (groups.length > 1 ? '-'+number(i+1) : '');
          const data = await render(groups[i],{...settings,title:label},format,signal,read);
          signal.throwIfAborted();
          for (const row of groups[i]) checkSource(row);
          progress(check.length+i*batchSize-savedCount+groups[i].length,work);
          halt.disabled = true;
          const result = await save(data);
          halt.disabled = false;
          signal.throwIfAborted();
          if (result?.cancelled) { info(i ? '已保存 '+i+' 批，后续已取消' : '已取消'); return; }
          if (!result?.ok && result !== true) throw Error(result?.message || '保存失败，请重试');
          checkpoint = i+1 < groups.length ? {format,saved:i+1} : null;
        }
        info('已导出 '+selected.length+' 项');
      } catch (error) {
        if (!signal.aborted) {
          if (error.row) errors.set(error.row,errors.get(error.row)||'读取失败');
          repaint = !!problems().length;
          info(error.message);
        } else info(checkpoint ? '已保存 '+checkpoint.saved+' 批' : '已停止');
      } finally {
        busy = false;
        halt.disabled = false;
        if (modal.open) {
          resetConfirmation();
          showIssues();
          controls();
          if (repaint) {
            target = problems()[0];
            paint(0,target,!!target);
          }
        }
      }
    }
    function step(by) {
      if (busy || activeClip || current+by < 0 || current+by >= pages().length) return;
      current += by;
      paint();
    }
    let anchor;
    cols.onfocus = () => { anchor = pages()[current]?.[0]; };
    settings.oninput = e => { changed(); paint(100,e.target===cols ? anchor : null); };
    title.oninput = () => { changed(); paint(120); };
    locate.onclick = () => paint(0,target,true);
    other.onclick = () => {
      const failed = problems();
      target = failed[(failed.indexOf(target)+1)%failed.length];
      paint(0,target,true);
    };
    undo.onclick = () => {
      const edit = edits.at(-1);
      if (!edit) return;
      const reason = moveFrame(edit.row,edit.prior,false);
      if (reason) { info(reason); return; }
      paint(0,edit.row,true);
    };
    verify.onclick = retry.onclick = () => run();
    halt.onclick = () => pending.abort();
    skip.onclick = () => {
      const failed = problems();
      if (!failed.length || failed.length >= included().length) return;
      for (const row of failed) skipped.add(row.n);
      changed();
      paint();
    };
    restore.onclick = () => { skipped.clear(); changed(); paint(); };
    png.onclick = () => run('png');
    pdf.onclick = () => run('pdf');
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
      else if (busy) { e.preventDefault(); if (!halt.disabled) pending.abort(); }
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
      for (const tile of tiles.values()) tile.width = 0;
      tiles.clear();
      const canvas = paper.querySelector('canvas');
      if (canvas) canvas.width = 0;
      stop();
      modal.remove();
    };
    document.body.append(modal);
    modal.showModal();
    for (const row of rows) {
      const reason = issue(row, row.a, revision);
      if (reason) errors.set(row,reason);
    }
    showIssues();
    paint();
  }
  const api = { frameKey, parseFrame, original, clock, snapshot, issue, batches, open, render };
  if (typeof window === 'object') window.jcPickSheet = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
