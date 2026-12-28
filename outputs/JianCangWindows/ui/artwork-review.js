'use strict';

// Review state belongs to the library registration on this device. No file or
// shortlist writes. Exchange files deliberately contain no paths or library IDs.
(() => {
  const kind = 'jiancang-artwork-reviews';
  const states = {pending:'待审', changes:'需修改', approved:'已确认'};
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const digest = /^[0-9a-f]{64}$/;
  const limit = 2097152;
  const key = library => 'jiancang.artwork-review.v1.' + library;
  const blank = () => ({status:'pending', isFinal:false, notes:[]});
  const pack = records => ({kind,version:1,records});
  const check = value => { if (!value) throw Error('审片文件无效，或存在多个最终稿。'); };
  const object = o => o !== null && typeof o === 'object' && !Array.isArray(o);
  const asID = value => { check(typeof value === 'string' && uuid.test(value)); return value.toLowerCase(); };
  const size = raw => {
    if (raw.length > limit || new TextEncoder().encode(raw).length > limit) throw Error('审片记录超过 2 MB，未保存。');
  };
  function parse(raw) {
    size(raw);
    const file = JSON.parse(raw);
    check(file?.kind === kind && file.version === 1 && object(file.records) && Object.keys(file.records).length <= 5000);
    const finals = new Set();
    const records = {};
    for (const [id,r] of Object.entries(file.records)) {
      check(digest.test(id) && object(r) && typeof r.status === 'string' && Object.hasOwn(states,r.status) &&
        typeof r.isFinal === 'boolean' && Array.isArray(r.notes) && r.notes.length <= 50);
      const row = records[id] = { status:r.status, isFinal:r.isFinal, notes:[] };
      if (r.groupID != null) row.groupID = asID(r.groupID);
      if (r.label != null) {
        check(typeof r.label === 'string' && r.label.length <= 80 && !r.label.includes('\0'));
        row.label = r.label;
      }
      if (r.isFinal) {
        check(row.groupID && r.status === 'approved' && !finals.has(row.groupID));
        finals.add(row.groupID);
      }
      const ids = new Set();
      for (const n of r.notes) {
        check(object(n) && typeof n.text === 'string' && n.text.trim() && n.text.length <= 600);
        const note = {id:asID(n.id), text:n.text};
        check(!ids.has(note.id));
        ids.add(note.id);
        if (n.ms != null) {
          check(n.x == null && n.y == null && Number.isInteger(n.ms) && n.ms >= 0 && n.ms <= 604800000);
          note.ms = n.ms;
        } else if (n.x != null || n.y != null) {
          check([n.x,n.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1));
          note.x = n.x;
          note.y = n.y;
        }
        // Apple stores a center plus two normalized extents. Reject malformed
        // boxes instead of silently destroying their geometry on the next edit.
        if (n.boxWidth != null || n.boxHeight != null) {
          const fits = (center, extent) => Number.isFinite(center) && Number.isFinite(extent) &&
            extent > 0 && extent <= 1 && center >= extent/2 - 1e-9 && center <= 1 - extent/2 + 1e-9;
          if (!fits(note.x,n.boxWidth) || !fits(note.y,n.boxHeight))
            throw Error('审片文件无效，批注区域超出了图片或缺少尺寸。');
          note.boxWidth = n.boxWidth;
          note.boxHeight = n.boxHeight;
        }
        row.notes.push(note);
      }
    }
    return records;
  }
  function region(start,end) {
    return {
      x:(start.x+end.x)/2, y:(start.y+end.y)/2,
      boxWidth:Math.abs(end.x-start.x), boxHeight:Math.abs(end.y-start.y),
    };
  }
  if (typeof window === 'undefined') {
    module.exports = {parse,pack,region};
    return;
  }
  function subset(assets, predicate) {
    const libraries = new Map();
    return assets.filter(asset => {
      const library = asset?.sourceLibraryId;
      if (!library || !digest.test(asset.sourceAssetId)) return false;
      if (!libraries.has(library)) {
        try {
          const raw = localStorage.getItem(key(library));
          libraries.set(library,raw === null ? {} : parse(raw));
        } catch { libraries.set(library, null); }
      }
      const rows = libraries.get(library);
      // If a store cannot be read, the delivery check must not infer approval.
      return predicate(rows?.[asset.sourceAssetId], rows === null);
    });
  }
  const finals = assets => subset(assets, r => r?.isFinal && r.status === 'approved');
  const tracked = assets => subset(assets, (r, damaged) => damaged || !!r);
  const approved = assets => subset(assets, r => r?.status === 'approved');
  const el = (tag,cls,text) => {
    const obj = document.createElement(tag);
    if (cls) obj.className = cls;
    if (text) obj.textContent = text;
    return obj;
  };
  const btn = (text,click,cls='') => {
    const button = el('button',cls,text);
    button.type = 'button';
    button.onclick = click;
    return button;
  };
  const select = (title,rows,selected,change) => {
    const box = el('select');
    box.setAttribute('aria-label',title);
    for (const [id,label] of rows) box.add(new Option(label,id));
    box.value = selected;
    box.onchange = () => change(box.value);
    return box;
  };
  const hhmmss = ms => [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60]
    .map(n => String(n).padStart(2,'0')).join(':') + '.' + String(ms%1000).padStart(3,'0');
  // Suggest only explicit revision suffixes, never adjacent camera sequence
  // numbers. A suggestion can only change checkboxes, not saved records.
  function revisionStem(name) {
    return String(name || '').normalize('NFKC').toLowerCase()
      .replace(/\.[a-z0-9]{2,6}$/,'')
      .replace(/(?:[\s._-]+(?:v(?:er)?\d{1,4}|r\d{1,4}|final\d*|edit(?:ed)?\d*)|[\s._-]*(?:原稿|原图|修订|修图|裁切|定稿|最终稿)\d*)+$/u,'')
      .trim();
  }
  function open(assets, options = {}) {
    const libs = new Map();
    for (const a of assets) {
      if (!a || a.trashed || !a.sourceLibraryId || !digest.test(a.sourceAssetId) || !['image','video'].includes(a.kind)) continue;
      if (!libs.has(a.sourceLibraryId)) libs.set(a.sourceLibraryId, new Map());
      libs.get(a.sourceLibraryId).set(a.sourceAssetId,a);
    }
    if (!libs.size) {
      if (typeof showToast === 'function') showToast('请先选择可审阅的图片或视频。');
      return;
    }
    const dialog = el('dialog','artwork-review');
    dialog.setAttribute('aria-label','版本与审片');
    const header = el('div','ar-bar');
    const body = el('div','ar-body');
    const footer = el('div','ar-bar');
    const list = el('div','ar-list');
    const detail = el('div','ar-detail');
    const message = el('div','ar-message');
    message.setAttribute('role','status');
    let library = libs.keys().next().value;
    let source, active, raw, records, previous, page, chosen, filter = 'all';
    const report = value => { message.textContent = String(value); };
    const ask = (text,action) => {
      report(text + ' ');
      message.append(btn('确认', () => { report(''); action(); },'ar-accent'),btn('取消',()=>report('')));
    };
    const videoTimes = new Map();
    const stop = () => {
      const video = detail.querySelector('video');
      if (video && video.hasAttribute('src')) {
        if (video.readyState && !video.error) videoTimes.set(video.src,video.currentTime);
        video.pause();
        releasePlayer?.(video);
        video.removeAttribute('src');
        video.load();
      }
    };
    const close = () => { stop(); dialog.close(); };
    dialog.addEventListener('close', () => { stop(); dialog.remove(); });
    dialog.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.defaultPrevented || e.isComposing || !dialog.open || !active || e.repeat ||
          e.target.closest('input,textarea,select,video') || message.querySelector('button')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && previous) {
        e.preventDefault();
        save(null,true);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (['1','2','3'].includes(e.key)) {
        e.preventDefault();
        const status = ['pending','changes','approved'][Number(e.key)-1];
        save(draft => {
          const row = draft[active] ||= blank();
          row.status = status;
          if (status !== 'approved') row.isFinal = false;
        });
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const rows = visibleKeys();
        const id = rows[rows.indexOf(active)+(e.key === 'ArrowLeft' ? -1 : 1)];
        if (id) visit(id);
      }
    });
    document.querySelector('#viewer-media video')?.pause();
    body.append(list,detail);
    dialog.append(header,body,message,footer);
    document.body.append(dialog);
    dialog.showModal();
    const assetList = () => Array.from(source.values());
    const currentFinals = () => assetList().filter(a => records[a.sourceAssetId]?.isFinal);
    const refresh = () => {
      source = libs.get(library);
      chosen = new Set(Array.from(options.selected || []).filter(id => source.has(id)));
      active = chosen.values().next().value || source.keys().next().value;
      filter = 'all';
      page = 0;
      previous = null;
      report('');
      try {
        raw = localStorage.getItem(key(library));
        records = raw === null ? {} : parse(raw);
      } catch {
        stop(); header.replaceChildren(btn('关闭',close)); detail.replaceChildren(); list.replaceChildren(); footer.replaceChildren();
        report('本机审片记录暂不可读，已停止写入。');
        return;
      }
      render();
    };
    function save(apply,undo=false) {
      try {
        if (localStorage.getItem(key(library)) !== raw) throw Error('记录已变更，请重新打开后再试。');
        const draft = undo ? previous : structuredClone(records);
        if (!undo) apply(draft);
        const next = JSON.stringify(pack(draft));
        const checked = parse(next);
        localStorage.setItem(key(library),next);
        raw = next;
        previous = undo ? null : records;
        records = checked;
        report(undo ? '已撤销' : '已保存在本机');
        render();
      } catch (err) { report(err.message); }
    }
    function link() {
      const groups = new Set([...chosen].map(id => records[id]?.groupID).filter(Boolean));
      if (groups.size > 1) { report('已选多个作品，请先解除关联。'); return; }
      const groupID = [...groups][0] || crypto.randomUUID();
      ask('将选中的 ' + chosen.size + ' 份素材关联为同一作品的版本？', () => save(draft => {
        for (const id of chosen) (draft[id] ||= blank()).groupID = groupID;
      }));
    }
    function detach(id) {
      ask('解除关联并保留批注？仅剩一个版本时将取消最终稿。', () => save(draft => {
        const group = draft[id].groupID;
        const clear = r => { delete r.groupID; r.isFinal = false; };
        clear(draft[id]);
        const rest = Object.values(draft).filter(r => r.groupID === group);
        if (rest.length === 1) clear(rest[0]);
      }));
    }
    function exchange() {
      const rows = Object.fromEntries(Object.entries(records).filter(([id]) => source.has(id)));
      if (!Object.keys(rows).length) { report('本次范围内还没有审片记录。'); return; }
      const url = URL.createObjectURL(new Blob([JSON.stringify(pack(rows))], {type:'application/json'}));
      const download = el('a');
      download.href = url;
      download.download = '见藏-作品审片.json';
      dialog.append(download);
      download.click();
      download.remove();
      setTimeout(() => URL.revokeObjectURL(url),30000);
    }
    function receive() {
      const input = el('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      const selected = source;
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          if (file.size > limit) throw Error('文件超过 2 MB。');
          const incoming = parse(await file.text());
          if (!dialog.open || source !== selected) return;
          const rows = Object.entries(incoming).filter(([id]) => source.has(id));
          if (!rows.length) throw Error('当前范围内没有相同素材。');
          ask('用文件中的审片记录覆盖 ' + rows.length + ' 份匹配素材？', () => save(draft => {
            for (const [id,record] of rows) draft[id] = record;
          }));
        } catch (err) { report(err instanceof SyntaxError ? '无法读取审片文件。' : err.message); }
      };
      input.click();
    }
    function visit(id) {
      if (active === id) return;
      active = id;
      report('');
      render();
    }
    function visibleKeys() {
      return [...source.keys()].filter(id => {
        const r = records[id] || blank();
        return filter === 'all' || (filter === 'final' ? r.isFinal : r.status === filter);
      });
    }
    function render() {
      const visible = visibleKeys();
      const perPage = 80;
      if (!visible.includes(active)) active = visible[0];
      page = active ? Math.floor(visible.indexOf(active)/perPage) : 0;
      header.replaceChildren(el('strong','','版本与审片'));
      if (libs.size > 1) header.append(select('素材库',[...libs].map(([k,v])=>[k,v.values().next().value.sourceName || k]),library,
        value=>{ library=value; refresh(); }));
      header.append(select('筛选审核状态',[['all','全部'],...Object.entries(states),['final','最终稿']],filter,
        v => { filter=v; chosen.clear(); report(''); render(); }));
      const join = btn('关联版本',link);
      const count = () => { join.textContent = '关联版本 · ' + chosen.size; join.disabled = chosen.size < 2; };
      count();
      const undo = btn('撤销',()=>save(null,true));
      undo.disabled = !previous;
      undo.title = '撤销上一步 (Ctrl+Z)';
      header.append(join,btn('清空勾选',()=>{ chosen.clear(); report('');render(); }),el('span','ar-flex'),
        undo,btn('关闭',close));
      const scroll = list.scrollTop;
      list.replaceChildren();
      if (visible.length > perPage) {
        const prev = btn('上一页',()=>visit(visible[(page-1)*perPage]));
        const next = btn('下一页',()=>visit(visible[(page+1)*perPage]));
        prev.disabled = page === 0; next.disabled = (page+1)*perPage >= visible.length;
        list.append(prev,el('small','',String(page+1)),next);
      }
      for (const id of visible.slice(page*perPage,(page+1)*perPage)) {
        const asset = source.get(id), r = records[id] || blank();
        const row = el('div','ar-row');
        row.classList.toggle('ar-current',id===active);
        const box = el('input');
        box.type = 'checkbox';
        box.setAttribute('aria-label','勾选 ' + asset.name);
        box.checked = chosen.has(id);
        box.onchange = () => { report(''); box.checked ? chosen.add(id) : chosen.delete(id); count(); };
        const pick = btn('',()=>visit(id));
        const thumb = el('img');
        thumb.loading = 'lazy'; thumb.alt = '';
        thumb.src = assetURL('thumbnail',asset);
        const title = el('span','',r.label || asset.name);
        title.append(el('small','',states[r.status] + (r.isFinal ? ' · 最终稿' : r.groupID ? ' · 已关联' : '') +
          (r.notes.length ? ' · ' + r.notes.length + ' 条' : '')));
        pick.title = asset.name;
        pick.append(thumb,title);
        row.append(box,pick);
        list.append(row);
      }
      list.scrollTop = scroll;
      const target = list.querySelector('.ar-current');
      target?.scrollIntoView({block:'nearest'});
      // Rebuilding a row must not strand keyboard focus in the gallery behind it.
      (target?.querySelector('button') || header.querySelector('select'))?.focus({preventScroll:true});
      const available = currentFinals();
      const deliver = btn('导出最终稿 · ' + available.length,()=>{
        const approvedAssets = finals(available);
        if (!approvedAssets.length) { report('最终稿已变更，请重新打开。'); return; }
        close();
        if (options.onExport) options.onExport(approvedAssets);
        else exportTools.open(approvedAssets);
      },'ar-accent');
      deliver.disabled = !available.length || (!options.onExport && typeof exportTools === 'undefined');
      footer.replaceChildren(el('small','ar-flex','本机保存 · 可用 JSON 交换当前范围的批注和版本'),btn('导入 JSON',receive),btn('导出 JSON',exchange),deliver);
      stop();
      detail.replaceChildren();
      if (active) renderDetail(active);
      else detail.append(el('p','','暂无匹配的版本。'));
    }
    function renderDetail(id) {
      const a = source.get(id), r = records[id] || blank();
      const update = apply => save(draft => apply(draft[id] ||= blank()));
      const controls = el('div','ar-bar');
      const label = el('input','ar-flex');
      label.maxLength = 80;
      label.value = r.label || '';
      label.placeholder = a.name;
      label.title = '版本名称 · ' + a.name;
      label.setAttribute('aria-label','版本名称');
      const rename = () => update(row => { row.label = label.value.trim(); });
      label.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) rename(); };
      controls.append(label,btn('命名',rename),select('审核状态',Object.entries(states),r.status,status=>{
        update(row => { row.status = status; if (status !== 'approved') row.isFinal = false; });
      }));
      controls.querySelector('select').title = '1 待审 · 2 需修改 · 3 已确认 · ← → 切换素材';
      const group = r.groupID;
      if (group) {
        const final = btn(r.isFinal ? '取消最终稿' : '设为最终稿',() =>
          ask(r.isFinal ? '取消最终稿标记？' : '确认此版本为该作品的唯一最终稿？', () => save(draft=>{
            for (const row of Object.values(draft)) if (row.groupID === group) row.isFinal = false;
            if (!r.isFinal) { draft[id].isFinal = true; draft[id].status = 'approved'; }
          })),'ar-accent');
        controls.append(final,btn('解除关联',()=>detach(id)));
      }
      if (!group && source.size < 5001 && filter === 'all') {
        const stem = revisionStem(a.name);
        const related = stem.length < 2 ? [] : [...source].filter(([key,item]) =>
          key !== id && item.kind === a.kind && item.name !== a.name && !records[key]?.groupID && revisionStem(item.name) === stem);
        if (related.length && related.length < 20) {
          const ids = [id,...related.map(([key])=>key)];
          if (ids.some(key=>!chosen.has(key))) {
            const suggest = btn('同名候选 · ' + ids.length,()=>{
              chosen = new Set(ids);
              render();
              report('已勾选同名候选，请核对后点「关联版本」。');
            });
            suggest.title = '仅勾选候选，不会自动关联';
            controls.append(suggest);
          }
        }
      }
      if (typeof desktopWorkspace !== 'undefined' && desktopWorkspace?.openPreview && window.__TAURI__?.core?.invoke) {
        controls.append(btn('副屏',()=>desktopWorkspace.openPreview(a,true)));
      }
      detail.append(controls);
      if (group) {
        const siblings = [...source].filter(([key])=>records[key]?.groupID === group);
        const versions = select('同一作品的版本',siblings.map(([key,item])=>
          [key, (records[key].isFinal ? '★ ' : '') + (records[key].label || item.name)]),id,v=>{ filter='all';visit(v); });
        const line = el('div','ar-bar');
        line.append(el('small','','本次范围 · ' + siblings.length + ' 版'),versions);
        detail.append(line);
      }
      const video = a.kind === 'video';
      const stage = el('div','ar-stage');
      const frame = el('div','ar-frame');
      const media = el(video ? 'video' : 'img');
      const prompt = el('small','ar-flex',video ? '播放到要批注的时间点后暂停' : '点击定位，拖动框选，或直接写批注');
      const hint = prompt.textContent;
      let dot, location;
      const drawBox = (box,note) => {
        Object.assign(box.style,{
          left:(note.x-note.boxWidth/2)*100+'%', top:(note.y-note.boxHeight/2)*100+'%',
          width:note.boxWidth*100+'%', height:note.boxHeight*100+'%',
        });
      };
      const marker = (note,index) => {
        const pin = btn(index,()=>{ prompt.textContent = note.text; },'ar-pin');
        pin.title = note.text;
        pin.setAttribute('aria-label',(note.boxWidth ? '区域 ' : '位置 ')+index+' · '+note.text);
        if (note.boxWidth) {
          const box = el('span','ar-region');
          box.setAttribute('aria-hidden','true');
          drawBox(box,note);
          frame.append(box);
          pin.classList.add('ar-box-pin');
        }
        pin.style.left = note.x*100 + '%';
        pin.style.top = note.y*100 + '%';
        frame.append(pin);
        return pin;
      };
      const unpin = () => {
        location = null;
        if (dot?.classList.contains('ar-box-pin')) dot.previousElementSibling?.remove();
        dot?.remove();
        dot = null;
        prompt.textContent = hint;
      };
      if (video) {
        media.controls = true;
        media.preload = 'metadata';
        media.poster = assetURL('thumbnail',a);
        media.src = assetURL('video',a,{playback:true});
        const at = videoTimes.get(media.src);
        if (at > 0) media.addEventListener('loadedmetadata',()=>{
          if (media.duration > at) media.currentTime = at;
        },{once:true});
      } else {
        media.draggable = false;
        media.alt = a.name;
        let drag;
        function point(e,rect) {
          const clamp = v => Math.max(0,Math.min(1,v));
          return {x:clamp((e.clientX-rect.left)/rect.width),y:clamp((e.clientY-rect.top)/rect.height)};
        }
        function updateArea(e) {
          const area = region(drag.start,point(e,drag.rect));
          if (area.boxWidth*drag.rect.width < 5 || area.boxHeight*drag.rect.height < 5) {
            drag.box.remove();
            return null;
          }
          drawBox(drag.box,area);
          if (!drag.box.isConnected) frame.append(drag.box);
          return area;
        }
        media.onpointerdown = e => {
          if (!media.naturalWidth || !e.isPrimary || e.button !== 0 || drag) return;
          const rect = media.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          media.setPointerCapture(e.pointerId);
          drag = {id:e.pointerId,rect,start:point(e,rect),box:el('span','ar-region ar-drawing')};
        };
        media.onpointermove = e => { if (drag?.id === e.pointerId) updateArea(e); };
        media.onpointercancel = media.onlostpointercapture = e => {
          if (drag?.id !== e.pointerId) return;
          drag.box.remove();
          drag = null;
        };
        media.onpointerup = e => {
          if (drag?.id !== e.pointerId || e.button !== 0) return;
          const area = updateArea(e);
          const locationNext = area || drag.start;
          drag.box.remove();
          drag = null;
          unpin();
          location = locationNext;
          dot = marker({...location,text:'待添加批注'},'+');
          prompt.textContent = area ? '已框选 · 拖动图片可重新框选' : '已定位 · 点击图片可重新定位';
          text.focus({preventScroll:true});
        };
        media.src = assetURL(a.available === false ? 'thumbnail' : 'original',a);
      }
      media.onerror = () => {
        if (!video && a.available !== false && !media.dataset.retry) {
          media.dataset.retry = '1';
          media.src = assetURL('thumbnail',a);
        } else prompt.textContent = '预览暂不可用，仍可查看或添加文字批注。';
      };
      frame.append(media);
      stage.append(frame);
      detail.append(stage);
      if (typeof desktopWorkspace !== 'undefined') desktopWorkspace?.follow?.(a);
      const status = el('div','ar-bar');
      status.append(prompt);
      if (!video) status.append(btn('取消定位',unpin));
      detail.append(status);
      const edit = el('div','ar-bar');
      const text = el('input','ar-flex');
      text.placeholder = '写下修改意见…';
      text.setAttribute('aria-label','批注');
      text.maxLength = 600;
      const add = () => {
        if (!text.value.trim()) { text.focus(); return; }
        if (r.notes.length >= 50) { report('每个版本最多 50 条批注。');return; }
        const note = {id:crypto.randomUUID(),text:text.value.trim(),...location};
        if (video && media.readyState && !media.error) {
          media.pause();
          note.ms = Math.round(media.currentTime*1000);
          if (note.ms > 604800000) { report('时间码超出可记录范围。');return; }
        }
        update(row=>row.notes.push(note));
      };
      text.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) add(); };
      edit.append(text,btn(video ? '添加时间批注' : '添加批注',add,'ar-accent'));
      detail.append(edit);
      const notes = el('div','ar-notes');
      r.notes.forEach((n,index) => {
        const row = el('div','ar-bar');
        const pin = !video && n.x != null ? marker(n,String(index+1)) : null;
        const go = btn(n.ms != null ? hhmmss(n.ms) : n.x != null ? (n.boxWidth ? '区域 ' : '位置 ') + (index+1) : '批注',()=>{
          if (video && n.ms != null) {
            media.pause();
            media.currentTime = n.ms/1000;
          } else if (pin) { pin.focus(); prompt.textContent = n.text; }
        });
        go.disabled = !(pin || video && n.ms != null);
        row.append(go,el('span','ar-flex',n.text),btn('删除',()=>{
          ask('删除这条批注？',()=>update(v=>{ v.notes.splice(index,1); }));
        }));
        notes.append(row);
      });
      detail.append(notes);
    }
    refresh();
  }
  // Use a channel specific to the file already allowed by the preview host.
  // Only the main player drives the clock. No URLs, captions or media bytes
  // are transferred and the preview cannot issue seek commands to this window.
  let detachPlayback, releasePlayer;
  window.addEventListener('pagehide', () => linkPlayback(null));
  function linkPlayback(asset) {
    detachPlayback?.();
    detachPlayback = releasePlayer = null;
    if (!window.BroadcastChannel || !asset?.available || asset.kind !== 'video') return;
    const path = '/' + asset.sourceLibraryId + '/' + asset.sourceAssetId;
    const channel = new BroadcastChannel('jiancang.playback.v1' + path);
    const controller = new AbortController();
    let lastUpdate = 0, lastVideo;
    releasePlayer = video => {
      if (video === lastVideo && lastVideo) {
        channel.postMessage({action:'release'});
        lastVideo = null;
      }
    };
    const viewer = document.getElementById('viewer-media');
    const viewChanges = new MutationObserver(() => {
      if (lastVideo && !lastVideo.isConnected) releasePlayer(lastVideo);
    });
    if (viewer) viewChanges.observe(viewer,{childList:true,subtree:true});
    function relay(event) {
      const type = event?.type;
      if (event && !(event.target instanceof HTMLVideoElement)) return;
      const modal = document.querySelector('dialog.artwork-review[open]');
      const video = modal ? modal.querySelector('video') : document.querySelector('#viewer-media video');
      if (!video || (event && video !== event.target) || !video.readyState) return;
      const url = URL.parse(video.currentSrc || video.src);
      if (!url?.pathname.endsWith(path)) return;
      lastVideo = video;
      const now = performance.now();
      if (type === 'timeupdate' && now - lastUpdate < 220) return;
      lastUpdate = now;
      channel.postMessage({action:'clock',time:video.currentTime,rate:video.playbackRate,
        paused:video.paused || video.ended || video.seeking || type === 'waiting' || type === 'stalled',
        seek:type === 'seeked' || type === 'seeking'});
    }
    for (const type of ['play','playing','pause','ended','timeupdate','waiting','stalled','seeked','seeking','ratechange','loadedmetadata']) {
      document.addEventListener(type,relay,{capture:true,signal:controller.signal});
    }
    channel.onmessage = e => { if (e.data === 'ready') relay(); };
    detachPlayback = () => {
      viewChanges.disconnect();
      controller.abort();
      channel.postMessage({action:'release'});
      channel.close();
    };
    relay();
  }
  window.jianCangArtworkReview = Object.freeze({open,finals,tracked,approved,linkPlayback});
})();
