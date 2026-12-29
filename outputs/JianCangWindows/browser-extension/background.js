'use strict';

const endpoint = 'http://127.0.0.1:47181/v1/';
const webPagePatterns = ['http://*/*', 'https://*/*'];
const defaultActionTitle = '见藏 · 打开采集面板';
const optionsPage = chrome.runtime.getURL('options.html');
const audioPage = 'capture-audio.html';
const automaticId = 'jiancang-image-drag';
const updateAlarm = 'jiancang-bundled-extension';
const usageKey = 'captureDestinationUsage';
const destinationHistoryLimit = 2048;
const captureReceiptLimit = 512;
const pendingCaptureKey = 'pendingCapturesV1';
const pendingTargetKey = 'captureTargetsV1';
const pendingCaptureLimit = 60;
const pendingCaptureBytes = 6 * 1024 ** 2;
const pendingCaptureLifetime = 7 * 24 * 60 * 60 * 1000;
const recentCaptureKey = 'recentCapturesV1';
const recentCaptureLimit = 80;
const batchDraftLimit = 80;
const batchDraftLifetime = 30 * 60 * 1000;
let activeCaptures = 0;
let checkingBundledUpdate = false;
let badgeTimer;
let connectionRequest;
let automaticRegistration = Promise.resolve();
let cachedTargets;
let targetRequest;
let captureSounds = Promise.resolve();
let captureUsageWrites = Promise.resolve();
let pendingCaptureWrites = Promise.resolve();
let pendingCaptureFlush;
let recentCaptureWrites = Promise.resolve();
let batchDraftWrites = Promise.resolve();
const activeCaptureIds = new Set();
const retryableCaptureFailures = new Set([404, 409, 410, 415, 422, 500]);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title, context] of [
      ['save-page', '采集网页到见藏', 'page'],
      ['save-image', '采集图片到见藏', 'image'],
      ['save-link', '采集链接到见藏', 'link'],
    ]) chrome.contextMenus.create({ id, title, contexts: [context], documentUrlPatterns: webPagePatterns });
    chrome.contextMenus.create({ id: 'settings', title: '见藏采集设置', contexts: ['action'] });
  });
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  void syncAutomaticDrag(true).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  void syncAutomaticDrag().catch(() => {});
  void checkBundledUpdate();
});
chrome.permissions.onAdded.addListener(() => void syncAutomaticDrag(true).catch(() => {}));
chrome.permissions.onRemoved.addListener(() => void syncAutomaticDrag(true).catch(() => {}));

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === updateAlarm) {
    void checkBundledUpdate();
    void flushPendingCaptures().catch(() => {});
  }
});
void chrome.alarms.get(updateAlarm).then(alarm => {
  if (!alarm) return chrome.alarms.create(updateAlarm, { periodInMinutes: 1 });
}).catch(() => {});

function isNewerVersion(candidate, current) {
  if (typeof candidate !== 'string' || !/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(candidate)) return false;
  const incoming = candidate.split('.').map(Number);
  const loaded = current.split('.').map(Number);
  for (let i = 0; i < Math.max(incoming.length, loaded.length); i++) {
    const difference = (incoming[i] ?? 0) - (loaded[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

async function checkBundledUpdate() {
  if (checkingBundledUpdate || activeCaptures || connectionRequest) return;
  checkingBundledUpdate = true;
  try {
    const loaded = chrome.runtime.getManifest();
    // The desktop updater replaces these local files and commits the manifest last.
    const response = await fetch(chrome.runtime.getURL('manifest.json'), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return;
    const disk = await response.json();
    if (!isNewerVersion(disk?.version, loaded.version) || !loaded.key ||
        disk.key !== loaded.key || disk.manifest_version !== loaded.manifest_version) return;

    const tabs = await chrome.tabs.query({});
    const replies = await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id)).map(tab =>
      chrome.tabs.sendMessage(tab.id, { type: 'jiancang:reload-ready' }, { frameId: 0 })));
    if (activeCaptures || connectionRequest ||
        replies.some(reply => reply.status === 'fulfilled' && reply.value?.ready === false)) return;
    chrome.runtime.reload();
  } catch {
    // A local update can be in progress. The next alarm will retry.
  } finally {
    checkingBundledUpdate = false;
  }
}

function httpURL(value) {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

async function announce(ok, message) {
  await chrome.storage.local.set({ lastCapture: { ok, message, at: Date.now() } }).catch(() => {});
  void chrome.action.setBadgeText({ text: ok ? '✓' : '!' });
  void chrome.action.setBadgeBackgroundColor({ color: ok ? '#37684d' : '#a74531' });
  void chrome.action.setTitle({ title: message });
  clearTimeout(badgeTimer);
  if (ok) badgeTimer = setTimeout(() => {
    void chrome.action.setBadgeText({ text: '' });
    void chrome.action.setTitle({ title: defaultActionTitle });
  }, 2500);
  else void chrome.notifications.create({
    type: 'basic', iconUrl: 'icon.png', title: '见藏浏览器采集', message,
  }).catch(() => {});
}

async function announceCapture(result, requestId) {
  await announce(true, result.message);
  playCaptureSound(requestId);
}

function playCaptureSound(requestId) {
  captureSounds = captureSounds.then(async () => {
    if (!chrome.offscreen || !chrome.runtime.getContexts ||
        (await chrome.storage.local.get('captureSuccessSound')).captureSuccessSound === false) return;
    const { playedCaptureSounds = [] } = await chrome.storage.session.get('playedCaptureSounds');
    if (playedCaptureSounds.includes(requestId)) return;
    const documents = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(audioPage)],
    });
    if (!documents.length) {
      await chrome.offscreen.createDocument({
        url: audioPage, reasons: ['AUDIO_PLAYBACK'], justification: 'Plays a short tone when a capture is saved.',
      });
    }
    const played = await chrome.runtime.sendMessage({ type: 'jiancang:capture-success-sound' });
    if (played?.ok) await chrome.storage.session.set({ playedCaptureSounds: [...playedCaptureSounds.slice(-127), requestId] });
  }).catch(() => {
    // A browser or audio device may decline playback. The capture result remains available.
  });
}

