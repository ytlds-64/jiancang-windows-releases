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

  const tagKey = tag => canonical(tag.normalize('NFC').trim().toLowerCase());
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const bump = (counts, key) => counts.set(key, 1 + (counts.get(key) || 0));
  function bucket(map, key) {
    if (!map.has(key)) map.set(key, new Map());
    return map.get(key);
  }

  function vocabulary(byTag) {
    const terms = new Set(byTag.keys());
    for (const [alias, key] of aliases) if (byTag.has(key)) terms.add(alias);
    const prefixes = new Map();
    for (const term of terms) {
      const n = [...term].length;
      if (n < 2 || n > 32) continue;
      if (!prefixes.has(term[0])) prefixes.set(term[0], []);
      prefixes.get(term[0]).push(term);
    }
    for (const options of prefixes.values()) options.sort((a, b) => b.length - a.length);
    return prefixes;
  }

  function metadataHits(asset, prefixes) {
    const text = ((asset.name || '').slice(0, 128) + ' ' + (asset.note || '').slice(0, 256)).normalize('NFC').toLowerCase();
    const latin = c => c && /[a-z0-9]/.test(c);
    const hits = new Set();
    for (let i = 0; i < text.length && hits.size < 8; i++) {
      const options = prefixes.get(text[i]);
      if (!options || (latin(text[i]) && latin(text[i - 1]))) continue;
      for (const word of options) {
        if (!text.startsWith(word, i)) continue;
        const end = i + word.length;
        if (latin(text[end - 1]) && latin(text[end])) continue;
        hits.add(word);
        i = end - 1;
        break;
      }
    }
    return [...hits];
  }

  // Each registration has its own vocabulary and examples, even in the all-libraries view.
  function recommendations(assets, collections, canFile, limit = 100, tagsOnly = false) {
    const groups = new Map(collections.map(folder => [folder.id, folder]));
    const libraries = new Map(), samples = new Map(), popular = new Map();
    const pending = [];
    for (const asset of assets) {
      if (asset.trashed) continue;
      const lib = asset.sourceLibraryId;
      if (!asset.collectionIds.length || !asset.tags?.length) {
        if (tagsOnly === Boolean(asset.collectionIds.length) && canFile(asset)) pending.push(asset);
        continue;
      }
      const ids = new Set(asset.collectionIds.filter(id => id.startsWith(lib + ':') && groups.has(id)));
      if (!ids.size) continue;
      if (!libraries.has(lib)) libraries.set(lib, { byTag: new Map(), spellings: new Map() });
      const { byTag, spellings } = libraries.get(lib);
      for (const id of ids) bump(samples, id);
      const seen = new Set();
      for (const tag of asset.tags) {
        const key = tagKey(tag);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        bump(bucket(spellings, key), tag);
        const weights = bucket(byTag, key);
        for (const id of ids) bump(weights, id);
      }
    }
    if (!pending.length) return [];
    for (const { byTag, spellings } of libraries.values()) {
      for (const [key, weights] of byTag) {
        const name = [...spellings.get(key)].sort(([a, left], [b, right]) => right - left || compareText(a, b))[0][0];
        for (const [id, count] of weights) {
          if (count < 2 || count * 2 < samples.get(id)) continue;
          if (!popular.has(id)) popular.set(id, []);
          popular.get(id).push({ name, count });
        }
      }
    }
    for (const tags of popular.values()) tags.sort((a, b) => b.count - a.count || compareText(a.name, b.name));
    const results = [];
    pending.sort((a, b) => compareText(b.importedAt || '', a.importedAt || '') || compareText(a.id, b.id));
    for (const asset of pending) {
      if (results.length >= limit) break;
      const index = libraries.get(asset.sourceLibraryId);
      if (!index) continue;
      if (tagsOnly) {
        // Prefer the best-supported common tag, independent of collection order.
        const [id] = asset.collectionIds.filter(id => id.startsWith(asset.sourceLibraryId + ':') && popular.has(id))
          .sort((a, b) => popular.get(b)[0].count / (samples.get(b) + 2) - popular.get(a)[0].count / (samples.get(a) + 2)
            || compareText(a, b));
        if (id) results.push({ asset, collection: groups.get(id), evidence: [], samples: samples.get(id),
          suggestions: popular.get(id).slice(0, 3) });
        continue;
      }
      const tags = asset.tags || [];
      // Use weaker text evidence only when no tag matches a collection.
      // A tie between tagged folders should still require a human decision.
      const tagMatch = tags.some(tag => index.byTag.has(tagKey(tag)));
      const terms = tagMatch ? tags : metadataHits(asset, index.prefixes ??= vocabulary(index.byTag));
      const scores = new Map();
      for (const key of new Set(terms.map(tagKey))) {
        for (const [id, count] of index.byTag.get(key) || []) {
          // Number of matching terms dominates. Reward prevalence and repeated use.
          const score = 100000 + Math.floor(count * 100 / (samples.get(id) + 2));
          scores.set(id, (scores.get(id) || 0) + score);
        }
      }
      let best, high = 0;
      for (const [id, score] of scores) {
        if (score > high) { best = id; high = score; }
        else if (score === high) best = undefined;
      }
      if (!best) continue;
      const evidence = terms.filter(tag => index.byTag.get(tagKey(tag))?.has(best));
      const existing = new Set(tags.map(tagKey));
      const suggestions = (popular.get(best) || []).filter(tag => !existing.has(tagKey(tag.name))).slice(0, 3);
      results.push({ asset, collection: groups.get(best), evidence, evidenceSource: tagMatch ? 'tags' : 'metadata',
        samples: samples.get(best), suggestions });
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
