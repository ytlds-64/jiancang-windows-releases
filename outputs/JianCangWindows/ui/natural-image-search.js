'use strict';

(() => {
  const maximumImages = 120;
  const active = job => ['preparing', 'analyzing', 'ranking'].includes(job?.phase);

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(text, className = 'outline-button') {
    const element = node('button', className, text);
    element.type = 'button';
    return element;
  }

  function checked(response) {
    if (response?.ok === false) throw new Error(response.message);
    return response;
  }

  // Keep the native request bound and its profile check for every group.
  // Only the exact references frozen before confirmation may enter this queue.
  async function searchBatches(bridge, text, references, profile, run, publish,
    wait = () => new Promise(resolve => setTimeout(resolve, 400))) {
    const total = references.length;
    const groups = Math.ceil(total / maximumImages);
    let done = { id: 'search-' + Date.now(), query: text, total, groups, phase: 'preparing',
      processed: 0, ranked: 0, skipped: 0, cached: 0, results: [] };
    let snapshot = done;
    const emit = value => { snapshot = value; publish(value); };
    try {
      for (let i = 0; i < total; i += maximumImages) {
        if (run.cancelled) break;
        const group = 1 + Math.floor(i / maximumImages);
        emit({ ...done, group, phase: 'preparing' });
        const batch = references.slice(i, i + maximumImages);
        let part = checked(await bridge.startNaturalSearch(text, batch, profile));
        if (!part?.id) throw new Error('无法创建找图任务，请重试。');
        run.currentId = part.id;
        for (;;) {
          if (part?.id !== run.currentId) throw new Error('找图任务已切换，剩余图片未发送。');
          const phase = part.phase === 'completed' && group < groups ? 'preparing' : part.phase;
          emit({ ...done, group, phase, error: part.error,
            processed: done.processed + part.processed, ranked: done.ranked + part.ranked,
            skipped: done.skipped + part.skipped, cached: done.cached + part.cached,
            results: part.results.length ? [...done.results, ...part.results].sort((a,b) => b.score - a.score) : done.results });
          if (!active(part) || run.cancelled) break;
          await wait();
          if (run.cancelled) break;
          part = checked(await bridge.naturalSearchStatus());
        }
        if (run.cancelled && active(part)) checked(await bridge.cancelNaturalSearch(run.currentId));
        run.currentId = null;
        if (run.cancelled || part.phase !== 'completed') break;
        done = snapshot;
      }
      if (run.cancelled) emit({ ...snapshot, phase: 'cancelled' });
    } catch (err) {
      if (run.currentId) {
        try { await bridge.cancelNaturalSearch(run.currentId); } catch { /* retain first error */ }
      }
      emit({ ...snapshot, phase: 'failed', error: err.message || '任务中断，已停止发送后续图片。' });
    } finally { run.currentId = null; }
  }

  const fold = value => String(value || '').normalize('NFKC').trim().toLowerCase();
  function combinedMatcher({ name, tags }) {
    const terms = value => fold(value).split(/\s+/u).filter(Boolean);
    const names = terms(name), labels = terms(tags);
    return asset => names.every(word => fold(asset.name).includes(word)) &&
      labels.every(word => (asset.tags || []).some(tag => fold(tag).includes(word)));
  }

  function explain(asset, phrase, explicit, record, video) {
    const actual = [];
    const query = fold(phrase);
    if (query) {
      if (fold(asset.name).includes(query)) actual.push('名称');
      if ((asset.tags || []).some(t => fold(t).includes(query))) actual.push('标签');
      if (fold(asset.note).includes(query)) actual.push('备注');
      if (record?.ocrStatus === 'done' && fold(record.text).includes(query)) actual.push('图中文字');
      if (!actual.length) actual.push(video ? '视频描述匹配' : '本机描述匹配');
    }
    return [...actual, ...explicit].join(' · ');
  }

  const sceneKey = (reference, scene) => JSON.stringify([reference.registrationId, reference.assetId, reference.revision, scene?.seconds]);
  const validScene = scene => [scene?.start, scene?.seconds, scene?.end].every(Number.isFinite) &&
    scene.start >= 0 && scene.start <= scene.seconds && scene.seconds <= scene.end;
  function timecode(seconds) {
    const cs = Math.max(0, Math.round(seconds * 100));
    const pad = n => String(n).padStart(2, '0');
    return (cs >= 360000 ? Math.floor(cs / 360000) + ':' : '') + pad(Math.floor(cs / 6000) % 60) +
      ':' + pad(Math.floor(cs / 100) % 60) + (cs % 100 ? '.' + pad(cs % 100) : '');
  }

  // All requested evidence must co-occur in a single scene. Keep only the
  // short excerpt needed by the result card, not the full OCR of every frame.
  function sceneMatches(asset, reference, analysis, accept, match, phrase, reasons, caption) {
    const hits = [];
    for (const frame of analysis?.frames || []) {
      if (!validScene(frame) || !accept(frame)) continue;
      const text = frame.ocrStatus === 'done' ? frame.text : '';
      if (!match(asset, { primaryColor: frame.primaryColor, reason: text })) continue;
      const { start, seconds, end } = frame;
      const description = [caption(frame), text?.trim().slice(0, 90)].filter(Boolean).join(' · ');
      const direct = !!phrase && fold(text).includes(fold(phrase));
      hits.push({ reference, scene: { start, seconds, end }, description,
        relevance: direct ? 4 : phrase && !match(asset) ? 3 : 1,
        reason: [reasons.join(' · '), description].filter(Boolean).join(' · ') || '镜头取样' });
    }
    return hits;
  }

  function relevance(asset, phrase, metadataHit, similarity) {
    const text = fold(phrase);
    let score = 0;
    if (text) {
      score = fold(asset.name) === text ? 5 : asset.tags?.some(t => fold(t) === text) ? 4 :
        fold(asset.name).includes(text) ? 3 : metadataHit ? 2 : 1;
    }
    return score + (Number.isFinite(similarity) ? 4 * Math.max(0, Math.min(1, similarity)) : 0);
  }

  // Detailed work stays on this device. A cancelled generation must never
  // start another chunk or write its results into a later search.
  async function readSceneBatches(bridge, request, run, isCurrent, onProgress) {
    let previous = 0, resumed = 0;
    while (isCurrent()) {
      if (run.paused) await new Promise(resolve => { run.resume = resolve; });
      if (!isCurrent()) return null;
      const data = checked(await bridge.videoText(request));
      if (!isCurrent()) return null;
      if (previous === 0 && !data?.cached) resumed = data?.resumed || 0;
      if (!data?.pending) return { ...data, resumed };
      if (!Number.isInteger(data.cursor) || !Number.isInteger(data.total) ||
          data.cursor <= previous || data.cursor >= data.total || data.total > 24) {
        throw new Error('镜头进度异常，请重新扫描。');
      }
      previous = data.cursor;
      onProgress({ cursor:data.cursor, total:data.total, resumed });
    }
    return null;
  }

  if (typeof window === 'undefined') {
    if (typeof module !== 'undefined') module.exports = { readSceneBatches, searchBatches, combinedMatcher, explain, sceneKey, validScene, timecode, sceneMatches, relevance };
    return;
  }

  window.createJianCangNaturalImageSearch = ({ bridge, scope, refFor, getAsset, getImage, openAsset, openSettings, trimScene, visual }) => {
    const trigger = button('按描述找图', 'tool-button visual-trigger');
    trigger.id = 'natural-search-button';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.title = '用自然语言描述图片内容';
    const dialog = node('dialog', 'local-intake-dialog visual-tools-dialog natural-search-dialog');
    dialog.id = 'natural-image-search';
    dialog.setAttribute('aria-labelledby', 'natural-search-title');

    const head = node('div', 'dialog-head');
    const title = node('h2', '', '按描述找图');
    title.id = 'natural-search-title';
    const close = button('×', 'icon-button visual-close');
    close.setAttribute('aria-label', '关闭');
    head.append(title, close);

    const form = node('form', 'local-intake-body visual-body');
    const queryLabel = node('label', 'intake-field', '想找什么画面');
    const query = node('input');
    query.type = 'search';
    query.placeholder = '例如 暖色调、室内、逆光的人像，排除夜景';
    query.id = 'combined-query';
    query.maxLength = 240;
    query.autocomplete = 'off';
    queryLabel.append(query);
    // The single visible input is the one in the title bar. Mirror its draft
    // into the form so clearing/restoring a saved query remains reversible.
    const mainInput = document.getElementById('search-input');
    queryLabel.hidden = true;
    mainInput.addEventListener('input', e => {
      if (dialog.open && !e.isComposing && localRun) { localRun.resume?.(); localRun = null; starting = false; query.disabled = false; }
      if (dialog.open && !e.isComposing && !query.disabled) {
        query.value = mainInput.value.slice(0, query.maxLength);
        changed();
      }
    });
    mainInput.addEventListener('keydown', e => {
      if (dialog.open && !e.isComposing && e.key === 'Enter') {
        e.preventDefault(); e.stopImmediatePropagation(); local.click();
      }
    },true);
    const rangeLabel = node('label', 'intake-field', '搜索范围');
    const range = node('select');
    rangeLabel.append(range);
    const disclosure = node('p', 'visual-scope');
    const progress = node('progress', 'visual-progress');
    progress.setAttribute('aria-label', '找图进度');
    const feedback = node('p', 'visual-scope');
    feedback.setAttribute('role', 'status');
    const issue = node('p', 'local-intake-error');
    issue.setAttribute('role', 'status');
    const results = node('div', 'natural-search-results');
    results.setAttribute('aria-label', '匹配素材');
    const actions = node('div', 'local-intake-actions visual-actions');
    const setup = button('AI 服务设置');
    const stop = button('停止找图');
    const pause = button('暂停扫描');
    const detail = node('label', 'scene-detail');
    const dense = node('input');
    dense.type = 'checkbox';
    detail.append(dense, ' 加密取样');
    detail.title = '长视频最多抽取 24 个镜头，耗时更长。';
    const local = button('本机匹配');
    local.id = 'natural-local-search';
    local.title = '仅通过名称、标签、备注和当前模型已有的智能整理缓存匹配，不上传图片。';
    const apply = button('AI 找图', 'primary-button');
    // Enter runs local matching. Remote inference always has a separate disclosure.
    const consent = node('dialog', 'curation-confirm natural-search-consent');
    const consentTitle = node('h2', '', '发送描述进行 AI 找图？');
    consentTitle.id = 'natural-consent-title';
    consent.setAttribute('aria-labelledby', consentTitle.id);
    const consentDetails = node('p');
    const cancel = button('取消');
    const confirm = button('确认发送', 'primary-button');
    consent.append(consentTitle, consentDetails, cancel, confirm);
    document.body.append(consent);
    cancel.onclick = () => consent.close('cancel');
    confirm.onclick = () => consent.close('send');
    actions.append(setup, detail, pause, stop, local, apply);
    const more = button('再显示 60 项');
    let pageSize = 60;
    more.addEventListener('click', () => { pageSize += 60; renderResults(); });
    const combined = node('details', 'combined-search');
    const summary = node('summary', '', '组合查询与常用');
    const fields = node('div', 'combined-search-fields');
    const controls = {};
    for (const [key, text] of [['name','名称'], ['tags','标签'], ['ocr','图中文字'], ['color','相近色 HEX']]) {
      const field = node('label', 'intake-field', text);
      const input = controls[key] = node('input');
      input.id = 'combined-' + key;
      input.maxLength = 200;
      input.autocomplete = 'off';
      input.placeholder = key === 'color' ? '#RRGGBB' : '空格组合';
      field.append(input);
      if (key !== 'color') fields.append(field);
    }
    const saved = node('select');
    saved.id = 'combined-saved';
    saved.setAttribute('aria-label', '此范围常用查询');
    const tools = node('div', 'combined-search-tools');
    const save = button('保存常用'), remove = button('删除常用'), reset = button('清空条件');
    const rules = node('p', 'visual-scope');
    const hint = node('p', 'visual-scope', '同时满足所有条件。颜色和图片文字使用智能查找的本机索引。常用查询保存在当前设备和范围。');
    tools.append(saved, save, remove, reset);
    combined.append(summary, fields, rules, tools, hint);
    let initialFilter = null, extra = {}, storageKey = '', presets = [];
    trigger.combine = criteria => { initialFilter = criteria; trigger.click(); };
    const read = () => ({ query: query.value.trim(), video: range.value === 'videos',
      ...Object.fromEntries(Object.entries(controls).map(([k,c]) => [k, c.value.trim()])), extra });
    function detailsOf(value) {
      return [value.name && '名称 ' + value.name, value.tags && '标签 ' + value.tags,
        value.ocr && '图中文字 ' + value.ocr, value.color && '配色 ' + value.color,
        ...(visual?.describe(value.extra) || []).map(([k,v]) => k + ' ' + v)].filter(Boolean);
    }
    function fill(value) {
      query.value = value.query || '';
      mainInput.value = query.value;
      mainInput.dispatchEvent(new Event('input',{bubbles:true}));
      for (const [key, control] of Object.entries(controls)) control.value = value[key] || '';
      extra = value.extra || {};
      if (value.color) { extra = {...extra, color:value.color, colors:[]}; controls.color.value=''; }
      if (value.video != null) {
        range.value = value.video ? 'videos' : scopes.has('current:all') ? 'current:all' : 'current:0';
      }
      changed();
    }
    function options() {
      saved.replaceChildren(new Option('此范围常用查询', ''));
      presets.forEach((value, i) => {
        const label = [value.video ? '视频' : '图片', value.query, ...detailsOf(value)].filter(Boolean).join(' · ');
        saved.add(new Option(label, String(i)));
      });
    }
    function persist(list) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(list));
        presets = list;
        options();
        return true;
      } catch { error = '本机无法保存查询。'; return false; }
    }
    save.onclick = () => {
      const value = read();
      if (presets.length >= 30) { error = '已存 30 条，请先移除不再使用的查询。'; render(); return; }
      if (persist([value, ...presets])) { saved.value = '0'; error = ''; }
      render();
    };
    remove.onclick = () => {
      if (saved.value !== '') persist(presets.filter((item, i) => String(i) !== saved.value));
      render();
    };
    saved.onchange = () => {
      if (saved.value === '') return render();
      const value = presets[Number(saved.value)];
      if (value.video && !scopes.has('videos')) { error = '当前范围没有视频'; render(); return; }
      fill(value);
    };
    reset.onclick = () => { saved.value = ''; fill({}); };
    for (const input of Object.values(controls)) input.addEventListener('input', changed);
    form.append(queryLabel, rangeLabel, combined, disclosure, actions, progress, feedback, issue, results, more);
    dialog.append(head, form);
    document.body.append(dialog);

    let profile = null;
    let loading = false;
    let localRun = null;
    let resumeHint = false;
    function rememberProgress(unfinished) {
      resumeHint = unfinished;
      try {
        // Store only an availability hint, never search text or media contents.
        const key = storageKey + '.videoProgress';
        if (unfinished) localStorage.setItem(key, dense.checked ? 'dense' : 'normal');
        else localStorage.removeItem(key);
      } catch { /* Rust can still resume without the UI hint. */ }
    }
    let remoteRun = null;
    let starting = false;
    let stopping = false;
    let opening = 0;
    let context = 0;
    let job = null;
    let error = '';
    let displayed = new Map();
    let scopes = new Map();

    const clipKey = 'jiancang.savedScenes.v1';
    const collection = node('details', 'scene-shelf');
    const collectionTitle = node('summary');
    const collectionList = node('div', 'scene-list');
    collection.append(collectionTitle, collectionList);
    collection.hidden = true;
    results.before(collection);
    function readScenes() {
      const saved = JSON.parse(localStorage.getItem(clipKey) || '[]');
      if (!Array.isArray(saved)) throw new Error('本机片段收藏暂不可用。');
      return new Map(saved.filter(x => x?.reference?.registrationId && x.reference.assetId && validScene(x.scene))
        .map(x => [sceneKey(x.reference, x.scene), x]));
    }
    function openMatch(reference, seconds) {
      if (openAsset(reference, dialog, seconds)) return;
      error = '请回到这份素材所在的库或集合，再打开预览。';
      render();
    }
    function appendTrim(line, asset, scene, source) {
      if (!trimScene || asset.kind !== 'video' || asset.extension === 'livp') return;
      const cut = button('✂', 'status-button');
      cut.title = '裁剪命中片段 · ' + timecode(scene.start) + ' – ' + timecode(scene.end);
      cut.setAttribute('aria-label', cut.title);
      cut.onclick = () => {
        const key = sceneKey(refFor(asset));
        const matches = source().filter(item => validScene(item.scene) && sceneKey(item.reference) === key)
          .map(item => item.scene).sort((a,b) => a.start - b.start);
        trimScene(asset, scene, matches);
      };
      line.append(cut);
    }
    function renderScenes() {
      collection.hidden = true;
      if (!scopes.has('videos')) return;
      let entries;
      try { entries = readScenes(); } catch { return; }
      if (!entries.size) return;
      const inScope = new Set(scopes.get('videos').map(asset => asset.id));
      const rows = [];
      for (const { reference, scene, note } of entries.values()) {
        const asset = getAsset(reference);
        if (!asset || !inScope.has(asset.id) || refFor(asset).revision !== reference.revision) continue;
        const row = node('div', 'scene-line');
        const open = button(timecode(scene.seconds) + '　' + asset.name, 'status-button');
        open.title = asset.name + ' · ' + timecode(scene.start) + ' – ' + timecode(scene.end);
        open.onclick = () => openMatch(reference, scene.seconds);
        const remove = button('×', 'status-button');
        remove.title = '取消片段收藏';
        remove.setAttribute('aria-label', remove.title);
        remove.onclick = () => toggleScene(reference, scene, false);
        row.append(open);
        appendTrim(row, asset, scene, () => [...entries.values()]);
        const memo = node('input', 'scene-memo');
        memo.value = note || '';
        memo.maxLength = 240;
        memo.placeholder = '片段备注';
        memo.setAttribute('aria-label', '片段备注 ' + asset.name + ' ' + timecode(scene.seconds));
        memo.onchange = () => {
          try {
            const saved = readScenes();
            const item = saved.get(sceneKey(reference, scene));
            if (!item) throw new Error();
            item.note = memo.value.trim();
            localStorage.setItem(clipKey, JSON.stringify([...saved.values()]));
          } catch { error = '片段备注未保存，请检查本机存储。'; render(); }
        };
        row.append(memo, remove);
        rows.push(row);
      }
      collection.hidden = !rows.length;
      collectionTitle.textContent = '本机收藏片段 · ' + rows.length;
      collectionList.replaceChildren(...rows);
    }
    function toggleScene(reference, scene, shouldSave) {
      const key = sceneKey(reference, scene);
      try {
        const saved = readScenes();
        if (shouldSave) {
          if (saved.size >= 1000 && !saved.has(key)) throw new Error('最多收藏 1,000 个片段，请先移除不再需要的片段。');
          saved.set(key, { reference, scene });
        } else saved.delete(key);
        localStorage.setItem(clipKey, JSON.stringify([...saved.values()]));
        const star = displayed.get(key)?.querySelector('.scene-save');
        if (star) setStar(star, shouldSave);
        error = '';
        renderScenes();
      } catch (failure) {
        error = failure.name === 'Error' ? failure.message : '无法写入片段收藏，请检查本机存储空间。';
      }
      render();
    }
    function setStar(star, favorited) {
      star.textContent = favorited ? '★' : '☆';
      star.setAttribute('aria-pressed', String(favorited));
      star.title = favorited ? '取消片段收藏' : '收藏片段到本机';
      star.setAttribute('aria-label', star.title);
    }

    function renderResults() {
      const previous = displayed;
      displayed = new Map();
      const cards = [];
      let starred;
      more.hidden = (job?.results?.length || 0) <= pageSize;
      for (const match of (job?.results || []).slice(0, pageSize)) {
        const { reference, description } = match;
        const asset = getAsset(reference);
        if (!asset) continue;
        const key = sceneKey(reference, match.scene);
        let card = previous.get(key);
        if (!card) {
          card = button('', 'natural-search-result');
          const picture = node('img');
          picture.loading = 'lazy';
          picture.alt = '';
          const source = getImage(asset);
          if (match.scene && window.jiancangTauriPlatform) {
            const preview = new URL(source);
            preview.searchParams.set('seekAt', Math.round(1000 * match.scene.seconds));
            picture.addEventListener('error', () => { picture.src = source; }, { once: true });
            picture.src = preview.href;
          } else picture.src = source;
          const name = node('strong', '', asset.name);
          card.title = `${asset.name}\n${description}`;
          card.append(picture, name);
          const reason = match.reason || description;
          if (reason) {
            const label = node('small', '', reason);
            label.title = reason;
            card.append(label);
          }
          card.addEventListener('click', () => openMatch(reference, match.scene?.seconds));
          if (match.scene) {
            const scene = match.scene;
            const container = node('div', 'scene-match');
            const line = node('div', 'scene-line');
            const stamp = button('▶ ' + timecode(scene.seconds), 'status-button');
            stamp.title = '定位命中画面 · ' + timecode(scene.start) + ' – ' + timecode(scene.end);
            stamp.onclick = () => openMatch(reference, scene.seconds);
            const star = button('', 'status-button scene-save');
            if (!starred) { try { starred = readScenes(); } catch { starred = new Map(); } }
            setStar(star, starred.has(key));
            star.onclick = () => toggleScene(reference, scene, star.getAttribute('aria-pressed') !== 'true');
            line.append(stamp);
            appendTrim(line, asset, scene, () => job?.results || []);
            line.append(star);
            container.append(card, line);
            card = container;
          }
        }
        cards.push(card);
        displayed.set(key, card);
      }
      if (cards.length !== results.children.length || cards.some((card, index) => card !== results.children[index])) {
        results.replaceChildren(...cards);
      }
      results.hidden = !cards.length;
    }

    function render() {
      const photos = scopes.get(range.value) || [];
      const running = active(job);
      const busy = running || starting || stopping;
      query.disabled = range.disabled = busy;
      setup.disabled = busy || loading;
      stop.hidden = !running && !localRun;
      stop.disabled = stopping;
      apply.hidden = running;
      local.hidden = running;
      const criteria = read();
      const details = detailsOf(criteria);
      const invalid = criteria.color && !/^#?[\da-f]{6}$/iu.test(criteria.color);
      for (const field of Object.values(controls)) field.disabled = busy;
      const isVideo = range.value === 'videos';
      detail.hidden = !isVideo || !window.jiancangTauriPlatform;
      dense.disabled = busy;
      pause.hidden = !localRun || !isVideo;
      pause.textContent = localRun?.paused ? '继续扫描' : '暂停扫描';
      setup.hidden = isVideo;
      local.hidden = running || !!localRun;
      summary.textContent = '组合查询与常用' + (details.length ? ' · ' + details.length + ' 个条件' : '');
      rules.textContent = invalid ? '请输入六位 HEX 色值' : details.join(' · ');
      rules.hidden = !rules.textContent;
      saved.disabled = reset.disabled = busy;
      save.disabled = busy || invalid || (!details.length && !criteria.query) ||
        presets.some(p => JSON.stringify(p) === JSON.stringify(criteria));
      remove.disabled = busy || saved.value === '';
      local.disabled = busy || invalid || !photos.length || (!isVideo && !criteria.query && !details.length && !visual.comparison);
      local.textContent = localRun ? '本机匹配中…' : isVideo ? (resumeHint ? '继续扫描镜头' : '查找镜头') : '本机匹配';
      apply.hidden = running || isVideo;
      apply.disabled = busy || loading;
      apply.textContent = !loading && !profile?.configured ? '设置 AI 找图' :
        job?.phase === 'failed' || job?.phase === 'cancelled' || job?.skipped ? '重新 AI 找图' : 'AI 找图';
      if (isVideo) disclosure.textContent = window.jiancangTauriPlatform
        ? '镜头分析保存在本机。暂停或关闭后，可按同一取样方式继续。点时间码预览。'
        : '本机抽取视频和实况镜头。点时间码预览，☆ 收藏，剪刀选段。';
      else if (loading) disclosure.textContent = '正在读取 AI 服务设置…';
      else if (!photos.length) disclosure.textContent = '此范围没有可搜索的图片。';
      else if (!profile?.configured) disclosure.textContent = '本机匹配无需联网。AI 找图需要先设置支持图片输入的服务。';
      else disclosure.textContent = '本机匹配不上传图片。AI 找图需确认后发送，' +
        (photos.length > maximumImages ? '每批最多 ' + maximumImages + ' 张，可随时停止。' : '可复用已分析的摘要。');
      progress.hidden = !running && !(isVideo && localRun && job?.video);
      progress.max = job?.total || 1;
      if (job?.groups) progress.max *= 2;
      progress.value = job?.groups ? job.processed + job.ranked + job.skipped :
        job?.phase === 'ranking' ? Math.min(progress.max, job.ranked + job.skipped) : job?.processed || 0;
      if (job?.video) progress.value = job.scanned + (job.shot ? job.shot.cursor/job.shot.total : 0);
      const count = job?.results.length || 0;
      const cache = job?.cached ? `，复用 ${job.cached} 张摘要` : '';
      const skipped = job?.skipped ? `，跳过 ${job.skipped} 张` : '';
      const messages = {
        preparing: '正在准备图片范围…',
        analyzing: `读取画面摘要 ${job?.processed} / ${job?.total}${cache}${skipped}…`,
        ranking: `正在匹配语义，已比较 ${job?.ranked} 张${skipped}…`,
        completed: `「${job?.query}」匹配 ${count} 张，已比较 ${job?.ranked} 张${cache}${skipped}。`,
        cancelled: `已停止，已分析的图片可在下次复用${count ? `，已找到 ${count} 张` : ''}。`,
        failed: count ? `已找到 ${count} 张，剩余图片可以重试。` : '查找未完成。',
      };
      feedback.textContent = job?.local ? '本机匹配「' + job.query + '」 · ' + count + ' 张' + cache +
        (job.indexed ? ' · 主色索引 ' + job.indexed + '/' + job.total : '') +
        (job.skipped ? ' · 部分缓存不可用，已按素材信息匹配' : '') : messages[job?.phase] || '';
      if (running && job.groups > 1) feedback.textContent = '第 ' + job.group + '/' + job.groups + ' 批 · ' + feedback.textContent;
      if (job?.video) feedback.textContent = [
        job.phase === 'cancelled' && '已停止',
        localRun?.paused && '已暂停',
        job.shot && ('镜头 ' + job.shot.cursor + '/' + job.shot.total),
        (job.resumed || job.shot?.resumed) && '已续扫',
        '视频 ' + job.scanned + '/' + job.total, '命中 ' + job.count + ' 项',
        job.cached && '复用 ' + job.cached + ' 项',
        job.partial && job.partial + ' 项分段取样',
        job.ocrMissing && job.ocrMissing + ' 项文字识别不完整',
        job.missed && job.missed + ' 项无法解码',
      ].filter(Boolean).join(' · ');
      feedback.hidden = !feedback.textContent;
      issue.textContent = error || job?.error || '';
      issue.hidden = !issue.textContent;
      renderResults();
    }

    async function refreshProfile() {
      const attempt = ++opening;
      loading = true;
      profile = null;
      render();
      try {
        const config = checked(await bridge.suggestionSettings());
        if (attempt === opening) profile = config;
      } catch (caught) { if (attempt === opening) error = caught.message; }
      finally {
        if (attempt === opening) {
          loading = false;
          render();
        }
      }
    }

    function setJob(snapshot) {
      if (snapshot?.id !== job?.id) { displayed.clear(); pageSize = 60; }
      job = snapshot;
      if (dialog.open) render();
    }

    trigger.addEventListener('click', () => {
      const { current, selected, videos, queryText, contextKey, folderName } = scope();
      const key = 'jiancang.combinedSearch.v1.' + contextKey;
      const sameScope = key === storageKey;
      storageKey = key;
      if (!localRun) {
        resumeHint = false;
        try {
          const mode = localStorage.getItem(key + '.videoProgress');
          resumeHint = mode === 'normal' || mode === 'dense';
          if (resumeHint) dense.checked = mode === 'dense';
        } catch { /* optional */ }
      }
      try {
        const stored = JSON.parse(localStorage.getItem(key) || '[]');
        presets = Array.isArray(stored) ? stored.filter(p => p && typeof p.query === 'string' && typeof p.video === 'boolean').slice(0, 30) : [];
      } catch { presets = []; }
      options();
      if (!active(job) && !starting && (initialFilter || !sameScope || queryText !== query.value || JSON.stringify(extra) !== JSON.stringify(visual.snapshot()))) {
        if (job?.groups) setJob(null);
        for (const control of Object.values(controls)) control.value = '';
        extra = initialFilter || visual.snapshot();
        combined.open = !!initialFilter;
        query.value = (queryText || '').slice(0, query.maxLength);
      }
      initialFilter = null;
      const session = ++context;

      scopes = new Map();
      range.replaceChildren();
      for (const [key, label, assets] of [['current', folderName ? '当前集合 · ' + folderName : '当前范围（不含搜索词和画面筛选）', current], ['selected', '所选图片', selected]]) {
        if (!assets) continue;
        if (assets.length > maximumImages) {
          range.add(new Option(label + ' · 全部 ' + assets.length + ' 张', key + ':all'));
          scopes.set(key + ':all', assets);
        }
        for (let offset = 0; offset < Math.max(1, assets.length); offset += maximumImages) {
          const end = Math.min(offset + maximumImages, assets.length);
          const value = `${key}:${offset}`;
          const length = assets.length > maximumImages ? `${offset + 1}–${end} / ${assets.length} 张` : `${assets.length} 张`;
          range.add(new Option(`${label}（${length}）`, value));
          scopes.set(value, assets.slice(offset, end));
        }
      }
      if (videos?.length && bridge.videoText) {
        range.add(new Option('视频与实况镜头 · ' + videos.length + ' 项（本机）', 'videos'));
        scopes.set('videos', videos);
        if (!current.length) range.value = 'videos';
      }
      if (selected?.length > 1) range.value = selected.length > maximumImages ? 'selected:all' : 'selected:0';
      renderScenes();
      error = '';
      void refreshProfile();
      window.showJianCangSearchTool(dialog, trigger);
      if (!query.disabled) mainInput.focus({preventScroll:true});
      void bridge.naturalSearchStatus().then(snapshot => {
        if (session !== context || !dialog.open || starting || remoteRun || job?.groups || job?.local && !active(snapshot) || snapshot?.ok === false) return;
        if (!active(snapshot) && (!sameScope || detailsOf(read()).length || queryText && snapshot?.query !== query.value)) { setJob(null); return; }
        if (snapshot && !active(snapshot) && query.value !== snapshot.query) return;
        setJob(snapshot);
      }).catch(() => {});
    });

    async function searchScenes(run, photos, criteria, phrase, match, reasons) {
      const combined = visual?.compileFrameSearch?.(criteria.extra);
      const explicit = visual?.compileFrameSearch?.({ ocr: criteria.ocr, ocrMode: 'terms', color: criteria.color });
      const accept = frame => (!combined || combined(frame)) && (!explicit || explicit(frame));
      const hits = [];
      let scanned = 0, reused = 0, missed = 0, partial = 0, ocrMissing = 0;
      let shot = null, resumed = false;
      const revision = 'video-' + Date.now();
      const snapshot = complete => {
        if (localRun !== run) return;
        const items = complete ? hits.sort((a, b) => b.relevance - a.relevance) : hits.slice(0, 60);
        setJob({ id: revision, local: true, video: true, phase: complete ? 'completed' : 'scanning',
          query: criteria.query || reasons.join(' · '), results: items, total: photos.length, scanned,
          count: hits.length, cached: reused, missed, partial, ocrMissing, shot, resumed });
      };
      snapshot(false);
      for (const asset of photos) {
        const reference = refFor(asset);
        const request = { ...reference };
        if (dense.checked) request.detailed = true;
        if (window.jiancangTauriPlatform) request.step = true;
        let data;
        try {
          data = await readSceneBatches(bridge, request, run, () => localRun === run, progress => {
            if (!resumeHint) rememberProgress(true);
            shot = progress;
            snapshot(false);
          });
        } catch { missed++; }
        if (localRun !== run) return;
        if (data?.resumed) resumed = true;
        shot = null;
        if (data?.cached) reused++;
        if (data?.partial) partial++;
        if (data?.frames?.some(frame => frame.ocrStatus !== 'done')) ocrMissing++;
        if (getAsset(reference)) {
          const scenes = sceneMatches(asset, reference, data, accept, match, phrase, reasons,
            frame => window.jianCangCuration.localCaption({ tags: [] }, frame).description);
          if (scenes.length) hits.push(...scenes);
          // A missing or legacy frame index must not hide metadata matches.
          else if (!data?.frames?.length && !criteria.color && !criteria.ocr &&
            !criteria.extra?.color && !criteria.extra?.ocr && !criteria.extra?.ocrMode &&
            match(asset, { reason: data?.text })) {
            hits.push({ reference, relevance: 0, reason: '素材信息 · 无镜头位置', description: asset.name });
          }
        }
        if (++scanned < photos.length && (scanned <= 5 || scanned % 10 === 0)) snapshot(false);
      }
      if (window.jiancangTauriPlatform && !missed) rememberProgress(false);
      snapshot(true);
    }
    const evidence = asset => visual?.record(asset);
    function filteredPhotos(criteria) {
      const metadata = combinedMatcher(criteria);
      const base = visual?.compileSearch(extra);
      const explicit = visual?.compileSearch({ ocr: criteria.ocr, ocrMode: 'terms', color: criteria.color });
      const videoMode = range.value === 'videos';
      const comparison = videoMode ? null : visual.comparison;
      return (scopes.get(range.value) || []).filter(asset => metadata(asset) &&
        (videoMode ? !extra.facets || window.jianCangCuration.matches(asset, extra.facets) :
          (!comparison || comparison.ranks.has(asset.id)) && (!base || base(asset)) && (!explicit || explicit(asset))));
    }
    local.addEventListener('click', async () => {
      if (local.disabled || active(job)) return;
      const run = localRun = {};
      const text = query.value.trim();
      const criteria = read(), reasons = detailsOf(criteria);
      const videoMode = range.value === 'videos';
      const comparison = videoMode ? null : visual.comparison;
      const photos = filteredPhotos(criteria);
      const groups = new Map(), captions = new Map();
      let skipped = false;
      error = '';
      starting = true;
      render();
      try {
        const phrase = videoMode ? text.replace(/视频|短片/g, '').trim() : text;
        const match = phrase ? window.jianCangCuration.localMatcher(phrase) : () => true;
        if (videoMode) return await searchScenes(run, photos, criteria, phrase, match, reasons);
        for (const asset of photos) {
          const ref = refFor(asset);
          if (!groups.has(ref.registrationId)) groups.set(ref.registrationId, []);
          groups.get(ref.registrationId).push({ ...ref, id: ref.assetId });
        }
        if (profile?.configured && bridge.curationCache) {
          for (const [id, refs] of groups) {
            for (let i = 0; i < refs.length; i += 100) {
              if (localRun !== run) return;
              try {
                const result = checked(await bridge.curationCache(id, refs.slice(i, i + 100)));
                for (const item of result.items) captions.set(id + ':' + item.id, item.features);
              } catch { skipped = true; }
            }
          }
        }
        if (localRun !== run || active(job)) return;
        const results = [];
        let scanned = 0, indexed = 0;
        for (const asset of photos) {
          if (++scanned % 500 === 0) {
            await new Promise(resolve => setTimeout(resolve, 0));
            if (localRun !== run) return;
          }
          const reference = refFor(asset);
          const visual = captions.get(reference.registrationId + ':' + reference.assetId);
          const record = evidence(asset);
          if (record?.primaryColor) indexed++;
          const data = record ? { ...visual, primaryColor: record.primaryColor,
            reason: record.ocrStatus === 'done' ? [visual?.reason, record.text].join(' ') : visual?.reason } : visual;
          if (getAsset(reference) && match(asset, data)) {
            const score = comparison?.scores.get(asset.id);
            const hints = Number.isFinite(score) ? ['参考图 ' + Math.round(score * 100) + '%', ...reasons] : reasons;
            results.push({ reference, relevance: relevance(asset, phrase, match(asset), score),
              reason: explain(asset, phrase, hints, record, false), description: visual?.reason ||
                window.jianCangCuration.localCaption(asset, record).description || asset.note || (asset.tags || []).join('、') });
          }
        }
        results.sort((a, b) => b.relevance - a.relevance);
        setJob({ id: 'local-' + Date.now(), local: true, phase: 'completed', query: text || reasons.join(' · '), results,
          total: photos.length, indexed, cached: captions.size, skipped });
      } catch (caught) { if (localRun === run) error = caught.message || '本机匹配失败。'; }
      finally {
        if (localRun === run) { localRun.resume?.(); localRun = null; starting = false; render(); }
      }
    });
    dialog.addEventListener('close', () => {
      // A queued close event can arrive after the next opening.
      if (dialog.open) return;
      ++context;
      if (consent.open) consent.close('cancel');
      if (localRun) { localRun.resume?.(); localRun = null; starting = false; }
      if (job?.local) { job = null; displayed.clear(); results.replaceChildren(); }
    });
    close.addEventListener('click', () => dialog.close());
    setup.addEventListener('click', async () => {
      setup.disabled = true;
      await openSettings();
      await refreshProfile();
    });
    function changed() {
      if (active(job) || starting) return;
      error = '';
      setJob(null);
    }
    range.addEventListener('change', changed);
    dense.addEventListener('change', () => {
      try { resumeHint = localStorage.getItem(storageKey + '.videoProgress') === (dense.checked ? 'dense' : 'normal'); }
      catch { resumeHint = false; }
      changed();
    });
    query.addEventListener('input', changed);
    pause.onclick = () => {
      if (!localRun) return;
      localRun.paused = !localRun.paused;
      if (!localRun.paused) localRun.resume?.();
      render();
    };
    stop.addEventListener('click', async () => {
      if (localRun) {
        localRun.resume?.();
        localRun = null;
        starting = false;
        if (job?.video) job.phase = 'cancelled';
        render();
        return;
      }
      if (remoteRun) {
        remoteRun.cancelled = true;
        stopping = true;
        render();
        return;
      }
      stopping = true;
      render();
      try { await bridge.cancelNaturalSearch(job.id).then(checked); }
      catch (caught) { error = caught.message; }
      finally { stopping = false; render(); }
    });
    // Multiple text fields disable browser implicit form submission.
    for (const input of [query, ...Object.values(controls)]) input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (!local.disabled) local.click();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!local.disabled) local.click();
    });
    apply.addEventListener('click', async () => {
      if (apply.disabled || active(job) || consent.open || !dialog.open) return;
      const session = context;
      if (!profile?.configured) { setup.click(); return; }
      const text = mainInput.value.trim();
      if (!text || [...text].length > query.maxLength) {
        error = '请在顶部搜索框输入 1 至 240 个字符的画面描述。';
        mainInput.focus({ preventScroll: true });
        render();
        return;
      }
      query.value = text;
      const { provider, endpoint, model } = profile;
      starting = true;
      error = '';
      render();
      try {
        const criteria = read();
        if (criteria.color && !/^#?[\da-f]{6}$/iu.test(criteria.color)) throw new Error('请输入六位 HEX 色值。');
        const refs = filteredPhotos(criteria).map(refFor);
        if (!refs.length) throw new Error('目前范围和筛选条件下没有图片，请调整条件。');
        const host = new URL(endpoint).host;
        const groups = Math.ceil(refs.length / maximumImages);
        consentDetails.textContent = '服务 ' + host + ' · ' + model + '\n描述「' + text + '」\n' +
          '将发送 ' + refs.length + ' 张图片的画面摘要，可能含模型生成的标题、标签和备注。' +
          '尚无摘要时还会发送对应缩略图。' +
          (groups > 1 ? '将连续处理 ' + groups + ' 批，可能产生费用。关闭面板后仍会执行，可重新打开并停止。' : '') +
          '仅在本机查找可取消后改用「本机匹配」。';
        consent.returnValue = '';
        const answer = new Promise(resolve => consent.addEventListener('close', () => resolve(consent.returnValue), { once: true }));
        consent.showModal();
        cancel.focus();
        if (await answer !== 'send' || !dialog.open || context !== session || active(job)) return;
        remoteRun = {};
        await searchBatches(bridge, text, refs, { provider, endpoint, model }, remoteRun, setJob);
      } catch (caught) { error = caught.message; }
      finally {
        remoteRun = null;
        stopping = starting = false;
        query.value = mainInput.value.trim().slice(0, query.maxLength);
        render();
      }
    });
    bridge.onNaturalSearchChange(snapshot => {
      // The first desktop poll can replay an empty or completed AI search
      // after a user has already started a local query.
      if (remoteRun || localRun || ((job?.groups || job?.local) && !active(snapshot))) return;
      setJob(snapshot);
    });
    return trigger;
  };
})();