async function post(operation, payload, { authenticated = true, timeout = 25_000 } = {}) {
  const token = authenticated ? (await chrome.storage.local.get('captureToken')).captureToken : undefined;
  if (authenticated && !token) {
    throw Object.assign(new Error('请先连接见藏。'), { status: 401 });
  }
  let response;
  try {
    response = await fetch(endpoint + operation, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify({ ...payload, extensionVersion: chrome.runtime.getManifest?.().version }), signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw Object.assign(new Error(operation === 'connect' && error.name === 'TimeoutError'
      ? '连接请求已超时，请重试并在见藏中同意连接。'
      : '无法连接见藏。请确认见藏正在运行并已启用浏览器采集。'), { transportUnavailable: true });
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    if (response.status === 401 && token && (await chrome.storage.local.get('captureToken')).captureToken === token) {
      await chrome.storage.local.remove('captureToken');
      cachedTargets = undefined;
    }
    throw Object.assign(new Error(result.message || '操作未完成，请检查见藏后重试。'), { status: response.status });
  }
  return result;
}

async function connectBrowser() {
  if ((await chrome.storage.local.get('captureToken')).captureToken) return { ok: true };
  connectionRequest ??= post('connect', {}, { authenticated: false, timeout: 120_000 })
    .then(async result => {
      if (!/^[A-Za-z0-9_-]{43}$/.test(result.token ?? '')) throw new Error('连接未完成，请升级见藏后重试。');
      await chrome.storage.local.set({ captureToken: result.token });
      return { ok: true };
    }).finally(() => { connectionRequest = undefined; });
  return connectionRequest;
}

async function automaticDragEnabled() {
  const { automaticDragEnabled: enabled, automaticDragOrigins } = await chrome.storage.local.get([
    'automaticDragEnabled', 'automaticDragOrigins',
  ]);
  if (typeof enabled === 'boolean') return enabled;
  return !Array.isArray(automaticDragOrigins) || automaticDragOrigins.length > 0;
}

function hasSiteAccess(url) {
  if (!httpURL(url)) return Promise.resolve(false);
  const { hostname, protocol } = new URL(url);
  return chrome.permissions.contains({ origins: [protocol + '//' + hostname + '/*'] });
}

function syncAutomaticDrag(updateOpenTabs = false) {
  const operation = automaticRegistration.then(async () => {
    const enabled = await automaticDragEnabled();
    const installed = await chrome.scripting.getRegisteredContentScripts({ ids: [automaticId] });
    if (enabled) {
      if (!installed.length) {
        await chrome.scripting.registerContentScripts([{
          id: automaticId, matches: webPagePatterns, js: ['collector.js'],
          runAt: 'document_start', persistAcrossSessions: true,
        }]);
      }
    } else if (installed.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [automaticId] });
    }
    if (!updateOpenTabs) return;
    const tabs = await chrome.tabs.query({}).catch(() => []);
    tabs.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
    for (let offset = 0; offset < tabs.length; offset += 12) {
      await Promise.allSettled(tabs.slice(offset, offset + 12).map(async tab => {
        if (!Number.isInteger(tab.id)) return;
        let enabledInTab = enabled && await hasSiteAccess(tab.url);
        if (enabledInTab) {
          try {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['collector.js'], injectImmediately: true });
          } catch { enabledInTab = false; }
        }
        await chrome.tabs.sendMessage(tab.id, { type: 'jiancang:auto-drag-mode', enabled: enabledInTab }, { frameId: 0 });
      }));
    }
  });
  automaticRegistration = operation.catch(() => {});
  return operation;
}

async function setAutomaticDrag(enabled) {
  await chrome.storage.local.set({ automaticDragEnabled: enabled });
  await syncAutomaticDrag(true);
  return { ok: true, enabled };
}

async function collectorTargets(connect, allowCache) {
  if (connect) await connectBrowser();
  if (allowCache && cachedTargets && cachedTargets.expires > Date.now()) return cachedTargets.result;
  if (!targetRequest) {
    targetRequest = post('targets', {}, { timeout: 5000 }).then(async result => {
      if (result.confirmedCapture !== true) throw new Error('请先更新见藏，再试一次采集。');
      cachedTargets = { result, expires: Date.now() + 12_000 };
      const connection = await currentCaptureConnection();
      if (connection && new TextEncoder().encode(JSON.stringify(result)).length <= 1024 ** 2) {
        await chrome.storage.local.set({ [pendingTargetKey]: { connection, result } }).catch(() => {});
      }
      return result;
    }).catch(async error => {
      if (!isDeferredCapture(error)) throw error;
      const { [pendingTargetKey]: saved } = await chrome.storage.local.get(pendingTargetKey);
      if (!saved || saved.connection !== await currentCaptureConnection()) throw error;
      return { ...saved.result, offline: true, canCreate: false };
    }).finally(() => { targetRequest = undefined; });
  }
  return targetRequest;
}

