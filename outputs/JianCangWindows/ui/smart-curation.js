'use strict';

// Metadata-only helpers, shared by tag management, visual filters and import reminders.
(() => {
  const facets = {
    构图: ['中心构图', '三分法', '对称构图', '对角线构图', '框架构图', '留白', '引导线构图'],
    景别: ['特写', '近景', '中景', '全景', '远景'],
    光线: ['自然光', '逆光', '侧光', '顶光', '柔光', '硬光'],
    氛围: ['温暖', '宁静', '清新', '复古', '梦幻', '冷峻'],
    视角: ['俯拍', '仰拍', '平视', '高角度', '低角度'],
    场景: ['室内', '户外', '街景', '海边', '夜景', '森林'],
    色调: ['暖色', '冷色', '黑白', '高饱和', '低饱和'],
  };
  const equivalents = [
    ['暖色', '暖色调', '暖调'], ['冷色', '冷色调', '冷调'],
    ['中心构图', '居中构图', '中央构图'], ['三分法', '三分构图', '三分法构图'],
    ['对称构图', '对称式构图'], ['对角线构图', '斜线构图'],
    ['框架构图', '框式构图'], ['留白', '留白构图'], ['逆光', '逆光照明'],
    ['柔光', '柔和光线', '柔和光'], ['硬光', '硬质光'], ['自然光', '自然光线'],
    ['高角度', '高机位拍摄'], ['低角度', '低机位拍摄'], ['黑白', '黑白色调'],
    ['人像', '肖像'], ['户外', '室外'], ['侧光', '侧面光'],
    ['俯拍', '俯视拍摄', '俯视视角'], ['仰拍', '仰视拍摄', '仰视视角'],
    ['平视', '平视视角', '平拍'], ['高饱和', '高饱和度'], ['低饱和', '低饱和度'],
    ['引导线构图', '引导线式构图'], ['特写', '特写镜头'], ['近景', '近景镜头'],
    ['胶片感', '胶片质感'], ['逆光人像', '逆光肖像'],
    ['白裙', '白裙子', '白色裙子'], ['黑发', '黑色头发'], ['唱片店', '唱片行'],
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

  const tagKey = tag => canonical(tag.normalize('NFKC').trim().toLowerCase());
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

  function metadataHits(asset, prefixes, precise = false) {
    const text = ((asset.name || '').slice(0, 128) + ' ' + (asset.note || '').slice(0, 256)).normalize('NFKC').toLowerCase();
    const latin = c => c && /[a-z0-9]/.test(c);
    const hits = new Set();
    for (let i = 0; i < text.length && hits.size < 8; i++) {
      const options = prefixes.get(text[i]);
      if (!options || (latin(text[i]) && latin(text[i - 1]))) continue;
      for (const word of options) {
        if (!text.startsWith(word, i)) continue;
        const end = i + word.length;
        if (latin(text[end - 1]) && latin(text[end])) continue;
        if (!precise || !/(?:没有|并非|不是|无|非|不含|not |no |without )$/u.test(text.slice(Math.max(0, i - 12), i))) hits.add(word);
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

  // Never derive a post from filenames. Only the gallery's validated URL
  // parser can link two images, and then only inside one registration.
  function postGroups(assets, postKey) {
    const groups = new Map();
    if (!postKey) return groups;
    for (const asset of assets) {
      if (asset.trashed || asset.importing || !asset.sourceURL || (asset.kind !== 'image' && asset.extension !== 'livp')) continue;
      const post = postKey(asset.sourceURL);
      if (!post) continue;
      const key = JSON.stringify([asset.sourceLibraryId, post]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(asset);
    }
    return groups;
  }

  function representative(members, postKey) {
    const order = typeof window === 'undefined' ? require('./photo-stacks.js').inPostOrder : window.jianCangPostOrder;
    return order ? order(members, postKey(members[0].sourceURL))[0] : members[0];
  }

  function analysisTargets(selected, features, postKey, known = selected) {
    const skip = new Set(features.keys());
    if (postKey) {
      const cached = postGroups(known.filter(a => features.has(a.id)), postKey);
      for (const [key, members] of postGroups(selected, postKey)) {
        const first = cached.has(key) ? null : representative(members, postKey);
        for (const item of members) if (item !== first) skip.add(item.id);
      }
    }
    return selected.filter(a => !skip.has(a.id));
  }

  function withPostHints(assets, features, postKey) {
    if (!postKey || !features.size) return features;
    const result = new Map(features);
    for (const members of postGroups(assets, postKey).values()) {
      const cached = members.filter(item => features.has(item.id));
      if (!cached.length) continue;
      const source = features.get(representative(cached, postKey).id);
      for (const item of members) {
        // Ephemeral tags only. Never cache a sibling's title or caption as
        // observed evidence, or count it as a second vote for a new topic.
        if (!features.has(item.id)) result.set(item.id, { tags: source.tags || [], inherited: true });
      }
    }
    return result;
  }

  function parseRule(raw) {
    const split = value => {
      const input = Array.isArray(value) ? value : (value || '').split(/[,，、\n]/u);
      const words = new Map();
      for (const text of input) {
        const value = text.trim();
        if (!value) continue;
        if ([...value].length > 32 || /[\p{Cc}\p{Cs}]/u.test(value)) throw new Error('每个词最多 32 字，请检查输入。');
        if (!words.has(tagKey(value))) words.set(tagKey(value), value);
      }
      if (words.size > 12) throw new Error('每栏最多 12 个词。');
      return [...words.values()];
    };
    const required = split(raw.required), excluded = split(raw.excluded), tags = split(raw.tags);
    const blocked = new Set(excluded.map(tagKey));
    if ([...required, ...tags].some(term => blocked.has(tagKey(term)))) throw new Error('排除词不能与必含词或建议标签相同。');
    return required.length || excluded.length || tags.length ? { required, excluded, tags } : null;
  }

  function eligible(rule, terms) {
    return !rule || rule.required.every(word => terms.has(tagKey(word))) && !rule.excluded.some(word => terms.has(tagKey(word)));
  }

  // Model output is deliberately independent of the catalogue. Rebuild the
  // ranking with today's folders, tagged examples and local decisions.
  function assisted({ library, assets, collections, canFile, pathFor, tagsOnly = false, mode = 'hybrid',
    features = new Map(), history = [], collectionRules = new Map(), postKey }) {
    const own = assets.filter(a => a.sourceLibraryId === library && !a.trashed);
    const folders = new Map(collections.filter(c => c.id.startsWith(library + ':')).map(c => [c.id, c]));
    const rules = mode === 'ai' ? [] : recommendations(own, [...folders.values()], canFile, Infinity, tagsOnly);
    if (mode === 'rules') return rules;
    features = withPostHints(own, features, postKey);
    const custom = new Map(), byTerm = new Map();
    const vocabularyKeys = new Set([...termsForStyle, '人像', '胶片感']);
    for (const [id, entry] of collectionRules) {
      if (!folders.has(id)) continue;
      let rule;
      try { rule = parseRule(entry); } catch { continue; }
      if (!rule) continue;
      custom.set(id, rule);
      for (const term of rule.required) bucket(byTerm, tagKey(term)).set(id, true);
      for (const term of [...rule.required, ...rule.excluded]) vocabularyKeys.add(tagKey(term));
    }
    const prefixes = vocabulary(vocabularyKeys);
    const local = new Map(rules.map(row => [row.asset.id, row]));
    const examples = new Map(), paths = new Map(), names = new Map(), samples = new Map();
    const signals = new Map(), themes = new Map(), preferred = new Map(), disliked = new Map();
    const tagVotes = new Map(), rejected = new Map(), blockedTags = new Map(), spellings = new Map();
    const words = values => [...new Set(values.filter(Boolean).map(tagKey).filter(Boolean))];
    const vote = (index, term, id, value) => {
      const map = bucket(index, term);
      map.set(id, (map.get(id) || 0) + value);
    };
    for (const c of folders.values()) {
      for (const token of words(pathFor(c).split(/[\s/、·,，_-]+/u).concat(c.name))) {
        bucket(paths, token).set(c.id, tagKey(c.name) === token ? 8 : 3);
      }
      if (!c.parentId || c.parentId === 'library:' + library) names.set(tagKey(c.name), c.id);
    }
    const pending = [];
    for (const a of own) {
      const filed = a.collectionIds.length > 0;
      const visual = features.get(a.id);
      const existing = words(a.tags || []);
      for (const name of a.tags || []) bump(bucket(spellings, tagKey(name)), name);
      if (filed && existing.length) {
        for (const id of a.collectionIds) {
          if (!folders.has(id)) continue;
          bump(samples, id);
          for (const term of existing) bump(bucket(examples, term), id);
        }
      }
      if (filed !== tagsOnly || filed && existing.length || !canFile(a)) continue;
      if (!local.has(a.id) && a.kind !== 'image' && a.extension !== 'livp') continue;
      const source = local.get(a.id);
      const recognized = visual && !visual.inherited ?
        metadataHits({ name: visual.title, note: visual.reason }, prefixes, true) : [];
      const hints = custom.size && mode !== 'ai' ? metadataHits(a, prefixes, true) : [];
      const terms = words([visual?.topic, ...(visual?.tags || []), ...recognized, ...hints, ...(mode === 'ai' ? [] : existing),
        ...(source?.evidence || []), ...(tagsOnly && mode !== 'ai' ? a.collectionIds.map(id => 'folder:' + id) : [])]);
      signals.set(a.id, terms);
      pending.push(a);
      if (filed || visual?.inherited) continue;
      // Use an explicit subject, not a generic style such as "自然光", as a theme.
      const topic = visual?.topic || (mode !== 'ai' && a.tags?.[0]);
      if (!topic || [...topic].length < 2 || [...topic].length > 32 || /[\p{Cc}\p{Cs}/\\]/u.test(topic) ||
          /^(图片|照片|素材|未分类|其他|未知|暂无|无主题)$/u.test(topic) || termsForStyle.has(tagKey(topic))) continue;
      const key = tagKey(topic);
      if (!themes.has(key)) themes.set(key, { id: 'theme:' + key, create: true, name: topic.trim(), count: 0 });
      themes.get(key).count++;
    }
    const display = new Map();
    for (const [key, counts] of spellings) {
      display.set(key, [...counts].sort(([a, x], [b, y]) => y - x || compareText(a, b))[0][0]);
    }
    const resolve = target => target?.id || (target?.name && (names.get(tagKey(target.name)) || 'theme:' + tagKey(target.name)));
    for (const event of history) {
      if (event?.library !== library || !Array.isArray(event.terms) ||
          ![event.terms, event.tags || [], event.rejectedTags || []].every(items =>
            Array.isArray(items) && items.every(term => typeof term === 'string')) ||
          ![event.accepted, event.declined].every(item => !item || typeof item.id === 'string' || typeof item.name === 'string')) continue;
      const yes = resolve(event.accepted), no = resolve(event.declined);
      if (no) bucket(rejected, event.id).set(no, true);
      if (yes) rejected.get(event.id)?.delete(yes);
      for (const tag of event.rejectedTags || []) bucket(blockedTags, event.id).set(tagKey(tag), true);
      for (const tag of event.tags || []) blockedTags.get(event.id)?.delete(tagKey(tag));
      for (const term of words(event.terms)) {
        if (yes) vote(preferred, term, yes, no ? 10 : 4);
        if (no) vote(disliked, term, no, -9);
        for (const tag of event.tags || []) vote(tagVotes, term, tag, 3);
        for (const tag of event.rejectedTags || []) vote(tagVotes, term, tag, -5);
      }
    }
    const result = [];
    for (const asset of pending) {
      const rule = local.get(asset.id), visual = features.get(asset.id);
      const terms = signals.get(asset.id);
      const observed = new Set(terms);
      const ranked = new Map(), labels = new Map();
      const add = (id, score, reason, signal) => {
        const folder = folders.get(id);
        if (!folder || rejected.get(asset.id)?.has(id) || !eligible(custom.get(id), observed)) return;
        if (!ranked.has(id)) ranked.set(id, { collection: folder, score: 0, reasons: new Set(), signals: new Set() });
        const item = ranked.get(id);
        item.score += score;
        if (reason) item.reasons.add(reason);
        if (signal) item.signals.add(signal);
      };
      const known = new Set(words(asset.tags || []));
      const label = (name, score, source, count) => {
        const key = tagKey(name);
        if (known.has(key) || blockedTags.get(asset.id)?.has(key)) return;
        const previous = labels.get(key);
        labels.set(key, { name: previous?.name || display.get(key) || (aliases.has(key) ? key : name), score: score + (previous?.score || 0),
          source: previous?.source || source, count: previous?.count ?? count });
      };
      if (!tagsOnly) {
        const matches = new Set();
        for (const term of terms) for (const id of byTerm.get(term)?.keys() || []) matches.add(id);
        for (const id of matches) add(id, 25, '符合集合规则「' + custom.get(id).required.join('、') + '」', 'rule');
      }
      if (rule && !tagsOnly) add(rule.collection.id, 6, (rule.evidenceSource === 'tags' ? '标签' : '名称或备注') +
        '匹配「' + rule.evidence.join('、') + '」');
      for (const term of terms) {
        if (!tagsOnly && (mode !== 'ai' || visual)) {
          for (const [id, weight] of paths.get(term) || []) add(id, weight, '路径含「' + term + '」', 'path');
          for (const [id, n] of examples.get(term) || []) add(id, 2 + 5 * n / (samples.get(id) + 1),
            '集合内 ' + n + ' 项标有「' + term + '」', 'sample:' + term);
          for (const [id, weight] of preferred.get(term) || []) add(id, Math.min(16, weight), '参考已采纳的选择');
          for (const [id, weight] of disliked.get(term) || []) add(id, Math.max(-18, weight), '已按反馈降低排序');
        }
        for (const [tag, weight] of tagVotes.get(term) || []) label(tag, weight, '历史选择');
      }
      const topic = visual?.topic || (mode !== 'ai' && asset.tags?.[0]);
      const theme = topic && themes.get(tagKey(topic));
      if (!tagsOnly && theme?.count >= 2 && !names.has(tagKey(theme.name)) && !rejected.get(asset.id)?.has(theme.id)) {
        const delta = terms.reduce((sum, term) => sum + (preferred.get(term)?.get(theme.id) || 0) +
          (disliked.get(term)?.get(theme.id) || 0), 0);
        ranked.set(theme.id, { collection: theme, score: 4 + delta,
          reasons: new Set([theme.count + ' 项共享主题「' + theme.name + '」']) });
      }
      const candidates = [...ranked.values()].filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || compareText(a.collection.id, b.collection.id));
      const collection = tagsOnly ? rule?.collection || folders.get(asset.collectionIds.find(id => folders.has(id))) :
        candidates[0]?.collection;
      if (tagsOnly && !collection) continue;
      if (rule && rule.collection === collection) {
        for (const tag of rule.suggestions) label(tag.name, 2, '常用标签', tag.count);
      }
      const activeRule = custom.get(collection?.id);
      if (activeRule && eligible(activeRule, observed)) {
        for (const tag of activeRule.tags) label(tag, 5, '集合规则');
      }
      for (const tag of visual?.tags || []) label(tag, 3, visual.inherited ? '同帖参考' : 'AI');
      if (visual && !visual.inherited) {
        const recognized = metadataHits({ name: visual.title, note: visual.reason }, prefixes, true);
        for (const tag of recognized) if (!labels.has(tagKey(tag))) label(tag, 2, '画面描述');
      }
      const suggestions = [...labels.values()].filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
      const reason = [visual?.inherited && '同帖参考', visual?.reason && '画面 · ' + visual.reason,
        tagsOnly ? rule && '参考集合内 ' + rule.samples + ' 份已标注素材' :
          [...(candidates[0]?.reasons || [])].slice(0, 3).join('，')].filter(Boolean).join('　');
      result.push({ asset, collection, suggestions, candidates, terms, visual, reason,
        evidence: [...terms, ...(rule?.evidence || [])], samples: rule?.samples || 0 });
    }
    return result.sort((a, b) => Number(local.has(b.asset.id)) - Number(local.has(a.asset.id)) ||
      compareText(b.asset.importedAt || '', a.asset.importedAt || '') || compareText(a.asset.id, b.asset.id));
  }
  const termsForStyle = new Set(Object.values(facets).flat().map(tagKey));

  // Review the evidence for a proposal. Do not treat the ranking score
  // (which can include user feedback) as a model confidence percentage.
  function reviewGroup(row, tagsOnly) {
    if (row.visual?.inherited) return 'post';
    if (tagsOnly) {
      return row.suggestions.some(t => t.count >= 2 && 2 * t.count >= row.samples) ? 'supported' : 'check';
    }
    if (row.candidates) {
      const [top, runner] = row.candidates;
      return top?.signals?.size >= 2 && top.score !== runner?.score ? 'supported' : 'check';
    }
    return row.samples > 0 && new Set(row.evidence.map(tagKey)).size >= 2 ? 'supported' : 'check';
  }

  function reviewQuery(query) {
    const normalize = text => (text || '').normalize('NFKC').toLowerCase();
    const words = normalize(query).split(/[\s,、]+/u).filter(Boolean);
    return (row, path) => {
      if (!words.length) return true;
      const fields = [row.asset.name, path, row.reason, ...(row.asset.tags || []), ...row.evidence,
        ...row.suggestions.map(tag => tag.name)].map(normalize);
      return words.every(word => fields.some(value => value.includes(word)));
    };
  }

  // A collection is an exclusive destination, while suggested tags are additive.
  // In the completion tab the collection identifies the sample set, not a change.
  function selectable(row, tagsOnly) {
    return !!(!tagsOnly && row.collection || row.suggestions.length && (row.asset.tags?.length || 0) < 256);
  }

  function selectionState(selected, rows, tagsOnly) {
    let eligible = 0, full = 0, picked = 0;
    for (const row of rows) {
      if (!selectable(row, tagsOnly)) continue;
      eligible++;
      const tags = selected.get(row.asset.id);
      if (!tags) continue;
      picked++;
      if (tags.size + (row.asset.tags?.length || 0) >= 256 || row.suggestions.every(t => tags.has(t.name))) full++;
    }
    return { eligible, picked, full };
  }

  function selectMatching(selected, matches, action, limit = Infinity, tagsOnly = false, postKey) {
    if (action === 'same-post') {
      // Expand only groups anchored inside the current filter. Manual tag
      // choices on existing rows and all selections outside it stay intact.
      const peers = new Set();
      for (const members of postGroups(matches.map(row => row.asset), postKey).values()) {
        if (!members.some(asset => selected.has(asset.id))) continue;
        for (const asset of members) if (!selected.has(asset.id)) peers.add(asset.id);
      }
      return selectMatching(selected, matches.filter(row => peers.has(row.asset.id)), 'select', limit, tagsOnly);
    }
    if (action === 'keep') {
      const ids = new Set(matches.map(row => row.asset.id));
      for (const id of selected.keys()) if (!ids.has(id)) selected.delete(id);
      return true;
    }
    const edits = new Map();
    for (const row of matches) {
      const { asset, suggestions } = row;
      const id = asset.id;
      if (action === 'remove') { edits.set(id, null); continue; }
      if (!selectable(row, tagsOnly)) continue;
      const prior = selected.get(id);
      if (action !== 'select' && !prior) continue;
      const tags = new Set(prior);
      if (action === 'clear-tags') tags.clear();
      else if (action === 'select' || action === 'tags') {
        const capacity = 256 - (asset.tags?.length || 0);
        for (const tag of suggestions) {
          if (tags.size >= capacity) break;
          tags.add(tag.name);
        }
      } else continue;
      edits.set(id, tags.size || !tagsOnly && row.collection ? tags : null);
    }
    let size = selected.size;
    for (const [id, tags] of edits) size += Number(!!tags) - Number(selected.has(id));
    if (size > limit && size > selected.size) return false;
    for (const [id, tags] of edits) {
      if (tags) selected.set(id, tags);
      else selected.delete(id);
    }
    return true;
  }

  function shadeOf(hex) {
    if (typeof hex !== 'string' || !/^#[a-f\d]{6}$/i.test(hex)) return '';
    const [r, g, b] = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
    const top = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    const delta = top - low;
    const lightness = (top + low) / 2;
    if (lightness < 0.14) return 'black';
    if (delta < 0.105) return lightness > 0.84 ? 'white' : 'gray';
    const segment = top === r ? (g - b) / delta : top === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    const angle = (segment * 60 + 360) % 360;
    if (angle < 16 || angle >= 347) return 'red';
    if (angle < 43) return lightness < .405 && top < .73 && low > .045 ? 'brown' : 'orange';
    if (angle < 70) return 'yellow';
    if (angle < 151) return 'green';
    if (angle < 199) return 'cyan';
    if (angle < 257) return 'blue';
    if (angle < 290) return 'purple';
    return 'pink';
  }

  // Project the weighted palette onto either hue buckets or an exact-colour
  // tolerance predicate. Keep the denominator of all non-transparent pixels.
  function colorCoverage(row, filter = {}, matchesColor) {
    if (!Array.isArray(row?.paletteWeights) || !Array.isArray(row.palette)) return 0;
    const names = filter.colors?.length ? filter.colors : [filter.color];
    const matches = matchesColor || (hex => names.includes(shadeOf(hex)));
    let part = 0;
    const add = (hex, weight) => {
      if (Number.isFinite(weight) && weight > 0 && matches(hex)) part += weight;
    };
    row.palette.forEach((hex, index) => add(hex, row.paletteWeights[index]));
    for (const pair of row.colorTail || []) if (Array.isArray(pair)) add(pair[0], pair[1]);
    return Math.min(100, Math.round(part * 1000000) / 10000);
  }

  const colorNames = { brown: '棕色', red: '红色', orange: '橙色', yellow: '黄色', green: '绿色', cyan: '青色',
    blue: '蓝色', purple: '紫色', pink: '粉色', white: '白色', gray: '灰色', black: '黑色' };
  function dominant(record) {
    return colorNames[shadeOf(record?.primaryColor || record?.palette?.[0])] || '';
  }

  // Describe only observed attributes. OCR can include addresses, so it
  // participates in search, never in suggested filenames.
  function localCaption(asset, record) {
    const shape = asset.width > 0 && asset.height > 0
      ? asset.width === asset.height ? '方图' : asset.width > asset.height ? '横图' : '竖图' : '';
    const color = dominant(record);
    const terms = new Set();
    for (const tag of asset.tags || []) {
      const normalized = canonical(tag.normalize('NFKC').trim());
      if (normalized && normalized !== shape && normalized !== color) terms.add(normalized);
      if (terms.size >= 4) break;
    }
    const words = [...terms];
    const note = (asset.note || '').trim().split(/[。\r\n！？]/u, 1)[0];
    const topic = words.length ? words.join('、') : [...note].slice(0, 26).join('');
    const description = [shape, color && color + '为主', topic].filter(Boolean).join(' · ');
    if (!topic && !color) return { description: '', name: '' };
    const text = [color, topic, shape].filter(Boolean).join(' ')
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
    const name = [...text].slice(0, 48).join('').replace(/^[. ]+|[. ]+$/gu, '');
    return { description, name: /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '' : name };
  }

  // Compile once per submitted description, never once per thumbnail. The
  // caller passes only the current image's revision-checked local evidence.
  const lookups = [
    ['人像', '人物', 'portrait', 'people', 'person'], ['室内', 'indoor', 'indoors', 'interior'],
    ['户外', 'outdoor', 'outdoors'], ['海报', '宣传画', 'poster'], ['建筑', '楼宇', 'architecture'],
    ['夜景', '夜晚', 'night'], ['海边', '海滩', 'beach'], ['街景', 'street'], ['森林', 'forest'],
    ['暖色', 'warm tones', 'warm', '橙色', '红色', '黄色', '棕色'], ['冷色', 'cool tones', 'cool', '蓝色', '青色'],
    ['逆光', '背光', 'backlight', 'backlit'], ['自然光', '窗光', 'natural light'], ['柔光', '柔和的光', 'soft light'],
    ['侧光', 'side light'], ['硬光', 'hard light'], ['高角度', '高机位', 'high angle'],
    ['低角度', '低机位', 'low angle'], ['俯拍', '俯视', 'overhead'], ['仰拍', '仰视'], ['平视', 'eye level'],
    ['中心构图', '居中', '画面中央', 'centered composition'], ['三分法', 'rule of thirds'],
    ['对称构图', '左右对称', 'symmetry'], ['复古', '怀旧', 'vintage', 'retro'], ['胶片感', 'film look'],
    ['白裙','白色裙子','白裙子'], ['黑发','黑色头发'], ['唱片店','唱片行'], ['客厅','起居室','living room'],
    ['女生','女孩','女性','女人','girl','woman'], ['沙发','sofa','couch'],
    ['最近一周','近一周','近7天','最近七天'], ['最近一个月','近一个月','近30天','最近一个月内'], ['收藏','已收藏'],
    ['竖图', '竖版', '竖屏', 'vertical'], ['横图', '横版', '横屏', 'horizontal'],
  ];
  const searchNames = new Map();
  for (const [name, ...other] of [...Object.values(facets).flat().map(x => [x]), ...lookups]) {
    const family = equivalents.find(group => group[0] === name) || [name];
    const phrases = [...new Set([...family, ...other])];
    for (const phrase of phrases) searchNames.set(phrase, phrases);
  }
  for (const [en, zh] of Object.entries(colorNames)) {
    searchNames.set(zh, [zh, en]);
    searchNames.set(en, [zh, en]);
  }
  const longestFirst = [...searchNames.keys()].sort((a, b) => b.length - a.length);
  const filler = /^(?:请帮我|帮我|我想|找一下|找出|找找|查找|搜索|找|一些|几张|图片|素材|的|和|与|风格|穿着|穿|站在|坐在|(?:find|a|the|an|and|of|with|show|me|some|images?)\b|[\s，。、,;；]+)/u;
  const negative = /^(?:-|不要|不含|排除|去掉|没有|非|(?:without|not)\b)/u;
  function phraseIn(text, phrase) {
    let i = text.indexOf(phrase);
    while (i >= 0) {
      const left = /[a-z0-9]/u.test(phrase[0]) && /[a-z0-9]/u.test(text[i - 1] || '');
      const right = /[a-z0-9]/u.test(phrase.at(-1)) && /[a-z0-9]/u.test(text[i + phrase.length] || '');
      if (!left && !right && !/(?:没有|并非|不是|不含|无|非|no |not |without )$/u.test(text.slice(Math.max(0, i - 12), i))) return true;
      i = text.indexOf(phrase, i + phrase.length);
    }
    return false;
  }

  // Resolve an unquoted word once per query. Ordinary text, quoted phrases
  // and explicit field searches stay on the text index.
  const visualWords = new Map();
  for (const [category, values] of Object.entries(facets)) {
    const family = new Set();
    for (const value of values) {
      const aliases = [...new Set([...terms.get(value), ...(searchNames.get(value) || [])])];
      for (const alias of aliases) {
        family.add(alias);
        visualWords.set(alias, { aliases });
      }
    }
    visualWords.set(category, { aliases: [...family] });
  }
  for (const [color, zh] of Object.entries(colorNames)) {
    for (const word of [color, zh]) visualWords.set(word, { aliases: [color, zh], color });
  }
  const visualLexicon = [...visualWords.keys()].sort((a,b) => b.length - a.length);
  function directMatcher(word, pictureOnly = false) {
    if (!word || word.length > 120) return null;
    const parts = [];
    let rest = word;
    while (rest) {
      const token = visualWords.has(rest) ? rest : visualLexicon.find(value =>
        !/[a-z]/i.test(value) && rest.startsWith(value));
      if (!token) return null;
      parts.push(visualWords.get(token));
      rest = rest.slice(token.length).replace(/^[的与和、]/u, '');
    }
    return (asset, record) => {
      if (asset.kind && asset.kind !== 'image' && asset.extension !== 'livp' && asset.kind !== 'video') return false;
      const description = [record?.title, record?.topic, record?.reason, ...(record?.tags || []),
        ...(pictureOnly ? [] : [asset.name, asset.note, ...(asset.tags || []), record?.text])].join(' ').normalize('NFKC').toLowerCase();
      return parts.every(({ color, aliases }) => {
        if (color && record && (dominant(record) === colorNames[color] ||
          colorCoverage(record, { color }) >= 5 ||
          (!record.paletteWeights?.length && record.palette?.some(hex => shadeOf(hex) === color)))) return true;
        return aliases.some(alias => phraseIn(description, alias));
      });
    };
  }

  function localMatcher(query) {
    const conditions = [];
    let rest = query.slice(0, 240).normalize('NFKC').trim().toLowerCase(), exclude = false, unknown = '';
    const source = rest;
    const consume = names => { conditions.push({ names, exclude }); exclude = false; };
    const flush = () => { if (unknown) consume([unknown]); unknown = ''; };
    while (rest) {
      // A hyphen inside a filename (ABC-123) is literal.
      const embedded = rest.startsWith('-') && rest.length < source.length &&
        !/[\s，。、,;；]/u.test(source[source.length - rest.length - 1]);
      const skip = rest.match(filler), negate = !embedded && rest.match(negative);
      if (skip || negate) {
        flush();
        if (negate) exclude = true;
        rest = rest.slice((skip || negate)[0].length);
        continue;
      }
      const term = longestFirst.find(word => rest.startsWith(word) &&
        (!/[a-z]$/u.test(word) || !/[a-z0-9]/u.test(rest[word.length] || '') && !/[a-z0-9]$/u.test(unknown)));
      if (!term) { unknown += rest[0]; rest = rest.slice(1); continue; }
      flush();
      consume(searchNames.get(term));
      rest = rest.slice(term.length);
    }
    flush();
    if (!conditions.some(item => !item.exclude)) return () => false;
    return (asset, visual) => {
      const text = [asset.name, asset.note, ...(asset.tags || []), globalThis.window?.tagMemory?.searchText(asset, asset.sourceLibraryId), visual?.title, visual?.topic,
        visual?.reason, dominant(visual), ...(visual?.tags || [])].join(' ').normalize('NFKC').toLowerCase();
      return conditions.every(({ names, exclude }) => {
        const key = names[0];
        let hit;
        if (key === '收藏') hit = asset.favorite === true;
        else if (key === '最近一周' || key === '最近一个月') {
          const elapsed = Date.now() - Date.parse(asset.importedAt);
          hit = elapsed >= 0 && elapsed <= (key === '最近一周' ? 7 : 30) * 86400000;
        } else if ((key === '竖图' || key === '横图') && asset.width > 0 && asset.height > 0) {
          hit = key === '竖图' ? asset.height > asset.width : asset.width > asset.height;
        } else hit = names.some(word => phraseIn(text, word));
        return exclude !== hit;
      });
    };
  }

  // Display a preference only. Close visual matches may be different
  // exposures, so the recommendation must never mark a file for removal.
  function copyAdvice(assets) {
    if (assets.length < 2 || assets.some(a => !a || a.trashed || a.importing)) return null;
    const criteria = [
      ['已收藏', a => Number(!!a.favorite)],
      ['评分较高', a => Number(a.rating) || 0],
      ['分辨率较高', a => Math.max(0, a.width || 0) * Math.max(0, a.height || 0)],
      ['资料较多', a => (a.tags?.length || 0) + (a.collectionIds?.length || 0) + Number(!!a.note?.trim())],
    ];
    let candidates = assets;
    for (const [reason, measure] of criteria) {
      const best = candidates.reduce((score, asset) => Math.max(score, measure(asset)), 0);
      candidates = candidates.filter(asset => measure(asset) === best);
      if (candidates.length === 1) return { asset: candidates[0], reason };
    }
    return null;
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

  // Area-weighted colour overlap. Cache compact numeric palettes per
  // revision. A changed pose need not have a close perceptual hash.
  const samples = new WeakMap();
  function weightedColors(record) {
    if (samples.has(record)) return samples.get(record);
    const weights = [...record.paletteWeights, ...(record.colorTail || []).map(pair => pair[1])];
    const entries = record.colors.map(([r,g,b],i) => [r,g,b,weights[i]]).filter(x => x[3] > 0);
    samples.set(record, entries);
    return entries;
  }
  function covered(a, b) {
    let sum = 0;
    for (const [r,g,blue,weight] of a) {
      let matched = 0;
      for (const target of b) {
        const delta = (r-target[0])**2 + (g-target[1])**2 + (blue-target[2])**2;
        if (delta < 18000) matched += target[3] * Math.exp(-delta / 1800);
        if (matched >= weight) break;
      }
      sum += Math.min(weight, matched);
    }
    return sum;
  }
  // Compare structure after subtracting the exposure offset. A uniform
  // image has no layout evidence. Mirror the 4x4 grid for reversed framing.
  // Keep thresholds and scoring in sync with native/smart/visual.rs.
  function layoutEvidence(a,b,mirror) {
    let x=0, y=0, xx=0, yy=0, xy=0;
    for (let i=0; i<16; i++) {
      const l=a[i], r=b[mirror ? i ^ 3 : i];
      x+=l; y+=r; xx+=l*l; yy+=r*r; xy+=l*r;
    }
    const vx=16*xx-x*x, vy=16*yy-y*y;
    if (vx<36864 || vy<36864) return 0; // Standard deviation below 12 levels.
    const correlation=(16*xy-x*y)/Math.sqrt(vx*vy);
    if (correlation<.8) return correlation;
    const offset=(x-y)/16;
    if (Math.abs(offset)>40) return 0;
    let aligned=0;
    for (let i=0; i<16; i++) {
      if (Math.abs(a[i]-b[mirror ? i ^ 3 : i]-offset)<=17) aligned++;
    }
    return aligned>=11 ? correlation : 0;
  }
  function visualSimilarity(q,r,d,mode) {
    const left = weightedColors(q), right = weightedColors(r);
    const palette = (covered(left,right) + covered(right,left)) / 2;
    const grid=q.regions?.length===16 && r.regions?.length===16;
    let layout = .5;
    if (grid) {
      let distance=0;
      for (let i=0; i<16; ++i) distance+=Math.abs(q.regions[i]-r.regions[i]);
      layout=1-distance/4080;
    }
    const score = .64 * palette + .20 * layout + .16 * (1 - d/64);
    if (d <= 6 && layout >= .88 && palette > .33) return Math.max(.86, Math.min(.99,score));
    const series=mode==='series', cutoff=series ? .77 : .69;
    if (score>=.77 || !grid) return score>=cutoff ? Math.min(.99,score) : 0;
    if (palette<.40 || score<.48) return 0;
    const structure=layoutEvidence(q.regions,r.regions,false);
    // Reject marginal colour matches with actively conflicting structure,
    // unless mirroring resolves that conflict.
    const reversed=d<=38 && palette>=.48 && layoutEvidence(q.regions,r.regions,true)>=.86;
    if (score>=cutoff) return d>=24 && structure<-.15 && !reversed ? 0 : score;
    const varied = rows => rows.filter(row=>row[3]>=.08).length>=3;
    if (palette>=.54 && layout>=.84 && d<=34 && varied(left) && varied(right) &&
        score>=(series ? .59 : .62) &&
        q.regions.filter((value,i)=>Math.abs(value-r.regions[i])<=15).length>=8) return score;
    // Rescue exposure changes and mirrors below the normal cutoff. Keep
    // these supplemental hits behind ordinary matches and out of strict mode.
    if (mode!=='strict' && (!series || palette>=.54) &&
        ((d<=26 && structure>=.8) || reversed)) return Math.min(.68,score);
    return 0;
  }

  const api = { weightedColors, visualSimilarity, directMatcher, copyAdvice, shadeOf, colorCoverage, localCaption, facets, reviewGroup, reviewQuery, selectable, selectionState, selectMatching, localMatcher, parseRule, analysisTargets, normalize, matches, merges, recommendations, assisted, hasSimilar };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.jianCangCuration = api;
})();
