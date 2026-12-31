'use strict';

window.createJianCangBackgroundTasks = ({ bridge, getLibraries, openImport, openSuggestions, openCapture, manageLibraries }) => {
  const get = id => document.getElementById(id);
  const dialog = get('background-tasks-dialog');
  const entry = get('background-tasks-button');
  const libraryList = get('background-import-libraries');
  const defaultImport = get('background-open-import');
  const aiAction = get('background-open-ai');
  const feedback = get('background-task-feedback');
  const imports = new Map();
  const number = new Intl.NumberFormat('zh-CN');
  const described = (count, label) => count && `${number.format(count)} 项${label}`;
  let ai = {};
  let captures = {};
  let archive;

  function status(element, message, hasFailures = false) {
    if (element.textContent !== message) element.textContent = message;
    element.dataset.failures = String(hasFailures);
  }

  function tell(message = '') {
    feedback.hidden = !message;
    feedback.textContent = message;
  }

  function go(action) {
    dialog.close();
    action();
  }

  function button(label, action) {
    const result = document.createElement('button');
    result.type = 'button';
    result.className = 'outline-button';
    result.textContent = label;
    result.addEventListener('click', action);
    return result;
  }

  function createImportRow(library) {
    const row = document.createElement('li');
    const body = document.createElement('div');
    const name = document.createElement('strong');
    const detail = document.createElement('p');
    const actions = document.createElement('div');
    const record = { library, row, name, detail, revision: 0, summary: {} };
    const view = button('查看队列', () => go(() => {
      if (record.library.writable) openImport({ libraryId: record.library.id, showFailures: record.summary.failed > 0 });
      else manageLibraries();
    }));
    const retry = button('重试失败项', () => void retryImports(record));
    Object.assign(record, { view, retry });
    row.className = 'background-task-row';
    row.dataset.backgroundImportLibrary = library.id;
    name.className = 'background-task-library';
    detail.className = 'background-task-status';
    actions.className = 'background-task-actions';
    actions.append(view, retry);
    body.append(name, detail);
    row.append(body, actions);
    libraryList.append(row);
    return record;
  }

  function render() {
    let running = captures.running || 0;
    let waiting = ai.waiting || 0;
    let failed = (captures.failed || 0) + (ai.failed || 0) + (ai.applyFailed || 0);
    let hasImportRows = false;
    let unreadable = 0;
    let readPending = false;
    for (const record of imports.values()) {
      const { library, row, name, detail, summary, view, retry, paused } = record;
      running += summary.running || 0;
      waiting += summary.pending || 0;
      failed += summary.failed || 0;
      row.hidden = !(summary.running || summary.pending || summary.failed || paused);
      unreadable += record.unreadable ? 1 : 0;
      readPending ||= record.reading;
      if (row.hidden) continue;
      hasImportRows = true;
      if (name.textContent !== library.name) name.textContent = library.name;
      status(detail, [described(summary.running, '导入中'), described(summary.pending, '等待'), described(summary.failed, '失败'),
        paused && '已暂停', !library.writable && '素材库暂不可写'].filter(Boolean).join(' · '), summary.failed > 0);
      view.textContent = library.writable ? summary.failed ? '查看失败项' : '查看队列' : '检查素材库';
      view.setAttribute('aria-label', `${view.textContent} · ${library.name}`);
      retry.hidden = !library.writable || !summary.failed;
      retry.disabled = record.retrying === true || record.unreadable === true;
      retry.setAttribute('aria-label', `重试「${library.name}」的失败导入`);
    }
    libraryList.hidden = !hasImportRows;
    defaultImport.hidden = hasImportRows || ![...imports.values()].some(record => record.library.writable);
    const importStatus = get('background-import-status');
    importStatus.hidden = hasImportRows && !unreadable;
    status(importStatus, unreadable ? `${number.format(unreadable)} 个库的队列暂不可读。`
      : readPending ? '正在读取导入队列…' : '暂无待处理的导入。', unreadable > 0);

    running += (ai.running || 0) + (ai.applying ? 1 : 0);
    const needsReview = Number(ai.review || 0) + Number(ai.cancelled || 0);
    const aiFailure = ai.failed > 0 || ai.applyFailed > 0;
    const aiStatus = [described(ai.running, '生成中'), described(ai.waiting, '等待'), described(ai.failed, '生成失败'),
      described(ai.applyFailed, '应用失败'), described(ai.review, '待应用'), described(ai.cancelled, '已停止'),
      ai.paused && '已暂停', ai.applying && '正在应用', ai.checkpointFailed && '进度暂未保存'].filter(Boolean).join(' · ');
    status(get('background-ai-status'), aiStatus || '暂无待处理的建议。', aiFailure || ai.checkpointFailed);
    aiAction.hidden = !aiStatus;
    aiAction.textContent = aiFailure ? '查看失败项' : '查看建议';

    status(get('background-capture-status'), [described(captures.running, '保存中'),
      described(captures.failed, '近期失败')].filter(Boolean).join(' · ') || '暂无正在保存的采集。', captures.failed > 0);
    get('background-capture-retry').hidden = !captures.failed;

    if (archive?.running) running++;
    else if (archive?.error) failed++;
    else if (archive?.pending) waiting++;
    const summary = [described(running, '处理中'), described(waiting, '等待'), described(failed, '失败'),
      described(needsReview, '待查看')].filter(Boolean);
    const caption = ['后台任务', ...summary].join(' · ');
    status(entry, caption, failed > 0);
    window.jcInteractions?.task(entry,running || waiting,failed);
  }

  function setImportSummary(record, detail) {
    record.summary = detail.summary;
    record.paused = detail.paused;
    record.unreadable = false;
    record.reading = false;
  }

  async function readImport(record) {
    const id = record.library.id;
    const revision = ++record.revision;
    record.reading = true;
    const same = () => imports.get(id) === record && record.revision === revision;
    try {
      const detail = await bridge.importTasks(id, false);
      if (!detail?.ok || !detail.summary) throw new Error('导入队列暂不可读。');
      if (same()) setImportSummary(record, detail);
    } catch {
      if (same()) record.unreadable = true;
    } finally {
      if (same()) { record.reading = false; render(); }
    }
  }

  async function retryImports(record) {
    if (record.retrying || record.unreadable || !record.summary.failed || !record.library.writable) return;
    record.retrying = true;
    tell();
    render();
    try {
      const result = await bridge.retryFailedImports(record.library.id);
      if (!result?.ok) throw new Error(result?.message || '无法重试失败的导入。');
      tell(result.retried ? `已安排重试 ${number.format(result.retried)} 项失败导入。` : '当前没有待重试的导入。');
    } catch (error) {
      tell(error?.message || '无法重试失败的导入。');
    } finally {
      await readImport(record);
      record.retrying = false;
      render();
    }
  }

  function updateLibraries() {
    const libraries = getLibraries();
    const registered = new Set(libraries.map(library => library.id));
    for (const [id, record] of imports) {
      if (registered.has(id)) continue;
      record.row.remove();
      imports.delete(id);
    }
    for (const library of libraries) {
      const existing = imports.get(library.id);
      const record = existing ?? createImportRow(library);
      const changed = record.library.writable !== library.writable;
      record.library = library;
      imports.set(library.id, record);
      if (!existing || changed) void readImport(record);
    }
    render();
  }

  function updateSuggestions(summary) {
    ai = summary || {};
    render();
  }

  bridge.onImportChange?.((ids, detail) => {
    for (const id of ids) {
      const record = imports.get(id);
      if (!record) continue;
      if (ids.length === 1 && detail?.summary) {
        record.revision++;
        setImportSummary(record, detail);
        render();
      } else void readImport(record);
    }
  });
  bridge.onBrowserCaptureTasksChange?.(summary => { captures = summary || {}; render(); });
  window.jiancangTauriPlatform?.nasArchive?.onProgress?.(progress => {
    archive = progress;
    get('background-archive').hidden = !progress;
    if (progress) {
      const detail = progress.running && progress.total ? number.format(progress.done) + ' / ' + number.format(progress.total)
        : progress.error || described(progress.pending, '待重试') || described(progress.added, '新增');
      status(get('background-archive-status'), [progress.phase, detail].filter(Boolean).join(' · '), !!progress.error);
    }
    render();
  });
  entry.addEventListener('click', () => {
    if (dialog.open) return;
    tell();
    for (const record of imports.values()) if (record.unreadable && !record.reading) void readImport(record);
    render();
    dialog.showModal();
  });
  get('background-tasks-close').addEventListener('click', () => dialog.close());
  defaultImport.addEventListener('click', () => go(openImport));
  aiAction.addEventListener('click', () => go(() => openSuggestions({ showFailures: ai.failed > 0 || ai.applyFailed > 0 })));
  get('background-open-capture').addEventListener('click', () => go(openCapture));
  return { updateLibraries, updateSuggestions };
};
