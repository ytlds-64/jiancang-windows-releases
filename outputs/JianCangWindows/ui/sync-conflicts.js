'use strict';

(() => {
  const counts = new Intl.NumberFormat('zh-CN');
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
  const platforms = new Map([['windows', 'Windows 端'], ['iphone', 'iPhone 端'], ['ipad', 'iPad 端'], ['mac', 'Mac 端']]);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, click) {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  }

  function fieldName(conflict) {
    if (conflict.field.startsWith('tag:')) return `标签 · ${conflict.fieldLabel}`;
    if (conflict.field.startsWith('member:')) return `所属集合 · ${conflict.fieldLabel}`;
    return conflict.fieldLabel;
  }

  function dateValue(value) {
    const time = new Date(value * 1000);
    return Number.isFinite(time.valueOf()) ? date.format(time) : '日期不可用';
  }

  function valueText(conflict, candidate) {
    const { field } = conflict;
    const { value } = candidate;
    if (field === 'life') return value ? '保留' : '永久删除';
    if (field === 'deletedAt') return value === null ? '保留在素材库' : `已移至回收站 · ${dateValue(value)}`;
    if (field === 'createdAt') return dateValue(value);
    if (field === 'parentID') {
      const parent = candidate.displayValue ?? '顶层集合';
      return candidate.sourceEntityName ? `${candidate.sourceEntityName} → ${parent}` : parent;
    }
    if (field === 'favorite') return value ? '已收藏' : '未收藏';
    if (field === 'rating') return value === 0 ? '未评分' : `${value} 星`;
    if (field === 'colorHex') return '#' + value;
    if (typeof value === 'boolean') return value ? '添加' : '移除';
    return value === null || value === '' ? '空' : value + (candidate.valueTruncated ? '…' : '');
  }

  function candidateCard(conflict, candidate, canChoose, choose) {
    const row = element('label', 'sync-candidate');
    if (canChoose) {
      const option = element('input');
      option.type = 'radio';
      option.name = 'sync-conflict-choice';
      option.value = candidate.choiceId;
      option.addEventListener('change', () => choose(candidate.choiceId));
      row.append(option);
    }
    const body = element('span', 'sync-candidate-body');
    const value = element('span', 'sync-candidate-value', valueText(conflict, candidate));
    if (conflict.field === 'colorHex' && /^[0-9a-f]{6}$/i.test(candidate.value)) {
      const color = element('span', 'sync-candidate-color');
      color.style.backgroundColor = '#' + candidate.value;
      value.prepend(color);
    }
    if (candidate.choiceId === 'merge-notes') {
      body.append(element('strong', '', '合并备注'), value, element('span', 'sync-candidate-origin', '相同版本只保留一份，段落间留空行'));
      row.append(body);
      return row;
    }
    const platform = platforms.get(candidate.device?.platform);
    const source = platform
      ? [...new Set([platform, candidate.device.model, candidate.device.name].filter(Boolean))].join(' · ')
      : `未登记设备 · ${candidate.deviceId.slice(-8)}`;
    const origin = element('span', 'sync-candidate-origin', source);
    const record = element('span', 'sync-candidate-origin',
      [platform && `设备 ${candidate.deviceId.slice(-8)}`, `记录 ${counts.format(candidate.counter)}`].filter(Boolean).join(' · '));
    record.title = `设备 ${candidate.deviceId}\n操作 ${candidate.operationId}`;
    body.append(value, origin, record);
    if (candidate.valueTruncated) body.append(element('span', 'sync-candidate-origin', '仅展示部分内容'));
    row.append(body);
    return row;
  }

  window.createJianCangSyncConflicts = function createJianCangSyncConflicts({ bridge, notify }) {
    const dialog = element('dialog', 'sync-conflicts-dialog');
    const header = element('header', 'dialog-head');
    const title = element('h2', '', '同步冲突');
    title.id = 'sync-conflicts-title';
    dialog.setAttribute('aria-labelledby', title.id);
    const close = button('×', 'icon-button sync-conflicts-close', () => dialog.close());
    close.setAttribute('aria-label', '关闭同步冲突');
    header.append(title, close);
    const overview = element('div', 'sync-conflicts-overview');
    const summary = element('p', 'sync-conflicts-summary');
    summary.setAttribute('role', 'status');
    const refresh = button('刷新', 'outline-button', () => void load());
    const tools = element('div', 'sync-conflicts-tools');
    const selectAllLabel = element('label', 'sync-conflicts-select-all', '全选可保留当前值的冲突');
    const selectAll = element('input');
    selectAll.type = 'checkbox';
    selectAllLabel.prepend(selectAll);
    const clear = button('取消选择', 'outline-button', () => {
      choices.clear();
      updateControls();
    });
    const undo = button('撤回上次合并…', 'outline-button', () => {
      if (working || !view?.mergedNotesUndo?.items?.length) return;
      reviewing = !reviewing;
      render();
      if (reviewing) detail.querySelector('h3')?.focus({preventScroll:true});
    });
    const history = button('批次历史', 'outline-button', () => {
      if (working) return;
      historyItem = historyItem ? null : view?.fieldHistory?.[0];
      render();
      if (historyItem) detail.querySelector('select')?.focus({preventScroll:true});
    });
    tools.append(selectAllLabel, clear, history, undo, refresh);
    overview.append(summary, tools);
    const layout = element('div', 'sync-conflicts-layout');
    const list = element('nav', 'sync-conflicts-list');
    list.setAttribute('aria-label', '冲突记录');
    const detail = element('section', 'sync-conflicts-detail');
    layout.append(list, detail);
    const footer = element('footer', 'sync-conflicts-footer');
    const message = element('p', 'sync-conflicts-message');
    message.setAttribute('role', 'status');
    const apply = button('处理所选冲突', 'primary-button', () => {
      if (reviewing || historyItem) void restoreMergedNotes();
      else void resolve();
    });
    footer.append(message, apply);
    dialog.append(header, overview, layout, footer);
    document.body.append(dialog);

    let entry;
    let view;
    let active;
    const choices = new Map();
    const outcomes = new Map();
    const rows = new Map();
    let guidance = '';
    let working = false;
    let reviewing = false, historyItem = null;
    let request = 0;

    function setWorking(value) {
      working = value;
      refresh.disabled = value;
      dialog.setAttribute('aria-busy', String(value));
      updateControls();
    }

    function canEdit(conflict) {
      const status = outcomes.get(conflict.signature)?.status;
      return entry.writable && conflict.resolvable && status !== 'pending' && status !== 'resolved';
    }

    function currentChoice(conflict) {
      if (!canEdit(conflict) || conflict.moveToRoot || conflict.acknowledgeDeletion) return;
      if (conflict.candidates.some(candidate => candidate.choiceId === conflict.winnerId && candidate.selectable)) {
        return conflict.winnerId;
      }
    }

    function updateControls() {
      const conflicts = view?.conflicts ?? [];
      const defaults = conflicts.filter(conflict => currentChoice(conflict));
      const selectedDefaults = defaults.filter(conflict => choices.has(conflict.signature)).length;
      const hasActions = conflicts.some(canEdit);
      history.hidden = reviewing || !entry?.writable || !view?.fieldHistory?.length || !bridge.resolveSyncConflict;
      history.disabled = working;
      history.textContent = historyItem ? '返回冲突列表' : '批次历史';
      undo.hidden = !!historyItem || !entry?.writable || !view?.mergedNotesUndo?.items?.length || !bridge.resolveSyncConflict;
      undo.disabled = working;
      undo.textContent = reviewing ? '返回冲突列表' : '撤回上次合并…';
      if (historyItem) {
        selectAllLabel.hidden = clear.hidden = true;
        apply.hidden = false;
        apply.disabled = working || !historyItem.available;
        apply.textContent = '确认撤回这批变更';
        const picker = detail.querySelector('select');
        if (picker) picker.disabled = working;
        return;
      }
      if (reviewing) {
        selectAllLabel.hidden = clear.hidden = true;
        apply.hidden = false;
        apply.disabled = working;
        apply.textContent = '确认撤回合并';
        return;
      }
      selectAllLabel.hidden = !defaults.length;
      selectAll.disabled = working;
      selectAll.checked = defaults.length > 0 && selectedDefaults === defaults.length;
      selectAll.indeterminate = selectedDefaults > 0 && !selectAll.checked;
      clear.hidden = !hasActions;
      clear.disabled = working || !choices.size;
      apply.hidden = !hasActions;
      apply.disabled = working || !choices.size;
      apply.textContent = choices.size ? `处理所选（${counts.format(choices.size)}）` : '处理所选冲突';
      for (const [conflict, row] of rows) {
        const { checkbox, item, status } = row;
        const outcome = outcomes.get(conflict.signature);
        const chosen = choices.get(conflict.signature);
        checkbox.checked = choices.has(conflict.signature);
        checkbox.disabled = working || !canEdit(conflict) || !(checkbox.checked || currentChoice(conflict));
        item.disabled = working;
        const candidate = conflict.candidates.find(option => option.choiceId === chosen);
        status.textContent = outcome?.status === 'pending' ? '等待写入'
          : outcome?.status === 'resolved' ? '已处理'
            : outcome?.status === 'failed' ? '提交失败'
              : chosen === 'merge-notes' ? '合并备注' : checkbox.checked ? candidate
                ? chosen === conflict.winnerId ? '保留当前值' : `采用 · ${valueText(conflict, candidate)}`
                : conflict.moveToRoot ? '移至顶层' : '确认已查看' : '';
        status.hidden = !status.textContent;
      }
      for (const option of detail.querySelectorAll('input, button')) {
        option.disabled = working;
        if (option.type === 'radio') option.checked = option.value === choices.get(active?.signature);
      }
    }

    selectAll.addEventListener('change', () => {
      for (const conflict of view?.conflicts ?? []) {
        const current = currentChoice(conflict);
        if (!current) continue;
        if (!selectAll.checked) choices.delete(conflict.signature);
        else if (!choices.has(conflict.signature)) choices.set(conflict.signature, current);
      }
      updateControls();
    });

    function render() {
      layout.classList.toggle('review-undo', reviewing || !!historyItem);
      if (historyItem) {
        const batch = historyItem;
        summary.textContent = (entry.name || '见藏同步库') + ' · 本机 ' + (batch.device || '').slice(0,8);
        const picker = element('select','sync-history-picker');
        picker.setAttribute('aria-label','选择本机变更批次');
        for (const row of view.fieldHistory) {
          const fields = [...new Set(row.items.map(item=>item.label.split(' · ')[0]))];
          const option = element('option','',new Date(row.time).toLocaleString() + ' · ' +
            (row.merged ? '合并备注' : fields.join('、')) + ' · ' + row.items.length + ' 项' + (row.available ? '' : ' · 有冲突'));
          option.value = row.id;
          picker.append(option);
        }
        picker.value = batch.id;
        picker.addEventListener('change', () => {
          if (working) return;
          historyItem = view.fieldHistory.find(item=>item.id === picker.value);
          render();
          detail.querySelector('select')?.focus({preventScroll:true});
        });
        detail.replaceChildren(picker, element('p','sync-conflicts-note', batch.available ?
          '仅撤回列出的标签、集合归属或备注。将新增同步记录，保留其他修改。' :
          '此批次已有后续编辑、冲突或失效的集合。以下为当时的变更记录，整批保留不动。'));
        for (const item of batch.items) {
          const compare = element('div','sync-conflict-comparison');
          const text = value => value === true ? '有' : value === false ? '无' : value || '（空）';
          for (const [label,value] of [['变更后',item.current], [batch.available ? '撤回后' : '变更前',item.before]]) {
            const column = element('div','sync-conflict-column');
            column.append(element('h4','',label), element('div','sync-candidate-value',text(value)));
            compare.append(column);
          }
          detail.append(element('h4','sync-undo-name',item.name+' · '+item.label),compare);
        }
        detail.scrollTop = 0;
        updateControls();
        return;
      }
      if (reviewing) {
        const items = view.mergedNotesUndo.items;
        summary.textContent = (entry.name || '见藏同步库') + ' · ' + counts.format(items.length) + ' 份备注';
        const title = element('h3', '', '撤回本机上次合并的备注');
        title.tabIndex = -1;
        detail.replaceChildren(title, element('p','sync-conflicts-note',
          '将把这些备注恢复为合并前的显示值并同步到其他设备。保留历史记录，其他字段不变。'));
        for (const item of items) {
          const compare = element('div', 'sync-conflict-comparison');
          for (const [label, text] of [['当前',item.current],['撤回后',item.before]]) {
            const column = element('div', 'sync-conflict-column');
            column.append(element('h4', '', label), element('div','sync-candidate-value',text));
            compare.append(column);
          }
          detail.append(element('h4','sync-undo-name',item.name),compare);
        }
        detail.scrollTop = 0;
        updateControls();
        return;
      }
      const conflicts = view?.conflicts ?? [];
      const focused = list.contains(document.activeElement);
      if (view) summary.textContent = `${entry.name || '见藏同步库'} · ${counts.format(view.total)} 条冲突`;
      rows.clear();
      const entries = conflicts.map(conflict => {
        const row = element('div', 'sync-conflicts-list-row');
        const checkbox = element('input');
        checkbox.type = 'checkbox';
        checkbox.title = '勾选后默认保留当前值，可在右侧改选版本。';
        checkbox.setAttribute('aria-label', `选择 ${conflict.entityName} · ${fieldName(conflict)}`);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) choices.set(conflict.signature, currentChoice(conflict));
          else choices.delete(conflict.signature);
          updateControls();
        });
        row.append(checkbox);
        const item = button('', 'sync-conflicts-record', () => {
          if (working) return;
          active = conflict;
          render();
        });
        if (conflict === active) item.setAttribute('aria-current', 'true');
        item.title = `${fieldName(conflict)} · ${conflict.entityName}`;
        item.append(element('strong', '', fieldName(conflict)), element('span', '', conflict.entityName));
        const status = element('span', 'sync-conflicts-record-status');
        item.append(status);
        row.append(item);
        rows.set(conflict, { checkbox, item, status });
        return row;
      });
      list.replaceChildren(...entries);
      if (focused) list.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
      layout.classList.toggle('has-conflicts', conflicts.length > 0);
      detail.replaceChildren();
      if (!active) {
        if (view) detail.append(element('p', 'sync-conflicts-empty', view.logIncomplete
          ? '已读到的记录中暂无冲突，等待其他同步记录取回。' : '这份素材库没有待处理的同步冲突。'));
        updateControls();
        return;
      }
      detail.scrollTop = 0;
      const current = active.candidates.find(candidate => candidate.choiceId === active.winnerId);
      const compare = element('div', 'sync-conflict-comparison');
      const currentColumn = element('div', 'sync-conflict-column');
      const alternatives = element('div', 'sync-conflict-column');
      const choose = id => {
        if (working) return;
        choices.set(active.signature, id);
        updateControls();
      };
      const allow = candidate => canEdit(active) && candidate.selectable;
      const cycle = active.reason === 'collection-cycle';
      currentColumn.append(element('h4', '', cycle ? '当前显示' : active.displayedParent ? '当前记录' : '当前值'));
      if (cycle) currentColumn.append(element('div', 'sync-candidate', '顶层集合'));
      else currentColumn.append(candidateCard(active, current, allow(current), choose));
      alternatives.append(element('h4', '', cycle ? '冲突中的层级记录' : '其他版本'));
      for (const candidate of active.candidates) {
        if (cycle || candidate !== current) alternatives.append(candidateCard(active, candidate, allow(candidate), choose));
      }
      if (active.candidateCount > active.candidates.length) alternatives.append(element('p', 'sync-candidate-origin',
        `显示 ${active.candidates.length} 条记录，共 ${active.candidateCount} 条。`));
      compare.append(currentColumn, alternatives);
      const subject = element('p', 'sync-conflicts-subject', `${active.kind === 'collection' ? '集合' : '素材'} · ${active.entityName}`);
      detail.append(element('h3', '', fieldName(active)), subject);
      if (cycle) detail.append(element('p', 'sync-conflicts-note',
        active.moveToRoot && entry.writable ? '集合层级形成循环。将此集合移至顶层可解除循环，并将新层级同步到其他设备。'
          : '集合层级形成循环，当前将其中一项暂时显示在顶层。'));
      else if (active.acknowledgeDeletion) detail.append(element('p', 'sync-conflicts-note',
        '永久移除已生效。确认后仅在这台电脑上隐藏这条冲突记录。'));
      else if (active.displayedParent) detail.append(element('p', 'sync-conflicts-note',
        `当前集合显示在「${active.displayedParent}」。`));
      else if (entry.writable && !view.logIncomplete && !active.resolvable) detail.append(element('p', 'sync-conflicts-note',
        '可查看这条记录，请在 iPhone 或 iPad 处理。'));
      if (canEdit(active) && (active.moveToRoot || active.acknowledgeDeletion)) {
        const queue = button(active.moveToRoot ? '将移至顶层加入本批' : '将确认已查看加入本批', 'outline-button sync-conflicts-special', () => choose(null));
        detail.append(queue);
      }
      const outcome = outcomes.get(active.signature);
      if (outcome?.message) detail.append(element('p', 'sync-conflicts-note', outcome.message));
      detail.append(compare);
      updateControls();
    }

    async function load({ afterWrite = false } = {}) {
      const ownRequest = ++request;
      const previous = active;
      setWorking(true);
      if (!afterWrite) message.textContent = '';
      if (!view) summary.textContent = '正在读取同步冲突…';
      try {
        const result = await bridge.listSyncConflicts(entry.id);
        if (ownRequest !== request || !dialog.open) return;
        if (result?.ok === false || !Array.isArray(result?.conflicts)) throw new Error(result?.message || '无法读取同步冲突。');
        for (const conflict of result.conflicts) {
          if (conflict.field === 'note' && conflict.mergedNote && conflict.resolvable) {
            conflict.candidates.push({ choiceId: 'merge-notes', value: conflict.mergedNote, selectable: true });
          }
        }
        reviewing = false; historyItem = null;
        view = result;
        active = view.conflicts.find(conflict => conflict.signature === previous?.signature) ?? view.conflicts[0];
        const available = new Map(view.conflicts.map(conflict => [conflict.signature, conflict]));
        for (const [signature, choice] of choices) {
          const conflict = available.get(signature);
          if (!conflict || !canEdit(conflict) || (choice
            ? !conflict.candidates.some(candidate => candidate.choiceId === choice && candidate.selectable)
            : !conflict.moveToRoot && !conflict.acknowledgeDeletion)) choices.delete(signature);
        }
        for (const signature of outcomes.keys()) {
          if (!available.has(signature)) outcomes.delete(signature);
        }
        const readOnly = view.logIncomplete ? '等待 iCloud 取回完整的记录，取回后点击刷新。'
          : view.format < 6 ? '在 iPhone 或 iPad 升级同步库后，可在 Windows 处理冲突。'
            : !entry.writable ? '可查看冲突。在同步状态中开启 Windows 写入，即可选择保留的值。' : '';
        guidance = [readOnly, view.truncated ? `当前显示前 ${view.conflicts.length} 条冲突。` : ''].filter(Boolean).join(' ');
        if (!afterWrite) message.textContent = guidance;
        render();
      } catch (error) {
        if (ownRequest === request) {
          if (!view) summary.textContent = '同步冲突读取失败';
          const errorText = error.message || '暂时无法读取同步冲突，请刷新重试。';
          message.textContent = afterWrite ? `${message.textContent} 刷新失败：${errorText}` : errorText;
        }
      } finally { if (ownRequest === request) setWorking(false); }
    }

    async function restoreMergedNotes() {
      const batchId = historyItem?.id ?? view?.mergedNotesUndo?.id;
      if (working || (!reviewing && !historyItem?.available) || !batchId || !entry.writable) return;
      close.disabled = true;
      setWorking(true);
      try {
        const result = await bridge.resolveSyncConflict(entry.id, {action:historyItem ? 'undoFieldBatch' : 'undoMergedNotes',batchId});
        if (!result?.ok) throw new Error(result?.message || '撤回失败，请刷新后重试。');
        message.textContent = historyItem ? '已撤回 ' + counts.format(result.count) + ' 份素材的变更，等待其他设备同步。' : '已恢复 ' + counts.format(result.count) + ' 份备注，等待其他设备同步。';
        notify?.(message.textContent);
      } catch (error) {
        message.textContent = error.message || '无法撤回合并，请刷新后重试。';
      } finally {
        // A retried or failed command must never reuse its old preview.
        reviewing = false; historyItem = null;
        view.mergedNotesUndo = null;
        render();
        await load({afterWrite:true});
        close.disabled = false;
        setWorking(false);
      }
    }

    async function resolve() {
      if (working || !choices.size) return;
      const commands = view.conflicts.filter(conflict => choices.has(conflict.signature))
        .map(({ kind, entityId, field, signature, moveToRoot, acknowledgeDeletion }) => ({
          action: 'resolveConflict', kind, entityId, field, signature,
          choiceId: choices.get(signature) ?? undefined, moveToRoot, acknowledgeDeletion,
        }));
      setWorking(true);
      message.textContent = `正在处理 ${counts.format(commands.length)} 条冲突…`;
      close.disabled = true;
      try {
        const result = await bridge.resolveSyncConflicts(entry.id, commands);
        if (!Array.isArray(result?.results)) throw new Error(result?.message || '暂时无法提交所选值。');
        let handled = 0;
        let pending = 0;
        let failed = 0;
        let failure;
        for (const outcome of result.results) {
          outcomes.set(outcome.signature, outcome);
          if (outcome.status === 'resolved') handled++;
          else if (outcome.status === 'pending') pending++;
          else {
            failed++;
            failure ??= outcome.message;
            continue;
          }
          choices.delete(outcome.signature);
        }
        const status = [handled && `已处理 ${counts.format(handled)} 条`,
          pending && `${counts.format(pending)} 条等待写入`, failed && `${counts.format(failed)} 条失败`].filter(Boolean);
        const explanation = failure || (pending ? '选择已保存到本机，可在同步状态中重试提交。' : '');
        message.textContent = status.join(' · ') + (explanation ? `。 ${explanation}` : '。');
        if (handled && !pending && !failed) notify?.(`已处理 ${counts.format(handled)} 条同步冲突。`);
        render();
        await load({ afterWrite: true });
      } catch (error) {
        message.textContent = error.message || '暂时无法提交所选值，请刷新后重新选择。';
        render();
      } finally {
        close.disabled = false;
        setWorking(false);
      }
    }

    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (close.disabled) event.preventDefault(); });
    dialog.addEventListener('close', () => { request++; });
    return {
      open(nextEntry) {
        if (!nextEntry?.id || close.disabled) return;
        entry = nextEntry;
        reviewing = false; historyItem = null;
        view = active = undefined;
        choices.clear();
        outcomes.clear();
        guidance = '';
        render();
        if (!dialog.open) dialog.showModal();
        void load();
      },
    };
  };
})();
