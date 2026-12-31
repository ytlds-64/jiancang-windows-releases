'use strict';

(() => {
  // The plan belongs to this device. Selecting or refreshing a library never starts it.
  const api = window.jiancangTauriPlatform?.nasArchive;
  if (!api) return;

  const el = name => document.getElementById('nas-archive-' + name);
  const dialog = el('dialog');
  const confirm = el('confirm');
  const enabled = el('enabled');
  const release = el('release');
  const metadata = el('metadata');
  const run = el('run');
  const progress = el('progress');
  const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
  const count = new Intl.NumberFormat('zh-CN');
  let plan, timer, actionError, statusError, route;
  let busy = false;
  let cancelling = false;
  let request = 0;

  function apply(state) {
    plan = state;
    if (!plan.running) cancelling = false;
    const { sourceId, targetId, source, target } = plan;
    const detail = { sourceId, targetId, source, target };
    if (!route || Object.keys(detail).some(key => detail[key] !== route[key])) {
      route = detail;
      window.dispatchEvent(new CustomEvent('jiancang-nas-archive-plan', { detail }));
    }
  }

  function line(name, message) {
    const node = el(name);
    if (node.textContent !== (message || '')) node.textContent = message || '';
    node.hidden = !message;
  }

  function render() {
    const p = plan || {};
    const ready = p.source && p.target;
    const locked = busy || !plan || !!statusError || p.running;
    for (const end of ['source', 'target']) {
      el(end).disabled = locked || p.enabled || (end === 'target' && !p.source);
      el(end).textContent = p[end] ? '更改…' : '选择…';
    }
    line('source-path', p.source || '选择 iCloud 云盘里的见藏同步库');
    line('target-path', p.target || '选择空文件夹或已有的见藏同步库');
    line('guide', !p.target ? '选中空文件夹会立即新建见藏同步库。'
      : '其他设备可用「添加见藏同步库」加入。' + (p.enabled ? '换目录前请先关闭自动归档。' : ''));
    enabled.checked = !!p.enabled;
    enabled.disabled = locked || (!p.enabled && !ready);
    metadata.checked = !!p.syncMetadata;
    metadata.disabled = locked || (!p.syncMetadata && !ready);
    line('source-title', p.syncMetadata ? 'iCloud 源库 · 可写入素材信息' : 'iCloud 源库 · 只读');
    release.checked = !!p.release;
    release.disabled = locked || (!p.release && !ready);

    const retry = p.pending > 0 || p.error;
    run.disabled = busy || (!statusError && (cancelling || !ready && !p.running));
    run.className = p.running && !statusError ? 'outline-button' : 'primary-button';
    run.textContent = statusError ? '重新读取' : cancelling ? '正在停止…' : p.running ? '停止本次'
      : retry && ready ? '重试归档' : '立即归档';

    const showProgress = p.running && p.total > 0 && !statusError;
    progress.hidden = !showProgress;
    if (showProgress) {
      progress.max = p.total;
      progress.value = p.done;
    }
    const phase = p.running ? p.phase || '正在归档' : p.lastRun ? p.phase || '上次归档' : '';
    const suffix = showProgress ? ' · ' + count.format(p.done) + ' / ' + count.format(p.total)
      : !p.running && p.lastRun ? ' · ' + time.format(p.lastRun) : '';
    const idle = !plan ? '正在读取归档设置…' : !ready ? '请选择源库和归档库' : '准备就绪';
    line('status', statusError ? '无法读取归档状态' : (phase + suffix || idle));
    const stats = [['added', '新增'], ['skipped', '跳过'], ['pending', '待重试'], ['released', '已释放'], ['retained', '保留本机副本']];
    line('counts', !statusError && (p.running || p.lastRun)
      ? stats.filter(([key]) => p[key] || key === 'added').map(([key, label]) => label + ' ' + count.format(p[key] || 0)).join(' · ') : '');
    const transfers = [];
    if (p.metadataToSource) transfers.push('写入 iCloud ' + count.format(p.metadataToSource) + ' 项');
    if (p.metadataToTarget) transfers.push('写入 NAS ' + count.format(p.metadataToTarget) + ' 项');
    if (p.conflicts) transfers.push(count.format(p.conflicts) + ' 处冲突，已保留双方内容。请在两库中改为相同的值。');
    line('sync', !statusError && p.syncMetadata && (p.running || p.lastRun) ? transfers.join(' · ') : '');
    line('detail', !statusError && p.message !== p.error ? p.message : '');
    line('error', statusError || actionError || p.error);
  }

  // Native scheduling continues when the dialog is closed. Only poll while visible.
  function schedule() {
    clearTimeout(timer);
    if (dialog.open && !confirm.open && !busy && !statusError && (plan?.enabled || plan?.running)) {
      timer = setTimeout(read, plan.running ? 700 : 5000);
    }
  }

  async function read() {
    const id = ++request;
    try {
      const state = await api.status();
      if (id !== request) return;
      apply(state);
      statusError = '';
    } catch (error) {
      if (id !== request) return;
      statusError = error.message || '读取失败，请重试。';
    }
    render();
    schedule();
  }

  async function act(action, question, notice, label) {
    if (busy || confirm.open) return;
    clearTimeout(timer);
    ++request; // An older status read must not undo a confirmed change.
    if (question) {
      el('question').textContent = question;
      el('notice').textContent = notice;
      el('accept').textContent = label;
      confirm.returnValue = '';
      confirm.showModal();
      await new Promise(resolve => confirm.addEventListener('close', resolve, { once: true }));
      if (confirm.returnValue !== 'yes' || !dialog.open) {
        schedule();
        return;
      }
    }
    busy = true;
    actionError = '';
    render();
    try {
      const next = await action();
      if (!next.cancelled) {
        cancelling = action === api.cancel && next.running;
        apply(next);
      }
    } catch (error) {
      actionError = error.message || '操作未完成，请重试。';
      // A scheduled run may have started while awaiting confirmation.
      await read();
    } finally {
      busy = false;
      render();
      schedule();
    }
  }

  function destination() {
    return '从 ' + plan.source + '\n归档到 ' + plan.target + '\n\n' +
      (plan.syncMetadata ? '同时双向同步已有素材的信息。首次运行只记录两边的现状。\n' : '') +
      (plan.release ? '仅对本次新增、校验通过且确认已同步的 iCloud 原件请求释放本机副本。' : '保留本机 iCloud 副本。');
  }

  el('source').onclick = () => act(api.source);
  el('target').onclick = () => act(api.target, '选择 NAS 归档库？',
    '请选择 NAS 上独立的见藏同步库，或专用的空文件夹。选中空文件夹后，见藏会立即在里面新建同步库。', '选择文件夹…');
  enabled.onchange = () => {
    enabled.checked = plan.enabled;
    if (plan.enabled) return act(() => api.configure({ enabled: false }));
    return act(() => api.configure({ enabled: true }), '开启自动归档？',
      destination() + '\n立即归档一次，之后在见藏运行时每 5 分钟检查一次。', '开启并归档');
  };
  metadata.onchange = () => {
    metadata.checked = !!plan.syncMetadata;
    if (plan.syncMetadata) return act(() => api.configure({ syncMetadata: false }));
    const firstRun = plan.enabled ? '开启后会立即运行。' : '开启后请先点「立即归档」。';
    return act(() => api.configure({ syncMetadata: true }), '允许将 NAS 的修改写回 iCloud？',
      plan.source + '\n↔ ' + plan.target + '\n\n' +
      firstRun + '首次运行只记录两边的素材信息，已有差异不覆盖。此后每次归档时，同一原件的名称、标签、备注、收藏、评分和来源网址会双向更新。' +
      '\n两边同时修改同一项时保留各自内容。原件和删除操作不会回传。建议只在一台电脑开启。', '开启双向同步');
  };
  release.onchange = () => {
    release.checked = plan.release;
    if (plan.release) return act(() => api.configure({ release: false }));
    return act(() => api.configure({ release: true }), '允许释放本机副本？',
      '仅处理本次成功归档的新增原件。NAS 写入校验通过且确认 iCloud 已同步后，才请求释放本机副本。已归档的文件和后来重新下载的副本保持不变。云端原件保留，再次打开时可能需要联网下载。', '允许释放');
  };
  run.onclick = () => {
    if (statusError) return read();
    if (plan.running) return act(api.cancel, '停止本次归档？',
      '已归档的素材会保留。' + (plan.enabled ? '自动归档仍会按计划运行，停止后可关闭自动归档。' : ''), '停止本次');
    return act(api.run, '立即归档到 NAS？', destination(), run.textContent);
  };
  el('back').onclick = () => confirm.close();
  el('accept').onclick = () => confirm.close('yes');
  el('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    ++request;
    clearTimeout(timer);
  });
  for (const opener of [el('button'), document.getElementById('connect-nas-archive'), document.getElementById('background-open-archive')]) {
    opener.hidden = false;
    opener.onclick = () => {
      opener.closest('dialog')?.close();
      dialog.showModal();
      if (busy) return;
      plan = null;
      statusError = actionError = '';
      render();
      void read();
    };
  }
})();
