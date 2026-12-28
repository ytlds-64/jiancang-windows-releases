'use strict';

const runningVersion = document.getElementById('running-version');
if (runningVersion) runningVersion.textContent = '运行版本 ' + chrome.runtime.getManifest().version;
const connect = document.getElementById('connect');
const forget = document.getElementById('forget');
const checkConnection = document.getElementById('check-connection');
const status = document.getElementById('status');
const last = document.getElementById('last');
const dragButton = document.getElementById('auto-drag');
const dragStatus = document.getElementById('auto-drag-status');
const sound = document.getElementById('capture-sound');
const soundStatus = document.getElementById('capture-sound-status');
const outboxStatus = document.getElementById('outbox-status');
const outboxList = document.getElementById('outbox-list');
const retryOutbox = document.getElementById('retry-outbox');
const resumeOutbox = document.getElementById('resume-outbox');
const outboxFeedback = document.getElementById('outbox-feedback');
const targetForm = document.getElementById('change-target');
const targetTitle = document.getElementById('change-target-title');
const libraries = document.getElementById('target-library');
const collections = document.getElementById('target-collection');
const cancelTarget = document.getElementById('cancel-target');
const submitTarget = document.getElementById('submit-target');
const historyStatus = document.getElementById('history-status');
const historyList = document.getElementById('history-list');
const kindLabel = { image: '图片', page: '网页', link: '链接' };
const dates = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
let dragEnabled = false;
let outboxGeneration = 0;
let historyGeneration = 0;
let activeChange;
let catalog = [];
let outboxBusy = false;

async function request(type, body) {
  const reply = await chrome.runtime.sendMessage({ type: 'jiancang:' + type, ...body });
  if (!reply?.ok) throw new Error(reply?.message || '操作未完成，请重试。');
  return reply;
}

function action(label, perform, secondary = false) {
  const control = document.createElement('button');
  control.type = 'button';
  control.classList.toggle('secondary', secondary);
  control.textContent = label;
  control.addEventListener('click', async event => {
    if (!event.isTrusted) return;
    control.disabled = true;
    try { await perform(); }
    finally { control.disabled = false; }
  });
  return control;
}

function captureRow(title, meta) {
  const row = document.createElement('li');
  const label = document.createElement('strong');
  label.textContent = title;
  const detail = document.createElement('p');
  detail.textContent = meta;
  const actions = document.createElement('div');
  actions.className = 'actions';
  row.append(label, detail, actions);
  return { row, actions };
}

async function refreshOutbox() {
  const generation = ++outboxGeneration;
  try {
    const { entries } = await request('pending-captures');
    if (generation !== outboxGeneration) return;
    const waiting = entries.filter(entry => entry.state === 'waiting');
    const failed = entries.filter(entry => entry.state === 'failed');
    const saving = entries.length - waiting.length - failed.length;
    const retryable = failed.filter(entry => entry.canRetry).length;
    outboxStatus.textContent = entries.length
      ? `正在保存 ${saving} 项 · 等待 ${waiting.length} 项 · 失败 ${failed.length} 项`
      : '没有待保存任务。';
    retryOutbox.hidden = retryable === 0;
    retryOutbox.textContent = `重试失败项（${retryable}）`;
    resumeOutbox.hidden = waiting.length === 0;
    if (activeChange && !entries.some(entry => entry.id === activeChange.id)) closeTargetForm();
    outboxList.replaceChildren(...entries.map(entry => {
      const phase = entry.state === 'saving' ? '正在保存' : entry.state === 'failed' ? '失败' : '等待见藏处理';
      const { row, actions } = captureRow(entry.title, [kindLabel[entry.kind] || '素材', phase,
        entry.state === 'failed' && entry.error].filter(Boolean).join(' · '));
      if (entry.state !== 'saving') {
        if (entry.canRetry) {
          actions.append(action(entry.state === 'failed' ? '重试此项' : '立即处理',
            () => updateOutbox('pending-capture-retry', { id: entry.id })),
          action('更改位置', () => openTargetForm(entry), true));
        }
        actions.append(action('取消待保存', () => updateOutbox('pending-capture-remove', { id: entry.id }), true));
      }
      return row;
    }));
  } catch (error) {
    if (generation === outboxGeneration) outboxStatus.textContent = error.message;
  }
}

