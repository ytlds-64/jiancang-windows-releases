'use strict';

(() => {
  const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
  const kinds = { local: '本地素材库', jiancang: '见藏同步库', eagle: 'Eagle 素材库' };

  function formatBytes(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      unit++;
    }
    return `${numbers.format(bytes)} ${units[unit]}`;
  }

  function element(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, name, action) {
    const node = element('button', name, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  window.createJianCangStorageManagement = ({ bridge, notify = () => {} }) => {
    let snapshot;
    let busy = false;
    let clearLibrary;
    const dialog = element('dialog', 'storage-dialog');
    dialog.id = 'storage-management-dialog';
    dialog.setAttribute('aria-labelledby', 'storage-heading');
    const title = element('h2', '', '存储管理');
    title.id = 'storage-heading';
    const close = button('×', 'icon-button', () => dialog.close());
    close.setAttribute('aria-label', '关闭存储管理');
    const header = element('div', 'dialog-head');
    const refresh = button('刷新','outline-button',()=>void load());
    header.append(title, refresh, close);

    const body = element('div', 'storage-body');
    const cache = element('section', 'storage-cache');
    const cacheInfo = element('div', 'storage-cache-info');
    const cacheTitle = element('h3', '', '缩略图缓存');
    const cacheSize = element('strong', 'storage-size');
    cacheSize.id = 'storage-cache-size';
    const cacheCount = element('p', 'storage-detail');
    cacheInfo.append(cacheTitle, cacheSize, cacheCount);
    const clear = button('清理缩略图缓存', 'outline-button', () => {
      if (!busy && snapshot?.cache?.count) {
        clearLibrary = undefined;
        confirmTitle.textContent = '清理缩略图缓存？';
        confirmationText.textContent = `清理本机生成的 ${numbers.format(snapshot.cache.count)} 项缩略图缓存。再次浏览素材时会重新生成。`;
        confirmation.showModal();
      }
    });
    clear.id = 'storage-cache-clear';
    cache.append(cacheInfo, clear);

    const libraries = element('section', 'storage-libraries');
    const libraryHeading = element('div', 'storage-library-heading');
    const libraryTitle = element('h3', '', '已连接的素材库');
    const sizeHeading = element('span', 'storage-detail', '素材原始大小');
    libraryHeading.append(libraryTitle, sizeHeading);
    const libraryList = element('ul', 'storage-library-list');
    const empty = element('p', 'storage-detail', '还没有已连接的素材库。');
    const hint = element('p', 'storage-detail', '按库索引中的当前素材统计。云盘原件按文件完整大小计入。');
    libraries.append(libraryHeading, libraryList, empty, hint);
    const notice = element('p', 'storage-notice');
    notice.hidden = true;
    notice.setAttribute('role', 'status');
    if (window.jiancangTauriPlatform && bridge.offlineProjects && window.createOfflineProjects) {
      const projects = window.createOfflineProjects({ bridge, element, button, formatBytes });
      const group = element('section', 'storage-cache');
      const label = element('div', 'storage-cache-info');
      label.append(element('h3', '', '项目离线'), element('p', 'storage-detail', '在本机持续保留集合、选片清单或灵感板的原件。'));
      group.append(label, button('管理离线项目', 'outline-button', projects.open));
      body.append(group);
    }
    body.append(cache, libraries, notice);
    dialog.append(header, body);

    const confirmation = element('dialog', 'storage-confirm');
    confirmation.id = 'storage-cache-confirm';
    confirmation.setAttribute('aria-labelledby', 'storage-confirm-title');
    const confirmHeader = element('div', 'dialog-head');
    const confirmTitle = element('h2', '', '清理缩略图缓存？');
    confirmTitle.id = 'storage-confirm-title';
    confirmHeader.append(confirmTitle);
    const confirmBody = element('div', 'storage-confirm-body');
    const confirmationText = element('p', '');
    const choices = element('div', 'storage-confirm-actions');
    const cancel = button('取消', 'outline-button', () => confirmation.close());
    cancel.setAttribute('autofocus', '');
    const confirm = button('清理', 'primary-button', () => {
      confirmation.close();
      void load(true,clearLibrary);
    });
    confirm.id = 'storage-cache-confirm-clear';
    choices.append(cancel, confirm);
    confirmBody.append(confirmationText, choices);
    confirmation.append(confirmHeader, confirmBody);
    document.body.append(dialog, confirmation);

    function render() {
      const result = snapshot?.cache;
      cacheSize.textContent = result ? formatBytes(result.bytes) : '—';
      cacheCount.textContent = result
        ? `${numbers.format(result.count)} 项缓存。再次浏览素材时会按需生成。`
        : busy ? '正在读取缓存大小。' : '缓存位置暂不可读。';
      clear.disabled = busy || !result?.count;
      close.disabled = busy && !!snapshot;
      refresh.disabled = busy;
      const rows = snapshot?.libraries || [];
      libraryList.replaceChildren(...rows.map(library => {
        const row = element('li', 'storage-library-row');
        const label = element('div', 'storage-library-label');
        const name = element('strong', '', library.name);
        name.title = library.name;
        const details = library.loaded
          ? `${kinds[library.kind] || '素材库'} · ${numbers.format(library.count)} 项素材 · 已定位 ${numbers.format(library.originals)} 项原件`
          : `${kinds[library.kind] || '素材库'} · 目录暂不可读`;
        label.append(name, element('span', 'storage-detail', details));
        if (library.health) {
          const labels = {links:'网页链接',cloud:'云端占位',missing:'原件缺失或不可读',mismatch:'内容不符',unchecked:'待校验',reconnected:'已重连'};
          const issues = Object.entries(library.health).filter(([,count])=>count>0)
            .map(([key,count])=>labels[key]+' '+numbers.format(count));
          if (issues.length) {
            const health = element('span','storage-detail',issues.join(' · '));
            if (library.health.missing || library.health.mismatch) health.classList.add('storage-error');
            label.append(health);
          }
        }
        const ai = snapshot.analysis?.find(item=>item.id===library.id);
        if (ai?.count) {
          const clean = button('清理智能整理缓存','outline-button',()=>{
            if (busy) return;
            clearLibrary = library.id;
            confirmTitle.textContent = '清理智能整理缓存？';
            confirmationText.textContent = '将移除「'+library.name+'」的 '+numbers.format(ai.count)+' 份缓存和分析断点。保留原件、标签及 AI 整理建议任务。再次分析可能会产生 API 费用。';
            confirmation.showModal();
          });
          clean.disabled = busy;
          label.append(element('span','storage-detail','智能整理 · '+numbers.format(ai.count)+' 份识别结果 · '+formatBytes(ai.bytes)),clean);
        }
        row.append(label, element('strong', 'storage-library-size', library.loaded ? formatBytes(library.bytes) : '—'));
        return row;
      }));
      empty.hidden = busy || rows.length > 0;
      hint.hidden = rows.length === 0;
    }

    function message(text = '', error = false) {
      notice.textContent = text;
      notice.hidden = !text;
      notice.classList.toggle('storage-error', error);
    }

    async function load(clearCache = false,id) {
      if (busy) return;
      busy = true;
      message(clearCache ? '正在清理缓存…' : '');
      render();
      try {
        let removed;
        if (clearCache && id) {
          removed = await bridge.clearCuration(id);
          if (!removed || removed.ok === false) throw new Error(removed?.message || '清理分析缓存失败。');
          try { localStorage.removeItem('jiancang.curation.resume.v1.'+id); } catch {}
        }
        const response = await (clearCache && !id ? bridge.clearThumbnailStorage() : bridge.storageStatus());
        if (!response?.ok) throw new Error(response?.message || '操作未完成，请重试。');
        const stats = await bridge.curationStorage?.().catch(()=>null);
        snapshot = {...response,analysis:stats?.libraries};
        if (removed) {
          message('已清理 '+removed.count+' 份智能整理缓存。');
        } else if (clearCache) {
          const { removedBytes, failedCount } = response.cache;
          const text = `已清理 ${formatBytes(removedBytes)} 缓存。`;
          message(failedCount ? `${text} 仍有 ${numbers.format(failedCount)} 项暂时占用，请稍后重试。` : text, !!failedCount);
          notify(text);
        }
      } catch (error) {
        message(error.message || '无法读取存储信息，请重试。', true);
      } finally {
        busy = false;
        render();
      }
    }

    dialog.addEventListener('cancel', event => { if (busy && snapshot) event.preventDefault(); });
    return {
      open() {
        if (dialog.open) return;
        snapshot = undefined;
        dialog.showModal();
        void load();
      },
    };
  };
})();
