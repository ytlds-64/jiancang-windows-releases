'use strict';

const { merges } = require('./ui/smart-curation.js');

const MAX_AI_TAGS = 160;

// Use whole terms. Removing 子/店/行/色 from arbitrary tags would also change
// proper names, turn 黑色 into 黑, or make unrelated nouns look equivalent.
function vocabulary(families) {
  return new Map(families.flatMap(family => family.map(name => [name, family[0]])));
}

const synonyms = vocabulary([
  ['唱片店', '唱片行', '唱片商店'], ['黑胶唱片店', '黑胶唱片行', '黑胶唱片商店'],
  ['咖啡馆', '咖啡店', '咖啡厅'], ['理发店', '理发馆'], ['电影院', '影院'],
  ['书店', '书铺'], ['花店', '鲜花店'], ['自行车', '单车', '脚踏车'],
  ['出租车', '计程车', '的士'], ['公交车', '公共汽车'], ['摩托车', '摩托'],
  ['照相机', '相机'], ['照相馆', '照相店'], ['唱片机', '唱盘机'],
  ['马尾', '马尾辫'], ['双马尾', '双马尾辫'], ['刘海', '刘海儿'],
  ['侧脸', '侧颜'], ['正脸', '正面脸部'], ['自拍', '自拍照'],
  ['软装', '软装饰'], ['室内设计', '室内空间设计'], ['电影感', '电影质感'],
  ['街道摄影', '街头摄影'], ['黑白照片', '黑白照'], ['静物照', '静物照片'],
  ['日落', '落日'], ['黄昏', '傍晚'], ['蓝天', '蓝色天空'],
  ['笔记本电脑', '笔电'], ['平板电脑', '平板计算机'],
]);

// Only allow a colour prefix on a known subject, keeping qualifiers such as
// length and garment type intact. Bare 发 (send/hair) is handled separately.
const subjects = vocabulary([
  ['裙', '裙子'], ['短裙', '短裙子'], ['长裙', '长裙子'], ['半身裙', '半身裙子'],
  ['连衣裙', '连衣裙子', '连身裙'], ['百褶裙', '百褶裙子'], ['吊带裙', '吊带裙子'],
  ['裤', '裤子'], ['长裤', '长裤子'], ['短裤', '短裤子'], ['牛仔裤', '牛仔裤子'],
  ['外套'], ['毛衣'], ['衬衫', '衬衣'], ['上衣'], ['卫衣'], ['连帽衫'], ['大衣'],
  ['t恤', 't恤衫', 't-shirt'], ['帽', '帽子'], ['鞋', '鞋子'], ['靴', '靴子'],
  ['围巾'], ['袜', '袜子'], ['手套'], ['高跟鞋'], ['运动鞋', '运动鞋子'],
  ['太阳镜', '墨镜', '太阳眼镜'], ['眼镜'], ['背包'], ['手提包'], ['口红'],
  ['头发', '頭髮'], ['长发', '长头发', '長髮'], ['短发', '短头发', '短髮'],
  ['卷发', '卷头发', '捲髮'], ['直发', '直头发'], ['长直发', '长直头发'], ['长卷发', '长卷头发'],
  ['背景'], ['背景墙'], ['墙', '墙壁'], ['窗帘'], ['沙发'], ['汽车'], ['自行车', '单车', '脚踏车'],
]);
const colours = /^(深|浅|淡|亮|暗|纯)?(米白|乳白|奶白|酒红|粉红|玫红|天蓝|藏蓝|宝蓝|卡其|咖啡|橙|红|粉|黄|金|银|蓝|绿|紫|青|棕|褐|黑|白|灰)(?:色的?|的)?(.+)$/u;

function subjectKey(key) {
  const match = colours.exec(key);
  if (!match) return subjects.get(key);
  const [, shade, colour, tail] = match;
  const subject = tail === '发' || tail === '髮' ? '头发' : subjects.get(tail);
  if (subject) return (shade || '') + colour + subject;
}

function entriesFor(tags) {
  const entries = new Map();
  for (const tag of tags) {
    const name = typeof tag === 'string' ? tag : tag?.name;
    if (typeof name !== 'string' || name.length > 256 || !name.trim() ||
        /[\p{Cc}\p{Cs}]/u.test(name) || (name.length > 128 && Array.from(name).length > 128)) continue;
    const key = name.normalize('NFKC').trim().toLowerCase();
    const count = Number.isSafeInteger(tag.count) && tag.count > 0 ? tag.count : 0;
    const prior = entries.get(key);
    if (!prior || count > prior.count || (count === prior.count && name < prior.name)) {
      entries.set(key, { key, name, count });
    }
  }
  return [...entries.values()];
}

const prefer = (a, b) => b.count - a.count || a.name.length - b.name.length || a.name.localeCompare(b.name, 'zh-CN');

