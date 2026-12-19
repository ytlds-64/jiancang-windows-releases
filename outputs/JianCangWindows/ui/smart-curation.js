'use strict';

// Metadata-only helpers, shared by tag management, visual filters and import reminders.
(() => {
  const facets = {
    构图: ['中心构图', '三分法', '对称构图', '对角线构图', '框架构图', '留白'],
    景别: ['特写', '近景', '中景', '全景', '远景'],
    光线: ['自然光', '逆光', '侧光', '顶光', '柔光', '硬光'],
    氛围: ['温暖', '宁静', '清新', '复古', '梦幻', '冷峻'],
  };
  const equivalents = [
    ['暖色', '暖色调', '暖调'], ['冷色', '冷色调', '冷调'],
    ['中心构图', '居中构图', '中央构图'], ['三分法', '三分构图', '三分法构图'],
    ['对称构图', '对称式构图'], ['对角线构图', '斜线构图'],
    ['框架构图', '框式构图'], ['留白', '留白构图'], ['逆光', '逆光照明'],
    ['柔光', '柔和光线', '柔和光'], ['硬光', '硬质光'], ['自然光', '自然光线'],
    ['高角度', '高机位拍摄'], ['低角度', '低机位拍摄'], ['黑白', '黑白色调'],
    ['复古', '复古风', '复古风格'], ['极简', '极简风', '极简主义'],
  ];
  const variants = {
    中心构图: ['中心对称', '画面中央'], 对称构图: ['左右对称', '轴对称'],
    三分法: ['三分线'], 柔光: ['柔和的光', '柔和的自然光'],
    自然光: ['日光', '阳光', '窗光'], 温暖: ['暖色', '暖调', '温馨'],
    宁静: ['安静', '静谧', '恬静'], 清新: ['清爽'], 梦幻: ['朦胧'],
    冷峻: ['冷色', '冷调'], 特写: ['大特写', '细节镜头'],
  };
  const aliases = new Map(equivalents.flatMap(family => family.map(tag => [tag, family[0]])));
  const canonical = tag => aliases.get(tag) || tag;
  const terms = new Map(Object.values(facets).flat().map(term => [
    term, [...(equivalents.find(group => group[0] === term) || [term]), ...(variants[term] || [])],
  ]));

  function normalize(filters) {
    return Object.fromEntries(Object.keys(facets).filter(key => facets[key].includes(filters?.[key]))
      .map(key => [key, filters[key]]));
  }

  function matches(asset, filters) {
    const text = [asset.name, asset.note, ...(asset.tags || [])].join(' ');
    return Object.values(filters).every(term => terms.get(term)?.some(value => text.includes(value)));
  }

  function merges(tags) {
    const counts = new Map(tags.map(tag => [tag.name, tag.count]));
    const proposals = new Map();
    for (const family of equivalents) {
      const used = family.filter(tag => counts.has(tag)).sort((a, b) => counts.get(b) - counts.get(a));
      for (const source of used.slice(1)) proposals.set(source, used[0]);
    }
    return proposals;
  }

  function recommendations(assets, collections, canFile, limit = 100) {
    const groups = new Map(collections.map(folder => [folder.id, folder]));
    const byTag = new Map();
    const pending = [];
    for (const asset of assets) {
      if (asset.trashed || !asset.tags?.length) continue;
      if (!asset.collectionIds.length) {
        if (canFile(asset)) pending.push(asset);
        continue;
      }
      for (const key of new Set(asset.tags.map(canonical))) {
        if (!byTag.has(key)) byTag.set(key, new Map());
        const weights = byTag.get(key);
        for (const id of asset.collectionIds) {
          if (groups.has(id)) weights.set(id, (weights.get(id) || 0) + 1);
        }
      }
    }
    const results = [];
    for (const asset of pending.sort((a, b) => (b.importedAt || '').localeCompare(a.importedAt || ''))) {
      if (results.length >= limit) break;
      const scores = new Map();
      for (const key of new Set(asset.tags.map(canonical))) {
        for (const [id, count] of byTag.get(key) || []) {
          if (id.startsWith(asset.sourceLibraryId + ':')) scores.set(id, (scores.get(id) || 0) + 10 + Math.min(count, 5));
        }
      }
      const best = [...scores].sort(([a, left], [b, right]) => right - left || a.localeCompare(b))[0]?.[0];
      if (!best) continue;
      const evidence = asset.tags.filter(tag => byTag.get(canonical(tag))?.has(best));
      results.push({ asset, collection: groups.get(best), evidence });
    }
    return results;
  }

  // A strict, local-only preview comparison. With at most seven differing bits one byte must match.
  function hasSimilar(imported, records) {
    const bins = new Map();
    const previews = new Set();
    const valid = row => /^[0-9a-f]{16}$/i.test(row.visualHash) && row.aspect > 0;
    for (const row of imported) {
      if (row.previewHash) {
        if (previews.has(row.previewHash)) return true;
        previews.add(row.previewHash);
      }
      if (!valid(row) || row.flat) continue;
      for (let i = 0; i < 16; i += 2) {
        const key = i + ':' + row.visualHash.slice(i, i + 2);
        if (!bins.has(key)) bins.set(key, []);
        bins.get(key).push(row);
      }
    }
    for (const row of records) {
      if (!imported.has(row) && previews.has(row.previewHash)) return true;
      if (!valid(row) || row.flat) continue;
      const checked = new Set();
      for (let i = 0; i < 16; i += 2) {
        for (const candidate of bins.get(i + ':' + row.visualHash.slice(i, i + 2)) || []) {
          if (candidate === row || checked.has(candidate) || candidate.registrationId !== row.registrationId) continue;
          checked.add(candidate);
          if (Math.abs(Math.log(candidate.aspect / row.aspect)) > 0.24) continue;
          if (candidate.colors?.length && row.colors?.length &&
              Math.hypot(...candidate.colors[0].map((channel, j) => channel - row.colors[0][j])) > 85) continue;
          let bits = BigInt('0x' + candidate.visualHash) ^ BigInt('0x' + row.visualHash);
          for (let remaining = 7; bits && remaining > 0; remaining--) bits &= bits - 1n;
          if (!bits) return true;
        }
      }
    }
    return false;
  }

  const api = { facets, normalize, matches, merges, recommendations, hasSimilar };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.jianCangCuration = api;
})();
