'use strict';
(() => {
  const labels = {
    cloud: '云端占位', missing: '原件路径缺失', mismatch: '原件内容不符',
    unreadable: '本机暂不可读', unchecked: '待校验', oversized: '超过单次校验上限',
    reconnected: '已在本机自动重连', verified: '内容校验通过',
  };
  const cache = new WeakMap();
  function summarize(library) {
    if (library && cache.has(library)) return cache.get(library);
    const report = { total: 0, matched: 0, unverified: 0, disconnected: 0, cloud: 0, oversized: 0, reconnected: 0, rows: [] };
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
  const api = { summarize, filter, problems };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.syncHealthTools = api;
})();