async function updateOutbox(type, body) {
  if (outboxBusy) return;
  outboxBusy = true;
  retryOutbox.disabled = resumeOutbox.disabled = submitTarget.disabled = true;
  try {
    const reply = await request(type, body);
    outboxFeedback.textContent = reply.message || '';
    if (body?.target) closeTargetForm();
  } catch (error) {
    outboxFeedback.textContent = error.message;
  } finally {
    outboxBusy = false;
    retryOutbox.disabled = resumeOutbox.disabled = submitTarget.disabled = false;
    await refreshOutbox();
  }
}

function collectionLabel(collection, byId) {
  const names = [];
  const seen = new Set();
  for (let item = collection; item && !seen.has(item.id); item = byId.get(item.parentId)) {
    seen.add(item.id);
    names.unshift(item.name);
  }
  return names.join(' / ');
}

function option(value, label) {
  const item = document.createElement('option');
  item.value = value;
  item.textContent = label;
  return item;
}

function refreshCollections() {
  const chosen = catalog[libraries.selectedIndex];
  const entries = chosen?.collections ?? [];
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  collections.replaceChildren(option('', '库根目录'), ...entries.map(entry => option(entry.id, collectionLabel(entry, byId))));
  const previous = activeChange?.target;
  if (previous?.targetId === chosen?.targetId && byId.has(previous.collectionId)) collections.value = previous.collectionId;
}

function closeTargetForm() {
  activeChange = undefined;
  targetForm.hidden = true;
}

async function openTargetForm(entry) {
  if (outboxBusy) return;
  activeChange = entry;
  targetForm.hidden = true;
  outboxFeedback.textContent = '正在读取可写入的素材库…';
  try {
    const result = await request('capture-destinations');
    if (activeChange !== entry) return;
    catalog = result.libraries;
    if (!catalog.length) throw new Error('见藏当前没有可写入的素材库。');
    outboxFeedback.textContent = '';
    targetTitle.textContent = entry.title;
    libraries.replaceChildren(...catalog.map(item => option(item.targetId, item.name)));
    const index = catalog.findIndex(item => item.targetId === (entry.target ?? result.target)?.targetId);
    libraries.selectedIndex = Math.max(0, index);
    refreshCollections();
    targetForm.hidden = false;
    targetForm.scrollIntoView({ block: 'nearest' });
    libraries.focus();
  } catch (error) {
    if (activeChange === entry) {
      closeTargetForm();
      outboxFeedback.textContent = error.message;
    }
  }
}

async function refreshHistory() {
  const generation = ++historyGeneration;
  try {
    const { records } = await request('capture-history');
    if (generation !== historyGeneration) return;
    historyStatus.textContent = records.length ? '' : '浏览器中的新采集会显示在这里。';
    historyList.replaceChildren(...records.map(entry => {
      const meta = [entry.destination, kindLabel[entry.kind], dates.format(entry.capturedAt)].filter(Boolean).join(' · ');
      const { row, actions } = captureRow(entry.title, meta);
      if (entry.source) {
        const url = new URL(entry.source);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          const source = document.createElement('a');
          source.href = url.href;
          source.target = '_blank';
          source.rel = 'noopener noreferrer';
          source.textContent = '打开来源';
          actions.append(source);
        }
      }
      if (entry.canLocate) {
        actions.append(action('在见藏中定位', async () => {
          try {
            await request('capture-locate', { id: entry.id });
            historyStatus.textContent = '已在见藏中打开定位。';
          } catch (error) {
            historyStatus.textContent = error.message;
          }
        }));
      }
      return row;
    }));
  } catch (error) {
    if (generation === historyGeneration) historyStatus.textContent = error.message;
  }
}

