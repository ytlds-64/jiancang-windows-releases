'use strict';

(() => {
  const fieldLabels = { title: '重命名', tags: '追加标签', note: '替换备注' };
  const itemsPerPage = 48;
  const itemsPerRequest = 300;
  const localProvider = 'lmstudio';
  const selectionKey = 'jiancang-ai-suggestion-selection-v1';
  const accessMessages = {
    'sync-disabled': '当前同步库以只读方式连接。开启双向同步后可应用现有建议。',
    'sync-upgrade': '请在 iPhone 或 iPad 的见藏中将此库升级到格式 6，回到 Windows 刷新后再开启双向同步。',
    'sync-incomplete': 'iCloud 还在同步变更记录。等待读取完整后再应用建议。',
    eagle: '请在 Eagle 中打开同一份库，再开启双向同步，即可应用现有建议。',
    unavailable: '素材或素材库暂不可用。重新连接后可继续。',
    changed: '图片已变化。请重新生成建议后应用。',
  };

  function node(tag, className, text) {
    const value = document.createElement(tag);
    if (className) value.className = className;
    if (text !== undefined) value.textContent = text;
    return value;
  }

  function button(label, className) {
    const value = node('button', className, label);
    value.type = 'button';
    return value;
  }

  function heading(text, closeDialog, onClose = () => closeDialog.close()) {
    const head = node('div', 'dialog-head ai-head');
    const title = node('h2', '', text);
    title.id = closeDialog.id + '-title';
    const close = button('×', 'icon-button ai-close');
    close.setAttribute('aria-label', '关闭');
    close.addEventListener('click', onClose);
    head.append(title, close);
    closeDialog.setAttribute('aria-labelledby', title.id);
    return { head, close };
  }

  function inputField(label, control) {
    const wrap = node('label', 'ai-input-field');
    wrap.append(node('span', '', label), control);
    return wrap;
  }

  function messageBox() {
    const element = node('p', 'ai-message');
    element.hidden = true;
    element.setAttribute('role', 'status');
    return element;
  }

  function errorAt(element, text) {
    element.textContent = text || '';
    element.hidden = !text;
  }

  function response(value) {
    if (value?.ok === false) throw new Error(value.message || '操作未完成，请重试。');
    return value;
  }

  const pending = task => task.state === 'waiting' || task.state === 'running';
  const emptyChoices = () => ({ mode: null, overrides: new Map(), tagIndices: new Map() });
  const candidateTags = new WeakMap();
  function tagOptions(task) {
    if (!candidateTags.has(task)) {
      const key = name => name.normalize('NFKC').trim().toLowerCase();
      const known = new Set((task.original?.tags || []).map(key));
      const options = [];
      for (const [index, name] of (task.suggestion?.tags || []).entries()) {
        if (known.has(key(name))) continue;
        options.push(index);
        known.add(key(name));
      }
      candidateTags.set(task, options);
    }
    return candidateTags.get(task);
  }

  function remainingFields(task) {
    if (task.state !== 'ready') return [];
    return Object.keys(fieldLabels).filter(key => !task.applied.includes(key) &&
      (key === 'tags' ? tagOptions(task).length : task.suggestion[key]?.length));
  }

  function needsFill(task, key) {
    const original = task.original;
    if (key === 'tags') return !(original?.hasTags ?? original?.tags?.some(tag => tag.trim()));
    if (key === 'title') return original?.titleNeedsSuggestion ?? !original?.name?.trim();
    return !(original?.hasNote ?? original?.note?.trim());
  }

  function fieldChoice(choices, task, key) {
    const override = choices.overrides.get(task.taskId)?.get(key);
    if (override !== undefined) return override;
    if (choices.mode === 'all') return false;
    if (choices.mode === 'blank' && needsFill(task, key)) return true;
    return null;
  }

  const chosen = (choices, task, key) => fieldChoice(choices, task, key) !== null;
  const skipped = (choices, task, key) => choices.mode === 'blank' && !needsFill(task, key) &&
    !choices.overrides.get(task.taskId)?.has(key);

  function incomplete(batch, choices) {
    return !!batch && (batch.paused || batch.checkpointFailed || batch.tasks.some(task =>
      task.state !== 'ready' || task.applyError || remainingFields(task).some(key => !skipped(choices, task, key))));
  }

  function savedChoices(batch) {
    const result = emptyChoices();
    try {
      const saved = JSON.parse(localStorage.getItem(selectionKey));
      if (!batch || saved?.id !== batch.id || !Array.isArray(saved.rows)) return result;
      if (saved.mode === 'blank' || saved.mode === 'all') result.mode = saved.mode;
      const ids = new Set(batch.tasks.map(task => task.taskId));
      for (const [taskId, entries] of saved.rows) {
        if (!ids.has(taskId) || !Array.isArray(entries)) continue;
        const choices = entries.slice(0, 3).filter(([key, fillMissing]) =>
          Object.hasOwn(fieldLabels, key) && (typeof fillMissing === 'boolean' || fillMissing === null));
        if (choices.length) result.overrides.set(taskId, new Map(choices));
      }
      if (Array.isArray(saved.tags)) {
        const byId = new Map(batch.tasks.map(task => [task.taskId, task]));
        for (const [id, indices] of saved.tags) {
          const task = byId.get(id);
          if (!task || !Array.isArray(indices) || !indices.length || indices.length > 16 ||
              !indices.every(i => tagOptions(task).includes(i))) continue;
          result.tagIndices.set(id, new Set(indices));
        }
      }
      return result;
    } catch { return emptyChoices(); }
  }

  function settingsDialog(bridge, glyph, notify, onSaved) {
    const dialog = node('dialog', 'ai-dialog ai-settings');
    dialog.id = 'asset-suggestion-settings';
    const { head } = heading('AI 接口设置', dialog);
    head.firstElementChild.prepend(glyph('adjust'));
    const form = node('form', 'ai-settings-form');
    const provider = node('select');
    for (const [value, title] of [['compatible', 'OpenAI 兼容接口'], [localProvider, '本机模型']]) {
      const option = node('option', '', title);
      option.value = value;
      provider.append(option);
    }
    const endpoint = node('input');
    endpoint.type = 'url';
    endpoint.required = true;
    endpoint.maxLength = 2048;
    endpoint.spellcheck = false;
    const model = node('input');
    model.type = 'text';
    model.required = true;
    model.maxLength = 200;
    model.placeholder = '填写支持图片输入的模型名称';
    model.spellcheck = false;
    const key = node('input');
    key.type = 'password';
    key.autocomplete = 'new-password';
    key.maxLength = 4096;
    const clear = node('input');
    clear.type = 'checkbox';
    const clearField = node('label', 'ai-check ai-clear');
    clearField.append(clear, node('span', '', '清除已保存的密钥'));
    const description = node('p', 'ai-help');
    const keyLabel = inputField('API 密钥', key);
    const fetchModels = button('测试连接并读取模型', 'outline-button');
    const selection = node('select', 'ai-model-selection');
    selection.setAttribute('aria-label', '服务模型列表');
    selection.hidden = true;
    const modelOptions = node('div', 'ai-model-options');
    const modelsStatus = node('p', 'ai-help');
    modelsStatus.setAttribute('role', 'status');
    modelOptions.append(fetchModels, selection, modelsStatus);
    const error = messageBox();
    const footer = node('div', 'ai-footer');
    const save = button('保存', 'primary-button');
    save.type = 'submit';
    const cancel = button('取消', 'outline-button');
    cancel.addEventListener('click', () => dialog.close());
    footer.append(cancel, save);
    const fields = node('div', 'ai-settings-fields');
    fields.append(inputField('AI 服务', provider), description, inputField('API 地址', endpoint),
      inputField('模型', model), modelOptions, keyLabel, clearField, error);
    form.append(fields, footer);
    dialog.append(head, form);
    document.body.append(dialog);

    let profiles;
    let shownProvider;
    let activeLookup = 0;
    const drafts = new Map();
    const currentInput = () => ({ endpoint: endpoint.value, model: model.value, key: key.value, clearKey: clear.checked });

    function resetModels() {
      catalogue = [];
      cancelCheck();
      selection.hidden = true;
      selection.replaceChildren();
      modelsStatus.textContent = '';
      fetchModels.disabled = false;
    }

    function showProfile() {
      shownProvider = provider.value;
      const local = shownProvider === localProvider;
      const saved = profiles?.[shownProvider];
      const draft = drafts.get(shownProvider);
      endpoint.value = draft?.endpoint ?? saved?.endpoint ?? '';
      endpoint.placeholder = local ? 'http://127.0.0.1:1234/v1' : 'https://example.com/v1';
      model.value = draft?.model ?? saved?.model ?? '';
      key.value = draft?.key ?? '';
      key.placeholder = saved?.hasKey ? '已保存，留空可保留' : local ? '仅在服务器要求认证时填写' : '根据服务要求填写';
      keyLabel.firstElementChild.textContent = local ? '访问令牌' : 'API 密钥';
      clear.checked = draft?.clearKey ?? false;
      clearField.hidden = !saved?.hasKey;
      description.textContent = local ?
        '启动本机 OpenAI 兼容服务，选择支持图片输入的模型。见藏会将用于分析的缩略图交给此本机地址。' :
        '可填基础地址或完整的 /chat/completions 地址。生成建议时会把选中的缩略图发送到填入的服务。';
      modelOptions.hidden = false;
      resetModels();
      errorAt(error, '');
    }

    function show(config) {
      profiles = config?.profiles;
      drafts.clear();
      provider.value = config?.provider || 'compatible';
      showProfile();
      if (!dialog.open) dialog.showModal();
      provider.focus();
    }

    provider.addEventListener('change', () => {
      drafts.set(shownProvider, currentInput());
      showProfile();
    });
    endpoint.addEventListener('input', () => { key.value = ''; resetModels(); });
    clear.addEventListener('change', () => { if (clear.checked) key.value = ''; resetModels(); });
    key.addEventListener('input', () => { if (key.value) clear.checked = false; resetModels(); });
    let catalogue = [];
    let probeArmed = false;
    const probe = button('验证图片输入', 'outline-button');
    const modelDetail = node('p', 'ai-help');
    const stop = button('取消检测', 'outline-button');
    stop.hidden = true;
    modelOptions.append(probe, stop, modelDetail);
    function refreshDetail() {
      probeArmed = false;
      probe.textContent = '验证图片输入';
      probe.disabled = !model.value.trim();
      const item = catalogue.find(row => row.id === model.value);
      const states = new Map([['running','运行中'],['ready','运行中'],['loaded','运行中'],['loading','加载中'],['sleeping','休眠'],['unloaded','未加载']]);
      modelDetail.textContent = !item ? '' : (states.get(item.state) || '状态未知') + ' · ' +
        (item.vision === true ? '服务声明支持图片' : item.vision === false ? '服务声明不支持图片' : '图片能力待验证');
    }
    function cancelCheck() {
      activeLookup++;
      stop.hidden = true;
      fetchModels.disabled = false;
      modelsStatus.textContent = '';
      refreshDetail();
    }
    stop.onclick = cancelCheck;
    selection.addEventListener('change', () => {
      if (selection.value) model.value = selection.value;
      cancelCheck();
    });
    model.addEventListener('input', () => { selection.value = model.value; cancelCheck(); });
    probe.onclick = () => {
      if (!probeArmed) {
        probeArmed = true;
        probe.textContent = '发送测试图';
        modelDetail.textContent = '将向 ' + (endpoint.value || '本机服务') + ' 发送内置色块，可能加载模型。不会发送你的素材。';
        return;
      }
      lookup(true);
    };
    fetchModels.addEventListener('click', () => lookup(false));
    async function lookup(testImage) {
      if (!testImage) resetModels();
      const token = ++activeLookup;
      fetchModels.disabled = probe.disabled = true;
      stop.hidden = false;
      modelsStatus.textContent = testImage ? '正在验证图片输入…' : '正在连接…';
      try {
        const result = response(await bridge.listLocalSuggestionModels({
          ...currentInput(), provider: shownProvider, details: true, probe: testImage,
        }));
        if (token !== activeLookup || !dialog.open) return;
        if (testImage) {
          modelsStatus.textContent = result.matched ? '测试图识别正确' : '无法确认图片能力，请检查模型和接口。';
          return;
        }
        catalogue = result.map(item => typeof item === 'string' ? { id: item } : item);
        modelsStatus.textContent = catalogue.length ? '服务在线 · 共 ' + catalogue.length + ' 个模型' : '服务在线，未列出模型，可手填名称。';
        selection.replaceChildren(new Option('选择模型', ''), ...catalogue.map(item => new Option(item.id, item.id)));
        selection.value = catalogue.some(row => row.id === model.value) ? model.value : '';
        selection.hidden = !catalogue.length;
      } catch (problem) {
        if (token === activeLookup) modelsStatus.textContent = problem?.message || '无法连接服务，请检查地址。';
      } finally {
        if (token === activeLookup) {
          stop.hidden = true;
          fetchModels.disabled = false;
          refreshDetail();
        }
      }
    }
    dialog.addEventListener('close', () => { key.value = ''; drafts.clear(); resetModels(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      provider.disabled = true;
      errorAt(error, '');
      try {
        const config = response(await bridge.saveSuggestionSettings({ provider: provider.value, ...currentInput() }));
        dialog.close();
        onSaved(config);
        notify(config.clearedPreviousKey ? '已保存新地址。原服务的密钥已清除。' : '已保存 AI API 设置。');
      } catch (problem) { errorAt(error, problem?.message); }
      finally { save.disabled = false; provider.disabled = false; }
    });
    return { show };
  }

  window.createJianCangAssetSuggestions = function ({ bridge, glyph, thumbnailURL, openSyncStatus, openEagleWrite, copyAsset, onTaskSummary, notify = () => {} }) {
    function thumbnail(parent, { id, registrationId }) {
      const frame = node('span', 'ai-thumb');
      parent.prepend(frame);
      const unavailable = () => {
        frame.title = '缩略图暂不可用';
        frame.replaceChildren(glyph('image'));
      };
      if (!id || !registrationId) return unavailable();
      const image = node('img', 'ai-preview');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', unavailable, { once: true });
      image.src = thumbnailURL(registrationId, id);
      frame.append(image);
    }
    const dialog = node('dialog', 'ai-dialog ai-review');
    dialog.id = 'asset-suggestions';
    const { head, close } = heading('AI 整理建议', dialog, closeReview);
    head.firstElementChild.prepend(glyph('sparkle'));
    const setup = button('API 设置', 'outline-button');
    setup.prepend(glyph('adjust'));
    const collapse = button('收起', 'outline-button');
    const headerTools = node('div', 'ai-head-tools');
    headerTools.append(setup, collapse, close);
    head.append(headerTools);
    const intro = node('div', 'ai-intro');
    const statusLine = node('div', 'ai-status-line');
    const statusText = node('p', 'ai-help');
    statusText.setAttribute('role', 'status');
    const progress = node('progress', 'ai-progress');
    progress.setAttribute('aria-label', '生成进度');
    statusLine.append(statusText, progress);
    const recipient = node('p', 'ai-help ai-recipient');
    recipient.hidden = true;
    const checkpointWarning = node('p', 'ai-help ai-checkpoint-warning', '这批进度暂未写入本机，请检查存储。');
    checkpointWarning.hidden = true;
    intro.append(statusLine, recipient, checkpointWarning);
    const body = node('div', 'ai-review-body');
    const layoutSwitch = node('div', 'ai-layout');
    layoutSwitch.setAttribute('role', 'group');
    layoutSwitch.setAttribute('aria-label', '素材显示方式');
    body.dataset.layout = 'grid';
    for (const [layout, icon, label] of [['grid', 'tileGrid', '缩略图'], ['list', 'listRows', '文件列表']]) {
      const control = button('', 'icon-button');
      control.title = label;
      control.setAttribute('aria-label', label);
      control.setAttribute('aria-pressed', String(layout === body.dataset.layout));
      control.append(glyph(icon));
      control.addEventListener('click', () => {
        if (body.dataset.layout === layout) return;
        const top = body.getBoundingClientRect().top;
        const current = [...body.children].find(row => row.getBoundingClientRect().bottom > top);
        body.dataset.layout = layout;
        for (const option of layoutSwitch.children) option.setAttribute('aria-pressed', String(option === control));
        if (current) body.scrollTop = current.offsetTop;
      });
      layoutSwitch.append(control);
    }
    statusLine.append(layoutSwitch);
    const pager = node('div', 'ai-review-pager');
    const previousPage = button('上一页', 'outline-button');
    const nextPage = button('下一页', 'outline-button');
    const pageLabel = node('span', 'ai-help');
    pager.setAttribute('aria-label', 'AI 整理建议分页');
    pager.setAttribute('role', 'navigation');
    pager.hidden = true;
    pager.append(previousPage, pageLabel, nextPage);
    const issues = messageBox();
    const footer = node('div', 'ai-footer ai-review-footer');
    const bulkControls = node('div', 'ai-bulk-controls');
    const bulkChecks = node('div', 'ai-bulk-checks');
    const bulkHelp = node('p', 'ai-help', '空白项也包含乱码或自动生成的文件名。');
    bulkHelp.id = 'asset-suggestions-blank-help';
    function bulkChoice(kind, text) {
      const control = node('input');
      control.type = 'checkbox';
      control.dataset.aiBulk = kind;
      const label = node('label', 'ai-check');
      label.append(control, node('span', '', text));
      bulkChecks.append(label);
      return control;
    }
    const choosePage = bulkChoice('page', '全选本页');
    const chooseAll = bulkChoice('all', '勾选全部');
    chooseAll.title = '跨页勾选本批次全部可写字段及新标签';
    const chooseBlank = bulkChoice('blank', '勾选空白项');
    chooseBlank.setAttribute('aria-describedby', bulkHelp.id);
    bulkControls.append(bulkChecks, bulkHelp);
    const generate = button('生成建议', 'primary-button');
    const suspend = button('暂停生成', 'outline-button');
    const retryFailed = button('重试失败项', 'outline-button');
    const dismiss = button('取消', 'outline-button');
    const save = button('应用建议', 'primary-button');
    const buttons = node('div', 'ai-footer-buttons');
    buttons.append(dismiss, suspend, retryFailed, generate, save);
    footer.append(bulkControls, buttons);
    dialog.append(head, intro, body, pager, issues, footer);
    document.body.append(dialog);

    let config;
    let staged = [];
    let batch;
    let batchId;
    let awaitingStart = false;
    let saving = false;
    let changingProgress = false;
    let dismissing = false;
    let openingAccess = false;
    let accessRefresh = 0;
    let opening = 0;
    let loading = false;
    let choices = emptyChoices();
    let backgroundRevision = 0;
    let discardedBatchId;
    let page = 0;
    let applicationProgress = '';
    const settings = settingsDialog(bridge, glyph, notify, next => { config = next; if (dialog.open) render(); });
    const isRunning = candidate => !!candidate && !candidate.paused && !candidate.stopped && candidate.tasks.some(pending);
    const busy = () => awaitingStart || saving || changingProgress || dismissing || openingAccess || !!batch?.applying;

    async function openSettings() {
      try { config = response(await bridge.suggestionSettings()); settings.show(config); }
      catch (error) { notify(error?.message || '无法读取 AI API 设置。'); }
    }

    function setBatch(next) {
      if (next?.id !== batch?.id) { page = 0; choices = savedChoices(next); }
      batch = next;
      if (next) reportBackgroundTasks(next);
      if (dialog.open) render();
    }

    function reportBackgroundTasks(next) {
      if (!next) { onTaskSummary?.(null); return; }
      const nextChoices = next?.id === batch?.id ? choices : savedChoices(next);
      const summary = { waiting: 0, running: 0, failed: 0, applyFailed: 0, review: 0, cancelled: 0,
        paused: next.paused, stopped: next.stopped, applying: next.applying, checkpointFailed: next.checkpointFailed };
      for (const task of next.tasks) {
        if (task.state === 'waiting' || task.state === 'running' || task.state === 'failed' || task.state === 'cancelled') {
          summary[task.state]++;
        } else if (task.applyError) summary.applyFailed++;
        else if (remainingFields(task).some(key => !skipped(nextChoices, task, key))) summary.review++;
      }
      onTaskSummary?.(summary);
    }

    function saveChoices() {
      if (!batch?.id) return;
      try {
        const rows = [...choices.overrides].map(([id, fields]) => [id, [...fields]]);
        localStorage.setItem(selectionKey, JSON.stringify({ id: batch.id, mode: choices.mode, rows, tags: [...choices.tagIndices].map(([id, set]) => [id, [...set]]) }));
      } catch { /* Selections remain in memory if the profile is unavailable. */ }
      reportBackgroundTasks(batch);
    }

    async function refreshAccess() {
      if (!dialog.open || !batch?.tasks.some(task => remainingFields(task).length)) return;
      const expected = batch.id;
      const request = ++accessRefresh;
      try {
        const next = response(await bridge.getSuggestions());
        if (request !== accessRefresh || !dialog.open || next?.id !== expected || batch?.id !== expected) return;
        const changed = next.tasks.some((task, index) => task.writeBlock !== batch.tasks[index]?.writeBlock ||
          task.writable !== batch.tasks[index]?.writable);
        if (changed) setBatch(next);
      } catch (error) {
        if (request === accessRefresh && dialog.open) errorAt(issues, error?.message);
      }
    }

    function closeReview() {
      if (busy()) return;
      ++opening;
      ++accessRefresh;
      loading = false;
      dialog.close();
    }

    async function dismissReview() {
      if (busy()) return;
      dismissing = true;
      renderToolbar();
      try {
        if (batch?.id) {
          const id = batch.id;
          response(await bridge.discardSuggestions(id));
          discardedBatchId = id;
          reportBackgroundTasks(null);
          try { localStorage.removeItem(selectionKey); } catch { /* This batch cannot be reopened. */ }
        }
        ++opening;
        ++accessRefresh;
        loading = false;
        batchId = null;
        setBatch(null);
        dialog.close();
      } catch (error) { errorAt(issues, error?.message); }
      finally { dismissing = false; renderToolbar(); }
    }

    const sameAssets = (first, second) => {
      if (first.length !== second.length) return false;
      const scoped = new Set(first.map(item => `${item.registrationId}:${item.id}`));
      return second.every(item => scoped.has(`${item.registrationId}:${item.id}`));
    };

    async function open(assets, { showFailures = false } = {}) {
      const token = ++opening;
      if (assets) page = 0;
      loading = true;
      if (!dialog.open) dialog.showModal();
      errorAt(issues, '');
      render();
      try {
        const [settingsValue, active] = await Promise.all([bridge.suggestionSettings(), bridge.getSuggestions()]);
        if (token !== opening || !dialog.open) return;
        config = response(settingsValue);
        const activeBatch = response(active);
        staged = (assets ?? []).filter(asset => !asset.trashed && (asset.kind === 'image' || asset.extension === 'livp'))
          .map(asset => ({ id: asset.sourceAssetId, registrationId: asset.sourceLibraryId, name: asset.name }));
        if (activeBatch?.id && activeBatch.id !== discardedBatchId &&
            (!staged.length || sameAssets(staged, activeBatch.tasks) || isRunning(activeBatch) || activeBatch.paused || activeBatch.applying)) {
          if (!sameAssets(staged, activeBatch.tasks)) staged = activeBatch.tasks.map(({ id, registrationId, name }) => ({ id, registrationId, name }));
          batchId = activeBatch.id;
          setBatch(activeBatch);
          if (showFailures) {
            const firstFailure = activeBatch.tasks.findIndex(task => task.state === 'failed' || task.applyError);
            if (firstFailure >= 0) page = Math.floor(firstFailure / itemsPerPage);
          }
        } else {
          if (!activeBatch || activeBatch.id !== discardedBatchId) reportBackgroundTasks(activeBatch);
          batchId = null;
          setBatch(null);
        }
      } catch (error) {
        if (token === opening) errorAt(issues, error?.message || '无法读取 AI 整理状态。');
      } finally {
        if (token === opening) {
          loading = false;
          if (dialog.open) {
            render();
            if (showFailures && !retryFailed.hidden && !retryFailed.disabled) retryFailed.focus({ preventScroll: true });
          }
        }
      }
    }

    const candidateFields = task => task.writable ? remainingFields(task) : [];

    const pageTasks = () => batch?.tasks.slice(page * itemsPerPage, (page + 1) * itemsPerPage) ?? [];
    const partiallyTagged = (task, key) => key === 'tags' && choices.tagIndices.has(task.taskId) &&
      choices.tagIndices.get(task.taskId).size < tagOptions(task).length;
    function updateCheck(input, tasks) {
      let available = 0, selected = 0, partial = false;
      for (const task of tasks) for (const key of candidateFields(task)) {
        available++;
        if (!chosen(choices, task, key)) continue;
        selected++;
        partial ||= partiallyTagged(task, key);
      }
      input.checked = !!available && selected === available && !partial;
      input.indeterminate = !!selected && !input.checked;
      input.disabled = busy() || loading || !available;
    }

    function override(task, key, checked) {
      const fields = choices.overrides.get(task.taskId) ?? new Map();
      fields.set(key, checked ? choices.mode === 'blank' && needsFill(task, key) : null);
      choices.overrides.set(task.taskId, fields);
      if (key === 'tags') choices.tagIndices.delete(task.taskId);
    }
    function selectTasks(tasks, checked) {
      if (busy() || loading) return;
      for (const task of tasks) for (const key of candidateFields(task)) override(task, key, checked);
      saveChoices();
      render();
    }

    function renderToolbar() {
      const working = isRunning(batch);
      const paused = batch?.paused === true;
      const pendingSuggestions = batch?.tasks.some(pending);
      const options = batch?.tasks.flatMap(task => candidateFields(task).map(key => [task, key])) ?? [];
      const selected = options.filter(([task, key]) => chosen(choices, task, key));
      const checked = selected.length;
      const hasMissingOnly = selected.some(([task, key]) => fieldChoice(choices, task, key) === true);
      const fillOptions = options.filter(([task, key]) => needsFill(task, key));
      const filled = fillOptions.filter(([task, key]) => fieldChoice(choices, task, key) === true).length;
      bulkControls.hidden = !options.length && !pendingSuggestions;
      updateCheck(choosePage, pageTasks());
      const partial = selected.some(([task, key]) => partiallyTagged(task, key));
      chooseAll.checked = checked > 0 && checked === options.length && !partial && !hasMissingOnly ||
        !options.length && choices.mode === 'all';
      chooseAll.indeterminate = checked > 0 && !chooseAll.checked;
      chooseAll.disabled = loading || busy() || !options.length && !pendingSuggestions;
      chooseBlank.checked = choices.mode === 'blank' && !partial && filled === fillOptions.length && checked === filled;
      chooseBlank.indeterminate = (choices.mode === 'blank' || filled > 0) && !chooseBlank.checked;
      chooseBlank.disabled = loading || busy() || !fillOptions.length && !pendingSuggestions;
      generate.hidden = working || paused;
      generate.disabled = loading || busy() || !config?.configured || !staged.length;
      generate.textContent = batch?.id ? '重新生成' : '生成建议';
      generate.className = batch?.id ? 'outline-button' : 'primary-button';
      suspend.hidden = !working && !paused;
      suspend.disabled = loading || busy() || paused && !batch.canResume;
      suspend.textContent = paused ? '继续生成' : '暂停生成';
      retryFailed.hidden = !batch?.tasks.some(task => task.state === 'failed');
      retryFailed.disabled = loading || busy() || paused || batch?.stopped === true;
      collapse.hidden = !batch;
      collapse.textContent = working ? '收起到后台' : '收起';
      close.setAttribute('aria-label', batch ? '收起 AI 整理建议' : '关闭');
      dismiss.textContent = working || paused ? '取消任务' : batch ? '清除建议' : '取消';
      close.disabled = collapse.disabled = dismiss.disabled = setup.disabled = busy();
      save.hidden = !batch;
      save.disabled = loading || busy() || !checked;
      save.textContent = saving ? applicationProgress || '正在应用…' : checked ? `应用 ${checked} 个字段` : '应用建议';
    }

    function fieldPreview(task, key) {
      const value = task.suggestion[key];
      if (!value?.length) return null;
      const row = node('div', 'ai-review-field');
      const remaining = remainingFields(task).includes(key);
      const label = node(remaining ? 'label' : 'div', 'ai-check');
      if (remaining) {
        const control = node('input');
        control.type = 'checkbox';
        control.dataset.aiChoice = `${task.taskId}:${key}`;
        control.setAttribute('aria-label', `${task.name} ${fieldLabels[key]}`);
        control.indeterminate = task.writable && chosen(choices, task, key) && partiallyTagged(task, key);
        control.checked = task.writable && chosen(choices, task, key) && !control.indeterminate;
        control.disabled = !task.writable || busy();
        control.addEventListener('change', () => {
          if (busy() || loading) return;
          override(task, key, control.checked);
          saveChoices();
          render();
        });
        label.append(control);
      }
      const suffix = task.applied.includes(key) ? ' · 已应用' : skipped(choices, task, key) ? ' · 已跳过' : '';
      label.append(node('span', '', fieldLabels[key] + suffix));
      row.append(label);
      if (key === 'tags') {
        const tags = node('div', 'ai-tags');
        const options = tagOptions(task);
        const checked = choices.tagIndices.get(task.taskId) || new Set(options);
        for (const [index, tag] of value.entries()) {
          if (task.applied.includes('tags') && task.acceptedTagIndices && !task.acceptedTagIndices.includes(index)) continue;
          const candidate = options.includes(index);
          const chip = node(candidate && remaining ? 'label' : 'span', 'ai-tag');
          if (!candidate) { chip.classList.add('was-present'); chip.title = '已有相同标签'; }
          if (remaining && candidate) {
            const control = node('input');
            control.type = 'checkbox';
            control.dataset.aiChoice = task.taskId + ':tag:' + index;
            control.checked = task.writable && chosen(choices, task, key) && checked.has(index);
            control.disabled = !task.writable || busy();
            control.addEventListener('change', () => {
              if (busy() || loading) return;
              const next = new Set(chosen(choices, task, key) ? checked : []);
              if (control.checked) next.add(index); else next.delete(index);
              override(task, key, !!next.size);
              if (next.size && next.size < options.length) choices.tagIndices.set(task.taskId, next);
              saveChoices();
              render();
            });
            chip.append(control);
          }
          chip.append(tag);
          tags.append(chip);
        }
        row.append(tags);
      } else row.append(node('p', '', value));
      if (key === 'note' && (task.original?.note || task.original?.noteAvailable)) {
        const note = node('details', 'ai-original-note');
        const original = node('p', '', task.original.note || '正在读取…');
        note.append(node('summary', '', '查看原备注'), original);
        if (task.original.note === undefined) {
          note.addEventListener('toggle', async () => {
            if (!note.open) return;
            try { original.textContent = response(await bridge.getSuggestionOriginalNote(task.taskId)); }
            catch (error) { original.textContent = error?.message || '无法读取原备注。'; }
          });
        }
        row.append(note);
      }
      return row;
    }

    function taskPreview(task) {
      const item = node('article', 'ai-task');
      const title = node('header', 'ai-task-heading');
      thumbnail(title, task);
      const labels = node('div');
      labels.append(node('strong', '', task.name));
      if (task.state === 'ready' && !task.writable) labels.append(node('small', '', '只读素材'));
      if (task.applied.length) labels.append(node('small', '', task.pending ?
        `${task.applied.length} 个字段已加入同步队列` : `已应用 ${task.applied.length} 个字段`));
      title.append(labels);
      if (candidateFields(task).length) {
        const toggle = node('input');
        toggle.type = 'checkbox';
        toggle.dataset.aiChoice = task.taskId + ':all';
        toggle.setAttribute('aria-label', '全选 ' + task.name + ' 的建议');
        updateCheck(toggle, [task]);
        toggle.addEventListener('change', () => selectTasks([task], toggle.checked));
        const rowSelect = node('label', 'ai-check ai-select-task');
        rowSelect.append(toggle, '全选此项');
        title.append(rowSelect);
      }
      if (task.state === 'failed' && !batch.stopped && !batch.paused) {
        const retry = button('重试', 'outline-button');
        retry.disabled = busy();
        retry.addEventListener('click', () => void retrySuggestions(task.taskId));
        title.append(retry);
      }
      item.append(title);
      if (task.state === 'ready') {
        if (!task.writable && remainingFields(task).length) item.append(writeAccessNote(task));
        const content = node('div', 'ai-review-fields');
        for (const key of Object.keys(fieldLabels)) {
          const row = fieldPreview(task, key);
          if (row) content.append(row);
        }
        item.append(content);
      } else item.append(node('p', task.state === 'failed' ? 'ai-task-error' : 'ai-help',
        task.error || (pending(task) && batch.paused ? '等待继续' : task.state === 'waiting' ? '等待生成' : '正在分析缩略图…')));
      if (task.applyError) item.append(node('p', 'ai-task-error', task.applyError));
      return item;
    }

    function writeAccessNote(task) {
      const note = node('div', 'ai-write-access');
      note.append(node('p', 'ai-help', accessMessages[task.writeBlock] || '素材暂不可写，请检查素材库权限。'));
      const sync = task.writeBlock?.startsWith('sync-');
      const eagle = task.writeBlock === 'eagle';
      const open = sync ? openSyncStatus : eagle ? openEagleWrite : null;
      if (open) {
        const manage = button(eagle || task.writeBlock === 'sync-disabled' ? '开启双向同步' : '查看同步状态', 'outline-button');
        manage.addEventListener('click', async () => {
          if (busy()) return;
          openingAccess = true;
          manage.disabled = true;
          renderToolbar();
          try {
            await open(task.registrationId);
            await refreshAccess();
          } catch (error) { errorAt(issues, error?.message); }
          finally { openingAccess = false; render(); }
        });
        note.append(manage);
      }
      if (eagle && copyAsset) {
        const copy = button('复制到见藏库…', 'outline-button');
        copy.addEventListener('click', () => { if (!busy()) copyAsset(task); });
        note.append(copy);
      }
      return note;
    }

    function render() {
      const focusedChoice = document.activeElement?.dataset.aiChoice;
      const scrollTop = body.scrollTop;
      const pages = Math.ceil((batch ? batch.tasks.length : staged.length) / itemsPerPage);
      page = Math.min(page, Math.max(0, pages - 1));
      pager.hidden = loading || pages <= 1;
      previousPage.disabled = page === 0;
      nextPage.disabled = page + 1 >= pages;
      pageLabel.textContent = `第 ${page + 1} 页，共 ${pages} 页`;
      const first = page * itemsPerPage;
      layoutSwitch.hidden = loading || !!batch || !staged.length;
      body.classList.toggle('ai-contact-sheet', !batch && !loading && staged.length > 0);
      recipient.hidden = !batch || isRunning(batch) || loading || (!batch.paused && (!config?.configured || !staged.length));
      if (batch?.paused) recipient.textContent = batch.canResume ?
        `继续时会将未完成的缩略图发送至 ${batch.label}（${batch.model}）。` :
        `请切回本批次使用的 ${batch.label}（${batch.model}）后继续。`;
      else if (!recipient.hidden) recipient.textContent = `重新生成会将 ${staged.length} 张缩略图发送至 ${config.label}（${config.model}）。`;
      checkpointWarning.hidden = !batch?.checkpointFailed || loading;
      if (loading) {
        progress.hidden = true;
        statusText.textContent = '正在读取 AI 整理状态…';
        body.replaceChildren();
      } else if (batch) {
        const total = batch.tasks.length;
        const done = batch.tasks.filter(task => !pending(task)).length;
        const failed = batch.tasks.filter(task => task.state === 'failed').length;
        const blocked = batch.tasks.filter(task => !task.writable && remainingFields(task).length).length;
        statusText.textContent = `${done} / ${total} 项已处理${batch.paused ? '，已暂停' : ''}${failed ? `，${failed} 项${batch.stopped ? '失败' : '待重试'}` : ''}${blocked ? `，${blocked} 项暂不可写` : ''}`;
        progress.max = total || 1;
        progress.value = done;
        progress.hidden = done === total;
        const results = batch.tasks.slice(first, first + itemsPerPage).map(taskPreview);
        body.replaceChildren(...results);
      } else {
        progress.hidden = true;
        statusText.textContent = staged.length ? `已选 ${staged.length} 张图片` : '请先在图库选择图片。';
        recipient.hidden = !staged.length;
        recipient.textContent = config?.configured ?
          `生成时会将 ${staged.length} 张缩略图发送至 ${config.label}（${config.model}）。` : '请先在 API 设置中配置支持图片输入的模型。';
        const picks = staged.slice(first, first + itemsPerPage).map(asset => {
          const item = node('div', 'ai-pending');
          thumbnail(item, asset);
          const name = asset.name || '未命名素材';
          item.title = name;
          const caption = node('span', 'ai-caption');
          // Keep the sequence number visible when camera/import names share a long prefix.
          const suffix = name.match(/[-_]\d{1,6}(?:\.[a-z0-9]{2,5})?$/i)?.[0] || '';
          caption.append(node('span', '', name.slice(0, name.length - suffix.length)), suffix);
          item.append(caption);
          return item;
        });
        body.replaceChildren(...picks);
      }
      body.scrollTop = scrollTop;
      if (focusedChoice) {
        [...body.querySelectorAll('[data-ai-choice]')].find(input => input.dataset.aiChoice === focusedChoice)?.focus({ preventScroll: true });
      }
      renderToolbar();
    }

    function turnPage(direction) {
      page += direction;
      body.scrollTop = 0;
      render();
    }
    previousPage.addEventListener('click', () => turnPage(-1));
    nextPage.addEventListener('click', () => turnPage(1));

    function applyBulkChoice(checked, mode) {
      if (!batch || busy()) return;
      choices = { ...emptyChoices(), mode: checked ? mode : null };
      saveChoices();
      render();
    }
    choosePage.addEventListener('change', () => selectTasks(pageTasks(), choosePage.checked));
    chooseAll.addEventListener('change', () => applyBulkChoice(chooseAll.checked, 'all'));
    chooseBlank.addEventListener('change', () => applyBulkChoice(chooseBlank.checked, 'blank'));
    async function retrySuggestions(taskId) {
      if (!batch || loading || busy() || batch.paused || batch.stopped) return;
      changingProgress = true;
      errorAt(issues, '');
      render();
      try {
        const next = taskId ? await bridge.retrySuggestion(taskId) : await bridge.retryFailedSuggestions(batch.id);
        setBatch(response(next));
      } catch (error) { errorAt(issues, error?.message); }
      finally { changingProgress = false; if (dialog.open) render(); }
    }
    retryFailed.addEventListener('click', () => void retrySuggestions());
    setup.addEventListener('click', () => void openSettings());
    generate.addEventListener('click', async () => {
      if (busy()) return;
      awaitingStart = true;
      errorAt(issues, '');
      renderToolbar();
      try {
        let next;
        const uploadId = crypto.randomUUID();
        for (let offset = 0; offset < staged.length; offset += itemsPerRequest) {
          const items = staged.slice(offset, offset + itemsPerRequest).map(({ id, registrationId }) => ({ id, registrationId }));
          const final = offset + items.length === staged.length;
          next = response(await bridge.startSuggestions(staged.length <= itemsPerRequest ? items : { uploadId, offset, final, items }));
        }
        batchId = next.id;
        setBatch(next);
      } catch (error) { errorAt(issues, error?.message); }
      finally { awaitingStart = false; if (dialog.open) render(); }
    });
    suspend.addEventListener('click', async () => {
      if (busy() || !batch) return;
      changingProgress = true;
      errorAt(issues, '');
      renderToolbar();
      try { setBatch(response(await (batch.paused ? bridge.resumeSuggestions(batch.id) : bridge.pauseSuggestions(batch.id)))); }
      catch (error) { errorAt(issues, error?.message); }
      finally { changingProgress = false; render(); }
    });
    dismiss.addEventListener('click', () => void dismissReview());
    collapse.addEventListener('click', closeReview);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeReview(); });
    save.addEventListener('click', async () => {
      if (busy() || save.disabled) return;
      const selection = batch?.tasks.flatMap(task => {
        const keys = candidateFields(task).filter(key => chosen(choices, task, key));
        if (!keys.length) return [];
        const indices = choices.tagIndices.get(task.taskId);
        return [{ taskId: task.taskId, fields: keys, fillMissing: keys.filter(key => fieldChoice(choices, task, key) === true),
          ...(keys.includes('tags') && { tagIndices: tagOptions(task).filter(i => !indices || indices.has(i)) }) }];
      });
      if (!selection?.length) return;
      saving = true;
      applicationProgress = '';
      errorAt(issues, '');
      renderToolbar();
      try {
        const operation = crypto.randomUUID();
        let applied = 0;
        let failed = 0;
        for (let index = 0; index < selection.length; index += itemsPerRequest) {
          const rows = selection.slice(index, index + itemsPerRequest).map(row => ({ ...row, operation }));
          const result = response(await bridge.applySuggestions(rows));
          applied += result.applied;
          failed += result.failed;
          applicationProgress = `已处理 ${Math.min(index + rows.length, selection.length)} / ${selection.length} 项`;
          setBatch(result.batch);
        }
        if (applied) notify(`已应用 ${applied} 项素材的建议。`);
        if (failed) errorAt(issues, `${failed} 项建议未应用，请核对对应素材的提示。`);
        else if (applied && !incomplete(batch, choices)) dialog.close();
      } catch (error) { errorAt(issues, error?.message); }
      finally { saving = false; if (dialog.open) render(); }
    });
    bridge.onSuggestionsChange?.(next => {
      backgroundRevision++;
      if (next?.id && next.id === discardedBatchId) return;
      if (next?.ok === false) return;
      if (awaitingStart && next?.id && sameAssets(staged, next.tasks)) batchId = next.id;
      if (next?.id && next.id === batchId) setBatch(next);
      else reportBackgroundTasks(next);
    });
    void Promise.resolve(bridge.getSuggestions?.()).then(next => {
      if (!backgroundRevision && next?.ok !== false) reportBackgroundTasks(next);
    }).catch(() => {});
    return { open, settings: openSettings, refreshAccess };
  };
})();