function localGroups(entries) {
  // Reuse the existing photographic vocabulary. Group by key, never compare all
  // pairs in the library. The writer treats case and width variants as one tag.
  const photographic = merges(entries.map(({ key, count }) => ({ name: key, count })));
  const buckets = new Map();
  for (const entry of entries) {
    const key = entry.key.replace(/\s+/gu, '');
    const subject = subjectKey(key);
    const family = synonyms.get(key) ?? subject ?? photographic.get(entry.key) ?? entry.key;
    if (!buckets.has(family)) buckets.set(family, []);
    buckets.get(family).push(entry);
  }
  const result = [];
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const matched = bucket.some(({ key }) => photographic.has(key));
    const tags = bucket.sort(prefer).map(entry => entry.name);
    result.push({ target: tags[0], tags, source: 'local', reason: matched ? '摄影同义词' : '常用同义词或同一词语的不同写法' });
  }
  return result;
}

function suggestTagGroups(tags) {
  if (!Array.isArray(tags)) throw new Error('请选择标签。');
  return localGroups(entriesFor(tags));
}

// AI results are suggestions only. Do not trust a match across known differences
// even if the model puts both labels in one group.
const colourWords = /(?:深|浅|淡|暗|亮|纯)?(?:米白|乳白|奶白|酒红|粉红|玫红|天蓝|藏蓝|宝蓝|咖啡色|卡其|[红橙黄绿青蓝紫棕褐黑白灰银金粉])|\b(?:black|white|grey|gray|blue|green|red|yellow|pink|brown|purple|orange|gold|silver)\b/gu;
const opposites = [
  [/长/u, /短/u], [/冷/u, /暖/u], [/高/u, /低/u], [/内/u, /外/u], [/左/u, /右/u],
  [/大/u, /小/u], [/亮|明调/u, /暗/u], [/正面|正脸/u, /背面|背影|侧脸/u],
  [/俯/u, /仰/u], [/日出|朝阳/u, /日落|落日|夕阳/u], [/白天|日间/u, /夜/u],
  [/顺光/u, /逆光/u], [/柔光/u, /硬光/u], [/静态/u, /动态/u], [/有/u, /无/u],
  [/男/u, /女/u], [/直发/u, /卷发/u], [/前景/u, /背景/u], [/近/u, /远/u],
  [/单人/u, /双人|多人/u], [/夏/u, /冬/u], [/春/u, /秋/u], [/深/u, /浅/u],
];
function conflicting(group) {
  const keys = group.map(entry => entry.key);
  const signature = key => JSON.stringify([key.match(colourWords), key.match(/[0-9]+/g),
    key.match(/^[a-z0-9-]+(?=\p{Script=Han})/u)?.[0]]);
  if (new Set(keys.map(signature)).size > 1) return true;
  if (new Set(keys.map(subjectKey).filter(Boolean)).size > 1) return true;
  if (new Set(keys.map(key => synonyms.get(key)).filter(Boolean)).size > 1) return true;
  if (keys.some(key => /(?:市|省|县|区|镇|街道|机场|大学|公司|品牌|型号)$/u.test(key))) return true;
  return opposites.some(pair => pair.every(pattern => keys.some(key => pattern.test(key))));
}

function prepareTagReview(tags) {
  if (!Array.isArray(tags) || tags.length < 2 || tags.length > MAX_AI_TAGS) {
    throw new Error('每次请选择 2 到 ' + MAX_AI_TAGS + ' 个标签。');
  }
  const entries = entriesFor(tags);
  if (entries.length !== tags.length) throw new Error('标签内容无效或重复，请刷新后重试。');
  const existingGroups = localGroups(entries).map(group => group.tags);
  const known = new Map(existingGroups.flatMap(group => group.map(name => [name, group])));
  const candidates = new Map(entries.sort(prefer).map(entry => [entry.name, entry]));
  return {
    names: [...candidates.keys()],
    existingGroups,
    // The model may choose a different preferred spelling. It may not split an
    // existing group or combine it with other terms, even across several rows.
    resolve(value) {
      const invalid = () => new Error('模型返回的标签分组无效，请缩小范围或更换模型后重试。');
      if (!Array.isArray(value?.groups) || value.groups.length > candidates.size / 2) throw invalid();
      const used = new Set();
      const result = [];
      for (const names of value.groups) {
        if (!Array.isArray(names) || names.length < 2) throw invalid();
        const group = names.map(name => {
          if (!candidates.has(name) || used.has(name)) throw invalid();
          used.add(name);
          return candidates.get(name);
        });
        const existing = known.get(names[0]);
        if (names.some(name => known.get(name) !== existing)) continue;
        if (existing ? names.length !== existing.length : names.length > 8 || conflicting(group)) continue;
        result.push({ target: group[0].name, tags: group.map(entry => entry.name), source: 'ai',
          reason: existing ? 'AI 优选保留词' : 'AI 推荐近义词和保留词' });
      }
      return result;
    },
  };
}

module.exports = { MAX_AI_TAGS, suggestTagGroups, prepareTagReview };