function destinationKey({ targetId, libraryId, collectionId }) {
  return JSON.stringify([targetId, libraryId, collectionId]);
}

async function readCaptureUsage() {
  const { [usageKey]: saved } = await chrome.storage.local.get(usageKey);
  const records = Array.isArray(saved?.destinations) ? saved.destinations : [];
  const destinations = new Map(records.filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' &&
    Array.isArray(entry[1]) && entry[1].length === 2 && entry[1].every(Number.isSafeInteger)));
  return { destinations, receipts: Array.isArray(saved?.receipts) ? saved.receipts : [] };
}

async function rankedCollectorTargets(connect, allowCache) {
  const result = await collectorTargets(connect, allowCache);
  try {
    await captureUsageWrites;
    const { destinations } = await readCaptureUsage();
    if (!destinations.size) return result;
    const none = [0, 0];
    const libraries = result.libraries.map(library => {
      const ranked = library.collections.map(collection => ({ collection,
        usage: destinations.get(destinationKey({ ...library, collectionId: collection.id })) ?? none }));
      ranked.sort((left, right) => right.usage[0] - left.usage[0] || right.usage[1] - left.usage[1]);
      return { ...library, collections: ranked.map(({ collection }) => collection) };
    });
    return { ...result, libraries };
  } catch { return result; }
}

function rememberCaptureDestination({ target }, requestId) {
  if (!target.collectionId) return Promise.resolve();
  captureUsageWrites = captureUsageWrites.then(async () => {
    const { destinations, receipts } = await readCaptureUsage();
    if (receipts.includes(requestId)) return;
    const key = destinationKey(target);
    const count = destinations.get(key)?.[0] ?? 0;
    const recent = [...destinations.values()].at(-1)?.[1] ?? 0;
    destinations.delete(key);
    destinations.set(key, [Math.min(Number.MAX_SAFE_INTEGER, count + 1), Math.max(Date.now(), recent + 1)]);
    await chrome.storage.local.set({ [usageKey]: {
      destinations: [...destinations].slice(-destinationHistoryLimit),
      receipts: [...receipts.slice(1 - captureReceiptLimit), requestId],
    } });
  }).catch(() => {
    // The confirmed capture is still successful if local history cannot be saved.
  });
  return captureUsageWrites;
}

// This is also injected into the clicked document, where same-origin reads can use the site's login.
async function readBrowserImage(rawURL, fromWorker = false, xhsCDN = false) {
  const url = new URL(rawURL, fromWorker ? undefined : document.baseURI);
  if (xhsCDN) url.protocol = 'https:';
  const sameOrigin = !fromWorker && url.origin === location.origin;
  if ((!sameOrigin && url.protocol === 'blob:') || !['http:', 'https:', 'blob:'].includes(url.protocol) ||
      url.username || url.password) return null;
  const limit = 32 * 1024 ** 2;
  const response = await fetch(url, { credentials: sameOrigin ? 'same-origin' : 'omit', cache: 'force-cache',
    mode: sameOrigin ? 'same-origin' : 'cors', redirect: sameOrigin ? 'follow' : 'error',
    referrerPolicy: fromWorker ? 'no-referrer' : xhsCDN ? 'strict-origin-when-cross-origin' : 'same-origin',
    signal: AbortSignal.timeout(8000) });
  let contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const safeRaster = /^image\/(?:png|jpe?g|gif|webp|bmp|x-ms-bmp|avif)$/i;
  const sniff = xhsCDN && (!contentType || contentType === 'application/octet-stream');
  if (!response.ok || !response.body || (!safeRaster.test(contentType ?? '') && !sniff) ||
      Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const chunks = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!total) return null;
  if (sniff) {
    const signature = new Uint8Array(await new Blob(chunks).slice(0, 12).arrayBuffer());
    const ascii = (start, end) => String.fromCharCode(...signature.slice(start, end));
    if (signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff) contentType = 'image/jpeg';
    else if (signature[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') contentType = 'image/png';
    else if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') contentType = 'image/webp';
    else if (ascii(0, 6) === 'GIF89a' || ascii(0, 6) === 'GIF87a') contentType = 'image/gif';
    else if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) contentType = 'image/avif';
    else return null;
  }
  const image = new Blob(chunks, { type: contentType });
  if (fromWorker) {
    const bytes = new Uint8Array(await image.arrayBuffer());
    const encoded = [];
    // Each full block is a multiple of three bytes, so padding only occurs at the end.
    const blockSize = 24 * 1024;
    for (let offset = 0; offset < bytes.length; offset += blockSize) {
      encoded.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + blockSize))));
    }
    return { data: 'data:' + contentType + ';base64,' + encoded.join(''), resolvedImageURL: response.url };
  }
  return new Promise((resolve, reject) => {
    const fileReader = new FileReader();
    fileReader.onload = () => resolve({ data: fileReader.result, resolvedImageURL: response.url });
    fileReader.onerror = () => reject(fileReader.error);
    fileReader.readAsDataURL(image);
  });
}

function isXiaohongshuPhoto(pageURL, imageURL) {
  const page = URL.parse(pageURL ?? '');
  const image = URL.parse(imageURL ?? '');
  return !!page && /^(?:www\.|m\.)?xiaohongshu\.com$/i.test(page.hostname) &&
    !!image && ['http:', 'https:'].includes(image.protocol) &&
    !image.username && !image.password && !image.port &&
    /^sns-(?!avatar-)[a-z\d-]+\.xhscdn\.com$/i.test(image.hostname);
}

