'use strict';
(() => {
  const labels = {
    cloud: '云端占位', missing: '原件路径缺失', mismatch: '原件内容不符',
    unreadable: '本机暂不可读', unchecked: '待校验', oversized: '超过单次校验上限',
    reconnected: '已在本机自动重连', verified: '内容校验通过',
  };
  const actions = {
    mismatch: '先保留两份文件，核对内容后再处理。不要用同名文件覆盖原件。',
    missing: '先连接存放原件的磁盘，再运行检查。仅自动重连内容一致的文件。',
    unreadable: '确认本机有读取权限，关闭占用文件的应用后再检查。',
    cloud: '可取回当前筛选中的云端原件，下载完成后重新检查。',
    preview: '先等待预览同步。若仍缺失，请在有原件的设备上补齐预览。',
    oversized: '单个文件超过 1 GiB，本次未校验，请单独核对原件。',
  };
  const cache = new WeakMap();
  function summarize(library) {
    if (library && cache.has(library)) return cache.get(library);
    const report = { total: 0, matched: 0, unverified: 0, disconnected: 0, cloud: 0, oversized: 0, reconnected: 0, rows: [], byStatus: Object.create(null) };
    for (const asset of library?.assets ?? []) {
      if (asset.trashed || asset.kind === 'link') continue;
      const code = Object.hasOwn(labels, asset.originalHealth) ? asset.originalHealth : (asset.available ? 'unchecked' : 'missing');
      const problem = ['missing','mismatch','unreadable'].includes(code);
      if (problem) report.disconnected++;
      else if (code === 'cloud') report.cloud++;
      else if (code === 'oversized') report.oversized++;
      else if (code === 'unchecked') report.unverified++;
      else report.matched++;
      if (code === 'reconnected') report.reconnected++;
      const preview = ['image','video'].includes(asset.kind) && asset.syncPreview !== 'present';
      report.byStatus[code] = (report.byStatus[code] || 0) + 1;
      if (preview) report.byStatus.preview = (report.byStatus.preview || 0) + 1;
      const ext = asset.extension ? '.' + asset.extension : '';
      const title = asset.name || '未命名素材';
      const name = title.toLowerCase().endsWith(ext.toLowerCase()) ? title : title + ext;
      const status = [labels[code], preview && (asset.syncPreview === 'placeholder' ? '预览待接收' : '未发现同步预览')].filter(Boolean).join(' · ');
      report.rows.push({ asset, code, problem, preview, name, status });
    }
    report.total = report.rows.length;
    if (library) cache.set(library, report);
    return report;
  }
  function filter(report, mode, query) {
    const term = query.trim().toLowerCase();
    if (!term && mode === 'all') return report.rows;
    return report.rows.filter(r => (!term || r.name.toLowerCase().includes(term)) &&
      (mode === 'all' || (mode === 'issues' && r.problem) || (mode === 'preview' && r.preview) || mode === r.code));
  }
  function problems(rows) {
    return rows.filter(r => r.problem).map(({ asset, name, code }) => {
      const safe = /[\\/:?@#%&=\x00-\x1f\x7f\u2028\u2029]|www\./i.test(name) ? '素材名称已隐藏' : [...name].slice(0,160).join('');
      const hash = /^[0-9a-f]{64}$/.test(asset.id) ? asset.id.slice(0,10) : '';
      return [safe, hash, labels[code]].filter(Boolean).join(' · ');
    });
  }
  function shortcuts(report) {
    return Object.keys(actions).filter(mode => report.byStatus[mode]).map(mode => ({
      mode, label: labels[mode] || '预览待处理', count: report.byStatus[mode],
    }));
  }
  const api = { summarize, filter, problems, shortcuts, advice: mode => actions[mode] || '' };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.syncHealthTools = api;
})();
