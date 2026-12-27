'use strict';

(() => {
  const smart = window.jianCangCuration;
  const shades = [
    ['red', '红', '#cf514e'], ['orange', '橙', '#e18845'], ['yellow', '黄', '#ddba4b'], ['green', '绿', '#63a56e'],
    ['cyan', '青', '#55adb1'], ['blue', '蓝', '#517ec6'], ['purple', '紫', '#8e6eb9'], ['pink', '粉', '#ca6a9f'],
    ['white', '白', '#f2f2ee'], ['gray', '灰', '#858790'], ['black', '黑', '#242933'],
  ];
  const colorModes = [['primary', '任一主色'], ['any', '配色包含任一颜色'], ['all', '配色包含全部颜色']];
  const tolerances = [['strict', '精确', 50], ['standard', '适中', 105], ['broad', '宽松', 155]];
  const textModes = [['phrase', '包含短语'], ['terms', '包含全部搜索词'], ['present', '含文字'], ['absent', '无文字']];
  const normalize = value => (value || '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('zh-CN');
  const refKey = ref => `${ref.registrationId}:${ref.assetId}`;

  function hexColor(value) {
    if (typeof value !== 'string') return '';
    const hex = value.trim().replace(/^#/, '');
    return /^[a-f\d]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : '';
  }

  function colorChannels(value) {
    return [1, 3, 5].map(index => Number.parseInt(value.slice(index, index + 2), 16));
  }

  function nearbyColor(sample, candidate, tolerance) {
    const [r, g, b] = sample;
    const [rr, gg, bb] = candidate;
    const averageRed = (r + rr) / 2;
    return (2 + averageRed / 256) * (r - rr) ** 2 + 4 * (g - gg) ** 2 +
      (2 + (255 - averageRed) / 256) * (b - bb) ** 2 <= tolerance ** 2;
  }

  function normalizeFilters(value = {}) {
    const reference = hexColor(value?.color);
    const originalShades = new Set(Array.isArray(value?.colors) ? value.colors : [value?.color]);
    const colors = reference ? [] : shades.flatMap(([name]) => originalShades.has(name) ? [name] : []);
    const colorMatch = colorModes.some(([mode]) => mode === value?.colorMatch) ? value.colorMatch : 'primary';
    const tolerance = tolerances.some(([option]) => option === value?.tolerance) ? value.tolerance : 'standard';
    const ocrMode = textModes.some(([mode]) => mode === value?.ocrMode) ? value.ocrMode : 'phrase';
    const ocr = typeof value?.ocr === 'string' && ocrMode !== 'present' && ocrMode !== 'absent' ? value.ocr.trim().slice(0, 256) : '';
    const facets = smart?.normalize(value?.facets) || {};
    return { color: reference || colors[0] || '', ocr,
      ...(Object.keys(facets).length && { facets }),
      ...(colors.length > 1 && { colors }),
      ...(colors.length && colorMatch !== 'primary' && { colorMatch }),
      ...(reference && tolerance !== 'standard' && { tolerance }),
      ...(ocrMode !== 'phrase' && (ocr || ocrMode === 'present' || ocrMode === 'absent') && { ocrMode }),
    };
  }

  function colorLabel(filter) {
    const reference = hexColor(filter.color);
    if (reference) {
      const tolerance = tolerances.find(([value]) => value === filter.tolerance)?.[1];
      return `相近颜色 ${reference.toUpperCase()}${tolerance ? `（${tolerance}）` : ''}`;
    }
    const colors = (filter.colors ?? [filter.color]).flatMap(color => {
      const shade = shades.find(([name]) => name === color);
      return shade ? [shade[1]] : [];
    });
    if (!colors.length) return '';
    const base = filter.colorMatch === 'all' ? '配色包含全部颜色' : filter.colorMatch === 'any' ? '配色包含任一颜色' : '主色';
    return `${base} · ${colors.join('、')}${colors.length === 1 ? '色' : ''}`;
  }

  function textLabel(filter) {
    if (filter.ocrMode === 'present') return '含文字';
    if (filter.ocrMode === 'absent') return '无文字';
    if (!filter.ocr) return '';
    return filter.ocrMode === 'terms' ? `全部搜索词 · ${filter.ocr}` : filter.ocr;
  }

  window.normalizeJianCangVisualFilters = normalizeFilters;

  function shadeOf(hex) {
    if (typeof hex !== 'string' || !/^#[a-f\d]{6}$/i.test(hex)) return '';
    const [r, g, b] = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
    const top = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    const delta = top - low;
    const lightness = (top + low) / 2;
    if (lightness < 0.14) return 'black';
    if (delta < 0.105) return lightness > 0.84 ? 'white' : 'gray';
    const segment = top === r ? (g - b) / delta : top === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    const angle = (segment * 60 + 360) % 360;
    if (angle < 16 || angle >= 347) return 'red';
    if (angle < 43) return 'orange';
    if (angle < 70) return 'yellow';
    if (angle < 151) return 'green';
    if (angle < 199) return 'cyan';
    if (angle < 257) return 'blue';
    if (angle < 290) return 'purple';
    return 'pink';
  }

  function element(tag, attrs = {}, text) {
    const result = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) result.setAttribute(name, value);
    if (text) result.textContent = text;
    return result;
  }

  const button = (text, className = 'outline-button') => element('button', { type: 'button', class: className }, text);

  function choice(title, modes, id) {
    const label = element('label', { class: 'intake-field' }, title);
    const select = element('select', { id });
    select.append(...modes.map(([value, name]) => new Option(name, value)));
    label.append(select);
    return { label, select };
  }

  function createCuration({ glyph, bridge, refFor, openAISettings, getTagManager, getAllAssets, getCollections, canFile, thumbnailURL, libraryLabel, collectionFullPath,
    applyCuration, undoCuration, canUndoCuration, organizationHistory }, settingLabel) {
    const dialog = element('dialog', { id: 'curation-dialog', 'aria-labelledby': 'curation-title' });
    const header = element('header', { class: 'dialog-head' });
    const title = element('h2', { id: 'curation-title' });
    title.append(glyph('sparkle'), '智能整理');
    const close = button('', 'icon-button');
    close.setAttribute('aria-label', '关闭智能整理');
    close.append(glyph('close'));
    header.append(title, settingLabel, close);

    const controls = element('div', { class: 'curation-controls' });
    const modes = element('div', { class: 'curation-modes', role: 'group', 'aria-label': '整理方式' });
    const filing = button('推荐集合', 'tool-button'), completion = button('补全标签', 'tool-button');
    const manageTags = button('标签管理', 'tool-button');
    manageTags.hidden = !getTagManager;
    const journal = button('整理历史', 'tool-button');
    journal.hidden = !organizationHistory;
    modes.append(filing, completion, manageTags, journal);
    const library = element('select', { 'aria-label': '选择素材库', id: 'curation-library' });
    const origins = element('p');
    const filters = element('div', { class: 'curation-filters intake-field' });
    const search = element('input', { type: 'search', 'aria-label': '查找建议', maxlength: '128',
      autocomplete: 'off', placeholder: '名称、标签或集合，空格组合搜索' });
    const folder = element('select', { 'aria-label': '按集合筛选' });
    const review = element('select', { id: 'curation-review', 'aria-label': '审阅范围' });
    review.append(new Option('全部', ''), new Option('待核对', 'check'), new Option('多重依据', 'supported'),
      new Option('同帖参考', 'post'));
    review.title = '多重依据表示集合有多个匹配依据，或标签覆盖至少一半已标注素材且至少有两份样本支持。同帖参考请单独核对。';
    filters.append(search, folder, review);
    controls.append(modes, library, origins, filters);

    const bar = element('div', { class: 'curation-bar' });
    const previewLabel = element('strong');
    const all = element('input', { type: 'checkbox' });
    const selectPage = element('label');
    selectPage.append(all, '全选本页');
    const across = element('input', { type: 'checkbox' });
    const selectMatches = element('label');
    const selectText = element('span');
    selectMatches.append(across, selectText);
    selectMatches.title = selectPage.title = '勾选全部可用标签，集合保留手动选择或采用首选推荐。没有建议的素材会跳过。';
    const previous = button('', 'icon-button'), next = button('', 'icon-button');
    previous.setAttribute('aria-label', '上一页');
    previous.append(glyph('chevronLeft'));
    next.setAttribute('aria-label', '下一页');
    next.append(glyph('chevronRight'));
    const counter = element('span');
    const paging = element('div', { class: 'curation-paging' });
    paging.append(counter, previous, next);
    const range = element('select', { id: 'curation-range-actions', 'aria-label': '跨页操作' });
    const rangeLabel = new Option('跨页操作', '');
    const addAll = new Option('全选筛选结果', 'select');
    const removeAll = new Option('取消选择筛选结果', 'remove');
    const keep = new Option('仅保留筛选内的选择', 'keep');
    const tagAll = new Option('勾选筛选内已选素材的全部标签', 'tags');
    const clearTags = new Option('取消筛选内已选素材的标签', 'clear-tags');
    range.append(rangeLabel, addAll, removeAll, keep, tagAll, clearTags);
    bar.append(previewLabel, selectPage, selectMatches, range, paging);

    const list = element('div', { class: 'curation-list', 'aria-label': '整理建议', role: 'list' });
    const footer = element('footer', { class: 'curation-footer' });
    const feedback = element('div', { role: 'status', class: 'curation-feedback' });
    const total = element('span', { id: 'curation-selection-summary', 'aria-live': 'polite' });
    const reset = button('清空选择', 'tool-button');
    const back = button('返回修改');
    const undo = button('撤销上次整理');
    const apply = button('预览变更', 'primary-button');
    footer.append(feedback, total, reset, undo, back, apply);
    dialog.append(header, controls, bar, list, footer);
    document.body.append(dialog);

    const method = element('select', { 'aria-label': '整理模式', id: 'curation-method' });
    method.append(new Option('混合 · 规则 + AI', 'hybrid'), new Option('本地规则', 'rules'), new Option('AI 识图', 'ai'));
    const modelBar = element('div', { class: 'curation-ai' });
    const analyse = button('分析本页…');
    const resumeAnalysis = button('继续上次分析…');
    const discardAnalysis = button('移除断点','tool-button');
    resumeAnalysis.hidden = discardAnalysis.hidden = true;
    const iconAction = (label, name, hint = label) => {
      const action = button('', 'icon-button');
      action.title = hint;
      action.setAttribute('aria-label', label);
      action.append(glyph(name));
      return action;
    };
    const configure = iconAction('AI 设置', 'adjust');
    const topics = element('select', { 'aria-label': '发现新集合' });
    const useTheme = button('选用此主题', 'tool-button');
    const clear = iconAction('清除缓存', 'trash', '清除本库的识别缓存');
    const forget = iconAction('重置偏好', 'history', '重置本库的整理偏好');
    const editRules = iconAction('整理规则', 'listRows');
    editRules.id = 'curation-rules';
    const settings = element('div', { class: 'curation-settings', role: 'group', 'aria-label': '整理设置' });
    settings.append(configure, editRules, clear, forget);
    modelBar.append(method, analyse, resumeAnalysis, discardAnalysis, topics, useTheme, settings);
    controls.insertBefore(modelBar, origins);
    const stop = button('暂停分析');
    stop.hidden = true;
    footer.prepend(stop);

    const confirmation = element('dialog', { class: 'curation-confirm', 'aria-labelledby': 'curation-question' });
    const question = element('h2', { id: 'curation-question' });
    const message = element('p');
    const cancel = button('取消'), proceed = button('', 'primary-button');
    confirmation.append(question, message, cancel, proceed);
    document.body.append(confirmation);
    cancel.onclick = () => confirmation.close('cancel');
    proceed.onclick = () => confirmation.close('confirm');
    function ask(title, details, action) {
      question.textContent = title;
      message.textContent = details;
      proceed.textContent = action;
      confirmation.returnValue = '';
      const reply = new Promise(resolve => confirmation.addEventListener('close',
        () => resolve(confirmation.returnValue === 'confirm'), { once: true }));
      confirmation.showModal();
      cancel.focus();
      return reply;
    }

    const pageSize = 20, batchLimit = 500;
    let matchingIDs = new Set();
    const selected = new Map(), manual = new Map(), customTags = new Map(), features = new Map();
    const updateRows = [], folderNames = new Map(), targets = new Map(), lastBatch = new Map();
    let tagsOnly = false, managing = false, busy = false, page = 0;
    let managerAssets;
    let rows = [], matches = [], visible = [], assets = [], folders = [], history = [], profileKey = '';
    let preview = null, previousPage = 0, previousScroll = 0, running = null;
    const historyKey = () => 'jiancang.curation.decisions.v1.' + library.value;
    const ruleKey = () => 'jiancang.curation.rules.v1.' + library.value;
    let collectionRules = new Map(), grouped = true;
    const postKey = () => grouped ? window.jianCangPostKey : undefined;

    function loadRules() {
      collectionRules = new Map();
      grouped = true;
      try {
        const saved = JSON.parse(localStorage.getItem(ruleKey()) || '{}');
        grouped = saved.grouped !== false;
        for (const [id, value] of saved.rules || []) {
          if (typeof id !== 'string' || !id.startsWith(library.value + ':')) continue;
          const rule = smart.parseRule(value);
          if (rule) collectionRules.set(id, rule);
        }
      } catch { feedback.textContent = '部分整理规则暂时无法读取。'; }
    }

    editRules.onclick = () => {
      if (busy || preview || !library.value) return;
      const editor = element('dialog', { class: 'curation-confirm curation-rule-editor', 'aria-label': '整理规则' });
      const group = element('input', { type: 'checkbox', id: 'curation-grouped' });
      group.checked = grouped;
      const reuse = element('label');
      reuse.append(group, ' 同帖复用分析');
      const explanation = element('p', {}, '同一篇小红书或抖音帖子只分析本页所选范围内的代表图。其余图片标明「同帖参考」，可以关闭后逐张分析。');
      const modes = folders.map(c => [c.id, collectionFullPath(c) + (collectionRules.has(c.id) ? ' · 已设规则' : '')]);
      const { label, select } = choice('目标集合', modes, 'curation-rule-folder');
      if (folder.value && collectionRules.has(folder.value)) select.value = folder.value;
      const form = element('div', { class: 'curation-rule-inputs' });
      form.append(label);
      const inputs = {};
      for (const [key, title, placeholder] of [['required', '必须包含', '室内、人像'],
        ['excluded', '排除', '夜景'], ['tags', '建议补充标签', '室内写真']]) {
        const label = element('label', { class: 'intake-field' }, title);
        const field = inputs[key] = element('input', { type: 'text', maxlength: '512',
          id: 'curation-rule-' + key, autocomplete: 'off', placeholder: '例如 ' + placeholder });
        label.append(field);
        form.append(label);
      }
      const error = element('div', { role: 'status', class: 'local-intake-error' });
      const cancel = button('取消'), save = button('保存', 'primary-button');
      save.id = 'curation-rule-save';
      const note = element('p', {}, '每栏最多 12 个词，以逗号或顿号分开。满足所有必含词优先推荐，命中任一排除词则略过。留空必含词只调整已有推荐。清空三栏并保存可移除规则。规则只保存在本机当前库，适用于混合与 AI 模式。');
      if (!folders.length) {
        form.hidden = true;
        note.textContent = '请先创建普通集合，再设置匹配词和建议标签。';
      }
      const show = () => {
        const rule = collectionRules.get(select.value);
        for (const [key, field] of Object.entries(inputs)) field.value = (rule?.[key] || []).join('、');
      };
      select.onchange = show;
      form.oninput = () => {
        const original = collectionRules.get(select.value);
        select.disabled = Object.entries(inputs).some(([key, field]) => field.value !== (original?.[key] || []).join('、'));
        error.textContent = '';
      };
      show();
      cancel.onclick = () => editor.close();
      save.onclick = async () => {
        const next = new Map(collectionRules);
        try {
          if (select.value) {
            const rule = smart.parseRule(Object.fromEntries(Object.entries(inputs).map(([key, field]) => [key, field.value])));
            if (rule) next.set(select.value, rule);
            else next.delete(select.value);
          }
          if (selected.size && !await ask('重新生成整理建议？', '应用规则会清空未提交的选择，不会修改素材。', '重新生成')) return;
          localStorage.setItem(ruleKey(), JSON.stringify({ grouped: group.checked, rules: [...next] }));
          editor.close();
          if (method.value === 'rules') method.value = 'hybrid';
          refresh();
          feedback.textContent = '已保存本库整理规则。';
        } catch (caught) { error.textContent = caught.message || '规则保存失败。'; }
      };
      editor.append(element('h2', {}, '整理规则'), reuse, explanation, form, note, error, cancel, save);
      document.body.append(editor);
      editor.onclose = () => editor.remove();
      editor.showModal();
    };

    function remember(events) {
      history = events.slice(-600);
      try { localStorage.setItem(historyKey(), JSON.stringify(history)); return true; }
      catch { return false; }
    }
    function decision(row, reject, batch) {
      const target = item => !item ? null : item.create ? { name: item.name } : { id: item.id };
      const { asset, suggested, collection, tags = [], suggestions, terms } = row;
      return { batch, library: library.value, id: asset.id, terms: (terms || asset.tags || []).slice(0, 12),
        accepted: !reject && !tagsOnly ? target(collection) : null,
        declined: !tagsOnly && (reject || suggested?.id !== collection?.id) ? target(suggested) : null,
        tags, rejectedTags: reject ? suggestions.map(tag => tag.name) : [] };
    }

    function refresh() {
      selected.clear();
      manual.clear();
      customTags.clear();
      preview = null;
      page = 0;
      search.value = folder.value = topics.value = review.value = '';
      updateTabs();
      assets = getAllAssets().filter(asset => asset.sourceLibraryId === library.value);
      folders = getCollections().filter(c => c.id.startsWith(library.value + ':'));
      for (const asset of assets) {
        if (features.has(asset.id) && features.get(asset.id).revision !== refFor(asset).revision) features.delete(asset.id);
      }
      try { history = JSON.parse(localStorage.getItem(historyKey()) || '[]'); } catch { history = []; }
      if (!Array.isArray(history)) history = [];
      loadRules();
      rebuild();
    }

    function rebuild() {
      const rules = method.value === 'rules';
      // Re-ranking another page must not silently change an already chosen destination.
      for (const row of rows) {
        if (selected.has(row.asset.id) && row.collection && !manual.has(row.asset.id)) manual.set(row.asset.id, row.collection);
      }
      rows = smart.assisted({ library: library.value, assets, collections: folders, canFile, pathFor: collectionFullPath,
        tagsOnly, mode: method.value, features, history, collectionRules, postKey: postKey() });
      const filter = folder.value, theme = topics.value;
      folderNames.clear();
      targets.clear();
      for (const c of folders) {
        targets.set(c.id, c);
        folderNames.set(c.id, collectionFullPath(c));
      }
      const proposed = new Map();
      for (const row of rows) {
        for (const { collection: c } of row.candidates || []) {
          if (!c.create) continue;
          proposed.set(c.id, c);
          targets.set(c.id, c);
          folderNames.set(c.id, '新建集合 · ' + c.name);
        }
        row.suggested = row.collection;
        if (manual.has(row.asset.id)) row.collection = manual.get(row.asset.id);
        if (row.collection?.create && !targets.has(row.collection.id)) {
          targets.set(row.collection.id, row.collection);
          folderNames.set(row.collection.id, '新建集合 · ' + row.collection.name);
        }
        for (const tag of [...(customTags.get(row.asset.id) || []), ...(selected.get(row.asset.id) || [])]) {
          if (!row.suggestions.some(entry => entry.name === tag)) row.suggestions.push({ name: tag,
            source: customTags.get(row.asset.id)?.has(tag) ? '自填' : '已选' });
        }
      }
      const currentIDs = new Set(rows.map(row => row.asset.id));
      for (const id of selected.keys()) if (!currentIDs.has(id)) selected.delete(id);
      const options = [...folderNames].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
      folder.replaceChildren(new Option('全部集合', ''));
      for (const [id, name] of options) folder.add(new Option(name, id));
      if (targets.has(filter)) folder.value = filter;
      topics.replaceChildren(new Option('发现新集合 · ' + proposed.size, ''));
      for (const [id, item] of proposed) topics.add(new Option(item.name + ' · ' + item.count + ' 项', id));
      if (proposed.has(theme)) topics.value = theme;
      topics.hidden = tagsOnly || rules;
      topics.disabled = !proposed.size;
      analyse.hidden = configure.hidden = clear.hidden = forget.hidden = rules;
      origins.textContent = rules ? (tagsOnly ? '为已分类但没有标签的素材补全集合常用标签。' :
        '优先匹配标签，未命中时参考名称和备注。勾选素材即可归类。') :
        (method.value === 'hybrid' ? '先按本库规则推荐。' : '根据画面推荐。') +
        '分析本页先查本机缓存，确认后才发送缩略图。可改选集合或只加标签。';
      filterRows(true);
    }

    function filterRows(keepPage = false) {
      const accepts = smart.reviewQuery(search.value);
      matches = rows.filter(row =>
        (!review.value || smart.reviewGroup(row, tagsOnly) === review.value) &&
        (!folder.value || row.collection?.id === folder.value) &&
        (!topics.value || row.candidates?.some(c => c.collection.id === topics.value)) &&
        accepts(row, folderNames.get(row.collection?.id)));
      matchingIDs = new Set(matches.map(row => row.asset.id));
      page = keepPage === true ? Math.max(0, Math.min(page, Math.ceil(matches.length / pageSize) - 1)) : 0;
      render();
    }

    const analysable = ({ asset }) => (asset.kind === 'image' || asset.extension === 'livp') && asset.available !== false;
    function updateSelection() {
      const pageState = smart.selectionState(selected, visible, tagsOnly);
      const result = smart.selectionState(selected, matches, tagsOnly);
      for (const [box, state] of [[all, pageState], [across, result]]) {
        box.checked = !!state.eligible && state.full === state.eligible;
        box.indeterminate = !!state.picked && !box.checked;
        box.disabled = !state.eligible;
      }
      selectText.textContent = '全选筛选结果 · ' + result.eligible + ' 项';
      analyse.disabled = !visible.some(analysable);
      showQueue();
      editRules.disabled = clear.disabled = forget.disabled = !library.value;
      useTheme.hidden = !topics.value || tagsOnly;
      const tagCount = preview ? preview.reduce((sum, row) => sum + row.tags.length, 0) :
        [...selected.values()].reduce((sum, tags) => sum + tags.size, 0);
      const limitExceeded = selected.size > batchLimit;
      const newCount = preview && new Set(preview.filter(r => r.collection?.create).map(r => r.collection.id)).size;
      total.textContent = preview ? '确认变更 · ' + preview.length + ' 项 · 新增 ' + tagCount + ' 个标签' +
        (newCount ? ' · 新建 ' + newCount + ' 个集合' : '') :
        '已选 ' + selected.size + ' 项 · ' + tagCount + ' 个标签';
      if (limitExceeded) total.textContent += ' · 本批 ' + batchLimit + ' 项，余下保留勾选';
      if (!preview && matches.length > result.eligible) total.textContent += ' · ' + (matches.length - result.eligible) + ' 项暂无建议';
      let outside = 0;
      for (const id of selected.keys()) if (!matchingIDs.has(id)) outside++;
      if (outside) total.textContent += ' · 含筛选外 ' + outside + ' 项';
      addAll.text = '全选筛选结果（' + result.eligible + ' 项）';
      addAll.disabled = across.disabled || across.checked;
      removeAll.disabled = !result.picked;
      tagAll.disabled = result.full === result.picked;
      clearTags.disabled = !matches.some(row => selected.get(row.asset.id)?.size);
      keep.disabled = !outside;
      range.disabled = !matches.length && !outside;
      apply.disabled = !selected.size;
      apply.textContent = preview ? '确认应用' : limitExceeded ? '预览前 ' + batchLimit + ' 项' : '预览变更';
      reset.hidden = !selected.size || !!preview;
      journal.disabled = !!preview || !library.value;
      undo.hidden = !!preview || !library.value || !canUndoCuration?.(library.value);
    }

    function suggestionRow(item) {
      const { asset, collection, evidence, evidenceSource, samples, suggestions, tags, candidates = [] } = item;
      const row = element('div', { class: 'curation-row', role: 'listitem' });
      const check = element('input', { type: 'checkbox', 'aria-label': '选择 ' + asset.name });
      check.checked = selected.has(asset.id);
      const thumb = element('span', { class: 'curation-thumb' });
      const url = asset.kind === 'image' || asset.extension === 'livp' || asset.thumbnailAvailable ? thumbnailURL?.(asset) : '';
      if (url) {
        const image = element('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' });
        image.addEventListener('error', () => image.replaceWith(glyph(asset.kind)), { once: true });
        thumb.append(image);
      } else thumb.append(glyph(asset.kind));
      const detail = element('div', { class: 'curation-detail' });
      const name = element('strong', { title: asset.name }, asset.name);
      const path = folderNames.get(collection?.id) || '仅添加标签';
      detail.append(name);
      row.append(thumb, detail);
      if (preview || tagsOnly) {
        const target = element('span', { title: path });
        target.append(glyph('folder'), (tagsOnly || !collection || collection.create ? '' : '加入 ') + path);
        detail.append(target);
      }
      if (preview) {
        row.append(element('span', { class: 'curation-change' }, tags.length ? '新增标签　' + tags.join('、') : '仅加入集合'));
        return row;
      }
      row.prepend(check);
      const reason = element('small');
      function showReason() {
        const picked = candidates.find(entry => entry.collection.id === item.collection?.id);
        const message = manual.has(asset.id) ? (picked ? [...picked.reasons].join('，') : '手动选择') :
          item.reason ?? (tagsOnly ? '参考集合内 ' + samples + ' 份已标注素材' :
            (evidenceSource === 'metadata' || !asset.tags?.length ? '名称或备注匹配　' : '匹配标签　') + evidence.join('、'));
        reason.textContent = reason.title = message || (analysable(item) ? '等待分析或手动选择' : '图片暂不可用');
      }
      if (!tagsOnly) {
        const select = element('select', { 'aria-label': asset.name + ' 的目标集合' });
        const add = (id, text) => select.add(new Option(text + folderNames.get(id), id));
        const included = new Set();
        select.add(new Option('仅添加标签', ''));
        for (const { collection: c } of candidates.slice(0, 3)) {
          add(c.id, c.create ? '' : '推荐 · ');
          included.add(c.id);
        }
        if (collection && !included.has(collection.id)) {
          add(collection.id, '');
          included.add(collection.id);
        }
        // A large library should not materialize thousands of options per row on open.
        const populate = () => {
          if (select.dataset.ready) return;
          select.dataset.ready = 'yes';
          for (const c of folders) if (!included.has(c.id)) add(c.id, '');
        };
        select.addEventListener('focus', populate);
        select.addEventListener('pointerdown', populate);
        if (folders.length <= 80) populate();
        select.value = collection?.id || '';
        select.title = path;
        select.addEventListener('change', () => {
          item.collection = targets.get(select.value);
          manual.set(asset.id, item.collection);
          select.title = folderNames.get(select.value) || '仅添加标签';
          if (item.collection && !selected.has(asset.id)) selected.set(asset.id, new Set());
          if (!item.collection && !selected.get(asset.id)?.size) selected.delete(asset.id);
          showReason();
          if (folder.value || search.value || review.value) filterRows(true);
          else updatePageSelection();
        });
        detail.append(select);
      }
      showReason();
      detail.append(reason);
      const choices = element('div', { class: 'curation-tags', role: 'group', 'aria-label': asset.name + ' 的建议标签' });
      for (const { name, count, source } of suggestions) {
        const label = element('label', { title: count ? '集合内 ' + samples + ' 份已标注素材中，有 ' + count +
          ' 份使用「' + name + '」' : source });
        const tag = element('input', { type: 'checkbox', 'aria-label': name });
        tag.checked = !!selected.get(asset.id)?.has(name);
        tag.addEventListener('change', () => {
          const chosen = selected.get(asset.id) || new Set();
          if (tag.checked) chosen.add(name); else chosen.delete(name);
          if ((!tagsOnly && item.collection) || chosen.size) selected.set(asset.id, chosen);
          else selected.delete(asset.id);
          updatePageSelection();
        });
        label.append(tag, element('span', {}, name), element('small', {}, count ? count + '/' + samples : source));
        choices.append(label);
      }
      const inputs = choices.querySelectorAll('input');
      const toggleTags = button('', 'tool-button curation-tag-toggle');
      toggleTags.hidden = !suggestions.length;
      const refreshChecks = () => {
        const chosen = selected.get(asset.id);
        const state = smart.selectionState(selected, [item], tagsOnly);
        check.checked = !!state.full;
        check.indeterminate = !!chosen && !state.full;
        check.disabled = !state.eligible;
        check.title = check.disabled ? '暂无建议，可手动补充' : '勾选或取消此项全部建议';
        toggleTags.textContent = state.full ? '取消标签' : '全选标签';
        toggleTags.disabled = (asset.tags?.length || 0) >= 256;
        inputs.forEach((tag, i) => {
          tag.checked = !!chosen?.has(suggestions[i].name);
          tag.disabled = !tag.checked && (asset.tags?.length || 0) + (chosen?.size || 0) >= 256;
        });
      };
      updateRows.push(refreshChecks);
      refreshChecks();
      check.addEventListener('change', () => bulk([item], check.checked ? 'select' : 'remove'));
      toggleTags.onclick = () => bulk([item], check.checked ? 'clear-tags' : 'select');
      const edit = element('div', { class: 'curation-edit' });
      const field = element('input', { type: 'text', maxlength: '128', placeholder: '自填标签',
        'aria-label': asset.name + ' 的自填标签' });
      const add = iconAction('添加', 'plus', '添加标签（Enter）');
      add.onclick = () => {
        const value = field.value.trim().normalize('NFC');
        if (!value) return;
        if (asset.tags?.some(tag => normalize(tag) === normalize(value))) {
          feedback.textContent = '已有该标签。';
          return;
        }
        if ((asset.tags?.length || 0) + (selected.get(asset.id)?.size || 0) >= 256) {
          feedback.textContent = '每项素材最多 256 个标签。';
          return;
        }
        const tag = suggestions.find(tag => normalize(tag.name) === normalize(value))?.name || value;
        if (!customTags.has(asset.id)) customTags.set(asset.id, new Set());
        customTags.get(asset.id).add(tag);
        if (!selected.has(asset.id)) selected.set(asset.id, new Set());
        selected.get(asset.id).add(tag);
        if (!suggestions.some(item => item.name === tag)) suggestions.push({ name: tag, source: '自填' });
        const scroll = list.scrollTop;
        render();
        list.scrollTop = scroll;
      };
      field.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); add.click(); }
      };
      edit.append(toggleTags, field, add);
      if (method.value !== 'rules' && (item.suggested || suggestions.length)) {
        const reject = button('不采纳', 'tool-button');
        reject.title = '记住这次拒绝，本库相似建议会降低排序';
        reject.onclick = () => {
          const scroll = list.scrollTop;
          const saved = remember([...history, decision(item, true)]);
          selected.delete(asset.id);
          manual.delete(asset.id);
          customTags.delete(asset.id);
          rebuild();
          list.scrollTop = scroll;
          feedback.textContent = saved ? '已降低相似建议的排序，可通过「重置偏好」清除。' : '偏好仅在本次窗口中有效。';
        };
        edit.append(reject);
      }
      choices.append(edit);
      row.append(choices);
      return row;
    }

    function checked(result) {
      if (!result || result.ok === false) throw new Error(result?.message || '操作未完成，请重试。');
      return result;
    }
    function cancelAnalysis() {
      if (!running) return;
      running.stopped = true;
      if (running.requestId) void bridge.cancelCuration(running.requestId).catch(() => {});
      stop.disabled = true;
    }
    stop.onclick = cancelAnalysis;

    const queueKey = id => 'jiancang.curation.resume.v1.'+id;
    function pendingAnalysis() {
      try {
        const refs = JSON.parse(localStorage.getItem(queueKey(library.value)) || '[]');
        return Array.isArray(refs) && refs.length <= pageSize ?
          refs.filter(ref=>ref && typeof ref.id === 'string' && ref.registrationId===library.value && typeof ref.revision === 'string') : [];
      } catch { return []; }
    }
    function writePending(owner, refs) {
      try {
        if (refs.length) localStorage.setItem(queueKey(owner),JSON.stringify(refs));
        else localStorage.removeItem(queueKey(owner));
        return true;
      } catch { return false; }
    }
    function showQueue() {
      const left = pendingAnalysis().length;
      resumeAnalysis.hidden = discardAnalysis.hidden = method.value==='rules' || !left;
      resumeAnalysis.textContent = '继续分析 '+left+' 张…';
    }
    resumeAnalysis.onclick = ()=>void analysePage(true);
    discardAnalysis.onclick = async () => {
      if (busy || !await ask('移除上次分析的断点？','停止跟踪尚未分析的图片，已完成的缓存和素材保持不变。','移除')) return;
      if (!writePending(library.value,[])) feedback.textContent = '移除断点失败。';
      showQueue();
    };

    async function analysePage(resume = false) {
      if (busy || preview || method.value === 'rules') return;
      const pending = pendingAnalysis();
      const previous = new Map(pending.map(ref=>[ref.id,ref.revision]));
      const requested = resume ? assets.filter(asset=>{
        if (asset.trashed || !analysable({asset})) return false;
        const ref = refFor(asset);
        return previous.get(ref.assetId) === ref.revision;
      }) : visible.filter(analysable).map(row => row.asset);
      const candidates = requested.map(asset => {
        const ref = refFor(asset);
        return { id: ref.assetId, registrationId: ref.registrationId, revision: ref.revision };
      });
      if (!candidates.length) {
        feedback.textContent='上次的素材已变化或暂时不可用，请刷新后再试。';
        return;
      }
      const active = running = { stopped: false };
      const owner = library.value;
      busy = controls.inert = list.inert = bar.inert = true;
      for (const button of [reset, undo, apply]) button.disabled = true;
      let updated = false;
      feedback.textContent = '正在检查本机缓存…';
      try {
        const { profile, items } = checked(await bridge.curationCache(owner, candidates));
        if (active.stopped) return;
        if (!profile.configured) throw new Error('请先打开「AI 设置」配置支持图片输入的模型。');
        const nextKey = JSON.stringify([profile.provider, profile.endpoint, profile.model]);
        if (profileKey && profileKey !== nextKey) {
          features.clear();
          manual.clear();
          selected.clear();
          customTags.clear();
          updated = true;
        }
        profileKey = nextKey;
        // This service is authoritative. A clear in another window must also
        // invalidate a previously loaded representative on the current page.
        for (const asset of requested) updated = features.delete(asset.id) || updated;
        for (const item of items) features.set(owner + ':' + item.id, { ...item.features,
          revision: candidates.find(ref => ref.id === item.id).revision });
        updated ||= !!items.length;
        const leads = smart.analysisTargets(requested, features, postKey(), assets);
        const ids = new Set(leads.map(a => a.id));
        const remaining = candidates.filter((ref, index) => ids.has(requested[index].id));
        const shared = candidates.length - remaining.length - items.length;
        if (remaining.length) {
          const consent = await ask((resume?'从断点继续，':'')+'发送 ' + remaining.length + ' 张缩略图进行分析？',
            (!resume && pending.length ? '确认后会替换上次未完成的分析队列。\n' : '') +
            library.selectedOptions[0].text + (resume?' · 恢复可用图片 ':' · 本页可分析图片 ') + candidates.length + ' 张，已缓存 ' + items.length + ' 张。\n' +
            (shared ? '同帖参考 ' + shared + ' 张，仅发送代表图及独立图片。\n' : '') +
            (['127.0.0.1', 'localhost', '[::1]'].includes(new URL(profile.endpoint).hostname) ? '本机服务 · ' : '外部服务 · ') +
            profile.label + ' · ' + profile.model + '\n' + profile.endpoint + '\n' +
            '本次仅发送剩余图片的缩略图（最长边 640 像素）。图片可能包含敏感信息。文件名、备注、标签、集合和偏好留在本机。' +
            '本次授权仅限上述服务、模型及本页范围。识别后需另行确认才能写入素材库。', '确认发送');
          if (!consent || active.stopped) {
            feedback.textContent = items.length ? '已复用 ' + items.length + ' 份缓存，未发送图片。' : '未发送图片。';
            return;
          }
        }
        // Only retain identifiers and revisions, never the thumbnail or endpoint.
        // Resume always rechecks the current service, cache and user consent.
        const waiting = new Map(remaining.map(ref=>[ref.id,ref]));
        let persisted = !remaining.length && !resume || writePending(owner,[...waiting.values()]);
        stop.hidden = stop.disabled = false;
        let completed = 0, failed = 0, errorText = '';
        for (const reference of remaining) {
          if (active.stopped) break;
          active.requestId = crypto.randomUUID();
          feedback.textContent = '正在分析 ' + (completed + failed + 1) + ' / ' + remaining.length + ' · ' + profile.model;
          try {
            const result = checked(await bridge.analyseCuration({ profile, reference, confirmed: true, requestId: active.requestId }));
            if (active.stopped) break;
            features.set(owner + ':' + result.id, { ...result.features, revision: reference.revision });
            updated = true;
            waiting.delete(reference.id);
            persisted = writePending(owner,[...waiting.values()]);
            completed++;
          } catch (error) {
            if (active.stopped) break;
            failed++;
            errorText = error.message || '图片分析失败。';
            if (/设置已|重新确认|API 密钥|拒绝了请求|无法连接|超时|额度不足/.test(errorText)) break;
          }
        }
        feedback.textContent = [active.stopped && '已暂停', '已分析 ' + completed + ' 张',
          !persisted ? '断点未保存' : waiting.size && '可继续 '+waiting.size+' 张',
          items.length && '复用 ' + items.length + ' 份缓存',
          shared && '同帖少发 ' + shared + ' 张', failed && failed + ' 张失败',
          remaining.length > completed + failed && '还有 ' + (remaining.length - completed - failed) + ' 张未分析',
          errorText].filter(Boolean).join(' · ');
      } catch (error) {
        feedback.textContent = error.message || '无法检查模型设置。';
      } finally {
        stop.hidden = true;
        busy = controls.inert = list.inert = bar.inert = false;
        running = null;
        reset.disabled = undo.disabled = false;
        if (updated) rebuild();
        else updateSelection();
      }
    }
    analyse.onclick = () => void analysePage();
    configure.onclick = async () => {
      await openAISettings();
      const settings = document.getElementById('asset-suggestion-settings');
      settings?.addEventListener('close', async () => {
        const profile = await bridge.suggestionSettings().catch(() => null);
        if (profileKey && profileKey !== JSON.stringify([profile?.provider, profile?.endpoint, profile?.model])) {
          features.clear();
          profileKey = '';
          refresh();
          feedback.textContent = '模型设置已变化，请重新分析。';
        }
      }, { once: true });
    };
    clear.onclick = async () => {
      if (!await ask('清除此库的识别缓存？', '会删除此库在「智能整理」中缓存的画面特征，并移除分析断点、重置当前待选项。保留素材、标签、整理偏好与独立的「AI 整理建议」任务。', '清除缓存')) return;
      busy = dialog.inert = true;
      try {
        const { count } = checked(await bridge.clearCuration(library.value));
        writePending(library.value,[]);
        features.clear();
        refresh();
        feedback.textContent = '已清除 ' + count + ' 份分析缓存。';
      } catch (error) { feedback.textContent = error.message || '清除缓存失败。'; }
      finally { busy = dialog.inert = false; }
    };
    forget.onclick = async () => {
      if (!await ask('重置此库的整理偏好？', '清除此库在本机记录的采纳、改选与拒绝历史，并重置当前待选项。', '重置偏好')) return;
      if (remember([])) { refresh(); feedback.textContent = '已重置本库偏好。'; }
      else feedback.textContent = '本机偏好存储不可用。';
    };
    topics.onchange = () => { folder.value = ''; filterRows(); };
    useTheme.onclick = () => {
      const target = targets.get(topics.value);
      if (!target?.create || !bulk(matches, 'select')) return;
      for (const row of matches) {
        manual.set(row.asset.id, target);
        row.collection = target;
        if (!selected.has(row.asset.id)) selected.set(row.asset.id, new Set());
      }
      render();
      feedback.textContent = '已选择 ' + matches.length + ' 项，确认应用后将新建「' + target.name + '」。';
    };
    method.onchange = () => {
      feedback.textContent = '';
      refresh();
    };

    function render() {
      const source = preview || matches;
      const pages = Math.max(1, Math.ceil(source.length / pageSize));
      visible = source.slice(page * pageSize, (page + 1) * pageSize);
      counter.textContent = source.length + ' 项' + (pages > 1 ? ' · ' + (page + 1) + ' / ' + pages + ' 页' : '');
      previous.disabled = !page;
      next.disabled = page + 1 >= pages;
      previous.hidden = next.hidden = pages === 1;
      controls.hidden = selectPage.hidden = selectMatches.hidden = range.hidden = !!preview;
      previewLabel.hidden = !preview;
      previewLabel.textContent = preview ? '变更预览 · ' + library.selectedOptions[0].text : '';
      back.hidden = !preview;
      apply.textContent = preview ? '确认应用' : '预览变更';
      updateRows.length = 0;
      list.replaceChildren(...visible.map(suggestionRow));
      if (!visible.length) {
        const message = !library.value ? '暂无可整理的素材，请先打开可写的本地库或同步库。' :
          rows.length ? '没有匹配的建议，请调整审阅范围、搜索词或集合。' : tagsOnly ?
          '暂无可补全的标签。常用标签需至少出现两次，且覆盖集合中一半以上的已标注素材。' :
          '暂无明确的集合建议。给集合内的素材添加标签后，系统会据此推荐未分类素材。';
        list.append(element('p', { class: 'curation-empty' }, message));
      }
      list.scrollTop = 0;
      updateSelection();
    }

    async function commit(revert) {
      if (busy || (!revert && !preview)) return;
      busy = dialog.inert = true;
      feedback.textContent = revert ? '正在撤销…' : '正在应用…';
      try {
        const { count, batchId } = await (revert ? undoCuration(library.value) : applyCuration(preview));
        let saved = true;
        if (revert && lastBatch.has(library.value)) {
          saved = remember(history.filter(event => event.batch !== lastBatch.get(library.value)));
          lastBatch.delete(library.value);
        } else if (!revert && count) {
          const batch = batchId || crypto.randomUUID();
          lastBatch.set(library.value, batch);
          saved = remember([...history, ...preview.map(row => decision(row, false, batch))]);
        }
        if (!revert && selected.size > preview.length) {
          // Keep the next preview anchored to the choices the user actually reviewed.
          // The writer still verifies the snapshot and permissions for each batch.
          const done = new Set(preview.map(row => row.asset.id));
          for (const id of done) selected.delete(id);
          const created = new Map(getCollections().filter(c => c.id.startsWith(library.value + ':') && !c.parentId &&
            !targets.has(c.id)).map(c => [normalize(c.name), c]));
          rows = rows.filter(row => !done.has(row.asset.id));
          for (const row of rows) {
            if (!row.collection?.create) continue;
            const target = created.get(normalize(row.collection.name));
            if (!target) continue;
            row.collection = target;
            targets.set(target.id, target);
            folderNames.set(target.id, collectionFullPath(target));
            manual.set(row.asset.id, target);
          }
          preview = null;
          filterRows();
        } else refresh();
        feedback.textContent = (revert ? '已撤销 ' : '已整理 ') + count + ' 项' +
          (selected.size ? '，剩余 ' + selected.size + ' 项可继续预览。' : '') + (saved ? '' : '，偏好保存失败');
      } catch (error) {
        feedback.textContent = error.message || '整理失败，请重试。';
        updateSelection();
      } finally {
        busy = dialog.inert = false;
      }
    }

    function updateTabs() {
      filing.setAttribute('aria-pressed', String(!managing && !tagsOnly));
      completion.setAttribute('aria-pressed', String(!managing && tagsOnly));
      manageTags.setAttribute('aria-pressed', String(managing));
      journal.hidden = managing || !organizationHistory;
      dialog.classList.toggle('managing-tags', managing);
    }
    function showManager(preferred) {
      if (!getTagManager || busy || preview) return;
      const manager = getTagManager();
      managerAssets = getAllAssets();
      managing = true;
      updateTabs();
      if (!manager.panel.isConnected) dialog.append(manager.panel);
      manager.panel.hidden = false;
      manager.open(dialog, preferred);
    }
    manageTags.onclick = () => showManager(library.value);

    journal.onclick = async () => {
      if (managing || busy || preview || !library.value) return;
      const id = library.value;
      const modal = element('dialog', { id: 'organization-history', 'aria-label': '整理历史' });
      const head = element('header', { class: 'dialog-head' });
      const done = button('完成', 'tool-button');
      head.append(element('h2', {}, '整理历史 · ' + library.selectedOptions[0].text), done);
      const controls = element('div', { class: 'journal-filter intake-field' });
      const query = element('input', { type: 'search', placeholder: '按素材名或集合查找', 'aria-label': '按素材名或集合查找' });
      const field = element('select', { 'aria-label': '筛选修改字段' });
      const days = element('select', { 'aria-label': '筛选整理时间' });
      const labels = { name: '名称', note: '备注', tags: '标签', collectionIds: '集合', favorite: '收藏', rating: '评分', sourceURL: '来源' };
      const titles = { edit: '编辑资料', rename: '重命名', applySuggestion: 'AI 整理', applyCuration: '智能整理', mergeTags: '合并标签', changeTag: '标签管理' };
      field.append(new Option('全部字段', ''), ...Object.entries(labels).map(([k,v]) => new Option(v,k)));
      days.append(new Option('全部时间', 0), new Option('近 24 小时', 1), new Option('近 7 天', 7), new Option('近 30 天', 30));
      controls.append(query, field, days);
      const info = element('p', { role: 'status' }, '正在读取…');
      const body = element('div', { class: 'journal-body' });
      modal.append(head, controls, info, body);
      document.body.append(modal);
      modal.onclose = () => modal.remove();
      done.onclick = () => modal.close();
      modal.showModal();
      let data, saving = false;
      modal.oncancel = e => { if (saving) e.preventDefault(); };
      const folderName = new Map(folders.map(c => [c.id.slice(id.length + 1), folderNames.get(c.id) || c.name]));
      const folderLabel = key => folderName.get(key) || '已移除集合';
      function describe({ key, before, after }) {
        let label = key, member;
        if (key.startsWith('tag:')) { label = 'tags'; member = key.slice(4); }
        if (key.startsWith('member:')) { label = 'collectionIds'; member = folderLabel(key.slice(7)); }
        const value = x => {
          if (Array.isArray(x)) return (label === 'collectionIds' ? x.map(folderLabel) : x).join('、') || '空';
          if (member) return x ? member : '空';
          if (typeof x === 'boolean') return x ? '是' : '否';
          return String(x ?? '') || '空';
        };
        return { label, before: value(before), after: value(after) };
      }
      async function rollback(batch) {
        if (saving) return;
        saving = modal.inert = true;
        try {
          const result = await organizationHistory(id, { action: 'undoOrganization', batch: batch.id, revision: data.revision });
          if (batch.action === 'applyCuration') {
            remember(history.filter(event => event.batch !== batch.id));
            if (lastBatch.get(id) === batch.id) lastBatch.delete(id);
          }
          refresh();
          await load('已撤销 ' + result.count + ' 份，保留后续修改或跳过 ' + result.skipped + ' 份。');
        } catch (error) { info.textContent = error.message; }
        finally { saving = modal.inert = false; }
      }
      function draw() {
        if (!data) return;
        body.replaceChildren();
        const search = normalize(query.value), from = days.value === '0' ? 0 : Date.now() - Number(days.value) * 86400000;
        for (const batch of data.batches) {
          if (batch.time < from) continue;
          const rows = [];
          for (const row of batch.rows) {
            const diffs = row.fields.map(describe).filter(diff => !field.value || diff.label === field.value);
            if (!diffs.length) continue;
            const location = row.folders.map(folderLabel).join('、') || '未分类';
            if (search && !normalize([row.name, location, ...row.fields.map(describe)
              .filter(diff => diff.label === 'collectionIds').map(diff => diff.before + ' ' + diff.after)].join(' ')).includes(search)) continue;
            rows.push({ name: row.name, location, diffs });
          }
          if (!rows.length) continue;
          const section = element('section');
          const group = element('details');
          const title = titles[batch.action] || '整理';
          const summary = element('summary', {}, title + ' · ' + rows.length + ' / ' + batch.rows.length +
            ' 份　' + new Date(batch.time).toLocaleString('zh-CN'));
          group.append(summary);
          let offset = 0;
          const more = button('显示更多', 'tool-button');
          const appendRows = () => {
            more.remove();
            for (const row of rows.slice(offset, offset + 50)) {
              const article = element('article');
              article.append(element('strong', {}, row.name), element('span', {}, '　' + row.location));
              for (const diff of row.diffs) {
                article.append(element('div', {}, labels[diff.label] + ' · ' + diff.before + ' → ' + diff.after));
              }
              group.append(article);
            }
            offset += 50;
            if (offset < rows.length) group.append(more);
          };
          more.onclick = appendRows;
          group.ontoggle = () => { if (group.open && !offset) appendRows(); };
          const revert = button('撤销此批', 'tool-button');
          revert.onclick = () => {
            if (section.querySelector('.journal-confirm')) return;
            const confirm = element('div', { class: 'journal-confirm' });
            const cancel = button('取消'), submit = button('确认撤销', 'primary-button');
            submit.onclick = () => void rollback(batch);
            cancel.onclick = () => confirm.remove();
            confirm.append(element('span', {}, '撤销整批 ' + batch.rows.length + ' 份？' +
              (batch.atomic ? '涉及集合或标签合并，冲突时全批保留。' : '保留后来修改的字段。')), cancel, submit);
            section.append(confirm);
            cancel.focus();
          };
          section.append(group, revert);
          body.append(section);
        }
        if (!body.childElementCount) body.append(element('p', {}, '暂无匹配的整理记录'));
      }
      async function load(message) {
        try {
          data = await organizationHistory(id, { action: 'organizationHistory' });
          info.textContent = message || '仅显示本机可撤销记录。筛选只影响显示，撤销作用于整批。';
          draw();
        } catch (error) { info.textContent = error.message; }
      }
      query.oninput = field.onchange = days.onchange = draw;
      await load();
    };
    function changeMode(nextMode) {
      const reload = tagsOnly !== nextMode || managing && managerAssets !== getAllAssets();
      if (managing) getTagManager().panel.hidden = true;
      managing = false;
      tagsOnly = nextMode;
      updateTabs();
      if (reload) {
        feedback.textContent = '';
        refresh();
      }
    }
    filing.addEventListener('click', () => changeMode(false));
    completion.addEventListener('click', () => changeMode(true));
    library.addEventListener('change', () => { features.clear(); feedback.textContent = ''; refresh(); });
    search.addEventListener('input', filterRows);
    folder.addEventListener('change', filterRows);
    review.addEventListener('change', filterRows);
    function bulk(rows, action) {
      const ok = smart.selectMatching(selected, rows, action, Infinity, tagsOnly);
      feedback.textContent = '';
      updatePageSelection();
      return ok;
    }
    range.addEventListener('change', () => {
      if (!preview && !busy && range.value) bulk(matches, range.value);
      range.value = '';
    });
    previous.addEventListener('click', () => { page--; render(); });
    next.addEventListener('click', () => { page++; render(); });
    // Keep the existing thumbnail elements and scroll position during bulk edits.
    function updatePageSelection() {
      for (const update of updateRows) update();
      updateSelection();
    }
    all.addEventListener('change', () => bulk(visible, all.checked ? 'select' : 'remove'));
    across.addEventListener('change', () => bulk(matches, across.checked ? 'select' : 'remove'));
    reset.addEventListener('click', () => { selected.clear(); updatePageSelection(); });
    apply.addEventListener('click', () => {
      if (preview) return void commit(false);
      previousPage = page;
      previousScroll = list.scrollTop;
      page = 0;
      feedback.textContent = '';
      preview = rows.filter(row => selected.has(row.asset.id)).slice(0, batchLimit)
        .map(row => ({ ...row, tags: [...selected.get(row.asset.id)] }));
      render();
      back.focus();
    });
    back.addEventListener('click', () => {
      preview = null;
      page = previousPage;
      render();
      list.scrollTop = previousScroll;
    });
    undo.addEventListener('click', () => void commit(true));
    close.addEventListener('click', () => { if (running) cancelAnalysis(); else if (!busy) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (busy) { event.preventDefault(); cancelAnalysis(); } });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      if (managing) getTagManager().panel.hidden = true;
      managing = false;
      managerAssets = null;
      rows = []; matches = []; matchingIDs.clear(); visible = []; preview = null;
      features.clear(); manual.clear(); customTags.clear(); targets.clear();
      assets = []; folders = []; history = []; profileKey = '';
      updateRows.length = 0;
      folderNames.clear();
      selected.clear();
      list.replaceChildren();
    });

    return function openCuration(tab) {
      if (dialog.open || !smart || !getCollections) return;
      const libraries = new Map();
      for (const asset of getAllAssets()) {
        if (!asset.trashed && !libraries.has(asset.sourceLibraryId) && canFile(asset)) {
          libraries.set(asset.sourceLibraryId, libraryLabel?.(asset) || asset.sourceLibraryId);
        }
      }
      const active = library.value;
      library.replaceChildren(...[...libraries].map(([id, name]) => new Option(name, id)));
      if (libraries.has(active)) library.value = active;
      library.hidden = libraries.size < 2;
      feedback.textContent = '';
      refresh();
      dialog.showModal();
      if (tab === 'tags') showManager();
    };
  }

  window.createJianCangVisualTools = options => {
    const { bridge, glyph, getAssets, getAllAssets, refFor, notify, onChange, getCollections } = options;
    let records = new Map();
    let failedRecords = new Map();
    let recordsReady = Promise.resolve();
    let recordRequest = 0;
    let filter = normalizeFilters();
    let selectedShades = new Set();
    let colorTest;
    let textTest;
    let similar = null;
    // Bounded session history. Never store reference images or file paths.
    const trail = [];
    const recentColors = [];
    function resetTrail() { similar = null; trail.length = 0; }
    let seed = null;
    let job = null;
    let followUp = null;
    let untilStarted = false;


    let comparing = false;
    let decodeRequest = 0;
    let dialogSession = 0;
    let copiedColor = '';

    const trigger = button('智能查找', 'tool-button visual-trigger');
    trigger.id = 'visual-search-button';
    const dialog = element('dialog', { class: 'local-intake-dialog visual-tools-dialog visual-lookup', 'aria-labelledby': 'visual-dialog-title' });
    const header = element('div', { class: 'dialog-head' });
    const heading = element('h2', { id: 'visual-dialog-title' });
    const title = document.createTextNode('智能查找');
    const total = element('span', { class: 'visual-total' });
    heading.append(glyph('search'), title);
    const dismiss = button('×', 'icon-button visual-close');
    dismiss.setAttribute('aria-label', '关闭智能查找');
    const body = element('div', { class: 'local-intake-body visual-body' });
    const scope = element('p', { class: 'visual-scope' });
    const status = element('p', { class: 'visual-job-label', role: 'status' });
    const progress = element('progress', { class: 'visual-progress', max: '1', 'aria-label': '识别与分析进度', hidden: '' });
    const issue = element('p', { class: 'local-intake-error', role: 'status', hidden: '' });
    const primary = element('div', { class: 'visual-palette', role: 'group', 'aria-label': '颜色（可多选）' });
    const palette = element('div', { class: 'visual-swatches' });
    const colorMatch = choice('颜色匹配', colorModes, 'visual-color-match');
    const referenceColor = element('div', { class: 'visual-hex-field' });
    const referenceFields = element('div', { class: 'visual-reference-fields' });
    const hexRow = element('div', { class: 'visual-hex-row' });
    const sampleDot = element('span', { class: 'visual-hex-dot', 'aria-hidden': 'true' });
    const hex = element('input', { type: 'text', 'aria-label': '参考色 HEX', placeholder: '#RRGGBB',
      autocomplete: 'off', maxlength: '7', spellcheck: 'false' });
    const copyColor = button('复制色值', 'tool-button visual-copy-color');
    const tolerance = choice('接近程度', tolerances, 'visual-color-tolerance');
    const ocrFields = element('div', { class: 'visual-text-fields' });
    const ocrMode = choice('匹配方式', textModes, 'visual-ocr-mode');
    const ocrLabel = element('label', { class: 'intake-field' }, '要查找的文字');
    const ocr = element('input', { type: 'search', autocomplete: 'off', maxlength: '256', placeholder: '输入图片中出现的文字' });
    const actions = element('div', { class: 'local-intake-actions visual-actions' });
    const scan = button('分析图片');
    const scanText = button('识别图中文字');
    const stop = button('暂停分析');
    const apply = button('应用筛选', 'primary-button');
    const clear = button('清除', 'status-button');
    const retryComparison = button('重新查找', 'primary-button');
    const chips = element('div', { class: 'visual-filter-chips', hidden: '' });

    function section(icon, label, hint, action) {
      const container = element('section', { class: 'visual-section' });
      const row = element('div', { class: 'visual-section-head' });
      const name = element('h3');
      name.append(glyph(icon), label);
      if (hint) name.append(element('small', {}, hint));
      const count = element('span');
      row.append(name, count, action);
      container.append(row);
      return { container, count };
    }
    const colors = section('palette', '颜色', '可多选', scan);
    const text = section('textScan', '图中文字', '', scanText);
    primary.append(palette);
    hexRow.append(sampleDot, hex, copyColor);
    hex.id = 'visual-hex-value';
    referenceColor.append(element('label', { for: hex.id }, '参考色 HEX'), hexRow);
    referenceFields.append(referenceColor, colorMatch.label, tolerance.label);
    ocrLabel.append(ocr);
    ocrFields.append(ocrMode.label, ocrLabel);
    const recents = element('div', { class: 'jc-recent-colors', hidden: '' });
    function rememberColor(value) {
      const color = hexColor(value);
      if (!color) return;
      const index = recentColors.indexOf(color);
      if (index !== -1) recentColors.splice(index, 1);
      recentColors.unshift(color);
      recentColors.length = Math.min(8, recentColors.length);
      recents.hidden = false;
      recents.replaceChildren(element('span', {}, '最近使用'));
      for (const entry of recentColors) {
        const choice = button('', 'jc-recent-dot');
        choice.title = entry.toUpperCase();
        choice.setAttribute('aria-label', '使用 ' + choice.title);
        choice.style.backgroundColor = entry;
        choice.onclick = () => {
          hex.value = entry.toUpperCase();
          hex.dispatchEvent(new Event('input'));
          hex.focus();
        };
        recents.append(choice);
      }
      const forget = button('清空', 'tool-button');
      forget.onclick = () => { recentColors.length = 0; recents.replaceChildren(); recents.hidden = true; };
      recents.append(forget);
    }
    colors.container.append(primary, referenceFields, recents);
    text.container.append(ocrFields);
    header.append(heading, total, dismiss);
    const combine = button('组合查询', 'outline-button');
    combine.id = 'visual-combined-query';
    combine.onclick = () => {
      if (hex.value.trim() && !hexColor(hex.value)) { errors('请输入六位 HEX 色值'); hex.focus(); return; }
      const criteria = readSelection();
      dialog.close();
      options.openCombined(criteria);
    };
    actions.append(clear, stop, combine, apply, retryComparison);
    const facetGroup = element('div', { class: 'visual-section curation-facets', role: 'group',
      'aria-label': '同时匹配名称、标签和备注的条件' });
    const selectors = Object.entries(smart?.facets || {}).map(([key, values], index) => {
      const control = choice(key, [['', '不限'], ...values.map(value => [value, value])], 'photo-facet-' + index);
      facetGroup.append(control.label);
      return [key, control.select];
    });
    const toggle = element('input', { type: 'checkbox' });
    const setting = 'jiancang.curation.analyzeImports.v1';
    toggle.checked = true;
    try { toggle.checked = localStorage.getItem(setting) !== 'off'; } catch {}
    toggle.addEventListener('change', () => {
      try { localStorage.setItem(setting, toggle.checked ? 'on' : 'off'); } catch {}
      if (!toggle.checked) importQueue.clear();
      else refresh(getAllAssets());
    });
    const settingLabel = element('label');
    settingLabel.append(toggle, document.createTextNode('后台补全本机图片索引，导入相似图片时提醒'));
    const openCuration = createCuration(options, settingLabel);
    const external = button('以图搜图 · 选择或拖入 1–4 张图片', 'outline-button visual-reference-drop');
    const portion = choice('参考区域', [['full','完整画面'],['center','中心'],['left','左侧'],['right','右侧'],['top','上方'],['bottom','下方']], 'visual-portion');
    const upload = element('input', { type: 'file', multiple: '', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif', hidden: '' });
    external.title = '图片仅在本机比对，不导入素材库。也可右键点击库内图片，选择「查找相似图片」。';
    external.addEventListener('click', () => upload.click());
    upload.addEventListener('change', () => {
      const files = Array.from(upload.files);
      upload.value = '';
      if (files.length) void compareFiles(files);
    });
    for (const name of ['dragover', 'dragenter', 'drop']) dialog.addEventListener(name, event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = external.disabled ? 'none' : 'copy';
      if (name !== 'drop' || external.disabled) return;
      const files = event.dataTransfer.files;
      void compareFiles(Array.from(files));
    });
    bridge.onNativeFileDrop?.(event => {
      if (dialog.open && event.phase === 'drop') errors('当前系统仅支持选取文件，请点「以图搜图」选择参考图。');
    });
    body.append(scope, status, progress, portion.label, external, upload, colors.container, text.container, facetGroup, issue);

    async function compareFiles(files, direct=false, onPreview) {
      const fail = direct ? notify : errors;
      if (!direct && (!dialog.open || external.disabled)) return;
      if (files.length < 1 || files.length > 4) { fail('请选择 1–4 张参考图。'); return; }
      if (files.some(file => !/^image\/(jpeg|png|webp|gif|bmp|avif)$/i.test(file.type) || !file.size || file.size > 64 * 1024 ** 2)) {
        fail('请选择 64 MB 以内的 JPEG、PNG、WebP、GIF、BMP 或 AVIF 图片。');
        return;
      }
      // A dropped file may be corrupt. Keep the active search alive until the
      // replacement has decoded, while allowing only the newest decode to win.
      const session = dialogSession;
      const request = ++decodeRequest;
      const current = () => request === decodeRequest && session === dialogSession;
      comparing = true;
      showState();
      errors('');
      try {
        const previews = [];
        let thumbnail;
        const region = portion.select.value;
        for (const file of files) {
          const image = await createImageBitmap(file);
          try {
            if ((!direct && !dialog.open) || !current()) return;
            const canvas = document.createElement('canvas');
            const w = image.width * (['left','right','center'].includes(region) ? .6 : 1);
            const h = image.height * (['top','bottom','center'].includes(region) ? .6 : 1);
            const x = (image.width - w) * (region === 'right' ? 1 : region === 'center' ? .5 : 0);
            const y = (image.height - h) * (region === 'bottom' ? 1 : region === 'center' ? .5 : 0);
            const scale = Math.min(1, 256 / Math.max(w, h));
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            const context = canvas.getContext('2d');
            context.imageSmoothingQuality = 'high';
            context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
            if (!thumbnail) onPreview?.(canvas);
            thumbnail ??= canvas;
            previews.push(canvas.toDataURL('image/png').split(',')[1]);
          } finally { image.close(); }
        }
        const name = files.length === 1 ? files[0].name : files.length + ' 张参考图';
        await open({ previewPNG: previews[0], previews, thumbnail, name: name + (region === 'full' ? '' : ' · ' + portion.select.selectedOptions[0].textContent) });
      } catch {
        if (current()) fail('图片无法解码，请尝试其他参考图。');
      } finally {
        if (request === decodeRequest) { comparing = false; showState(); }
      }
    }
    dialog.append(header, body, actions);
    document.body.append(dialog);
    let transferredQuery = '';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.title = '按颜色、图片文字、画面特征或参考图查找';
    trigger.addEventListener('click', () => void open(null, '', options.searchQuery?.() || ''));
    dismiss.addEventListener('click', () => dialog.close());

    function errors(message) {
      issue.textContent = message || '';
      issue.hidden = !message;
    }

    function usableAssets() { return getAssets().filter(asset => asset.kind === 'image' || asset.extension === 'livp'); }

    function canAnalyze(asset) { return asset.available || asset.thumbnailAvailable; }

    function cachedRecord(asset) {
      const row = records.get(asset?.id);
      return row && row.revision === refFor(asset).revision ? row : undefined;
    }

    function hasResult(asset, needsText) {
      const row = cachedRecord(asset);
      return !!row && (!needsText || row.ocrStatus === 'done');
    }

    function missingRecords(assets, needsText = false, retryFailures = false) {
      return assets.filter(asset => {
        if (!canAnalyze(asset) || hasResult(asset, needsText)) return false;
        return retryFailures || (failedRecords.get(asset.id) !== refFor(asset).revision &&
          (!needsText || cachedRecord(asset)?.ocrStatus !== 'failed'));
      });
    }

    function showState() {
      if (!dialog.open) return;
      const assets = usableAssets();
      const available = assets.filter(canAnalyze).length;
      const indexed = assets.filter(asset => hasResult(asset, false)).length;
      const recognized = assets.filter(asset => hasResult(asset, true)).length;
      title.textContent = seed ? '查找相似图片' : '智能查找';
      total.textContent = `当前范围 ${assets.length} 张图片`;
      external.hidden = !!seed && !seed.previewPNG;
      portion.label.hidden = external.hidden;
      external.disabled = comparing || untilStarted || job?.status === 'running';
      portion.select.disabled = external.disabled;
      scope.hidden = !seed;
      combine.hidden = !!seed || !options.openCombined;
      scope.textContent = seed ? `参考图片「${seed.name}」` : '';
      colors.count.textContent = `已分析 ${indexed} / ${assets.length}`;
      text.count.textContent = `已识别 ${recognized} / ${assets.length}`;
      const indexing = job?.status === 'running' || untilStarted;
      const running = indexing || comparing;
      progress.hidden = !running;
      const count = job?.processed || 0;
      if (!indexing || untilStarted) progress.removeAttribute('value');
      else progress.value = job?.total ? count / job.total : 0;
      const failed = job?.failed || job?.ocrFailed ? `，${(job.failed || 0) + (job.ocrFailed || 0)} 张未完成` : '';
      status.textContent = comparing ? '正在比较图片…' :

        indexing ? `已处理 ${count} / ${job?.total || available} 张${failed}` :
        job?.status === 'cancelled' ? '已停止。已完成的结果会保留。' :
          job?.status === 'completed' ? `分析完成${failed}。` : job?.status === 'failed' ? '分析未完成，请重试。' : '';
      scan.disabled = scanText.disabled = running || available === 0;
      const sample = hexColor(hex.value);
      apply.textContent = sample && !textLabel(readSelection()) ? '查找相近颜色' : '应用筛选';
      apply.disabled = running;
      colorMatch.label.hidden = !selectedShades.size;
      tolerance.label.hidden = !sample;
      ocrLabel.hidden = ['present', 'absent'].includes(ocrMode.select.value);
      copyColor.disabled = !sample;
      copyColor.textContent = sample && sample === copiedColor ? '已复制色值' : '复制色值';
      sampleDot.style.backgroundColor = sample;
      stop.textContent = seed ? '取消查找' : '停止分析';
      stop.hidden = !running || (!seed && untilStarted);
      clear.hidden = apply.hidden = colors.container.hidden = text.container.hidden = !!seed;
      retryComparison.hidden = !seed || running;
      facetGroup.hidden = !!seed || !selectors.length;
    }

    function selectColors(values) {
      selectedShades = new Set(values);
      for (const child of swatches) {
        const selected = child.dataset.color ? selectedShades.has(child.dataset.color) : selectedShades.size === 0;
        child.setAttribute('aria-pressed', String(selected));
      }
    }

    const swatches = [['', '不限', ''], ...shades].map(([key, label, previewColor]) => {
      const chip = button(label, 'visual-swatch');
      chip.dataset.color = key;
      const dot = element('span', { 'aria-hidden': 'true' });
      if (previewColor) dot.style.backgroundColor = previewColor;
      chip.prepend(dot);
      chip.addEventListener('click', () => {
        hex.value = '';
        const selected = new Set(key ? selectedShades : []);
        if (key && !selected.delete(key)) selected.add(key);
        selectColors(selected);
        errors('');
        showState();
      });
      return chip;
    });
    palette.append(...swatches);

    let activeScan, sweepUntil = 0, sweepTimeout;
    function syncScan(shell) {
      if (!shell) return;
      clearTimeout(sweepTimeout);
      if (similar?.pending && similar !== activeScan) {
        activeScan = similar;
        sweepUntil = performance.now() + 650;
        shell.classList.add('search-scanning');
      }
      shell.setAttribute('aria-busy', String(!!similar?.pending));
      if (!similar?.pending) {
        // Cached matches can arrive in the same task. Paint one brief sweep
        // anyway without delaying results or reporting a false busy state.
        const remaining = similar && similar === activeScan ? sweepUntil - performance.now() : 0;
        const end = () => { activeScan = null; shell.classList.remove('search-scanning'); };
        if (remaining > 0) sweepTimeout = setTimeout(end, remaining);
        else end();
      }
    }
    function renderChips() {
      const field=document.getElementById?.('search-input');
      if(field) {
        syncScan(field.closest?.('#search-shell'));
        let sample=document.getElementById('query-sample');
        if(!similar?.sample)sample?.remove();
        else if(sample!==similar.sample){
          sample?.remove();sample=similar.sample;sample.id='query-sample';
          sample.title='参考图 · '+similar.name;field.before(sample);
        }
      }
      const items = [];
      function add(label, action) {
        const chip = button(`${label} ×`, 'asset-filter-chip');
        chip.addEventListener('click', action);
        items.push(chip);
      }
      if (similar && trail.length) {
        const back = button('← 上一轮 · ' + trail.length, 'asset-filter-chip jc-search-back');
        back.title = trail.at(-1).name;
        back.onclick = () => {
          if (!trail.length) return;
          similar = trail.pop(); similar.pending=false;
          renderChips();
          onChange();
        };
        items.push(back);
      }
      if (similar) add(`相似图片 · ${similar.name}${similar.pending ? ' · 查找中' : ''}`, () => {
        resetTrail(); renderChips(); onChange({endSimilarity:true});
      });
      if (filter.color) add(colorLabel(filter), () => updateFilters({ ocr: filter.ocr, ocrMode: filter.ocrMode, facets: filter.facets }));
      if (textLabel(filter)) add(`图片文字 · ${textLabel(filter)}`, () => updateFilters({ ...filter, ocr: '', ocrMode: 'phrase' }));
      for (const [key, value] of Object.entries(filter.facets || {})) {
        add(key + ' · ' + value, () => updateFilters({ ...filter, facets: { ...filter.facets, [key]: '' } }));
      }
      chips.replaceChildren(...items);
      chips.hidden = items.length === 0;
    }

    async function loadRecords(assets, request) {
      const list = assets.filter(asset => asset.kind === 'image' || asset.extension === 'livp');
      const next = new Map();
      const failures = new Map();
      for (let index = 0; index < list.length; index += 260) {
        try {
          const data = await bridge.visualLookup(list.slice(index, index + 260).map(refFor));
          if (request !== recordRequest || !Array.isArray(data)) return;
          for (const row of data) {
            if (row.analysisStatus === 'failed') { failures.set(refKey(row), row.revision); continue; }
            next.set(refKey(row), unpack(row));
          }
        } catch { return; }
      }
      if (request !== recordRequest) return;
      const changed = next.size !== records.size || [...next].some(([id, value]) => {
        const old = records.get(id);
        return !old || old.revision !== value.revision || old.text !== value.text ||
          old.ocrStatus !== value.ocrStatus || old.primaryColor !== value.primaryColor;
      });
      for(const a of list) {
        if(!next.has(a.id) && cachedRecord(a))next.set(a.id,records.get(a.id));
      }
      records = next;
      failedRecords = failures;
      showState();
      if (changed && !similar?.pending) onChange({ refresh: true });
    }

    const startedAt = Date.now();
    const importQueue = new Map();
    const checkedImports = new Set();
    let backgroundJob = null;
    let importTimer;
    function scheduleAnalysis() {
      if (!importQueue.size || importTimer || backgroundJob) return;
      importTimer = setTimeout(() => {
        importTimer = null;
        void analyzeImports();
      }, 1100);
    }
    async function analyzeImports() {
      await waitForRecords();
      if (!toggle.checked || !importQueue.size || backgroundJob) return;
      if (dialog.open || runningBatch || similar?.pending || untilStarted || job?.status === 'running') { scheduleAnalysis(); return; }
      const batch = [];
      for (const [id, asset] of importQueue) {
        importQueue.delete(id);
        checkedImports.add(id);
        if (!hasResult(asset, false)) batch.push(asset);
        if (batch.length >= 32) break;
      }
      if (!batch.length) return;
      untilStarted = true;
      try {
        const started = await bridge.startVisual(batch.map(refFor), false, false);
        if (!started?.jobId || started.ok === false) return;
        backgroundJob = { id: started.jobId, batch };
        await consume(await bridge.visualStatus() || started);
      } catch { backgroundJob = null; }
      finally { untilStarted = false; showState(); scheduleAnalysis(); }
    }

    function refresh(assets) {
      if (smart && toggle.checked && getCollections) {
        importQueue.clear();
        for (const asset of assets) {
          if (asset.kind === 'image' && !asset.trashed && asset.available &&
              (asset.sourceKind === 'local' || asset.sourceKind === 'jiancang') &&
              !checkedImports.has(asset.id) && !hasResult(asset,false) && (Date.parse(asset.importedAt) >= startedAt || asset.thumbnailAvailable)) {
            importQueue.set(asset.id, asset);
          }
        }
        scheduleAnalysis();
      }
      recordsReady = loadRecords(assets, ++recordRequest);
      return recordsReady;
    }

    async function waitForRecords() {
      let request;
      do { request = recordsReady; await request; } while (request !== recordsReady);
    }

    // The native index is revision-keyed. Rank its compact rows locally so a
    // second query never needs to reopen thousands of individual cache files.
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    let runningBatch = null;
    function unpack(row) {
      const palette = (row.palette?.length ? row.palette : [row.primaryColor]).map(hexColor).filter(Boolean);
      row.colors = palette.map(colorChannels);
      row.shades = new Set(palette.map(shadeOf));
      row.hi = parseInt(row.visualHash?.slice(0,8),16);
      row.lo = parseInt(row.visualHash?.slice(8),16);
      return row;
    }
    function bits(n) {
      n -= (n >>> 1) & 0x55555555;
      n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
      return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    }
    function affinity(q,r,external) {
      if (!q || !r || !q.visualHash || !r.visualHash) return 0;
      if ((q.contentHash && q.contentHash === r.contentHash) || (q.previewHash && q.previewHash === r.previewHash)) return 1;
      const d=bits(q.hi ^ r.hi)+bits(q.lo ^ r.lo);
      if (d > (external ? 20 : 12) || q.flat !== r.flat) return 0;
      const ratio=Math.abs(Math.log((q.aspect||1)/(r.aspect||1)));
      if (ratio>.5) return 0;
      const a=q.colors[0], b=r.colors[0];
      const color=a&&b ? Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]) : a===b ? 0 : 255;
      if (q.flat && color>42) return 0;
      let local=0;
      if(q.regions && r.regions) {
        for(let i=0;i<16;i++)local+=Math.abs(q.regions[i]-r.regions[i]);
        local/=16*255;
      }
      return Math.max(0,1-d/64-color/1400-ratio/8-local*.12);
    }
    async function fetchBatch(list) {
      const data=await bridge.visualLookup(list.map(refFor));
      if(!Array.isArray(data)) throw Error('无法读取图片索引');
      for(const row of data) {
        if(row.analysisStatus==='failed') failedRecords.set(refKey(row), row.revision);
        else records.set(refKey(row),unpack(row));
      }
    }
    async function indexBatch(batch, alive) {
      while (runningBatch || untilStarted || job?.status==='running') {
        if(!alive()) return;
        await pause(120);
        if(job?.status==='running' && !runningBatch) await consume(await bridge.visualStatus());
      }
      if(!alive()) return;
      runningBatch=batch;
      try {
        let status=await bridge.startVisual(batch.map(refFor),false,false);
        if(!status?.jobId) throw Error(status?.message || '图片分析暂不可用');
        while(status.status==='running') {
          await pause(85);
          status=await bridge.visualStatus();
          if(!status?.jobId) throw Error('图片分析已中止');
        }
        if(job?.jobId===status.jobId) job=status;
        await fetchBatch(batch);
      } finally { runningBatch=null; scheduleAnalysis(); }
    }
    async function instant(current, references = [current]) {
      const session=++dialogSession;
      if(similar) similar.pending=false;
      if(dialog.open) dialog.close();
      if(similar && (current.previewPNG || current.id!==similar.id)) {
        trail.push(similar); if(trail.length>6)trail.shift();
      }
      const result={name:references.length > 1 ? references.length + ' 张参考图' : current.name,id:current.id,ranks:new Map(),scores:new Map(),pending:true};
      const alive=()=>session===dialogSession && similar===result;
      result.sample=current.thumbnail;
      if(!result.sample && current.id && options.thumbnailURL){
        result.sample=element('img',{alt:'参考图',src:options.thumbnailURL(current)});
        result.sample.onerror=()=>{result.sample?.remove();result.sample=null;};
      }
      similar=result;
      renderChips();
      onChange({startSimilarity:true});
      try {
        const queries=[];
        if(current.previewPNG) {
          for(const previewPNG of current.previews || [current.previewPNG]) {
            const row=await bridge.findSimilar({previewPNG},[],{describe:true});
            if(!row?.visualHash) throw Error('无法读取参考图');
            queries.push(unpack(row));
          }
        } else {
          const missing = references.filter(asset => !hasResult(asset,false));
          if (missing.length) await fetchBatch(missing);
          if (!alive()) return;
          const todo = missing.filter(asset => !hasResult(asset,false));
          if (todo.length) await indexBatch(todo, alive);
          if (!alive()) return;
          for (const asset of references) {
            const row = cachedRecord(asset);
            if (!row) throw Error('参考图暂不可读');
            queries.push(row);
          }
        }
        if(!alive())return;
        const assets=usableAssets(), missing=[];
        let last=0, dirty=false;
        function show(done=false) {
          if(!alive() || (!done && (!dirty || performance.now()-last<220 && result.ranks.size)))return;
          result.pending=!done;
          if(dirty) result.ranks=new Map([...result.scores].sort((a,b)=>b[1]-a[1]).map(([id],i)=>[id,i]));
          last=performance.now(); dirty=false;
          renderChips();onChange({refresh:true});
        }
        function match(a) {
          const row=cachedRecord(a);
          if(!row) return false;
          let score=0;
          for(const q of queries) score+=affinity(q,row,!!current.previewPNG);
          if(score>0) { result.scores.set(a.id,score/queries.length); dirty=true; }
          return true;
        }
        let deadline=performance.now()+9;
        for(const a of assets) {
          if(!match(a)&&canAnalyze(a)&&failedRecords.get(a.id)!==refFor(a).revision) missing.push(a);
          if(performance.now()>deadline) {show();await pause(0);if(!alive())return;deadline=performance.now()+9;}
        }
        show();
        for(let i=0;i<missing.length;) {
          if(!alive())return;
          const batch=missing.slice(i,i+(i<12?4:32)); i+=batch.length;
          await fetchBatch(batch);
          if(!alive())return;
          const todo=missingRecords(batch);
          if(todo.length) await indexBatch(todo,alive);
          if(!alive())return;
          batch.forEach(match);show();
        }
        show(true);
        if(!result.ranks.size) notify('当前范围没有匹配图片');
      } catch(error) {
        if(alive()) {result.pending=false; renderChips(); notify(error.message || '找图失败，请重试');}
      }
    }
    async function analyze(withText, { only = null, complete = null, retryFailures = true } = {}) {
      const session = dialogSession;
      await waitForRecords();
      if (!dialog.open || dialogSession !== session) return;
      if (untilStarted || job?.status === 'running') return;
      const assets = usableAssets();
      const source = only ?? missingRecords(assets, withText, retryFailures);
      if (source.length > 10_000) { errors('当前范围超过 10,000 张，请进入较小的素材库或集合再分析。'); return; }
      const list = source.map(refFor);
      if (!list.length) {
        if (assets.some(canAnalyze)) notify(withText ? '当前可读取的图片已完成文字识别。' : '当前可读取的图片已完成分析。');
        else errors('当前范围没有可分析的图片。');
        return;
      }
      errors('');
      untilStarted = true;
      showState();
      try {
        const started = await bridge.startVisual(list, withText === true, retryFailures);
        if (started?.ok === false || !started?.jobId) throw new Error(started?.message || '无法启动图片分析。');
        if (complete) followUp = { jobId: started.jobId, complete };
        await consume(await bridge.visualStatus() || started);
      } catch (error) {
        if (dialog.open && dialogSession === session) errors(error.message);
      }
      finally { untilStarted = false; showState(); scheduleAnalysis(); }
    }

    async function consume(next) {
      if (!next || next.ok === false) return;
      const previous = job;
      job = next;
      showState();
      if (next.status === 'running') return;
      const pending = followUp?.jobId === next.jobId ? followUp : null;
      if (pending) followUp = null;
      const changed = previous?.status === 'running' || previous?.jobId !== next.jobId;
      const imported = backgroundJob?.id === next.jobId ? backgroundJob.batch : null;
      if (imported) backgroundJob = null;
      if (runningBatch && !pending && !imported) return;
      if(imported) await fetchBatch(imported).catch(()=>{});
      else if (changed || pending) await refresh(getAllAssets());
      if (imported && toggle.checked && next.status === 'completed') {
        const incoming = new Set(imported.map(cachedRecord).filter(Boolean));
        if (imported.some(a=>Date.parse(a.importedAt)>=startedAt) && incoming.size && smart.hasSimilar(incoming, records.values())) {
          notify('新导入的图片中发现相似素材，可在「重复素材整理」中查看。');
        }
      }
      scheduleAnalysis();
      if (next.status === 'completed' && pending) await pending.complete(next);
      scheduleAnalysis();
    }

    async function open(asset = null, sourceColor = '', query = '') {
      if(asset) return instant(asset);
      if(similar?.pending){similar.pending=false;renderChips();}
      const session = ++dialogSession;
      transferredQuery = query;

      comparing = false;
      seed = asset;
      if (!dialog.open) dialog.showModal();
      errors('');
      copiedColor = '';
      const colorQuery = query.startsWith('#') ? hexColor(query) : '';
      const shade = query ? shades.find(([, name]) => query === name + '色') : null;
      hex.value = (colorQuery || hexColor(sourceColor) || (!query && hexColor(filter.color)) || '').toUpperCase();
      selectColors(shade ? [shade[0]] : hex.value || query ? [] : filter.colors ?? [filter.color].filter(Boolean));
      colorMatch.select.value = filter.colorMatch || 'primary';
      tolerance.select.value = filter.tolerance || 'standard';
      ocrMode.select.value = query ? 'phrase' : filter.ocrMode || 'phrase';
      ocr.value = query ? colorQuery || shade ? '' : query.slice(0, 256) : filter.ocr;
      for (const [key, control] of selectors) control.value = query ? '' : filter.facets?.[key] || '';
      showState();
      if (sourceColor) hex.focus();
      try {
        const latest = await bridge.visualStatus();
        if (!dialog.open || dialogSession !== session) return;
        if (latest?.ok === false) errors(latest.message);
        else if (latest) await consume(latest);
        await waitForRecords();

      } catch {
        if (dialog.open && dialogSession === session) errors('无法读取分析状态，请重试。');
      }
    }

    function updateFilters(value, notifyChange = true) {
      filter = normalizeFilters(value);
      colorTest = compileColorTest(filter);
      textTest = compileTextTest(filter);
      renderChips();
      if (notifyChange) onChange();
    }

    function restore(value, notifyChange = true) {
      resetTrail();
      updateFilters(value, notifyChange);
    }

    function readSelection() {
      const facets = Object.fromEntries(selectors.map(([key, control]) => [key, control.value]));
      return normalizeFilters({ facets, color: hexColor(hex.value), colors: [...selectedShades], colorMatch: colorMatch.select.value,
        tolerance: tolerance.select.value, ocr: ocr.value, ocrMode: ocrMode.select.value });
    }

    function compileColorTest(rule) {
      if (!rule.color) return null;
      const reference = hexColor(rule.color);
      if (reference) {
        const channels = colorChannels(reference);
        const threshold = tolerances.find(([key]) => key === (rule.tolerance ?? 'standard'))[2];
        return row => row.colors.some(candidate => nearbyColor(channels, candidate, threshold));
      }
      const colors = rule.colors || [rule.color];
      if (rule.colorMatch === 'all') return row => colors.every(color => row.shades.has(color));
      if (rule.colorMatch === 'any') return row => colors.some(color => row.shades.has(color));
      return row => colors.includes(shadeOf(row.primaryColor));
    }

    function compileTextTest(rule) {
      if (!textLabel(rule)) return null;
      const query = normalize(rule.ocr);
      const terms = query.split(' ');
      return row => {
        if (row.ocrStatus !== 'done') return false;
        const value = normalize(row.text);
        if (rule.ocrMode === 'present') return !!value;
        if (rule.ocrMode === 'absent') return !value;
        return rule.ocrMode === 'terms' ? terms.every(term => value.includes(term)) : value.includes(query);
      };
    }

    scan.addEventListener('click', () => void analyze(false));
    scanText.addEventListener('click', () => void analyze(true));
    retryComparison.addEventListener('click', () => seed && instant(seed));
    stop.addEventListener('click', () => {
      if (seed) dialog.close();
      else if (job?.jobId) void bridge.cancelVisual(job.jobId);
    });
    clear.addEventListener('click', () => { dialog.close(); restore({}); });
    async function applySelection() {
      const session = dialogSession;
      await waitForRecords();
      if (!dialog.open || dialogSession !== session) return;
      if (untilStarted || job?.status === 'running') return;
      const sample = hexColor(hex.value);
      if (hex.value.trim() && !sample) { errors('请输入六位 HEX 色值，例如 #336699。'); hex.focus(); return; }
      const selected = readSelection();
      const expected = JSON.stringify(selected);
      const needsText = !!textLabel(selected);
      const needsAnalysis = !!selected.color || needsText;
      const applyResult = () => {
        if (!dialog.open || dialogSession !== session || JSON.stringify(readSelection()) !== expected) return;
        const scoped = usableAssets();
        const incomplete = needsAnalysis ? scoped.filter(asset => !hasResult(asset, needsText)).length : 0;
        if (needsAnalysis && incomplete === scoped.length) {
          errors(!scoped.some(canAnalyze) ? '当前范围没有可读取的图片。请取回原件后再试。'
            : needsText ? '当前范围暂无文字识别结果。可以点击「识别图中文字」重试。'
              : '当前范围暂无图片分析结果。可以点击「分析图片」重试。');
          return;
        }
        dialog.close();
        options.consumeQuery?.(transferredQuery);
        rememberColor(sample);
        restore(selected);
        if (incomplete) notify(`已用 ${scoped.length - incomplete} 张图片的已有结果筛选，${incomplete} 张暂无${needsText ? '文字识别' : '分析'}结果。`);
      };
      const scoped = usableAssets();
      if (!needsAnalysis || scoped.some(asset => hasResult(asset, needsText))) {
        applyResult();
        return;
      }
      const missing = missingRecords(scoped, needsText);
      if (missing.length) await analyze(needsText, { only: missing, complete: applyResult, retryFailures: false });
      else applyResult();
    }
    hex.addEventListener('input', () => { selectColors([]); errors(''); showState(); });
    ocr.addEventListener('input', () => { errors(''); showState(); });
    for (const menu of [colorMatch.select, tolerance.select, ocrMode.select]) {
      menu.addEventListener('change', () => { errors(''); showState(); });
    }
    copyColor.addEventListener('click', async () => {
      const sample = hexColor(hex.value);
      if (!sample) return;
      try {
        const result = await bridge.copyVisualColor(sample.toUpperCase());
        if (!result?.ok) throw new Error(result?.message || '无法复制色值。');
        rememberColor(sample);
        copiedColor = sample;
        showState();
      } catch (error) { errors(error.message); }
    });
    apply.addEventListener('click', () => void applySelection());
    for (const input of [hex, ocr]) input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && !apply.disabled) { event.preventDefault(); void applySelection(); }
    });
    bridge.onVisualChange?.(next => void consume(next));

    return {
      element: trigger, chips, open, openCuration, refresh, restore,
      async dropImages(files, onPreview) {
        portion.select.value='full';
        return compareFiles(files,true,onPreview);
      },
      dropAssets(assets) {
        if (!assets.length || assets.length > 4 || assets.some(a => a.kind !== 'image' || a.trashed)) {
          notify('请选择 1–4 张图片作为参考图。'); return;
        }
        return instant(assets[0], assets);
      },
      recentColors: () => [...recentColors],
      quickColor(value) {
        const color = hexColor(value);
        // Keep the palette usable while the index is empty. Only the explicit
        // analysis action opens the consent dialog or starts an indexing job.
        if (!color || !usableAssets().some(a => hasResult(a, false))) return false;
        rememberColor(color);
        restore({ ...filter, color, colors: [] });
        return true;
      },
      openColor: color => open(null, color),
      describe(value) {
        const rule = normalizeFilters(value);
        return [['配色', colorLabel(rule)], ['图片文字', textLabel(rule)], ...Object.entries(rule.facets || {})].filter(([, label]) => label);
      },
      snapshot: () => ({ ...filter }),
      record: cachedRecord,
      compileSearch(criteria) {
        const rule = normalizeFilters(criteria);
        const color = compileColorTest(rule);
        const text = compileTextTest(rule);
        return asset => {
          if (rule.facets && !smart.matches(asset, rule.facets)) return false;
          if (!color && !text) return true;
          const row = cachedRecord(asset);
          return !!row && (!color || color(row)) && (!text || text(row));
        };
      },
      clearsSimilarity: () => { if (similar) { resetTrail(); renderChips(); } },
      get active() { return !!(colorTest || textTest || similar || filter.facets); },
      get comparison() { return similar; },
      matches(asset) {
        if (similar) return similar.ranks.has(asset.id);
        if (filter.facets && ((asset.kind !== 'image' && asset.extension !== 'livp') ||
            !smart.matches(asset, filter.facets))) return false;
        if (!colorTest && !textTest) return true;
        const row = cachedRecord(asset);
        return !!row && (!colorTest || colorTest(row)) && (!textTest || textTest(row));
      },
    };
  };
})();
