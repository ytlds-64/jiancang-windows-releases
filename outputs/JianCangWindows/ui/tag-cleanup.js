'use strict';

(() => {
  // Never split a known family across requests. Keep nearby terms together
  // for the remaining vocabulary and send each label at most once.
  function batchesFor({ tags, groups, aiLimit }) {
    const records = new Map(tags.map(tag => [tag.name, tag]));
    const batches = [];
    let batch = [];
    const add = entries => {
      if (batch.length + entries.length > aiLimit) {
        if (batch.length > 1) batches.push(batch);
        batch = [];
      }
      batch.push(...entries);
    };
    for (const group of groups) {
      const entries = group.tags.map(name => records.get(name));
      for (const name of group.tags) records.delete(name);
      if (entries.length <= aiLimit) add(entries);
    }
    const compare = new Intl.Collator('zh-CN', { numeric: true }).compare;
    const other = [...records.values()].sort((a, b) => compare(a.name, b.name));
    // A final lone term has no possible match without splitting a known group.
    for (let i = 0; i < other.length;) {
      const remaining = other.length - i;
      const size = remaining === 3 ? 3 : Math.min(2, remaining);
      add(other.slice(i, i + size));
      i += size;
    }
    if (batch.length > 1) batches.push(batch);
    return batches;
  }

  if (typeof module !== 'undefined') { module.exports = { batchesFor }; return; }

  window.openTagCleanup = function ({ entry, bridge, writeTags, openAISettings, element, button, dialogHeader }) {
    const dialog = element('dialog', 'tag-cleanup');
    let writing = false;
    let requestId, review, profile, plan;
    let groups = [];
    let memory;
    const memoryTools = bridge.tagMemory && window.tagMemory;
    const remember = element('input');
    remember.type = 'checkbox';
    const rememberLabel = element('label', 'tag-remember');
    rememberLabel.append(remember, ' 记住本次合并的别名，用于搜索和下次整理');
    const skipped = new Set();
    const select = element('input');
    select.type = 'checkbox';
    const selectLabel = element('label', 'tag-cleanup-select-all');
    selectLabel.append(select, '全选合并建议');
    selectLabel.hidden = true;
    select.onchange = () => {
      skipped.clear();
      if (!select.checked) for (const group of groups) skipped.add(group);
      void preview();
    };
    const exit = () => { if (!writing) dialog.close(); };
    const { header, close } = dialogHeader(dialog, 'tag-cleanup-title', '标签整理', exit);
    const settings = button('AI 设置', 'outline-button', async () => {
      await openAISettings();
      document.querySelector('#asset-suggestion-settings[open]')?.addEventListener('close', scan, { once: true });
    });
    const rules = button('记忆与规则', 'outline-button', () => memoryTools.manage({entry,element,button,dialogHeader,refresh:scan}));
    if (memoryTools) header.insertBefore(rules, close);
    header.insertBefore(settings, close);
    const scope = element('strong');
    const note = element('div', 'tag-cleanup-note');
    const intro = element('section', 'tag-cleanup-intro');
    intro.append(scope, note);
    if (memoryTools) intro.append(rememberLabel);
    intro.append(selectLabel);
    const list = element('div', 'tag-cleanup-list');
    const status = element('div', 'tag-cleanup-status');
    status.setAttribute('role', 'status');
    const secondary = element('button', 'outline-button');
    const primary = element('button', 'primary-button');
    const footer = element('footer', 'tag-cleanup-footer');
    footer.append(status, secondary, primary);
    dialog.append(header, intro, list, footer);

    function actions(message, label, run, alt = '取消', other = exit) {
      status.textContent = message;
      primary.hidden = !label;
      primary.textContent = label || '';
      primary.onclick = run || null;
      secondary.hidden = !alt;
      secondary.textContent = alt;
      secondary.onclick = other;
      select.disabled = remember.disabled = rules.disabled = list.inert = settings.disabled = !label || writing;
      close.disabled = writing;
    }
    function fail(error) {
      if (!dialog.open) return;
      actions(error?.message || '无法整理标签，请重试。', '重新扫描', scan);
    }
    function check(result) {
      if (!result || result.ok === false) throw new Error(result?.message || '操作未完成，请重试。');
      return result;
    }
    function showGroups(editable) {
      const scroll = list.scrollTop;
      selectLabel.hidden = !editable || !groups.length;
      const chosen = groups.filter(group => !skipped.has(group)).length;
      select.checked = !!chosen && chosen === groups.length;
      select.indeterminate = !!chosen && !select.checked;
      list.replaceChildren();
      if (!groups.length) list.append(element('p', '', editable ? '没有发现需要合并的近义标签。' : '本地暂无匹配，可用 AI 识别更多近义词。'));
      const counts = new Map(review.tags.map(t => [t.name, t.count]));
      for (const group of groups.slice(0, 500)) {
        const row = element('div', 'tag-cleanup-row');
        const words = element('div', 'tag-cleanup-words');
        const names = group.tags.map(name => name + ' (' + counts.get(name) + ')');
        words.append(element('div', '', names.join('、')));
        const result = element('div', 'tag-cleanup-target', '→ ' + group.target);
        if (editable) {
          const choice = element('select');
          choice.setAttribute('aria-label', '保留词');
          for (const tag of group.tags) choice.add(new Option(tag, tag));
          choice.value = group.target;
          choice.onchange = () => { group.target = choice.value; group.source = 'manual'; void preview(); };
          const selection = element('label', 'tag-keep', '→ ' + group.target + ' ▾');
          selection.append(choice);
          result.replaceChildren(selection);
        }
        result.append(element('span', '', ({ai:'AI 选词',manual:'手动选择',memory:'已记忆'})[group.source] || '本地选词'));
        words.append(result);
        row.append(words);
        if (editable) {
          if (memoryTools && group.tags.length === 2) row.append(button('不再建议', 'outline-button tag-cleanup-exclude', async () => {
            const [left,right] = group.tags;
            try {
              actions('正在记录例外…');
              memory = await memoryTools.read(entry.id,{type:'change',excludedPairs:[{left,right,ignored:true}]});
              groups = groups.filter(item=>item!==group);
              await preview();
            } catch (error) { fail(error); }
          }));
          const skip = skipped.has(group);
          row.classList.toggle('is-skipped', skip);
          const check = element('input', 'tag-cleanup-skip');
          check.type = 'checkbox';
          check.checked = !skip;
          check.setAttribute('aria-label', '合并 ' + group.tags.join('、'));
          check.onchange = () => {
            if (check.checked) skipped.delete(group);
            else skipped.add(group);
            void preview();
          };
          row.prepend(check);
        }
        list.append(row);
      }
      list.scrollTop = scroll;
    }
    async function preview() {
      if (!dialog.open) return;
      showGroups(true);
      const selected = groups.filter(group => !skipped.has(group)).map(({ tags, target }) => ({ tags, target }));
      plan = null;
      if (!selected.length) {
        actions(groups.length ? '已跳过所有组。' : '素材库没有变化。', '完成', exit, '');
        return;
      }
      actions('正在核对受影响的素材…');
      try {
        const result = check(await writeTags(entry.id, { action: 'planTagMerges', groups: selected }));
        if (!dialog.open) return;
        plan = { groups: selected, revision: result.revision };
        actions(selected.length + ' 组 · 统一 ' + result.matched + ' 份素材 · 将修改 ' + result.count + ' 份素材', '确认合并', apply);
      } catch (error) { fail(error); }
    }
    async function save(command, working) {
      writing = true;
      actions(working, '', null, '');
      try { return check(await writeTags(entry.id, command)); }
      finally { writing = false; close.disabled = false; }
    }
    async function apply() {
      if (!plan || writing) return;
      try {
        const result = await save({ action: 'mergeTags', ...plan }, '正在合并…');
        const restore = [];
        let warning = '';
        if (remember.checked && memory && !rememberLabel.hidden) {
          const aliases = plan.groups.flatMap(group => group.tags.filter(t=>t!==group.target).map(from=>({from,to:group.target})));
          try {
            for (let i=0; i<aliases.length; i+=256) {
              const part = aliases.slice(i,i+256);
              const applied = await memoryTools.read(entry.id,{type:'change',aliases:part});
              restore.push(...part.map(({from})=>memory.aliases.find(item=>item.from===from) || {from,to:''}));
              memory = applied;
            }
          } catch { warning = ' 部分别名未保存，请检查记忆与规则。'; }
        }
        plan = null;
        selectLabel.hidden = settings.hidden = rules.hidden = rememberLabel.hidden = true;
        list.querySelectorAll('.tag-keep').forEach(label => label.replaceWith(label.firstChild));
        list.querySelectorAll('.tag-cleanup-skip, .tag-cleanup-exclude, .is-skipped').forEach(node => node.remove());
        const undo = async () => {
          try {
            await save({ action: 'undo', revision: result.undoRevision }, '正在撤销…');
            let memoryError = '';
            try {
              for (let i=0;i<restore.length;i+=256) await memoryTools.read(entry.id,{type:'change',aliases:restore.slice(i,i+256)});
            } catch { memoryError = ' 请检查未还原的别名。'; }
            list.replaceChildren();
            note.textContent = '本次合并前的标签已还原。';
            actions('已撤销本次合并。'+memoryError, '完成', exit, '');
          } catch (error) { actions(error.message, '完成', exit, '重试撤销', undo); }
        };
        actions((result.pending > 0 ? '标签变更已加入同步队列。' : '已统一 ' + result.matched + ' 份素材，减少 ' + result.merged + ' 个标签。') + warning, '完成', exit,
          result.undoRevision ? '撤销本次合并' : '', undo);
      } catch (error) { plan = null; fail(error); }
    }
    function local(message = '') {
      note.textContent = message + '按使用频次和写法自动选词，括号内为素材份数。' +
        (groups.length > 500 ? '每次处理前 500 组。' : '');
      groups = groups.slice(0, 500);
      return preview();
    }
    function cancelAI() {
      const id = requestId;
      requestId = null;
      if (id) void bridge.cancelTagReview(id).catch(() => {});
    }
    async function analyse(batches) {
      const { provider, endpoint, model } = profile;
      const chosen = new Map();
      try {
        for (const [i, tags] of batches.entries()) {
          const id = requestId = crypto.randomUUID();
          actions('AI 正在选词 ' + (i + 1) + ' / ' + batches.length, '', null, '改用本地', () => { cancelAI(); local(); });
          const result = check(await bridge.reviewTagsAI({ tags, profile: { provider, endpoint, model }, confirmed: true, requestId: id }));
          if (id !== requestId || !dialog.open) return;
          for (const group of result) {
            for (const name of group.tags) chosen.set(name, group);
          }
        }
      } catch {
        if (requestId && dialog.open) local('AI 暂不可用，已自动切换到本地。');
        return;
      } finally { requestId = null; }
      const seen = new Set();
      groups = groups.map(group => {
        const match = chosen.get(group.tags[0]);
        if (match) seen.add(match);
        return match ?? group;
      });
      const extra = [...new Set(chosen.values())].filter(group => !seen.has(group));
      groups.push(...extra);
      if (memoryTools) groups = memoryTools.suggestions(groups,memory);
      note.textContent = 'AI 已完成分析，未给出结果的组沿用本地选词。括号内为素材份数。' +
        (groups.length > 500 ? '每次处理前 500 组。' : '');
      groups = groups.slice(0, 500);
      await preview();
    }
    async function scan() {
      plan = null;
      skipped.clear();
      selectLabel.hidden = true;
      list.replaceChildren();
      scope.textContent = entry.name;
      note.textContent = '扫描整个素材库，跳过回收站。';
      actions('正在统计标签…');
      try {
        [review, profile, memory] = await Promise.all([bridge.reviewTags(entry.id), bridge.suggestionSettings().catch(() => null),
          memoryTools ? memoryTools.read(entry.id) : null]);
        if (!dialog.open) return;
        check(review);
        groups = memoryTools ? memoryTools.suggestions(review.groups,memory) : review.groups;
        rememberLabel.hidden = Boolean(memory?.warning);
        scope.textContent = entry.name + ' · 全库 ' + review.tags.length + ' 个标签 · 不含回收站' + (memory?.warning || '');
        const batches = profile?.configured ? batchesFor(review) : [];
        if (!batches.length) return local();
        showGroups(false);
        note.textContent = '开始后将分 ' + batches.length + ' 批把标签名称发送至 ' + profile.label + '（' + profile.model +
          '），由 AI 选词。不会发送素材或备注。';
        actions('本地找到 ' + review.groups.length + ' 组，AI 可补充识别。', 'AI 自动整理', () => analyse(batches),
          '仅用本地', () => local());
      } catch (error) { fail(error); }
    }
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
    dialog.addEventListener('close', () => { cancelAI(); dialog.remove(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    void scan();
  };
})();