async function imageContent(clicked, url, xhsCDN) {
  if (!Number.isInteger(clicked.tabId) || !/^(?:https?:|blob:)/.test(url)) return undefined;
  try {
    const target = clicked.documentId ? { tabId: clicked.tabId, documentIds: [clicked.documentId] } :
      { tabId: clicked.tabId, frameIds: [clicked.frameId ?? 0] };
    const [result] = await chrome.scripting.executeScript({
      target, func: readBrowserImage, args: [url, false, xhsCDN],
    });
    return typeof result?.result?.data === 'string' ? result.result : undefined;
  } catch { return undefined; }
}

async function extensionImageContent(url, xhsCDN) {
  try {
    const permittedURL = new URL(url);
    if (xhsCDN) permittedURL.protocol = 'https:';
    if (await hasSiteAccess(permittedURL.href)) return await readBrowserImage(permittedURL.href, true, xhsCDN);
  } catch { return undefined; }
}

async function waitForCapture(result, payload) {
  const end = Date.now() + 65_000;
  let recovered = false;
  while (result.pending) {
    if (Date.now() >= end) throw Object.assign(new Error('见藏仍在处理，可以稍后查看结果。'), { processing: true });
    await new Promise(resolve => setTimeout(resolve, 900));
    try { result = await post('capture-status', { requestId: payload.requestId }, { timeout: 12_000 }); }
    catch (error) {
      if (error.status !== 404 || recovered) throw error;
      recovered = true;
      result = await post('capture', payload);
    }
  }
  if (!result.assetId || !result.target) throw new Error('见藏尚未确认保存结果，请重试查询。');
  return result;
}

function captureLabel(payload) {
  const source = httpURL(payload.pageURL) || httpURL(payload.url);
  return typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim().slice(0, 300) : source ? new URL(source).hostname : '网页采集';
}

function rememberCapture(result, payload, connection) {
  if (!connection) return Promise.resolve();
  recentCaptureWrites = recentCaptureWrites.then(async () => {
    const { [recentCaptureKey]: stored } = await chrome.storage.local.get(recentCaptureKey);
    const records = Array.isArray(stored) ? stored : [];
    if (records.some(entry => entry.id === payload.requestId && entry.connection === connection)) return;
    const source = httpURL(payload.pageURL) || httpURL(payload.url);
    const title = typeof result.title === 'string' && result.title.trim() ? result.title.trim().slice(0, 300) : captureLabel(payload);
    const record = { id: payload.requestId, connection, title, source, target: result.target,
      kind: payload.kind, destination: typeof result.destination === 'string' ? result.destination.slice(0, 800) : '',
      capturedAt: Date.now() };
    await chrome.storage.local.set({ [recentCaptureKey]: [record, ...records].slice(0, recentCaptureLimit) });
  }).catch(() => {});
  return recentCaptureWrites;
}

async function savedCaptures() {
  await recentCaptureWrites;
  const connection = await currentCaptureConnection();
  const { [recentCaptureKey]: stored } = await chrome.storage.local.get(recentCaptureKey);
  return (Array.isArray(stored) ? stored : []).slice(0, recentCaptureLimit)
    .map(({ connection: paired, ...entry }) => ({ ...entry, canLocate: Boolean(connection && paired === connection) }));
}

// A content-script receipt may open only its own completed capture.
// Expire it with the worker. Persistent history is still options-page only.
const readyReceipts = new Map();
function bindReceipt(result, sender, message) {
  if (!result.ok || !result.assetId || result.waiting || result.pending || message.batch || !message.requestId) return result;
  const now = Date.now();
  for (const [id, receipt] of readyReceipts) if (receipt.until < now) readyReceipts.delete(id);
  const canEditTitle = /^(?:抖音图文|网页图片|网页采集|未命名|图片)(?:[-_ ]\d+)?(?:\.\w+)?$/.test(result.title?.trim() || '');
  while (readyReceipts.size >= 64) readyReceipts.delete(readyReceipts.keys().next().value);
  readyReceipts.set(message.requestId, { tabId: sender.tab.id, url: sender.url, documentId: sender.documentId,
    canEditTitle, until: now + 120000 });
  return { ...result, canEditTitle };
}

async function locateSavedCapture(id, editTitle = false) {
  if (!(await savedCaptures()).some(entry => entry.id === id && entry.canLocate)) {
    throw new Error('此记录的原浏览器连接不可用。');
  }
  try { return await post('locate', { requestId: id, ...(editTitle ? { editTitle: true } : {}) }, { timeout: 5000 }); }
  catch (error) {
    if (error.status === 404 && error.message === '未找到此采集操作。') {
      throw new Error('当前见藏版本还不支持从浏览器定位，请更新桌面版。');
    }
    throw error;
  }
}

async function finishCapture(result, payload, connection, quiet) {
  await Promise.all([rememberCaptureDestination(result, payload.requestId), rememberCapture(result, payload, connection)]);
  if (!quiet) await announceCapture(result, payload.requestId);
  return result;
}

function updatePendingCaptures(change) {
  const operation = pendingCaptureWrites.then(async () => {
    const { [pendingCaptureKey]: stored } = await chrome.storage.local.get(pendingCaptureKey);
    const now = Date.now();
    const before = Array.isArray(stored) ? stored : [];
    const entries = before.filter(entry => entry?.payload?.requestId && now - entry.createdAt < pendingCaptureLifetime);
    const next = change(entries) ?? entries;
    if (next.length !== before.length || next.some((entry, index) => entry !== before[index])) {
      await chrome.storage.local.set({ [pendingCaptureKey]: next });
    }
    return next;
  });
  pendingCaptureWrites = operation.catch(() => {});
  return operation;
}

