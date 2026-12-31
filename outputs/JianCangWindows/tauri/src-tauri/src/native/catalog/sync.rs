// Directory-sync log shared by Apple and Windows. A device may deliver a suffix
// before its predecessors. Only complete causal prefixes can be projected and
// incomplete replicas are never used as the basis for new edits.
use super::*;
use std::collections::BTreeSet;
use std::sync::Arc;
#[path = "sync/archive.rs"]
pub(crate) mod archive;
#[path = "sync/files.rs"]
mod files;
#[path = "sync/write.rs"]
mod write;
pub(super) use files::audit;
pub(super) use write::{command, import, mutate, resume, status};
const MAX: u64 = 64 * 1024 * 1024;
const EPOCH: f64 = 978_307_200.0;
const WAIT: &str = "同步记录还未到齐，等同步完成后刷新再试。";
const BAD: &str = "同步库整理记录无效，请检查冲突副本或在原设备修复。";
type Clock = BTreeMap<String, u64>;
fn dominates(left: &Clock, right: &Clock) -> bool {
    right
        .iter()
        .all(|(device, n)| left.get(device).copied().unwrap_or_default() >= *n)
}
fn integer(v: &Value) -> R<u64> {
    v.as_u64()
        .filter(|n| *n <= 9_007_199_254_740_991)
        .ok_or_else(|| BAD.into())
}
fn text(v: &Value, limit: usize) -> bool {
    v.as_str()
        .is_some_and(|t| t.len() <= limit && !t.contains('\0'))
}
fn decode(kind: &str, key: &str, wrapped: &Value) -> R<Value> {
    let entry = wrapped.as_object().ok_or(BAD)?;
    if entry.len() != 1 || key.len() > 4096 {
        return Err(BAD.into());
    }
    let (t, x) = entry.iter().next().ok_or(BAD)?;
    let ty = t.as_str();
    let val = if ty == "null" && x.as_object().is_some_and(|m| m.is_empty()) {
        &Value::Null
    } else if x.as_object().is_some_and(|m| m.len() == 1) {
        x.get("_0").ok_or(BAD)?
    } else {
        return Err(BAD.into());
    };
    let valid = match key {
        "life" => ty == "bool" && val.is_boolean(),
        "createdAt" => ty == "double" && val.is_number(),
        "name" => ty == "string" && text(val, 16384) && !s(val).trim().is_empty(),
        "note" if kind == "asset" => ty == "string" && text(val, 1 << 20),
        "rating" if kind == "asset" => ty == "int" && integer(val)? <= 5,
        "favorite" if kind == "asset" => ty == "bool" && val.is_boolean(),
        "sourceURL" | "eagleID" if kind == "asset" => {
            ty == "null" && val.is_null() || ty == "string" && text(val, 16384)
        }
        "deletedAt" if kind == "asset" => {
            ty == "null" && val.is_null() || ty == "double" && val.is_number()
        }
        "parentID" if kind == "collection" => {
            ty == "null" && val.is_null() || ty == "string" && text(val, 256) && !s(val).is_empty()
        }
        "symbol" | "colorHex" if kind == "collection" => {
            ty == "string" && text(val, 16384) && !s(val).is_empty()
        }
        "query" if kind == "smartFilter" => {
            ty == "string"
                && text(val, 5 << 20)
                && serde_json::from_str::<Value>(s(val))
                    .is_ok_and(|q| q.is_object() && q["advancedRules"].is_null())
        }
        _ => {
            kind == "asset"
                && ty == "bool"
                && val.is_boolean()
                && key.split_once(':').is_some_and(|(tag, suffix)| {
                    matches!(tag, "tag" | "member") && !suffix.is_empty() && !suffix.contains('\0')
                })
        }
    };
    if !valid {
        return Err(BAD.into());
    }
    Ok(if key == "query" {
        Value::Bool(true)
    } else {
        val.clone()
    })
}
#[derive(Clone)]
pub(super) struct Op {
    id: String,
    device: String,
    counter: u64,
    clock: Clock,
    kind: String,
    key: String,
    changes: BTreeMap<String, Value>,
    descriptor: Value,
    post: Value,
    info: Value,
}
impl Op {
    fn read(mut raw: Value, header: &Value, dev: &str, file: &str) -> R<Self> {
        let counter = integer(&raw["counter"])?;
        let kind = s(&raw["entityKind"]).to_owned();
        let key = s(&raw["entityID"]).to_owned();
        let id = s(&raw["id"]).to_owned();
        if raw["version"] != 1
            || raw["libraryID"] != header["libraryID"]
            || raw["deviceID"] != dev
            || !uuid(dev)
            || !uuid(&id)
            || counter == 0
            || file != format!("{counter}-{id}.json")
            || raw["clock"][dev] != counter
            || key.is_empty()
            || key.len() > 256
            || key.contains('\0')
        {
            return Err(BAD.into());
        }
        let mut clock = Clock::new();
        for (k, v) in raw["clock"].as_object().ok_or(BAD)? {
            if !uuid(k) || clock.len() >= 512 {
                return Err(BAD.into());
            }
            clock.insert(k.clone(), integer(v)?);
        }
        let mut changes = BTreeMap::new();
        for (k, v) in raw["changes"].as_object().ok_or(BAD)? {
            if changes.len() >= 10000 {
                return Err(LIMIT.into());
            }
            changes.insert(k.clone(), decode(&kind, k, v)?);
        }
        if changes.is_empty() {
            return Err(BAD.into());
        }
        let required: &[&str] = match kind.as_str() {
            "asset" => &[
                "name",
                "note",
                "favorite",
                "rating",
                "sourceURL",
                "eagleID",
                "createdAt",
                "deletedAt",
            ],
            "collection" => &["name", "parentID", "colorHex", "symbol", "createdAt"],
            "smartFilter" if header["version"] != 1 => &["name", "query", "createdAt"],
            _ => return Err(BAD.into()),
        };
        if changes.get("life") == Some(&Value::Bool(true))
            && required.iter().any(|k| !changes.contains_key(*k))
        {
            return Err(BAD.into());
        }
        let mut a = raw["asset"].take();
        if kind == "asset" {
            let ext = a["fileExtension"].as_str().ok_or(BAD)?;
            if !hash(&key)
                || a["blob"]["sha256"] != key
                || integer(&a["blob"]["byteCount"])? > (16 << 30)
                || ext.len() > 16
                || !ext
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                || !matches!(
                    s(&a["kind"]),
                    "image" | "video" | "audio" | "document" | "link" | "pdf"
                )
                || integer(&a["pixelWidth"])? > 100_000_000
                || integer(&a["pixelHeight"])? > 100_000_000
                || !a["createdAt"].is_number()
                || !a["importedAt"].is_number()
                || (!a["duration"].is_null() && a["duration"].as_f64().is_none_or(|n| n < 0.0))
            {
                return Err(BAD.into());
            }
            if a["duration"].is_null() {
                a.as_object_mut().ok_or(BAD)?.remove("duration");
            }
        } else if !a.is_null() {
            return Err(BAD.into());
        }
        Ok(Self {
            id,
            device: dev.to_owned(),
            counter,
            clock,
            kind,
            key,
            changes,
            descriptor: a,
            post: raw["postPosition"].take(),
            info: raw["device"].take(),
        })
    }
    fn score(&self, key: &str) -> (bool, u64, &str, &str) {
        let v = &self.changes[key];
        (
            key == "deletedAt" && !v.is_null()
                || (key == "life" || key.starts_with("member:") || key.starts_with("tag:"))
                    && v == false,
            self.counter,
            &self.device,
            &self.id,
        )
    }
}
#[derive(Default)]
struct Entity {
    fields: BTreeMap<String, Vec<usize>>,
    deletions: Clock,
    births: Vec<usize>,
    descriptor: Option<usize>,
}
impl Entity {
    fn winner<'a>(&self, ops: &'a [Arc<Op>], field: &str) -> Option<&'a Op> {
        self.fields
            .get(field)?
            .iter()
            .map(|i| ops[*i].as_ref())
            .max_by_key(|op| op.score(field))
    }
    fn get<'a>(&self, ops: &'a [Arc<Op>], field: &str) -> &'a Value {
        self.winner(ops, field)
            .map(|op| &op.changes[field])
            .unwrap_or(&Value::Null)
    }
    fn accept(&mut self, ops: &[Arc<Op>], idx: usize) -> R<()> {
        let op = &ops[idx];
        if op.kind == "asset" {
            if self.descriptor.is_none_or(|prev| {
                op.descriptor != ops[prev].descriptor
                    && op.descriptor.to_string() < ops[prev].descriptor.to_string()
            }) {
                self.descriptor = Some(idx)
            }
            if op.changes.get("life") == Some(&Value::Bool(true)) {
                self.births.push(idx)
            }
        }
        if op.changes.get("life") == Some(&Value::Bool(false)) {
            for (d, n) in &op.clock {
                let ctr = self.deletions.entry(d.clone()).or_default();
                *ctr = (*ctr).max(*n)
            }
        }
        for field in op.changes.keys() {
            let stack = self.fields.entry(field.clone()).or_default();
            if stack.iter().any(|i| dominates(&ops[*i].clock, &op.clock)) {
                continue;
            }
            stack.retain(|i| !dominates(&op.clock, &ops[*i].clock));
            if stack.len() >= 1024 {
                return Err(LIMIT.into());
            }
            stack.push(idx);
        }
        Ok(())
    }
}
#[derive(Default)]
struct Store {
    cache: HashMap<PathBuf, (String, Arc<Op>)>,
    header: Value,
    ops: Vec<Arc<Op>>,
    clock: Clock,
    waiting: usize,
    bytes: u64,
    devices: Value,
    revision: String,
    collections: BTreeMap<String, Entity>,
    assets: BTreeMap<String, Entity>,
    data: Value,
    cycles: BTreeSet<String>,
}
fn skip(name: &str) -> bool {
    matches!(
        name.to_lowercase().as_str(),
        ".ds_store" | "desktop.ini" | "thumbs.db"
    ) || name
        .strip_prefix(".materialshelf-publish-")
        .is_some_and(uuid)
}
impl Store {
    fn read(root: &Path) -> R<Self> {
        Self::read_cached(root, None)
    }
    fn read_cached(root: &Path, previous: Option<&Snapshot>) -> R<Self> {
        let header = load_json(root, &root.join("library.json"), 65536)?;
        if header["format"] != "com.materialshelf.directory-sync"
            || !uuid(s(&header["libraryID"]))
            || !header["createdAt"].is_number()
            || !(1..=6).contains(&integer(&header["version"])?)
        {
            return Err("请选择格式 1 到 6 的见藏同步库。".into());
        }
        let previous = previous.filter(|p| {
            p.library["libraryId"] == header["libraryID"]
                && p.library["format"] == header["version"]
        });
        let mut store = Self {
            header,
            ..Self::default()
        };
        let changes = root.join("changes");
        if !changes.try_exists().map_err(err)? {
            store.waiting = 1
        } else {
            inside(root, &changes, true)?;
            let mut sizes = HashMap::new();
            for row in fs::read_dir(&changes).map_err(err)? {
                let row = row.map_err(err)?;
                let dev = row.file_name().to_string_lossy().to_string();
                if skip(&dev) {
                    continue;
                }
                if dev.starts_with('.') && dev.ends_with(".icloud") {
                    store.waiting += 1;
                    continue;
                }
                if !uuid(&dev) {
                    return Err(BAD.into());
                }
                inside(root, &row.path(), true)?;
                for item in fs::read_dir(row.path()).map_err(err)? {
                    let item = item.map_err(err)?;
                    let name = item.file_name().to_string_lossy().to_string();
                    if skip(&name) {
                        continue;
                    }
                    if name.starts_with('.') && name.ends_with(".icloud") {
                        store.waiting += 1;
                        continue;
                    }
                    if store.ops.len() >= 100000 {
                        return Err(LIMIT.into());
                    }
                    let path = item.path();
                    let stamp = media_stamp(&path).ok_or(BAD)?;
                    let limit = (16 << 20).min(MAX - store.bytes);
                    store.bytes += item.metadata().map_err(err)?.len();
                    if store.bytes > MAX {
                        return Err(LIMIT.into());
                    }
                    // Immutable records are reused only within the same library, path,
                    // format and file version. The directory is still enumerated every time.
                    let op = if let Some((_, op)) = previous
                        .and_then(|p| p.log_cache.get(&path))
                        .filter(|(before, _)| before == &stamp)
                    {
                        Arc::clone(op)
                    } else {
                        let raw = load_json(root, &path, limit)?;
                        if media_stamp(&path).as_ref() != Some(&stamp) {
                            return Err(STALE.into());
                        }
                        Arc::new(Op::read(raw, &store.header, &dev, &name)?)
                    };
                    store.cache.insert(path, (stamp, op.clone()));
                    if op.kind == "asset" {
                        let n = integer(&op.descriptor["blob"]["byteCount"])?;
                        if sizes.insert(op.key.clone(), n).is_some_and(|old| old != n) {
                            return Err(BAD.into());
                        }
                    }
                    store.ops.push(op)
                }
            }
        }
        store.replay()?;
        store.project()?;
        Ok(store)
    }
    fn replay(&mut self) -> R<()> {
        let mut dots = HashMap::new();
        let mut ids = BTreeSet::new();
        let mut ready = vec![];
        let mut pending = vec![0usize; self.ops.len()];
        let mut next = vec![Vec::new(); self.ops.len()];
        for (i, op) in self.ops.iter().enumerate() {
            if dots.insert((op.device.as_str(), op.counter), i).is_some()
                || !ids.insert(op.id.as_str())
            {
                return Err(BAD.into());
            }
        }
        self.revision = sha256(serde_json::to_string(&ids).map_err(|_| BAD)?.as_bytes());
        for (i, op) in self.ops.iter().enumerate() {
            for (dev, num) in &op.clock {
                let pred = if dev == &op.device { num - 1 } else { *num };
                if pred > 0 {
                    pending[i] += 1;
                    if let Some(prev) = dots.get(&(dev.as_str(), pred)) {
                        next[*prev].push(i)
                    }
                }
            }
            if pending[i] == 0 {
                ready.push(i)
            }
        }
        let mut devices = BTreeMap::<String, Value>::new();
        let mut cursor = 0;
        while let Some(&idx) = ready.get(cursor) {
            cursor += 1;
            let op = &self.ops[idx];
            for &p in &next[idx] {
                pending[p] -= 1;
                if pending[p] == 0 {
                    ready.push(p)
                }
            }
            self.clock.insert(op.device.clone(), op.counter);
            let device = devices.entry(op.device.clone()).or_default();
            device["deviceId"] = json!(op.device);
            device["counter"] = json!(op.counter);
            device["count"] = json!(op.counter);
            if let Some(info) = op.info.as_object() {
                device["device"] = json!(info)
            }
            match op.kind.as_str() {
                "collection" => &mut self.collections,
                "asset" => &mut self.assets,
                _ => continue,
            }
            .entry(op.key.clone())
            .or_default()
            .accept(&self.ops, idx)?;
        }
        self.devices = Value::Array(devices.into_values().take(64).collect());
        self.waiting += self.ops.len() - cursor;
        Ok(())
    }
    fn project(&mut self) -> R<()> {
        let ops = &self.ops;
        let mut doc = json!({"assets":{},"collections":{}});
        for (k, state) in &self.collections {
            if state.get(ops, "life") != true {
                continue;
            }
            let mut parent = state.get(ops, "parentID");
            let mut seen = HashSet::new();
            while let Some(p) = parent.as_str() {
                if !seen.insert(p) {
                    parent = &Value::Null;
                    break;
                }
                match self.collections.get(p) {
                    Some(c) if c.get(ops, "life") == true => break,
                    Some(c) => parent = c.get(ops, "parentID"),
                    None => parent = &Value::Null,
                }
            }
            let color = s(state.get(ops, "colorHex"));
            doc["collections"][k] = json!({"id":k,"name":state.get(ops,"name"),"parentId":parent,"color":if color.len()==6&&color.bytes().all(|b|b.is_ascii_hexdigit()){color}else{"46786B"}})
        }
        let mut done = HashSet::new();
        for key in self.collections.keys() {
            let mut trail = Vec::new();
            let mut visited = HashMap::new();
            let mut p = key.as_str();
            while !p.is_empty() && !done.contains(p) {
                if let Some(idx) = visited.insert(p, trail.len()) {
                    let cut = *trail[idx..].iter().max().ok_or(BAD)?;
                    self.cycles.insert(String::from(cut));
                    break;
                }
                trail.push(p);
                p = s(&doc["collections"][p]["parentId"])
            }
            done.extend(trail.into_iter().map(str::to_owned));
        }
        for key in &self.cycles {
            doc["collections"][key]["parentId"] = Value::Null
        }
        for (k, state) in &self.assets {
            let get = |name: &str| state.get(ops, name);
            if get("life") != true {
                continue;
            }
            let a = &ops[state.descriptor.ok_or(BAD)?].descriptor;
            let mut tags = vec![];
            let mut coll = vec![];
            for field in state.fields.keys() {
                if !field.starts_with("tag:") && !field.starts_with("member:") {
                    continue;
                }
                let selected = state.winner(ops, field).ok_or(BAD)?;
                if get(field) != true || !dominates(&selected.clock, &state.deletions) {
                    continue;
                }
                if let Some(x) = field.strip_prefix("tag:") {
                    tags.push(x)
                } else if let Some(c) = field.strip_prefix("member:") {
                    if self.collections.get(c).is_some_and(|st| {
                        doc["collections"][c].is_object()
                            && dominates(&selected.clock, &st.deletions)
                    }) {
                        coll.push(c)
                    }
                }
            }
            let created = get("createdAt")
                .as_f64()
                .unwrap_or(a["createdAt"].as_f64().unwrap_or_default() + EPOCH);
            let imported = a["importedAt"].as_f64().unwrap_or_default() + EPOCH;
            let mut row = json!({"id":k,"name":s(get("name")).trim(),"kind":a["kind"],"extension":a["fileExtension"],"byteCount":a["blob"]["byteCount"],"width":a["pixelWidth"],"height":a["pixelHeight"],"duration":a["duration"],"createdAt":date((created*1000.0) as i64),"importedAt":date((imported*1000.0) as i64),"tags":tags,"collectionIds":coll,"favorite":get("favorite"),"rating":get("rating"),"note":get("note"),"sourceURL":get("sourceURL"),"trashed":!get("deletedAt").is_null()});
            if let Some(h) = state
                .births
                .iter()
                .map(|i| &ops[*i])
                .filter(|b| {
                    b.changes.get("sourceURL") == Some(get("sourceURL"))
                        && b.post["index"]
                            .as_u64()
                            .is_some_and(|n| (1..=36).contains(&n))
                        && b.post["key"].is_string()
                })
                .min_by_key(|b| (b.post["index"].as_u64(), b.post["total"].is_null()))
            {
                row["postPosition"] = h.post.clone()
            }
            doc["assets"][k] = row;
        }
        self.data = doc;
        Ok(())
    }
    fn check(&self, e: &Value) -> R<()> {
        if self.header["libraryID"] != e["libraryId"] {
            return Err(STALE.into());
        }
        if self.waiting > 0 {
            return Err(WAIT.into());
        }
        if self.header["version"] != 6
            || !uuid(s(&self.header["namingDeviceID"]))
            || e["syncWritable"] != true
        {
            return Err("请在原设备升级到格式 6 并开启双向同步。".into());
        }
        Ok(())
    }
}
pub(super) fn load(root: &Path, previous: Option<&Snapshot>) -> R<Snapshot> {
    let mut store = Store::read_cached(root, previous)?;
    let mut snap = Snapshot::default();
    snap.log_cache = std::mem::take(&mut store.cache);
    let mut assets: Vec<_> = store.data["assets"]
        .as_object()
        .ok_or(BAD)?
        .values()
        .cloned()
        .collect();
    let mut collections: Vec<_> = store.data["collections"]
        .as_object()
        .ok_or(BAD)?
        .values()
        .collect();
    collections.sort_by_key(|c| (s(&c["name"]), s(&c["id"])));
    files::locate(root, &store, &mut assets, &mut snap)?;
    let missing = assets
        .iter()
        .filter(|a| a["kind"] != "link" && !snap.originals.contains_key(s(&a["id"])))
        .count();
    let mut warnings = vec![];
    if store.waiting > 0 {
        warnings.push(WAIT.to_owned())
    }
    if missing > 0 {
        warnings.push(format!(
            "有 {missing} 份原件暂不可用。可打开「取回原件」查看进度或重试。"
        ))
    }
    let conflicts = write::conflicts(&store, false).len();
    let applied: u64 = store.clock.values().sum();
    snap.library = json!({"kind":"jiancang","directoryName":root.file_name().and_then(|name|name.to_str()).unwrap_or("见藏"),"libraryId":store.header["libraryID"],"format":store.header["version"],"syncConflicts":conflicts,"revision":store.revision,"trashRevision":store.revision,"collections":collections,"logIncomplete":store.waiting>0,"partial":!warnings.is_empty(),"warnings":warnings,"syncRead":{"applied":applied,"waiting":store.waiting,"devices":store.devices}});
    snap.library["assets"] = Value::Array(assets);
    Ok(snap)
}
