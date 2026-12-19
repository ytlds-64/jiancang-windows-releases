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

  function createCuration({ glyph, getAllAssets, getCollections, canFile, thumbnailURL, libraryLabel, collectionFullPath,
    applyCuration, undoCuration, canUndoCuration }, settingLabel) {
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
    modes.append(filing, completion);
    const library = element('select', { 'aria-label': '选择素材库', id: 'curation-library' });
    const origins = element('p');
    const filters = element('div', { class: 'curation-filters intake-field' });
    const search = element('input', { type: 'search', 'aria-label': '查找建议', maxlength: '128',
      autocomplete: 'off', placeholder: '查找名称、匹配词或建议标签' });
    const folder = element('select', { 'aria-label': '按集合筛选' });
    filters.append(search, folder);
    controls.append(modes, library, origins, filters);

    const bar = element('div', { class: 'curation-bar' });
    const previewLabel = element('strong');
    const all = element('input', { type: 'checkbox' });
    const selectPage = element('label');
    selectPage.append(all, '全选本页');
    const popular = button('勾选首个常用标签', 'tool-button');
    popular.title = '为本页已选素材勾选各自最常用的建议标签，保留手动选择';
    const previous = button('', 'icon-button'), next = button('', 'icon-button');
    previous.setAttribute('aria-label', '上一页');
    previous.append(glyph('chevronLeft'));
    next.setAttribute('aria-label', '下一页');
    next.append(glyph('chevronRight'));
    const counter = element('span');
    const paging = element('div', { class: 'curation-paging' });
    paging.append(counter, previous, next);
    bar.append(previewLabel, selectPage, popular, paging);

    const list = element('div', { class: 'curation-list', 'aria-label': '整理建议', role: 'list' });
    const footer = element('footer', { class: 'curation-footer' });
    const feedback = element('div', { role: 'status', class: 'curation-feedback' });
    const total = element('span');
    const reset = button('清空选择', 'tool-button');
    const back = button('返回修改');
    const undo = button('撤销上次整理');
    const apply = button('预览变更', 'primary-button');
    footer.append(feedback, total, reset, undo, back, apply);
    dialog.append(header, controls, bar, list, footer);
    document.body.append(dialog);

    const pageSize = 20;
    const batchLimit = 500;
    const selected = new Map(); // Asset ID → selected tag names. An empty set never adds tags.
    const updateRows = [];
    const folderNames = new Map();
    let tagsOnly = false, busy = false, page = 0;
    let rows = [], matches = [], visible = [];
    let preview = null, previousPage = 0, previousScroll = 0;

    function refresh() {
      selected.clear();
      preview = null;
      page = 0;
      search.value = '';
      filing.setAttribute('aria-pressed', String(!tagsOnly));
      completion.setAttribute('aria-pressed', String(tagsOnly));
      const assets = getAllAssets().filter(asset => asset.sourceLibraryId === library.value);
      rows = smart.recommendations(assets, getCollections(), canFile, Infinity, tagsOnly);
      folderNames.clear();
      for (const { collection } of rows) {
        if (!folderNames.has(collection.id)) folderNames.set(collection.id, collectionFullPath(collection));
      }
      const options = [...folderNames].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
      folder.replaceChildren(new Option('全部集合', ''));
      for (const [id, name] of options) folder.add(new Option(name, id));
      origins.textContent = tagsOnly ? '为已分类但没有标签的素材补全标签。数字表示使用该标签的素材数与集合内已标注素材数。' :
        '优先匹配标签，未命中时参考名称和备注。勾选素材即可归类，也可同时添加建议标签。';
      filterRows();
    }

    function filterRows() {
      const query = normalize(search.value);
      matches = rows.filter(({ asset, collection, evidence, suggestions }) =>
        (!folder.value || collection.id === folder.value) && (!query ||
          [asset.name, folderNames.get(collection.id), ...evidence, ...suggestions.map(tag => tag.name)]
            .some(value => normalize(value).includes(query))));
      page = 0;
      render();
    }

    function updateSelection() {
      const count = visible.filter(row => selected.has(row.asset.id)).length;
      all.checked = count > 0 && count === visible.length;
      all.indeterminate = count > 0 && !all.checked;
      all.disabled = !visible.length;
      popular.disabled = !!preview || !visible.some(({ asset, suggestions }) => suggestions.length &&
        selected.has(asset.id) && !selected.get(asset.id).has(suggestions[0].name));
      const missing = tagsOnly ? [...selected.values()].filter(tags => !tags.size).length : 0;
      const tagCount = [...selected.values()].reduce((sum, tags) => sum + tags.size, 0);
      const limitExceeded = selected.size > batchLimit;
      total.textContent = preview ? '确认变更 · ' + preview.length + ' 项 · 新增 ' + tagCount + ' 个标签' :
        '已选 ' + selected.size + ' 项' + (limitExceeded ? ' · 每次最多 ' + batchLimit + ' 项' :
          missing ? ' · 还有 ' + missing + ' 项待勾选标签' : '');
      apply.disabled = !selected.size || !!missing || limitExceeded;
      reset.hidden = !selected.size || !!preview;
      undo.hidden = !!preview || !library.value || !canUndoCuration?.(library.value);
    }

    function suggestionRow({ asset, collection, evidence, evidenceSource, samples, suggestions, tags }) {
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
      const path = folderNames.get(collection.id);
      const target = element('span', { title: path });
      target.append(glyph('folder'), (tagsOnly ? '' : '加入 ') + path);
      detail.append(name, target);
      row.append(thumb, detail);
      if (preview) {
        row.append(element('span', { class: 'curation-change' }, tags.length ? '新增标签　' + tags.join('、') : '仅加入集合'));
        return row;
      }
      row.prepend(check);
      const reason = tagsOnly ? '参考集合内 ' + samples + ' 份已标注素材' :
        (evidenceSource === 'metadata' || !asset.tags?.length ? '名称或备注匹配　' : '匹配标签　') + evidence.join('、');
      detail.append(element('small', { title: reason }, reason));
      const choices = element('div', { class: 'curation-tags', role: 'group', 'aria-label': asset.name + ' 的建议标签' });
      for (const { name, count } of suggestions) {
        const label = element('label', { title: '集合内 ' + samples + ' 份已标注素材中，有 ' + count + ' 份使用「' + name + '」' });
        const tag = element('input', { type: 'checkbox', 'aria-label': name });
        tag.checked = !!selected.get(asset.id)?.has(name);
        tag.addEventListener('change', () => {
          const chosen = selected.get(asset.id) || new Set();
          if (tag.checked) chosen.add(name); else chosen.delete(name);
          check.checked = !tagsOnly || chosen.size > 0;
          if (check.checked) selected.set(asset.id, chosen); else selected.delete(asset.id);
          updateSelection();
        });
        label.append(tag, element('span', {}, name), element('small', {}, count + '/' + samples));
        choices.append(label);
      }
      const inputs = choices.querySelectorAll('input');
      updateRows.push(() => {
        const chosen = selected.get(asset.id);
        check.checked = !!chosen;
        inputs.forEach((tag, i) => { tag.checked = !!chosen?.has(suggestions[i].name); });
      });
      check.addEventListener('change', () => {
        if (check.checked) selected.set(asset.id, new Set());
        else {
          selected.delete(asset.id);
          for (const tag of inputs) tag.checked = false;
        }
        updateSelection();
      });
      if (suggestions.length) row.append(choices);
      return row;
    }

    function render() {
      const source = preview || matches;
      const pages = Math.max(1, Math.ceil(source.length / pageSize));
      visible = source.slice(page * pageSize, (page + 1) * pageSize);
      counter.textContent = source.length + ' 项' + (pages > 1 ? ' · ' + (page + 1) + ' / ' + pages + ' 页' : '');
      previous.disabled = !page;
      next.disabled = page + 1 >= pages;
      previous.hidden = next.hidden = pages === 1;
      controls.hidden = selectPage.hidden = popular.hidden = !!preview;
      previewLabel.hidden = !preview;
      previewLabel.textContent = preview ? '变更预览 · ' + library.selectedOptions[0].text : '';
      back.hidden = !preview;
      apply.textContent = preview ? '确认应用' : '预览变更';
      updateRows.length = 0;
      list.replaceChildren(...visible.map(suggestionRow));
      if (!visible.length) {
        const message = !library.value ? '暂无可整理的素材，请先打开可写的本地库或同步库。' :
          rows.length ? '没有匹配的建议，请调整搜索词或集合。' : tagsOnly ?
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
        const { count } = await (revert ? undoCuration(library.value) : applyCuration(preview));
        refresh();
        feedback.textContent = (revert ? '已撤销 ' : '已整理 ') + count + ' 项';
      } catch (error) {
        feedback.textContent = error.message || '整理失败，请重试。';
        updateSelection();
      } finally {
        busy = dialog.inert = false;
      }
    }

    function changeMode(nextMode) {
      if (nextMode === tagsOnly) return;
      tagsOnly = nextMode;
      feedback.textContent = '';
      refresh();
    }
    filing.addEventListener('click', () => changeMode(false));
    completion.addEventListener('click', () => changeMode(true));
    library.addEventListener('change', () => { feedback.textContent = ''; refresh(); });
    search.addEventListener('input', filterRows);
    folder.addEventListener('change', filterRows);
    previous.addEventListener('click', () => { page--; render(); });
    next.addEventListener('click', () => { page++; render(); });
    // Keep the existing thumbnail elements and scroll position during bulk edits.
    function updatePageSelection() {
      for (const update of updateRows) update();
      updateSelection();
    }
    all.addEventListener('change', () => {
      for (const { asset } of visible) {
        if (!all.checked) selected.delete(asset.id);
        else if (!selected.has(asset.id)) selected.set(asset.id, new Set());
      }
      updatePageSelection();
    });
    popular.addEventListener('click', () => {
      for (const { asset, suggestions } of visible) {
        if (suggestions.length) selected.get(asset.id)?.add(suggestions[0].name);
      }
      updatePageSelection();
    });
    reset.addEventListener('click', () => { selected.clear(); updatePageSelection(); });
    apply.addEventListener('click', () => {
      if (preview) return void commit(false);
      previousPage = page;
      previousScroll = list.scrollTop;
      page = 0;
      feedback.textContent = '';
      preview = rows.filter(row => selected.has(row.asset.id))
        .map(({ asset, collection }) => ({ asset, collection, tags: [...selected.get(asset.id)] }));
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
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      rows = []; matches = []; visible = []; preview = null;
      updateRows.length = 0;
      folderNames.clear();
      selected.clear();
      list.replaceChildren();
    });

    return function openCuration() {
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
    let seed = null;
    let job = null;
    let followUp = null;
    let untilStarted = false;
    let comparisonQueued = false;
    let comparisonRetry = false;
    let comparing = false;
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
    const stop = button('停止分析');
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
    colors.container.append(primary, referenceFields);
    text.container.append(ocrFields);
    header.append(heading, total, dismiss);
    actions.append(clear, stop, apply, retryComparison);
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
    });
    const settingLabel = element('label');
    settingLabel.append(toggle, document.createTextNode('导入后在本机分析新图片，发现相似项时提醒'));
    const openCuration = createCuration(options, settingLabel);
    body.append(scope, status, progress, colors.container, text.container, facetGroup, issue);
    dialog.append(header, body, actions);
    document.body.append(dialog);
    trigger.addEventListener('click', () => void open());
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
      scope.hidden = !seed;
      scope.textContent = seed ? `参考图片「${seed.name}」` : '';
      colors.count.textContent = `已分析 ${indexed} / ${assets.length}`;
      text.count.textContent = `已识别 ${recognized} / ${assets.length}`;
      const indexing = job?.status === 'running' || untilStarted;
      const running = indexing || comparing || comparisonQueued;
      progress.hidden = !running;
      const count = job?.processed || 0;
      if (!indexing || untilStarted) progress.removeAttribute('value');
      else progress.value = job?.total ? count / job.total : 0;
      const failed = job?.failed || job?.ocrFailed ? `，${(job.failed || 0) + (job.ocrFailed || 0)} 张未完成` : '';
      status.textContent = comparing ? '正在比较图片…' :
        comparisonQueued ? '正在准备查找…' :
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

    function renderChips() {
      const items = [];
      function add(label, action) {
        const chip = button(`${label} ×`, 'asset-filter-chip');
        chip.addEventListener('click', action);
        items.push(chip);
      }
      if (similar) add(`相似图片 · ${similar.name}`, () => {
        similar = null; renderChips(); onChange();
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
            const palette = (row.palette?.length ? row.palette : [row.primaryColor]).map(hexColor).filter(Boolean);
            next.set(refKey(row), { ...row, colors: palette.map(colorChannels), shades: new Set(palette.map(shadeOf)) });
          }
        } catch { return; }
      }
      if (request !== recordRequest) return;
      const changed = next.size !== records.size || [...next].some(([id, value]) => {
        const old = records.get(id);
        return !old || old.revision !== value.revision || old.text !== value.text ||
          old.ocrStatus !== value.ocrStatus || old.primaryColor !== value.primaryColor;
      });
      records = next;
      failedRecords = failures;
      showState();
      if (changed) onChange({ refresh: true });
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
      if (dialog.open || untilStarted || job?.status === 'running') { scheduleAnalysis(); return; }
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
              !checkedImports.has(asset.id) && Date.parse(asset.importedAt) >= startedAt) {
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

    async function runComparison(current, references, session) {
      const isCurrent = () => dialog.open && dialogSession === session;
      if (!isCurrent()) return;
      comparing = true;
      showState();
      try {
        const results = await bridge.findSimilar(refFor(current), references);
        if (!isCurrent()) return;
        if (!Array.isArray(results)) throw new Error(results?.message || '暂时无法比较这些图片。');
        const ranks = new Map();
        ranks.set(current.id, 0);
        for (const record of results) {
          const id = refKey(record.reference || record);
          if (id !== current.id) ranks.set(id, ranks.size);
        }
        if (ranks.size === 1) { errors('当前范围内没有找到匹配的图片。'); return; }
        similar = { name: current.name, ranks };
        dialog.close();
        renderChips();
        onChange();
      } catch (error) {
        if (isCurrent()) errors(error.message);
      } finally {
        if (dialogSession === session) { comparing = false; showState(); }
      }
    }

    function startPendingComparison() {
      if (!comparisonQueued || !dialog.open || untilStarted || job?.status === 'running') return;
      comparisonQueued = false;
      const current = seed;
      const retryFailures = comparisonRetry;
      const session = dialogSession;
      const assets = usableAssets().filter(asset => canAnalyze(asset) || hasResult(asset, false));
      const candidates = assets.some(asset => asset.id === current.id) ? assets : [current, ...assets];
      if (candidates.length > 10_000 || candidates.length < 2) {
        errors(candidates.length < 2 ? '当前范围内没有其他可比较的图片。'
          : '当前范围超过 10,000 张，请进入较小的素材库或集合再查找。');
        showState();
        return;
      }
      const references = candidates.map(refFor);
      const missing = missingRecords(candidates, false, retryFailures);
      const compare = () => {
        if (hasResult(current, false)) return runComparison(current, references, session);
        if (dialog.open && dialogSession === session) {
          errors('参考图片暂无可用的分析结果。可以点击「重新查找」重试。');
          showState();
        }
      };
      if (missing.length) void analyze(false, { only: missing, complete: compare, retryFailures });
      else void compare();
    }

    function requestComparison(retryFailures = false) {
      if (!seed || !dialog.open) return;
      errors('');
      comparisonRetry = retryFailures;
      comparisonQueued = true;
      showState();
      startPendingComparison();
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
      finally { untilStarted = false; showState(); startPendingComparison(); }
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
      if (changed || pending || imported) await refresh(getAllAssets());
      if (imported && toggle.checked && next.status === 'completed') {
        const incoming = new Set(imported.map(cachedRecord).filter(Boolean));
        if (incoming.size && smart.hasSimilar(incoming, records.values())) {
          notify('新导入的图片中发现相似素材，可在「重复素材整理」中查看。');
        }
      }
      scheduleAnalysis();
      if (next.status === 'completed' && pending) await pending.complete(next);
      startPendingComparison();
    }

    async function open(asset = null, sourceColor = '') {
      const session = ++dialogSession;
      comparisonQueued = false;
      comparing = false;
      seed = asset;
      if (!dialog.open) dialog.showModal();
      errors('');
      copiedColor = '';
      hex.value = (hexColor(sourceColor) || hexColor(filter.color)).toUpperCase();
      selectColors(hex.value ? [] : filter.colors ?? [filter.color].filter(Boolean));
      colorMatch.select.value = filter.colorMatch || 'primary';
      tolerance.select.value = filter.tolerance || 'standard';
      ocrMode.select.value = filter.ocrMode || 'phrase';
      ocr.value = filter.ocr;
      for (const [key, control] of selectors) control.value = filter.facets?.[key] || '';
      showState();
      if (sourceColor) hex.focus();
      try {
        const latest = await bridge.visualStatus();
        if (!dialog.open || dialogSession !== session) return;
        if (latest?.ok === false) errors(latest.message);
        else if (latest) await consume(latest);
        await waitForRecords();
        if (seed && dialog.open && dialogSession === session) requestComparison();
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
      similar = null;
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
    retryComparison.addEventListener('click', () => requestComparison(true));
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
      openColor: color => open(null, color),
      describe(value) {
        const rule = normalizeFilters(value);
        return [['配色', colorLabel(rule)], ['图片文字', textLabel(rule)], ...Object.entries(rule.facets || {})].filter(([, label]) => label);
      },
      snapshot: () => ({ ...filter }),
      record: cachedRecord,
      clearsSimilarity: () => { if (similar) { similar = null; renderChips(); } },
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