async function currentCaptureConnection() {
  const { captureToken } = await chrome.storage.local.get('captureToken');
  if (!/^[A-Za-z0-9_-]{43}$/.test(captureToken ?? '')) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(captureToken));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function keepPendingCapture(payload, connection) {
  if (!connection) return false;
  const entries = await updatePendingCaptures(records => {
    if (records.some(entry => entry.payload.requestId === payload.requestId)) return records;
    const next = [...records, { payload, connection, createdAt: Date.now() }];
    return next.length <= pendingCaptureLimit && new TextEncoder().encode(JSON.stringify(next)).length <= pendingCaptureBytes
      ? next : records;
  });
  return entries.some(entry => entry.payload.requestId === payload.requestId && entry.connection === connection);
}

function removePendingCapture(requestId) {
  return updatePendingCaptures(entries => entries.filter(entry => entry.payload.requestId !== requestId));
}

function isDeferredCapture(error) {
  return error.transportUnavailable || error.processing || error.status === 429 || error.status === 503;
}

function reportCaptureActivity() {
  void chrome.runtime.sendMessage?.({ type: 'jiancang:capture-activity' }).catch(() => {});
}

function flushPendingCaptures(mode = 'waiting') {
  if (pendingCaptureFlush) {
    return mode === 'failed' ? pendingCaptureFlush.then(() => flushPendingCaptures(mode)) : pendingCaptureFlush;
  }
  const retryBlocked = mode !== 'waiting';
  pendingCaptureFlush = (async () => {
    const connection = await currentCaptureConnection();
    if (!connection) return;
    const entries = await updatePendingCaptures(entries => entries);
    let saved = 0;
    const eligible = entries.filter(item => item.connection === connection &&
      (mode === 'failed' ? Boolean(item.error) : retryBlocked || !item.error) &&
      !activeCaptureIds.has(item.payload.requestId));
    for (const entry of mode === 'failed' ? eligible : eligible.slice(0, 4)) {
      if (await currentCaptureConnection() !== connection) break;
      const { payload } = entry;
      const remaining = await updatePendingCaptures(items => items);
      if (!remaining.some(item => item.payload.requestId === payload.requestId)) continue;
      if (activeCaptureIds.has(payload.requestId)) continue;
      activeCaptureIds.add(payload.requestId);
      activeCaptures++;
      reportCaptureActivity();
      try {
        const prior = await post('capture-status', { requestId: payload.requestId }, { timeout: 8000 }).catch(error => {
          if (error.status !== 404 && !(retryBlocked && retryableCaptureFailures.has(error.status))) throw error;
          return null;
        });
        const result = prior ?? await post('capture', payload, { timeout: 8000 });
        if (result.pending) {
          if (entry.error) {
            await updatePendingCaptures(items => items.map(item => item.payload.requestId === payload.requestId
              ? { ...item, error: undefined } : item));
          }
          continue;
        }
        if (!result.assetId || !result.target) throw new Error('见藏尚未确认保存结果。');
        await removePendingCapture(payload.requestId);
        await finishCapture(result, payload, connection, true);
        saved++;
      } catch (error) {
        if (isDeferredCapture(error) || error.status === 401) break;
        await updatePendingCaptures(items => items.map(item => item.payload.requestId === payload.requestId
          ? { ...item, error: error.message || '无法保存。' } : item));
      } finally {
        activeCaptureIds.delete(payload.requestId);
        activeCaptures--;
        reportCaptureActivity();
      }
    }
    if (saved) await announce(true, `已补存 ${saved} 项采集。`);
  })().finally(() => { pendingCaptureFlush = undefined; });
  return pendingCaptureFlush;
}

async function pendingCaptureStatus() {
  const connection = await currentCaptureConnection();
  const entries = await updatePendingCaptures(entries => entries);
  return { ok: true, entries: entries.map(({ payload, connection: paired, error }) => {
    const canRetry = Boolean(connection && paired === connection);
    return {
      id: payload.requestId,
      title: captureLabel(payload),
      kind: payload.kind,
      target: payload.target,
      state: canRetry && activeCaptureIds.has(payload.requestId) ? 'saving' : !canRetry || error ? 'failed' : 'waiting',
      canRetry,
      error: canRetry ? error : '原连接已失效。',
    };
  }) };
}

