'use strict';

window.createOfflineProjects = ({ bridge, element, button, formatBytes }) => {
  const dialog = element('dialog', 'storage-dialog');
  dialog.id = 'offline-projects-dialog';
  dialog.setAttribute('aria-label', '项目离线');
  const head = element('div', 'dialog-head');
  const close = button('×', 'icon-button', () => dialog.close());
  close.setAttribute('aria-label', '关闭');
  head.append(element('h2', '', '项目离线'), close);

  const body = element('div', 'storage-body');
  const note = element('p', 'storage-detail', '保留项目会同时下载子集合中的原件，恢复联网后自动继续。取消保留不会删除文件，释放闲置副本仅撤销见藏添加的离线标记。');
  const search = element('input', '');
  search.type = 'search';
  search.placeholder = '搜索集合、选片清单或灵感板';
  search.setAttribute('aria-label', search.placeholder);
  const info = element('p', 'storage-notice');
  info.setAttribute('role', 'status');
  const totals = element('p', 'storage-detail');
  const failures = element('details');
  const heading = element('summary', 'storage-error');
  const reasons = element('ul', 'storage-library-list');
  const retryFailed = button('重试全部失败项', 'outline-button', () => request('retry-failed'));
  failures.append(heading, reasons, retryFailed);
  const filter = element('label', 'storage-detail');
  const pending = element('input');
  pending.type = 'checkbox';
  filter.append(pending, ' 仅看待补齐或异常项目');
  const actions = element('div', 'storage-library-heading');
  const refresh = button('重新检查', 'outline-button', () => request('refresh'));
  const release = button('释放闲置副本', 'outline-button', () => request('release'));
  actions.append(refresh, release);
  const list = element('ul', 'storage-library-list');
  body.append(note, actions, info, totals, failures, search, filter, list);
  dialog.append(head, body);
  document.body.append(dialog);
  let state, timer, generation = 0, requesting = false;

  function localBoards() {
    try {
      const data = JSON.parse(localStorage.getItem('jiancang.project-boards.v1') || '{}');
      return (data.boards || []).filter(board => !board.shared).slice(0, 24).map(({ name, id, entries }) => ({
        name, id, entries: entries.slice(0, 80).map(({ registrationId, libraryId, id }) => ({ registrationId, libraryId, id })),
      }));
    } catch { return []; }
  }

  function stats(item) {
    const parts = [];
    if (item.pending) parts.push('待补齐 ' + item.pending + ' 项，约 ' + formatBytes(item.needed));
    if (item.cloud) parts.push('云端占位 ' + item.cloud + ' 项');
    if (item.previewOnly) parts.push('仅缩略图 ' + item.previewOnly + ' 项');
    if (item.missing) parts.push('待同步引用 ' + item.missing + ' 项');
    if (item.failed) parts.push('核对失败 ' + item.failed + ' 项');
    return parts;
  }

  function render() {
    if (!state) return;
    refresh.disabled = state.busy;
    release.disabled = state.busy || !state.copies;
    info.textContent = [state.progress, state.issue].filter(Boolean).join(' · ') ||
      '已设置 ' + state.rows.filter(item => item.active).length + ' 个离线项目';
    const retained = state.retained;
    totals.hidden = !retained || !state.rows.some(item => item.active);
    if (!totals.hidden) {
      totals.textContent = ['原件去重后已核对 ' + retained.ready + ' / ' + retained.total + ' 项',
        formatBytes(retained.bytes), ...stats(retained)].join(' · ');
    }
    const issues = state.issues || [];
    failures.hidden = !issues.length;
    if (issues.length) {
      const count = retained?.failed || issues.length;
      heading.textContent = '失败详情 · ' + count + ' 项' + (count > issues.length ? '（显示前 ' + issues.length + ' 项）' : '');
      retryFailed.hidden = count < 2 || !issues.some(issue => issue.key);
      retryFailed.disabled = state.busy || requesting;
      const focus = document.activeElement?.dataset?.retry;
      reasons.replaceChildren(...issues.map(({ title, name, reason, key, cloud, bytes }) => {
        const row = element('li', 'storage-library-row');
        const label = element('div', 'storage-library-label');
        const filename = element('strong', '', name || title);
        filename.title = name || title;
        const details = [title, cloud && '云端占位', bytes && formatBytes(bytes), reason].filter(Boolean);
        label.append(filename, element('p', 'storage-detail', details.join(' · ')));
        row.append(label);
        if (key) {
          const retry = button('重试', 'outline-button', () => request('retry', key));
          retry.dataset.retry = key;
          retry.disabled = state.busy || requesting;
          retry.setAttribute('aria-label', '仅重试 ' + (name || title));
          row.append(retry);
        }
        return row;
      }));
      if (focus) [...reasons.querySelectorAll('button')].find(item => item.dataset.retry === focus)?.focus({ preventScroll: true });
    }
    const query = search.value.trim().toLowerCase();
    const rows = state.rows.filter(item => (item.active || item.total || item.missing) &&
      (!pending.checked || item.pending || item.failed || item.missing || (item.active && item.ready < item.total)) &&
      [item.title, item.category, item.library].join(' ').toLowerCase().includes(query));
    rows.sort((a, b) => Number(b.active) - Number(a.active) || a.category.localeCompare(b.category, 'zh-CN'));
    const focused = document.activeElement?.dataset?.project;
    list.replaceChildren(...rows.map(item => {
      const row = element('li', 'storage-library-row');
      const label = element('div', 'storage-library-label');
      const heading = element('strong', '', item.title);
      heading.title = item.title;
      const count = item.active ? '已核对 ' + item.ready + ' / ' + item.total + ' 项' : item.total + ' 项';
      const parts = [item.library, item.category, count, formatBytes(item.bytes), ...stats(item)].filter(Boolean);
      label.append(heading, element('p', 'storage-detail', parts.join(' · ')));
      const toggle = button(item.active ? '取消保留' : '保留离线', 'outline-button', () => request('toggle', item.key));
      toggle.dataset.project = item.key;
      toggle.disabled = !item.active && !item.total;
      toggle.setAttribute('aria-label', toggle.textContent + ' ' + item.title);
      row.append(label, toggle);
      return row;
    }));
    if (!rows.length && !state.busy) list.append(element('li', 'storage-detail', '没有符合条件的项目。'));
    if (focused) [...list.querySelectorAll('button')].find(item => item.dataset.project === focused)?.focus({ preventScroll: true });
  }

  async function request(action, key) {
    if (requesting) return;
    requesting = true;
    clearTimeout(timer);
    if (action === 'retry' || action === 'retry-failed') {
      retryFailed.disabled = true;
      for (const retry of reasons.querySelectorAll('button')) retry.disabled = true;
      info.textContent = action === 'retry' ? '正在重试所选原件…' : '正在重试失败的原件…';
    }
    const current = ++generation;
    try {
      const response = await bridge.offlineProjects(action, action === 'status' ? {} : { key, boards: localBoards() });
      if (current !== generation || !dialog.open) return;
      requesting = false;
      if (!response?.ok) throw new Error(response?.message || '无法读取离线项目。');
      state = response;
      render();
      if (state.busy) timer = setTimeout(() => request('status'), 750);
    } catch (error) {
      if (current === generation) {
        requesting = false;
        render();
        info.textContent = error.message || '项目暂不可用，请稍后重试。';
        if (state?.busy) timer = setTimeout(() => request('status'), 2500);
      }
    }
  }

  search.addEventListener('input', render);
  pending.addEventListener('change', render);
  dialog.addEventListener('close', () => { if (!dialog.open) { generation++; requesting = false; clearTimeout(timer); } });
  const tick = () => {
    if (dialog.open) {
      if (!state?.busy) request('refresh');
    } else {
      void bridge.offlineProjects('tick', { boards: localBoards() }).catch(() => {});
    }
  };
  let nextTick;
  function scheduleTick(delay) {
    clearTimeout(nextTick);
    nextTick = setTimeout(() => {
      tick();
      scheduleTick(60000);
    }, delay);
  }
  window.addEventListener('online', () => scheduleTick(2000));
  scheduleTick(3500);
  return { open() { search.value = ''; pending.checked = false; dialog.showModal(); request('refresh'); } };
};