retryOutbox.addEventListener('click', event => {
  if (event.isTrusted) void updateOutbox('pending-captures-retry-failed');
});
resumeOutbox.addEventListener('click', event => {
  if (event.isTrusted) void updateOutbox('pending-captures-continue');
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'jiancang:capture-activity') void refreshOutbox();
});
cancelTarget.addEventListener('click', event => { if (event.isTrusted && !outboxBusy) closeTargetForm(); });
libraries.addEventListener('change', refreshCollections);
targetForm.addEventListener('submit', event => {
  event.preventDefault();
  const chosen = catalog[libraries.selectedIndex];
  if (!event.isTrusted || !chosen || !activeChange) return;
  void updateOutbox('pending-capture-retry', { id: activeChange.id, target: {
    targetId: chosen.targetId, libraryId: chosen.libraryId, collectionId: collections.value || null,
  } });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.pendingCapturesV1 || changes.captureToken) void refreshOutbox();
  if (changes.recentCapturesV1 || changes.captureToken) void refreshHistory();
});

function showAutomaticDrag(enabled) {
  dragEnabled = enabled;
  dragButton.textContent = enabled ? '关闭拖图采集' : '启用拖图采集';
  dragStatus.textContent = enabled ? '已启用。可在浏览器扩展菜单管理各网站的访问权限。' : '已关闭。仍可使用工具栏和右键采集。';
}

async function refresh() {
  const { captureToken, lastCapture, captureSuccessSound } = await chrome.storage.local.get([
    'captureToken', 'lastCapture', 'captureSuccessSound',
  ]);
  forget.hidden = checkConnection.hidden = !captureToken;
  connect.hidden = Boolean(captureToken);
  status.textContent = captureToken ? '此浏览器已保存连接。请保持见藏运行。' : '此浏览器尚未连接见藏。';
  last.hidden = !lastCapture?.message;
  last.textContent = lastCapture?.message ? '最近一次采集 · ' + lastCapture.message : '';
  sound.checked = captureSuccessSound !== false;
  sound.disabled = false;
  try {
    const drag = await chrome.runtime.sendMessage({ type: 'jiancang:auto-drag-status' });
    showAutomaticDrag(drag?.enabled === true);
  } catch { showAutomaticDrag(false); }
}

connect.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  connect.disabled = forget.disabled = true;
  status.textContent = '请在见藏中同意连接。';
  try {
    const result = await chrome.runtime.sendMessage({ type: 'jiancang:connect' });
    if (!result?.ok) throw new Error(result?.message || '连接未完成，请重试。');
    await refresh();
    status.textContent = '已连接见藏，可以开始采集。';
  } catch (error) {
    status.textContent = error.message || '连接未完成，请重试。';
  } finally {
    connect.disabled = forget.disabled = false;
  }
});

checkConnection.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  checkConnection.disabled = true;
  status.textContent = '正在检查桌面连接…';
  try {
    const result = await request('capture-connection-check');
    status.textContent = result.count ? `见藏已连接，可写入 ${result.count} 个素材库。` : '见藏已连接，目前没有可写入的素材库。';
  } catch (error) {
    await refresh();
    status.textContent = error.message;
  } finally {
    checkConnection.disabled = false;
  }
});

forget.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  await chrome.storage.local.remove('captureToken');
  await refresh();
});

dragButton.addEventListener('click', async event => {
  if (!event.isTrusted) return;
  const enabling = !dragEnabled;
  dragButton.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'jiancang:auto-drag-set', enabled: enabling });
    if (!result?.ok) throw new Error(result?.message || '无法修改拖图采集设置，请重试。');
    showAutomaticDrag(result.enabled);
  } catch (error) {
    dragStatus.textContent = error.message || '无法修改拖图采集设置，请重试。';
  } finally {
    dragButton.disabled = false;
  }
});

sound.addEventListener('change', async event => {
  if (!event.isTrusted) return;
  const enabled = sound.checked;
  sound.disabled = true;
  soundStatus.hidden = true;
  try {
    await chrome.storage.local.set({ captureSuccessSound: enabled });
  } catch {
    sound.checked = !enabled;
    soundStatus.textContent = '无法保存提示音设置，请重试。';
    soundStatus.hidden = false;
  } finally {
    sound.disabled = false;
  }
});
void refresh();
void refreshOutbox();
void refreshHistory();