async function retryPendingCapture(id, proposedTarget) {
  if (typeof id !== 'string' || activeCaptureIds.has(id)) throw new Error('此项正在保存或已更改。');
  const connection = await currentCaptureConnection();
  const entry = (await updatePendingCaptures(entries => entries)).find(item => item.payload.requestId === id);
  if (!entry || activeCaptureIds.has(id)) throw new Error('此项正在保存或已更改。');
  if (!connection || entry.connection !== connection) throw new Error('原连接已失效，请在来源页面重新采集。');
  activeCaptureIds.add(id);
  activeCaptures++;
  reportCaptureActivity();
  let payload = entry.payload;
  try {
    // Read back the original receipt before changing its request identifier. A
    // lost response may conceal an already saved or in-progress import.
    const prior = await post('capture-status', { requestId: id }, { timeout: 8000 }).catch(error => {
      if (!retryableCaptureFailures.has(error.status)) throw error;
      return null;
    });
    if (prior?.pending) return { ...await pendingCaptureStatus(), message: '见藏仍在处理此项，稍后可查看结果。' };
    if (prior?.assetId && prior.target) {
      await removePendingCapture(id);
      await finishCapture(prior, payload, connection, true);
      return { ...await pendingCaptureStatus(), message: prior.message || '这项素材已保存。' };
    }
    if (proposedTarget !== undefined) {
      const catalog = await post('targets', {}, { timeout: 5000 });
      const library = catalog.libraries.find(row => row.targetId === proposedTarget?.targetId &&
        row.libraryId === proposedTarget?.libraryId);
      const collectionId = proposedTarget?.collectionId;
      if (!library || (collectionId !== null && !library.collections.some(row => row.id === collectionId))) {
        throw new Error('所选位置已经不可用，请重新选择。');
      }
      const target = { targetId: library.targetId, libraryId: library.libraryId, collectionId };
      if (!payload.target || destinationKey(payload.target) !== destinationKey(target)) {
        payload = { ...payload, target };
        await updatePendingCaptures(items => items.map(item => item.payload.requestId === id
          ? { ...item, payload, error: undefined } : item));
      }
    }
    if (connection !== await currentCaptureConnection()) throw new Error('浏览器连接已变化，请重新连接。');
    const result = await post('capture', payload, { timeout: 8000 });
    if (result.pending) {
      await updatePendingCaptures(items => items.map(item => item.payload.requestId === payload.requestId
        ? { ...item, error: undefined } : item));
      return { ...await pendingCaptureStatus(), message: '已提交重试，见藏正在保存。' };
    }
    if (!result.assetId || !result.target) throw new Error('见藏尚未确认保存结果。');
    await removePendingCapture(payload.requestId);
    await finishCapture(result, payload, connection, true);
    return { ...await pendingCaptureStatus(), message: result.message || '这项素材已保存。' };
  } catch (error) {
    if (!isDeferredCapture(error)) {
      await updatePendingCaptures(items => items.map(item => item.payload.requestId === payload.requestId
        ? { ...item, error: error.message || '无法保存。' } : item));
    }
    throw error;
  } finally {
    activeCaptureIds.delete(id);
    activeCaptures--;
    reportCaptureActivity();
  }
}

async function capture(payload, clicked, { quick = true, retry = false, quiet = false } = {}) {
  payload.requestId ??= crypto.randomUUID();
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(payload.requestId)) {
    return { ok: false, message: '采集请求无效，请重新选择。' };
  }
  if (activeCaptureIds.has(payload.requestId)) return { ok: true, waiting: true, message: '正在保存，请稍候。' };
  activeCaptureIds.add(payload.requestId);
  activeCaptures++;
  reportCaptureActivity();
  let durable = false;
  let connection;
  try {
    await connectBrowser();
    connection = await currentCaptureConnection();
    const targets = await collectorTargets(false, true).catch(error => {
      if (!connection || !isDeferredCapture(error)) throw error;
      return cachedTargets?.result;
    });
    if (retry) {
      const queued = (await updatePendingCaptures(entries => entries))
        .find(entry => entry.connection === connection && entry.payload.requestId === payload.requestId);
      if (queued) payload = { ...queued.payload };
      const result = await post('capture-status', { requestId: payload.requestId }, { timeout: 12_000 }).catch(error => {
        if (![404, 409].includes(error.status) && !isDeferredCapture(error)) throw error;
      });
      if (result?.pending) return { ok: true, waiting: true, message: '见藏仍在处理，可以稍后查看结果。' };
      if (result?.assetId && result.target) {
        await removePendingCapture(payload.requestId).catch(() => {});
        return await finishCapture(result, payload, connection, quiet);
      }
    }
    if (payload.kind === 'image' && payload.target && Number.isInteger(payload.postIndex) && !payload.imageData) {
      const previous = await post('capture-status', { ...payload, postNote: undefined, probePost: true }, { timeout: 5000 }).catch(() => null);
      if (previous?.existing && previous.assetId && previous.target) return await finishCapture(previous, payload, connection, quiet);
    }
    if (payload.kind === 'image' && clicked && !payload.imageData) {
      if (typeof payload.url !== 'string' || !/^(?:https?:|blob:|data:image\/)/i.test(payload.url)) {
        throw new Error('无法读取这张图片，请尝试使用右键采集。');
      }
      const requireBrowserImage = targets?.browserReadsImages === true;
      const xhsCDN = isXiaohongshuPhoto(payload.pageURL, payload.url);
      let image = await imageContent(clicked, payload.url, xhsCDN);
      const fallbackImageURL = requireBrowserImage || xhsCDN || !targets ? httpURL(payload.url) : undefined;
      if (!image && fallbackImageURL) image = await extensionImageContent(fallbackImageURL, xhsCDN);
      payload.imageData = image?.data;
      payload.resolvedImageURL = httpURL(image?.resolvedImageURL);
      if (!payload.imageData && payload.url.startsWith('blob:')) throw new Error('浏览器无法读取此图片，请先另存图片。');
      if (!payload.imageData && (requireBrowserImage || !targets && xhsCDN) && fallbackImageURL) {
        throw new Error('浏览器无法读取此图片，请先另存图片或检查扩展对此网站的访问权限。');
      }
    } else if (!(payload.kind === 'image' && payload.imageData) && !httpURL(payload.url)) {
      throw new Error('当前内容无法采集，请打开网页后重试。');
    }
    durable = await keepPendingCapture(payload, connection).catch(() => false);
    const result = await waitForCapture(await post('capture', payload), payload);
    if (durable) await removePendingCapture(payload.requestId).catch(() => {});
    return await finishCapture(result, payload, connection, quiet);
  } catch (error) {
    if (durable && isDeferredCapture(error)) {
      const message = '已加入待保存。见藏重新连接后继续。';
      if (!quiet) {
        await chrome.storage.local.set({ lastCapture: { ok: true, message, at: Date.now() } }).catch(() => {});
        void chrome.action.setBadgeText({ text: '…' });
        void chrome.action.setTitle({ title: message });
      }
      return { ok: true, waiting: true, message };
    }
    if (durable && retryableCaptureFailures.has(error.status)) {
      await updatePendingCaptures(items => items.map(item => item.payload.requestId === payload.requestId
        ? { ...item, error: error.message || '无法保存。' } : item)).catch(() => {});
    } else if (durable) await removePendingCapture(payload.requestId).catch(() => {});
    if (quick) await announce(false, error.message || '采集未完成，请重试。');
    return { ok: false, message: error.message || '采集未完成，请重试。', status: error.status };
  } finally {
    activeCaptureIds.delete(payload.requestId);
    activeCaptures--;
    reportCaptureActivity();
  }
}

