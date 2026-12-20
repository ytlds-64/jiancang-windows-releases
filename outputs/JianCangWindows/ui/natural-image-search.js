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

  window.createJianCangNaturalImageSearch = ({ bridge, scope, refFor, getAsset, getImage, openAsset, openSettings }) => {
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
    query.required = true;
    query.maxLength = 240;
    query.autocomplete = 'off';
    queryLabel.append(query);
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
    actions.append(setup, stop, local, apply);
    const more = button('再显示 60 项');
    let pageSize = 60;
    more.addEventListener('click', () => { pageSize += 60; renderResults(); });
    form.append(queryLabel, rangeLabel, disclosure, actions, progress, feedback, issue, results, more);
    dialog.append(head, form);
    document.body.append(dialog);

    let profile = null;
    let loading = false;
    let localRun = null;
    let starting = false;
    let stopping = false;
    let opening = 0;
    let context = 0;
    let job = null;
    let error = '';
    let displayed = new Map();
    let scopes = new Map();

    function renderResults() {
      const previous = displayed;
      displayed = new Map();
      const cards = [];
      more.hidden = (job?.results?.length || 0) <= pageSize;
      for (const match of (job?.results || []).slice(0, pageSize)) {
        const { reference, description } = match;
        const asset = getAsset(reference);
        if (!asset) continue;
        const key = `${reference.registrationId}:${reference.assetId}`;
        let card = previous.get(key);
        if (!card) {
          card = button('', 'natural-search-result');
          const picture = node('img');
          picture.loading = 'lazy';
          picture.alt = '';
          picture.src = getImage(asset);
          const name = node('strong', '', asset.name);
          card.title = `${asset.name}\n${description}`;
          card.append(picture, name);
          card.addEventListener('click', () => {
            if (openAsset(reference, dialog)) return;
            error = '请回到这张素材所在的库或集合，再打开预览。';
            render();
          });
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
      stop.hidden = !running;
      stop.disabled = stopping;
      apply.hidden = running;
      local.hidden = running;
      local.disabled = busy || !photos.length || !query.value.trim();
      local.textContent = localRun ? '本机匹配中…' : '本机匹配';
      apply.disabled = range.value === "videos" || range.value.endsWith(":all") || busy || loading || !profile?.configured || !query.value.trim() || !photos.length || photos.length > maximumImages;
      apply.textContent = job?.phase === 'failed' || job?.phase === 'cancelled' || job?.skipped ? '重新 AI 找图' : 'AI 找图';
      if (range.value === 'videos') disclosure.textContent = '本机搜索视频名称、标签、备注和关键帧文字、主色。首次查找按需抽取最多三帧，关闭窗口可停止后续处理。';
      else if (range.value.endsWith(':all')) disclosure.textContent = '在本机分批匹配全部结果和已有摘要。使用 AI 找图时请切换到最多 120 张的小组。';
      else if (loading) disclosure.textContent = '正在读取 AI 服务设置…';
      else if (!profile?.configured) disclosure.textContent = '本机匹配会查找名称、标签和备注，不上传图片。如需 AI 找图，请先配置支持图片输入的服务。';
      else if (!photos.length) disclosure.textContent = '此范围没有可搜索的图片。';
      else {
        const host = new URL(profile.endpoint).hostname;
        const recipient = ['127.0.0.1', '[::1]'].includes(host) ? profile.label : `外部服务 ${profile.label}`;
        disclosure.textContent = `本机匹配只检查名称、标签、备注和已有的智能整理缓存。点击「AI 找图」会向 ${recipient}（${profile.model}）发送查找描述、画面摘要（可复用该模型生成的标题、标签和备注），以及本组最多 ${photos.length} 张尚无摘要的缩略图。摘要保存在本机供下次使用。`;
      }
      progress.hidden = !running;
      progress.max = job?.total || 1;
      progress.value = job?.phase === 'ranking' ? Math.min(progress.max, job.ranked + job.skipped) : job?.processed || 0;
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
        (job.skipped ? ' · 部分缓存不可用，已按素材信息匹配' : '') : messages[job?.phase] || '';
      feedback.hidden = !feedback.textContent;
      issue.textContent = error || job?.error || '';
      issue.hidden = !issue.textContent;
      renderResults();
    }

    async function refreshProfile() {
      const attempt = ++opening;
      loading = true;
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
      const { current, selected, videos, queryText } = scope();
      const session = ++context;
      if (!active(job) && !starting && queryText) query.value = queryText.slice(0, query.maxLength);
      scopes = new Map();
      range.replaceChildren();
      for (const [key, label, assets] of [['current', '当前范围（不含搜索词和画面筛选）', current], ['selected', '所选图片', selected]]) {
        if (!assets) continue;
        if (assets.length > maximumImages) {
          range.add(new Option(label + ' · 全部 ' + assets.length + ' 张（本机）', key + ':all'));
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
        range.add(new Option('视频关键帧 · ' + videos.length + ' 项（本机）', 'videos'));
        scopes.set('videos', videos);
        if (!current.length) range.value = 'videos';
      }
      if (selected?.length > 1) range.value = selected.length > maximumImages ? 'selected:all' : 'selected:0';
      error = '';
      void refreshProfile();
      dialog.showModal();
      if (!query.disabled) query.focus();
      void bridge.naturalSearchStatus().then(snapshot => {
        if (session !== context || !dialog.open || starting || job?.local && !active(snapshot) || snapshot?.ok === false) return;
        if (!active(snapshot) && queryText && snapshot?.query !== query.value) { setJob(null); return; }
        if (snapshot && !query.value) query.value = snapshot.query;
        setJob(snapshot);
      }).catch(() => {});
    });

    local.addEventListener('click', async () => {
      if (local.disabled || active(job)) return;
      const run = localRun = {};
      const text = query.value.trim();
      const photos = scopes.get(range.value);
      const groups = new Map(), captions = new Map();
      let skipped = false;
      error = '';
      starting = true;
      render();
      try {
        const videoMode = range.value === 'videos';
        const phrase = videoMode ? text.replace(/视频|短片/g, '').trim() : text;
        const match = phrase ? window.jianCangCuration.localMatcher(phrase) : () => true;
        let analyzed = 0, reused = 0;
        for (const asset of photos) {
          const ref = refFor(asset);
          if (!groups.has(ref.registrationId)) groups.set(ref.registrationId, []);
          groups.get(ref.registrationId).push({ ...ref, id: ref.assetId });
        }
        if (videoMode && phrase) {
          for (const asset of photos) {
            if (localRun !== run) return;
            local.textContent = '读取视频 ' + (++analyzed) + ' / ' + photos.length;
            if (match(asset)) continue;
            try {
              const result = checked(await bridge.videoText(refFor(asset)));
              if (result.cached) reused++;
              captions.set(asset.sourceLibraryId + ':' + asset.sourceAssetId, { reason: result.text });
            } catch { skipped = true; }
          }
        } else if (!videoMode && profile?.configured && bridge.curationCache) {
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
        let scanned = 0;
        for (const asset of photos) {
          if (++scanned % 500 === 0) {
            await new Promise(resolve => setTimeout(resolve, 0));
            if (localRun !== run) return;
          }
          const reference = refFor(asset);
          const visual = captions.get(reference.registrationId + ':' + reference.assetId);
          if (getAsset(reference) && match(asset, visual)) {
            const relevance = asset.name === phrase ? 5 : asset.tags?.includes(phrase) ? 4 :
              asset.name?.includes(phrase) ? 3 : match(asset) ? 2 : 1;
            results.push({ reference, relevance, description: visual?.reason || asset.note || (asset.tags || []).join('、') });
          }
        }
        results.sort((a, b) => b.relevance - a.relevance);
        setJob({ id: 'local-' + Date.now(), local: true, phase: 'completed', query: text, results,
          total: photos.length, cached: videoMode ? reused : captions.size, skipped });
      } catch (caught) { if (localRun === run) error = caught.message || '本机匹配失败。'; }
      finally {
        if (localRun === run) { localRun = null; starting = false; render(); }
      }
    });
    dialog.addEventListener('close', () => {
      ++context;
      if (consent.open) consent.close('cancel');
      if (localRun) { localRun = null; starting = false; }
      if (job?.local) { job = null; displayed.clear(); results.replaceChildren(); }
    });
    close.addEventListener('click', () => dialog.close());
    setup.addEventListener('click', async () => {
      setup.disabled = true;
      await openSettings();
      await refreshProfile();
    });
    range.addEventListener('change', render);
    query.addEventListener('input', render);
    stop.addEventListener('click', async () => {
      stopping = true;
      render();
      try { await bridge.cancelNaturalSearch(job.id).then(checked); }
      catch (caught) { error = caught.message; }
      finally { stopping = false; render(); }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!local.disabled) local.click();
    });
    apply.addEventListener('click', async () => {
      if (apply.disabled || active(job) || consent.open || !dialog.open) return;
      const session = context;
      const text = query.value.trim();
      const photos = scopes.get(range.value);
      const { provider, endpoint, model } = profile;
      starting = true;
      error = '';
      render();
      try {
        const host = new URL(endpoint).host;
        consentDetails.textContent = '服务 ' + host + ' · ' + model + '\n描述「' + text + '」\n' +
          '会发送此范围内 ' + photos.length + ' 张图片的画面摘要，其中可能含模型生成的标题、标签和备注。' +
          '尚无摘要时还会发送对应缩略图。仅在本机查找可取消后改用「本机匹配」。';
        consent.returnValue = '';
        const answer = new Promise(resolve => consent.addEventListener('close', () => resolve(consent.returnValue), { once: true }));
        consent.showModal();
        cancel.focus();
        if (await answer !== 'send' || !dialog.open || context !== session || active(job)) return;
        const snapshot = checked(await bridge.startNaturalSearch(text, photos.map(refFor), { provider, endpoint, model }));
        // Progress can arrive before the response to start the job.
        if (job?.id !== snapshot.id) setJob(snapshot);
      } catch (caught) { error = caught.message; }
      finally { starting = false; render(); }
    });
    bridge.onNaturalSearchChange(setJob);
    return trigger;
  };
})();
