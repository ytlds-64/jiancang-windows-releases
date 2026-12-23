use super::*;
use regex::Regex;
use std::sync::LazyLock;
fn synonyms(name: &str) -> Option<&'static str> {
    match name {
        "唱片店" | "唱片行" | "唱片商店" => Some("唱片店"),
        "黑胶唱片店" | "黑胶唱片行" | "黑胶唱片商店" => Some("黑胶唱片店"),
        "咖啡馆" | "咖啡店" | "咖啡厅" => Some("咖啡馆"),
        "理发店" | "理发馆" => Some("理发店"),
        "电影院" | "影院" => Some("电影院"),
        "书店" | "书铺" => Some("书店"),
        "花店" | "鲜花店" => Some("花店"),
        "自行车" | "单车" | "脚踏车" => Some("自行车"),
        "出租车" | "计程车" | "的士" => Some("出租车"),
        "公交车" | "公共汽车" => Some("公交车"),
        "摩托车" | "摩托" => Some("摩托车"),
        "照相机" | "相机" => Some("照相机"),
        "照相馆" | "照相店" => Some("照相馆"),
        "唱片机" | "唱盘机" => Some("唱片机"),
        "马尾" | "马尾辫" => Some("马尾"),
        "双马尾" | "双马尾辫" => Some("双马尾"),
        "刘海" | "刘海儿" => Some("刘海"),
        "侧脸" | "侧颜" => Some("侧脸"),
        "正脸" | "正面脸部" => Some("正脸"),
        "自拍" | "自拍照" => Some("自拍"),
        "软装" | "软装饰" => Some("软装"),
        "室内设计" | "室内空间设计" => Some("室内设计"),
        "电影感" | "电影质感" => Some("电影感"),
        "街道摄影" | "街头摄影" => Some("街道摄影"),
        "黑白照片" | "黑白照" => Some("黑白照片"),
        "静物照" | "静物照片" => Some("静物照"),
        "日落" | "落日" => Some("日落"),
        "黄昏" | "傍晚" => Some("黄昏"),
        "蓝天" | "蓝色天空" => Some("蓝天"),
        "笔记本电脑" | "笔电" => Some("笔记本电脑"),
        "平板电脑" | "平板计算机" => Some("平板电脑"),
        _ => None,
    }
}
fn subjects(name: &str) -> Option<&'static str> {
    match name {
        "裙" | "裙子" => Some("裙"),
        "短裙" | "短裙子" => Some("短裙"),
        "长裙" | "长裙子" => Some("长裙"),
        "半身裙" | "半身裙子" => Some("半身裙"),
        "连衣裙" | "连衣裙子" | "连身裙" => Some("连衣裙"),
        "百褶裙" | "百褶裙子" => Some("百褶裙"),
        "吊带裙" | "吊带裙子" => Some("吊带裙"),
        "裤" | "裤子" => Some("裤"),
        "长裤" | "长裤子" => Some("长裤"),
        "短裤" | "短裤子" => Some("短裤"),
        "牛仔裤" | "牛仔裤子" => Some("牛仔裤"),
        "外套" => Some("外套"),
        "毛衣" => Some("毛衣"),
        "衬衫" | "衬衣" => Some("衬衫"),
        "上衣" => Some("上衣"),
        "卫衣" => Some("卫衣"),
        "连帽衫" => Some("连帽衫"),
        "大衣" => Some("大衣"),
        "t恤" | "t恤衫" | "t-shirt" => Some("t恤"),
        "帽" | "帽子" => Some("帽"),
        "鞋" | "鞋子" => Some("鞋"),
        "靴" | "靴子" => Some("靴"),
        "围巾" => Some("围巾"),
        "袜" | "袜子" => Some("袜"),
        "手套" => Some("手套"),
        "高跟鞋" => Some("高跟鞋"),
        "运动鞋" | "运动鞋子" => Some("运动鞋"),
        "太阳镜" | "墨镜" | "太阳眼镜" => Some("太阳镜"),
        "眼镜" => Some("眼镜"),
        "背包" => Some("背包"),
        "手提包" => Some("手提包"),
        "口红" => Some("口红"),
        "头发" | "頭髮" => Some("头发"),
        "长发" | "长头发" | "長髮" => Some("长发"),
        "短发" | "短头发" | "短髮" => Some("短发"),
        "卷发" | "卷头发" | "捲髮" => Some("卷发"),
        "直发" | "直头发" => Some("直发"),
        "长直发" | "长直头发" => Some("长直发"),
        "长卷发" | "长卷头发" => Some("长卷发"),
        "背景" => Some("背景"),
        "背景墙" => Some("背景墙"),
        "墙" | "墙壁" => Some("墙"),
        "窗帘" => Some("窗帘"),
        "沙发" => Some("沙发"),
        "汽车" => Some("汽车"),
        "自行车" | "单车" | "脚踏车" => Some("自行车"),
        _ => None,
    }
}
fn equivalents(name: &str) -> Option<&'static str> {
    match name {
        "暖色" | "暖色调" | "暖调" => Some("暖色"),
        "冷色" | "冷色调" | "冷调" => Some("冷色"),
        "中心构图" | "居中构图" | "中央构图" => Some("中心构图"),
        "三分法" | "三分构图" | "三分法构图" => Some("三分法"),
        "对称构图" | "对称式构图" => Some("对称构图"),
        "对角线构图" | "斜线构图" => Some("对角线构图"),
        "框架构图" | "框式构图" => Some("框架构图"),
        "留白" | "留白构图" => Some("留白"),
        "逆光" | "逆光照明" => Some("逆光"),
        "柔光" | "柔和光线" | "柔和光" => Some("柔光"),
        "硬光" | "硬质光" => Some("硬光"),
        "自然光" | "自然光线" => Some("自然光"),
        "高角度" | "高机位拍摄" => Some("高角度"),
        "低角度" | "低机位拍摄" => Some("低角度"),
        "黑白" | "黑白色调" => Some("黑白"),
        "人像" | "肖像" => Some("人像"),
        "户外" | "室外" => Some("户外"),
        "侧光" | "侧面光" => Some("侧光"),
        "俯拍" | "俯视拍摄" | "俯视视角" => Some("俯拍"),
        "仰拍" | "仰视拍摄" | "仰视视角" => Some("仰拍"),
        "平视" | "平视视角" | "平拍" => Some("平视"),
        "高饱和" | "高饱和度" => Some("高饱和"),
        "低饱和" | "低饱和度" => Some("低饱和"),
        "引导线构图" | "引导线式构图" => Some("引导线构图"),
        "特写" | "特写镜头" => Some("特写"),
        "近景" | "近景镜头" => Some("近景"),
        "胶片感" | "胶片质感" => Some("胶片感"),
        "逆光人像" | "逆光肖像" => Some("逆光人像"),
        "复古" | "复古风" | "复古风格" => Some("复古"),
        "极简" | "极简风" | "极简主义" => Some("极简"),
        _ => None,
    }
}
static COLOURS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(深|浅|淡|亮|暗|纯)?(米白|乳白|奶白|酒红|粉红|玫红|天蓝|藏蓝|宝蓝|卡其|咖啡|橙|红|粉|黄|金|银|蓝|绿|紫|青|棕|褐|黑|白|灰)(?:色的?|的)?(.+)$").unwrap()
});
static COLOURWORDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:深|浅|淡|暗|亮|纯)?(?:米白|乳白|奶白|酒红|粉红|玫红|天蓝|藏蓝|宝蓝|咖啡色|卡其|[红橙黄绿青蓝紫棕褐黑白灰银金粉])|\b(?:black|white|grey|gray|blue|green|red|yellow|pink|brown|purple|orange|gold|silver)\b").unwrap()
});
static OPPOSITES: &[(&str, &str)] = &[
    ("长", "短"),
    ("冷", "暖"),
    ("高", "低"),
    ("内", "外"),
    ("左", "右"),
    ("大", "小"),
    ("亮|明调", "暗"),
    ("正面|正脸", "背面|背影|侧脸"),
    ("俯", "仰"),
    ("日出|朝阳", "日落|落日|夕阳"),
    ("白天|日间", "夜"),
    ("顺光", "逆光"),
    ("柔光", "硬光"),
    ("静态", "动态"),
    ("有", "无"),
    ("男", "女"),
    ("直发", "卷发"),
    ("前景", "背景"),
    ("近", "远"),
    ("单人", "双人|多人"),
    ("夏", "冬"),
    ("春", "秋"),
    ("深", "浅"),
];
const INVALID: &str = "标签内容无效或重复，请刷新后重试。";
fn label(v: &V) -> Res<String> {
    let value = s(v).trim();
    if value.is_empty() || value.chars().count() > 128 || value.chars().any(char::is_control) {
        return Err(INVALID.into());
    }
    Ok(value.to_string())
}
fn subject(key: &str) -> Option<String> {
    if let Some(c) = COLOURS.captures(key) {
        let tail = match &c[3] {
            "发" | "髮" => "头发",
            x => subjects(x)?,
        };
        Some(format!(
            "{}{}{tail}",
            c.get(1).map_or("", |v| v.as_str()),
            &c[2]
        ))
    } else {
        subjects(key).map(String::from)
    }
}
fn family(key: &str) -> String {
    let trimmed = key.split_whitespace().collect::<String>();
    synonyms(&trimmed)
        .map(String::from)
        .or_else(|| subject(&trimmed))
        .or_else(|| equivalents(key).map(String::from))
        .unwrap_or_else(|| key.to_string())
}
fn local_groups(tags: &[V]) -> Vec<V> {
    let mut result = vec![];
    let mut index = HashMap::new();
    let mut groups = Vec::<Vec<&V>>::new();
    for tag in tags {
        let key = family(&fold(s(&tag["name"])));
        let i = *index.entry(key).or_insert_with(|| {
            groups.push(vec![]);
            groups.len() - 1
        });
        groups[i].push(&tag["name"]);
    }
    for bucket in groups.into_iter().filter(|b| b.len() > 1) {
        result.push(json!({"target":bucket[0],"tags":bucket,"source":"local","reason":if equivalents(&fold(s(bucket[0]))).is_some(){"摄影同义词"}else{"常用同义词或同一词语的不同写法"}}))
    }
    result
}
fn sorted(mut tags: Vec<V>) -> Vec<V> {
    tags.sort_by(|a, b| {
        n(&b["count"])
            .cmp(&n(&a["count"]))
            .then(
                s(&a["name"])
                    .chars()
                    .count()
                    .cmp(&s(&b["name"]).chars().count()),
            )
            .then(s(&a["name"]).cmp(s(&b["name"])))
    });
    tags
}
pub(super) fn local(ctx: &Context, k: &str) -> Res {
    let state = ctx.library()?.state();
    let library = &list(&state["catalogs"])
        .iter()
        .find(|c| c["libraryId"] == k)
        .ok_or("请等待素材库加载完成。")?["library"];
    let mut usage = HashMap::new();
    for asset in list(&library["assets"])
        .iter()
        .filter(|a| a["trashed"] != true)
    {
        let mut seen = HashSet::new();
        for x in list(&asset["tags"]) {
            if let Ok(name) = label(x) {
                let key = fold(&name);
                if seen.insert(key.clone()) {
                    inc(
                        usage
                            .entry(key)
                            .or_insert_with(|| json!({"name":name,"count":0})),
                        "count",
                    )
                }
            }
        }
    }
    let tags = sorted(usage.into_values().collect());
    Ok(json!({"groups":local_groups(&tags),"tags":tags,"aiLimit":160}))
}
fn conflict(keys: &[String]) -> bool {
    static DIGITS: LazyLock<Regex> = LazyLock::new(|| Regex::new("[0-9]+").unwrap());
    static PREFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([a-z0-9-]+)\p{Han}").unwrap());
    let mut signatures = HashSet::new();
    let mut subjects = HashSet::new();
    let mut words = HashSet::new();
    for key in keys {
        if [
            "市", "省", "县", "区", "镇", "街道", "机场", "大学", "公司", "品牌", "型号",
        ]
        .iter()
        .any(|x| key.ends_with(x))
        {
            return true;
        }
        signatures.insert((
            COLOURWORDS
                .find_iter(key)
                .map(|m| m.as_str())
                .collect::<Vec<_>>(),
            DIGITS
                .find_iter(key)
                .map(|m| m.as_str())
                .collect::<Vec<_>>(),
            PREFIX
                .captures(key)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str()),
        ));
        subjects.extend(subject(key));
        words.extend(synonyms(key));
    }
    let hit = |patterns: &str| {
        patterns
            .split('|')
            .any(|part| keys.iter().any(|k| k.contains(part)))
    };
    signatures.len() > 1
        || subjects.len() > 1
        || words.len() > 1
        || OPPOSITES.iter().any(|(a, b)| hit(a) && hit(b))
}
pub(super) fn prepare(input: &V) -> Res {
    if !(2..=160).contains(&list(input).len()) {
        return Err("每次请选择 2 到 160 个标签。".into());
    }
    let mut names = HashSet::new();
    let mut rows = vec![];
    for row in list(input) {
        let name = label(row.get("name").unwrap_or(row))?;
        if !names.insert(fold(&name)) {
            return Err(INVALID.into());
        }
        rows.push(json!({"name":name,"count":n(&row["count"])}))
    }
    let tags = sorted(rows);
    Ok(
        json!({"names":tags.iter().map(|t|&t["name"]).collect::<Vec<_>>(),"existingGroups":local_groups(&tags).into_iter().map(|r|r["tags"].clone()).collect::<Vec<_>>()}),
    )
}
pub(super) fn resolve(input: &V, response: &V) -> Res {
    let names = list(&input["names"]);
    let known = list(&input["existingGroups"]);
    let groups = response["groups"]
        .as_array()
        .filter(|g| g.len() <= names.len() / 2)
        .ok_or(INVALID)?;
    let mut result = vec![];
    let mut seen = HashSet::new();
    for row in groups {
        let tags = list(row);
        if tags.len() < 2
            || tags
                .iter()
                .any(|t| !names.contains(t) || !seen.insert(s(t)))
        {
            return Err(INVALID.into());
        }
        let existing = |t: &V| known.iter().find(|g| list(g).contains(t));
        let first = existing(&tags[0]);
        if tags.iter().any(|t| existing(t) != first) {
            continue;
        }
        if let Some(group) = first {
            if list(group).len() != tags.len() {
                continue;
            }
        } else if tags.len() > 8 || conflict(&tags.iter().map(|t| fold(s(t))).collect::<Vec<_>>()) {
            continue;
        }
        result.push(json!({"target":tags[0],"tags":tags,"source":"ai","reason":if first.is_some(){"AI 优选保留词"}else{"AI 推荐近义词和保留词"}}));
    }
    Ok(V::Array(result))
}
fn pair(a: &str, b: &str) -> (String, String) {
    let (a, b) = (fold(a), fold(b));
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}
fn delta(data: &V, limit: usize) -> Res {
    let aliases = list(&data["aliases"]);
    let exclusions = list(&data["excludedPairs"]);
    let count = aliases.len() + exclusions.len();
    if data["version"] != 1
        || n(&data["updatedMS"]) == 0
        || n(&data["updatedMS"]) > millis() as u64 + 300000
        || !data["aliases"].is_array()
        || !data["excludedPairs"].is_array()
        || count > limit
        || limit == 256 && count == 0
    {
        return Err(INVALID.into());
    }
    let mut a = vec![];
    let mut e = vec![];
    for row in aliases {
        let from = label(&row["from"])?;
        let to = if row["to"] == "" {
            String::new()
        } else {
            label(&row["to"])?
        };
        if fold(&from) == fold(&to) {
            return Err(INVALID.into());
        }
        a.push(json!({"from":from,"to":to}));
    }
    for row in exclusions {
        let left = label(&row["left"])?;
        let right = label(&row["right"])?;
        if fold(&left) == fold(&right) || !row["ignored"].is_boolean() {
            return Err(INVALID.into());
        }
        e.push(json!({"left":left,"right":right,"ignored":row["ignored"]}));
    }
    Ok(json!({"version":1,"aliases":a,"excludedPairs":e,"updatedMS":data["updatedMS"]}))
}
fn reduce(records: &[V]) -> V {
    let mut aliases = BTreeMap::new();
    let mut excluded = BTreeMap::new();
    for d in records {
        for a in list(&d["aliases"]) {
            let key = fold(s(&a["from"]));
            if a["to"] == "" {
                aliases.remove(&key);
            } else {
                aliases.insert(key, a);
            }
        }
        for e in list(&d["excludedPairs"]) {
            let key = pair(s(&e["left"]), s(&e["right"]));
            if e["ignored"] == true {
                excluded.insert(key, e);
            } else {
                excluded.remove(&key);
            }
        }
    }
    let mut resolved = vec![];
    for row in aliases.values() {
        let from = s(&row["from"]);
        let mut to = s(&row["to"]);
        let mut seen = HashSet::from([fold(from)]);
        while let Some(next) = aliases.get(&fold(to)) {
            if seen.len() > 64 || !seen.insert(fold(to)) {
                break;
            }
            to = s(&next["to"])
        }
        if seen.len() <= 64 && !seen.contains(&fold(to)) && !excluded.contains_key(&pair(from, to))
        {
            resolved.push(json!({"from":from,"to":to}))
        }
    }
    json!({"version":1,"updatedMS":records.last().map_or(1,|d|n(&d["updatedMS"])),"aliases":aliases.values().collect::<Vec<_>>(),"excludedPairs":excluded.values().collect::<Vec<_>>(),"resolved":resolved})
}
fn memory_data(c: &mut Catalog, k: &str, action: &V) -> Res {
    let entry = c.entry(k)?.clone();
    let shared = entry["kind"] == "jiancang";
    if !shared && entry["kind"] != "local" {
        return Err("请选择见藏素材库。".into());
    }
    let path = c.profile().join(format!(
        "tag-rules-{}.json",
        sha256(s(&entry["libraryId"]).as_bytes())
    ));
    let mut prefs = if path.exists() {
        read_json(&path)?
    } else {
        json!({"routes":[],"normalize":false})
    };
    let mut records = vec![];
    let mut warning = V::Null;
    if shared {
        let mut read = || -> Res<Vec<V>> {
            let rows = c.handle("studio:list", &[json!(k), json!("tag-rules"), V::Null])?;
            let mut values = vec![];
            for r in list(&rows).iter().filter(|r| !r["payload"].is_null()) {
                let d = delta(
                    &serde_json::from_str(s(&r["payload"])).map_err(|_| INVALID)?,
                    256,
                )?;
                values.push((n(&d["updatedMS"]), s(&r["id"]).to_string(), d))
            }
            values.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
            Ok(values.into_iter().map(|v| v.2).collect())
        };
        match read() {
            Ok(rows) => records = rows,
            Err(_) => warning = json!("同步标签规则暂不可用，请检查同步状态后重试。"),
        }
    } else if let Some(r) = prefs.get("rules") {
        records.push(delta(r, 20000)?);
    }
    let mut data = reduce(&records);
    let collections = c
        .collections(k)
        .iter()
        .map(|e| json!({"id":e["id"],"name":e["name"]}))
        .collect::<Vec<_>>();
    if !action.is_null() {
        if !writable(&entry).is_empty() {
            return Err("该素材库未开启写入。".into());
        }
        match s(&action["type"]) {
            "preferences" => {
                let mut routes = vec![];
                for row in action["routes"]
                    .as_array()
                    .filter(|a| a.len() <= 100)
                    .ok_or(INVALID)?
                {
                    if !matches!(s(&row["field"]), "name" | "host" | "format" | "tag")
                        || !collections.iter().any(|e| e["id"] == row["collectionId"])
                    {
                        return Err("请检查集合和整理规则。".into());
                    }
                    routes.push(json!({"field":row["field"],"value":label(&row["value"])?,"collectionId":row["collectionId"]}))
                }
                prefs["routes"] = V::Array(routes);
                prefs["normalize"] = json!(action["normalize"] == true);
            }
            "change" => {
                if !warning.is_null() {
                    return Err(s(&warning).into());
                }
                let change = delta(
                    &json!({"version":1,"updatedMS":(n(&data["updatedMS"])+1).max(millis() as u64),"aliases":action.get("aliases").cloned().unwrap_or_else(||json!([])),"excludedPairs":action.get("excludedPairs").cloned().unwrap_or_else(||json!([]))}),
                    256,
                )?;
                records.push(change.clone());
                data = reduce(&records);
                if list(&change["aliases"]).iter().any(|a| {
                    a["to"] != ""
                        && !list(&data["resolved"])
                            .iter()
                            .any(|r| r["from"] == a["from"])
                }) {
                    return Err("该别名有循环或与例外冲突，请检查规则。".into());
                }
                if shared {
                    c.handle(
                        "studio:write",
                        &[
                            json!(k),
                            json!("tag-rules"),
                            V::Null,
                            json!(uuid()),
                            json!(change.to_string()),
                            V::Null,
                        ],
                    )?;
                }
            }
            _ => return Err(INVALID.into()),
        }
        if !shared {
            prefs["rules"] = delta(&data, 20000)?;
        }
        if !shared || action["type"] == "preferences" {
            write_json(&path, &prefs)?;
        }
    }
    data["normalize"] = json!(prefs["normalize"] == true);
    data["routes"] = json!(list(&prefs["routes"]));
    data["warning"] = warning;
    data["collections"] = V::Array(collections);
    Ok(data)
}
pub(super) fn memory(ctx: &Context, k: &str, action: &V) -> Res {
    let mut c = ctx.library()?;
    let data = memory_data(&mut c, k, action)?;
    update_cache(&c, k, &data)?;
    Ok(data)
}
// Imports hold the catalogue lock. A single folder import must not rescan
// the entire tag-rules directory for each individual image.
struct ImportRules {
    at: Instant,
    normalize: bool,
    aliases: HashMap<String, V>,
    routes: Vec<V>,
}
type RuleKey = (PathBuf, String, String);
type Rules = std::sync::Arc<ImportRules>;
static IMPORT_RULES: LazyLock<Mutex<HashMap<RuleKey, Rules>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
fn rule_key(c: &Catalog, k: &str) -> Res<RuleKey> {
    let e = c.entry(k)?;
    Ok((
        c.profile().into(),
        s(&e["libraryId"]).into(),
        s(&e["root"]).into(),
    ))
}
fn update_cache(c: &Catalog, k: &str, data: &V) -> Res<Rules> {
    let key = rule_key(c, k)?;
    let rules = std::sync::Arc::new(ImportRules {
        at: Instant::now(),
        normalize: data["normalize"] == true,
        aliases: list(&data["resolved"])
            .iter()
            .map(|r| (fold(s(&r["from"])), r["to"].clone()))
            .collect(),
        routes: list(&data["routes"]).to_vec(),
    });
    let mut m = IMPORT_RULES.lock().map_err(|_| INVALID)?;
    m.retain(|other, v| {
        v.at.elapsed() < Duration::from_secs(30) && (other.0 != key.0 || other.1 != key.1)
    });
    if data["warning"].is_null() {
        m.insert(key, rules.clone());
    }
    Ok(rules)
}
fn import_rules(c: &mut Catalog, k: &str) -> Res<Rules> {
    let key = rule_key(c, k)?;
    if let Some(rules) = IMPORT_RULES
        .lock()
        .map_err(|_| INVALID)?
        .get(&key)
        .filter(|x| x.at.elapsed() < Duration::from_secs(30))
        .cloned()
    {
        return Ok(rules);
    }
    let data = memory_data(c, k, &V::Null)?;
    update_cache(c, k, &data)
}
pub(in super::super) fn apply_rules(c: &mut Catalog, k: &str, input: &mut V) -> Res<()> {
    if c.entry(k)?["kind"] == "eagle" {
        return Ok(());
    }
    let rules = import_rules(c, k)?;
    let mut seen = HashSet::new();
    let mut tags = vec![];
    for x in list(&input["tags"]) {
        let mut tag = x;
        if rules.normalize {
            tag = rules.aliases.get(&fold(s(x))).unwrap_or(x);
        }
        if seen.insert(fold(s(tag))) {
            tags.push(tag.clone());
        }
    }
    if rules.normalize && input["tags"].is_array() {
        input["tags"] = V::Array(tags);
    }
    if !list(&input["collectionIds"]).is_empty() || !list(&input["collectionPaths"]).is_empty() {
        return Ok(());
    }
    for r in &rules.routes {
        let term = fold(s(&r["value"]));
        let hit = match s(&r["field"]) {
            "tag" => seen.contains(&term),
            "host" => url::Url::parse(s(&input["sourceURL"]))
                .ok()
                .and_then(|u| u.host_str().map(fold))
                .is_some_and(|h| h == term || h.ends_with(&format!(".{term}"))),
            "name" => fold(
                input["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(s(&input["filename"])),
            )
            .contains(&term),
            "format" => Path::new(s(&input["filename"]))
                .extension()
                .is_some_and(|e| fold(&e.to_string_lossy()) == term.trim_start_matches('.')),
            _ => false,
        };
        if hit
            && c.collections(k)
                .iter()
                .any(|e| e["id"] == r["collectionId"])
        {
            input["collectionIds"] = json!([r["collectionId"]]);
            break;
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_families() {
        let rows = prepare(&json!([
            "白裙子",
            "白裙",
            "白色裙子",
            "唱片行",
            "唱片店",
            "黑发",
            "黑色头发",
            "白短裙",
            "白长裙",
            "发",
            "头发"
        ]))
        .unwrap();
        assert_eq!(list(&rows["existingGroups"]).len(), 3);
        let answer = resolve(
            &rows,
            &json!({"groups":[["白短裙","白长裙"],["白裙子","白裙"],["唱片店","唱片行"]]}),
        )
        .unwrap();
        assert_eq!(list(&answer).len(), 1);
        assert_eq!(answer[0]["target"], "唱片店");
        assert!(resolve(&rows, &json!({"groups":[["不存在","黑发"]]})).is_err());
    }
    #[test]
    fn no_alias_cycle() {
        let a = json!({"aliases":[{"from":"a","to":"b"},{"from":"b","to":"a"}]});
        assert!(list(&reduce(&[a])["resolved"]).is_empty());
    }
}
