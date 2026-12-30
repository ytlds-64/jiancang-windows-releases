'use strict';

(() => {
  const fields = new Map([
    ['all', '全部字段'], ['name', '名称'], ['tags', '标签'], ['note', '备注'], ['source', '来源网址'],
    ['site', '来源网站'], ['ocr', '图片文字'], ['pdf', 'PDF 正文'], ['picture', '只看画面'], ['text', '只看文字'],
  ]);
  const storageKey = 'jiancang.asset-search.v1';
  const maxRecent = 12;
  const normalize = value => (value || '').normalize('NFKC').toLocaleLowerCase('zh-CN');
  const canonicalQuery = value => normalize(value).trim().replace(/\s+/gu, ' ');
  const validField = field => fields.has(field) ? field : 'all';
  const cleanQuery = value => typeof value === 'string' ? value.trim().slice(0, 512) : '';

  function sourceSite(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      return parsed.hostname.replace(/^www\./, '').replace(/\.$/, '');
    } catch { return ''; }
  }

  function siteQuery(value) {
    const query = cleanQuery(value);
    if (!query) return '';
    return sourceSite(/^https?:\/\//i.test(query) ? query : `https://${query}`);
  }

  function searchTerms(query) {
    const tokens = /(?:^|\s)(-?)(?:"([^"]*)(?:"(?=\s|$)|$)|“([^”]*)(?:”(?=\s|$)|$)|(\S+))/gu;
    return Array.from(canonicalQuery(query).matchAll(tokens), ([, operator, phrase, chinesePhrase, word]) => ({
      text: (phrase ?? chinesePhrase ?? word).trim(),
      excluded: operator === '-', ...(word === undefined ? { literal: true } : {}),
    })).filter(term => term.text);
  }

  function readRecent() {
    try {
      const values = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(values)) return values.slice(0, maxRecent)
        .map(value => ({ query: cleanQuery(value?.query), field: validField(value?.field) })).filter(value => value.query);
    } catch { /* Searches can still be recalled for this session. */ }
    return [];
  }

  function searchableText(asset, field, recognizedText) {
    // Separate fields and tags so a phrase stays within one value.
    switch (field) {
      case 'name': return asset.name;
      case 'note': return asset.note;
      case 'source': return asset.sourceURL;
      case 'ocr': return recognizedText(asset);
      case 'pdf': return '';
      default: return '';
    }
  }

  window.jiancangSearchField = validField;
  window.jiancangSourceSite = sourceSite;
  window.createJianCangAssetSearch = ({ input, shell, onChange, recognizedText, visualRecord, pdfMatch }) => {
    const trigger = shell.querySelector('#search-options-button');
    const triggerLabel = shell.querySelector('#search-field-label');
    const panel = shell.querySelector('#search-options');
    const fieldList = panel.querySelector('.search-fields');
    if (fieldList?.append) {
      for (const key of ['picture','text']) {
        if (fieldList.querySelector('[data-search-field="'+key+'"]')) continue;
        const option=document.createElement('button');
        option.type='button';
        option.dataset.searchField=key;
        option.textContent=fields.get(key);
        option.title=key==='picture' ? '按本机颜色和画面分析记录查找' : '只按文字、标签、已识别文字和 PDF 正文查找';
        fieldList.append(option);
      }
    }
    const scopes = Array.from(panel.querySelectorAll('[data-search-field]'));
    const recentList = panel.querySelector('#recent-searches');
    const recentEmpty = panel.querySelector('#recent-searches-empty');
    const clearRecent = panel.querySelector('#clear-recent-searches');
    const confirmation = panel.querySelector('#confirm-clear-searches');
    const cancelClear = panel.querySelector('#cancel-clear-searches');
    const confirmClear = panel.querySelector('#accept-clear-searches');
    const clear = shell.querySelector('#clear-search');
    const key = shell.querySelector('#search-key');
    let recent = readRecent();
    let field = 'all';
    let composing = false;
    let timer;
    const normalizedAssets = new WeakMap();
    const visualMatches = new WeakMap();
    function pictureMatcher(term) {
      const direct = !term.literal && window.jianCangCuration?.directMatcher?.(term.text, true);
      return (asset, record) => {
        if (!record || !['image','video'].includes(asset.kind) && asset.extension !== 'livp') return false;
        if (direct?.(asset, record)) return true;
        if (!record.title && !record.topic && !record.reason && !record.tags?.length) return false;
        const values=[record.title,record.topic,record.reason,...(record.tags || [])];
        return values.some(value=>typeof value==='string' && normalize(value).includes(term.text));
      };
    }
    function visualHit(asset, text, term, test) {
      if (!test) return false;
      const record = visualRecord?.(asset);
      if(test.captionOnly && !record?.title && !record?.topic && !record?.reason && !record?.tags?.length) return false;
      let cached = visualMatches.get(asset);
      // Visual records are replaced when their local analysis changes.
      // Text includes aliases, OCR, notes and tags that can change in place.
      if (!cached || cached.record !== record || cached.text !== text || cached.kind !== asset.kind) {
        cached = { record, text, kind:asset.kind, hits:new Map() };
        visualMatches.set(asset, cached);
      }
      if (!cached.hits.has(term)) {
        if (cached.hits.size >= 8) cached.hits.clear();
        cached.hits.set(term, test(asset, record));
      }
      return cached.hits.get(term);
    }
    const native = window.createJianCangSearchIndex?.(window.jiancangTauriPlatform?.searchIndex,
      asset => normalizedText(asset, 'all'));
    // Only build excerpts for mounted cards. Search and match offsets use
    // the same normalized string, never indices into a different original.
    // All mounted rows share the same parser and visual matchers. Never
    // cache the evidence itself here, as notes or OCR can arrive mid-search.
    let excerptQuery, excerptToken, excerptPicture, excerptDirect;
    function excerpt(asset) {
      if (excerptQuery !== input.value) {
        excerptQuery = input.value;
        excerptToken = searchTerms(excerptQuery).find(t => !t.excluded);
        excerptPicture = excerptToken && pictureMatcher(excerptToken);
        excerptDirect = excerptToken && !excerptToken.literal &&
          window.jianCangCuration?.directMatcher?.(excerptToken.text);
      }
      const token = excerptToken;
      const term = token?.text;
      if (!term) return null;
      const picture = (field==='all' || field==='picture') && excerptPicture(asset,visualRecord?.(asset));
      const rows = [['name', asset.name], ['tags', ...(asset.tags ?? []), window.tagMemory?.searchText(asset, asset.sourceLibraryId)],
        ['note', asset.note], ['source', asset.sourceURL], ['site', sourceSite(asset.sourceURL)],
        ['extension', asset.extension], ['library', asset.sourceName], ['ocr', recognizedText(asset)]];
      for (const [key, ...values] of rows) {
        if (field !== 'all' && field !== 'text' && key !== field) continue;
        for (const value of values) {
          const text = normalize(value);
          const i = text.indexOf(term);
          if (i < 0) continue;
          const prefix = Array.from(text.slice(Math.max(0, i - 12), i)).slice(-5).join('');
          return { label: (picture ? '画面 + ' : '') + (fields.get(key) || (key === 'library' ? '素材库' : '类型')),
            before: (i > prefix.length ? '…' : '') + prefix, hit: term,
            after: Array.from(text.slice(i + term.length, i + term.length + 80)).slice(0, 34).join('') };
        }
      }
      if (picture || field === 'all' && excerptDirect?.(asset, visualRecord?.(asset))) {
        return { label: '画面', before: '', hit: term, after: '' };
      }
      const pdf = pdfMatch?.(asset);
      return (field === 'pdf' || field === 'all' || field === 'text') && pdf?.hits?.has(term)
        ? { label: pdf.page ? 'PDF 第 ' + pdf.page + ' 页' : 'PDF 正文', before: '', hit: term, after: '' } : null;
    }

    function normalizedText(asset, scope) {
      let cached = normalizedAssets.get(asset);
      if (scope === 'all' || scope === 'tags') {
        // Alias memory and OCR may finish loading without a catalog change.
        const aliases = window.tagMemory?.searchText(asset, asset.sourceLibraryId) ?? '';
        const ocr = scope === 'all' ? recognizedText(asset) : '';
        if (cached?.scope !== scope || cached.aliases !== aliases || cached.ocr !== ocr ||
            cached.name !== asset.name || cached.note !== asset.note || cached.url !== asset.sourceURL ||
            cached.extension !== asset.extension || cached.library !== asset.sourceName ||
            cached.tags.length !== asset.tags.length || cached.tags.some((tag, i) => tag !== asset.tags[i])) {
          const source = scope === 'tags' ? [...asset.tags, aliases].filter(Boolean).join('\0')
            : [asset.name, asset.note, ...asset.tags, aliases, asset.extension, asset.sourceName, asset.sourceURL, ocr].join('\0');
          cached = { scope, aliases, ocr, name: asset.name, note: asset.note, url: asset.sourceURL,
            extension: asset.extension, library: asset.sourceName, tags: asset.tags.slice(), text: canonicalQuery(source) };
          normalizedAssets.set(asset, cached);
        }
      } else {
        const source = searchableText(asset, scope, recognizedText);
        if (cached?.scope !== scope || cached.source !== source) {
          cached = { scope, source, text: canonicalQuery(source) };
          normalizedAssets.set(asset, cached);
        }
      }
      return cached.text;
    }

    function prefetch() {
      if (native && field === 'all') native.prepare(searchTerms(input.value));
    }
    input.addEventListener('focus', prefetch);

    function close() { if (panel.matches(':popover-open')) panel.hidePopover(); }
    function position() {
      const { left, bottom, width } = shell.getBoundingClientRect();
      const panelWidth = Math.min(Math.max(300, width), 400, Math.max(0, innerWidth - 16));
      const y = bottom + 6;
      panel.style.width = `${panelWidth}px`;
      panel.style.left = `${Math.max(8, Math.min(left, innerWidth - panelWidth - 8))}px`;
      panel.style.top = `${y}px`;
      panel.style.maxHeight = `${Math.max(0, innerHeight - y - 8)}px`;
    }

    function update() {
      const label = fields.get(field);
      triggerLabel.textContent = label;
      triggerLabel.hidden = field === 'all';
      trigger.setAttribute('aria-label', `搜索范围（${label}）和最近搜索`);
      trigger.title = recent.length ? '↓ 搜索范围 · ↑ 最近搜索' : '↓ 搜索范围';
      trigger.dataset.scoped = String(field !== 'all');
      input.placeholder = field === 'all' ? '搜索素材或拖入参考图' : `搜索${label}`;
      for (const button of scopes) button.setAttribute('aria-pressed', String(button.dataset.searchField === field));
      clear.hidden = input.value.length === 0;
      key.hidden = !clear.hidden;
    }

    function restore(query, nextField = 'all') {
      clearTimeout(timer);
      input.value = typeof query === 'string' ? query.slice(0, 512) : '';
      field = validField(nextField);
      update();
    }

    function persistRecent() {
      try { localStorage.setItem(storageKey, JSON.stringify(recent)); }
      catch { /* Keep the recent searches in memory. */ }
    }

    function rememberQuery() {
      const query = cleanQuery(input.value);
      if (!query) return;
      const value = canonicalQuery(query);
      recent = [{ query, field }, ...recent.filter(item => item.field !== field || canonicalQuery(item.query) !== value)]
        .slice(0, maxRecent);
      persistRecent();
      renderRecent();
      update();
    }

    function renderRecent() {
      clearRecent.hidden = !recent.length;
      recentEmpty.hidden = recent.length > 0;
      recentList.replaceChildren(...recent.map(item => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'recent-search-option';
        button.title = item.query;
        const query = document.createElement('span');
        query.textContent = item.query;
        const scope = document.createElement('small');
        scope.textContent = fields.get(item.field);
        button.append(query, scope);
        button.addEventListener('click', () => {
          restore(item.query, item.field);
          rememberQuery();
          close();
          onChange();
          input.focus();
        });
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'recent-search-remove';
        remove.setAttribute('aria-label', '移除搜索记录 ' + item.query);
        remove.title = '移除这条记录（Delete）';
        remove.textContent = '×';
        remove.addEventListener('click', () => {
          const index = recent.indexOf(item);
          if (index < 0) return;
          recent.splice(index, 1);
          confirmation.hidden = true;
          persistRecent();
          const positions = new Map();
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
              positions.set(next, next.getBoundingClientRect().top);
            }
          }
          row.remove();
          clearRecent.hidden = !recent.length;
          recentEmpty.hidden = !!recent.length;
          update();
          for (const [item, oldTop] of positions) {
            for (const effect of item.getAnimations()) if (effect.id === 'recent-shift') effect.cancel();
            const dy = oldTop - item.getBoundingClientRect().top;
            if (dy) item.animate([{translate:'0 '+dy+'px'},{translate:'0 0'}],
              {id:'recent-shift',duration:165,easing:'cubic-bezier(.2,.75,.24,1)'});
          }
          const rows = recentList.querySelectorAll('.recent-search-option');
          if (rows.length) rows[Math.min(index, rows.length - 1)].focus({preventScroll:true});
          else { close(); input.focus(); }
        });
        row.append(button, remove);
        return row;
      }));
    }

    for (const button of scopes) button.addEventListener('click', () => {
      restore(input.value, button.dataset.searchField);
      close();
      onChange();
      input.focus();
    });
    panel.addEventListener('beforetoggle', event => {
      const opening = event.newState === 'open';
      trigger.setAttribute('aria-expanded', String(opening));
      if (opening) position();
      else confirmation.hidden = true;
    });
    window.addEventListener('resize', () => { if (panel.matches(':popover-open')) position(); });
    clearRecent.addEventListener('click', () => {
      confirmation.hidden = false;
      cancelClear.focus();
    });
    cancelClear.addEventListener('click', () => {
      confirmation.hidden = true;
      clearRecent.focus();
    });
    confirmClear.addEventListener('click', () => {
      recent = [];
      persistRecent();
      confirmation.hidden = true;
      renderRecent();
      update();
      trigger.focus();
    });

    // Navigate in the existing popover. Leaving the list never commits a
    // different search, even if the pointer crossed several items.
    panel.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === 'Escape' && confirmation.hidden) {
        event.preventDefault();
        close();
        input.focus();
        return;
      }
      const current = event.target.closest('.recent-search-option, .recent-search-remove');
      if (!current || !confirmation.hidden) return;
      if (event.key === 'Delete') {
        event.preventDefault();
        if (!event.repeat) current.parentElement.querySelector('.recent-search-remove').click();
        return;
      }
      if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const rows = [...recentList.querySelectorAll('.recent-search-option')];
      const index = rows.indexOf(current.parentElement.querySelector('.recent-search-option'));
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
        (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[next].focus();
    });

    function changed() {
      update();
      clearTimeout(timer);
      prefetch();
      timer = setTimeout(onChange, 65);
    }

    input.addEventListener('compositionstart', () => { composing = true; clearTimeout(timer); });
    input.addEventListener('compositionend', () => { composing = false; changed(); });
    input.addEventListener('input', event => { if (!composing && !event.isComposing) changed(); });
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp' && recent.length && !event.altKey && !event.metaKey &&
          !event.ctrlKey && !event.shiftKey && !event.isComposing && !composing && event.keyCode !== 229) {
        event.preventDefault();
        if (!panel.matches(':popover-open')) panel.showPopover();
        recentList.querySelector('.recent-search-option')?.focus();
        return;
      }
      if (event.key === 'ArrowDown' && !event.isComposing && !composing && event.keyCode !== 229) {
        event.preventDefault();
        if (!panel.matches(':popover-open')) panel.showPopover();
        panel.querySelector('button:not(:disabled)')?.focus();
        return;
      }
      if (event.key !== 'Enter' || event.repeat || event.isComposing || composing || event.keyCode === 229) return;
      event.preventDefault();
      clearTimeout(timer);
      rememberQuery();
      close();
      onChange();
    });
    clear.addEventListener('click', () => {
      restore('', field);
      onChange();
      input.focus();
    });
    renderRecent();
    update();

    return {
      setAssets(assets, changes, projection) {
        native?.setAssets(assets,changes,projection);
        if (assets && input.value) prefetch();
      },
      excerpt,
      get field() { return field; },
      get isOpen() { return panel.matches(':popover-open'); },
      fieldLabel: value => fields.get(validField(value)),
      restore,
      close,
      pdfTerms() { return field === 'all' || field === 'text' || field === 'pdf' ? searchTerms(input.value) : null; },
      matcher() {
        if (field === 'site') {
          if (!cleanQuery(input.value)) return null;
          const hostname = siteQuery(input.value);
          return asset => Boolean(hostname && sourceSite(asset.sourceURL) === hostname);
        }
        const terms = searchTerms(input.value);
        if (!terms.length) return null;
        if(field === 'picture'){
          const tests = terms.map(pictureMatcher);
          return asset => {
            const record = visualRecord?.(asset);
            return !!record && terms.every((term,i)=>tests[i](asset,record)!==term.excluded);
          };
        }
        const scope = field==='text' ? 'all' : field;
        const criteria = terms.map(term => {
          if(field!=='all' || term.literal)return false;
          const direct=window.jianCangCuration?.directMatcher?.(term.text);
          const picture=pictureMatcher(term);
          if(!direct){picture.captionOnly=true;return picture;}
          return (asset, record) => direct(asset,record) || picture(asset,record);
        });
        const indexed = scope === 'all' && native?.prepare(terms);
        const mayInclude = criteria.some((test, i) => test && !terms[i].excluded);
        const mayExclude = criteria.some((test, i) => test && terms[i].excluded);
        return asset => {
          const pdf = scope === 'pdf' || scope === 'all' ? pdfMatch?.(asset) : undefined;
          if (scope === 'pdf' && !pdf?.hasText) return false;
          const text = normalizedText(asset, scope);
          if (indexed && !pdf?.hits?.size) {
            const hit = indexed(asset, text);
            // A visual hit can rescue a positive text miss or veto a negative
            // one. Only short-circuit where no extra evidence can change it.
            if (hit === true && !mayExclude || hit === false && !mayInclude) return hit;
          }
          return terms.every((term, i) => (text.includes(term.text) || pdf?.hits.has(term.text) === true ||
            visualHit(asset, text, term.text, criteria[i])) !== term.excluded);
        };
      },
    };
  };
})();
