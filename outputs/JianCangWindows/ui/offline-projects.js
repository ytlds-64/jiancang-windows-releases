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
  const note = element('p', 'storage-detail', '见藏运行时自动补齐新增原件，集合包含子集合。取消后保留现有文件，释放只撤销见藏添加的离线标记，空间由 Windows 按需回收。');
  const search = element('input', '');
  search.type = 'search';
  search.placeholder = '搜索集合、选片清单或灵感板';
  search.setAttribute('aria-label', search.placeholder);
  const info = element('p', 'storage-notice');
  info.setAttribute('role', 'status');
  const actions = element('div', 'storage-library-heading');
  const refresh = button('重新检查', 'outline-button', () => request('refresh'));
  const release = button('释放闲置副本', 'outline-button', () => request('release'));
  actions.append(refresh, release);
  const list = element('ul', 'storage-library-list');
  body.append(note, actions, search, info, list);
  dialog.append(head, body);
  document.body.append(dialog);
  let state, timer, generation = 0;

  function localBoards() {
    try {
      const data = JSON.parse(localStorage.getItem('jiancang.project-boards.v1') || '{}');
      return (data.boards || []).filter(board => !board.shared).slice(0, 24).map(({ name, id, entries }) => ({
        name, id, entries: entries.slice(0, 80).map(({ registrationId, libraryId, id }) => ({ registrationId, libraryId, id })),
      }));
    } catch { return []; }
  }

  function render() {
    if (!state) return;
    refresh.disabled = state.busy;
    release.disabled = state.busy || !state.copies;
    info.textContent = [state.progress, state.issue].filter(Boolean).join(' · ') ||
      '已设置 ' + state.rows.filter(item => item.active).length + ' 个离线项目';
    const query = search.value.trim().toLowerCase();
    const rows = state.rows.filter(item => (item.active || item.total || item.missing) &&
      [item.title, item.category, item.library].join(' ').toLowerCase().includes(query));
    rows.sort((a, b) => Number(b.active) - Number(a.active) || a.category.localeCompare(b.category, 'zh-CN'));
    const focused = document.activeElement?.dataset?.project;
    list.replaceChildren(...rows.map(item => {
      const row = element('li', 'storage-library-row');
      const label = element('div', 'storage-library-label');
      const heading = element('strong', '', item.title);
      heading.title = item.title;
      let stats = [item.library, item.category, item.total + ' 项', formatBytes(item.bytes)].filter(Boolean);
      if (item.needed) stats.push('预计下载 ' + formatBytes(item.needed));
      if (item.active) stats.push('已核对 ' + item.ready + ' 项');
      if (item.missing || item.failed) stats.push((item.missing + item.failed) + ' 项待同步');
      label.append(heading, element('p', 'storage-detail', stats.join(' · ')));
      const toggle = button(item.active ? '取消保留' : '保留离线', 'outline-button', () => request('toggle', item.key));
      toggle.dataset.project = item.key;
      toggle.disabled = !item.active && !item.total;
      toggle.setAttribute('aria-label', toggle.textContent + ' ' + item.title);
      row.append(label, toggle);
      return row;
    }));
    if (!rows.length && !state.busy) list.append(element('li', 'storage-detail', '没有找到可保留的同步项目。'));
    if (focused) [...list.querySelectorAll('button')].find(item => item.dataset.project === focused)?.focus({ preventScroll: true });
  }

  async function request(action, key) {
    clearTimeout(timer);
    const current = ++generation;
    try {
      const response = await bridge.offlineProjects(action, action === 'status' ? {} : { key, boards: localBoards() });
      if (current !== generation || !dialog.open) return;
      if (!response?.ok) throw new Error(response?.message || '无法读取离线项目。');
      state = response;
      render();
      if (state.busy) timer = setTimeout(() => request('status'), 750);
    } catch (error) {
      if (current === generation) info.textContent = error.message || '项目暂不可用，请稍后重试。';
    }
  }

  search.addEventListener('input', render);
  dialog.addEventListener('close', () => { generation++; clearTimeout(timer); });
  const tick = () => {
    if (dialog.open) {
      if (!state?.busy) request('refresh');
    } else {
      void bridge.offlineProjects('tick', { boards: localBoards() }).catch(() => {});
    }
  };
  setTimeout(tick, 3500);
  setInterval(tick, 60000);
  return { open() { search.value = ''; dialog.showModal(); request('refresh'); } };
};