async function toggleCollector(tab) {
  if (!Number.isInteger(tab.id) || !httpURL(tab.url)) {
    await announce(false, '请在普通网页里打开采集面板。');
    return;
  }
  try {
    const [page] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['collector.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'jiancang:collector-toggle' },
      page?.documentId ? { documentId: page.documentId } : { frameId: 0 });
  } catch {
    await announce(false, '此页面暂时无法打开采集面板。普通网页仍可用右键采集。');
  }
}

// A tab title can lag behind the current post in a single-page feed.
// Never use an unrelated tab title or a Douyin CDN key for an untitled slide.
function imagePageTitle(pageURL, imageURL, tabTitle) {
  const host = URL.parse(pageURL)?.hostname;
  if (host && /(^|\.)douyin\.com$/i.test(host) && /~tplv-dy-aweme-images/i.test(imageURL)) return '抖音图文';
  return tabTitle?.slice(0, 180);
}

function capturedTitle(pageURL, item) {
  let name = typeof item?.name === 'string' ? item.name.trim() : '';
  if (!name && /(^|\.)douyin\.com$/i.test(URL.parse(pageURL)?.hostname || '') && typeof item?.postNote === 'string') {
    const line = item.postNote.trim().split(/[\r\n]/, 1)[0];
    name = line.replace(/(?:\s*#\s*[^#\s]+)+\s*$/, '').trim() || line;
  }
  // A one-character or emoji-only caption is still a complete title.
  return name.slice(0, 140).replace(/[\uD800-\uDBFF]$/, '') || undefined;
}

function sameOriginPage(value, fallback) {
  const url = httpURL(value);
  return url && new URL(url).origin === new URL(fallback).origin ? url : fallback;
}

async function batchDraft(sender, pageURL, update) {
  const key = 'jiancangBatchDraft:' + sender.tab.id;
  const origin = new URL(pageURL).origin;
  const session = chrome.storage.session;
  if (update === undefined) {
    await batchDraftWrites;
    const { [key]: previous } = await session.get(key);
    return { ok: true, images: previous?.origin === origin && Date.now() - previous.touchedAt < batchDraftLifetime
      ? previous.images : [] };
  }
  if (!Array.isArray(update) || update.length > batchDraftLimit) return { ok: false };
  const images = update.flatMap(entry => {
    const url = httpURL(entry?.url);
    if (!url || ![entry.width, entry.height].every(size => Number.isSafeInteger(size) && size >= 1 && size <= 100000)) {
      return [];
    }
    return [{ url, postIndex: entry.postIndex, postNote: entry.postNote, pageURL: sameOriginPage(entry.pageURL, pageURL), sourceLink: httpURL(entry.sourceLink),
      name: typeof entry.name === 'string' ? entry.name.slice(0, 140) : '', width: entry.width, height: entry.height }];
  });
  const write = batchDraftWrites.then(() => images.length
    ? session.set({ [key]: { origin, touchedAt: Date.now(), images } })
    : session.remove(key));
  batchDraftWrites = write.catch(() => {});
  await write;
  return { ok: true };
}

chrome.tabs.onRemoved.addListener(tabId => {
  void chrome.storage.session.remove('jiancangBatchDraft:' + tabId).catch(() => {});
});

function browserMessage(message, sender) {
  if (sender.id !== chrome.runtime.id) return;
  if (sender.url === optionsPage) {
    if (message?.type === 'jiancang:connect') return connectBrowser().then(result => {
      void flushPendingCaptures().catch(() => {});
      return result;
    });
    if (message?.type === 'jiancang:pending-captures') return pendingCaptureStatus();
    if (message?.type === 'jiancang:pending-captures-resume') return flushPendingCaptures('all').then(pendingCaptureStatus);
    if (message?.type === 'jiancang:pending-captures-retry-failed') return flushPendingCaptures('failed').then(pendingCaptureStatus);
    if (message?.type === 'jiancang:pending-captures-continue') return flushPendingCaptures().then(pendingCaptureStatus);
    if (message?.type === 'jiancang:pending-capture-retry') return retryPendingCapture(message.id, message.target);
    if (message?.type === 'jiancang:capture-destinations') return rankedCollectorTargets(false, false);
    if (message?.type === 'jiancang:capture-connection-check') return post('targets', {}, { timeout: 5000 })
      .then(result => ({ ok: true, count: result.libraries?.length ?? 0 }));
    if (message?.type === 'jiancang:capture-history') return savedCaptures().then(records => ({ ok: true, records }));
    if (message?.type === 'jiancang:capture-locate') return locateSavedCapture(message.id);
    if (message?.type === 'jiancang:pending-capture-remove') {
      if (typeof message.id !== 'string') return Promise.resolve({ ok: false, message: '采集请求无效。' });
      if (activeCaptureIds.has(message.id)) return Promise.resolve({ ok: false, message: '此项正在保存。' });
      return removePendingCapture(message.id).then(pendingCaptureStatus);
    }
    if (message?.type === 'jiancang:auto-drag-set') return setAutomaticDrag(message.enabled === true);
    if (message?.type === 'jiancang:auto-drag-status') {
      return automaticDragEnabled().then(enabled => ({ ok: true, enabled }));
    }
  }
  const pageURL = httpURL(sender.url);
  if (!pageURL || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0) return;
  switch (message?.type) {
    case 'jiancang:auto-drag-status':
      return automaticDragEnabled().then(async enabled => ({ ok: true, enabled: enabled && await hasSiteAccess(pageURL) }));
    case 'jiancang:collector-batch-draft':
      return batchDraft(sender, pageURL, message.images);
    case 'jiancang:collector-options':
      return chrome.runtime.openOptionsPage().then(() => ({ ok: true }));
    case 'jiancang:collector-targets':
      return rankedCollectorTargets(message.connect === true, message.allowCache === true);
    case 'jiancang:collector-route': {
      const kind = message.kind === 'image' ? 'image' : 'page';
      return post('route', { kind, url: kind === 'image' ? httpURL(message.url) : pageURL,
        pageURL, sourceLink: httpURL(message.sourceLink) }, { timeout: 5_000 });
    }
    case 'jiancang:collector-batch-tone':
      return post('capture-status', { requestId: message.requestId }, { timeout: 5_000 }).then(result => {
        if (result.assetId && result.target) playCaptureSound(message.requestId);
        return { ok: true };
      });
    case 'jiancang:collector-collection':
      return post('collection', { name: message.name, target: message.target }).then(result => {
        cachedTargets = undefined;
        return result;
      });
    case 'jiancang:collector-locate': {
      const receipt = readyReceipts.get(message.requestId);
      if (!receipt || receipt.tabId !== sender.tab.id || receipt.until < Date.now() ||
        receipt.url !== sender.url || receipt.documentId !== sender.documentId) {
        return Promise.resolve({ ok: false, message: '回执已过期，请从扩展的采集记录中查看。' });
      }
      return locateSavedCapture(message.requestId, receipt.canEditTitle && message.editTitle === true);
    }
    case 'jiancang:collector-image': {
      // A retry can happen after the user has moved to a different SPA post.
      // Keep the original caption and path, never another origin's page URL.
      const original = message.batch || message.retry === true ? sameOriginPage(message.pageURL, pageURL) : pageURL;
      const previousTitle = message.retry === true && original === message.pageURL && typeof message.originalTitle === 'string';
      return capture({ kind: 'image', url: message.url,
        pageTitle: imagePageTitle(original, message.url, previousTitle ? message.originalTitle : sender.tab.title),
        batchIndex: message.batch ? message.batchIndex : undefined,
        postIndex: message.postIndex, postNote: message.postNote,
        pageURL: original, sourceLink: httpURL(message.sourceLink),
        title: capturedTitle(original, message),
        target: message.target, requestId: message.requestId },
        { tabId: sender.tab.id, frameId: sender.frameId, documentId: sender.documentId },
        { quick: false, retry: message.retry === true, quiet: message.batch === true })
        .then(result => bindReceipt(result, sender, message));
    }
    case 'jiancang:collector-page':
      return capture({ kind: 'page', url: pageURL, title: sender.tab.title || message.title, target: message.target, requestId: message.requestId },
        null, { quick: false, retry: message.retry === true });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const result = browserMessage(message, sender);
  if (!result) return false;
  result.then(sendResponse, error => sendResponse({ ok: false, message: error.message, status: error.status }));
  return true;
});

chrome.action.onClicked.addListener(tab => void toggleCollector(tab));

async function captureContextImage(info, tab) {
  const clicked = { tabId: tab?.id, frameId: info.frameId ?? 0 };
  const pageURL = httpURL(info.frameUrl || info.pageUrl || tab?.url);
  const context = Number.isInteger(clicked.tabId) ? await chrome.tabs.sendMessage(clicked.tabId,
    { type: 'jiancang:context-image-source', url: info.srcUrl }, { frameId: clicked.frameId }).catch(() => null) : null;
  return capture({ kind: 'image', url: info.srcUrl, pageURL, title: capturedTitle(pageURL, context), pageTitle: imagePageTitle(pageURL, info.srcUrl, tab?.title),
    postIndex: context?.postIndex, postNote: context?.postNote, sourceLink: httpURL(context?.sourceLink || info.linkUrl) }, clicked);
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  switch (info.menuItemId) {
    case 'save-image':
      if (info.srcUrl) void captureContextImage(info, tab);
      break;
    case 'save-link':
      if (info.linkUrl) void capture({ kind: 'link', url: info.linkUrl });
      break;
    case 'save-page':
      void capture({ kind: 'page', url: info.pageUrl || tab?.url, title: tab?.title });
      break;
    case 'settings':
      void chrome.runtime.openOptionsPage();
      break;
  }
});
